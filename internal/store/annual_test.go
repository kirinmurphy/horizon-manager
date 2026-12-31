package store

import (
	"testing"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

func (r *rig) saveAnnual(name string, month, day int, notice *int) string {
	r.t.Helper()
	return r.do(planner.Command{Type: "save_annual", Name: &name, Month: month, Day: day, Notice: notice}).SubjectID
}

func (r *rig) annual() []planner.AnnualView {
	r.t.Helper()
	list, err := r.s.Annual()
	if err != nil {
		r.t.Fatal(err)
	}
	return list
}

// due lists the yearly dates that Now shows, in its order.
func (r *rig) due() []planner.AnnualOccurrence {
	r.t.Helper()
	out := []planner.AnnualOccurrence{}
	for _, a := range r.list(inNow).Annual {
		out = append(out, planner.AnnualOccurrence{ID: a.ID, Rev: a.Rev, Name: a.Name, On: a.Next})
	}
	return out
}

func (r *rig) settle(a planner.AnnualOccurrence, undo bool) {
	r.t.Helper()
	r.do(planner.Command{Type: "settle_annual", AnnualID: a.ID, Rev: &a.Rev, On: a.On, Undo: undo})
}

func (r *rig) dueAt(at string) []planner.AnnualOccurrence {
	r.t.Helper()
	r.at(at)
	return r.due()
}

// remindedOn lists the days, of those given, on which Now shows a reminder.
func (r *rig) remindedOn(dates ...string) []string {
	r.t.Helper()
	out := []string{}
	for _, d := range dates {
		if len(r.dueAt(d+" 09:00")) > 0 {
			out = append(out, d)
		}
	}
	return out
}

func TestALeapDayIsObservedEveryYear(t *testing.T) {
	r := newRig(t, "2027-01-10 09:00")
	r.saveAnnual("Robin Example", 2, 29, nil)
	equal(t, "reminders", r.remindedOn("2027-02-25", "2027-02-26", "2027-02-27", "2027-02-28", "2027-03-01",
		"2028-02-26", "2028-02-27", "2028-02-28", "2028-02-29", "2028-03-01"),
		[]string{"2027-02-26", "2027-02-27", "2027-02-28", "2028-02-27", "2028-02-28", "2028-02-29"})
	a := r.annual()[0]
	equal(t, "stored date", []any{a.Month, a.Day, a.Next}, []any{2, 29, "2029-02-28"})
}

func TestYearlyRemindersAcrossNewYear(t *testing.T) {
	r := newRig(t, "2026-12-01 09:00")
	r.saveAnnual("Sam Example", 1, 2, nil)
	r.saveAnnual("Renew the pass", 1, 20, ptr(30))
	equal(t, "own notice", r.dueAt("2026-12-21 09:00")[0].Name, "Renew the pass")
	equal(t, "days", len(r.dueAt("2026-12-30 09:00")), 1)
	equal(t, "days", len(r.dueAt("2026-12-31 09:00")), 2)

	// Checking one off settles this occurrence only, and shows it as done that day.
	b := r.due()[0]
	equal(t, "soonest first", []any{b.Name, b.On}, []any{"Sam Example", "2027-01-02"})
	r.settle(b, false)
	a := r.board().Attention
	equal(t, "done", []any{len(r.due()), a.AnnualDone[0].On}, []any{1, "2027-01-02"})
	r.settle(a.AnnualDone[0], true)
	equal(t, "undone", []int{len(r.due()), len(r.board().Attention.AnnualDone)}, []int{2, 0})
	r.settle(r.due()[0], false)
	a = r.visit("2027-01-01 09:00").Attention
	equal(t, "next day", []int{len(r.due()), len(a.AnnualDone)}, []int{1, 0})
	equal(t, "still settled", len(r.dueAt("2027-01-02 09:00")), 1)
	equal(t, "next year", len(r.dueAt("2027-12-31 09:00")), 2)
}

func TestAMissedYearlyDateDoesNotStay(t *testing.T) {
	r := newRig(t, "2027-01-02 09:00")
	r.saveAnnual("Sam Example", 1, 2, ptr(0))
	b := r.due()[0]
	equal(t, "reminders", r.remindedOn("2027-01-03", "2027-12-31"), []string{})

	// An answer that arrives a day late must not settle the next year.
	settle := planner.Command{Type: "settle_annual", AnnualID: b.ID, Rev: &b.Rev, On: b.On}
	r.at("2027-01-03 09:00")
	r.do(settle)
	equal(t, "next year", r.remindedOn("2028-01-02"), []string{"2028-01-02"})
	settle.Rev, settle.On = &r.annual()[0].Rev, "2028-01-05"
	r.refused(planner.CodeInvalid, settle)
}

func TestEditingAYearlyDate(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.saveAnnual("Sam Example", 3, 3, ptr(5))
	r.settle(r.due()[0], false)
	a := r.annual()[0]
	save := planner.Command{Type: "save_annual", AnnualID: a.ID, Rev: ptr(a.Rev), Name: ptr("Sam E."), Month: 3, Day: 3}
	r.do(save)
	a = r.annual()[0]
	equal(t, "notice uses the setting again", a.Notice == nil, true)
	equal(t, "still settled", len(r.due()), 0)
	r.refused(planner.CodeConflict, save)
	save.Rev, save.Day = &a.Rev, 2
	r.do(save)
	equal(t, "a new day is not settled", len(r.due()), 1)

	for _, bad := range []planner.Command{
		{Name: ptr("X"), Month: 2, Day: 30},
		{Name: ptr(" "), Month: 2, Day: 3},
		{Name: ptr("X"), Month: 2, Day: 3, Notice: ptr(366)},
	} {
		bad.Type = "save_annual"
		r.refused(planner.CodeInvalid, bad)
	}
}

func TestReadingChangesNoYearlyDate(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.saveAnnual("Sam Example", 6, 3, ptr(5))
	rev := r.annual()[0].Rev
	r.add(inNow, "Unrelated")
	equal(t, "revision", r.annual()[0].Rev, rev)
}

func (r *rig) reorderAnnual(id, before string) planner.Command {
	r.t.Helper()
	return planner.Command{Type: "reorder_annual", AnnualID: id, BeforeID: before, ListRev: r.list(inNow).Rev}
}

func TestAYearlyDateIsARowOfNow(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	order := func() []string { return r.list(inNow).Order }
	first, second := r.add(inNow, "First"), r.add(inNow, "Second")
	later := r.saveAnnual("Alex Example", 3, 5, ptr(10))
	sooner := r.saveAnnual("Sam Example", 3, 4, ptr(10))
	equal(t, "last, next one first", order(), []string{first, second, sooner, later})
	third := r.add(inNow, "Third")
	equal(t, "after what is added later", order(), []string{first, second, third, sooner, later})

	revs := []any{r.annual()[0].Rev, r.annual()[1].Rev}
	stale := r.reorderAnnual(sooner, second)
	r.do(r.reorderAnnual(later, second))
	equal(t, "moved", order(), []string{first, later, second, third, sooner})
	equal(t, "revisions", []any{r.annual()[0].Rev, r.annual()[1].Rev}, revs)
	r.refused(planner.CodeConflict, stale)
	fourth := r.add(inNow, "Fourth")
	equal(t, "each has its place now", order(), []string{first, later, second, third, sooner, fourth})
	r.restart()
	r.do(planner.Command{Type: "reorder", TaskID: fourth, Home: &inNow, BeforeID: later, ListRev: r.list(inNow).Rev})
	equal(t, "a task before it", order(), []string{first, fourth, later, second, third, sooner})

	// Checked off and back, it returns to its place.
	r.settle(r.due()[0], false)
	equal(t, "checked off", order(), []string{first, fourth, second, third, sooner})
	r.settle(r.board().Attention.AnnualDone[0], true)
	equal(t, "unchecked", order(), []string{first, fourth, later, second, third, sooner})

	// The day before and the day itself raise it above the rest.
	r.at("2027-03-03 09:00")
	equal(t, "the day before", order(), []string{sooner, first, fourth, later, second, third})
	r.refused(planner.CodeInvalid, r.reorderAnnual(sooner, second))
	r.at("2027-03-04 09:00")
	equal(t, "today and tomorrow", order(), []string{sooner, later, first, fourth, second, third})
	r.at("2027-03-05 09:00")
	equal(t, "the day has ended", order(), []string{later, first, fourth, second, third})
	r.at("2028-02-28 09:00")
	equal(t, "last again next year", order(), []string{first, fourth, second, third, sooner, later})
	r.at("2028-01-01 09:00")
	r.refused(planner.CodeInvalid, r.reorderAnnual(sooner, first))
}

func TestAReorderedTaskGivesYearlyDatesTheirPlace(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first, second := r.add(inNow, "First"), r.add(inNow, "Second")
	sam := r.saveAnnual("Sam Example", 3, 3, nil)
	r.do(planner.Command{Type: "reorder", TaskID: first, Home: &inNow, ListRev: r.list(inNow).Rev})
	equal(t, "a task after it", r.list(inNow).Order, []string{second, sam, first})
	// The only row of its level does not move, and the others are still placed.
	r = newRig(t, "2027-03-01 09:00")
	first = r.add(inNow, "First")
	sam = r.saveAnnual("Sam Example", 3, 3, nil)
	r.do(planner.Command{Type: "reorder", TaskID: first, Home: &inNow, BeforeID: sam, Level: ptr(planner.Priority), ListRev: r.list(inNow).Rev})
	later := r.add(inNow, "Later")
	equal(t, "added after it", r.list(inNow).Order, []string{first, sam, later})
}
