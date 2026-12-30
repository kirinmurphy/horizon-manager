package planner

import "slices"

// gather puts the two tasks of a new link in one topic, which is where the owner
// follows what comes after what. A single task joins the topic of the other. Two
// single ones get a topic named after the last task. Tasks of different topics
// stay where the owner put them.
func (p *Planner) gather(l *Link) {
	if l.Released {
		return
	}
	next, first := p.State.Tasks[l.TaskID], p.State.Tasks[l.PrereqID]
	switch {
	case next.Home.Kind == InTopic && first.Home.Kind == InTopic:
	case next.Home.Kind == InTopic:
		p.join(p.singlesAround(first), p.State.Topics[next.Home.TopicID])
	case first.Home.Kind == InTopic:
		p.join(p.singlesAround(next), p.State.Topics[first.Home.TopicID])
	default:
		tasks := p.singlesAround(next)
		p.join(tasks, p.topicFor(tasks, p.lastAfter(next, tasks)))
	}
}

// singlesAround lists a single task with every other that it waits for or that
// waits for it, directly or through others. What has to be done first comes first.
func (p *Planner) singlesAround(t *Task) []*Task {
	waits := p.waits()
	found, seen := []*Task{t}, map[string]bool{t.ID: true}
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
	steps := map[string]int{}
	var stepsBefore func(string) int
	stepsBefore = func(id string) int {
		if n, ok := steps[id]; ok {
			return n
		}
		n := 0
		for _, l := range waits.of[id] {
			if !l.Released && seen[l.PrereqID] {
				n = max(n, stepsBefore(l.PrereqID)+1)
			}
		}
		steps[id] = n
		return n
	}
	slices.SortStableFunc(found, func(a, b *Task) int { return stepsBefore(a.ID) - stepsBefore(b.ID) })
	return found
}

// lastAfter follows what waits for a task to the one that nothing else waits for.
func (p *Planner) lastAfter(t *Task, among []*Task) *Task {
	in := map[string]bool{}
	for _, other := range among {
		in[other.ID] = true
	}
	for {
		var next *Task
		for _, l := range p.linksFrom(t.ID) {
			if !l.Released && in[l.TaskID] {
				next = p.State.Tasks[l.TaskID]
				break
			}
		}
		if next == nil {
			return t
		}
		t = next
	}
}

// topicFor makes a topic that takes the place of the first of its tasks. It goes
// in Eventually only when all of them are there.
func (p *Planner) topicFor(tasks []*Task, last *Task) *Topic {
	list := Eventually
	for _, t := range tasks {
		if t.Home.Kind != Eventually {
			list = Soon
		}
	}
	topic := &Topic{ID: p.newID(), Name: last.Text, List: list, Position: p.endOf(Home{Kind: list})}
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
		p.place(t, Home{InTopic, topic.ID})
		if inNow {
			t.InNow, t.NowPosition = true, nowPosition
		}
		p.record(t.ID, "joined_topic", Rule, Event{From: from.String(), To: t.Home.String()})
	}
}
