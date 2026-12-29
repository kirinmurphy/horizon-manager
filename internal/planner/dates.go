package planner

import (
	"fmt"
	"strings"
	"time"
)

const dateLayout = "2006-01-02"

// Date is a calendar day in the planning zone, written YYYY-MM-DD so that
// string order is date order. The zero value means "no date".
type Date string

func ParseDate(s string) (Date, error) {
	t, err := time.Parse(dateLayout, s)
	if err != nil {
		return "", fmt.Errorf("%q is not a YYYY-MM-DD date", s)
	}
	return Date(t.Format(dateLayout)), nil
}

// DateOf returns the calendar day of t in t's own location.
func DateOf(t time.Time) Date { return Date(t.Format(dateLayout)) }

func (d Date) utc() time.Time {
	t, _ := time.Parse(dateLayout, string(d))
	return t
}

func (d Date) AddDays(n int) Date { return DateOf(d.utc().AddDate(0, 0, n)) }

// DaysUntil counts calendar days from d to other, negative when other is earlier.
func (d Date) DaysUntil(other Date) int {
	return int(other.utc().Sub(d.utc()).Hours() / 24)
}

// WeekStart returns the Monday of d's week.
func (d Date) WeekStart() Date {
	return d.AddDays(-(int(d.utc().Weekday()) + 6) % 7)
}

func (d Date) MonthStart() Date { return d[:8] + "01" }

// StartIn returns the first instant of d in loc. In zones whose clocks jump
// forward at midnight, that instant is later than 00:00.
func (d Date) StartIn(loc *time.Location) time.Time {
	u := d.utc()
	t := time.Date(u.Year(), u.Month(), u.Day(), 0, 0, 0, 0, loc)
	for DateOf(t) < d {
		t = t.Add(30 * time.Minute)
	}
	return t
}

type CardKind string

const (
	Day     CardKind = "day"
	Week    CardKind = "week"
	Month   CardKind = "month"
	Someday CardKind = "someday"
)

// Card names one planning card. Weeks are identified by their Monday and
// months by their first day; Someday has no period.
type Card struct {
	Kind   CardKind `json:"kind"`
	Period Date     `json:"period,omitempty"`
}

// NewCard validates kind and period and snaps the period to the card's start.
func NewCard(kind CardKind, period string) (Card, error) {
	if kind == Someday {
		return Card{Kind: Someday}, nil
	}
	d, err := ParseDate(period)
	if err != nil {
		return Card{}, err
	}
	switch kind {
	case Day, Week, Month:
		return CurrentCard(kind, d), nil
	}
	return Card{}, fmt.Errorf("unknown card kind %q", kind)
}

// CurrentCard returns the card of the given kind that contains today.
func CurrentCard(kind CardKind, today Date) Card {
	switch kind {
	case Week:
		return Card{Week, today.WeekStart()}
	case Month:
		return Card{Month, today.MonthStart()}
	case Someday:
		return Card{Kind: Someday}
	}
	return Card{Day, today}
}

// Ended reports whether the card's whole period is before today.
func (c Card) Ended(today Date) bool {
	return c.Kind != Someday && c.Period < CurrentCard(c.Kind, today).Period
}

// ParseCard reads the form String writes.
func ParseCard(s string) Card {
	kind, period, _ := strings.Cut(s, ":")
	return Card{CardKind(kind), Date(period)}
}

func (c Card) String() string {
	if c.Kind == Someday {
		return string(Someday)
	}
	return string(c.Kind) + ":" + string(c.Period)
}
