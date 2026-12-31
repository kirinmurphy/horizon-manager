package planner

import "slices"

// gather puts the two tasks of a new link in one topic, which is where the owner
// follows what comes after what. A single task joins the topic of the other. Two
// single ones get a topic only when the owner gave a name for it. Tasks of
// different topics stay where the owner put them. After a finished task there is
// nothing to follow, so then only a name puts the two together.
func (p *Planner) gather(l *Link, name *string) error {
	if l.Released && name == nil {
		return nil
	}
	next, first := p.State.Tasks[l.TaskID], p.State.Tasks[l.PrereqID]
	switch {
	case next.Home.Kind == InTopic && first.Home.Kind == InTopic:
	case next.Home.Kind == InTopic:
		p.join(p.singlesAround(first), p.State.Topics[next.Home.TopicID])
	case first.Home.Kind == InTopic:
		p.join(p.singlesAround(next), p.State.Topics[first.Home.TopicID])
	case name != nil:
		text, err := cleanText(name, "The topic name")
		if err != nil {
			return err
		}
		tasks := p.singlesAround(first, next)
		p.join(tasks, p.topicFor(tasks, text))
	}
	return nil
}

// waitInEventually moves a single task to Eventually when what it now waits for is
// there, so that the nearer lists do not fill with tasks behind one put off.
func (p *Planner) waitInEventually(l *Link) {
	next, first := p.State.Tasks[l.TaskID], p.State.Tasks[l.PrereqID]
	if !first.Open() || first.Home.Kind != Eventually || (next.Home.Kind != Now && next.Home.Kind != Soon) {
		return
	}
	from := next.Home
	p.place(next, first.Home)
	p.record(next.ID, "waits_later", Rule, Event{From: from.String(), To: next.Home.String()})
}

// singlesAround lists single tasks with every other that they wait for or that
// waits for them, directly or through others. What has to be done first comes first.
func (p *Planner) singlesAround(found ...*Task) []*Task {
	waits, seen := p.waits(), map[string]bool{}
	for _, t := range found {
		seen[t.ID] = true
	}
	for i := 0; i < len(found); i++ {
		id := found[i].ID
		for _, l := range append(append([]*Link{}, waits.of[id]...), waits.from[id]...) {
			other := p.State.Tasks[l.PrereqID]
			if other.ID == id {
				other = p.State.Tasks[l.TaskID]
			}
			if !l.Released && !seen[other.ID] && !other.Archived && other.Home.Kind != InTopic {
				seen[other.ID] = true
				found = append(found, other)
			}
		}
	}
	p.firstThingsFirst(found)
	return found
}

// firstThingsFirst puts each task after those of the others that it waits for,
// directly or through tasks that are not among them.
func (p *Planner) firstThingsFirst(tasks []*Task) {
	waits, among := p.waits(), map[string]bool{}
	for _, t := range tasks {
		among[t.ID] = true
	}
	steps := map[string]int{}
	var stepsBefore func(string) int
	stepsBefore = func(id string) int {
		if n, ok := steps[id]; ok {
			return n
		}
		n := 0
		for _, l := range waits.of[id] {
			if l.Released {
				continue
			}
			before := stepsBefore(l.PrereqID)
			if among[l.PrereqID] {
				before++
			}
			n = max(n, before)
		}
		steps[id] = n
		return n
	}
	slices.SortStableFunc(tasks, func(a, b *Task) int { return stepsBefore(a.ID) - stepsBefore(b.ID) })
}

// topicFor makes a topic that takes the place of the first of its tasks. It goes
// in Eventually only when all of them are there.
func (p *Planner) topicFor(tasks []*Task, name string) *Topic {
	list := Eventually
	for _, t := range tasks {
		if t.Home.Kind != Eventually {
			list = Soon
		}
	}
	topic := &Topic{ID: p.newID(), Name: name, List: list, Position: p.endOf(Home{Kind: list})}
	for _, t := range tasks {
		if t.Home.Kind == list {
			topic.Position = min(topic.Position, t.Position)
		}
	}
	p.State.Topics[topic.ID] = topic
	p.record(topic.ID, "topic_created", Rule, Event{SubjectType: "topic", To: string(list)})
	return topic
}

// join moves single tasks to a topic. Those in Now stay there too, in their places.
func (p *Planner) join(tasks []*Task, topic *Topic) {
	if topic.Archived {
		return
	}
	for _, t := range tasks {
		from, inNow, nowPosition := t.Home, t.ShownInNow(), *positionIn(t, Home{Kind: Now})
		before := p.placeOf(t)
		p.place(t, Home{InTopic, topic.ID})
		if inNow {
			t.InNow, t.NowPosition = true, nowPosition
		}
		t.BeforeMove = before
		p.record(t.ID, "joined_topic", Rule, Event{From: from.String(), To: t.Home.String()})
	}
}
