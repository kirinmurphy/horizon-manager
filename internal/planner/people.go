package planner

import (
	"sort"
	"time"
)

// observedIn returns the day a birthday is observed in a year. A February 29
// birthday is observed on February 28 when the year has no leap day.
func (b *Birthday) observedIn(year int) Date {
	day := time.Date(year, time.Month(b.Month), b.Day, 0, 0, 0, 0, time.UTC)
	if day.Month() != time.Month(b.Month) {
		day = time.Date(year, time.Month(b.Month)+1, 0, 0, 0, 0, 0, time.UTC)
	}
	return DateOf(day)
}

// Next returns the first observed occurrence on or after today.
func (b *Birthday) Next(today Date) Date {
	year := today.utc().Year()
	if next := b.observedIn(year); next >= today {
		return next
	}
	return b.observedIn(year + 1)
}

type BirthdayReminder struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	On    Date   `json:"on"`
	Kind  string `json:"kind"` // advance or today
	Rev   int64  `json:"rev"`
	Month int    `json:"month"`
	Day   int    `json:"day"`
}

// Reminder returns the prompt that falls on today, if any: one lead days ahead
// and one on the day.
func (b *Birthday) Reminder(today Date, lead int) (BirthdayReminder, bool) {
	next := b.Next(today)
	r := BirthdayReminder{ID: b.ID, Name: b.Name, On: next, Rev: b.Rev, Month: b.Month, Day: b.Day}
	switch today.DaysUntil(next) {
	case 0:
		r.Kind = "today"
	case lead:
		r.Kind = "advance"
	default:
		return r, false
	}
	return r, true
}

// birthdayReminders lists today's reminders that are still to do, or those
// whose occurrence was already handled.
func (p *Planner) birthdayReminders(handled bool) []BirthdayReminder {
	out := []BirthdayReminder{}
	for _, b := range p.State.Birthdays {
		if r, ok := b.Reminder(p.today, p.State.Settings.BirthdayLead); ok && (b.ContactedFor == r.On) == handled {
			out = append(out, r)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].On != out[j].On {
			return out[i].On < out[j].On
		}
		return out[i].Name+out[i].ID < out[j].Name+out[j].ID
	})
	return out
}

// ValidBirthday reports whether month and day name a real calendar day,
// counting February 29.
func ValidBirthday(month, day int) bool {
	d := time.Date(2000, time.Month(month), day, 0, 0, 0, 0, time.UTC)
	return month >= 1 && month <= 12 && int(d.Month()) == month && d.Day() == day
}

func (p *Planner) birthdayAt(c Command) (*Birthday, error) {
	b := p.State.Birthdays[c.PersonID]
	if b == nil {
		return nil, refuse(CodeNotFound, "That birthday no longer exists.")
	}
	return b, checkRev(c.Rev, b.Rev)
}

func (p *Planner) saveBirthday(c Command) (string, error) {
	name, err := cleanText(c.Name, "A name")
	if err != nil {
		return "", err
	}
	if !ValidBirthday(c.Month, c.Day) {
		return "", refuse(CodeInvalid, "Enter a real month and day.")
	}
	b := &Birthday{ID: p.newID()}
	if c.PersonID != "" {
		if b, err = p.birthdayAt(c); err != nil {
			return "", err
		}
	}
	if b.Month != c.Month || b.Day != c.Day {
		b.ContactedFor = ""
	}
	b.Name, b.Month, b.Day = name, c.Month, c.Day
	p.State.Birthdays[b.ID] = b
	return b.ID, nil
}

func (p *Planner) deleteBirthday(c Command) (string, error) {
	b, err := p.birthdayAt(c)
	if err != nil {
		return "", err
	}
	delete(p.State.Birthdays, b.ID)
	p.Erased = append(p.Erased, b.ID)
	return "", nil
}

// birthdayContacted settles one occurrence. The answer can arrive after that day
// has passed, and must not settle the next year's as well.
func (p *Planner) birthdayContacted(c Command) (string, error) {
	b, err := p.birthdayAt(c)
	if err != nil {
		return "", err
	}
	on, err := ParseDate(string(c.On))
	if err != nil || b.observedIn(on.utc().Year()) != on {
		return "", refuse(CodeInvalid, "That is not a day this birthday falls on.")
	}
	action := "contacted"
	if c.Undo {
		if b.ContactedFor != on {
			return "", refuse(CodeInvalid, "That birthday is not marked as contacted.")
		}
		b.ContactedFor, action = "", "contact_undone"
	} else {
		b.ContactedFor = max(b.ContactedFor, on)
	}
	p.record(b.ID, action, Owner, Event{SubjectType: "birthday", Data: map[string]any{"occurrence": on}})
	return b.ID, nil
}

func (p *Planner) contactAt(c Command) (*Contact, error) {
	x := p.State.Contacts[c.PersonID]
	if x == nil {
		return nil, refuse(CodeNotFound, "That contact no longer exists.")
	}
	return x, checkRev(c.Rev, x.Rev)
}

func (p *Planner) saveContact(c Command) (string, error) {
	x := &Contact{ID: p.newID()}
	if c.PersonID != "" {
		var err error
		if x, err = p.contactAt(c); err != nil {
			return "", err
		}
	}
	// The reminder switch of a saved contact leaves the name out.
	if c.PersonID == "" || c.Name != nil {
		name, err := cleanText(c.Name, "A name")
		if err != nil {
			return "", err
		}
		x.Name = name
	}
	if c.Flagged != nil && *c.Flagged != x.Flagged {
		x.Flagged = *c.Flagged
		p.record(x.ID, "flagged", Owner, Event{SubjectType: "contact", Data: map[string]any{"flagged": x.Flagged}})
	}
	p.State.Contacts[x.ID] = x
	return x.ID, nil
}

func (p *Planner) deleteContact(c Command) (string, error) {
	x, err := p.contactAt(c)
	if err != nil {
		return "", err
	}
	delete(p.State.Contacts, x.ID)
	p.Erased = append(p.Erased, x.ID)
	return "", nil
}

func (p *Planner) contactContacted(c Command) (string, error) {
	x, err := p.contactAt(c)
	if err != nil {
		return "", err
	}
	action := "contacted"
	switch {
	case c.Undo && x.LastContacted != p.today:
		return "", refuse(CodeInvalid, "Only today's contact can be undone.")
	case c.Undo:
		x.Flagged, x.LastContacted, x.ContactedBefore = x.FlaggedBefore, x.ContactedBefore, ""
		action = "contact_undone"
	default:
		if x.LastContacted != p.today {
			x.ContactedBefore, x.FlaggedBefore = x.LastContacted, false
		}
		// A second contact on one day can answer a reminder set after the first.
		x.FlaggedBefore = x.FlaggedBefore || x.Flagged
		x.Flagged, x.LastContacted = false, p.today
	}
	p.record(x.ID, action, Owner, Event{SubjectType: "contact"})
	return x.ID, nil
}
