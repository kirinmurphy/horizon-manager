package store

import (
	"testing"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

func (r *rig) saveAnnual(name string, kind planner.AnnualKind, month, day int, notice *int) string {
	r.t.Helper()
	return r.do(planner.Command{Type: "save_annual", Name: &name, Kind: kind, Month: month, Day: day, Notice: notice}).SubjectID
}

func (r *rig) annual() []planner.AnnualView {
	r.t.Helper()
	list, err := r.s.Annual()
	if err != nil {
		r.t.Fatal(err)
	}
	return list
}

func (r *rig) settle(a planner.AnnualReminder, undo bool) {
	r.t.Helper()
	r.do(planner.Command{Type: "settle_annual", AnnualID: a.ID, Rev: &a.Rev, On: a.On, Undo: undo})
}

// remindedOn lists the days, of those given, on which Now shows a reminder.
func (r *rig) remindedOn(dates ...string) []string {
	r.t.Helper()
	out := []string{}
	for _, d := range dates {
		if len(r.visit(d+" 09:00").Attention.Annual) > 0 {
			out = append(out, d)
		}
	}
	return out
}

func TestALeapDayIsObservedEveryYear(t *testing.T) {
	r := newRig(t, "2027-01-10 09:00")
	r.saveAnnual("Robin Example", planner.Birthday, 2, 29, nil)
	equal(t, "reminders", r.remindedOn("2027-02-25", "2027-02-26", "2027-02-27", "2027-02-28", "2027-03-01",
		"2028-02-26", "2028-02-27", "2028-02-28", "2028-02-29", "2028-03-01"),
		[]string{"2027-02-26", "2027-02-27", "2027-02-28", "2028-02-27", "2028-02-28", "2028-02-29"})
	a := r.annual()[0]
	equal(t, "stored date", []any{a.Month, a.Day, a.Next}, []any{2, 29, "2029-02-28"})
}

func TestYearlyRemindersAcrossNewYear(t *testing.T) {
	r := newRig(t, "2026-12-01 09:00")
	r.saveAnnual("Sam Example", planner.Birthday, 1, 2, nil)
	r.saveAnnual("Renew the pass", planner.OtherAnnual, 1, 20, ptr(30))
	equal(t, "own notice", r.visit("2026-12-21 09:00").Attention.Annual[0].Name, "Renew the pass")
	equal(t, "days", len(r.visit("2026-12-30 09:00").Attention.Annual), 1)
	equal(t, "days", len(r.visit("2026-12-31 09:00").Attention.Annual), 2)

	// Checking one off settles this occurrence only, and shows it as done that day.
	b := r.board().Attention.Annual[0]
	equal(t, "soonest first", []any{b.Name, b.On}, []any{"Sam Example", "2027-01-02"})
	r.settle(b, false)
	a := r.board().Attention
	equal(t, "done", []any{len(a.Annual), a.AnnualDone[0].On}, []any{1, "2027-01-02"})
	r.settle(a.AnnualDone[0], true)
	equal(t, "undone", []int{len(r.board().Attention.Annual), len(r.board().Attention.AnnualDone)}, []int{2, 0})
	r.settle(r.board().Attention.Annual[0], false)
	a = r.visit("2027-01-01 09:00").Attention
	equal(t, "next day", []int{len(a.Annual), len(a.AnnualDone)}, []int{1, 0})
	equal(t, "still settled", len(r.visit("2027-01-02 09:00").Attention.Annual), 1)
	equal(t, "next year", len(r.visit("2027-12-31 09:00").Attention.Annual), 2)
}

func TestAMissedYearlyDateDoesNotStay(t *testing.T) {
	r := newRig(t, "2027-01-02 09:00")
	r.saveAnnual("Sam Example", planner.Anniversary, 1, 2, ptr(0))
	b := r.board().Attention.Annual[0]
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
	r.saveAnnual("Sam Example", planner.Birthday, 3, 3, ptr(5))
	r.settle(r.board().Attention.Annual[0], false)
	a := r.annual()[0]
	save := planner.Command{Type: "save_annual", AnnualID: a.ID, Rev: ptr(a.Rev), Name: ptr("Sam E."), Kind: planner.Birthday, Month: 3, Day: 3}
	r.do(save)
	a = r.annual()[0]
	equal(t, "notice uses the setting again", a.Notice == nil, true)
	equal(t, "still settled", len(r.board().Attention.Annual), 0)
	r.refused(planner.CodeConflict, save)
	save.Rev, save.Day = &a.Rev, 2
	r.do(save)
	equal(t, "a new day is not settled", len(r.board().Attention.Annual), 1)

	for _, bad := range []planner.Command{
		{Name: ptr("X"), Kind: planner.Birthday, Month: 2, Day: 30},
		{Name: ptr("X"), Kind: "wedding", Month: 2, Day: 3},
		{Name: ptr(" "), Kind: planner.Birthday, Month: 2, Day: 3},
		{Name: ptr("X"), Kind: planner.Birthday, Month: 2, Day: 3, Notice: ptr(366)},
	} {
		bad.Type = "save_annual"
		r.refused(planner.CodeInvalid, bad)
	}
}

func TestReadingChangesNoYearlyDate(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.saveAnnual("Sam Example", planner.Birthday, 6, 3, ptr(5))
	rev := r.annual()[0].Rev
	r.add(inNow, "Unrelated")
	equal(t, "revision", r.annual()[0].Rev, rev)
}
