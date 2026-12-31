package planner

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"
)

// Blocker is a task that another waits for, or waited for.
type Blocker struct {
	Text       string `json:"text"`
	LinkID     string `json:"linkId,omitempty"`
	PrereqID   string `json:"prereqId,omitempty"`
	PrereqDone bool   `json:"prereqDone,omitempty"`
	Delay      *Delay `json:"delay,omitempty"`
	// AsksAt is when a running wait is over, so that Horizon asks about it. Asks
	// says that it is over already.
	AsksAt    *time.Time `json:"asksAt,omitempty"`
	Asks      bool       `json:"asks,omitempty"`
	Satisfied bool       `json:"satisfied"`
}

type TaskView struct {
	ID    string `json:"id"`
	Rev   int64  `json:"rev"`
	Text  string `json:"text"`
	Note  string `json:"note,omitempty"`
	Group string `json:"group,omitempty"`
	Icon  string `json:"icon,omitempty"`
	Warn  bool   `json:"warn,omitempty"`

	Home Home `json:"home"`
	// Topic is the name of the task's topic.
	Topic string `json:"topic,omitempty"`
	// InNow marks a topic's task that is also in Now.
	InNow bool `json:"inNow,omitempty"`
	// Level is the owner's: 0 for none, 1 for Priority, 2 for Urgent.
	Level Level `json:"level"`

	Deadline     Date   `json:"deadline,omitempty"`
	DeadlineTime string `json:"deadlineTime,omitempty"`
	// DueAt is the instant of a deadline that has a time.
	DueAt *time.Time `json:"dueAt,omitempty"`
	// Needed is an earlier date than the deadline, worked out from a task that
	// waits for this one.
	Needed *Needed `json:"needed,omitempty"`
	// Ready marks a task that was waiting and no longer is.
	Ready bool `json:"ready,omitempty"`
	// AtRisk marks a waiting task whose date can no longer be met.
	AtRisk bool `json:"atRisk,omitempty"`

	Status      string `json:"status"` // open, waiting, done or archived
	CompletedOn Date   `json:"completedOn,omitempty"`
	ArchivedOn  Date   `json:"archivedOn,omitempty"`

	Blockers   []Blocker `json:"blockers,omitempty"`
	Dependents []string  `json:"dependents,omitempty"`
	// Queue lists every task held up by this one, directly or through another,
	// nearest first. Only the rows of a list carry it.
	Queue []TaskView `json:"queue,omitempty"`
}

// Needed is a worked-out date and the waiting task it comes from.
type Needed struct {
	Date    Date   `json:"date"`
	ForID   string `json:"forId"`
	ForText string `json:"forText"`
	// WaitDays is the wait set between the two, when the date leaves just that.
	WaitDays int `json:"waitDays,omitempty"`
}

// ListView is what one list or topic shows. Only Now has Annual, and DueSoon: tasks
// that live elsewhere and are there for their date. Only the lists have Topics.
type ListView struct {
	Home Home   `json:"home"`
	Rev  string `json:"rev"`
	// Order has the IDs of Open, Topics and Annual, which share one order.
	Order   []string     `json:"order"`
	Open    []TaskView   `json:"open"`
	Topics  []TopicRow   `json:"topics"`
	Annual  []AnnualView `json:"annual"`
	DueSoon []TaskView   `json:"dueSoon"`
	Waiting []TaskView   `json:"waiting"`
	// Completed holds what was done here today.
	Completed []TaskView `json:"completed"`
}

type TopicRow struct {
	ID       string   `json:"id"`
	Rev      int64    `json:"rev"`
	Name     string   `json:"name"`
	List     HomeKind `json:"list"`
	Level    Level    `json:"level"`
	Archived bool     `json:"archived,omitempty"`
	ToDo     int      `json:"toDo"`
	Done     int      `json:"done"`
	NextDate Date     `json:"nextDate,omitempty"`
}

type TopicView struct {
	Topic TopicRow `json:"topic"`
	ListView
	// Earlier holds what was done before today, latest first.
	Earlier []TaskView `json:"earlier"`
}

// AskView asks whether what a finished task led to has come.
type AskView struct {
	Task       TaskView `json:"task"`
	LinkID     string   `json:"linkId"`
	PrereqText string   `json:"prereqText"`
}

// HeldView is a waiting task whose date is close, with the running waits that only
// the owner can end early.
type HeldView struct {
	Task     TaskView  `json:"task"`
	Date     Date      `json:"-"` // what the lines are sorted by
	Blockers []Blocker `json:"blockers"`
}

// Attention holds what Now shows besides tasks that can be started.
type Attention struct {
	Asks      []AskView     `json:"asks"`
	Held      []HeldView    `json:"held"`
	FollowUps []ContactView `json:"followUps"`
	// What was checked off today stays in view, so that it can be undone.
	AnnualDone    []AnnualOccurrence `json:"annualDone"`
	FollowUpsDone []ContactView      `json:"followUpsDone"`
}

type ContactView struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Flagged       bool   `json:"flagged"`
	LastContacted Date   `json:"lastContacted,omitempty"`
	Rev           int64  `json:"rev"`
}

type Board struct {
	// Now lets the client tell the time even where the device's clock is wrong.
	Now          time.Time  `json:"now"`
	PlanningDate Date       `json:"planningDate"`
	Settings     Settings   `json:"settings"`
	Lists        []ListView `json:"lists"` // now, soon, eventually
	Attention    Attention  `json:"attention"`
}

// ListRev identifies the visible order of a list. It changes whenever a task or
// topic joins, leaves or moves, whoever caused it.
func (p *Planner) ListRev(h Home) string {
	var order []string
	for _, r := range p.shownRows(h) {
		var level Level
		if r.task != nil {
			level = r.task.Level
		}
		order = append(order, fmt.Sprint(r.id(), " ", level))
	}
	sum := sha256.Sum256([]byte(strings.Join(order, "\n")))
	return hex.EncodeToString(sum[:8])
}

func (p *Planner) View(t *Task) TaskView {
	dates := p.schedule()
	v := TaskView{
		ID: t.ID, Rev: t.Rev, Text: t.Text, Note: t.Note, Group: t.Group, Icon: t.Icon, Warn: t.Warn,
		Home: t.Home, InNow: t.InNow, Level: t.Level,
		Deadline: t.Deadline, DeadlineTime: t.DeadlineTime, Ready: p.ready(t), AtRisk: dates.atRisk(t),
		Status: "open", CompletedOn: t.CompletedOn,
	}
	if topic := p.State.Topics[t.Home.TopicID]; topic != nil {
		v.Topic = topic.Name
	}
	if n := dates.neededBy(t); t.Open() && n.from != "" {
		v.Needed = &Needed{n.on, n.from, p.State.Tasks[n.from].Text, n.wait}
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
	waits := p.waits()
	for _, l := range waits.from[t.ID] {
		v.Dependents = append(v.Dependents, l.TaskID)
	}
	for _, l := range waits.of[t.ID] {
		v.Blockers = append(v.Blockers, p.linkView(l))
	}
	return v
}

func (p *Planner) linkView(l *Link) Blocker {
	prereq, delay := p.State.Tasks[l.PrereqID], l.Delay
	b := Blocker{Text: prereq.Text, LinkID: l.ID, PrereqID: l.PrereqID,
		PrereqDone: prereq.Done, Delay: &delay, Satisfied: l.Released}
	if prereq.Done && !l.Released {
		at := p.asksAt(l)
		b.AsksAt, b.Asks = &at, p.asks(l)
	}
	return b
}

func (p *Planner) ListView(h Home) ListView {
	v := ListView{Home: h, Rev: p.ListRev(h), Order: []string{}, Open: []TaskView{}, Topics: []TopicRow{}, Annual: []AnnualView{},
		DueSoon: []TaskView{}, Waiting: []TaskView{}, Completed: []TaskView{}}
	for _, r := range p.shownRows(h) {
		v.Order = append(v.Order, r.id())
		switch {
		case r.topic != nil:
			v.Topics = append(v.Topics, p.topicRow(r.topic))
		case r.annual != nil:
			v.Annual = append(v.Annual, p.annualView(r.annual))
		default:
			v.Open = append(v.Open, p.rowView(r.task))
		}
	}
	var waiting []*Task
	for _, t := range p.listed(h) {
		if t.Open() && p.blocked[t.ID] {
			waiting = append(waiting, t)
		}
	}
	p.firstThingsFirst(waiting)
	for _, t := range waiting {
		v.Waiting = append(v.Waiting, p.rowView(t))
	}
	for _, t := range p.completed(func(t *Task) bool { return p.finishedHere(t, h) }) {
		v.Completed = append(v.Completed, p.rowView(t))
	}
	if h.Kind == Now {
		for _, t := range p.dueSoon() {
			v.DueSoon = append(v.DueSoon, p.rowView(t))
		}
	}
	return v
}

// finishedHere reports whether a list shows a task among those done today. Now
// also shows what it had for its date.
func (p *Planner) finishedHere(t *Task, h Home) bool {
	return t.CompletedOn == p.today && (inList(t, h) || h.Kind == Now && p.schedule().near(t))
}

// completed lists the finished tasks matching keep, in the order they were done.
func (p *Planner) completed(keep func(*Task) bool) []*Task {
	var out []*Task
	for _, t := range p.sortedTasks() {
		if t.Done && !t.Archived && keep(t) {
			out = append(out, t)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CompletedAt.Before(out[j].CompletedAt) })
	return out
}

// dueSoon lists the tasks that Now shows only for their date: they can be started,
// the date is close, and the owner did not put them there. They are
// in order of level, each level by date.
func (p *Planner) dueSoon() []*Task {
	dates := p.schedule()
	var out []*Task
	for _, t := range p.sortedTasks() {
		if dates.dueSoon(t) && !t.ShownInNow() {
			out = append(out, t)
		}
	}
	// A time only orders deadlines: a worked-out date has none.
	key := func(t *Task) string {
		n := dates.neededBy(t)
		if n.from == "" && t.DeadlineTime != "" {
			return string(n.on) + " " + t.DeadlineTime
		}
		return string(n.on) + " 24:00"
	}
	sort.SliceStable(out, func(i, j int) bool {
		if a, b := p.shownLevel(out[i]), p.shownLevel(out[j]); a != b {
			return a > b
		}
		return key(out[i]) < key(out[j])
	})
	return out
}

func (p *Planner) topicRow(topic *Topic) TopicRow {
	row := TopicRow{ID: topic.ID, Rev: topic.Rev, Name: topic.Name, List: topic.List, Level: topic.Level, Archived: topic.Archived}
	dates := p.schedule()
	for _, t := range p.listed(Home{InTopic, topic.ID}) {
		switch {
		case t.Archived:
		case t.Done:
			row.Done++
		default:
			row.ToDo++
			if on := dates.neededBy(t).on; on != "" && (row.NextDate == "" || on < row.NextDate) {
				row.NextDate = on
			}
		}
	}
	return row
}

func (p *Planner) TopicView(id string) (TopicView, error) {
	topic := p.State.Topics[id]
	if topic == nil {
		return TopicView{}, refuse(CodeNotFound, "That topic no longer exists.")
	}
	h := Home{InTopic, id}
	v := TopicView{Topic: p.topicRow(topic), ListView: p.ListView(h), Earlier: []TaskView{}}
	earlier := p.completed(func(t *Task) bool { return t.Home == h && t.CompletedOn != p.today })
	for _, t := range slices.Backward(earlier) {
		v.Earlier = append(v.Earlier, p.View(t))
	}
	return v, nil
}

// Linked lists a task with every task that a chain of links ties it to, in either
// direction: open ones in the order they can be done, then finished ones.
func (p *Planner) Linked(id string) ([]TaskView, error) {
	if t := p.State.Tasks[id]; t == nil || t.Archived {
		return nil, refuse(CodeNotFound, "That task no longer exists.")
	}
	waits, tied := p.waits(), map[string]bool{}
	var visit func(string)
	visit = func(at string) {
		if tied[at] || p.State.Tasks[at].Archived {
			return
		}
		tied[at] = true
		for _, l := range waits.from[at] {
			visit(l.TaskID)
		}
		for _, l := range waits.of[at] {
			visit(l.PrereqID)
		}
	}
	visit(id)
	var tasks []*Task
	for _, t := range p.sortedTasks() {
		if tied[t.ID] && t.Open() {
			tasks = append(tasks, t)
		}
	}
	p.firstThingsFirst(tasks)
	out := []TaskView{}
	for _, t := range append(tasks, p.completed(func(t *Task) bool { return tied[t.ID] })...) {
		out = append(out, p.View(t))
	}
	return out, nil
}

// ArchivedTopics lists archived topics by name.
func (p *Planner) ArchivedTopics() []TopicRow {
	out := []TopicRow{}
	for _, t := range sortedValues(p.State.Topics, func(t *Topic) string { return t.Name + t.ID }) {
		if t.Archived {
			out = append(out, p.topicRow(t))
		}
	}
	return out
}

// Completed lists every finished task, latest first.
func (p *Planner) Completed() []TaskView {
	out := []TaskView{}
	for _, t := range slices.Backward(p.completed(func(*Task) bool { return true })) {
		out = append(out, p.View(t))
	}
	return out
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
	p.firstThingsFirst(queue)
	return queue
}

func (p *Planner) Board() Board {
	b := Board{Now: p.now, PlanningDate: p.today, Settings: p.State.Settings, Attention: p.attention()}
	for _, kind := range []HomeKind{Now, Soon, Eventually} {
		b.Lists = append(b.Lists, p.ListView(Home{Kind: kind}))
	}
	return b
}

func (p *Planner) attention() Attention {
	a := Attention{Asks: []AskView{}, Held: []HeldView{},
		AnnualDone: p.annualDone(), FollowUps: []ContactView{}, FollowUpsDone: []ContactView{}}
	for _, l := range p.sortedLinks() {
		if t := p.State.Tasks[l.TaskID]; l.DetachedBy == "" && t.Open() && p.asks(l) {
			a.Asks = append(a.Asks, AskView{p.View(t), l.ID, p.State.Tasks[l.PrereqID].Text})
		}
	}
	a.Held = append(a.Held, p.held()...)
	for _, c := range p.Contacts() {
		if c.Flagged {
			a.FollowUps = append(a.FollowUps, c)
		} else if c.LastContacted == p.today {
			a.FollowUpsDone = append(a.FollowUpsDone, c)
		}
	}
	return a
}

// held lists the waiting tasks whose date is close while a running wait is in the
// way. Waits that are over have lines of their own.
func (p *Planner) held() []HeldView {
	var out []HeldView
	dates, waits := p.schedule(), p.waits()
	for _, t := range p.sortedTasks() {
		if !t.Open() || !p.blocked[t.ID] || !dates.near(t) {
			continue
		}
		var blockers []Blocker
		for _, l := range waits.of[t.ID] {
			if !l.Released && p.State.Tasks[l.PrereqID].Done && !p.asks(l) {
				blockers = append(blockers, p.linkView(l))
			}
		}
		if len(blockers) > 0 {
			out = append(out, HeldView{p.View(t), dates.neededBy(t).on, blockers})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out
}

// Contacts lists people alphabetically.
func (p *Planner) Contacts() []ContactView {
	out := []ContactView{}
	for _, c := range sortedValues(p.State.Contacts, func(c *Contact) string { return c.Name + c.ID }) {
		out = append(out, ContactView{c.ID, c.Name, c.Flagged, c.LastContacted, c.Rev})
	}
	return out
}

// Tasks lists every task matching keep, by home and position.
func (p *Planner) Tasks(keep func(*Task) bool) []TaskView {
	out := []TaskView{}
	for _, t := range p.sortedTasks() {
		if keep(t) {
			out = append(out, p.View(t))
		}
	}
	return out
}
