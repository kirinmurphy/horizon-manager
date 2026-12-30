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
	// Erased lists records whose every stored trace must be deleted.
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
	dates    *schedule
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

// IndexForReading keeps one index and one set of worked-out dates for every
// later view. Nothing may change the state afterwards.
func (p *Planner) IndexForReading() {
	p.index = p.waits()
	p.dates = p.schedule()
}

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

// Reconcile processes every midnight between the last processed date and now,
// in order, exactly as a service that never stopped would have.
func (p *Planner) Reconcile() {
	now, today := p.now, p.today
	if p.State.LastDate == "" {
		p.State.LastDate = today
	}
	for p.State.LastDate < today {
		p.State.LastDate = p.State.LastDate.AddDays(1)
		p.setNow(p.State.LastDate.StartIn(p.loc))
		p.recordCheckins()
	}
	p.setNow(now)
	p.settle()
}

func (p *Planner) recordCheckins() {
	for _, c := range p.sortedConditions() {
		if t := p.State.Tasks[c.TaskID]; !c.Resolved && c.CheckinOn == p.today && t != nil && t.Open() {
			p.record(c.TaskID, "checkin_due", Rule, Event{OtherID: c.ID})
		}
	}
}

// settle brings derived facts up to date after any change: it records tasks that
// became blocked or free, and takes every waiting task out of Now.
func (p *Planner) settle() {
	after := p.blockedTasks()
	for _, t := range p.sortedTasks() {
		if !t.Open() {
			continue
		}
		was, is := p.blocked[t.ID], after[t.ID]
		if is && !was {
			p.record(t.ID, "blocked", Rule, Event{})
		} else if was && !is {
			p.record(t.ID, "unlocked", Rule, Event{})
		}
		if is && t.ShownInNow() {
			p.leaveNow(t)
		}
	}
	p.blocked = after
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

// sortedTasks orders tasks by home and position so every pass is deterministic.
func (p *Planner) sortedTasks() []*Task {
	out := make([]*Task, 0, len(p.State.Tasks))
	for _, t := range p.State.Tasks {
		out = append(out, t)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Home != b.Home {
			return a.Home.String() < b.Home.String()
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
