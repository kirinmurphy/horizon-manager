package planner

import (
	"crypto/sha256"
	"encoding/hex"
	"sort"
	"time"
)

// Blocker is one thing a task waits for, or waited for.
type Blocker struct {
	Kind        string     `json:"kind"` // task or external
	Text        string     `json:"text"`
	LinkID      string     `json:"linkId,omitempty"`
	PrereqID    string     `json:"prereqId,omitempty"`
	PrereqDone  bool       `json:"prereqDone,omitempty"`
	Delay       *Delay     `json:"delay,omitempty"`
	ReleaseAt   *time.Time `json:"releaseAt,omitempty"`
	ConditionID string     `json:"conditionId,omitempty"`
	Checkin     Date       `json:"checkin,omitempty"`
	Satisfied   bool       `json:"satisfied"`
}

type TaskView struct {
	ID      string `json:"id"`
	Rev     int64  `json:"rev"`
	Text    string `json:"text"`
	Project string `json:"project,omitempty"`
	Group   string `json:"group,omitempty"`
	Icon    string `json:"icon,omitempty"`
	Warn    bool   `json:"warn,omitempty"`

	Card    Card `json:"card"`
	Circled bool `json:"circled"`

	Deadline     Date   `json:"deadline,omitempty"`
	DeadlineTime string `json:"deadlineTime,omitempty"`
	// DueAt is the instant of a deadline that has a time.
	DueAt         *time.Time `json:"dueAt,omitempty"`
	DeadlineState string     `json:"deadlineState,omitempty"` // conflict, soon, today or overdue
	AutoReason    string     `json:"autoReason,omitempty"`

	Status         string `json:"status"` // open, waiting, done or archived
	CompletedOn    Date   `json:"completedOn,omitempty"`
	ArchivedOn     Date   `json:"archivedOn,omitempty"`
	Carryovers     int    `json:"carryovers"`
	Review         string `json:"review,omitempty"` // prompt or quiet
	NewlyAvailable bool   `json:"newlyAvailable,omitempty"`

	Blockers   []Blocker `json:"blockers,omitempty"`
	Dependents []string  `json:"dependents,omitempty"`
	// Queue lists every task held up by this one, directly or through another,
	// nearest first. Only the rows of a CardView carry it.
	Queue []TaskView `json:"queue,omitempty"`
}

type CardView struct {
	Card      Card       `json:"card"`
	Rev       string     `json:"rev"`
	Past      bool       `json:"past"`
	Open      []TaskView `json:"open"`
	Waiting   []TaskView `json:"waiting"`
	Completed []TaskView `json:"completed"`
	// Days holds, on a week, the tasks of its days after today, day by day. They
	// belong to those days' cards; CardRev and Open leave them out.
	Days []TaskView `json:"days"`
	// Notes come from history, so the caller fills them.
	Notes []Note `json:"notes"`
}

// Note says where a task that used to be on this card went.
type Note struct {
	TaskID string `json:"taskId"`
	Text   string `json:"text"`
	To     Card   `json:"to"`
	Source Source `json:"source"`
	Status string `json:"status"`
	Now    Card   `json:"now"`
}

type CheckinView struct {
	Task        TaskView `json:"task"`
	ConditionID string   `json:"conditionId"`
	Text        string   `json:"text"`
	Due         Date     `json:"due"`
}

// Attention holds what Today surfaces about work that lives elsewhere. Entries
// are links to tasks, never second copies.
type Attention struct {
	Reviews   []TaskView         `json:"reviews"`
	Warnings  []TaskView         `json:"warnings"`
	Available []TaskView         `json:"available"`
	Checkins  []CheckinView      `json:"checkins"`
	Birthdays []BirthdayReminder `json:"birthdays"`
	FollowUps []ContactView      `json:"followUps"`
	// The people already contacted today stay in view, so that it can be undone.
	BirthdaysDone []BirthdayReminder `json:"birthdaysDone"`
	FollowUpsDone []ContactView      `json:"followUpsDone"`
	// WaitingBehind lists the other blocked tasks whose card's period has ended,
	// which no current card shows.
	WaitingBehind []TaskView `json:"waitingBehind"`
}

type ContactView struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Flagged       bool   `json:"flagged"`
	LastContacted Date   `json:"lastContacted,omitempty"`
	Rev           int64  `json:"rev"`
}

type BirthdayView struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Month int    `json:"month"`
	Day   int    `json:"day"`
	Next  Date   `json:"next"`
	Rev   int64  `json:"rev"`
}

// Upcoming counts the actionable and the blocked tasks on a later card that no
// card of the board shows.
type Upcoming struct {
	Card    Card `json:"card"`
	Count   int  `json:"count"`
	Waiting int  `json:"waiting"`
}

type Board struct {
	// Now lets the client tell the time even where the device's clock is wrong.
	Now          time.Time  `json:"now"`
	PlanningDate Date       `json:"planningDate"`
	Settings     Settings   `json:"settings"`
	Cards        []CardView `json:"cards"` // today, tomorrow, week, month, someday
	Attention    Attention  `json:"attention"`
	Upcoming     []Upcoming `json:"upcoming"`
}

// CardRev identifies the visible order of a card's actionable tasks. It
// changes whenever a task joins, leaves or moves, whoever caused it.
func (p *Planner) CardRev(c Card) string {
	h := sha256.New()
	for _, t := range p.actionable(c) {
		mark := "\n"
		if t.Circled {
			mark = "*\n"
		}
		h.Write([]byte(t.ID + mark))
	}
	return hex.EncodeToString(h.Sum(nil)[:8])
}

func (p *Planner) deadlineState(t *Task) string {
	if t.Deadline == "" || !t.Open() {
		return ""
	}
	left := p.today.DaysUntil(t.Deadline)
	// The deadline rules leave these tasks where they are, so a warning takes
	// over from the day a rule would first have moved them.
	held := t.Pinned || p.blocked[t.ID]
	pastTime := t.DeadlineTime != "" && p.now.In(p.loc).Format("15:04") > t.DeadlineTime
	switch {
	case left < 0 || left == 0 && pastTime:
		return "overdue"
	case left == 0:
		return "today"
	case p.conflictsWithDeadline(t.Card, t.Deadline):
		return "conflict"
	case left <= p.State.Settings.TodayDays, held && left <= p.State.Settings.WeekDays:
		return "soon"
	}
	return ""
}

func (p *Planner) View(t *Task) TaskView {
	v := TaskView{
		ID: t.ID, Rev: t.Rev, Text: t.Text, Project: t.Project, Group: t.Group, Icon: t.Icon, Warn: t.Warn,
		Card: t.Card, Circled: t.Circled,
		Deadline: t.Deadline, DeadlineTime: t.DeadlineTime, DeadlineState: p.deadlineState(t),
		AutoReason: t.AutoReason, Status: "open", CompletedOn: t.CompletedOn,
		Carryovers: t.Carryovers, NewlyAvailable: t.NewlyAvailable,
	}
	if at, timed := p.dueAt(t); timed {
		v.DueAt = &at
	}
	switch {
	case t.Archived:
		v.Status, v.ArchivedOn = "archived", DateOf(t.ArchivedAt.In(p.loc))
	case t.Done:
		v.Status = "done"
	case p.blocked[t.ID]:
		v.Status = "waiting"
	}
	// Work that was released after its card ended needs a new card, not a review.
	if t.ReviewPending && v.Status == "open" && !t.NewlyAvailable {
		v.Review = "quiet"
		if t.ReviewSeenOn == "" || t.ReviewSeenOn == p.today {
			v.Review = "prompt"
		}
	}
	waits := p.waits()
	for _, l := range waits.from[t.ID] {
		v.Dependents = append(v.Dependents, l.TaskID)
	}
	for _, l := range waits.of[t.ID] {
		v.Blockers = append(v.Blockers, p.linkView(l))
	}
	for _, c := range waits.conditions[t.ID] {
		v.Blockers = append(v.Blockers, Blocker{Kind: "external", Text: c.Text, ConditionID: c.ID,
			Checkin: c.CheckinOn, Satisfied: c.Resolved})
	}
	return v
}

func (p *Planner) linkView(l *Link) Blocker {
	prereq, delay := p.State.Tasks[l.PrereqID], l.Delay
	b := Blocker{Kind: "task", Text: prereq.Text, LinkID: l.ID, PrereqID: l.PrereqID,
		PrereqDone: prereq.Done, Delay: &delay, Satisfied: l.Released}
	if !l.ReleaseAt.IsZero() && !l.Released {
		at := l.ReleaseAt
		b.ReleaseAt = &at
	}
	return b
}

func (p *Planner) CardView(c Card) CardView {
	v := CardView{Card: c, Rev: p.CardRev(c), Past: c.Ended(p.today),
		Open: []TaskView{}, Waiting: []TaskView{}, Completed: []TaskView{}, Days: []TaskView{}, Notes: []Note{}}
	for _, t := range p.actionable(c) {
		v.Open = append(v.Open, p.rowView(t))
	}
	var done []*Task
	for _, t := range p.sortedTasks() {
		switch {
		case t.Card != c || t.Archived:
		case t.Done:
			done = append(done, t)
		case p.blocked[t.ID]:
			v.Waiting = append(v.Waiting, p.View(t))
		}
	}
	sort.SliceStable(done, func(i, j int) bool { return done[i].CompletedAt.Before(done[j].CompletedAt) })
	for _, t := range done {
		v.Completed = append(v.Completed, p.rowView(t))
	}
	if c.Kind == Week {
		for i := range 7 {
			if d := c.Period.AddDays(i); d > p.today {
				day := p.CardView(Card{Day, d})
				v.Days = append(v.Days, day.Open...)
				v.Days = append(v.Days, day.Waiting...)
				v.Days = append(v.Days, day.Completed...)
			}
		}
	}
	return v
}

func (p *Planner) rowView(t *Task) TaskView {
	v := p.View(t)
	for _, held := range p.queueBehind(t) {
		v.Queue = append(v.Queue, p.View(held))
	}
	return v
}

// queueBehind lists the open tasks that cannot start before t is done and any
// delay after it has passed, nearest first.
func (p *Planner) queueBehind(t *Task) []*Task {
	var queue []*Task
	seen := map[string]bool{t.ID: true}
	for level := []string{t.ID}; len(level) > 0; {
		held := map[string]bool{}
		for _, id := range level {
			for _, l := range p.linksFrom(id) {
				if !l.Released && !seen[l.TaskID] && p.State.Tasks[l.TaskID].Open() {
					held[l.TaskID] = true
				}
			}
		}
		if len(held) == 0 {
			break
		}
		level = nil
		for _, next := range p.sortedTasks() {
			if held[next.ID] {
				seen[next.ID] = true
				queue = append(queue, next)
				level = append(level, next.ID)
			}
		}
	}
	return queue
}

func (p *Planner) Board() Board {
	today, week := CurrentCard(Day, p.today), CurrentCard(Week, p.today)
	b := Board{Now: p.now, PlanningDate: p.today, Settings: p.State.Settings, Upcoming: []Upcoming{}}
	shown := map[Card]bool{}
	for _, c := range []Card{today, {Day, p.today.AddDays(1)}, week,
		CurrentCard(Month, p.today), {Kind: Someday}} {
		b.Cards = append(b.Cards, p.CardView(c))
		shown[c] = true
	}
	counts := map[Card]Upcoming{}
	for _, t := range p.State.Tasks {
		if !t.Open() || shown[t.Card] || t.Card.Ended(p.today) || onDayOf(week, t.Card) {
			continue
		}
		u := counts[t.Card]
		u.Card = t.Card
		if p.blocked[t.ID] {
			u.Waiting++
		} else {
			u.Count++
		}
		counts[t.Card] = u
	}
	for _, u := range counts {
		b.Upcoming = append(b.Upcoming, u)
	}
	sort.Slice(b.Upcoming, func(i, j int) bool {
		x, y := b.Upcoming[i].Card, b.Upcoming[j].Card
		if x.Period != y.Period {
			return x.Period < y.Period
		}
		return x.Kind < y.Kind
	})
	b.Attention = p.attention(today)
	return b
}

// onDayOf reports whether a day card falls in a week, whose card then shows it.
func onDayOf(week, c Card) bool {
	return c.Kind == Day && CurrentCard(Week, c.Period) == week
}

func (p *Planner) attention(today Card) Attention {
	a := Attention{Reviews: []TaskView{}, Warnings: []TaskView{}, Available: []TaskView{},
		Checkins: []CheckinView{}, Birthdays: p.birthdayReminders(false), FollowUps: []ContactView{},
		BirthdaysDone: p.birthdayReminders(true), FollowUpsDone: []ContactView{},
		WaitingBehind: []TaskView{}}
	for _, t := range p.sortedTasks() {
		if !t.Open() {
			continue
		}
		v := p.View(t)
		if v.Review != "" {
			a.Reviews = append(a.Reviews, v)
		}
		// Each task is listed once: these groups all show its deadline.
		switch {
		case t.NewlyAvailable:
			a.Available = append(a.Available, v)
		case p.warnOnToday(v, today):
			a.Warnings = append(a.Warnings, v)
		case v.Status == "waiting" && t.Card.Ended(p.today):
			a.WaitingBehind = append(a.WaitingBehind, v)
		}
	}
	for _, c := range p.sortedConditions() {
		t := p.State.Tasks[c.TaskID]
		if !c.Resolved && c.CheckinOn != "" && c.CheckinOn <= p.today && t.Open() {
			a.Checkins = append(a.Checkins, CheckinView{p.View(t), c.ID, c.Text, c.CheckinOn})
		}
	}
	for _, c := range p.Contacts() {
		if c.Flagged {
			a.FollowUps = append(a.FollowUps, c)
		} else if c.LastContacted == p.today {
			a.FollowUpsDone = append(a.FollowUpsDone, c)
		}
	}
	return a
}

// warnOnToday reports whether Today must link to a deadline problem that its
// own actionable list does not already show.
func (p *Planner) warnOnToday(v TaskView, today Card) bool {
	if v.DeadlineState == "" || v.Card == today && v.Status == "open" {
		return false
	}
	// A future day at or before the deadline is a plan that still works.
	planned := v.Status == "open" && v.Card.Kind == Day && v.Card.Period > p.today
	return v.DeadlineState != "soon" || !planned
}

// Contacts lists people alphabetically.
func (p *Planner) Contacts() []ContactView {
	out := []ContactView{}
	for _, c := range sortedValues(p.State.Contacts, func(c *Contact) string { return c.Name + c.ID }) {
		out = append(out, ContactView{c.ID, c.Name, c.Flagged, c.LastContacted, c.Rev})
	}
	return out
}

// Birthdays lists birthdays in the order they next occur.
func (p *Planner) Birthdays() []BirthdayView {
	out := []BirthdayView{}
	for _, b := range sortedValues(p.State.Birthdays, func(b *Birthday) string {
		return string(b.Next(p.today)) + b.Name + b.ID
	}) {
		out = append(out, BirthdayView{b.ID, b.Name, b.Month, b.Day, b.Next(p.today), b.Rev})
	}
	return out
}

// Tasks lists every task matching keep, in card order.
func (p *Planner) Tasks(keep func(*Task) bool) []TaskView {
	out := []TaskView{}
	for _, t := range p.sortedTasks() {
		if keep(t) {
			out = append(out, p.View(t))
		}
	}
	return out
}
