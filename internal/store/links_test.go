package store

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

func complete(r *rig, id string) { r.t.Helper(); r.on(id, planner.Command{Type: "complete"}) }

func TestFollowUpWaitsForItsPrerequisite(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := inSoon
	measure := r.add(today, "Measure the office")
	desk := r.add(today, "Order a desk", after(measure, planner.Delay{}))
	shelves := r.add(today, "Order shelves")
	r.on(shelves, planner.Command{Type: "link", PrereqID: measure})

	v := r.list(today)
	equal(t, "actionable", ids(v.Open), []string{measure})
	equal(t, "waiting", ids(v.Waiting), []string{desk, shelves})
	r.refused(planner.CodeBlocked, planner.Command{Type: "complete", TaskID: desk, Rev: ptr(r.task(desk).Rev)})

	before := r.task(measure).Rev
	r.refused(planner.CodeCycle, planner.Command{Type: "link", TaskID: measure, Rev: &before, PrereqID: desk})
	r.refused(planner.CodeCycle, planner.Command{Type: "link", TaskID: measure, Rev: &before, PrereqID: measure})
	equal(t, "unchanged", r.task(measure).Rev, before)

	complete(r, measure)
	equal(t, "actionable", ids(r.list(today).Open), []string{desk, shelves})
	equal(t, "unlocks", r.count(desk, "unlocked")+r.count(shelves, "unlocked"), 2)

	complete(r, shelves)
	r.on(measure, planner.Command{Type: "reopen", Undo: true})
	v = r.list(today)
	equal(t, "waiting again", ids(v.Waiting), []string{desk})
	equal(t, "finished stays finished", ids(v.Completed), []string{shelves})
	equal(t, "history", r.history(measure), []string{"created", "completed", "completion_undone"})
}

func TestATaskListsTheQueueBehindIt(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	measure := r.add(inNow, "Measure the office")
	desk := r.add(inSoon, "Order a desk", after(measure, planner.Delay{Kind: planner.DelayDays, N: 1}))
	build := r.add(inEventually, "Build the desk", after(desk, planner.Delay{}))
	r.on(build, planner.Command{Type: "link", PrereqID: measure})
	paint := r.add(inEventually, "Paint the desk", after(build, planner.Delay{}))
	equal(t, "queue", ids(r.list(inNow).Open[0].Queue), []string{build, desk, paint})

	// Until the wait is answered, the finished task still leads to the desk.
	complete(r, measure)
	equal(t, "after completing", ids(r.list(inNow).Completed[0].Queue), []string{desk, build, paint})
	r.on(desk, planner.Command{Type: "end_wait", LinkID: r.task(desk).Blockers[0].LinkID})
	equal(t, "after the answer", len(r.list(inNow).Completed[0].Queue), 0)
	equal(t, "behind the desk", ids(r.list(inSoon).Open[0].Queue), []string{build, paint})
}

func TestWaitsAskAndNeverEndByThemselves(t *testing.T) {
	// Clocks go forward at 02:00 on 2027-03-14 in this zone.
	r := newRig(t, "2027-03-13 18:00")
	first := r.add(inNow, "Prime the wall")
	calendar := r.add(inSoon, "Next day", after(first, planner.Delay{Kind: planner.DelayDays, N: 1}))
	hours := r.add(inSoon, "A day later", after(first, planner.Delay{Kind: planner.DelayHours, N: 24}))
	complete(r, first)
	asks := func(at string) []string {
		t.Helper()
		out := []string{}
		for _, a := range r.visit(at).Attention.Asks {
			out = append(out, a.Task.ID)
		}
		return out
	}
	equal(t, "before midnight", asks("2027-03-13 23:59"), []string{})
	equal(t, "calendar", asks("2027-03-14 00:00"), []string{calendar})
	equal(t, "24 hours", asks("2027-03-14 18:59"), []string{calendar})
	equal(t, "24 hours", len(asks("2027-03-14 19:00")), 2)

	// The Mac was off for weeks: it still asks.
	r.restart()
	equal(t, "weeks later", len(asks("2027-04-20 09:00")), 2)
	equal(t, "status", []string{r.task(calendar).Status, r.task(hours).Status}, []string{"waiting", "waiting"})

	link := r.task(calendar).Blockers[0].LinkID
	r.on(calendar, planner.Command{Type: "end_wait", LinkID: link})
	equal(t, "answered", []any{r.task(calendar).Status, r.task(calendar).Ready}, []any{"open", true})
	r.on(calendar, planner.Command{Type: "end_wait", LinkID: link, Undo: true})
	equal(t, "undone", len(r.board().Attention.Asks), 2)
	equal(t, "history", r.history(calendar), []string{"created", "linked", "blocked", "wait_ended", "unlocked", "wait_end_undone", "blocked"})
}

func TestMoreTimeAsksAgainLater(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inNow, "Submit the application")
	next := r.add(inSoon, "Book flights", after(first, planner.Delay{Kind: planner.DelayDays, N: 2}))
	link := r.task(next).Blockers[0].LinkID
	more := func(on string) planner.Command {
		return planner.Command{Type: "more_time", TaskID: next, Rev: ptr(r.task(next).Rev), LinkID: link, AskOn: &on}
	}
	r.refused(planner.CodeBlocked, more("2027-03-10"))
	r.refused(planner.CodeBlocked, planner.Command{Type: "end_wait", TaskID: next, Rev: ptr(r.task(next).Rev), LinkID: link})
	complete(r, first)
	r.at("2027-03-03 09:00")
	equal(t, "asks", len(r.board().Attention.Asks), 1)
	r.refused(planner.CodeInvalid, more("2027-03-03"))
	r.do(more("2027-03-10"))
	asks := func(at string) int { t.Helper(); return len(r.visit(at).Attention.Asks) }
	equal(t, "quiet", asks("2027-03-09 23:00"), 0)

	// The chosen day survives a new time zone, and an undone removal.
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr("America/New_York")}})
	removal := r.nextID()
	r.on(first, planner.Command{ID: removal, Type: "remove", Resolutions: map[string]planner.Resolution{link: {Do: "release"}}})
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	equal(t, "still quiet", asks("2027-03-09 22:59"), 0)
	equal(t, "asks at midnight there", asks("2027-03-09 23:00"), 1)

	// Reopening the first task forgets it.
	r.on(first, planner.Command{Type: "reopen"})
	equal(t, "after reopening", len(r.board().Attention.Asks), 0)
	complete(r, first)
	equal(t, "counts in full", asks("2027-03-11 22:59"), 0)
	equal(t, "asks", asks("2027-03-11 23:00"), 1)
}

func TestAnUnansweredWaitStaysUnanswered(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inNow, "Paint")
	next := r.add(inSoon, "Hang shelves", after(first, planner.Delay{Kind: planner.DelayDays, N: 1}))
	complete(r, first)
	r.at("2027-03-05 09:00")
	removal := r.nextID()
	r.on(next, planner.Command{ID: removal, Type: "remove"})
	equal(t, "asks about nothing", len(r.board().Attention.Asks), 0)
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr("Asia/Tokyo")}})
	equal(t, "status", r.task(next).Status, "waiting")
	equal(t, "asks", len(r.board().Attention.Asks), 1)

	// An answer survives the same changes.
	r.on(next, planner.Command{Type: "end_wait", LinkID: r.task(next).Blockers[0].LinkID})
	removal = r.nextID()
	r.on(next, planner.Command{ID: removal, Type: "remove"})
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr(testZone)}})
	equal(t, "still answered", r.task(next).Status, "open")
}

func TestWaitingWorkNeverReachesNow(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	first := r.add(topic, "Photos")
	next := r.add(topic, "Visa", after(first, planner.Delay{}))
	outOfNow := func(id string, h planner.Home) {
		t.Helper()
		r.wantHome(id, h)
		equal(t, "in now", r.task(id).InNow, false)
		v := r.list(inNow)
		for _, shown := range append(ids(v.Open), ids(v.Waiting)...) {
			if shown == id {
				t.Fatal("a waiting task is in Now")
			}
		}
	}
	e := r.refused(planner.CodeBlocked, planner.Command{Type: "move", TaskID: next, Rev: ptr(r.task(next).Rev), Home: &inNow})
	if !strings.Contains(e.Message, "Photos") {
		t.Errorf("the refusal does not name what is in the way: %s", e.Message)
	}
	r.refused(planner.CodeBlocked, planner.Command{Type: "create", Text: ptr("New"), Home: &inNow, PrereqID: first})

	// Starting to wait takes a task out of Now: a new link, something outside,
	// a reopened prerequisite.
	single, both := r.add(inNow, "Single"), r.add(topic, "Both")
	r.move(both, inNow)
	r.on(single, planner.Command{Type: "link", PrereqID: first})
	r.on(both, planner.Command{Type: "add_condition", Text: ptr("a reply")})
	outOfNow(single, inSoon)
	outOfNow(both, topic)
	complete(r, first)
	outOfNow(single, inSoon)
	r.move(single, inNow)
	r.on(first, planner.Command{Type: "reopen"})
	outOfNow(single, inSoon)

	// So does taking back a move or a removal, and restoring.
	free := r.add(inNow, "Free")
	moved := r.move(free, inEventually).ID
	r.on(free, planner.Command{Type: "link", PrereqID: first})
	r.do(planner.Command{Type: "undo_move", TaskID: free, Rev: ptr(r.task(free).Rev), UndoActionID: moved})
	outOfNow(free, inSoon)
	complete(r, first)
	r.move(single, inNow)
	r.on(single, planner.Command{Type: "remove"})
	r.on(first, planner.Command{Type: "reopen"})
	r.on(single, planner.Command{Type: "restore"})
	outOfNow(single, inSoon)

	link := r.task(single).Blockers[0].LinkID
	removal := r.nextID()
	r.on(first, planner.Command{ID: removal, Type: "remove", Resolutions: map[string]planner.Resolution{
		link: {Do: "release"}, r.task(free).Blockers[0].LinkID: {Do: "release"}, r.task(next).Blockers[0].LinkID: {Do: "release"}}})
	r.move(single, inNow)
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	outOfNow(single, inSoon)
}

func TestAFollowUpStartsBesideTheTaskItFollows(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Eventually)
	follow := func(id string) string {
		return r.do(planner.Command{Type: "create", Text: ptr("Next"), PrereqID: id}).SubjectID
	}
	r.wantHome(follow(r.add(topic, "Photos")), topic)
	r.wantHome(follow(r.add(inEventually, "Someday")), inEventually)
	r.wantHome(follow(r.add(inNow, "Today")), inSoon)
	r.refused(planner.CodeInvalid, planner.Command{Type: "create", Text: ptr("Nowhere")})
}

func TestCloseWorkHeldUpByTheOutsideIsNamedInNow(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first, other := r.add(inSoon, "Submit"), r.add(inSoon, "Something else")
	next := r.add(inEventually, "Book", due("2027-03-20"), after(first, planner.Delay{Kind: planner.DelayDays, N: 14}))
	r.on(next, planner.Command{Type: "link", PrereqID: other})
	r.on(next, planner.Command{Type: "add_condition", Text: ptr("the quote"), Checkin: ptr("2027-03-16")})
	complete(r, first)
	equal(t, "early", len(r.visit("2027-03-12 09:00").Attention.Held), 0)
	held := r.visit("2027-03-13 09:00").Attention.Held
	equal(t, "one line", []any{len(held), held[0].Task.ID, held[0].Date, len(held[0].Blockers)}, []any{1, next, "2027-03-20", 2})
	// What Horizon asks about, or reminds to check, has its own line.
	a := r.visit("2027-03-16 09:00").Attention
	equal(t, "own lines", []int{len(a.Held), len(a.Asks), len(a.Checkins)}, []int{0, 1, 1})
}

func TestDayDelaysFollowTheTimeZone(t *testing.T) {
	for zone, midnight := range map[string]string{
		"America/Los_Angeles": "2027-03-03T08:00:00Z",
		"Asia/Tokyo":          "2027-03-03T15:00:00Z", // completed on March 2 there
	} {
		r := newRig(t, "2027-03-01 09:00")
		first := r.add(inNow, "Paint")
		r.add(inSoon, "Second coat", after(first, planner.Delay{Kind: planner.DelayDays, N: 2}))
		complete(r, first)
		r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr(zone)}})
		over, err := time.Parse(time.RFC3339, midnight)
		if err != nil {
			t.Fatal(err)
		}
		r.now = over.Add(-time.Minute)
		equal(t, zone+" before midnight", len(r.board().Attention.Asks), 0)
		r.now = over
		equal(t, zone+" at midnight", len(r.board().Attention.Asks), 1)
	}
}

func TestReopeningRestartsTheWait(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inNow, "Glue the joint")
	next := r.add(inSoon, "Remove the clamps", after(first, planner.Delay{Kind: planner.DelayDays, N: 2}))
	complete(r, first)
	r.on(next, planner.Command{Type: "end_wait", LinkID: r.task(next).Blockers[0].LinkID})
	r.at("2027-03-02 09:00")
	r.on(first, planner.Command{Type: "reopen"})
	equal(t, "answer forgotten", r.task(next).Status, "waiting")
	complete(r, first)
	equal(t, "earlier timer", len(r.visit("2027-03-03 09:00").Attention.Asks), 0)
	equal(t, "new timer", len(r.visit("2027-03-04 00:00").Attention.Asks), 1)
}

func TestSeveralRequirements(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	visit := r.add(inSoon, "Site visit")
	id := r.add(inSoon, "Compare quotes", after(visit, planner.Delay{Kind: planner.DelayHours, N: 24}))
	r.on(id, planner.Command{Type: "add_condition", Text: ptr("the estimate"), Checkin: ptr("2027-03-05")})
	complete(r, visit)
	r.at("2027-03-02 10:00")
	r.on(id, planner.Command{Type: "end_wait", LinkID: r.task(id).Blockers[0].LinkID})
	r.restart()
	equal(t, "estimate still missing", r.task(id).Status, "waiting")

	b := r.visit("2027-03-05 09:00")
	equal(t, "check-ins", len(b.Attention.Checkins), 1)
	x := b.Attention.Checkins[0]
	equal(t, "check-in", []any{x.Task.ID, x.Text, x.Due}, []any{id, "the estimate", "2027-03-05"})
	// Acknowledging the reminder leaves the task waiting.
	r.on(id, planner.Command{Type: "set_checkin", ConditionID: x.ConditionID, Checkin: ptr("2027-03-12")})
	equal(t, "check-ins", len(r.board().Attention.Checkins), 0)
	equal(t, "status", r.task(id).Status, "waiting")
	r.on(id, planner.Command{Type: "resolve_condition", ConditionID: x.ConditionID})
	equal(t, "status", r.task(id).Status, "open")
	equal(t, "unlocks", r.count(id, "unlocked"), 1)
}

func TestStoppingOneWaitKeepsTheOthers(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := inSoon
	first := r.add(today, "Measure")
	id := r.add(today, "Order", after(first, planner.Delay{}))
	r.on(id, planner.Command{Type: "add_condition", Text: ptr("a reply")})
	link, condition := r.task(id).Blockers[0].LinkID, r.task(id).Blockers[1].ConditionID

	r.on(id, planner.Command{Type: "unlink", LinkID: link})
	equal(t, "still waiting for the reply", r.task(id).Status, "waiting")
	r.on(id, planner.Command{Type: "resolve_condition", ConditionID: condition})
	equal(t, "actionable", ids(r.list(today).Open), []string{first, id})

	r.on(id, planner.Command{Type: "reopen_condition", ConditionID: condition})
	equal(t, "waiting again", r.task(id).Status, "waiting")
	r.refused(planner.CodeNotFound, planner.Command{Type: "unlink", LinkID: link, Rev: ptr(r.task(id).Rev)})
}

func TestChangingAWaitCountsFromTheCompletion(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inNow, "Paint")
	id := r.add(inSoon, "Second coat", after(first, planner.Delay{}))
	link := r.task(id).Blockers[0].LinkID
	setDelay := func(d planner.Delay) { r.on(id, planner.Command{Type: "set_delay", LinkID: link, Delay: &d}) }
	asks := func() int { t.Helper(); return len(r.board().Attention.Asks) }

	setDelay(planner.Delay{Kind: planner.DelayDays, N: 1})
	complete(r, first)
	r.at("2027-03-01 12:00")
	equal(t, "one day", asks(), 0)
	setDelay(planner.Delay{Kind: planner.DelayHours, N: 2})
	equal(t, "two hours, already over", asks(), 1)
	r.on(id, planner.Command{Type: "end_wait", LinkID: link})
	setDelay(planner.Delay{Kind: planner.DelayHours, N: 2})
	equal(t, "the same wait keeps its answer", r.task(id).Status, "open")
	setDelay(planner.Delay{Kind: planner.DelayHours, N: 5})
	equal(t, "an answered wait counts again", []any{r.task(id).Status, asks()}, []any{"waiting", 0})
	r.at("2027-03-01 14:00")
	equal(t, "five hours", asks(), 1)
	setDelay(planner.Delay{})
	equal(t, "no wait", r.task(id).Status, "open")
}

func TestRemovingAPrerequisiteAsksFirst(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := inSoon
	gone, other := r.add(today, "Old plan"), r.add(today, "New plan")
	free := r.add(today, "Released", after(gone, planner.Delay{}))
	drop := r.add(today, "Removed too", after(gone, planner.Delay{}))
	swap := r.add(today, "Replaced", after(gone, planner.Delay{Kind: planner.DelayDays, N: 1}))
	r.on(free, planner.Command{Type: "add_condition", Text: ptr("a reply")})

	remove := planner.Command{Type: "remove", TaskID: gone, Rev: ptr(r.task(gone).Rev)}
	e := r.refused(planner.CodeNeedsResolution, remove)
	affected := e.Details.([]planner.Affected)
	equal(t, "affected", len(affected), 3)
	equal(t, "nothing changed", ids(r.list(today).Waiting), []string{free, drop, swap})

	answers := map[string]planner.Resolution{}
	for _, a := range affected {
		answers[a.LinkID] = map[string]planner.Resolution{
			free: {Do: "release"}, drop: {Do: "remove"}, swap: {Do: "replace", ReplacementID: other},
		}[a.TaskID]
	}
	remove.Resolutions = answers
	ack := r.do(remove)
	equal(t, "removed too", r.task(drop).Status, "archived")
	equal(t, "keeps its other condition", r.task(free).Status, "waiting")
	b := r.task(swap).Blockers
	equal(t, "replacement", []any{len(b), b[0].PrereqID, b[0].Delay.N}, []any{1, other, 1})

	r.do(planner.Command{Type: "undo_remove", UndoActionID: ack.ID})
	v := r.list(today)
	equal(t, "open", ids(v.Open), []string{gone, other})
	equal(t, "waiting", ids(v.Waiting), []string{free, drop, swap})
	b = r.task(swap).Blockers
	equal(t, "original link", []any{len(b), b[0].PrereqID}, []any{1, gone})
}

func TestReplacementCannotLoop(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := inSoon
	a := r.add(today, "A")
	b := r.add(today, "B", after(a, planner.Delay{}))
	c := r.add(today, "C", after(b, planner.Delay{}))
	link := r.task(b).Blockers[0].LinkID
	r.refused(planner.CodeCycle, planner.Command{Type: "remove", TaskID: a, Rev: ptr(r.task(a).Rev),
		Resolutions: map[string]planner.Resolution{link: {Do: "replace", ReplacementID: c}}})
	equal(t, "still there", r.task(a).Status, "open")
}

func TestSharedPrerequisiteUnlocksEachDependentOnce(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inSoon, "Measure")
	a := r.add(inSoon, "Desk", after(first, planner.Delay{}))
	b := r.add(inSoon, "Shelf", after(first, planner.Delay{}))
	failing := true
	r.s.opt.BeforeCommit = func() error {
		if failing {
			return errInterrupted
		}
		return nil
	}
	finish := planner.Command{ID: "finish-measuring", Type: "complete", TaskID: first, Rev: ptr(r.task(first).Rev)}
	if _, err := r.s.Do(finish); err == nil {
		t.Fatal("the interrupted action reported success")
	}
	failing = false
	equal(t, "nothing saved", []any{r.task(first).Status, r.count(first, "completed"), r.task(a).Status}, []any{"open", 0, "waiting"})
	r.do(finish)
	equal(t, "duplicate", r.do(finish).Duplicate, true)
	for _, id := range []string{a, b} {
		equal(t, "status", r.task(id).Status, "open")
		equal(t, "unlocks", r.count(id, "unlocked"), 1)
	}
	equal(t, "completions", r.count(first, "completed"), 1)
}

// ---- people ----

func TestFlaggedContactAppearsOnce(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.do(planner.Command{Type: "save_contact", Name: ptr("Alex Example"), Flagged: ptr(true)})
	r.do(planner.Command{Type: "save_contact", Name: ptr("Kim Example")})
	f := r.board().Attention.FollowUps
	equal(t, "follow-ups", []any{len(f), f[0].Name}, []any{1, "Alex Example"})
	r.do(planner.Command{Type: "contact_contacted", PersonID: f[0].ID, Rev: &f[0].Rev})
	equal(t, "follow-ups", len(r.board().Attention.FollowUps), 0)
}

func TestContactReminderLeavesTheNameAlone(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.do(planner.Command{Type: "save_contact", Name: ptr("Kim Example")})
	person, err := r.s.People()
	if err != nil {
		t.Fatal(err)
	}
	kim := person.Contacts[0]
	r.do(planner.Command{Type: "save_contact", PersonID: kim.ID, Rev: &kim.Rev, Flagged: ptr(true)})
	f := r.board().Attention.FollowUps
	equal(t, "follow-ups", []any{len(f), f[0].Name}, []any{1, "Kim Example"})
	if _, err := r.s.Do(planner.Command{ID: "nameless-contact", Type: "save_contact", Flagged: ptr(true)}); err == nil {
		t.Fatal("a new contact was saved without a name")
	}
}

func TestContactingSomeoneCanBeUndone(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.do(planner.Command{Type: "save_contact", Name: ptr("Alex Example"), Flagged: ptr(true)})
	contact := func(c planner.ContactView, undo bool) {
		t.Helper()
		r.do(planner.Command{Type: "contact_contacted", PersonID: c.ID, Rev: &c.Rev, Undo: undo})
	}
	contact(r.board().Attention.FollowUps[0], false)

	a := r.visit("2027-03-03 09:00").Attention
	equal(t, "done on an earlier day", len(a.FollowUpsDone), 0)
	person, err := r.s.People()
	if err != nil {
		t.Fatal(err)
	}
	// A second answer on one day must not lose the date before it.
	contact(person.Contacts[0], false)
	contact(r.board().Attention.FollowUpsDone[0], false)
	contact(r.board().Attention.FollowUpsDone[0], true)
	a = r.board().Attention
	if person, err = r.s.People(); err != nil {
		t.Fatal(err)
	}
	alex := person.Contacts[0]
	equal(t, "contact", []any{len(a.FollowUpsDone), len(a.FollowUps), alex.LastContacted}, []any{0, 0, planner.Date("2027-03-01")})
	r.refused(planner.CodeInvalid, planner.Command{Type: "contact_contacted", PersonID: alex.ID, Rev: &alex.Rev, Undo: true})
}

func TestUndoingARemovalUsesThePrerequisitesNewState(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inSoon, "Measure")
	second := r.add(inSoon, "Order", after(first, planner.Delay{}))
	link := r.task(second).Blockers[0].LinkID
	removal := r.nextID()
	r.on(first, planner.Command{ID: removal, Type: "remove",
		Resolutions: map[string]planner.Resolution{link: {Do: "remove"}}})
	r.on(first, planner.Command{Type: "restore"})
	complete(r, first)
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	equal(t, "status", r.task(second).Status, "open")
}

func TestUndoingARemovalKeepsItsPlace(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	first := r.add(topic, "Measure")
	second := r.add(topic, "Order", after(first, planner.Delay{}))
	removeAndUndo := func() {
		id := r.nextID()
		r.on(second, planner.Command{ID: id, Type: "remove"})
		r.do(planner.Command{Type: "undo_remove", UndoActionID: id})
	}
	removeAndUndo()
	r.wantHome(second, topic)
	equal(t, "waiting", r.task(second).Status, "waiting")
	complete(r, first)
	r.move(second, inNow)
	removeAndUndo()
	r.wantHome(second, topic)
	equal(t, "ready and in now", []any{r.task(second).Ready, r.task(second).InNow}, []any{true, true})
}

func TestDeletedPeopleLeaveNoTrace(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	yearly := r.saveAnnual("Robin Example", planner.Birthday, 3, 1, nil)
	contact := r.do(planner.Command{Type: "save_contact", Name: ptr("Kim Example"), Flagged: ptr(true)}).SubjectID
	a, f := r.board().Attention.Annual[0], r.board().Attention.FollowUps[0]
	r.settle(a, false)
	r.refused(planner.CodeConflict, planner.Command{Type: "delete_annual", AnnualID: yearly, Rev: &a.Rev})
	r.do(planner.Command{Type: "delete_annual", AnnualID: yearly, Rev: &r.annual()[0].Rev})
	r.do(planner.Command{Type: "delete_contact", PersonID: contact, Rev: &f.Rev})

	e, err := r.s.Export()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(e)
	if err != nil {
		t.Fatal(err)
	}
	for _, trace := range []string{"Robin Example", "Kim Example", yearly, contact} {
		if strings.Contains(string(raw), trace) {
			t.Errorf("%q is still stored: %s", trace, raw)
		}
	}
}

func TestUndoingAContactKeepsNoReminderThatWasNotThere(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.do(planner.Command{Type: "save_contact", Name: ptr("Kim Example"), Flagged: ptr(false)})
	kim := func() planner.ContactView {
		t.Helper()
		people, err := r.s.People()
		if err != nil {
			t.Fatal(err)
		}
		return people.Contacts[0]
	}
	contact := func(undo bool) {
		t.Helper()
		r.do(planner.Command{Type: "contact_contacted", PersonID: kim().ID, Rev: ptr(kim().Rev), Undo: undo})
	}
	contact(false)
	contact(true)
	equal(t, "without a reminder", []any{kim().Flagged, kim().LastContacted}, []any{false, planner.Date("")})

	// A reminder set after the first contact of a day is what the second one answers.
	contact(false)
	r.do(planner.Command{Type: "save_contact", PersonID: kim().ID, Rev: ptr(kim().Rev), Name: ptr("Kim Example"), Flagged: ptr(true)})
	contact(false)
	contact(true)
	equal(t, "with a reminder", kim().Flagged, true)
}

func TestUndoingARemovalNeverLoops(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := inSoon
	gone, other := r.add(today, "Old plan"), r.add(today, "New plan")
	drop := r.add(today, "Removed too", after(gone, planner.Delay{}))
	swap := r.add(today, "Replaced", after(gone, planner.Delay{}))
	removal := r.nextID()
	r.on(gone, planner.Command{ID: removal, Type: "remove", Resolutions: map[string]planner.Resolution{
		r.task(drop).Blockers[0].LinkID: {Do: "remove"},
		r.task(swap).Blockers[0].LinkID: {Do: "replace", ReplacementID: other}}})
	r.on(gone, planner.Command{Type: "restore"})
	r.on(gone, planner.Command{Type: "link", PrereqID: swap})

	r.refused(planner.CodeCycle, planner.Command{Type: "undo_remove", UndoActionID: removal})
	b := r.task(swap).Blockers
	equal(t, "keeps the replacement", []any{len(b), b[0].PrereqID}, []any{1, other})
	equal(t, "nothing came back", r.task(drop).Status, "archived")
}

func TestUndoingARemovalCountsFromTheLatestCompletion(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today, wait := inSoon, planner.Delay{Kind: planner.DelayDays, N: 3}
	first := r.add(today, "Paint")
	drop, free := r.add(today, "Hang shelves", after(first, wait)), r.add(today, "Move in", after(first, wait))
	complete(r, first)
	removal := r.nextID()
	r.on(first, planner.Command{ID: removal, Type: "remove", Resolutions: map[string]planner.Resolution{
		r.task(drop).Blockers[0].LinkID: {Do: "remove"}, r.task(free).Blockers[0].LinkID: {Do: "release"}}})
	r.on(first, planner.Command{Type: "restore"})
	r.on(first, planner.Command{Type: "reopen"})
	r.at("2027-03-05 09:00")
	complete(r, first)
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	equal(t, "waits in full", r.task(free).Status, "waiting")
	equal(t, "asks too early", len(r.visit("2027-03-07 23:00").Attention.Asks), 0)
	equal(t, "then asks", len(r.visit("2027-03-08 00:00").Attention.Asks), 2)
}
