package planner

import "time"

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
	for _, r := range p.rows(h) {
		if r.task != nil {
			out = append(out, r.task)
		}
	}
	return out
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
	if topic := p.State.Topics[h.TopicID]; topic != nil && topic.Archived {
		h = Home{Kind: topic.List}
	}
	if h.Kind == Now {
		h = Home{Kind: Soon}
	}
	return &h
}

// refuseWaitingInNow names what keeps a task out of Now, if anything does.
func (p *Planner) refuseWaitingInNow(t *Task) error {
	for _, l := range p.waits().of[t.ID] {
		if l.Released {
			continue
		}
		prereq := p.State.Tasks[l.PrereqID]
		if prereq.Done {
			return refuse(CodeBlocked, "It cannot go in Next yet: the wait after “"+prereq.Text+"” is not over.")
		}
		return refuse(CodeBlocked, "It cannot go in Next yet: it waits for “"+prereq.Text+"”.")
	}
	return nil
}

func (p *Planner) move(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	before := p.placeOf(t)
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

// listFor is the list where a new topic made from a task belongs. Only the owner puts
// a topic in Now.
func (p *Planner) listFor(t *Task) HomeKind {
	list := t.Home.Kind
	if list == InTopic {
		list = p.State.Topics[t.Home.TopicID].List
	}
	if list == Now {
		return Soon
	}
	return list
}

// placeOf is where a task is before the current action moves it.
func (p *Planner) placeOf(t *Task) *BeforeMove {
	return &BeforeMove{ActionID: p.actionID, Home: t.Home, Position: t.Position, InNow: t.InNow, NowPosition: t.NowPosition}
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
	p.putBack(t)
	return t.ID, nil
}

// putBack undoes the last move of a task.
func (p *Planner) putBack(t *Task) {
	b, from := t.BeforeMove, t.Home
	p.makeRoom(t.ID, b.Home, b.Position)
	if b.InNow {
		p.makeRoom(t.ID, Home{Kind: Now}, b.NowPosition)
	}
	t.Home, t.Position, t.InNow, t.NowPosition, t.BeforeMove = b.Home, b.Position, b.InNow, b.NowPosition, nil
	p.outOfArchive(t)
	if topic := p.State.Topics[b.NewTopic]; topic != nil && len(p.listed(Home{InTopic, topic.ID})) == 0 {
		p.dropTopic(topic)
	}
	p.record(t.ID, "move_undone", Owner, Event{From: from.String(), To: t.Home.String(),
		Data: map[string]any{"undoes": b.ActionID}})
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
	if err := p.checkOrder(h, c.ListRev); err != nil {
		return "", err
	}
	place := func() int { return indexOf(p.shownRows(h), t.ID) + 1 }
	from := place()
	// Its place depends on its level there.
	if err := p.setLevel(t, c.Level); err != nil {
		return "", err
	}
	if err := p.putBefore(h, t.ID, c.BeforeID); err != nil {
		return "", err
	}
	p.record(t.ID, "reordered", Owner, Event{Data: map[string]any{"from": from, "to": place()}})
	return t.ID, nil
}

// levelOn is the level that a date gives by itself.
func (p *Planner) levelOn(d Date) Level {
	if d == "" {
		return NoLevel
	}
	switch days := p.today.DaysUntil(d); {
	case days <= 0:
		return Urgent
	case days == 1:
		return Priority
	}
	return NoLevel
}

// shownLevel is the higher of the owner's level and that of the task's own
// deadline. The web app applies the same rule between refreshes.
func (p *Planner) shownLevel(t *Task) Level { return max(t.Level, p.levelOn(t.Deadline)) }

// dueAt is the instant of a deadline that has a time.
func (p *Planner) dueAt(t *Task) (time.Time, bool) {
	if t.DeadlineTime == "" {
		return time.Time{}, false
	}
	at, err := time.ParseInLocation(dateLayout+" 15:04", string(t.Deadline)+" "+t.DeadlineTime, p.loc)
	return at, err == nil
}
