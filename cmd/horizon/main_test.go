package main

import (
	"bufio"
	"database/sql"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
	"github.com/kirinmurphy/horizon-manager/internal/store"
)

const runArgs = "RUN_HORIZON"

// TestMain lets a test start this binary again as the real program.
func TestMain(m *testing.M) {
	if args, ok := os.LookupEnv(runArgs); ok {
		os.Args = append(os.Args[:1], strings.Split(args, "\n")...)
		main()
		return
	}
	os.Exit(m.Run())
}

func program(home string, args ...string) *exec.Cmd {
	cmd := exec.Command(os.Args[0])
	cmd.Env = []string{runArgs + "=" + strings.Join(args, "\n"), "HOME=" + home,
		"XDG_CONFIG_HOME=" + filepath.Join(home, "config"), "TZ=America/Chicago"}
	return cmd
}

// TestServeDefaults runs the real program the way its owner first does, beside
// the Python planner's own setting.
func TestServeDefaults(t *testing.T) {
	home := t.TempDir()
	python := filepath.Join(home, "python-planner")
	cmd := program(home, "serve", "--port", "0")
	cmd.Env = append(cmd.Env, "HORIZON_DATA_DIR="+python)
	out, err := cmd.StderrPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Wait()
	defer cmd.Process.Kill()
	started := regexp.MustCompile(`running at http://localhost:\d+ with data in (.+)$`)
	var log strings.Builder
	for lines := bufio.NewScanner(out); lines.Scan(); {
		log.WriteString(lines.Text() + "\n")
		found := started.FindStringSubmatch(lines.Text())
		if found == nil {
			continue
		}
		if filepath.Base(found[1]) != "Horizon" || !strings.HasPrefix(found[1], home) {
			t.Errorf("data went to %s", found[1])
		}
		if _, err := os.Stat(python); !os.IsNotExist(err) {
			t.Errorf("the Python planner's directory was touched: %v", err)
		}
		return
	}
	t.Fatalf("Horizon did not start:\n%s", log.String())
}

func TestListensOnlyOnThisMachine(t *testing.T) {
	for _, port := range []string{"0", "8790"} {
		if got := listenAddress(port); got != "127.0.0.1:"+port {
			t.Errorf("listens on %s", got)
		}
	}
	if defaultPort == 8765 {
		t.Error("the default port is the Python API's")
	}
}

func TestParsePlace(t *testing.T) {
	const wednesday = planner.Date("2027-03-03")
	for given, want := range map[string]planner.Card{
		"errands=today":      {Kind: planner.Day, Period: "2027-03-03"},
		"errands=this-week":  {Kind: planner.Week, Period: "2027-03-01"},
		"errands=this-month": {Kind: planner.Month, Period: "2027-03-01"},
		"errands=someday":    {Kind: planner.Someday},
		"errands=2027-04-09": {Kind: planner.Day, Period: "2027-04-09"},
	} {
		if list, card, err := parsePlace(given, wednesday); err != nil || list != "errands" || card != want {
			t.Errorf("%s: %q, %+v, %v", given, list, card, err)
		}
	}
	for _, bad := range []string{"errands", "=today", "errands=soon", "errands=2027-02-30", "errands=2027-03-02"} {
		if _, _, err := parsePlace(bad, wednesday); err == nil {
			t.Errorf("%s was accepted", bad)
		}
	}
}

func openStore(t *testing.T, dir string) *store.Store {
	t.Helper()
	s, err := store.Open(store.Options{Dir: dir, Zone: "America/Chicago"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func taskTexts(t *testing.T, s *store.Store) string {
	t.Helper()
	tasks, err := s.OpenTasks()
	if err != nil {
		t.Fatal(err)
	}
	var texts []string
	for _, task := range tasks {
		texts = append(texts, task.Text)
	}
	return strings.Join(texts, ", ")
}

func TestRestoreCommandRecoversABackup(t *testing.T) {
	home := t.TempDir()
	original := filepath.Join(home, "original")
	s := openStore(t, original)
	text := "Water the plants"
	if _, err := s.Do(planner.Command{ID: "action-create", Type: "create", Text: &text, Card: &planner.Card{Kind: planner.Someday}}); err != nil {
		t.Fatal(err)
	}
	b, err := s.BackUp()
	if err != nil {
		t.Fatal(err)
	}
	backup, recovered := filepath.Join(original, "backups", b.Name), filepath.Join(home, "recovered")

	if out, err := program(home, "restore", "--backup", backup).CombinedOutput(); err == nil {
		t.Fatalf("restored without a destination: %s", out)
	}
	out, err := program(home, "restore", "--backup", backup, "--to", recovered).CombinedOutput()
	if err != nil || !strings.Contains(string(out), recovered) {
		t.Fatalf("%v: %s", err, out)
	}
	if got := taskTexts(t, openStore(t, recovered)); got != text {
		t.Fatalf("recovered %q", got)
	}
	if out, err := program(home, "restore", "--backup", backup, "--to", original).CombinedOutput(); err == nil {
		t.Fatalf("restored over a planner in use: %s", out)
	}
}

func TestImportCommandStopsThenAcceptsAnswers(t *testing.T) {
	home := t.TempDir()
	from, to := filepath.Join(home, "python"), filepath.Join(home, "v1")
	writePythonPlanner(t, from)

	out, err := program(home, "import", "--from", from, "--to", to).CombinedOutput()
	if err == nil || !strings.Contains(string(out), "1 of 1 records need an answer") || !strings.Contains(string(out), "import-report.json") {
		t.Fatalf("%v: %s", err, out)
	}
	if store.HasPlanner(to) {
		t.Fatal("a stopped import activated a planner")
	}
	out, err = program(home, "import", "--from", from, "--to", to, "--place", "example-project=someday").CombinedOutput()
	if err != nil || !strings.Contains(string(out), "1 tasks") {
		t.Fatalf("%v: %s", err, out)
	}
	if got := taskTexts(t, openStore(t, to)); got != "Project step" {
		t.Fatalf("imported %q", got)
	}
}

// writePythonPlanner makes a fictional planner with one task that has no card,
// from the Python planner's own schema and example configuration.
func writePythonPlanner(t *testing.T, dir string) {
	t.Helper()
	repo := filepath.Join("..", "..")
	source, err := os.ReadFile(filepath.Join(repo, "horizon", "db.py"))
	if err != nil {
		t.Fatal(err)
	}
	config, err := os.ReadFile(filepath.Join(repo, "config.example.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	_, rest, _ := strings.Cut(string(source), `SCHEMA = """`)
	schema, _, ok := strings.Cut(rest, `"""`)
	if !ok {
		t.Fatal("no schema in horizon/db.py")
	}
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "horizon.config.yaml"), config, 0o600); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, "horizon.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(schema + `INSERT INTO items (id, list_id, section, text, created_at, updated_at)
		VALUES ('p1', 'example-project', 'top', 'Project step', '2027-01-05T08:30:00', '2027-01-05T08:30:00')`); err != nil {
		t.Fatal(err)
	}
}
