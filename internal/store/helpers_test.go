package store

import (
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

const testZone = "America/Chicago"

// rig drives a real store on disk with a clock the test controls.
type rig struct {
	t       *testing.T
	s       *Store
	opt     Options
	now     time.Time
	loc     *time.Location
	actions int
}

func newRig(t *testing.T, at string) *rig {
	t.Helper()
	loc, err := time.LoadLocation(testZone)
	if err != nil {
		t.Fatal(err)
	}
	r := &rig{t: t, loc: loc}
	r.at(at)
	r.opt = Options{Dir: t.TempDir(), Zone: testZone, Now: func() time.Time { return r.now }}
	r.open()
	return r
}

func (r *rig) open() {
	r.t.Helper()
	s, err := Open(r.opt)
	if err != nil {
		r.t.Fatal(err)
	}
	r.s = s
	r.t.Cleanup(func() { s.Close() })
}

func (r *rig) restart() {
	r.t.Helper()
	if err := r.s.Close(); err != nil {
		r.t.Fatal(err)
	}
	r.open()
}

func (r *rig) at(s string) {
	r.t.Helper()
	now, err := time.ParseInLocation("2006-01-02 15:04", s, r.loc)
	if err != nil {
		r.t.Fatal(err)
	}
	r.now = now
}

// visit moves the clock and opens the board, as a device would.
func (r *rig) visit(s string) planner.Board {
	r.t.Helper()
	r.at(s)
	return r.board()
}

func (r *rig) nextID() string {
	r.actions++
	return fmt.Sprintf("action-%04d", r.actions)
}

func (r *rig) try(c planner.Command) (Ack, error) {
	if c.ID == "" {
		c.ID = r.nextID()
	}
	return r.s.Do(c)
}

func (r *rig) do(c planner.Command) Ack {
	r.t.Helper()
	ack, err := r.try(c)
	if err != nil {
		r.t.Fatalf("%s: %v", c.Type, err)
	}
	return ack
}

// on runs an action against a task's current revision.
func (r *rig) on(id string, c planner.Command) Ack {
	r.t.Helper()
	c.TaskID, c.Rev = id, ptr(r.task(id).Rev)
	return r.do(c)
}

func (r *rig) refused(code string, c planner.Command) *planner.Error {
	r.t.Helper()
	_, err := r.try(c)
	var e *planner.Error
	if !errors.As(err, &e) || e.Code != code {
		r.t.Fatalf("%s: got %v, want refusal %q", c.Type, err, code)
	}
	return e
}

func (r *rig) add(card planner.Card, text string, more ...func(*planner.Command)) string {
	r.t.Helper()
	c := planner.Command{Type: "create", Text: &text, Card: &card}
	for _, f := range more {
		f(&c)
	}
	return r.do(c).SubjectID
}

func due(d string) func(*planner.Command) {
	return func(c *planner.Command) { c.Deadline = &d }
}

func after(id string, d planner.Delay) func(*planner.Command) {
	return func(c *planner.Command) { c.PrereqID, c.Delay = id, &d }
}

func (r *rig) detail(id string) TaskDetail {
	r.t.Helper()
	d, err := r.s.Task(id)
	if err != nil {
		r.t.Fatal(err)
	}
	return d
}

func (r *rig) task(id string) planner.TaskView { r.t.Helper(); return r.detail(id).Task }

func (r *rig) board() planner.Board {
	r.t.Helper()
	b, err := r.s.Board()
	if err != nil {
		r.t.Fatal(err)
	}
	return b
}

func (r *rig) card(c planner.Card) planner.CardView {
	r.t.Helper()
	v, err := r.s.Card(c)
	if err != nil {
		r.t.Fatal(err)
	}
	return v
}

// history lists a task's recorded actions in order.
func (r *rig) history(id string) []string {
	r.t.Helper()
	var out []string
	for _, e := range r.detail(id).History {
		out = append(out, e.Action)
	}
	return out
}

func (r *rig) count(id, action string) int {
	r.t.Helper()
	n := 0
	for _, a := range r.history(id) {
		if a == action {
			n++
		}
	}
	return n
}

func (r *rig) wantCard(id string, c planner.Card) {
	r.t.Helper()
	if got := r.task(id).Card; got != c {
		r.t.Fatalf("card = %v, want %v", got, c)
	}
}

func ids(tasks []planner.TaskView) []string {
	out := []string{}
	for _, t := range tasks {
		out = append(out, t.ID)
	}
	return out
}

func equal(t *testing.T, what string, got, want any) {
	t.Helper()
	if g, w := fmt.Sprintf("%v", got), fmt.Sprintf("%v", want); g != w {
		t.Fatalf("%s = %s, want %s", what, g, w)
	}
}

func ptr[T any](v T) *T { return &v }

func day(d string) planner.Card   { return planner.Card{Kind: planner.Day, Period: planner.Date(d)} }
func week(d string) planner.Card  { return planner.Card{Kind: planner.Week, Period: planner.Date(d)} }
func month(d string) planner.Card { return planner.Card{Kind: planner.Month, Period: planner.Date(d)} }

var someday = planner.Card{Kind: planner.Someday}
