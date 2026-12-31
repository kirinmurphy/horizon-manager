// Package httpapi serves the planner's API and web client from one origin.
package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"path"
	"strings"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
	"github.com/kirinmurphy/horizon-manager/internal/store"
	"github.com/kirinmurphy/horizon-manager/internal/version"
)

type Config struct {
	// Hosts lists every Host value the service answers to, with its port when
	// the browser sends one.
	Hosts []string
	// Web is the built client.
	Web fs.FS
	// Version is the running build, which the page shows.
	Version version.Info
}

const maxBody = 1 << 20

// New returns the service's handler. There is no login: whoever can reach it
// can read and change everything, so it must only listen on loopback.
func New(s *store.Store, cfg Config) http.Handler {
	api := &api{store: s, version: cfg.Version}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", api.health)
	mux.HandleFunc("GET /api/board", api.board)
	mux.HandleFunc("GET /api/topics/{id}", api.topic)
	mux.HandleFunc("GET /api/tasks", api.openTasks)
	mux.HandleFunc("GET /api/tasks/{id}", api.task)
	mux.HandleFunc("GET /api/tasks/{id}/linked", api.linked)
	mux.HandleFunc("GET /api/completed", api.completed)
	mux.HandleFunc("GET /api/archive", api.archive)
	mux.HandleFunc("GET /api/annual", api.annual)
	mux.HandleFunc("GET /api/people", api.people)
	mux.HandleFunc("GET /api/data", api.dataInfo)
	mux.HandleFunc("GET /api/export", api.export)
	mux.HandleFunc("POST /api/actions", api.action)
	mux.HandleFunc("POST /api/backups", api.backUp)
	mux.HandleFunc("POST /api/backups/restore", api.restore)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		fail(w, http.StatusNotFound, &planner.Error{Code: planner.CodeNotFound, Message: "No such address."})
	})
	mux.Handle("/", webHandler(cfg.Web))
	return guard(cfg.Hosts, mux)
}

// guard rejects unexpected hosts, which stops DNS rebinding, and writes that
// another website's page started.
func guard(hosts []string, next http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, h := range hosts {
		allowed[strings.ToLower(h)] = true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "+
			"object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Cache-Control", "no-store")
		}
		if !allowed[strings.ToLower(r.Host)] {
			fail(w, http.StatusMisdirectedRequest, &planner.Error{Code: "host", Message: "Horizon does not answer to this address."})
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if !sameOrigin(r) {
				fail(w, http.StatusForbidden, &planner.Error{Code: "origin", Message: "Changes must come from Horizon itself."})
				return
			}
			if kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); kind != "application/json" {
				fail(w, http.StatusUnsupportedMediaType, &planner.Error{Code: planner.CodeInvalid, Message: "Send JSON."})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// sameOrigin accepts browser requests from the page's own origin, and requests
// from tools that send neither header. The JSON requirement keeps old browsers
// from slipping a plain form through the second case.
func sameOrigin(r *http.Request) bool {
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
		return false
	}
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && u.Host != "" && strings.EqualFold(u.Host, r.Host)
}

type api struct {
	store   *store.Store
	version version.Info
}

func reply(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func fail(w http.ResponseWriter, status int, e *planner.Error) {
	reply(w, status, map[string]any{"error": e})
}

func send[T any](w http.ResponseWriter, body T, err error) {
	if err == nil {
		reply(w, http.StatusOK, body)
		return
	}
	var refusal *planner.Error
	if !errors.As(err, &refusal) {
		log.Printf("request failed: %v", err)
		fail(w, http.StatusInternalServerError, &planner.Error{Code: "internal", Message: "Horizon could not finish that. Nothing was changed."})
		return
	}
	status := http.StatusUnprocessableEntity
	switch refusal.Code {
	case planner.CodeNotFound:
		status = http.StatusNotFound
	case planner.CodeConflict, planner.CodeNeedsResolution, planner.CodeOpenTasks, planner.CodeConfirm:
		status = http.StatusConflict
	}
	fail(w, status, refusal)
}

func readBody(w http.ResponseWriter, r *http.Request, into any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	d.DisallowUnknownFields()
	if err := d.Decode(into); err != nil {
		fail(w, http.StatusBadRequest, &planner.Error{Code: planner.CodeInvalid, Message: "That request could not be read."})
		return false
	}
	return true
}

func (a *api) health(w http.ResponseWriter, _ *http.Request) {
	// scripts/update-installed.mjs recognizes Horizon by the service name.
	reply(w, http.StatusOK, struct {
		Service string `json:"service"`
		version.Info
	}{"horizon", a.version})
}

func (a *api) board(w http.ResponseWriter, _ *http.Request) {
	b, err := a.store.Board()
	send(w, b, err)
}

func (a *api) topic(w http.ResponseWriter, r *http.Request) {
	v, err := a.store.Topic(r.PathValue("id"))
	send(w, v, err)
}

func (a *api) linked(w http.ResponseWriter, r *http.Request) {
	tasks, err := a.store.Linked(r.PathValue("id"))
	send(w, tasks, err)
}

func (a *api) openTasks(w http.ResponseWriter, _ *http.Request) {
	tasks, err := a.store.OpenTasks()
	send(w, tasks, err)
}

func (a *api) completed(w http.ResponseWriter, _ *http.Request) {
	tasks, err := a.store.Completed()
	send(w, tasks, err)
}

func (a *api) archive(w http.ResponseWriter, _ *http.Request) {
	archived, err := a.store.Archive()
	send(w, archived, err)
}

func (a *api) annual(w http.ResponseWriter, _ *http.Request) {
	entries, err := a.store.Annual()
	send(w, entries, err)
}

func (a *api) task(w http.ResponseWriter, r *http.Request) {
	d, err := a.store.Task(r.PathValue("id"))
	send(w, d, err)
}

func (a *api) people(w http.ResponseWriter, _ *http.Request) {
	p, err := a.store.People()
	send(w, p, err)
}

func (a *api) dataInfo(w http.ResponseWriter, _ *http.Request) {
	d, err := a.store.DataInfo()
	send(w, d, err)
}

func (a *api) export(w http.ResponseWriter, _ *http.Request) {
	e, err := a.store.Export()
	if err == nil {
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q",
			"horizon-export-"+e.ExportedAt.Format("20060102T150405Z")+".json"))
	}
	send(w, e, err)
}

func (a *api) action(w http.ResponseWriter, r *http.Request) {
	var c planner.Command
	if !readBody(w, r, &c) {
		return
	}
	ack, err := a.store.Do(c)
	send(w, ack, err)
}

func (a *api) backUp(w http.ResponseWriter, _ *http.Request) {
	b, err := a.store.BackUp()
	send(w, b, err)
}

func (a *api) restore(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name    string `json:"name"`
		Confirm bool   `json:"confirm"`
	}
	if !readBody(w, r, &body) {
		return
	}
	err := a.store.Restore(body.Name, body.Confirm)
	send(w, map[string]bool{"restored": true}, err)
}

// webHandler serves the built client. Its files hold no personal data, so
// content-hashed assets may be cached; everything else is revalidated.
func webHandler(web fs.FS) http.Handler {
	files := http.FileServerFS(web)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		if _, err := fs.Stat(web, name); err != nil {
			if name == "index.html" {
				http.Error(w, "The web client is not built. Run `npm run build` in web/, then rebuild Horizon.", http.StatusServiceUnavailable)
				return
			}
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(w, r)
	})
}
