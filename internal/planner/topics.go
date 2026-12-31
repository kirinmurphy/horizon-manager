package planner

import "slices"

func (p *Planner) topicAt(c Command) (*Topic, error) {
	t := p.State.Topics[c.TopicID]
	if t == nil {
		return nil, refuse(CodeNotFound, "That topic no longer exists.")
	}
	return t, checkRev(c.Rev, t.Rev)
}

func (p *Planner) recordTopic(t *Topic, action string, e Event) {
	e.SubjectType = "topic"
	p.record(t.ID, action, Owner, e)
}

func checkTopicList(list HomeKind) error {
	switch list {
	case Now, Soon, Eventually:
		return nil
	}
	return refuse(CodeInvalid, "A topic goes in one of the lists.")
}

func (p *Planner) newTopic(name *string, list HomeKind) (*Topic, error) {
	cleaned, err := cleanText(name, "A name")
	if err != nil {
		return nil, err
	}
	if err := checkTopicList(list); err != nil {
		return nil, err
	}
	t := &Topic{ID: p.newID(), Name: cleaned, List: list, Position: p.endOf(Home{Kind: list})}
	p.State.Topics[t.ID] = t
	p.recordTopic(t, "topic_created", Event{To: string(list)})
	return t, nil
}

func (p *Planner) saveTopic(c Command) (string, error) {
	if c.TopicID == "" {
		t, err := p.newTopic(c.Name, c.List)
		if err != nil {
			return "", err
		}
		return t.ID, nil
	}
	t, err := p.topicAt(c)
	if err != nil {
		return "", err
	}
	name, err := cleanText(c.Name, "A name")
	if err != nil {
		return "", err
	}
	if name != t.Name {
		t.Name = name
		p.recordTopic(t, "topic_renamed", Event{})
	}
	return t.ID, nil
}

func (p *Planner) moveTopic(c Command) (string, error) {
	t, err := p.topicAt(c)
	if err != nil {
		return "", err
	}
	if err := checkTopicList(c.List); err != nil {
		return "", err
	}
	if t.Archived {
		return "", refuse(CodeInvalid, "That topic is archived. Restore it first.")
	}
	if from := t.List; from != c.List {
		if err := p.placeTopic(t, c.List, c); err != nil {
			return "", err
		}
		p.recordTopic(t, "topic_moved", Event{From: string(from), To: string(t.List)})
	}
	return t.ID, nil
}

// placeTopic puts a topic last in a list. To undo, it goes before the row that the
// command names, if that one still has a place there, with the level it had.
func (p *Planner) placeTopic(t *Topic, list HomeKind, c Command) error {
	level := NoLevel
	if c.Level != nil {
		level = *c.Level
	}
	if err := checkLevel(level); err != nil {
		return err
	}
	h := Home{Kind: list}
	end, rows := p.endOf(h), p.placed(h)
	shown := slices.DeleteFunc(p.shownRows(h), func(r row) bool { return r.topic == t })
	t.List, t.Position, t.Level = list, end, level
	// The stored place of a row of another level says nothing about this one's.
	if next := indexOf(shown, c.BeforeID); next == 0 || next > 0 && p.levelOf(shown[next]) != level {
		return p.putBefore(h, t.ID, c.BeforeID)
	}
	if i := indexOf(rows, c.BeforeID); i >= 0 {
		t.Position = *rows[i].positionIn(h)
		p.makeRoom(t.ID, h, t.Position)
	}
	return nil
}

func (p *Planner) reorderTopic(c Command) (string, error) {
	t := p.State.Topics[c.TopicID]
	if t == nil || t.Archived {
		return "", refuse(CodeNotFound, "That topic is no longer in use.")
	}
	h := Home{Kind: t.List}
	if err := p.checkOrder(h, c.ListRev); err != nil {
		return "", err
	}
	if c.Level != nil {
		if err := checkLevel(*c.Level); err != nil {
			return "", err
		}
		t.Level = *c.Level
	}
	if err := p.putBefore(h, t.ID, c.BeforeID); err != nil {
		return "", err
	}
	return t.ID, nil
}

// OpenTasks tells the owner which tasks an archived topic would leave behind.
type OpenTasks struct {
	IDs []string `json:"ids"`
}

func (p *Planner) archiveTopic(c Command) (string, error) {
	t, err := p.topicAt(c)
	if err != nil {
		return "", err
	}
	if t.Archived {
		return "", refuse(CodeInvalid, "That topic is already archived.")
	}
	var open []*Task
	var ids []string
	unseen := false
	for _, task := range p.listed(Home{InTopic, t.ID}) {
		if task.Open() {
			open, ids = append(open, task), append(ids, task.ID)
			unseen = unseen || !slices.Contains(c.Seen, task.ID)
		}
	}
	// Archived first, so a task that now waits for finished work here does not join it.
	t.Archived = true
	switch {
	case len(open) == 0:
	case c.Choice == "keep":
		p.keepAsSingle(open, t.List)
	// A task added since the owner was asked does not change the topic's revision.
	case c.Choice == "remove" && !unseen:
		if err := p.archive(open, c.Resolutions); err != nil {
			return "", err
		}
	default:
		return "", &Error{Code: CodeOpenTasks, Message: "This topic still has open tasks.", Details: OpenTasks{ids}}
	}
	p.recordTopic(t, "topic_archived", Event{})
	return t.ID, nil
}

// keepAsSingle makes a topic's tasks single ones in its list. Those in Now stay
// there, in their places.
func (p *Planner) keepAsSingle(tasks []*Task, list HomeKind) {
	for _, t := range tasks {
		from := t.Home
		if t.InNow {
			t.Home, t.Position, t.InNow, t.NowPosition, t.BeforeMove = Home{Kind: Now}, t.NowPosition, false, 0, nil
		} else {
			p.place(t, Home{Kind: list})
		}
		p.record(t.ID, "moved", Owner, Event{From: from.String(), To: t.Home.String()})
	}
}

func (p *Planner) restoreTopic(c Command) (string, error) {
	t, err := p.topicAt(c)
	if err != nil {
		return "", err
	}
	if !t.Archived {
		return "", refuse(CodeInvalid, "That topic is not archived.")
	}
	t.Archived = false
	if err := p.placeTopic(t, t.List, c); err != nil {
		return "", err
	}
	p.recordTopic(t, "topic_restored", Event{})
	return t.ID, nil
}

func (p *Planner) deleteTopic(c Command) (string, error) {
	t, err := p.topicAt(c)
	if err != nil {
		return "", err
	}
	if !t.Archived {
		return "", refuse(CodeInvalid, "Archive the topic before deleting it.")
	}
	if !c.Confirm {
		return "", refuse(CodeConfirm, "Permanent deletion cannot be undone.")
	}
	for _, task := range p.listed(Home{InTopic, t.ID}) {
		from := task.Home
		p.place(task, Home{Kind: Soon})
		p.record(task.ID, "moved", Owner, Event{From: from.String(), To: task.Home.String()})
	}
	p.dropTopic(t)
	return "", nil
}

// dropTopic erases a topic that holds no tasks. A move out of it can no longer
// be undone.
func (p *Planner) dropTopic(t *Topic) {
	for _, task := range p.State.Tasks {
		if b := task.BeforeMove; b != nil && b.Home.TopicID == t.ID {
			task.BeforeMove = nil
		}
	}
	delete(p.State.Topics, t.ID)
	p.Erased = append(p.Erased, t.ID)
}
