package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
	"github.com/kirinmurphy/horizon-manager/internal/store"
	"github.com/kirinmurphy/horizon-manager/internal/version"
)

var build = version.Info{Version: "0.4.2", Commit: "5eef7e5", MergedAt: "2027-02-28T06:30:05Z"}

const tailnetHost = "example-mac.example-tailnet.ts.net"

type client struct {
	t   *testing.T
	url string
}

// start serves a real store over a real loopback socket.
func start(t *testing.T) client {
	t.Helper()
	at := time.Date(2027, 3, 1, 15, 0, 0, 0, time.UTC)
	s, err := store.Open(store.Options{Dir: t.TempDir(), Zone: "America/Chicago", Now: func() time.Time { return at }})
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(nil)
	server.Config.Handler = New(s, Config{
		Hosts:   []string{server.Listener.Addr().String(), tailnetHost},
		Web:     fstest.MapFS{"index.html": {Data: []byte("<p>client</p>")}, "assets/app-1.js": {Data: []byte("1")}},
		Version: build,
	})
	server.Start()
	t.Cleanup(func() { server.Close(); s.Close() })
	return client{t, server.URL}
}

type response struct {
	status int
	header http.Header
	body   []byte
}

func (c client) send(method, path string, body any, edit func(*http.Request)) response {
	c.t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		c.t.Fatal(err)
	}
	req, err := http.NewRequest(method, c.url+path, bytes.NewReader(raw))
	if err != nil {
		c.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if edit != nil {
		edit(req)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	out, err := io.ReadAll(res.Body)
	if err != nil {
		c.t.Fatal(err)
	}
	return response{res.StatusCode, res.Header, out}
}

func (c client) want(status int, r response) response {
	c.t.Helper()
	if r.status != status {
		c.t.Fatalf("status %d, want %d: %s", r.status, status, r.body)
	}
	return r
}

func (c client) today() planner.ListView {
	c.t.Helper()
	var b planner.Board
	if err := json.Unmarshal(c.want(200, c.send("GET", "/api/board", nil, nil)).body, &b); err != nil {
		c.t.Fatal(err)
	}
	return b.Lists[0]
}

func create(id, text string) map[string]any {
	return map[string]any{"id": id, "type": "create", "text": text, "home": map[string]string{"kind": "now"}}
}

func TestCaptureEditCompleteUndo(t *testing.T) {
	c := start(t)
	c.want(200, c.send("POST", "/api/actions", create("action-create", "Measure"), nil))
	c.want(200, c.send("POST", "/api/actions", create("action-create", "Measure"), nil)) // a retry
	v := c.today()
	if len(v.Open) != 1 {
		t.Fatalf("a retry created %d tasks", len(v.Open))
	}
	id, rev := v.Open[0].ID, v.Open[0].Rev
	act := func(name, kind string, rev int64, more map[string]any) response {
		body := map[string]any{"id": "action-" + name, "type": kind, "taskId": id, "rev": rev}
		for k, x := range more {
			body[k] = x
		}
		return c.send("POST", "/api/actions", body, nil)
	}
	c.want(200, act("edit", "edit", rev, map[string]any{"text": "Measure the office"}))
	r := c.want(409, act("stale", "complete", rev, nil))
	if !strings.Contains(string(r.body), `"conflict"`) {
		t.Fatalf("stale edit: %s", r.body)
	}
	c.want(200, act("complete", "complete", c.today().Open[0].Rev, nil))
	done := c.today()
	if len(done.Open) != 0 || len(done.Completed) != 1 {
		t.Fatalf("after completing: %+v", done)
	}
	c.want(200, act("undo", "reopen", done.Completed[0].Rev, map[string]any{"undo": true}))
	var d store.TaskDetail
	if err := json.Unmarshal(c.want(200, c.send("GET", "/api/tasks/"+id, nil, nil)).body, &d); err != nil {
		t.Fatal(err)
	}
	var actions []string
	for _, e := range d.History {
		actions = append(actions, e.Action)
	}
	if got := strings.Join(actions, " "); got != "created edited completed completion_undone" {
		t.Fatalf("history: %s", got)
	}
}

func TestATopicAndWhatItLeavesBehind(t *testing.T) {
	c := start(t)
	act := func(body map[string]any) response { return c.send("POST", "/api/actions", body, nil) }
	c.want(200, act(map[string]any{"id": "action-topic", "type": "save_topic", "name": "Trip", "list": "soon"}))
	var b planner.Board
	if err := json.Unmarshal(c.want(200, c.send("GET", "/api/board", nil, nil)).body, &b); err != nil {
		t.Fatal(err)
	}
	topic := b.Lists[1].Topics[0]
	c.want(200, act(map[string]any{"id": "action-task", "type": "create", "text": "Pack",
		"home": map[string]string{"kind": "topic", "topicId": topic.ID}}))
	r := c.want(200, c.send("GET", "/api/topics/"+topic.ID, nil, nil))
	if !strings.Contains(string(r.body), "Pack") {
		t.Fatalf("topic: %s", r.body)
	}
	archive := map[string]any{"id": "action-archive", "type": "archive_topic", "topicId": topic.ID, "rev": topic.Rev}
	r = c.want(409, act(archive))
	if !strings.Contains(string(r.body), `"open_tasks"`) {
		t.Fatalf("archiving with open tasks: %s", r.body)
	}
	archive["choice"] = "keep"
	c.want(200, act(archive))
	r = c.want(200, c.send("GET", "/api/archive", nil, nil))
	if !strings.Contains(string(r.body), "Trip") {
		t.Fatalf("archive: %s", r.body)
	}
}

func TestInvalidRequests(t *testing.T) {
	c := start(t)
	for name, x := range map[string]struct {
		status int
		body   any
	}{
		"empty text":     {422, create("action-empty", "  ")},
		"no action ID":   {422, create("", "Text")},
		"unknown action": {422, map[string]any{"id": "action-odd", "type": "explode"}},
		"unknown field":  {400, map[string]any{"id": "action-odd", "type": "create", "colour": "red"}},
		"missing task":   {404, map[string]any{"id": "action-gone", "type": "complete", "taskId": "none", "rev": 1}},
		"not an object":  {400, "text"},
	} {
		if r := c.send("POST", "/api/actions", x.body, nil); r.status != x.status {
			t.Errorf("%s: status %d, want %d: %s", name, r.status, x.status, r.body)
		}
	}
	c.want(404, c.send("GET", "/api/topics/none", nil, nil))
	c.want(404, c.send("GET", "/api/tasks/none/linked", nil, nil))
	c.want(404, c.send("GET", "/api/nothing", nil, nil))
	if v := c.today(); len(v.Open) != 0 {
		t.Fatal("a refused request created a task")
	}
}

func TestOnlyExpectedHostsAreServed(t *testing.T) {
	c := start(t)
	c.want(200, c.send("GET", "/api/board", nil, func(r *http.Request) { r.Host = tailnetHost }))
	for _, host := range []string{"evil.example", "localhost", tailnetHost + ".evil.example"} {
		for _, path := range []string{"/", "/api/board"} {
			r := c.want(421, c.send("GET", path, nil, func(r *http.Request) { r.Host = host }))
			if bytes.Contains(r.body, []byte("planningDate")) {
				t.Fatalf("%s received data", host)
			}
		}
	}
}

func TestWritesFromOtherSitesFail(t *testing.T) {
	c := start(t)
	body := create("action-cross", "Injected")
	for name, edit := range map[string]func(*http.Request){
		"foreign origin": func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") },
		"opaque origin":  func(r *http.Request) { r.Header.Set("Origin", "null") },
		"cross-site":     func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") },
		"same-site":      func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "same-site") },
	} {
		if r := c.send("POST", "/api/actions", body, edit); r.status != 403 {
			t.Errorf("%s: status %d", name, r.status)
		}
	}
	c.want(415, c.send("POST", "/api/actions", body, func(r *http.Request) { r.Header.Set("Content-Type", "text/plain") }))
	if v := c.today(); len(v.Open) != 0 {
		t.Fatal("another site created a task")
	}
	c.want(200, c.send("POST", "/api/actions", body, func(r *http.Request) {
		r.Host = tailnetHost
		r.Header.Set("Origin", "https://"+tailnetHost)
		r.Header.Set("Sec-Fetch-Site", "same-origin")
	}))
}

func TestPersonalResponsesAreNotCached(t *testing.T) {
	c := start(t)
	for _, path := range []string{"/api/board", "/api/tasks", "/api/export", "/api/people", "/api/annual", "/api/completed", "/api/archive", "/api/nothing"} {
		if got := c.send("GET", path, nil, nil).header.Get("Cache-Control"); got != "no-store" {
			t.Errorf("%s: Cache-Control %q", path, got)
		}
	}
	if got := c.send("GET", "/", nil, nil).header.Get("Cache-Control"); got != "no-cache" {
		t.Errorf("page: Cache-Control %q", got)
	}
	if got := c.send("GET", "/assets/app-1.js", nil, nil).header.Get("Cache-Control"); !strings.Contains(got, "immutable") {
		t.Errorf("asset: Cache-Control %q", got)
	}
}

func TestRestoreNeedsConfirmation(t *testing.T) {
	c := start(t)
	c.want(200, c.send("POST", "/api/actions", create("action-first", "Before"), nil))
	var b store.Backup
	if err := json.Unmarshal(c.want(200, c.send("POST", "/api/backups", map[string]any{}, nil)).body, &b); err != nil {
		t.Fatal(err)
	}
	c.want(200, c.send("POST", "/api/actions", create("action-second", "After"), nil))
	c.want(409, c.send("POST", "/api/backups/restore", map[string]any{"name": b.Name}, nil))
	if n := len(c.today().Open); n != 2 {
		t.Fatalf("unconfirmed restore left %d tasks", n)
	}
	c.want(404, c.send("POST", "/api/backups/restore", map[string]any{"name": "../planner.db", "confirm": true}, nil))
	c.want(200, c.send("POST", "/api/backups/restore", map[string]any{"name": b.Name, "confirm": true}, nil))
	if v := c.today(); len(v.Open) != 1 || v.Open[0].Text != "Before" {
		t.Fatalf("after restore: %+v", v.Open)
	}
}

func TestHealthNamesTheServiceAndTheRunningVersion(t *testing.T) {
	c := start(t)
	var got struct {
		Service string `json:"service"`
		version.Info
	}
	if err := json.Unmarshal(c.want(200, c.send("GET", "/api/health", nil, nil)).body, &got); err != nil {
		t.Fatal(err)
	}
	if got.Service != "horizon" || got.Info != build {
		t.Fatalf("health %+v, want horizon with %+v", got, build)
	}
}
