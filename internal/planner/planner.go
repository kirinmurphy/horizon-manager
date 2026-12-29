package planner

import (
	"sort"
	"time"
)

// Planner applies one batch of work (elapsed boundaries, then at most one
// owner action) to a State. The caller persists State, Events, Erased and
// Clear together, or discards all of them.
type Planner struct {
	State  *State
	Events []Event
	// Erased lists tasks whose every stored trace must be deleted.
	Erased []string
	// ClearedTasks lists tasks whose history must be deleted; ClearedAll means all history.
	ClearedTasks []string
	ClearedAll   bool

	now      time.Time
	loc      *time.Location
	today    Date
	actionID string
	newID    func() string
	blocked  map[string]bool
	index    *waitIndex
}

// waitIndex finds what each task waits for, and what waits for it. Lists are in
// ID order.
type waitIndex struct {
	from       map[string][]*Link // links in force, by prerequisite
	of         map[string][]*Link // links in force, by waiting task
	conditions map[string][]*Condition
}

func (p *Planner) waits() *waitIndex {
	if p.index != nil {
		return p.index
	}
	x := &waitIndex{map[string][]*Link{}, map[string][]*Link{}, map[string][]*Condition{}}
	for _, l := range p.sortedLinks() {
		if l.DetachedBy == "" {
			x.from[l.PrereqID] = append(x.from[l.PrereqID], l)
			x.of[l.TaskID] = append(x.of[l.TaskID], l)
		}
	}
	for _, c := range p.sortedConditions() {
		x.conditions[c.TaskID] = append(x.conditions[c.TaskID], c)
	}
	return x
}

// IndexForReading keeps one index for every later view. Nothing may change the
// state afterwards.
func (p *Planner) IndexForReading() { p.index = p.waits() }

func New(s *State, now time.Time, loc *time.Location, newID func() string) *Planner {
	p := &Planner{State: s, loc: loc, newID: newID}
	p.setNow(now)
	p.blocked = p.blockedTasks()
	return p
}

func (p *Planner) setNow(t time.Time) {
	p.now = t.UTC().Round(0)
	p.today = DateOf(p.now.In(p.loc))
}

func (p *Planner) Today() Date { return p.today }

func (p *Planner) record(subject, action string, source Source, e Event) {
	e.SubjectID, e.Action, e.Source = subject, action, source
	if e.SubjectType == "" {
		e.SubjectType = "task"
	}
	e.At, e.PlanningDate = p.now, p.today
	if source == Owner {
		e.ActionID = p.actionID
	}
	p.Events = append(p.Events, e)
}

// Reconcile processes every midnight and delay expiry between the last
// processed date and now, in time order, exactly as a service that never
// stopped would have.
func (p *Planner) Reconcile() {
	now, today := p.now, p.today
	if p.State.LastDate == "" {
		p.State.LastDate = today
	}
	for {
		next := p.State.LastDate.AddDays(1)
		midnight, haveMidnight := next.StartIn(p.loc), next <= today
		release, haveRelease := p.nextRelease(now)
		switch {
		case haveMidnight && (!haveRelease || !release.Before(midnight)):
			p.setNow(midnight)
			p.State.LastDate = next
			p.startDay()
		case haveRelease:
			p.setNow(release)
			p.settle()
		default:
			p.setNow(now)
			p.settle()
			return
		}
	}
}

func (p *Planner) nextRelease(until time.Time) (time.Time, bool) {
	var best time.Time
	for _, l := range p.State.Links {
		if l.DetachedBy != "" || l.Released || l.ReleaseAt.IsZero() || l.ReleaseAt.After(until) {
			continue
		}
		if best.IsZero() || l.ReleaseAt.Before(best) {
			best = l.ReleaseAt
		}
	}
	return best, !best.IsZero()
}

// startDay runs the boundary at the start of p.today. Deadline moves come
// before rollover so a task changing cards is not also carried over, and
// releases come last because a task blocked through the end of its period does
// not accrue a carryover for it.
func (p *Planner) startDay() {
	p.applyDeadlineRules()
	p.rollover()
	for _, c := range p.sortedConditions() {
		if t := p.State.Tasks[c.TaskID]; !c.Resolved && c.CheckinOn == p.today && t != nil && t.Open() {
			p.record(c.TaskID, "checkin_due", Rule, Event{OtherID: c.ID})
		}
	}
	p.settle()
}

// settle brings derived facts up to date after any change: expired delays,
// tasks that became blocked or free, then the deadline rules.
func (p *Planner) settle() {
	for _, l := range p.sortedLinks() {
		if l.DetachedBy == "" && !l.Released && !l.ReleaseAt.IsZero() && !l.ReleaseAt.After(p.now) {
			l.Released = true
			if l.Delay.Kind != NoDelay {
				p.record(l.TaskID, "delay_expired", Rule, Event{OtherID: l.PrereqID})
			}
		}
	}
	after := p.blockedTasks()
	for _, t := range p.sortedTasks() {
		was, is := p.blocked[t.ID], after[t.ID]
		if is {
			// Finished and removed work too: it may come back while still blocked.
			t.NewlyAvailable = false
		}
		if was == is || !t.Open() {
			continue
		}
		if is {
			p.record(t.ID, "blocked", Rule, Event{})
			continue
		}
		t.NewlyAvailable = t.Card.Kind == Someday || t.Card.Ended(p.today)
		p.record(t.ID, "unlocked", Rule, Event{Data: map[string]any{"needsDate": t.NewlyAvailable}})
	}
	p.blocked = after
	p.applyDeadlineRules()
}

func (p *Planner) blockedTasks() map[string]bool {
	out := map[string]bool{}
	for _, l := range p.State.Links {
		if l.DetachedBy == "" && !l.Released {
			out[l.TaskID] = true
		}
	}
	for _, c := range p.State.Conditions {
		if !c.Resolved {
			out[c.TaskID] = true
		}
	}
	return out
}

// ruleCard returns the card a deadline currently calls for, if any.
func (p *Planner) ruleCard(deadline Date) (Card, bool) {
	if deadline == "" {
		return Card{}, false
	}
	switch left := p.today.DaysUntil(deadline); {
	case left <= p.State.Settings.TodayDays:
		return CurrentCard(Day, p.today), true
	case left <= p.State.Settings.WeekDays:
		return CurrentCard(Week, p.today), true
	}
	return Card{}, false
}

// ruleWouldMove reports whether the deadline rules pull a task on card c
// forward, and to where. Day cards never move: a future day is the owner's
// explicit plan, and a past one is handled by rollover.
func (p *Planner) ruleWouldMove(c Card, deadline Date) (Card, bool) {
	target, ok := p.ruleCard(deadline)
	if !ok || c.Kind == Day || c == target {
		return Card{}, false
	}
	if target.Kind == Week && c.Kind == Week && c.Period < target.Period {
		return Card{}, false
	}
	return target, true
}

func (p *Planner) applyDeadlineRules() {
	for _, t := range p.sortedTasks() {
		if t.Card.Kind == Someday && !p.conflictsWithDeadline(t.Card, t.Deadline) {
			// Only a choice of Someday made close to the deadline holds against it.
			t.Pinned = false
		}
		if !t.Open() || t.Pinned || t.NewlyAvailable || p.blocked[t.ID] {
			continue
		}
		target, ok := p.ruleWouldMove(t.Card, t.Deadline)
		if !ok {
			continue
		}
		from := t.Card
		p.place(t, target)
		t.AutoReason = "deadline_" + string(target.Kind)
		p.record(t.ID, "deadline_moved", Rule, Event{From: from.String(), To: target.String(),
			Data: map[string]any{"deadline": t.Deadline}})
	}
}

// place puts t at the end of a card and starts a fresh stay there.
func (p *Planner) place(t *Task, c Card) {
	t.Position = p.endOf(c)
	t.Card = c
	t.Pinned = false
	t.AutoReason = ""
	t.NewlyAvailable = false
	t.BeforeMove = nil
	t.resetReview()
}

func (t *Task) resetReview() {
	t.Carryovers, t.ReviewPending, t.ReviewSeenOn = 0, false, ""
}

func (p *Planner) endOf(c Card) int {
	end := 0
	for _, t := range p.State.Tasks {
		if t.Card == c && t.Position >= end {
			end = t.Position + 1
		}
	}
	return end
}

const carryoversBeforeReview = 3

func (p *Planner) rollover() {
	carried := map[Card][]*Task{}
	for _, t := range p.sortedTasks() {
		if t.Open() && !p.blocked[t.ID] && !t.NewlyAvailable && t.Card.Ended(p.today) {
			to := CurrentCard(t.Card.Kind, p.today)
			carried[to] = append(carried[to], t)
		}
	}
	for _, kind := range []CardKind{Day, Week, Month} {
		to := CurrentCard(kind, p.today)
		tasks := carried[to]
		// Carried work keeps its order ahead of anything already planned there.
		for _, t := range p.State.Tasks {
			if t.Card == to {
				t.Position += len(tasks)
			}
		}
		for i, t := range tasks {
			from := t.Card
			t.Card, t.Position = to, i
			t.Carryovers++
			p.record(t.ID, "carried_over", Rule, Event{From: from.String(), To: to.String(),
				Data: map[string]any{"count": t.Carryovers}})
			if t.Carryovers >= carryoversBeforeReview && !t.ReviewPending {
				t.ReviewPending = true
				p.record(t.ID, "review_prompted", Rule, Event{})
			}
		}
	}
}

// sortedTasks orders tasks by card and position so every pass is deterministic.
func (p *Planner) sortedTasks() []*Task {
	out := make([]*Task, 0, len(p.State.Tasks))
	for _, t := range p.State.Tasks {
		out = append(out, t)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Card != b.Card {
			return a.Card.String() < b.Card.String()
		}
		if a.Position != b.Position {
			return a.Position < b.Position
		}
		return a.ID < b.ID
	})
	return out
}

func (p *Planner) sortedLinks() []*Link {
	return sortedValues(p.State.Links, func(l *Link) string { return l.ID })
}

func (p *Planner) sortedConditions() []*Condition {
	return sortedValues(p.State.Conditions, func(c *Condition) string { return c.ID })
}

func sortedValues[T any](m map[string]*T, key func(*T) string) []*T {
	out := make([]*T, 0, len(m))
	for _, v := range m {
		out = append(out, v)
	}
	sort.Slice(out, func(i, j int) bool { return key(out[i]) < key(out[j]) })
	return out
}
