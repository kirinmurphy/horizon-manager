package planner

import "sort"

// row is one line of a list's order: a task, or a topic of Soon or Eventually.
type row struct {
	task  *Task
	topic *Topic
}

func (r row) id() string {
	if r.topic != nil {
		return r.topic.ID
	}
	return r.task.ID
}

// positionIn is a row's place in the order of a list that shows it.
func (r row) positionIn(h Home) *int {
	if r.topic != nil {
		return &r.topic.Position
	}
	return positionIn(r.task, h)
}

// rows returns every task and topic that has a place in a list, seen or not, in
// the owner's order.
func (p *Planner) rows(h Home) []row {
	var out []row
	for _, t := range p.State.Topics {
		if (Home{Kind: t.List}) == h {
			out = append(out, row{topic: t})
		}
	}
	for _, t := range p.State.Tasks {
		if inList(t, h) {
			out = append(out, row{task: t})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if a, b := *out[i].positionIn(h), *out[j].positionIn(h); a != b {
			return a < b
		}
		if a, b := out[i].topic != nil, out[j].topic != nil; a != b {
			return a
		}
		return out[i].id() < out[j].id()
	})
	return out
}

// shownRows lists the open, unblocked tasks of a list and its topics in display
// order: highlighted work first, each group in the owner's order.
func (p *Planner) shownRows(h Home) []row {
	var out []row
	for _, r := range p.rows(h) {
		if r.topic != nil && !r.topic.Archived || r.task != nil && r.task.Open() && !p.blocked[r.task.ID] {
			out = append(out, r)
		}
	}
	lit := func(r row) bool { return r.task != nil && p.highlighted(r.task) }
	sort.SliceStable(out, func(i, j int) bool { return lit(out[i]) && !lit(out[j]) })
	return out
}

func (p *Planner) endOf(h Home) int {
	end := 0
	for _, r := range p.rows(h) {
		end = max(end, *r.positionIn(h)+1)
	}
	return end
}

// makeRoom moves the rows from a position onwards one place down, except one.
func (p *Planner) makeRoom(except string, h Home, position int) {
	for _, r := range p.rows(h) {
		if at := r.positionIn(h); r.id() != except && *at >= position {
			*at++
		}
	}
}

// putBefore moves a shown row before another in a list, or last.
func (p *Planner) putBefore(h Home, id, beforeID string) error {
	shown := p.shownRows(h)
	from := indexOf(shown, id)
	if from < 0 {
		return refuse(CodeInvalid, "It has no place of its own to change in this list.")
	}
	order, err := moveBefore(shown, from, beforeID)
	if err != nil {
		return err
	}
	// The rows the owner sees swap places among themselves. Every other row of the
	// list keeps its own: waiting, finished or archived.
	next := 0
	for i, r := range p.rows(h) {
		if indexOf(shown, r.id()) >= 0 {
			r = order[next]
			next++
		}
		*r.positionIn(h) = i
	}
	return nil
}

// moveBefore returns the order with one row put before another, or last.
func moveBefore(order []row, from int, beforeID string) ([]row, error) {
	rest := append(append([]row{}, order[:from]...), order[from+1:]...)
	to := len(rest)
	if beforeID != "" {
		if to = indexOf(rest, beforeID); to < 0 {
			return nil, refuse(CodeInvalid, "Drop it next to something in the same list.")
		}
	}
	return append(append(append([]row{}, rest[:to]...), order[from]), rest[to:]...), nil
}

func indexOf(rows []row, id string) int {
	for i, r := range rows {
		if r.id() == id {
			return i
		}
	}
	return -1
}

// checkOrder refuses to change an order other than the one the owner saw.
func (p *Planner) checkOrder(h Home, seen string) error {
	if seen == "" {
		return refuse(CodeInvalid, "The order you saw is required.")
	}
	if seen != p.ListRev(h) {
		return refuse(CodeConflict, "This list changed on another device since you opened it.")
	}
	return nil
}
