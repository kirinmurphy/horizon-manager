package store

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

// 2027-03-01 is a Monday and the first of a month.

func TestMoveKeepsOneTaskWithNotesOnFormerCards(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(month("2027-03-01"), "Service the car")
	r.on(id, planner.Command{Type: "move", Card: ptr(week("2027-03-01"))})
	r.on(id, planner.Command{Type: "move", Card: ptr(day("2027-03-02"))})

	got := r.task(id)
	equal(t, "card", got.Card, day("2027-03-02"))
	equal(t, "deadline", got.Deadline, "")
	for _, c := range []planner.Card{month("2027-03-01"), week("2027-03-01")} {
		v := r.card(c)
		if len(v.Open) != 0 || len(v.Notes) != 1 || v.Notes[0].TaskID != id {
			t.Fatalf("%v: open %v, notes %v", c, v.Open, v.Notes)
		}
	}

	// Midnight turns Tomorrow into Today without any event, count or note.
	before := r.history(id)
	b := r.visit("2027-03-02 00:00")
	equal(t, "today", ids(b.Cards[0].Open), []string{id})
	equal(t, "carryovers", r.task(id).Carryovers, 0)
	equal(t, "history", r.history(id), before)
	equal(t, "notes", len(b.Cards[0].Notes)+len(r.card(day("2027-03-01")).Notes), 0)
}

func TestCompleteAndUndoKeepIdentityAndLabel(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	label := "Fictional move"
	id := r.add(week("2027-03-01"), "Pack boxes", func(c *planner.Command) { c.Project = &label })
	r.on(id, planner.Command{Type: "complete"})
	v := r.card(week("2027-03-01"))
	equal(t, "open", len(v.Open), 0)
	equal(t, "completed", ids(v.Completed), []string{id})

	r.on(id, planner.Command{Type: "reopen", Undo: true})
	v = r.card(week("2027-03-01"))
	equal(t, "open", ids(v.Open), []string{id})
	equal(t, "label", v.Open[0].Project, label)
	equal(t, "history", r.history(id), []string{"created", "completed", "completion_undone"})
}

func TestHighlightedWorkComesFirst(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := day("2027-03-01")
	var id []string
	for _, text := range []string{"A", "B", "C", "D", "E"} {
		id = append(id, r.add(today, text))
	}
	r.do(planner.Command{Type: "reorder", TaskID: id[3], BeforeID: id[0], CardRev: r.card(today).Rev})
	equal(t, "order", ids(r.card(today).Open), []string{id[3], id[0], id[1], id[2], id[4]})

	r.on(id[2], planner.Command{Type: "mark", Circled: ptr(true)})
	r.on(id[4], planner.Command{Type: "mark", Circled: ptr(true)})
	want := []string{id[2], id[4], id[3], id[0], id[1]}
	equal(t, "circled first", ids(r.card(today).Open), want)

	r.visit("2027-03-02 08:00")
	v := r.card(day("2027-03-02"))
	equal(t, "order after rollover", ids(v.Open), want)
	equal(t, "still circled", v.Open[0].Circled && v.Open[1].Circled, true)
}

func TestCloseDeadlinesComeFirstToo(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := day("2027-03-01")
	plain := r.add(today, "Plain")
	timed := r.do(planner.Command{Type: "create", Text: ptr("Timed"), Card: &today, Confirm: true,
		Deadline: ptr("2027-03-02"), DeadlineTime: ptr("01:00")}).SubjectID
	due := r.do(planner.Command{Type: "create", Text: ptr("Due"), Card: &today, Deadline: ptr("2027-03-01")}).SubjectID
	equal(t, "due today", ids(r.card(today).Open), []string{due, plain, timed})
	r.at("2027-03-01 13:00")
	equal(t, "twelve hours left", ids(r.card(today).Open), []string{due, plain, timed})
	r.at("2027-03-01 13:01")
	equal(t, "less than twelve hours", ids(r.card(today).Open), []string{timed, due, plain})

	// Moving above them takes a highlight, given in the same action.
	r.do(planner.Command{Type: "reorder", TaskID: plain, BeforeID: timed, Circled: ptr(true), CardRev: r.card(today).Rev})
	equal(t, "highlighted by moving", ids(r.card(today).Open), []string{plain, timed, due})
	equal(t, "circled", r.task(plain).Circled, true)
}

func TestStaleReorderChangesNothing(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := day("2027-03-01")
	a, b, c := r.add(today, "A"), r.add(today, "B"), r.add(today, "C")
	stale := r.card(today).Rev
	r.do(planner.Command{Type: "reorder", TaskID: c, BeforeID: a, CardRev: stale})
	r.refused(planner.CodeConflict, planner.Command{Type: "reorder", TaskID: b, BeforeID: a, CardRev: stale})
	equal(t, "order", ids(r.card(today).Open), []string{c, a, b})
}

func TestReopenFromPastCards(t *testing.T) {
	r := newRig(t, "2027-03-02 09:00")
	d := r.add(day("2027-03-02"), "Daily")
	w := r.add(week("2027-03-01"), "Weekly")
	m := r.add(month("2027-03-01"), "Monthly")
	r.visit("2027-03-04 09:00") // the daily task gathers two carryovers first
	for _, id := range []string{d, w, m} {
		r.on(id, planner.Command{Type: "complete"})
	}
	r.visit("2027-04-07 09:00")
	equal(t, "completed work stays behind", ids(r.card(day("2027-03-04")).Completed), []string{d})
	for _, id := range []string{d, w, m} {
		r.on(id, planner.Command{Type: "reopen"})
		equal(t, "carryovers", r.task(id).Carryovers, 0)
	}
	r.wantCard(d, day("2027-04-07"))
	r.wantCard(w, week("2027-04-05"))
	r.wantCard(m, month("2027-04-01"))
	equal(t, "past card", len(r.card(day("2027-03-04")).Completed), 0)
}

func TestFutureAndSomedayWait(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	friday := r.add(day("2027-03-12"), "Dentist")
	maybe := r.add(someday, "Learn chess")
	b := r.board()
	equal(t, "upcoming", b.Upcoming, []planner.Upcoming{{Card: day("2027-03-12"), Count: 1}})
	b = r.visit("2027-04-02 09:00")
	r.wantCard(maybe, someday)
	equal(t, "someday history", r.history(maybe), []string{"created"})
	for _, v := range b.Attention.Reviews {
		equal(t, "only the dated task is reviewed", v.ID, friday)
	}
}

// ---- deadlines ----

func TestDeadlineAdvancesInTwoSteps(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(month("2027-03-01"), "File the form", due("2027-03-19"))
	r.wantCard(id, month("2027-03-01"))
	r.visit("2027-03-11 09:00")
	r.wantCard(id, month("2027-03-01"))
	r.visit("2027-03-12 09:00")
	r.wantCard(id, week("2027-03-08"))
	equal(t, "reason", r.task(id).AutoReason, "deadline_week")
	r.visit("2027-03-17 09:00")
	r.wantCard(id, day("2027-03-17"))
	equal(t, "state", r.task(id).DeadlineState, "soon")
	r.visit("2027-03-19 09:00")
	equal(t, "state", r.task(id).DeadlineState, "today")
	b := r.visit("2027-03-20 09:00")
	equal(t, "state", r.task(id).DeadlineState, "overdue")
	equal(t, "no second entry for work already on Today", len(b.Attention.Warnings), 0)
	equal(t, "moves", r.count(id, "deadline_moved"), 2)
}

func TestOwnersFutureDayHoldsAgainstTheRules(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(day("2027-03-04"), "Return the parcel", due("2027-03-05"))
	r.on(id, planner.Command{Type: "mark", Circled: ptr(true)})
	b := r.visit("2027-03-03 09:00")
	r.wantCard(id, day("2027-03-04"))
	equal(t, "no warning for a plan that works", len(b.Attention.Warnings), 0)
	r.visit("2027-03-05 09:00")
	r.wantCard(id, day("2027-03-05"))
	equal(t, "state", r.task(id).DeadlineState, "today")
	equal(t, "circled", r.task(id).Circled, true)
}

func TestDeferringInsideTheWindowSticks(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(day("2027-03-01"), "Call the plumber", due("2027-03-02"))
	r.on(id, planner.Command{Type: "move", Card: ptr(week("2027-03-01"))})
	b := r.visit("2027-03-02 09:00")
	r.wantCard(id, week("2027-03-01"))
	equal(t, "warnings", ids(b.Attention.Warnings), []string{id})
	// Changing the deadline hands the task back to the rules.
	r.on(id, planner.Command{Type: "edit", Deadline: ptr("2027-03-03")})
	r.wantCard(id, day("2027-03-02"))
}

func TestSchedulingPastADeadlineNeedsConfirmation(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(day("2027-03-01"), "Send the invoice", due("2027-03-08"))
	for _, c := range []planner.Card{someday, day("2027-03-09")} {
		move := planner.Command{Type: "move", TaskID: id, Rev: ptr(r.task(id).Rev), Card: &c}
		e := r.refused(planner.CodeDeadlineConflict, move)
		equal(t, "details", e.Details, planner.DeadlineConflict{Card: c, Deadline: "2027-03-08"})
		equal(t, "deadline", r.task(id).Deadline, "2027-03-08")
		r.wantCard(id, day("2027-03-01"))
	}
	r.on(id, planner.Command{Type: "move", Card: &someday, Confirm: true})
	b := r.visit("2027-03-07 09:00")
	r.wantCard(id, someday)
	equal(t, "deadline", r.task(id).Deadline, "2027-03-08")
	equal(t, "warnings", ids(b.Attention.Warnings), []string{id})
	// The third choice edits the deadline as part of the move.
	r.on(id, planner.Command{Type: "move", Card: ptr(day("2027-03-20")), Deadline: ptr("2027-03-25")})
	equal(t, "state", r.task(id).DeadlineState, "")
}

func TestTimedDeadlinePassesDuringTheDay(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(day("2027-03-01"), "Join the call", due("2027-03-01"), func(c *planner.Command) { c.DeadlineTime = ptr("14:30") })
	equal(t, "state", r.task(id).DeadlineState, "today")
	r.at("2027-03-01 14:31")
	equal(t, "state", r.task(id).DeadlineState, "overdue")
}

func TestTimedDeadlinesCarryTheirInstant(t *testing.T) {
	// Clocks go forward at 02:00 on 2027-03-14 in this zone.
	r := newRig(t, "2027-03-13 18:00")
	at := func(clock string) func(*planner.Command) {
		return func(c *planner.Command) { c.DeadlineTime = ptr(clock) }
	}
	timed := r.add(day("2027-03-14"), "Join the call", due("2027-03-14"), at("09:00"))
	dated := r.add(day("2027-03-14"), "Send the form", due("2027-03-14"))
	left := r.task(timed).DueAt.Sub(r.board().Now)
	equal(t, "time left", left, 14*time.Hour)
	equal(t, "without a time", r.task(dated).DueAt == nil, true)
}

// ---- carryover and review ----

func TestThirdCarryoverPromptsOnce(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(day("2027-03-01"), "Research a laptop")
	for i, d := range []string{"2027-03-02", "2027-03-03"} {
		b := r.visit(d + " 08:00")
		equal(t, "reviews", len(b.Attention.Reviews), 0)
		equal(t, "carryovers", r.task(id).Carryovers, i+1)
	}
	r.visit("2027-03-04 08:00")
	b := r.board() // the second device
	equal(t, "reviews", ids(b.Attention.Reviews), []string{id})
	equal(t, "review", b.Attention.Reviews[0].Review, "prompt")
	r.do(planner.Command{Type: "review_seen", Tasks: []string{id}})

	b = r.visit("2027-03-07 08:00")
	equal(t, "review", b.Attention.Reviews[0].Review, "quiet")
	other := r.add(day("2027-03-07"), "Water the plants")
	b = r.visit("2027-03-17 08:00")
	equal(t, "reviews", len(b.Attention.Reviews), 2)
	for _, v := range b.Attention.Reviews {
		want := map[string]string{id: "quiet", other: "prompt"}[v.ID]
		equal(t, "review", v.Review, want)
		equal(t, "prompts", r.count(v.ID, "review_prompted"), 1)
	}
	r.wantCard(id, day("2027-03-17"))
}

func TestReviewChoices(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	today := day("2027-03-01")
	keep, put, choose, drop := r.add(today, "Keep"), r.add(today, "Defer"), r.add(today, "Choose"), r.add(today, "Drop")
	r.visit("2027-03-04 09:00")
	r.on(keep, planner.Command{Type: "review", Choice: "keep"})
	r.on(put, planner.Command{Type: "review", Choice: "defer"})
	r.on(choose, planner.Command{Type: "review", Choice: "move", Card: ptr(day("2027-03-06"))})
	r.on(drop, planner.Command{Type: "review", Choice: "remove"})
	r.wantCard(keep, day("2027-03-04"))
	r.wantCard(put, week("2027-03-01"))
	r.wantCard(choose, day("2027-03-06"))
	equal(t, "status", r.task(drop).Status, "archived")
	for _, id := range []string{keep, put, choose} {
		equal(t, "carryovers", r.task(id).Carryovers, 0)
		equal(t, "review", r.task(id).Review, "")
		equal(t, "outcomes", r.count(id, "reviewed"), 1)
	}
	equal(t, "deferral", r.history(put), []string{"created", "carried_over", "carried_over", "carried_over",
		"review_prompted", "reviewed", "deferred"})
}

func TestWeeklyAndMonthlyReviews(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	w := r.add(week("2027-03-01"), "Weekly")
	m := r.add(month("2027-03-01"), "Monthly")
	dated := r.add(month("2027-03-01"), "Dated", due("2028-01-01"))
	r.visit("2027-03-15 09:00")
	equal(t, "silent weeks", r.task(w).Review, "")
	r.visit("2027-03-22 09:00")
	equal(t, "third week", r.task(w).Review, "prompt")
	r.on(w, planner.Command{Type: "review", Choice: "defer"})
	r.wantCard(w, month("2027-03-01"))
	r.visit("2027-05-01 09:00")
	equal(t, "silent months", r.task(m).Review, "")
	r.visit("2027-06-01 09:00")
	equal(t, "third month", r.task(m).Review, "prompt")
	r.on(m, planner.Command{Type: "review", Choice: "defer"})
	r.wantCard(m, someday)
	// Its deadline is far off, so Someday can hold it.
	r.on(dated, planner.Command{Type: "review", Choice: "defer"})
	r.wantCard(dated, someday)
}

func TestCarryoverCountStaysWithTheKindOfCard(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	moved := r.add(day("2027-03-01"), "Moved by hand")
	ruled := r.add(month("2027-03-01"), "Moved by rule", due("2027-05-12"))
	r.visit("2027-03-03 09:00")
	r.on(moved, planner.Command{Type: "move", Card: ptr(week("2027-03-01"))})
	r.visit("2027-03-15 09:00")
	equal(t, "two silent weeks", r.task(moved).Review, "")
	r.visit("2027-03-22 09:00")
	equal(t, "third week", r.task(moved).Review, "prompt")

	r.visit("2027-05-05 09:00")
	r.wantCard(ruled, week("2027-05-03"))
	equal(t, "count restarts", r.task(ruled).Carryovers, 0)
}

func TestElapsedTimeIsTheSameRunningOrPaused(t *testing.T) {
	plan := func(r *rig) {
		prereq := r.add(day("2027-03-01"), "Order paint")
		r.add(day("2027-03-01"), "Paint the shelf", after(prereq, planner.Delay{Kind: planner.DelayHours, N: 60}))
		r.add(day("2027-03-03"), "Sand the shelf", after(prereq, planner.Delay{Kind: planner.DelayDays, N: 3}))
		r.add(day("2027-03-01"), "Unfinished")
		r.add(week("2027-03-01"), "Weekly")
		r.add(month("2027-03-01"), "Dated", due("2027-03-10"))
		r.on(prereq, planner.Command{Type: "complete"})
	}
	outcome := func(r *rig) string {
		e, err := r.s.Export()
		if err != nil {
			t.Fatal(err)
		}
		byText := map[string]planner.Task{}
		name := map[string]string{}
		for id, task := range e.Tasks {
			name[id] = task.Text
			c := *task
			c.ID, c.Rev, c.CreatedAt, c.UpdatedAt = "", 0, time.Time{}, time.Time{}
			byText[task.Text] = c
		}
		var events []planner.Event
		for _, x := range e.History {
			x.Seq, x.SubjectID, x.OtherID = 0, name[x.SubjectID], name[x.OtherID]
			events = append(events, x)
		}
		out, _ := json.MarshalIndent([]any{byText, events}, "", " ")
		return string(out)
	}
	running, paused := newRig(t, "2027-03-01 09:00"), newRig(t, "2027-03-01 09:00")
	plan(running)
	plan(paused)
	for h := 0; h <= 240; h++ {
		if h > 0 {
			running.now = running.now.Add(time.Hour)
		}
		running.board()
		if h%48 == 0 {
			running.restart()
		}
	}
	paused.now = running.now
	paused.board()
	if a, b := outcome(running), outcome(paused); a != b {
		t.Fatalf("running:\n%s\npaused:\n%s", a, b)
	}
	first := outcome(paused)
	paused.board()
	equal(t, "reopening adds nothing", outcome(paused), first)
}

func TestTimeZoneChangeNeverRepeatsADay(t *testing.T) {
	r := newRig(t, "2027-03-01 23:30")
	id := r.add(day("2027-03-01"), "Tidy up")
	r.visit("2027-03-02 00:30")
	// It is still March 1 there.
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr("America/Los_Angeles")}})
	equal(t, "planning date", r.board().PlanningDate, "2027-03-01")
	r.visit("2027-03-02 12:00")
	equal(t, "carryovers", r.count(id, "carried_over"), 1)
}

func TestChangingOneSettingKeepsTheOthers(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{WeekDays: ptr(10)}})
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{BirthdayLead: ptr(5)}})
	want := r.board().Settings
	want.WeekDays, want.BirthdayLead = 10, 5
	equal(t, "settings", r.board().Settings, want)
}

func TestUnusableSettingsAreRefused(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	before := r.board().Settings
	for _, change := range []planner.SettingsChange{
		{TimeZone: ptr("Nowhere/Special")}, {TimeZone: ptr("Local")},
		{WeekDays: ptr(1)}, {WeekDays: ptr(61)}, {TodayDays: ptr(-1)}, {BirthdayLead: ptr(61)},
	} {
		r.refused(planner.CodeInvalid, planner.Command{Type: "settings", Settings: &change})
	}
	equal(t, "settings", r.board().Settings, before)
}

func TestMovingTheZoneWestKeepsTheDayInView(t *testing.T) {
	r := newRig(t, "2027-03-01 23:30")
	r.visit("2027-03-02 00:30")
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr("America/Los_Angeles")}})
	id := r.add(day("2027-03-01"), "Added late on March 1 there")
	b := r.visit("2027-03-02 12:00")
	equal(t, "today", ids(b.Cards[0].Open), []string{id})
	equal(t, "carryovers", r.count(id, "carried_over"), 1)
}

func TestLaterCardsWithOnlyWaitingWorkAreListed(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(someday, "Hear back")
	r.add(day("2027-03-20"), "Sign the lease", after(first, planner.Delay{}))
	equal(t, "upcoming", r.board().Upcoming, []planner.Upcoming{{Card: day("2027-03-20"), Waiting: 1}})
}

func TestAWeekShowsItsLaterDays(t *testing.T) {
	r := newRig(t, "2027-03-03 09:00")
	this := week("2027-03-01")
	own := r.add(this, "Any day")
	r.add(day("2027-03-03"), "Today")
	friday := r.add(day("2027-03-05"), "Friday")
	tomorrow := r.add(day("2027-03-04"), "Tomorrow")
	behind := r.add(day("2027-03-07"), "Sunday", after(friday, planner.Delay{}))
	next := r.add(day("2027-03-08"), "Next Monday")

	v := r.card(this)
	equal(t, "own work", ids(v.Open), []string{own})
	equal(t, "days", ids(v.Days), []string{tomorrow, friday, behind})
	equal(t, "still on its day", v.Days[0].Card, day("2027-03-04"))
	equal(t, "next week", ids(r.card(week("2027-03-08")).Days), []string{next})
	equal(t, "upcoming", r.board().Upcoming, []planner.Upcoming{{Card: day("2027-03-08"), Count: 1}})

	rev := v.Rev
	complete(r, tomorrow)
	v = r.card(this)
	equal(t, "order of its own work", v.Rev, rev)
	equal(t, "status", v.Days[0].Status, "done")

	r.at("2027-03-06 09:00")
	equal(t, "days left", ids(r.card(this).Days), []string{behind})
	r.at("2027-03-08 09:00")
	equal(t, "past week", len(r.card(this).Days), 0)
}

func TestSomedayHoldsDatedWorkUntilItsDeadlineNears(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.do(planner.Command{Type: "create", Text: ptr("Renew the insurance"), Card: &someday, Deadline: ptr("2027-03-20")}).SubjectID
	warnings := func() int { return len(r.board().Attention.Warnings) }
	r.wantCard(id, someday)
	equal(t, "warnings", warnings(), 0)
	r.at("2027-03-12 09:00")
	equal(t, "warnings eight days ahead", warnings(), 0)
	r.wantCard(id, someday)
	r.at("2027-03-13 09:00")
	r.board()
	r.wantCard(id, planner.Card{Kind: planner.Week, Period: "2027-03-08"})

	// Sending it back this close to the deadline is a choice, which holds.
	r.refused(planner.CodeDeadlineConflict, planner.Command{Type: "move", TaskID: id, Rev: ptr(r.task(id).Rev), Card: &someday})
	r.on(id, planner.Command{Type: "move", Card: &someday, Confirm: true})
	r.at("2027-03-14 09:00")
	equal(t, "warnings once held", warnings(), 1)
	r.wantCard(id, someday)
}

func TestAnEarlyHoldOnSomedayEnds(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{WeekDays: ptr(30)}})
	id := r.do(planner.Command{Type: "create", Text: ptr("Renew the insurance"), Card: &someday,
		Deadline: ptr("2027-03-20"), Confirm: true}).SubjectID
	equal(t, "warnings while held", len(r.board().Attention.Warnings), 1)
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{WeekDays: ptr(7)}})
	equal(t, "warnings", len(r.board().Attention.Warnings), 0)
	r.visit("2027-03-13 09:00")
	r.wantCard(id, planner.Card{Kind: planner.Week, Period: "2027-03-08"})
}

func TestSomedayDropsNotesOfFinishedWork(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(someday, "Learn to knit")
	r.on(id, planner.Command{Type: "move", Card: ptr(day("2027-03-01"))})
	equal(t, "note", len(r.card(someday).Notes), 1)
	complete(r, id)
	equal(t, "note after completing", len(r.card(someday).Notes), 0)
}

func TestDeferringPastTheWeekWarnsAtOnce(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(week("2027-03-01"), "Send the form", due("2027-03-06"))
	r.on(id, planner.Command{Type: "move", Card: ptr(month("2027-03-01"))})
	b := r.visit("2027-03-02 09:00")
	r.wantCard(id, month("2027-03-01"))
	equal(t, "warnings", ids(b.Attention.Warnings), []string{id})
}

func TestUndoingAMoveRestoresTheTaskWhole(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(day("2027-03-01"), "Alpha", due("2027-03-05"), func(c *planner.Command) { c.DeadlineTime = ptr("17:00") })
	second := r.add(day("2027-03-01"), "Bravo")
	third := r.add(day("2027-03-01"), "Charlie")
	r.visit("2027-03-04 09:00")
	today := day("2027-03-04")
	before := r.task(first)
	equal(t, "asks", before.Review, "prompt")

	undo := func(moved string) planner.Command {
		return planner.Command{Type: "undo_move", TaskID: first, Rev: ptr(r.task(first).Rev), UndoActionID: moved}
	}
	for _, c := range []planner.Command{
		{Type: "move", Card: &someday, Deadline: ptr("")},
		{Type: "move", Card: ptr(week("2027-03-01"))},
	} {
		moved := r.on(first, c).ID
		r.refused(planner.CodeNotFound, undo("another-action"))
		r.restart()
		r.do(undo(moved))
		after := r.task(first)
		after.Rev = before.Rev
		equal(t, "task", after, before)
		equal(t, "order", ids(r.card(today).Open), []string{first, second, third})
		equal(t, "notes", []int{len(r.card(*c.Card).Notes), len(r.card(today).Notes)}, []int{0, 0})
		r.refused(planner.CodeNotFound, undo(moved))
	}
	equal(t, "recorded", r.count(first, "move_undone"), 2)

	// Once carried to a new day, the old card still shows no move that was undone.
	r.visit("2027-03-05 09:00")
	equal(t, "notes on the past day", len(r.card(today).Notes), 0)

	// A deadline set after the move is a later decision, which Undo must not take back.
	moved := r.on(first, planner.Command{Type: "move", Card: ptr(day("2027-03-06")), Confirm: true}).ID
	r.on(first, planner.Command{Type: "edit", Deadline: ptr("2027-03-20")})
	r.refused(planner.CodeNotFound, undo(moved))
	equal(t, "deadline", r.task(first).Deadline, "2027-03-20")
}

func TestUndoingAMoveAfterMidnightStaysOnACurrentCard(t *testing.T) {
	r := newRig(t, "2027-03-01 23:59")
	id := r.add(day("2027-03-01"), "Alpha")
	moved := r.on(id, planner.Command{Type: "move", Card: &someday}).ID
	r.visit("2027-03-02 00:01")
	r.do(planner.Command{Type: "undo_move", TaskID: id, Rev: ptr(r.task(id).Rev), UndoActionID: moved})
	r.wantCard(id, day("2027-03-02"))
}

func TestUndoingAMoveKeepsADeadlineSetInAReview(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(day("2027-03-01"), "Renew the permit")
	to := month("2027-03-01")
	move := r.on(id, planner.Command{Type: "move", Card: &to})
	r.on(id, planner.Command{Type: "review", Choice: "move", Card: &to, Deadline: ptr("2027-03-20")})
	r.refused(planner.CodeNotFound, planner.Command{Type: "undo_move", TaskID: id, Rev: ptr(r.task(id).Rev), UndoActionID: move.ID})
	equal(t, "deadline", r.task(id).Deadline, "2027-03-20")
}
