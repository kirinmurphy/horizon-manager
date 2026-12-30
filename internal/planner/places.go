package planner

import (
	"sort"
	"time"
)

// inList reports whether a task is shown in a list or topic: it lives there, or
// it is a topic's task that is also in Now.
func inList(t *Task, h Home) bool {
	return t.Home == h || h.Kind == Now && t.InNow
}

// positionIn is a task's place in the order of a list that shows it.
func positionIn(t *Task, h Home) *int {
	if h.Kind == Now && t.InNow {
		return &t.NowPosition
	}
	return &t.Position
}

// listed returns every task shown in a list, in the owner's order.
func (p *Planner) listed(h Home) []*Task {
	var out []*Task
	for _, t := range p.State.Tasks {
		if inList(t, h) {
			out = append(out, t)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := *positionIn(out[i], h), *positionIn(out[j], h)
		if a != b {
			return a < b
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func (p *Planner) endOf(h Home) int {
	end := 0
	for _, t := range p.State.Tasks {
		if inList(t, h) {
			end = max(end, *positionIn(t, h)+1)
		}
	}
	return end
}

// place makes h the home of a task, at the end. It drops the mark that shows a
// topic's task in Now.
func (p *Planner) place(t *Task, h Home) {
	end := p.endOf(h)
	t.Home, t.Position, t.InNow, t.NowPosition, t.BeforeMove = h, end, false, 0, nil
}

// leaveNow takes a task that has to wait out of Now. It does not return by
// itself.
func (p *Planner) leaveNow(t *Task) {
	from := t.Home
	if t.InNow {
		t.InNow, t.NowPosition, t.BeforeMove = false, 0, nil
	} else {
		p.place(t, Home{Kind: Soon})
	}
	p.record(t.ID, "left_now", Rule, Event{From: from.String(), To: t.Home.String()})
}

// outOfArchive makes a returning task a single one when its topic is archived.
func (p *Planner) outOfArchive(t *Task) {
	if topic := p.State.Topics[t.Home.TopicID]; topic != nil && topic.Archived {
		p.place(t, Home{Kind: topic.List})
	}
}

// targetHome checks a home the owner chose.
func (p *Planner) targetHome(h *Home) (Home, error) {
	if h == nil {
		return Home{}, refuse(CodeInvalid, "Choose a list or topic.")
	}
	switch h.Kind {
	case Now, Soon, Eventually:
		return Home{Kind: h.Kind}, nil
	case InTopic:
		topic := p.State.Topics[h.TopicID]
		if topic == nil {
			return Home{}, refuse(CodeNotFound, "That topic no longer exists.")
		}
		if topic.Archived {
			return Home{}, refuse(CodeInvalid, "That topic is archived. Restore it first.")
		}
		return *h, nil
	}
	return Home{}, refuse(CodeInvalid, "Unknown list.")
}

// followUpHome is where a task goes that follows another, unless the owner says
// otherwise.
func (p *Planner) followUpHome(prereqID string) *Home {
	t := p.State.Tasks[prereqID]
	if t == nil {
		return nil
	}
	h := t.Home
	if h.Kind == Now {
		h = Home{Kind: Soon}
	} else if topic := p.State.Topics[h.TopicID]; topic != nil && topic.Archived {
		h = Home{Kind: topic.List}
	}
	return &h
}

// refuseWaitingInNow names what keeps a task out of Now, if anything does.
func (p *Planner) refuseWaitingInNow(t *Task) error {
	waits := p.waits()
	for _, l := range waits.of[t.ID] {
		if l.Released {
			continue
		}
		prereq := p.State.Tasks[l.PrereqID]
		if prereq.Done {
			return refuse(CodeBlocked, "It cannot go in Now yet: the wait after “"+prereq.Text+"” is not over.")
		}
		return refuse(CodeBlocked, "It cannot go in Now yet: it waits for “"+prereq.Text+"”.")
	}
	for _, c := range waits.conditions[t.ID] {
		if !c.Resolved {
			return refuse(CodeBlocked, "It cannot go in Now yet: it waits for "+c.Text+".")
		}
	}
	return nil
}

func (p *Planner) move(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	before := &BeforeMove{ActionID: c.ID, Home: t.Home, Position: t.Position, InNow: t.InNow, NowPosition: t.NowPosition}
	if c.Home != nil && c.Home.Kind == InTopic && c.Home.TopicID == "" {
		topic, err := p.newTopic(c.Name, p.listFor(t))
		if err != nil {
			return "", err
		}
		before.NewTopic = topic.ID
		c.Home = &Home{InTopic, topic.ID}
	}
	to, err := p.targetHome(c.Home)
	if err != nil {
		return "", err
	}
	staysInNow := t.ShownInNow() && (c.InNow == nil || *c.InNow)
	from, action := t.Home, "moved"
	switch {
	case to.Kind == Now:
		if t.ShownInNow() {
			return t.ID, nil
		}
		if err := p.refuseWaitingInNow(t); err != nil {
			return "", err
		}
		if t.Home.Kind == InTopic {
			t.NowPosition, t.InNow, action = p.endOf(to), true, "put_in_now"
		} else {
			p.place(t, to)
		}
	case to == t.Home:
		if staysInNow || !t.InNow {
			return t.ID, nil
		}
		t.InNow, t.NowPosition, action = false, 0, "taken_from_now"
	default:
		inNow := *positionIn(t, Home{Kind: Now})
		p.place(t, to)
		if to.Kind == InTopic && staysInNow {
			t.InNow, t.NowPosition = true, inNow
		}
	}
	t.BeforeMove = before
	p.record(t.ID, action, Owner, Event{From: from.String(), To: t.Home.String()})
	return t.ID, nil
}

// listFor is the list where a new topic made from a task belongs.
func (p *Planner) listFor(t *Task) HomeKind {
	switch t.Home.Kind {
	case InTopic:
		return p.State.Topics[t.Home.TopicID].List
	case Eventually:
		return Eventually
	}
	return Soon
}

// undoMove puts a task back where it was before its last move.
func (p *Planner) undoMove(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	b := t.BeforeMove
	if b == nil || b.ActionID != c.UndoActionID {
		return "", refuse(CodeNotFound, "There is nothing left to undo.")
	}
	from := t.Home
	p.makeRoom(t, b.Home, b.Position)
	if b.InNow {
		p.makeRoom(t, Home{Kind: Now}, b.NowPosition)
	}
	t.Home, t.Position, t.InNow, t.NowPosition, t.BeforeMove = b.Home, b.Position, b.InNow, b.NowPosition, nil
	p.outOfArchive(t)
	if topic := p.State.Topics[b.NewTopic]; topic != nil && len(p.listed(Home{InTopic, topic.ID})) == 0 {
		p.dropTopic(topic)
	}
	p.record(t.ID, "move_undone", Owner, Event{From: from.String(), To: t.Home.String(),
		Data: map[string]any{"undoes": c.UndoActionID}})
	return t.ID, nil
}

// makeRoom moves the tasks from a position onwards one place down.
func (p *Planner) makeRoom(except *Task, h Home, position int) {
	for _, o := range p.State.Tasks {
		if at := positionIn(o, h); o != except && inList(o, h) && *at >= position {
			*at++
		}
	}
}

func (p *Planner) reorder(c Command) (string, error) {
	t := p.State.Tasks[c.TaskID]
	if t == nil || !t.Open() {
		return "", refuse(CodeNotFound, "That task is no longer active.")
	}
	h, err := p.targetHome(c.Home)
	if err != nil {
		return "", err
	}
	if c.ListRev == "" {
		return "", refuse(CodeInvalid, "The order you saw is required.")
	}
	if c.ListRev != p.ListRev(h) {
		return "", refuse(CodeConflict, "This list changed on another device since you opened it.")
	}
	shown := p.actionable(h)
	from := indexOf(shown, t.ID)
	if from < 0 {
		return "", refuse(CodeInvalid, "That task has no place of its own to change in this list.")
	}
	order, err := moveBefore(shown, from, c.BeforeID, func(t *Task) string { return t.ID })
	if err != nil {
		return "", err
	}
	p.setCircled(t, c.Circled)
	// The tasks the owner sees swap places among themselves. Every other task of
	// the list keeps its own: waiting, finished, or shown under Due soon.
	next := 0
	for i, o := range p.listed(h) {
		if indexOf(shown, o.ID) >= 0 {
			o = order[next]
			next++
		}
		*positionIn(o, h) = i
	}
	p.record(t.ID, "reordered", Owner, Event{Data: map[string]any{
		"from": from + 1, "to": indexOf(p.actionable(h), t.ID) + 1}})
	return t.ID, nil
}

// moveBefore returns the order with one item put before another, or last.
func moveBefore[T any](order []T, from int, beforeID string, id func(T) string) ([]T, error) {
	item := order[from]
	rest := append(append([]T{}, order[:from]...), order[from+1:]...)
	to := len(rest)
	if beforeID != "" {
		to = -1
		for i, o := range rest {
			if id(o) == beforeID {
				to = i
			}
		}
		if to < 0 {
			return nil, refuse(CodeInvalid, "Drop it next to something in the same list.")
		}
	}
	return append(append(append([]T{}, rest[:to]...), item), rest[to:]...), nil
}

func indexOf(tasks []*Task, id string) int {
	for i, t := range tasks {
		if t.ID == id {
			return i
		}
	}
	return -1
}

// actionable lists the open, unblocked tasks of a list in display order:
// highlighted work first, each group in the owner's order. Now leaves out what
// it shows under Due soon.
func (p *Planner) actionable(h Home) []*Task {
	dates := p.schedule()
	var out []*Task
	for _, t := range p.listed(h) {
		if t.Open() && !p.blocked[t.ID] && !(h.Kind == Now && dates.dueSoon(t)) {
			out = append(out, t)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return p.highlighted(out[i]) && !p.highlighted(out[j]) })
	return out
}

// nearDeadline is how long before a timed deadline a task is highlighted.
const nearDeadline = 12 * time.Hour

// highlighted reports whether a task stands out: the owner highlighted it, or it
// is overdue, due today or due within hours. The web app applies the same rule
// between refreshes.
func (p *Planner) highlighted(t *Task) bool {
	if t.Circled || t.Deadline == "" {
		return t.Circled
	}
	at, timed := p.dueAt(t)
	return p.today.DaysUntil(t.Deadline) <= 0 || timed && at.Sub(p.now) < nearDeadline
}

// dueAt is the instant of a deadline that has a time.
func (p *Planner) dueAt(t *Task) (time.Time, bool) {
	if t.DeadlineTime == "" {
		return time.Time{}, false
	}
	at, err := time.ParseInLocation(dateLayout+" 15:04", string(t.Deadline)+" "+t.DeadlineTime, p.loc)
	return at, err == nil
}
