package planner

import (
	"fmt"
	"testing"
	"time"
)

// chart builds tasks and the order between them directly, and reads the dates
// worked out on a given day.
type chart struct {
	t     *testing.T
	state *State
	ids   int
}

func newChart(t *testing.T) *chart {
	return &chart{t: t, state: NewState(DefaultSettings("UTC"))}
}

func (c *chart) task(id string, deadline Date) *Task {
	task := &Task{ID: id, Text: id, Home: Home{Kind: Soon}, Position: len(c.state.Tasks), Deadline: deadline}
	c.state.Tasks[id] = task
	return task
}

func (c *chart) wait(task, prereq string, d Delay) *Link {
	c.ids++
	l := &Link{ID: fmt.Sprint("link", c.ids), TaskID: task, PrereqID: prereq, Delay: d}
	c.state.Links[l.ID] = l
	return l
}

func (c *chart) on(d Date) *Planner {
	return New(c.state, d.utc().Add(9*time.Hour), time.UTC, func() string { return "new" })
}

// done finishes a task on a day, through the same action as the owner's.
func (c *chart) done(id string, d Date) {
	c.t.Helper()
	c.act(d, Command{Type: "complete", TaskID: id})
}

func (c *chart) act(d Date, command Command) {
	c.t.Helper()
	command.ID = fmt.Sprint("action-", command.Type, d)
	if t := c.state.Tasks[command.TaskID]; t != nil {
		command.Rev = &t.Rev
	}
	if _, err := c.on(d).Apply(command); err != nil {
		c.t.Fatal(err)
	}
}

func (c *chart) needed(id string, want Date) {
	c.t.Helper()
	p := c.on("2027-01-01")
	if got := p.schedule().neededBy(c.state.Tasks[id]).on; got != want {
		c.t.Errorf("%s is needed by %q, want %q", id, got, want)
	}
}

func (c *chart) atRisk(d Date, id string, want bool) {
	c.t.Helper()
	if got := c.on(d).View(c.state.Tasks[id]).AtRisk; got != want {
		c.t.Errorf("%s at risk on %s: %v, want %v", id, d, got, want)
	}
}

func (c *chart) dueSoon(d Date, want ...string) {
	c.t.Helper()
	got := []string{}
	for _, t := range c.on(d).dueSoon() {
		got = append(got, t.ID)
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		c.t.Errorf("due soon on %s: %v, want %v", d, got, want)
	}
}

func days(n int) Delay { return Delay{Kind: DelayDays, N: n} }

func TestDatesPassBackThroughAChain(t *testing.T) {
	c := newChart(t)
	c.task("photos", "")
	c.task("visa", "")
	c.task("flights", "2027-03-20")
	c.wait("visa", "photos", Delay{})
	c.wait("flights", "visa", days(14))
	c.needed("flights", "2027-03-20")
	c.needed("visa", "2027-03-06")
	c.needed("photos", "2027-03-03")

	p := c.on("2027-02-24")
	v := p.View(c.state.Tasks["photos"])
	if v.Deadline != "" || *v.Needed != (Needed{"2027-03-03", "visa", "visa", 0}) {
		t.Errorf("photos: %+v, deadline %q", v.Needed, v.Deadline)
	}
	if v := p.View(c.state.Tasks["visa"]); *v.Needed != (Needed{"2027-03-06", "flights", "flights", 14}) {
		t.Errorf("visa: %+v", v.Needed)
	}
	if v := p.View(c.state.Tasks["flights"]); v.Needed != nil {
		t.Errorf("its own deadline shows as worked out: %+v", v.Needed)
	}

	c.dueSoon("2027-02-23")
	c.dueSoon("2027-02-24", "photos")
	c.atRisk("2027-03-06", "flights", false)
	c.atRisk("2027-03-07", "flights", true)

	c.done("photos", "2027-02-25")
	c.dueSoon("2027-02-26")
	c.dueSoon("2027-02-27", "visa")
	c.done("visa", "2027-03-01")
	c.dueSoon("2027-03-14")
	c.act("2027-03-15", Command{Type: "end_wait", TaskID: "flights", LinkID: "link2"})
	c.dueSoon("2027-03-15", "flights")
}

func TestShortChainsAreNotAtRiskForMissingTheGap(t *testing.T) {
	c := newChart(t)
	c.task("a", "")
	c.task("b", "")
	c.task("c", "2027-03-20")
	c.wait("b", "a", Delay{})
	c.wait("c", "b", Delay{})
	c.needed("a", "2027-03-14")
	for _, id := range []string{"a", "b", "c"} {
		c.atRisk("2027-03-18", id, false)
	}
	// Late, but what follows can still be done in time.
	c.dueSoon("2027-03-18", "a")
	c.atRisk("2027-03-21", "c", true)
}

func TestEveryRequirementGetsItsDate(t *testing.T) {
	c := newChart(t)
	c.task("short", "")
	c.task("long", "")
	c.task("end", "2027-03-20")
	c.wait("end", "short", Delay{Kind: DelayHours, N: 25})
	c.wait("end", "long", Delay{Kind: DelayHours, N: 97})
	c.needed("short", "2027-03-17")
	c.needed("long", "2027-03-15") // 97 hours count as five days
	c.dueSoon("2027-03-10", "long", "short")
}

func TestTheEarliestDateWins(t *testing.T) {
	c := newChart(t)
	first := c.task("first", "")
	c.task("near", "2027-03-10")
	c.task("far", "2027-03-30")
	c.wait("near", "first", Delay{})
	c.wait("far", "first", days(10))
	c.needed("first", "2027-03-07")
	first.Deadline = "2027-03-05"
	c.needed("first", "2027-03-05")
	if v := c.on("2027-03-01").View(first); v.Needed != nil {
		t.Errorf("an earlier deadline of its own shows as worked out: %+v", v.Needed)
	}
	// The same day counts as its own deadline too.
	first.Deadline = "2027-03-07"
	if v := c.on("2027-03-01").View(first); v.Needed != nil {
		t.Errorf("a tie shows as worked out: %+v", v.Needed)
	}
	first.Deadline = "2027-03-08"
	c.needed("first", "2027-03-07")
}

func TestADateEndsWithWhatNeededIt(t *testing.T) {
	for name, end := range map[string]func(c *chart){
		"done":        func(c *chart) { c.state.Tasks["next"].Done = true },
		"removed":     func(c *chart) { c.state.Tasks["next"].Archived = true },
		"no deadline": func(c *chart) { c.state.Tasks["next"].Deadline = "" },
		"unlinked":    func(c *chart) { c.state.Links["link1"].DetachedBy = "action" },
	} {
		c := newChart(t)
		c.task("first", "")
		c.task("next", "2027-03-10")
		c.wait("next", "first", Delay{})
		c.needed("first", "2027-03-07")
		end(c)
		if got := c.on("2027-03-01").schedule().neededBy(c.state.Tasks["first"]).on; got != "" {
			t.Errorf("%s: still needed by %s", name, got)
		}
	}
}

func TestDatesCrossListsAndTopics(t *testing.T) {
	c := newChart(t)
	c.state.Topics["trip"] = &Topic{ID: "trip", Name: "Trip", List: Eventually}
	c.task("first", "").Home = Home{Kind: Eventually}
	c.task("next", "2027-03-10").Home = Home{InTopic, "trip"}
	c.wait("next", "first", Delay{})
	c.dueSoon("2027-03-01", "first")
}

func TestRunningWaitsCountTowardsTheRisk(t *testing.T) {
	c := newChart(t)
	c.task("submit", "")
	c.task("book", "2027-03-20")
	c.task("outside", "2027-03-04")
	c.wait("book", "submit", days(14))
	c.task("reply", "")
	c.wait("outside", "reply", Delay{})
	c.done("submit", "2027-03-05")
	c.atRisk("2027-03-10", "book", false) // asks on March 19
	c.act("2027-03-10", Command{Type: "more_time", TaskID: "book", LinkID: "link1", AskOn: ptrTo("2027-03-21")})
	c.atRisk("2027-03-10", "book", true)
	c.act("2027-03-10", Command{Type: "more_time", TaskID: "book", LinkID: "link1", AskOn: ptrTo("2027-03-20")})
	c.atRisk("2027-03-10", "book", false)
	// Once it asks, the wait adds nothing: only the date itself can pass.
	c.atRisk("2027-03-20", "book", false)
	c.atRisk("2027-03-21", "book", true)
	c.atRisk("2027-03-04", "outside", false)
	c.atRisk("2027-03-05", "outside", true)
}

func ptrTo(s string) *string { return &s }

func TestTheGapIsASetting(t *testing.T) {
	c := newChart(t)
	c.state.Settings.GapDays = 0
	c.task("first", "")
	c.task("next", "2027-03-10")
	c.wait("next", "first", Delay{})
	c.needed("first", "2027-03-10")
}
