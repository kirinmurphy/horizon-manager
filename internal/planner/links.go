package planner

import "time"

// linksFrom lists links in force whose dependents wait for the given task.
func (p *Planner) linksFrom(prereqID string) []*Link {
	return p.waits().from[prereqID]
}

// startWait starts the wait after a prerequisite completed at the given time.
// Without a wait, the link releases at once.
func (p *Planner) startWait(l *Link, completed time.Time) {
	l.clearWait()
	l.Released = l.Delay.Kind == NoDelay
	l.EndsAt = p.waitEnds(l.Delay, completed)
}

// clearWait makes a link wait for its prerequisite again.
func (l *Link) clearWait() { l.Released, l.EndsAt, l.AskOn = false, time.Time{}, "" }

// waitEnds is when a wait is over. Calendar waits end at the start of the
// target day; hourly waits are elapsed time, whatever the clocks do.
func (p *Planner) waitEnds(d Delay, completed time.Time) time.Time {
	switch d.Kind {
	case DelayDays:
		return DateOf(completed.In(p.loc)).AddDays(d.N).StartIn(p.loc).UTC()
	case DelayHours:
		return completed.Add(time.Duration(d.N) * time.Hour)
	}
	return time.Time{}
}

// rescheduleDayDelays moves calendar waits to midnight in the current zone. What
// the owner answered, and the day they chose with "more time", stay as they are.
func (p *Planner) rescheduleDayDelays() {
	for _, l := range p.State.Links {
		if l.Delay.Kind == DelayDays && !l.EndsAt.IsZero() {
			l.EndsAt = p.waitEnds(l.Delay, p.State.Tasks[l.PrereqID].CompletedAt)
		}
	}
}

func checkDelay(d *Delay) (Delay, error) {
	if d == nil || d.Kind == NoDelay || d.N == 0 {
		return Delay{}, nil
	}
	if (d.Kind != DelayDays && d.Kind != DelayHours) || d.N < 0 || d.N > 3660 {
		return Delay{}, refuse(CodeInvalid, "Use a delay in whole days or hours.")
	}
	return *d, nil
}

// waitsFor reports whether task id already depends, directly or not, on other.
func (p *Planner) waitsFor(id, other string) bool {
	seen := map[string]bool{}
	var visit func(string) bool
	visit = func(at string) bool {
		if at == other {
			return true
		}
		if seen[at] {
			return false
		}
		seen[at] = true
		for _, l := range p.State.Links {
			if l.TaskID == at && l.DetachedBy == "" && visit(l.PrereqID) {
				return true
			}
		}
		return false
	}
	return visit(id)
}

func (p *Planner) linkBetween(taskID, prereqID string) *Link {
	for _, l := range p.State.Links {
		if l.TaskID == taskID && l.PrereqID == prereqID && l.DetachedBy == "" {
			return l
		}
	}
	return nil
}

func (p *Planner) addLink(t *Task, prereqID string, d *Delay) (*Link, error) {
	prereq := p.State.Tasks[prereqID]
	if prereq == nil || prereq.Archived {
		return nil, refuse(CodeNotFound, "The task to wait for no longer exists.")
	}
	if t.ID == prereqID {
		return nil, refuse(CodeCycle, "A task cannot wait for itself.")
	}
	if p.waitsFor(prereqID, t.ID) {
		return nil, refuse(CodeCycle, "Those tasks would wait for each other.")
	}
	if p.linkBetween(t.ID, prereqID) != nil {
		return nil, refuse(CodeInvalid, "That link already exists.")
	}
	delay, err := checkDelay(d)
	if err != nil {
		return nil, err
	}
	l := &Link{ID: p.newID(), TaskID: t.ID, PrereqID: prereqID, Delay: delay, CreatedBy: p.actionID}
	if prereq.Done {
		p.startWait(l, prereq.CompletedAt)
	}
	p.State.Links[l.ID] = l
	p.record(t.ID, "linked", Owner, Event{OtherID: prereqID, Data: map[string]any{"delay": delay}})
	return l, nil
}

func (p *Planner) link(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	_, err = p.addLink(t, c.PrereqID, c.Delay)
	return t.ID, err
}

func (p *Planner) linkAt(c Command) (*Link, error) {
	l := p.State.Links[c.LinkID]
	if l == nil || l.DetachedBy != "" {
		return nil, refuse(CodeNotFound, "That link no longer exists.")
	}
	_, err := p.openTaskAt(l.TaskID, c.Rev)
	return l, err
}

func (p *Planner) unlink(c Command) (string, error) {
	l, err := p.linkAt(c)
	if err != nil {
		return "", err
	}
	delete(p.State.Links, l.ID)
	p.record(l.TaskID, "unlinked", Owner, Event{OtherID: l.PrereqID})
	return l.TaskID, nil
}

func (p *Planner) setDelay(c Command) (string, error) {
	l, err := p.linkAt(c)
	if err != nil {
		return "", err
	}
	delay, err := checkDelay(c.Delay)
	if err != nil {
		return "", err
	}
	old := l.Delay
	if delay == old {
		return l.TaskID, nil
	}
	l.Delay = delay
	if prereq := p.State.Tasks[l.PrereqID]; prereq.Done {
		p.startWait(l, prereq.CompletedAt)
	}
	p.record(l.TaskID, "delay_changed", Owner, Event{OtherID: l.PrereqID,
		Data: map[string]any{"from": old, "to": delay}})
	return l.TaskID, nil
}

// countingLink finds a link whose prerequisite is done and whose wait is running
// or over.
func (p *Planner) countingLink(c Command) (*Link, error) {
	l, err := p.linkAt(c)
	if err != nil {
		return nil, err
	}
	if !p.State.Tasks[l.PrereqID].Done {
		return nil, refuse(CodeBlocked, "The task before it is not done yet.")
	}
	if l.Delay.Kind == NoDelay {
		return nil, refuse(CodeInvalid, "There is no wait between those tasks.")
	}
	return l, nil
}

// endWait records that what a task waited for has come, or takes that back.
func (p *Planner) endWait(c Command) (string, error) {
	l, err := p.countingLink(c)
	if err != nil {
		return "", err
	}
	if l.Released == !c.Undo {
		return l.TaskID, nil
	}
	l.Released = !c.Undo
	action := "wait_ended"
	if c.Undo {
		action = "wait_end_undone"
	}
	p.record(l.TaskID, action, Owner, Event{OtherID: l.PrereqID})
	return l.TaskID, nil
}

// moreTime sets another day to ask.
func (p *Planner) moreTime(c Command) (string, error) {
	l, err := p.countingLink(c)
	if err != nil {
		return "", err
	}
	on, err := optionalDate(c.AskOn)
	if err != nil {
		return "", err
	}
	if on <= p.today {
		return "", refuse(CodeInvalid, "Choose a day after today to ask again.")
	}
	if l.Released {
		return "", refuse(CodeInvalid, "That wait is already over.")
	}
	l.AskOn = on
	p.record(l.TaskID, "more_time", Owner, Event{OtherID: l.PrereqID, Data: map[string]any{"askOn": on}})
	return l.TaskID, nil
}

// ---- external conditions ----

func (p *Planner) addCondition(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	text, err := cleanText(c.Text, "What you are waiting for")
	if err != nil {
		return "", err
	}
	checkin, err := optionalDate(c.Checkin)
	if err != nil {
		return "", err
	}
	x := &Condition{ID: p.newID(), TaskID: t.ID, Text: text, CheckinOn: checkin}
	p.State.Conditions[x.ID] = x
	p.record(t.ID, "condition_added", Owner, Event{OtherID: x.ID, Data: map[string]any{"checkin": checkin}})
	return t.ID, nil
}

func (p *Planner) conditionAt(c Command) (*Condition, error) {
	x := p.State.Conditions[c.ConditionID]
	if x == nil {
		return nil, refuse(CodeNotFound, "That condition no longer exists.")
	}
	_, err := p.openTaskAt(x.TaskID, c.Rev)
	return x, err
}

func (p *Planner) resolveCondition(c Command) (string, error) {
	x, err := p.conditionAt(c)
	if err != nil {
		return "", err
	}
	if !x.Resolved {
		x.Resolved, x.ResolvedAt = true, p.now
		p.record(x.TaskID, "condition_resolved", Owner, Event{OtherID: x.ID})
	}
	return x.TaskID, nil
}

func (p *Planner) reopenCondition(c Command) (string, error) {
	x, err := p.conditionAt(c)
	if err != nil {
		return "", err
	}
	if x.Resolved {
		x.Resolved, x.ResolvedAt = false, time.Time{}
		p.record(x.TaskID, "condition_reopened", Owner, Event{OtherID: x.ID})
	}
	return x.TaskID, nil
}

// setCheckin moves or clears a check-in. It never resolves the condition.
func (p *Planner) setCheckin(c Command) (string, error) {
	x, err := p.conditionAt(c)
	if err != nil {
		return "", err
	}
	next, err := optionalDate(c.Checkin)
	if err != nil {
		return "", err
	}
	if next != x.CheckinOn {
		p.record(x.TaskID, "checkin_changed", Owner, Event{OtherID: x.ID,
			Data: map[string]any{"from": x.CheckinOn, "to": next}})
		x.CheckinOn = next
	}
	return x.TaskID, nil
}

// ---- removal ----

// Affected is a task waiting on something the owner wants to remove.
type Affected struct {
	LinkID   string `json:"linkId"`
	TaskID   string `json:"taskId"`
	Text     string `json:"text"`
	PrereqID string `json:"prereqId"`
}

// removalSet works out every task a removal takes away, following "remove"
// answers to dependents of dependents, and refuses until each is answered.
func (p *Planner) removalSet(tasks []*Task, answers map[string]Resolution) ([]*Task, error) {
	removing := append([]*Task{}, tasks...)
	in := map[string]bool{}
	for _, t := range tasks {
		in[t.ID] = true
	}
	for i := 0; i < len(removing); i++ {
		for _, l := range p.linksFrom(removing[i].ID) {
			d := p.State.Tasks[l.TaskID]
			if d.Open() && answers[l.ID].Do == "remove" && !in[d.ID] {
				in[d.ID] = true
				removing = append(removing, d)
			}
		}
	}
	var unanswered []Affected
	for _, r := range removing {
		for _, l := range p.linksFrom(r.ID) {
			d := p.State.Tasks[l.TaskID]
			// A link that already released holds nothing back, so nobody is affected.
			if !d.Open() || in[d.ID] || l.Released {
				continue
			}
			switch answer := answers[l.ID]; answer.Do {
			case "release":
			case "replace":
				if in[answer.ReplacementID] {
					return nil, refuse(CodeInvalid, "Choose a replacement that is not being removed.")
				}
			default:
				unanswered = append(unanswered, Affected{l.ID, d.ID, d.Text, r.ID})
			}
		}
	}
	if len(unanswered) > 0 {
		return nil, &Error{Code: CodeNeedsResolution,
			Message: "Other tasks are waiting for this.", Details: unanswered}
	}
	return removing, nil
}

func (p *Planner) archive(tasks []*Task, answers map[string]Resolution) error {
	removing, err := p.removalSet(tasks, answers)
	if err != nil {
		return err
	}
	for _, r := range removing {
		if !r.Archived {
			r.Archived, r.ArchivedAt, r.ArchivedBy = true, p.now, p.actionID
			p.record(r.ID, "removed", Owner, Event{From: r.Home.String()})
		}
	}
	for _, r := range removing {
		for _, l := range p.linksFrom(r.ID) {
			l.DetachedBy = p.actionID
			d := p.State.Tasks[l.TaskID]
			if !d.Open() || l.Released {
				continue
			}
			answer := answers[l.ID]
			p.record(d.ID, "prerequisite_removed", Owner, Event{OtherID: r.ID,
				Data: map[string]any{"outcome": answer.Do}})
			if answer.Do == "replace" && p.linkBetween(d.ID, answer.ReplacementID) == nil {
				if _, err := p.addLink(d, answer.ReplacementID, &l.Delay); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func (p *Planner) remove(c Command) (string, error) {
	t, err := p.taskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if t.Archived {
		return "", refuse(CodeInvalid, "That task is already removed.")
	}
	return t.ID, p.archive([]*Task{t}, c.Resolutions)
}

// undoRemove reverses one removal: the tasks it archived, the links
// it dropped and the replacements it added. A task that was free meanwhile waits
// again.
func (p *Planner) undoRemove(c Command) (string, error) {
	var tasks []*Task
	for _, t := range p.sortedTasks() {
		if t.Archived && t.ArchivedBy == c.UndoActionID && c.UndoActionID != "" {
			t.Archived = false
			tasks = append(tasks, t)
		}
	}
	if len(tasks) == 0 {
		return "", refuse(CodeNotFound, "There is nothing left to undo.")
	}
	links := p.sortedLinks()
	for _, l := range links {
		if l.CreatedBy == c.UndoActionID {
			delete(p.State.Links, l.ID)
		}
	}
	for _, l := range links {
		if l.DetachedBy != c.UndoActionID || p.State.Tasks[l.PrereqID].Archived || p.linkBetween(l.TaskID, l.PrereqID) != nil {
			continue
		}
		if p.waitsFor(l.PrereqID, l.TaskID) {
			return "", refuse(CodeCycle, "These tasks were linked the other way since, so undoing this would make them wait for each other. Nothing was changed. You can restore the task from Settings.")
		}
		p.reattach(l)
	}
	for _, t := range tasks {
		p.unarchive(t)
	}
	return tasks[len(tasks)-1].ID, nil
}

// reattach puts a dropped link back in force. Its prerequisite may have been
// completed or reopened in the meantime; a wait the owner has not answered since
// then stays unanswered.
func (p *Planner) reattach(l *Link) {
	l.DetachedBy = ""
	prereq := p.State.Tasks[l.PrereqID]
	switch {
	case !prereq.Done:
		l.clearWait()
	case l.EndsAt.IsZero():
		p.startWait(l, prereq.CompletedAt)
	}
}

func (p *Planner) unarchive(t *Task) {
	t.Archived, t.ArchivedAt, t.ArchivedBy = false, time.Time{}, ""
	from := t.Home
	p.outOfArchive(t)
	p.record(t.ID, "restored", Owner, Event{From: from.String(), To: t.Home.String()})
}

func (p *Planner) restore(c Command) (string, error) {
	t, err := p.taskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if !t.Archived {
		return "", refuse(CodeInvalid, "That task is not removed.")
	}
	p.unarchive(t)
	return t.ID, nil
}

func (p *Planner) erase(c Command) (string, error) {
	t, err := p.taskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if !c.Confirm {
		return "", refuse(CodeConfirm, "Permanent deletion cannot be undone.")
	}
	if err := p.archive([]*Task{t}, c.Resolutions); err != nil {
		return "", err
	}
	for id, l := range p.State.Links {
		if l.TaskID == t.ID || l.PrereqID == t.ID {
			delete(p.State.Links, id)
		}
	}
	for id, x := range p.State.Conditions {
		if x.TaskID == t.ID {
			delete(p.State.Conditions, id)
		}
	}
	delete(p.State.Tasks, t.ID)
	p.Erased = append(p.Erased, t.ID)
	return "", nil
}
