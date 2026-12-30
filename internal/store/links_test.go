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
	today := day("2027-03-01")
	measure := r.add(today, "Measure the office")
	desk := r.add(today, "Order a desk", after(measure, planner.Delay{}))
	shelves := r.add(today, "Order shelves")
	r.on(shelves, planner.Command{Type: "link", PrereqID: measure})

	v := r.card(today)
	equal(t, "actionable", ids(v.Open), []string{measure})
	equal(t, "waiting", ids(v.Waiting), []string{desk, shelves})
	r.refused(planner.CodeBlocked, planner.Command{Type: "complete", TaskID: desk, Rev: ptr(r.task(desk).Rev)})

	before := r.task(measure).Rev
	r.refused(planner.CodeCycle, planner.Command{Type: "link", TaskID: measure, Rev: &before, PrereqID: desk})
	r.refused(planner.CodeCycle, planner.Command{Type: "link", TaskID: measure, Rev: &before, PrereqID: measure})
	equal(t, "unchanged", r.task(measure).Rev, before)

	complete(r, measure)
	equal(t, "actionable", ids(r.card(today).Open), []string{desk, shelves})
	equal(t, "unlocks", r.count(desk, "unlocked")+r.count(shelves, "unlocked"), 2)

	complete(r, shelves)
	r.on(measure, planner.Command{Type: "reopen", Undo: true})
	v = r.card(today)
	equal(t, "waiting again", ids(v.Waiting), []string{desk})
	equal(t, "finished stays finished", ids(v.Completed), []string{shelves})
	equal(t, "history", r.history(measure), []string{"created", "completed", "completion_undone"})
}

func TestATaskListsTheQueueBehindIt(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := day("2027-03-01")
	measure := r.add(today, "Measure the office")
	desk := r.add(week("2027-03-01"), "Order a desk", after(measure, planner.Delay{Kind: planner.DelayDays, N: 1}))
	build := r.add(someday, "Build the desk", after(desk, planner.Delay{}))
	r.on(build, planner.Command{Type: "link", PrereqID: measure})
	paint := r.add(someday, "Paint the desk", after(build, planner.Delay{}))
	equal(t, "queue", ids(r.card(today).Open[0].Queue), []string{build, desk, paint})

	// Until the delay has passed, the finished task still leads to the desk.
	complete(r, measure)
	equal(t, "after completing", ids(r.card(today).Completed[0].Queue), []string{desk, build, paint})
	r.at("2027-03-02 09:00")
	equal(t, "after the delay", len(r.card(today).Completed[0].Queue), 0)
	equal(t, "behind the desk", ids(r.card(week("2027-03-01")).Open[0].Queue), []string{build, paint})
}

func TestDelaysAcrossClockChange(t *testing.T) {
	// Clocks go forward at 02:00 on 2027-03-14 in this zone.
	r := newRig(t, "2027-03-13 18:00")
	first := r.add(day("2027-03-13"), "Prime the wall")
	calendar := r.add(day("2027-03-14"), "Next day", after(first, planner.Delay{Kind: planner.DelayDays, N: 1}))
	hours := r.add(day("2027-03-14"), "A day later", after(first, planner.Delay{Kind: planner.DelayHours, N: 24}))
	complete(r, first)
	r.at("2027-03-13 23:59")
	equal(t, "calendar", r.task(calendar).Status, "waiting")
	r.at("2027-03-14 00:00")
	equal(t, "calendar", r.task(calendar).Status, "open")
	r.at("2027-03-14 18:59")
	equal(t, "24 hours", r.task(hours).Status, "waiting")
	r.at("2027-03-14 19:00")
	equal(t, "24 hours", r.task(hours).Status, "open")
}

func TestDayDelaysFollowTheTimeZone(t *testing.T) {
	for zone, midnight := range map[string]string{
		"America/Los_Angeles": "2027-03-03T08:00:00Z",
		"Asia/Tokyo":          "2027-03-03T15:00:00Z", // completed on March 2 there
	} {
		r := newRig(t, "2027-03-01 09:00")
		first := r.add(day("2027-03-01"), "Paint")
		second := r.add(someday, "Second coat", after(first, planner.Delay{Kind: planner.DelayDays, N: 2}))
		complete(r, first)
		r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr(zone)}})
		release, err := time.Parse(time.RFC3339, midnight)
		if err != nil {
			t.Fatal(err)
		}
		r.now = release.Add(-time.Minute)
		equal(t, zone+" before midnight", r.task(second).Status, "waiting")
		r.now = release
		equal(t, zone+" at midnight", r.task(second).Status, "open")
	}
}

func TestReopeningRestartsTheDelay(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(day("2027-03-01"), "Glue the joint")
	next := r.add(day("2027-03-05"), "Remove the clamps", after(first, planner.Delay{Kind: planner.DelayDays, N: 2}))
	complete(r, first)
	r.at("2027-03-02 09:00")
	r.on(first, planner.Command{Type: "reopen"})
	complete(r, first)
	r.at("2027-03-03 09:00")
	equal(t, "earlier timer", r.task(next).Status, "waiting")
	r.at("2027-03-04 00:00")
	equal(t, "new timer", r.task(next).Status, "open")
	r.wantCard(next, day("2027-03-05"))
}

func TestLateReleaseWaitsForScheduling(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(day("2027-03-04"), "Get the key")
	late := r.add(day("2027-03-02"), "Open the shed", after(first, planner.Delay{}))
	undated := r.add(someday, "Sort the shed", after(first, planner.Delay{}))
	future := r.add(day("2027-03-09"), "Paint the shed", after(first, planner.Delay{}))
	b := r.visit("2027-03-04 09:00")
	equal(t, "waiting behind", ids(b.Attention.WaitingBehind), []string{late})
	complete(r, first)
	for _, at := range []string{"2027-03-04 10:00", "2027-03-05 10:00"} {
		b = r.visit(at)
		equal(t, "available", ids(b.Attention.Available), []string{late, undated})
	}
	r.wantCard(late, day("2027-03-02"))
	r.wantCard(undated, someday)
	r.wantCard(future, day("2027-03-09"))
	equal(t, "no retroactive carryovers", r.count(late, "carried_over"), 0)

	r.on(late, planner.Command{Type: "move", Card: ptr(day("2027-03-12"))})
	r.on(undated, planner.Command{Type: "dismiss_available"})
	b = r.board()
	equal(t, "available", len(b.Attention.Available), 0)
	equal(t, "one active task", ids(r.card(day("2027-03-12")).Open), []string{late})
	r.wantCard(undated, someday)
}

func TestBlockedWorkStaysPutAndWarns(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(someday, "Hear back")
	id := r.add(day("2027-03-01"), "Sign the lease", due("2027-03-05"), after(first, planner.Delay{}))
	b := r.visit("2027-03-04 09:00")
	r.wantCard(id, day("2027-03-01"))
	equal(t, "warnings", ids(b.Attention.Warnings), []string{id})
	equal(t, "listed once", len(b.Attention.WaitingBehind), 0)
	equal(t, "actionable today", len(b.Cards[0].Open), 0)
	equal(t, "carryovers", r.task(id).Carryovers, 0)
	equal(t, "reviews", len(b.Attention.Reviews), 0)
}

func TestSeveralRequirements(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	visit := r.add(day("2027-03-01"), "Site visit")
	id := r.add(day("2027-03-05"), "Compare quotes", after(visit, planner.Delay{Kind: planner.DelayHours, N: 24}))
	r.on(id, planner.Command{Type: "add_condition", Text: ptr("the estimate"), Checkin: ptr("2027-03-05")})
	complete(r, visit)
	r.at("2027-03-02 10:00")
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
	today := day("2027-03-01")
	first := r.add(today, "Measure")
	id := r.add(today, "Order", after(first, planner.Delay{}))
	r.on(id, planner.Command{Type: "add_condition", Text: ptr("a reply")})
	link, condition := r.task(id).Blockers[0].LinkID, r.task(id).Blockers[1].ConditionID

	r.on(id, planner.Command{Type: "unlink", LinkID: link})
	equal(t, "still waiting for the reply", r.task(id).Status, "waiting")
	r.on(id, planner.Command{Type: "resolve_condition", ConditionID: condition})
	equal(t, "actionable", ids(r.card(today).Open), []string{first, id})

	r.on(id, planner.Command{Type: "reopen_condition", ConditionID: condition})
	equal(t, "waiting again", r.task(id).Status, "waiting")
	r.refused(planner.CodeNotFound, planner.Command{Type: "unlink", LinkID: link, Rev: ptr(r.task(id).Rev)})
}

func TestChangingADelayCountsFromTheCompletion(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(day("2027-03-01"), "Paint")
	id := r.add(day("2027-03-01"), "Second coat", after(first, planner.Delay{}))
	link := r.task(id).Blockers[0].LinkID
	setDelay := func(d planner.Delay) { r.on(id, planner.Command{Type: "set_delay", LinkID: link, Delay: &d}) }

	setDelay(planner.Delay{Kind: planner.DelayDays, N: 1})
	complete(r, first)
	r.at("2027-03-01 12:00")
	equal(t, "one day", r.task(id).Status, "waiting")
	setDelay(planner.Delay{Kind: planner.DelayHours, N: 2})
	equal(t, "two hours, already over", r.task(id).Status, "open")
	setDelay(planner.Delay{Kind: planner.DelayHours, N: 5})
	r.at("2027-03-01 13:59")
	equal(t, "five hours", r.task(id).Status, "waiting")
	r.at("2027-03-01 14:00")
	equal(t, "five hours", r.task(id).Status, "open")
}

func TestRemovingAPrerequisiteAsksFirst(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := day("2027-03-01")
	gone, other := r.add(today, "Old plan"), r.add(today, "New plan")
	free := r.add(today, "Released", after(gone, planner.Delay{}))
	drop := r.add(today, "Removed too", after(gone, planner.Delay{}))
	swap := r.add(today, "Replaced", after(gone, planner.Delay{Kind: planner.DelayDays, N: 1}))
	r.on(free, planner.Command{Type: "add_condition", Text: ptr("a reply")})

	remove := planner.Command{Type: "remove", TaskID: gone, Rev: ptr(r.task(gone).Rev)}
	e := r.refused(planner.CodeNeedsResolution, remove)
	affected := e.Details.([]planner.Affected)
	equal(t, "affected", len(affected), 3)
	equal(t, "nothing changed", ids(r.card(today).Waiting), []string{free, drop, swap})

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
	v := r.card(today)
	equal(t, "open", ids(v.Open), []string{gone, other})
	equal(t, "waiting", ids(v.Waiting), []string{free, drop, swap})
	b = r.task(swap).Blockers
	equal(t, "original link", []any{len(b), b[0].PrereqID}, []any{1, gone})
}

func TestReplacementCannotLoop(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := day("2027-03-01")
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
	first := r.add(day("2027-03-01"), "Measure")
	a := r.add(day("2027-03-01"), "Desk", after(first, planner.Delay{}))
	b := r.add(day("2027-03-01"), "Shelf", after(first, planner.Delay{}))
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

func TestLeapDayBirthday(t *testing.T) {
	r := newRig(t, "2027-01-10 09:00")
	r.do(planner.Command{Type: "save_birthday", Name: ptr("Robin Example"), Month: 2, Day: 29})
	want := map[string]string{
		"2027-02-26": "advance", "2027-02-27": "", "2027-02-28": "today", "2027-03-01": "",
		"2028-02-26": "", "2028-02-27": "advance", "2028-02-28": "", "2028-02-29": "today", "2028-03-01": "",
	}
	for _, d := range []string{"2027-02-26", "2027-02-27", "2027-02-28", "2027-03-01",
		"2028-02-26", "2028-02-27", "2028-02-28", "2028-02-29", "2028-03-01"} {
		got := ""
		if x := r.visit(d + " 09:00").Attention.Birthdays; len(x) > 0 {
			got = x[0].Kind
		}
		equal(t, d, got, want[d])
	}
	p, err := r.s.People()
	if err != nil {
		t.Fatal(err)
	}
	equal(t, "stored date", []int{p.Birthdays[0].Month, p.Birthdays[0].Day}, []int{2, 29})
	equal(t, "next", p.Birthdays[0].Next, "2029-02-28")
}

func TestBirthdayAcrossNewYear(t *testing.T) {
	r := newRig(t, "2026-12-01 09:00")
	r.do(planner.Command{Type: "save_birthday", Name: ptr("Sam Example"), Month: 1, Day: 2})
	kinds := func(dates ...string) (out []string) {
		for _, d := range dates {
			for _, b := range r.visit(d + " 09:00").Attention.Birthdays {
				out = append(out, d+" "+b.Kind)
			}
		}
		return out
	}
	equal(t, "reminders", kinds("2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"),
		[]string{"2026-12-31 advance", "2027-01-02 today"})

	b := r.visit("2027-12-31 09:00").Attention.Birthdays[0]
	r.do(planner.Command{Type: "birthday_contacted", PersonID: b.ID, Rev: &b.Rev, On: b.On})
	equal(t, "handled", len(kinds("2027-12-31", "2028-01-02")), 0)
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{BirthdayLead: ptr(5)}})
	equal(t, "next year", kinds("2028-12-28", "2028-12-31", "2029-01-02"),
		[]string{"2028-12-28 advance", "2029-01-02 today"})
}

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
	r.do(planner.Command{Type: "save_birthday", Name: ptr("Sam Example"), Month: 3, Day: 3})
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

	birthday := func(b planner.BirthdayReminder, undo bool) {
		t.Helper()
		r.do(planner.Command{Type: "birthday_contacted", PersonID: b.ID, Rev: &b.Rev, On: b.On, Undo: undo})
	}
	birthday(a.Birthdays[0], false)
	a = r.board().Attention
	equal(t, "birthday done", []int{len(a.Birthdays), len(a.BirthdaysDone)}, []int{0, 1})
	birthday(a.BirthdaysDone[0], true)
	a = r.board().Attention
	equal(t, "birthday undone", []int{len(a.Birthdays), len(a.BirthdaysDone)}, []int{1, 0})
}

func TestUndoingARemovalUsesThePrerequisitesNewState(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(day("2027-03-01"), "Measure")
	second := r.add(day("2027-03-01"), "Order", after(first, planner.Delay{}))
	link := r.task(second).Blockers[0].LinkID
	removal := r.nextID()
	r.on(first, planner.Command{ID: removal, Type: "remove",
		Resolutions: map[string]planner.Resolution{link: {Do: "remove"}}})
	r.on(first, planner.Command{Type: "restore"})
	complete(r, first)
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	equal(t, "status", r.task(second).Status, "open")
}

func TestLateBirthdayAnswerKeepsNextYear(t *testing.T) {
	r := newRig(t, "2027-01-02 09:00")
	r.do(planner.Command{Type: "save_birthday", Name: ptr("Sam Example"), Month: 1, Day: 2})
	b := r.board().Attention.Birthdays[0]
	contacted := planner.Command{Type: "birthday_contacted", PersonID: b.ID, Rev: &b.Rev, On: b.On}
	r.at("2027-01-03 09:00")
	r.do(contacted)
	equal(t, "next year", len(r.visit("2027-12-31 09:00").Attention.Birthdays), 1)
	contacted.Rev, contacted.On = &r.board().Attention.Birthdays[0].Rev, "2027-01-05"
	r.refused(planner.CodeInvalid, contacted)
}

func TestUndoingARemovalKeepsWorkThatWasNotDue(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(day("2027-03-01"), "Measure")
	second := r.add(day("2027-03-02"), "Order", after(first, planner.Delay{}))
	removeAndUndo := func() {
		id := r.nextID()
		r.on(second, planner.Command{ID: id, Type: "remove"})
		r.do(planner.Command{Type: "undo_remove", UndoActionID: id})
	}
	r.at("2027-03-04 09:00")
	removeAndUndo()
	r.wantCard(second, day("2027-03-02"))
	equal(t, "waiting", r.task(second).Status, "waiting")

	complete(r, first)
	removeAndUndo()
	r.wantCard(second, day("2027-03-02"))
	equal(t, "newly available", ids(r.board().Attention.Available), []string{second})
}

func TestWorkThatComesBackBlockedIsNotOffered(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(day("2027-03-01"), "Measure")
	finished := r.add(someday, "Order", after(first, planner.Delay{}))
	removed := r.add(day("2027-03-02"), "Paint", after(first, planner.Delay{}))
	r.at("2027-03-04 09:00")
	complete(r, first)
	equal(t, "available", len(r.board().Attention.Available), 2)
	complete(r, finished)
	r.on(removed, planner.Command{Type: "remove"})
	r.on(first, planner.Command{Type: "reopen"})
	r.on(finished, planner.Command{Type: "reopen"})
	r.on(removed, planner.Command{Type: "restore"})
	for _, id := range []string{finished, removed} {
		equal(t, "status", r.task(id).Status, "waiting")
	}
	b := r.board()
	equal(t, "available", len(b.Attention.Available), 0)
	equal(t, "waiting behind", ids(b.Attention.WaitingBehind), []string{removed})
}

func TestBlockedWorkWarnsFromTheDayARuleWouldMoveIt(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(someday, "Hear back")
	id := r.add(month("2027-03-01"), "Sign the lease", due("2027-03-20"), after(first, planner.Delay{}))
	equal(t, "early", len(r.visit("2027-03-12 09:00").Attention.Warnings), 0)
	equal(t, "warnings", ids(r.visit("2027-03-13 09:00").Attention.Warnings), []string{id})
	r.wantCard(id, month("2027-03-01"))
}

func TestDeletedPeopleLeaveNoTrace(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	birthday := r.do(planner.Command{Type: "save_birthday", Name: ptr("Robin Example"), Month: 3, Day: 1}).SubjectID
	contact := r.do(planner.Command{Type: "save_contact", Name: ptr("Kim Example"), Flagged: ptr(true)}).SubjectID
	b, f := r.board().Attention.Birthdays[0], r.board().Attention.FollowUps[0]
	r.do(planner.Command{Type: "birthday_contacted", PersonID: birthday, Rev: &b.Rev, On: b.On})
	p, err := r.s.People()
	if err != nil {
		t.Fatal(err)
	}
	r.refused(planner.CodeConflict, planner.Command{Type: "delete_birthday", PersonID: birthday, Rev: &b.Rev})
	r.do(planner.Command{Type: "delete_birthday", PersonID: birthday, Rev: &p.Birthdays[0].Rev})
	r.do(planner.Command{Type: "delete_contact", PersonID: contact, Rev: &f.Rev})

	e, err := r.s.Export()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(e)
	if err != nil {
		t.Fatal(err)
	}
	for _, trace := range []string{"Robin Example", "Kim Example", birthday, contact} {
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
	today := day("2027-03-01")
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
	today, wait := day("2027-03-01"), planner.Delay{Kind: planner.DelayDays, N: 3}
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
	r.visit("2027-03-08 09:00")
	equal(t, "then is free", r.task(free).Status, "open")
}

func TestReleasedWorkAsksOnlyForADate(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(someday, "Get the key")
	second := r.add(day("2027-03-01"), "Open the shed")
	equal(t, "asks", len(r.visit("2027-03-04 09:00").Attention.Reviews), 1)
	r.on(second, planner.Command{Type: "link", PrereqID: first})
	r.visit("2027-03-06 09:00")
	complete(r, first)
	a := r.board().Attention
	equal(t, "reviews and available", []any{len(a.Reviews), ids(a.Available)}, []any{0, []string{second}})
}
