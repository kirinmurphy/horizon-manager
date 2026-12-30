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
	ID     string     `json:"id"`
	Rev    int64      `json:"rev"`
	Name   string     `json:"name"`
	Kind   AnnualKind `json:"kind"`
	Month  int        `json:"month"`
	Day    int        `json:"day"`
	Notice *int       `json:"notice,omitempty"`
	Next   Date       `json:"next"`
}

// AnnualReminder is a yearly date that Now shows, or one checked off today.
type AnnualReminder struct {
	ID   string     `json:"id"`
	Rev  int64      `json:"rev"`
	Name string     `json:"name"`
	Kind AnnualKind `json:"kind"`
	On   Date       `json:"on"`
}

// Annual lists the yearly dates, next one first.
func (p *Planner) Annual() []AnnualView {
	out := []AnnualView{}
	for _, a := range sortedValues(p.State.Annual, func(a *Annual) string {
		return string(a.Next(p.today)) + a.Name + a.ID
	}) {
		out = append(out, AnnualView{a.ID, a.Rev, a.Name, a.Kind, a.Month, a.Day, a.Notice, a.Next(p.today)})
	}
	return out
}

// annualReminders lists what is due for a reminder, from the notice day until it
// is checked off or the day ends, and what was checked off today.
func (p *Planner) annualReminders() (due, done []AnnualReminder) {
	due, done = []AnnualReminder{}, []AnnualReminder{}
	for _, a := range p.State.Annual {
		r := AnnualReminder{a.ID, a.Rev, a.Name, a.Kind, a.Next(p.today)}
		notice := p.State.Settings.AnnualNotice
		if a.Notice != nil {
			notice = *a.Notice
		}
		if a.SettledFor < r.On && p.today.DaysUntil(r.On) <= notice {
			due = append(due, r)
		}
		if a.SettledOn == p.today {
			r.On = a.SettledFor
			done = append(done, r)
		}
	}
	for _, list := range [][]AnnualReminder{due, done} {
		sort.Slice(list, func(i, j int) bool {
			a, b := list[i], list[j]
			return string(a.On)+a.Name+a.ID < string(b.On)+b.Name+b.ID
		})
	}
	return due, done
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
	switch c.Kind {
	case Birthday, Anniversary, OtherAnnual:
	default:
		return "", refuse(CodeInvalid, "Choose birthday, anniversary or other.")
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
	a.Name, a.Kind, a.Month, a.Day, a.Notice = name, c.Kind, c.Month, c.Day, c.Notice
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
