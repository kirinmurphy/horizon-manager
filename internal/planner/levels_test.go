package planner

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

// The web app works levels out between refreshes, so it is tested with the same cases.
func TestLevels(t *testing.T) {
	raw, err := os.ReadFile("../../web/src/levels.cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name     string
		Now      time.Time
		Zone     string
		Deadline Date
		Time     string
		Owner    Level
		// Month and Day are those of a yearly date.
		Month, Day int
		Want       Level
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		loc, err := time.LoadLocation(c.Zone)
		if err != nil {
			t.Fatal(err)
		}
		p := New(NewState(DefaultSettings(c.Zone)), c.Now, loc, nil)
		r := row{task: &Task{Level: c.Owner, Deadline: c.Deadline, DeadlineTime: c.Time}}
		if c.Month > 0 {
			r = row{annual: &Annual{Month: c.Month, Day: c.Day}}
		}
		if got := p.levelOf(r); got != c.Want {
			t.Errorf("%s: level %d, want %d", c.Name, got, c.Want)
		}
	}
}
