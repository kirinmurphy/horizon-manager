package planner

import (
	"slices"
	"sort"
)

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
	if list != Soon && list != Eventually {
		return refuse(CodeInvalid, "A topic goes in Soon or Eventually.")
	}
	return nil
}

func (p *Planner) newTopic(name *string, list HomeKind) (*Topic, error) {
	cleaned, err := cleanText(name, "A name")
	if err != nil {
		return nil, err
	}
	if err := checkTopicList(list); err != nil {
		return nil, err
	}
	t := &Topic{ID: p.newID(), Name: cleaned, List: list, Position: p.endOfTopics(list)}
	p.State.Topics[t.ID] = t
	p.recordTopic(t, "topic_created", Event{To: string(list)})
	return t, nil
}

func (p *Planner) endOfTopics(list HomeKind) int {
	end := 0
	for _, t := range p.State.Topics {
		if t.List == list {
			end = max(end, t.Position+1)
		}
	}
	return end
}

// topicsIn lists the topics in use in a list, in the owner's order.
func (p *Planner) topicsIn(list HomeKind) []*Topic {
	var out []*Topic
	for _, t := range p.State.Topics {
		if t.List == list && !t.Archived {
			out = append(out, t)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Position != out[j].Position {
			return out[i].Position < out[j].Position
		}
		return out[i].ID < out[j].ID
	})
	return out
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
		p.placeTopic(t, c.List, c.BeforeID)
		p.recordTopic(t, "topic_moved", Event{From: string(from), To: string(t.List)})
	}
	return t.ID, nil
}

// placeTopic puts a topic before another in a list, or last when that one is no
// longer there.
func (p *Planner) placeTopic(t *Topic, list HomeKind, beforeID string) {
	t.List, t.Position = list, p.endOfTopics(list)
	topics := p.topicsIn(list)
	order, err := moveBefore(topics, len(topics)-1, beforeID, func(t *Topic) string { return t.ID })
	if err != nil {
		return
	}
	for i, o := range order {
		o.Position = i
	}
}

func (p *Planner) reorderTopic(c Command) (string, error) {
	t := p.State.Topics[c.TopicID]
	if t == nil || t.Archived {
		return "", refuse(CodeNotFound, "That topic is no longer in use.")
	}
	if c.ListRev == "" {
		return "", refuse(CodeInvalid, "The order you saw is required.")
	}
	if c.ListRev != p.TopicsRev(t.List) {
		return "", refuse(CodeConflict, "This list changed on another device since you opened it.")
	}
	topics := p.topicsIn(t.List)
	from := 0
	for topics[from] != t {
		from++
	}
	order, err := moveBefore(topics, from, c.BeforeID, func(t *Topic) string { return t.ID })
	if err != nil {
		return "", err
	}
	for i, o := range order {
		o.Position = i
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
	t.Archived = true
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
	p.placeTopic(t, t.List, c.BeforeID)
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
