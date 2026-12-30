package planner

import "time"

// schedule works dates out from deadlines and from the order that tasks depend
// on each other in. Nothing here is stored.
type schedule struct {
	p     *Planner
	waits *waitIndex
	// needed is the latest day to finish a task that still leaves room for those
	// after it. latest leaves no room, so only a day after it is too late.
	needed map[string]need
	latest map[string]need
	// chain is how many days must still pass before a task can start.
	chain map[string]int
}

// need is a date, and the task that passed it back. That is empty for a task's
// own deadline.
type need struct {
	on   Date
	from string
	// wait is the days set between the two, when that is what sets the date.
	wait int
}

func (p *Planner) schedule() *schedule {
	if p.dates != nil {
		return p.dates
	}
	return &schedule{p: p, waits: p.waits(), needed: map[string]need{}, latest: map[string]need{}, chain: map[string]int{}}
}

// wholeDays is a wait in days, with hours rounded up.
func (d Delay) wholeDays() int {
	switch d.Kind {
	case DelayDays:
		return d.N
	case DelayHours:
		return (d.N + 23) / 24
	}
	return 0
}

func (s *schedule) neededBy(t *Task) need {
	return s.workBack(t, s.needed, s.p.State.Settings.GapDays)
}

func (s *schedule) latestFor(t *Task) need { return s.workBack(t, s.latest, 0) }

// workBack finds the earliest of a task's own deadline and the dates that open
// tasks waiting for it pass back, each at least gap days before its own.
func (s *schedule) workBack(t *Task, known map[string]need, gap int) need {
	if n, ok := known[t.ID]; ok {
		return n
	}
	n := need{on: t.Deadline}
	known[t.ID] = n
	for _, l := range s.waits.from[t.ID] {
		after := s.p.State.Tasks[l.TaskID]
		// The date a finished task was finished for is still wanted, to list it with
		// what Now showed that day. It may have freed the next one since, and that
		// one may be finished too.
		wanted := after.Open() && !l.Released
		if t.Done {
			wanted = after.Open() || after.Done && !after.Archived && after.CompletedOn == t.CompletedOn
		}
		if !wanted {
			continue
		}
		on := s.workBack(after, known, gap).on
		if on == "" {
			continue
		}
		wait := l.Delay.wholeDays()
		if on = on.AddDays(-max(wait, gap)); n.on == "" || on < n.on {
			if wait < gap {
				wait = 0
			}
			n = need{on, after.ID, wait}
		}
	}
	known[t.ID] = n
	return n
}

// near reports whether a task's date is close enough to show in Now.
func (s *schedule) near(t *Task) bool {
	on := s.neededBy(t).on
	return on != "" && s.p.today.DaysUntil(on) <= s.p.State.Settings.DueSoonDays
}

// dueSoon reports whether a task can be started and its date is close.
func (s *schedule) dueSoon(t *Task) bool { return t.Open() && !s.p.blocked[t.ID] && s.near(t) }

// atRisk reports whether the waits before a task no longer fit before its date.
func (s *schedule) atRisk(t *Task) bool {
	if !t.Open() || !s.p.blocked[t.ID] {
		return false
	}
	latest := s.latestFor(t).on
	return latest != "" && s.p.today.AddDays(s.daysBefore(t)) > latest
}

// daysBefore is the longest chain of waits still ahead of a task.
func (s *schedule) daysBefore(t *Task) int {
	if days, ok := s.chain[t.ID]; ok {
		return days
	}
	longest := 0
	for _, l := range s.waits.of[t.ID] {
		if l.Released {
			continue
		}
		prereq := s.p.State.Tasks[l.PrereqID]
		days := 0
		if !prereq.Done {
			days = l.Delay.wholeDays() + s.daysBefore(prereq)
		} else if !s.p.asks(l) {
			days = s.p.today.DaysUntil(DateOf(s.p.asksAt(l).In(s.p.loc)))
		}
		longest = max(longest, days)
	}
	s.chain[t.ID] = longest
	return longest
}

// asksAt is when Horizon asks whether what a finished task led to has come.
func (p *Planner) asksAt(l *Link) time.Time {
	if l.AskOn != "" {
		return l.AskOn.StartIn(p.loc).UTC()
	}
	return l.EndsAt
}

// asks reports whether a wait is over and needs the owner's answer.
func (p *Planner) asks(l *Link) bool {
	return !l.Released && p.State.Tasks[l.PrereqID].Done && !p.asksAt(l).After(p.now)
}

// ready reports whether a task was waiting and no longer is.
func (p *Planner) ready(t *Task) bool {
	return t.Open() && !p.blocked[t.ID] && len(p.waits().of[t.ID]) > 0
}
