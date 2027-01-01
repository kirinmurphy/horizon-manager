package planner

import (
	"sort"
	"time"
)

// observedIn returns the day a yearly date falls on in a year. February 29 is
// observed on February 28 when the year has no leap day.
func (a *Annual) observedIn(year int) Date {
	day := time.Date(year, time.Month(a.Month), a.Day, 0, 0, 0, 0, time.UTC)
	if day.Month() != time.Month(a.Month) {
		day = time.Date(year, time.Month(a.Month)+1, 0, 0, 0, 0, 0, time.UTC)
	}
	return DateOf(day)
}

// Next returns the first occurrence on or after today.
func (a *Annual) Next(today Date) Date {
	year := today.utc().Year()
	if next := a.observedIn(year); next >= today {
		return next
	}
	return a.observedIn(year + 1)
}

type AnnualView struct {
	ID     string `json:"id"`
	Rev    int64  `json:"rev"`
	Name   string `json:"name"`
	Month  int    `json:"month"`
	Day    int    `json:"day"`
	Notice *int   `json:"notice,omitempty"`
	Next   Date   `json:"next"`
}

// AnnualOccurrence is a yearly date and one day that it falls on.
type AnnualOccurrence struct {
	ID   string `json:"id"`
	Rev  int64  `json:"rev"`
	Name string `json:"name"`
	On   Date   `json:"on"`
}

// Annual lists the yearly dates, next one first.
func (p *Planner) Annual() []AnnualView {
	out := []AnnualView{}
	for _, a := range sortedValues(p.State.Annual, func(a *Annual) string {
		return string(a.Next(p.today)) + a.Name + a.ID
	}) {
		out = append(out, p.annualView(a))
	}
	return out
}

func (p *Planner) annualView(a *Annual) AnnualView {
	return AnnualView{a.ID, a.Rev, a.Name, a.Month, a.Day, a.Notice, a.Next(p.today)}
}

// isDue reports whether Now shows a yearly date: from the notice day until it is
// checked off or the day ends.
func (p *Planner) isDue(a *Annual) bool {
	notice := p.State.Settings.AnnualNotice
	if a.Notice != nil {
		notice = *a.Notice
	}
	next := a.Next(p.today)
	return a.SettledFor < next && p.today.DaysUntil(next) <= notice
}

// annualDone lists the yearly dates checked off today.
func (p *Planner) annualDone() []AnnualOccurrence {
	out := []AnnualOccurrence{}
	for _, a := range p.State.Annual {
		if a.SettledOn == p.today {
			out = append(out, AnnualOccurrence{a.ID, a.Rev, a.Name, a.SettledFor})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		return string(a.On)+a.Name+a.ID < string(b.On)+b.Name+b.ID
	})
	return out
}

// reorderAnnual changes the place of a yearly date in Now.
func (p *Planner) reorderAnnual(c Command) (string, error) {
	a := p.State.Annual[c.AnnualID]
	if a == nil {
		return "", refuse(CodeNotFound, "That yearly date no longer exists.")
	}
	now := Home{Kind: Now}
	if err := p.checkOrder(now, c.ListRev); err != nil {
		return "", err
	}
	return a.ID, p.putBefore(now, a.ID, c.BeforeID)
}

// ValidMonthDay reports whether month and day name a real calendar day,
// counting February 29.
func ValidMonthDay(month, day int) bool {
	d := time.Date(2000, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	return month >= 1 && month <= 12 && int(d.Month()) == month && d.Day() == day
}

func (p *Planner) annualAt(c Command) (*Annual, error) {
	a := p.State.Annual[c.AnnualID]
	if a == nil {
		return nil, refuse(CodeNotFound, "That yearly date no longer exists.")
	}
	return a, checkRev(c.Rev, a.Rev)
}

const maxNotice = 365

// saveAnnual takes the whole entry each time, so leaving the notice out means
// that the setting applies.
func (p *Planner) saveAnnual(c Command) (string, error) {
	name, err := cleanText(c.Name, "A name")
	if err != nil {
		return "", err
	}
	if !ValidMonthDay(c.Month, c.Day) {
		return "", refuse(CodeInvalid, "Enter a real month and day.")
	}
	if c.Notice != nil && (*c.Notice < 0 || *c.Notice > maxNotice) {
		return "", refuse(CodeInvalid, "Use a notice of 0 to 365 days.")
	}
	a := &Annual{ID: p.newID()}
	if c.AnnualID != "" {
		if a, err = p.annualAt(c); err != nil {
			return "", err
		}
	}
	if a.Month != c.Month || a.Day != c.Day {
		a.SettledFor, a.SettledOn = "", ""
	}
	a.Name, a.Month, a.Day, a.Notice = name, c.Month, c.Day, c.Notice
	p.State.Annual[a.ID] = a
	return a.ID, nil
}

func (p *Planner) deleteAnnual(c Command) (string, error) {
	a, err := p.annualAt(c)
	if err != nil {
		return "", err
	}
	delete(p.State.Annual, a.ID)
	p.Erased = append(p.Erased, a.ID)
	return "", nil
}

// settleAnnual checks off one occurrence. The answer can arrive after that day
// has passed, and must not settle the next year's as well.
func (p *Planner) settleAnnual(c Command) (string, error) {
	a, err := p.annualAt(c)
	if err != nil {
		return "", err
	}
	on, err := ParseDate(string(c.On))
	if err != nil || a.observedIn(on.utc().Year()) != on {
		return "", refuse(CodeInvalid, "That is not a day this falls on.")
	}
	action := "settled"
	if c.Undo {
		if a.SettledFor != on {
			return "", refuse(CodeInvalid, "That is not checked off.")
		}
		a.SettledFor, a.SettledOn, action = "", "", "settle_undone"
	} else {
		a.SettledFor, a.SettledOn = max(a.SettledFor, on), p.today
	}
	p.record(a.ID, action, Owner, Event{SubjectType: "annual", Data: map[string]any{"occurrence": on}})
	return a.ID, nil
}
