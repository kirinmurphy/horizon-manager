package main

import (
	"bufio"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

// TestServeDefaults runs the real program the way its owner first does, beside
// the Python planner's own setting.
func TestServeDefaults(t *testing.T) {
	if os.Getenv("RUN_HORIZON") != "" {
		os.Args = append(os.Args[:1], strings.Fields(os.Getenv("RUN_HORIZON"))...)
		main()
		return
	}
	home := t.TempDir()
	python := filepath.Join(home, "python-planner")
	cmd := exec.Command(os.Args[0], "-test.run=^TestServeDefaults$")
	cmd.Env = []string{"RUN_HORIZON=serve --port 0", "HOME=" + home, "XDG_CONFIG_HOME=" + filepath.Join(home, "config"),
		"TZ=America/Chicago", "HORIZON_DATA_DIR=" + python}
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
