package store

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

// 2027-03-01 is a Monday and the first of a month.

func TestNothingChangesHomeAsTimePasses(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	homes := map[string]planner.Home{}
	for _, h := range []planner.Home{inNow, inSoon, inEventually, topic} {
		homes[r.add(h, "Plain")] = h
		homes[r.add(h, "Dated", due("2027-03-20"))] = h
	}
	for _, at := range []string{"2027-03-02 00:00", "2027-03-08 09:00", "2027-04-01 09:00", "2028-01-01 09:00"} {
		r.visit(at)
		for id, h := range homes {
			r.wantHome(id, h)
			equal(t, "history", r.history(id), []string{"created"})
		}
	}
}

func TestATopicsTaskCanAlsoBeInNow(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	id, other := r.add(topic, "Learn 20 phrases"), r.add(topic, "Pack")
	r.move(id, inNow)
	r.wantHome(id, topic)
	equal(t, "now", ids(r.list(inNow).Open), []string{id})
	equal(t, "topic", ids(r.list(topic).Open), []string{id, other})
	equal(t, "topic name", r.list(inNow).Open[0].Topic, "Fictional trip")

	// Finishing it in one place finishes it in both, and so does undoing.
	complete(r, id)
	equal(t, "done in now", ids(r.list(inNow).Completed), []string{id})
	equal(t, "done in topic", ids(r.list(topic).Completed), []string{id})
	r.on(id, planner.Command{Type: "reopen", Undo: true})
	equal(t, "back in now", ids(r.list(inNow).Open), []string{id})

	r.on(id, planner.Command{Type: "move", Home: &topic, InNow: ptr(false)})
	equal(t, "taken out", len(r.list(inNow).Open), 0)
	r.move(id, inNow)
	r.move(id, inEventually)
	equal(t, "left both", []int{len(r.list(inNow).Open), len(r.list(topic).Open)}, []int{0, 1})
	r.wantHome(id, inEventually)
}

func TestMovingASingleTaskToATopicKeepsItInNow(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	first, second := r.add(inNow, "First"), r.add(inNow, "Second")
	r.move(first, topic)
	equal(t, "place in now", ids(r.list(inNow).Open), []string{first, second})
	r.on(second, planner.Command{Type: "move", Home: &topic, InNow: ptr(false)})
	equal(t, "only the first", ids(r.list(inNow).Open), []string{first})
	equal(t, "topic", ids(r.list(topic).Open), []string{first, second})
}

func TestUndoingAMoveRestoresThePlace(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	first := r.add(topic, "First")
	second := r.add(topic, "Second")
	r.move(first, inNow)
	r.move(second, inNow)
	before := r.task(first)
	undo := func(moved string) planner.Command {
		return planner.Command{Type: "undo_move", TaskID: first, Rev: ptr(r.task(first).Rev), UndoActionID: moved}
	}
	for _, c := range []planner.Command{
		{Type: "move", Home: &inEventually},
		{Type: "move", Home: &topic, InNow: ptr(false)},
		{Type: "move", Home: &planner.Home{Kind: planner.InTopic}, Name: ptr("Brand new")},
	} {
		moved := r.on(first, c).ID
		r.refused(planner.CodeNotFound, undo("another-action"))
		// A deadline set after the move is a later decision, which Undo keeps.
		r.on(first, planner.Command{Type: "edit", Deadline: ptr("2027-05-05")})
		r.restart()
		r.do(undo(moved))
		equal(t, "deadline", r.task(first).Deadline, "2027-05-05")
		r.on(first, planner.Command{Type: "edit", Deadline: ptr("")})
		got := r.task(first)
		got.Rev = before.Rev
		equal(t, "task", got, before)
		equal(t, "now", ids(r.list(inNow).Open), []string{first, second})
		equal(t, "topic", ids(r.list(topic).Open), []string{first, second})
		equal(t, "no topic left behind", len(r.list(inSoon).Topics), 1)
		r.refused(planner.CodeNotFound, undo(moved))
	}
}

func TestUndoingAMoveNeverUsesAnArchivedOrDeletedTopic(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Eventually)
	id := r.add(topic, "Pack")
	moved := r.move(id, inSoon).ID
	undo := func() planner.Command {
		return planner.Command{Type: "undo_move", TaskID: id, Rev: ptr(r.task(id).Rev), UndoActionID: moved}
	}
	r.onTopic(topic, planner.Command{Type: "archive_topic"})
	r.do(undo())
	r.wantHome(id, inEventually)

	r.onTopic(topic, planner.Command{Type: "restore_topic"})
	r.move(id, topic)
	moved = r.move(id, inSoon).ID
	r.onTopic(topic, planner.Command{Type: "archive_topic"})
	r.onTopic(topic, planner.Command{Type: "delete_topic", Confirm: true})
	r.refused(planner.CodeNotFound, undo())
	r.wantHome(id, inSoon)
}

func TestWorkWithALevelComesFirst(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	for _, h := range []planner.Home{inNow, inSoon, inEventually, r.newTopic("Fictional trip", planner.Soon)} {
		var id []string
		for _, text := range []string{"A", "B", "C", "D", "E"} {
			id = append(id, r.add(h, text))
		}
		r.do(planner.Command{Type: "reorder", TaskID: id[3], Home: &h, BeforeID: id[0], ListRev: r.list(h).Rev})
		equal(t, "order", ids(r.list(h).Open), []string{id[3], id[0], id[1], id[2], id[4]})
		r.on(id[2], planner.Command{Type: "mark", Level: ptr(planner.Priority)})
		r.on(id[4], planner.Command{Type: "mark", Level: ptr(planner.Priority)})
		equal(t, "priority first", ids(r.list(h).Open), []string{id[2], id[4], id[3], id[0], id[1]})
		// Moving above them takes a level, given in the same action.
		r.do(planner.Command{Type: "reorder", TaskID: id[1], Home: &h, BeforeID: id[2], Level: ptr(planner.Priority), ListRev: r.list(h).Rev})
		equal(t, "raised by moving", ids(r.list(h).Open), []string{id[1], id[2], id[4], id[3], id[0]})
	}
}

func TestWorkIsInOrderOfLevelThenOfTheOwner(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	plain, urgent := r.add(inNow, "Plain"), r.add(inNow, "Urgent")
	today := r.add(inNow, "Today", due("2027-03-01"))
	marked, tomorrow := r.add(inNow, "Marked"), r.add(inNow, "Tomorrow", due("2027-03-02"))
	r.on(marked, planner.Command{Type: "mark", Level: ptr(planner.Priority)})
	r.on(urgent, planner.Command{Type: "mark", Level: ptr(planner.Urgent)})
	equal(t, "by level", ids(r.list(inNow).Open), []string{urgent, today, marked, tomorrow, plain})
	equal(t, "only the owner's level is sent", []any{r.task(today).Level, r.task(urgent).Level}, []any{0, 2})
	r.at("2027-03-02 00:00")
	equal(t, "a day later", ids(r.list(inNow).Open), []string{urgent, today, tomorrow, marked, plain})
	r.at("2027-03-01 09:00")

	// What is here only for its date is sorted the same way.
	soon, now, chosen := r.add(inSoon, "Soon", due("2027-03-03")), r.add(inSoon, "Now", due("2027-03-01")), r.add(inSoon, "Chosen", due("2027-03-05"))
	r.on(chosen, planner.Command{Type: "mark", Level: ptr(planner.Priority)})
	equal(t, "by level, then by date", ids(r.list(inNow).DueSoon), []string{now, chosen, soon})
}

func TestALevelThatDoesNotFitItsPlaceIsRefused(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	urgent, today := r.add(inSoon, "Urgent"), r.add(inSoon, "Today", due("2027-03-01"))
	marked, plain, last := r.add(inSoon, "Marked"), r.add(inSoon, "Plain"), r.add(inSoon, "Last")
	topic := r.newTopic("Trip", planner.Soon).TopicID
	r.on(urgent, planner.Command{Type: "mark", Level: ptr(planner.Urgent)})
	r.on(marked, planner.Command{Type: "mark", Level: ptr(planner.Priority)})
	reorder := func(id, before string, level *planner.Level) planner.Command {
		return planner.Command{Type: "reorder", TaskID: id, Home: &inSoon, BeforeID: before, Level: level, ListRev: r.list(inSoon).Rev}
	}
	for what, c := range map[string]planner.Command{
		"no level above an urgent one":     reorder(plain, urgent, nil),
		"too low a level":                  reorder(plain, today, ptr(planner.Priority)),
		"too high a level":                 reorder(plain, topic, ptr(planner.Urgent)),
		"lower than the level of its date": reorder(today, topic, ptr(planner.NoLevel)),
		"an unknown level":                 reorder(plain, urgent, ptr(planner.Level(3))),
	} {
		if e := r.refused(planner.CodeInvalid, c); e.Message == "" {
			t.Error(what)
		}
	}
	for _, level := range []planner.Level{-1, 3} {
		r.refused(planner.CodeInvalid, planner.Command{Type: "mark", TaskID: plain, Rev: ptr(r.task(plain).Rev), Level: &level})
	}
	equal(t, "nothing changed", r.list(inSoon).Order, []string{urgent, today, marked, plain, last, topic})
	r.do(reorder(plain, today, ptr(planner.Urgent)))
	r.do(reorder(marked, topic, ptr(planner.NoLevel)))
	equal(t, "levels that fit", r.list(inSoon).Order, []string{urgent, plain, today, last, marked, topic})
}

func TestStaleReorderChangesNothing(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	a, b, c := r.add(inNow, "A"), r.add(inNow, "B"), r.add(inNow, "C")
	stale := r.list(inNow).Rev
	r.do(planner.Command{Type: "reorder", TaskID: c, Home: &inNow, BeforeID: a, ListRev: stale})
	r.refused(planner.CodeConflict, planner.Command{Type: "reorder", TaskID: b, Home: &inNow, BeforeID: a, ListRev: stale})
	equal(t, "order", ids(r.list(inNow).Open), []string{c, a, b})
}

func TestNowKeepsItsOwnOrder(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	single, a, dated, b := r.add(inNow, "Single"), r.add(topic, "A"), r.add(inNow, "Dated", due("2027-03-05")), r.add(topic, "B")
	r.move(a, inNow)
	r.move(b, inNow)
	r.do(planner.Command{Type: "reorder", TaskID: b, Home: &inNow, BeforeID: single, ListRev: r.list(inNow).Rev})
	equal(t, "now", ids(r.list(inNow).Open), []string{b, single, dated, a})
	equal(t, "topic", ids(r.list(topic).Open), []string{a, b})
	// Only what lives elsewhere and is here for its date has no place to change.
	visitor := r.add(inSoon, "Visitor", due("2027-03-04"))
	equal(t, "after now's own", ids(r.list(inNow).DueSoon), []string{visitor})
	r.refused(planner.CodeInvalid, planner.Command{Type: "reorder", TaskID: visitor, Home: &inNow, ListRev: r.list(inNow).Rev})
}

// ---- close deadlines ----

func TestCloseDeadlinesShowInNowWithoutMoving(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Eventually)
	bill := r.add(inSoon, "Pay the bill", due("2027-03-12"))
	form := r.add(topic, "Send the form", due("2027-03-11"))
	call := r.add(inNow, "Join the call", due("2027-03-11"), func(c *planner.Command) { c.DeadlineTime = ptr("14:30") })
	equal(t, "ten days ahead", ids(r.list(inNow).DueSoon), []string{})
	r.at("2027-03-03 09:00")
	equal(t, "eight days ahead", ids(r.list(inNow).DueSoon), []string{})
	equal(t, "your list", ids(r.list(inNow).Open), []string{call})
	r.at("2027-03-04 00:00")
	equal(t, "seven days ahead", ids(r.list(inNow).DueSoon), []string{form})
	r.at("2027-03-13 09:00")
	v := r.list(inNow)
	equal(t, "by date, overdue too", ids(v.DueSoon), []string{form, bill})
	equal(t, "shown once", ids(v.Open), []string{call})
	r.wantHome(bill, inSoon)
	r.wantHome(form, topic)
	equal(t, "still in its list", ids(r.list(inSoon).Open), []string{bill})

	complete(r, bill)
	equal(t, "done where it was seen", ids(r.list(inNow).Completed), []string{bill})
	equal(t, "done at home", ids(r.list(inSoon).Completed), []string{bill})
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{DueSoonDays: ptr(0)}})
	r.on(form, planner.Command{Type: "edit", Deadline: ptr("2027-03-14")})
	equal(t, "a shorter notice", ids(r.list(inNow).DueSoon), []string{})
}

func TestFinishedWorkStaysInNowAsTheTaskAfterItIsFinished(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	photos := r.add(inSoon, "Photos")
	form := r.add(inSoon, "Form", after(photos, planner.Delay{}), due("2027-03-03"))
	complete(r, photos)
	complete(r, form)
	equal(t, "done where they were seen", ids(r.list(inNow).Completed), []string{photos, form})
}

func TestTimedDeadlinesCarryTheirInstant(t *testing.T) {
	// Clocks go forward at 02:00 on 2027-03-14 in this zone.
	r := newRig(t, "2027-03-13 18:00")
	timed := r.add(inNow, "Join the call", due("2027-03-14"), func(c *planner.Command) { c.DeadlineTime = ptr("09:00") })
	dated := r.add(inNow, "Send the form", due("2027-03-14"))
	left := r.task(timed).DueAt.Sub(r.board().Now)
	equal(t, "time left", left, 14*time.Hour)
	equal(t, "without a time", r.task(dated).DueAt == nil, true)
}

// ---- topics ----

func TestTopicRowsCountTheirWork(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	first := r.add(topic, "Photos")
	r.add(topic, "Visa", after(first, planner.Delay{}), due("2027-03-20"))
	r.add(topic, "Phrases")
	complete(r, r.add(topic, "Tickets"))
	r.add(inSoon, "Single")
	v := r.list(inSoon)
	row := v.Topics[0]
	equal(t, "row", []any{row.Name, row.ToDo, row.Done, row.NextDate}, []any{"Fictional trip", 3, 1, "2027-03-17"})

	view := r.visitTopic("2027-03-02 09:00", topic)
	equal(t, "done today", len(view.Completed), 0)
	equal(t, "done earlier", len(view.Earlier), 1)
	equal(t, "queue", len(view.Open[0].Queue), 1)
}

func (r *rig) visitTopic(at string, h planner.Home) planner.TopicView {
	r.t.Helper()
	r.at(at)
	return r.topic(h)
}

func TestTopicsMoveAndReorder(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	a, b, c := r.newTopic("A", planner.Soon), r.newTopic("B", planner.Soon), r.newTopic("C", planner.Soon)
	task := r.add(a, "Goes along")
	names := func(h planner.Home) (out []string) {
		for _, row := range r.list(h).Topics {
			out = append(out, row.Name)
		}
		return out
	}
	stale := r.list(inSoon).Rev
	r.do(planner.Command{Type: "reorder_topic", TopicID: c.TopicID, BeforeID: a.TopicID, ListRev: stale})
	equal(t, "order", names(inSoon), []string{"C", "A", "B"})
	r.refused(planner.CodeConflict, planner.Command{Type: "reorder_topic", TopicID: b.TopicID, BeforeID: a.TopicID, ListRev: stale})
	r.onTopic(a, planner.Command{Type: "move_topic", List: planner.Eventually})
	equal(t, "moved", []any{names(inSoon), names(inEventually)}, []any{[]string{"C", "B"}, []string{"A"}})
	r.wantHome(task, a)
	r.refused(planner.CodeInvalid, planner.Command{Type: "move_topic", TopicID: a.TopicID, Rev: ptr(r.topic(a).Topic.Rev), List: planner.InTopic})
	r.onTopic(a, planner.Command{Type: "move_topic", List: planner.Soon, BeforeID: b.TopicID})
	equal(t, "back in its place", names(inSoon), []string{"C", "A", "B"})
	r.onTopic(c, planner.Command{Type: "archive_topic"})
	r.onTopic(c, planner.Command{Type: "restore_topic", BeforeID: b.TopicID})
	equal(t, "restored in its place", names(inSoon), []string{"A", "C", "B"})
	r.onTopic(c, planner.Command{Type: "archive_topic"})
	r.onTopic(b, planner.Command{Type: "archive_topic"})
	r.onTopic(c, planner.Command{Type: "restore_topic", BeforeID: b.TopicID})
	equal(t, "last when the next one is gone", names(inSoon), []string{"A", "C"})

	seen := r.topic(a).Topic.Rev
	r.onTopic(a, planner.Command{Type: "save_topic", Name: ptr("Renamed")})
	r.refused(planner.CodeConflict, planner.Command{Type: "save_topic", TopicID: a.TopicID, Rev: &seen, Name: ptr("Stale")})
	equal(t, "task's topic", r.task(task).Topic, "Renamed")
}

func TestTopicsAndTasksShareOneOrder(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	order := func() []string { return r.list(inSoon).Order }
	first := r.add(inSoon, "First")
	trip := r.newTopic("Trip", planner.Soon)
	second := r.add(inSoon, "Second")
	shed := r.newTopic("Shed", planner.Soon)
	equal(t, "as they were added", order(), []string{first, trip.TopicID, second, shed.TopicID})

	stale := r.list(inSoon).Rev
	r.do(planner.Command{Type: "reorder_topic", TopicID: shed.TopicID, BeforeID: second, ListRev: stale})
	equal(t, "a topic between tasks", order(), []string{first, trip.TopicID, shed.TopicID, second})
	r.refused(planner.CodeConflict, planner.Command{Type: "reorder", TaskID: second, Home: &inSoon, BeforeID: first, ListRev: stale})
	r.do(planner.Command{Type: "reorder", TaskID: second, Home: &inSoon, BeforeID: shed.TopicID, ListRev: r.list(inSoon).Rev})
	equal(t, "a task between topics", order(), []string{first, trip.TopicID, second, shed.TopicID})
	r.restart()
	equal(t, "kept", order(), []string{first, trip.TopicID, second, shed.TopicID})

	// Tasks with a level go above topics too, and return to their place.
	r.on(second, planner.Command{Type: "mark", Level: ptr(planner.Priority)})
	equal(t, "raised", order(), []string{second, first, trip.TopicID, shed.TopicID})
	r.on(second, planner.Command{Type: "mark", Level: ptr(planner.NoLevel)})

	moved := r.move(second, inEventually).ID
	r.do(planner.Command{Type: "undo_move", TaskID: second, Rev: ptr(r.task(second).Rev), UndoActionID: moved})
	equal(t, "a move undone", order(), []string{first, trip.TopicID, second, shed.TopicID})
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Eventually})
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Soon, BeforeID: second})
	equal(t, "a topic back before a task", order(), []string{first, trip.TopicID, second, shed.TopicID})

	// A topic that comes back leaves the place of a raised task alone.
	r.on(second, planner.Command{Type: "mark", Level: ptr(planner.Priority)})
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Eventually})
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Soon, BeforeID: shed.TopicID})
	r.onTopic(trip, planner.Command{Type: "archive_topic"})
	r.onTopic(trip, planner.Command{Type: "restore_topic", BeforeID: shed.TopicID})
	equal(t, "back below the raised", order(), []string{second, first, trip.TopicID, shed.TopicID})
	r.on(second, planner.Command{Type: "mark", Level: ptr(planner.NoLevel)})
	equal(t, "no longer raised", order(), []string{first, second, trip.TopicID, shed.TopicID})
}

func TestATopicGoesAboveTasksOfAnyLevel(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	urgent, marked, plain, last := r.add(inSoon, "Urgent"), r.add(inSoon, "Marked"), r.add(inSoon, "Plain"), r.add(inSoon, "Last")
	trip, shed := r.newTopic("Trip", planner.Soon), r.newTopic("Shed", planner.Soon)
	order := func() []string { return r.list(inSoon).Order }
	mark := func(id string, level planner.Level) { r.on(id, planner.Command{Type: "mark", Level: &level}) }
	put := func(h planner.Home, before string, level planner.Level) {
		r.do(planner.Command{Type: "reorder_topic", TopicID: h.TopicID, BeforeID: before, Level: &level, ListRev: r.list(inSoon).Rev})
	}
	putTask := func(id, before string) {
		r.do(planner.Command{Type: "reorder", TaskID: id, Home: &inSoon, BeforeID: before, ListRev: r.list(inSoon).Rev})
	}
	mark(urgent, planner.Urgent)
	mark(marked, planner.Priority)
	put(trip, marked, planner.NoLevel)
	equal(t, "among levels", order(), []string{urgent, trip.TopicID, marked, plain, last, shed.TopicID})
	put(trip, urgent, planner.Urgent)
	put(shed, marked, planner.NoLevel)
	equal(t, "above them all", order(), []string{trip.TopicID, urgent, shed.TopicID, marked, plain, last})
	mark(last, planner.Urgent)
	equal(t, "a topic put first stays first", order(), []string{trip.TopicID, urgent, last, shed.TopicID, marked, plain})
	mark(last, planner.NoLevel)
	// Stored before all the others.
	putTask(plain, "")
	mark(urgent, planner.NoLevel)
	putTask(last, urgent)
	mark(last, planner.Urgent)
	equal(t, "also above one that was placed later", order()[0], trip.TopicID)
	mark(last, planner.NoLevel)
	mark(urgent, planner.Urgent)
	putTask(plain, last)

	// Its place comes back with it.
	for undo, c := range map[string][2]planner.Command{
		"a move":  {{Type: "move_topic", List: planner.Eventually}, {Type: "move_topic", List: planner.Soon}},
		"archive": {{Type: "archive_topic"}, {Type: "restore_topic"}},
	} {
		r.onTopic(trip, c[0])
		c[1].BeforeID, c[1].Level = urgent, ptr(planner.Urgent)
		r.onTopic(trip, c[1])
		equal(t, undo+" undone", order(), []string{trip.TopicID, urgent, shed.TopicID, marked, plain, last})
	}
	r.refused(planner.CodeInvalid, planner.Command{Type: "move_topic", TopicID: trip.TopicID, Rev: ptr(r.topic(trip).Topic.Rev), List: planner.Now, Level: ptr(planner.Level(3))})
	r.restart()
	equal(t, "kept", order(), []string{trip.TopicID, urgent, shed.TopicID, marked, plain, last})

	// A topic gives way to a task that goes above it, which keeps its level.
	complete(r, urgent)
	complete(r, marked)
	putTask(last, trip.TopicID)
	equal(t, "a task above two topics", order(), []string{last, trip.TopicID, shed.TopicID, plain})
	equal(t, "keeps its level", r.task(last).Level, planner.NoLevel)
	mark(plain, planner.Priority)
	equal(t, "the topics no longer stay first", order(), []string{plain, last, trip.TopicID, shed.TopicID})

	put(shed, "", planner.NoLevel)
	r.onTopic(shed, planner.Command{Type: "move_topic", List: planner.Now})
	r.onTopic(shed, planner.Command{Type: "move_topic", List: planner.Soon})
	equal(t, "a moved topic goes last", order(), []string{plain, last, trip.TopicID, shed.TopicID})
}

func TestUndoPutsATopicBackAmongItsLevel(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	plain, bill := r.add(inSoon, "Plain"), r.add(inSoon, "Bill")
	trip := r.newTopic("Trip", planner.Soon)
	r.on(bill, planner.Command{Type: "mark", Level: ptr(planner.Urgent)})
	r.do(planner.Command{Type: "reorder_topic", TopicID: trip.TopicID, BeforeID: bill, Level: ptr(planner.Urgent), ListRev: r.list(inSoon).Rev})
	r.do(planner.Command{Type: "reorder_topic", TopicID: trip.TopicID, BeforeID: plain, ListRev: r.list(inSoon).Rev})
	want := []string{bill, trip.TopicID, plain}
	equal(t, "last of its level", r.list(inSoon).Order, want)
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Eventually})
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Soon, BeforeID: plain, Level: ptr(planner.Urgent)})
	equal(t, "move undone", r.list(inSoon).Order, want)
	r.onTopic(trip, planner.Command{Type: "archive_topic"})
	r.onTopic(trip, planner.Command{Type: "restore_topic", BeforeID: plain, Level: ptr(planner.Urgent)})
	equal(t, "archiving undone", r.list(inSoon).Order, want)
}

func TestATopicPutLastStaysBelowWhatBecomesUrgent(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	a, b := r.newTopic("A", planner.Soon).TopicID, r.newTopic("B", planner.Soon).TopicID
	r.do(planner.Command{Type: "reorder_topic", TopicID: a, ListRev: r.list(inSoon).Rev})
	task := r.add(inSoon, "Task")
	r.on(task, planner.Command{Type: "mark", Level: ptr(planner.Urgent)})
	equal(t, "order", r.list(inSoon).Order, []string{task, b, a})
}

func TestReorderingMovesNothingElse(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	a, b, c := r.add(inSoon, "A"), r.add(inSoon, "B"), r.add(inSoon, "C")
	x, y := r.newTopic("X", planner.Soon).TopicID, r.newTopic("Y", planner.Soon).TopicID
	order := func() []string { return r.list(inSoon).Order }
	mark := func(id string, level planner.Level) { r.on(id, planner.Command{Type: "mark", Level: &level}) }
	reorder := func(c planner.Command) {
		c.ListRev = r.list(inSoon).Rev
		if c.TaskID != "" {
			c.Type, c.Home = "reorder", &inSoon
		} else {
			c.Type = "reorder_topic"
		}
		r.do(c)
	}
	mark(b, planner.Priority)
	mark(c, planner.Priority)
	equal(t, "raised", order(), []string{b, c, a, x, y})
	reorder(planner.Command{TopicID: y, BeforeID: x})
	equal(t, "a topic moved", order(), []string{b, c, a, y, x})
	// To go last among the raised is to go before the first of the rest.
	reorder(planner.Command{TaskID: b, BeforeID: a})
	equal(t, "last of the raised", order(), []string{c, b, a, y, x})
	reorder(planner.Command{TaskID: a, BeforeID: b, Level: ptr(planner.Priority)})
	equal(t, "raised by moving", order(), []string{c, a, b, y, x})
	reorder(planner.Command{TaskID: c, BeforeID: y, Level: ptr(planner.NoLevel)})
	equal(t, "first of the rest", order(), []string{a, b, c, y, x})
	mark(a, planner.NoLevel)
	mark(b, planner.NoLevel)
	equal(t, "no levels", order(), []string{a, b, c, y, x})

	mark(b, planner.Priority)
	reorder(planner.Command{TopicID: x})
	reorder(planner.Command{TopicID: x, BeforeID: y})
	mark(b, planner.NoLevel)
	equal(t, "a raised task back in its place", order(), []string{a, b, c, x, y})
}

func TestATaskPutAboveATopicLeavesTheOtherTasksInOrder(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	b, c, urgent := r.add(inSoon, "B"), r.add(inSoon, "C"), r.add(inSoon, "Urgent")
	trip := r.newTopic("Trip", planner.Soon).TopicID
	a := r.add(inSoon, "A")
	order := func() []string { return r.list(inSoon).Order }
	mark := func(id string, level planner.Level) { r.on(id, planner.Command{Type: "mark", Level: &level}) }
	mark(b, planner.Priority)
	mark(urgent, planner.Urgent)
	for _, before := range []string{urgent, b} {
		r.do(planner.Command{Type: "reorder_topic", TopicID: trip, BeforeID: before, Level: ptr(planner.Urgent), ListRev: r.list(inSoon).Rev})
	}
	complete(r, urgent)
	equal(t, "before", order(), []string{trip, b, c, a})
	r.do(planner.Command{Type: "reorder", TaskID: a, Home: &inSoon, BeforeID: trip, Level: ptr(planner.Priority), ListRev: r.list(inSoon).Rev})
	equal(t, "put first", order(), []string{a, trip, b, c})
	mark(c, planner.Priority)
	equal(t, "once both have one level", order(), []string{a, trip, b, c})
}

func TestArchivingATopicAsksAboutOpenTasks(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Eventually)
	single := r.add(inNow, "Single")
	pressing, later := r.add(topic, "Pressing"), r.add(topic, "Later")
	done := r.add(topic, "Finished")
	complete(r, done)
	r.move(pressing, inNow)
	ask := planner.Command{Type: "archive_topic", TopicID: topic.TopicID, Rev: ptr(r.topic(topic).Topic.Rev)}
	equal(t, "details", r.refused(planner.CodeOpenTasks, ask).Details, planner.OpenTasks{IDs: []string{pressing, later}})

	r.onTopic(topic, planner.Command{Type: "archive_topic", Choice: "keep"})
	r.wantHome(pressing, inNow)
	r.wantHome(later, inEventually)
	r.wantHome(done, topic)
	equal(t, "now", ids(r.list(inNow).Open), []string{single, pressing})
	equal(t, "topics", len(r.list(inEventually).Topics), 0)
	a, err := r.s.Archive()
	if err != nil {
		t.Fatal(err)
	}
	equal(t, "archived topics", []any{len(a.Topics), a.Topics[0].Name}, []any{1, "Fictional trip"})
	r.refused(planner.CodeInvalid, planner.Command{Type: "move", TaskID: later, Rev: ptr(r.task(later).Rev), Home: &topic})
	r.onTopic(topic, planner.Command{Type: "restore_topic"})
	equal(t, "returns with finished work", ids(r.topic(topic).Completed), []string{done})
}

func TestATopicInNow(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	order := func() []string { return r.list(inNow).Order }
	single := r.add(inNow, "Single")
	trip := r.newTopic("Fictional trip", planner.Now)
	photos := r.add(trip, "Photos")
	visa := r.add(trip, "Visa", after(photos, planner.Delay{}))
	equal(t, "created", order(), []string{single, trip.TopicID})
	equal(t, "its tasks are in the topic only", ids(r.list(inNow).Open), []string{single})

	// A task that is in Next too has a row of its own.
	r.move(photos, inNow)
	equal(t, "and its task", order(), []string{single, trip.TopicID, photos})
	r.do(planner.Command{Type: "reorder_topic", TopicID: trip.TopicID, BeforeID: single, Level: ptr(planner.Urgent), ListRev: r.list(inNow).Rev})
	r.do(planner.Command{Type: "reorder", TaskID: photos, Home: &inNow, BeforeID: single, ListRev: r.list(inNow).Rev})
	equal(t, "ordered", order(), []string{trip.TopicID, photos, single})
	r.on(single, planner.Command{Type: "mark", Level: ptr(planner.Priority)})
	equal(t, "still first", order(), []string{trip.TopicID, single, photos})
	r.on(single, planner.Command{Type: "mark", Level: ptr(planner.NoLevel)})

	// Out of Next and back before the same row, also when that is a yearly date.
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Eventually})
	equal(t, "moved out", [][]string{order(), r.list(inEventually).Order}, [][]string{{photos, single}, {trip.TopicID}})
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Now, BeforeID: single})
	equal(t, "moved in", order(), []string{photos, trip.TopicID, single})
	sam := r.saveAnnual("Sam Example", 3, 5, ptr(10))
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Soon})
	r.onTopic(trip, planner.Command{Type: "move_topic", List: planner.Now, BeforeID: sam})
	equal(t, "before a yearly date without a place", order(), []string{photos, single, trip.TopicID, sam})

	// Tasks that stay when it is archived are single ones, and one that waits is not in Next.
	passport := r.add(trip, "Passport")
	r.onTopic(trip, planner.Command{Type: "archive_topic", Choice: "keep"})
	for id, h := range map[string]planner.Home{photos: inNow, passport: inNow, visa: inSoon} {
		r.wantHome(id, h)
	}
	equal(t, "archived", order(), []string{photos, single, passport, sam})
	r.onTopic(trip, planner.Command{Type: "restore_topic", BeforeID: single})
	equal(t, "restored", order(), []string{photos, trip.TopicID, single, passport, sam})
}

func TestWorkOfAnArchivedTopicInNow(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	trip := r.newTopic("Fictional trip", planner.Now)
	pack, visa := r.add(trip, "Pack"), r.add(trip, "Visa")
	complete(r, pack)
	complete(r, visa)
	r.onTopic(trip, planner.Command{Type: "archive_topic"})
	noHome := func(c *planner.Command) { c.Home = nil }
	next := r.add(planner.Home{}, "Unpack", noHome, after(pack, planner.Delay{Kind: planner.DelayDays, N: 1}))
	r.wantHome(next, inSoon)
	ready := r.add(planner.Home{}, "Send a card", noHome, after(pack, planner.Delay{}))
	r.wantHome(ready, inSoon)
	r.on(pack, planner.Command{Type: "reopen"})
	r.wantHome(pack, inNow)
	r.on(visa, planner.Command{Type: "remove"})
	r.on(visa, planner.Command{Type: "restore"})
	r.wantHome(visa, inNow)
}

func TestATopicMadeFromAnotherInNowGoesInSoon(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(r.newTopic("Fictional trip", planner.Now), "Paint the hall")
	r.on(id, planner.Command{Type: "move", Home: &planner.Home{Kind: planner.InTopic}, Name: ptr("Painting")})
	equal(t, "topics", []any{r.list(inNow).Topics[0].Name, r.list(inSoon).Topics[0].Name}, []any{"Fictional trip", "Painting"})
}

func TestArchivingATopicCanRemoveItsTasks(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	first := r.add(topic, "Photos")
	second := r.add(topic, "Visa", after(first, planner.Delay{}))
	outside := r.add(r.newTopic("Party", planner.Soon), "Celebrate", after(second, planner.Delay{}))
	archive := planner.Command{Type: "archive_topic", TopicID: topic.TopicID, Rev: ptr(r.topic(topic).Topic.Rev), Choice: "remove", Seen: []string{first}}
	equal(t, "asks again about a task added since", r.refused(planner.CodeOpenTasks, archive).Details,
		planner.OpenTasks{IDs: []string{first, second}})
	archive.Seen = []string{first, second}
	e := r.refused(planner.CodeNeedsResolution, archive)
	affected := e.Details.([]planner.Affected)
	equal(t, "asks only about work elsewhere", []any{len(affected), affected[0].TaskID}, []any{1, outside})
	equal(t, "nothing changed", r.task(first).Status, "open")

	archive.Resolutions = map[string]planner.Resolution{affected[0].LinkID: {Do: "release"}}
	r.do(archive)
	equal(t, "status", []string{r.task(first).Status, r.task(second).Status, r.task(outside).Status},
		[]string{"archived", "archived", "open"})
	// A task brought back while its topic is archived becomes a single one.
	r.on(first, planner.Command{Type: "restore"})
	r.wantHome(first, inSoon)
}

func TestDeletingATopicKeepsItsTasks(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Zanzibar surprise", planner.Eventually)
	done, removed := r.add(topic, "Finished"), r.add(topic, "Removed")
	complete(r, done)
	r.on(removed, planner.Command{Type: "remove"})
	r.refused(planner.CodeInvalid, planner.Command{Type: "delete_topic", TopicID: topic.TopicID, Rev: ptr(r.topic(topic).Topic.Rev), Confirm: true})
	r.onTopic(topic, planner.Command{Type: "archive_topic"})
	r.refused(planner.CodeConfirm, planner.Command{Type: "delete_topic", TopicID: topic.TopicID, Rev: ptr(r.topic(topic).Topic.Rev)})
	r.onTopic(topic, planner.Command{Type: "delete_topic", Confirm: true})
	r.wantHome(done, inSoon)
	r.wantHome(removed, inSoon)
	equal(t, "status", []string{r.task(done).Status, r.task(removed).Status}, []string{"done", "archived"})
	equal(t, "names for history", len(r.detail(done).Topics), 0)
	e, err := r.s.Export()
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(e)
	if strings.Contains(string(raw), "Zanzibar") {
		t.Fatal("the topic's name is still stored")
	}
}

func TestWaitingForFinishedWorkOfATopicBeingArchived(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Soon)
	done, open := r.add(topic, "Photos"), r.add(topic, "Visa")
	outside := r.add(inSoon, "Celebrate")
	r.on(outside, planner.Command{Type: "link", PrereqID: open, Delay: &planner.Delay{Kind: planner.DelayDays, N: 3}})
	r.move(outside, inSoon)
	complete(r, done)
	link := r.task(outside).Blockers[0].LinkID
	r.onTopic(topic, planner.Command{Type: "archive_topic", Choice: "remove", Seen: []string{open},
		Resolutions: map[string]planner.Resolution{link: {Do: "replace", ReplacementID: done}}})
	equal(t, "status", r.task(outside).Status, "waiting")
	r.wantHome(outside, inSoon)
}

func TestReopeningWorkOfAnArchivedTopic(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Eventually)
	id := r.add(topic, "Pack")
	r.move(id, inNow)
	complete(r, id)
	r.onTopic(topic, planner.Command{Type: "archive_topic"})
	r.on(id, planner.Command{Type: "reopen"})
	r.wantHome(id, inEventually)
	equal(t, "out of now", []any{r.task(id).InNow, len(r.list(inNow).Open)}, []any{false, 0})
}

func TestUndoingTheRemovalOfFinishedWorkInAnArchivedTopic(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	topic := r.newTopic("Fictional trip", planner.Eventually)
	id := r.add(topic, "Pack")
	r.move(id, inNow)
	complete(r, id)
	r.onTopic(topic, planner.Command{Type: "archive_topic"})
	before := r.task(id)
	removal := r.nextID()
	r.on(id, planner.Command{ID: removal, Type: "remove"})
	r.do(planner.Command{Type: "undo_remove", UndoActionID: removal})
	r.wantHome(id, topic)
	equal(t, "in next as before", r.task(id).InNow, before.InNow)
	r.onTopic(topic, planner.Command{Type: "restore_topic"})
	equal(t, "returns with its topic", ids(r.topic(topic).Completed), []string{id})
}

// ---- notes ----

func TestNotesAreKeptAndLimited(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Find a place", func(c *planner.Command) { c.Note = ptr("  Near the park\nhttps://example.com  ") })
	equal(t, "note", r.task(id).Note, "Near the park\nhttps://example.com")
	seen := r.task(id).Rev
	r.on(id, planner.Command{Type: "edit", Note: ptr(strings.Repeat("é", 5000))})
	r.refused(planner.CodeConflict, planner.Command{Type: "edit", TaskID: id, Rev: &seen, Note: ptr("Stale")})
	r.refused(planner.CodeInvalid, planner.Command{Type: "edit", TaskID: id, Rev: ptr(r.task(id).Rev), Note: ptr(strings.Repeat("é", 5001))})
	r.on(id, planner.Command{Type: "edit", Note: ptr("")})
	equal(t, "cleared", r.task(id).Note, "")
}

// ---- completed work ----

func TestCompletedWorkIsListedLatestFirst(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first, second := r.add(inNow, "First"), r.add(inEventually, "Second")
	complete(r, first)
	r.at("2027-03-05 09:00")
	complete(r, second)
	done, err := r.s.Completed()
	if err != nil {
		t.Fatal(err)
	}
	equal(t, "completed", ids(done), []string{second, first})
	equal(t, "today only", len(r.list(inNow).Completed), 0)
	r.on(first, planner.Command{Type: "reopen"})
	r.wantHome(first, inNow)
}

// ---- time and settings ----

func TestElapsedTimeIsTheSameRunningOrPaused(t *testing.T) {
	plan := func(r *rig) {
		prereq := r.add(inNow, "Order paint")
		r.add(inSoon, "Paint the shelf", after(prereq, planner.Delay{Kind: planner.DelayHours, N: 60}))
		sand := r.add(inSoon, "Sand the shelf", due("2027-03-10"), after(prereq, planner.Delay{Kind: planner.DelayDays, N: 3}))
		r.on(sand, planner.Command{Type: "create_before", Text: ptr("Get a sander"), Deadline: ptr("2027-03-04")})
		r.add(inNow, "Unfinished")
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
		text := string(out)
		for id, topic := range e.Topics {
			text = strings.ReplaceAll(text, id, topic.Name)
		}
		return text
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

func TestTheDayFollowsTheTimeZoneBothWays(t *testing.T) {
	r := newRig(t, "2027-03-01 23:30")
	r.visit("2027-03-02 00:30")
	// It is still March 1 there.
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{TimeZone: ptr("America/Los_Angeles")}})
	equal(t, "planning date", r.board().PlanningDate, "2027-03-01")
	r.visit("2027-03-02 12:00")
	equal(t, "planning date", r.board().PlanningDate, "2027-03-02")
}

func TestChangingOneSettingKeepsTheOthers(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	want := r.board().Settings
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{DueSoonDays: ptr(10)}})
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{AnnualNotice: ptr(5)}})
	r.do(planner.Command{Type: "settings", Settings: &planner.SettingsChange{GapDays: ptr(1)}})
	want.DueSoonDays, want.AnnualNotice, want.GapDays = 10, 5, 1
	equal(t, "settings", r.board().Settings, want)
}

func TestUnusableSettingsAreRefused(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	before := r.board().Settings
	for _, change := range []planner.SettingsChange{
		{TimeZone: ptr("Nowhere/Special")}, {TimeZone: ptr("Local")},
		{DueSoonDays: ptr(61)}, {GapDays: ptr(-1)}, {AnnualNotice: ptr(61)},
	} {
		r.refused(planner.CodeInvalid, planner.Command{Type: "settings", Settings: &change})
	}
	equal(t, "settings", r.board().Settings, before)
}
