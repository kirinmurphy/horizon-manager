package planner

import (
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"sort"
	"strings"
	"time"
)

// Blocker is one thing a task waits for, or waited for.
type Blocker struct {
	Kind       string `json:"kind"` // task or external
	Text       string `json:"text"`
	LinkID     string `json:"linkId,omitempty"`
	PrereqID   string `json:"prereqId,omitempty"`
	PrereqDone bool   `json:"prereqDone,omitempty"`
	Delay      *Delay `json:"delay,omitempty"`
	// AsksAt is when a running wait is over, so that Horizon asks about it. Asks
	// says that it is over already.
	AsksAt      *time.Time `json:"asksAt,omitempty"`
	Asks        bool       `json:"asks,omitempty"`
	ConditionID string     `json:"conditionId,omitempty"`
	Checkin     Date       `json:"checkin,omitempty"`
	Satisfied   bool       `json:"satisfied"`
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
	InNow   bool `json:"inNow,omitempty"`
	Circled bool `json:"circled"`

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
}

// ListView is what one list or topic shows. Only Now has DueSoon, whose tasks
// may live anywhere, and only Soon and Eventually have Topics.
type ListView struct {
	Home Home   `json:"home"`
	Rev  string `json:"rev"`
	// Count is the open tasks the list stands for, with those in its topics.
	Count     int        `json:"count"`
	DueSoon   []TaskView `json:"dueSoon"`
	Topics    []TopicRow `json:"topics"`
	TopicsRev string     `json:"topicsRev,omitempty"`
	Open      []TaskView `json:"open"`
	Waiting   []TaskView `json:"waiting"`
	// Completed holds what was done here today.
	Completed []TaskView `json:"completed"`
}

type TopicRow struct {
	ID       string   `json:"id"`
	Rev      int64    `json:"rev"`
	Name     string   `json:"name"`
	List     HomeKind `json:"list"`
	Archived bool     `json:"archived,omitempty"`
	ToDo     int      `json:"toDo"`
	CanStart int      `json:"canStart"`
	Done     int      `json:"done"`
	NextDate Date     `json:"nextDate,omitempty"`
}

type TopicView struct {
	Topic TopicRow `json:"topic"`
	ListView
	// Earlier holds what was done before today, latest first.
	Earlier []TaskView `json:"earlier"`
}

type CheckinView struct {
	Task        TaskView `json:"task"`
	ConditionID string   `json:"conditionId"`
	Text        string   `json:"text"`
	Due         Date     `json:"due"`
}

// AskView asks whether what a finished task led to has come.
type AskView struct {
	Task       TaskView `json:"task"`
	LinkID     string   `json:"linkId"`
	PrereqText string   `json:"prereqText"`
}

// HeldView is a waiting task whose date is close, with what only the owner can
// say has arrived.
type HeldView struct {
	Task     TaskView  `json:"task"`
	Date     Date      `json:"-"` // what the lines are sorted by
	Blockers []Blocker `json:"blockers"`
}

// Attention holds what Now shows besides tasks that can be started.
type Attention struct {
	Asks      []AskView        `json:"asks"`
	Held      []HeldView       `json:"held"`
	Checkins  []CheckinView    `json:"checkins"`
	Annual    []AnnualReminder `json:"annual"`
	FollowUps []ContactView    `json:"followUps"`
	// What was checked off today stays in view, so that it can be undone.
	AnnualDone    []AnnualReminder `json:"annualDone"`
	FollowUpsDone []ContactView    `json:"followUpsDone"`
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

// ListRev identifies the visible order of a list's tasks. It changes whenever a
// task joins, leaves or moves, whoever caused it.
func (p *Planner) ListRev(h Home) string {
	var order []string
	for _, t := range p.actionable(h) {
		mark := ""
		if t.Circled {
			mark = "*"
		}
		order = append(order, t.ID+mark)
	}
	return orderRev(order)
}

// TopicsRev identifies the order of the topics in a list.
func (p *Planner) TopicsRev(list HomeKind) string {
	var order []string
	for _, t := range p.topicsIn(list) {
		order = append(order, t.ID)
	}
	return orderRev(order)
}

func orderRev(order []string) string {
	sum := sha256.Sum256([]byte(strings.Join(order, "\n")))
	return hex.EncodeToString(sum[:8])
}

func (p *Planner) View(t *Task) TaskView {
	dates := p.schedule()
	v := TaskView{
		ID: t.ID, Rev: t.Rev, Text: t.Text, Note: t.Note, Group: t.Group, Icon: t.Icon, Warn: t.Warn,
		Home: t.Home, InNow: t.InNow, Circled: t.Circled,
		Deadline: t.Deadline, DeadlineTime: t.DeadlineTime, Ready: p.ready(t), AtRisk: dates.atRisk(t),
		Status: "open", CompletedOn: t.CompletedOn,
	}
	if topic := p.State.Topics[t.Home.TopicID]; topic != nil {
		v.Topic = topic.Name
	}
	if n := dates.neededBy(t); t.Open() && n.from != "" {
		v.Needed = &Needed{n.on, n.from, p.State.Tasks[n.from].Text}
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
	for _, c := range waits.conditions[t.ID] {
		v.Blockers = append(v.Blockers, conditionView(c))
	}
	return v
}

func conditionView(c *Condition) Blocker {
	return Blocker{Kind: "external", Text: c.Text, ConditionID: c.ID, Checkin: c.CheckinOn, Satisfied: c.Resolved}
}

func (p *Planner) linkView(l *Link) Blocker {
	prereq, delay := p.State.Tasks[l.PrereqID], l.Delay
	b := Blocker{Kind: "task", Text: prereq.Text, LinkID: l.ID, PrereqID: l.PrereqID,
		PrereqDone: prereq.Done, Delay: &delay, Satisfied: l.Released}
	if prereq.Done && !l.Released {
		at := p.asksAt(l)
		b.AsksAt, b.Asks = &at, p.asks(l)
	}
	return b
}

func (p *Planner) ListView(h Home) ListView {
	v := ListView{Home: h, Rev: p.ListRev(h), DueSoon: []TaskView{}, Topics: []TopicRow{},
		Open: []TaskView{}, Waiting: []TaskView{}, Completed: []TaskView{}}
	for _, t := range p.actionable(h) {
		v.Open = append(v.Open, p.rowView(t))
	}
	for _, t := range p.listed(h) {
		if t.Open() && p.blocked[t.ID] {
			v.Waiting = append(v.Waiting, p.rowView(t))
		}
	}
	for _, t := range p.completed(func(t *Task) bool { return p.finishedHere(t, h) }) {
		v.Completed = append(v.Completed, p.rowView(t))
	}
	switch h.Kind {
	case Now:
		for _, t := range p.dueSoon() {
			v.DueSoon = append(v.DueSoon, p.rowView(t))
		}
	case Soon, Eventually:
		v.TopicsRev = p.TopicsRev(h.Kind)
		for _, t := range p.topicsIn(h.Kind) {
			row := p.topicRow(t)
			v.Topics = append(v.Topics, row)
			v.Count += row.ToDo
		}
	}
	v.Count += len(v.DueSoon) + len(v.Open) + len(v.Waiting)
	return v
}

// finishedHere reports whether a list shows a task among those done today. Now
// also shows what it had under Due soon.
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

// dueSoon lists the tasks from anywhere that can be started and whose date is
// close, by date.
func (p *Planner) dueSoon() []*Task {
	dates := p.schedule()
	var out []*Task
	for _, t := range p.sortedTasks() {
		if dates.dueSoon(t) {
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
	sort.SliceStable(out, func(i, j int) bool { return key(out[i]) < key(out[j]) })
	return out
}

func (p *Planner) topicRow(topic *Topic) TopicRow {
	row := TopicRow{ID: topic.ID, Rev: topic.Rev, Name: topic.Name, List: topic.List, Archived: topic.Archived}
	dates := p.schedule()
	for _, t := range p.listed(Home{InTopic, topic.ID}) {
		switch {
		case t.Archived:
		case t.Done:
			row.Done++
		default:
			row.ToDo++
			if !p.blocked[t.ID] {
				row.CanStart++
			}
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
	a := Attention{Asks: []AskView{}, Held: []HeldView{}, Checkins: []CheckinView{},
		FollowUps: []ContactView{}, FollowUpsDone: []ContactView{}}
	a.Annual, a.AnnualDone = p.annualReminders()
	for _, l := range p.sortedLinks() {
		if t := p.State.Tasks[l.TaskID]; l.DetachedBy == "" && t.Open() && p.asks(l) {
			a.Asks = append(a.Asks, AskView{p.View(t), l.ID, p.State.Tasks[l.PrereqID].Text})
		}
	}
	for _, c := range p.sortedConditions() {
		if t := p.State.Tasks[c.TaskID]; t.Open() && p.checkinDue(c) {
			a.Checkins = append(a.Checkins, CheckinView{p.View(t), c.ID, c.Text, c.CheckinOn})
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

func (p *Planner) checkinDue(c *Condition) bool {
	return !c.Resolved && c.CheckinOn != "" && c.CheckinOn <= p.today
}

// held lists the waiting tasks whose date is close while a running wait or
// something outside Horizon is in the way. Waits that are over and check-ins that
// are due have lines of their own.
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
		for _, c := range waits.conditions[t.ID] {
			if !c.Resolved && !p.checkinDue(c) {
				blockers = append(blockers, conditionView(c))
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
