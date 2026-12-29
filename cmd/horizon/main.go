// Command horizon runs the Horizon v1 planner and its data tools.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/httpapi"
	"github.com/kirinmurphy/horizon-manager/internal/legacy"
	"github.com/kirinmurphy/horizon-manager/internal/planner"
	"github.com/kirinmurphy/horizon-manager/internal/store"
	"github.com/kirinmurphy/horizon-manager/web"
)

// Settings use their own names: the Python planner exports HORIZON_DATA_DIR.
const (
	envDataDir = "HORIZON_V1_DATA_DIR"
	envPort    = "HORIZON_V1_PORT"
	envHosts   = "HORIZON_V1_HOSTS"
	envZone    = "HORIZON_V1_TIMEZONE"

	defaultPort = 8790 // the Python API uses 8765
)

const usage = `Usage:
  horizon [serve]   run the planner on this machine
  horizon import    copy the Python planner's data into a new v1 directory
  horizon restore   recover a backup file into a new directory

Run "horizon <command> -h" for options.
`

func main() {
	args := os.Args[1:]
	command := "serve"
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		command, args = args[0], args[1:]
	}
	run := map[string]func([]string) error{"serve": serve, "import": importLegacy, "restore": restore}[command]
	if run == nil {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	if err := run(args); err != nil {
		fmt.Fprintln(os.Stderr, "horizon:", err)
		os.Exit(1)
	}
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func defaultDataDir() string {
	base, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(base, "Horizon")
}

// systemZone names this machine's time zone.
func systemZone() string {
	if tz := os.Getenv("TZ"); tz != "" {
		return tz
	}
	if target, err := filepath.EvalSymlinks("/etc/localtime"); err == nil {
		if _, name, ok := strings.Cut(target, "zoneinfo/"); ok {
			return name
		}
	}
	return "UTC"
}

// listenAddress is loopback only, always: there is no login. Tailscale Serve
// proxies to it.
func listenAddress(port string) string { return net.JoinHostPort("127.0.0.1", port) }

func serve(args []string) error {
	flags := flag.NewFlagSet("serve", flag.ExitOnError)
	dir := flags.String("data-dir", envOr(envDataDir, defaultDataDir()), "private data directory ($"+envDataDir+")")
	port := flags.String("port", envOr(envPort, strconv.Itoa(defaultPort)), "loopback port ($"+envPort+")")
	hosts := flags.String("hosts", os.Getenv(envHosts), "extra host names to answer to, comma separated, such as this Mac's Tailscale name ($"+envHosts+")")
	zone := flags.String("timezone", envOr(envZone, systemZone()), "planning time zone for a new store ($"+envZone+")")
	flags.Parse(args)
	if *dir == "" {
		return errors.New("choose a data directory with --data-dir")
	}
	s, err := store.Open(store.Options{Dir: *dir, Zone: *zone})
	if err != nil {
		return err
	}
	defer s.Close()

	listener, err := net.Listen("tcp", listenAddress(*port))
	if err != nil {
		return err
	}
	_, bound, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		return err
	}
	allowed := []string{"127.0.0.1:" + bound, "localhost:" + bound}
	for h := range strings.SplitSeq(*hosts, ",") {
		if h = strings.TrimSpace(h); h != "" {
			allowed = append(allowed, h)
		}
	}
	server := &http.Server{
		Handler:           httpapi.New(s, httpapi.Config{Hosts: allowed, Web: web.Files()}),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go maintain(ctx, s)
	answered := make(chan struct{})
	go func() {
		defer close(answered)
		<-ctx.Done()
		grace, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(grace)
	}()
	log.Printf("Horizon is running at http://localhost:%s with data in %s", bound, *dir)
	if err := server.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	// Serve returns when stopping begins, while requests may still need the store.
	<-answered
	return nil
}

// maintain keeps the store current while nobody is looking. Ticks resume after
// the Mac wakes, and any request catches up on its own as well.
func maintain(ctx context.Context, s *store.Store) {
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		if err := s.Maintain(); err != nil {
			log.Printf("maintenance: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func restore(args []string) error {
	flags := flag.NewFlagSet("restore", flag.ExitOnError)
	from := flags.String("backup", "", "backup file to recover")
	to := flags.String("to", "", "new data directory to create")
	flags.Parse(args)
	if *from == "" || *to == "" {
		return errors.New("restore needs --backup and --to")
	}
	if err := store.RestoreTo(*from, *to); err != nil {
		return err
	}
	fmt.Printf("Recovered into %s. Check it with: horizon serve --data-dir %q --port 8791\n", *to, *to)
	return nil
}

// repeated collects a flag that may appear several times.
type repeated []string

func (r *repeated) String() string     { return strings.Join(*r, ",") }
func (r *repeated) Set(v string) error { *r = append(*r, v); return nil }

func parsePlace(v string, date planner.Date) (string, planner.Card, error) {
	list, card, ok := strings.Cut(v, "=")
	if !ok || list == "" {
		return "", planner.Card{}, fmt.Errorf("--place %q: write it as list=card", v)
	}
	kinds := map[string]planner.CardKind{"today": planner.Day, "this-week": planner.Week,
		"this-month": planner.Month, "someday": planner.Someday}
	if kind, ok := kinds[card]; ok {
		return list, planner.CurrentCard(kind, date), nil
	}
	c, err := planner.NewCard(planner.Day, card)
	if err != nil {
		return "", c, fmt.Errorf("--place %q: use today, this-week, this-month, someday or a date", v)
	}
	if c.Period < date {
		return "", c, fmt.Errorf("--place %q: that date is before %s, so active work would be out of sight", v, date)
	}
	return list, c, nil
}

func importLegacy(args []string) error {
	flags := flag.NewFlagSet("import", flag.ExitOnError)
	from := flags.String("from", "", "the Python planner's data directory")
	to := flags.String("to", "", "new v1 data directory to create")
	zone := flags.String("timezone", envOr(envZone, systemZone()), "planning time zone")
	date := flags.String("date", "", "the day that today, this week and this month refer to (default: now)")
	var places, accepts repeated
	flags.Var(&places, "place", "card for a list's active work, such as example-project=someday; repeatable")
	flags.Var(&accepts, "accept", "record ID whose reported fallback you accept; repeatable")
	flags.Parse(args)
	if *from == "" || *to == "" {
		return errors.New("import needs --from and --to")
	}
	loc, err := planner.LoadZone(*zone)
	if err != nil {
		return err
	}
	opt := legacy.Options{From: *from, To: *to, Zone: *zone, Now: time.Now(),
		Place: map[string]planner.Card{}, Accept: map[string]bool{}}
	opt.Date = planner.DateOf(opt.Now.In(loc))
	if *date != "" {
		if opt.Date, err = planner.ParseDate(*date); err != nil {
			return err
		}
	}
	for _, p := range places {
		list, card, err := parsePlace(p, opt.Date)
		if err != nil {
			return err
		}
		opt.Place[list] = card
	}
	for _, id := range accepts {
		opt.Accept[id] = true
	}
	report, err := legacy.Import(opt)
	path := filepath.Join(*to, legacy.ReportFile)
	if errors.Is(err, legacy.ErrUnresolved) {
		return fmt.Errorf("%d of %d records need an answer; see %s. Nothing was activated and the original is unchanged",
			len(report.Unresolved), report.Records, path)
	}
	if err != nil {
		return err
	}
	fmt.Printf("Imported %d records: %d tasks, %d birthdays, %d contacts. Report: %s\n", report.Records,
		report.Counts["tasks"], report.Counts["birthdays"], report.Counts["contacts"], path)
	return nil
}
