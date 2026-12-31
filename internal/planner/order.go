package planner

import (
	"cmp"
	"slices"
	"sort"
)

// row is one line of a list's order: a task, a topic, or a yearly date in Now.
type row struct {
	task   *Task
	topic  *Topic
	annual *Annual
}

func (r row) id() string {
	switch {
	case r.topic != nil:
		return r.topic.ID
	case r.annual != nil:
		return r.annual.ID
	}
	return r.task.ID
}

// positionIn is a row's place in the order of a list that shows it.
func (r row) positionIn(h Home) *int {
	switch {
	case r.topic != nil:
		return &r.topic.Position
	case r.annual != nil:
		return &r.annual.NowPosition
	}
	return positionIn(r.task, h)
}

// placed returns everything that has a place in a list, seen or not, in the
// owner's order.
func (p *Planner) placed(h Home) []row {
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
	for _, a := range p.State.Annual {
		if h.Kind == Now && a.PlacedFor == a.Next(p.today) {
			out = append(out, row{annual: a})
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

// rows returns what has a place in a list, then the yearly dates that Now shows and
// the owner has not placed yet, next one first.
func (p *Planner) rows(h Home) []row {
	out := p.placed(h)
	if h.Kind != Now {
		return out
	}
	var unplaced []*Annual
	for _, a := range p.State.Annual {
		if p.isDue(a) && a.PlacedFor != a.Next(p.today) {
			unplaced = append(unplaced, a)
		}
	}
	slices.SortFunc(unplaced, func(a, b *Annual) int {
		return cmp.Or(cmp.Compare(a.Next(p.today), b.Next(p.today)), cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID))
	})
	for _, a := range unplaced {
		out = append(out, row{annual: a})
	}
	return out
}

// shownRows lists the open, unblocked tasks of a list with its topics and yearly
// dates in display order: by level, each level in the owner's order.
func (p *Planner) shownRows(h Home) []row {
	var out []row
	for _, r := range p.rows(h) {
		if r.topic != nil && !r.topic.Archived || r.annual != nil && p.isDue(r.annual) ||
			r.task != nil && r.task.Open() && !p.blocked[r.task.ID] {
			out = append(out, r)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return p.levelOf(out[i]) > p.levelOf(out[j]) })
	return out
}

// levelOf is the level that orders a row, which a task and a yearly date also show.
func (p *Planner) levelOf(r row) Level {
	switch {
	case r.task != nil:
		return p.shownLevel(r.task)
	case r.annual != nil:
		return p.levelOn(r.annual.Next(p.today))
	}
	return r.topic.Level
}

func (p *Planner) endOf(h Home) int {
	end := 0
	for _, r := range p.placed(h) {
		end = max(end, *r.positionIn(h)+1)
	}
	return end
}

// makeRoom moves the rows from a position onwards one place down, except one.
func (p *Planner) makeRoom(except string, h Home, position int) {
	for _, r := range p.placed(h) {
		if at := r.positionIn(h); r.id() != except && *at >= position {
			*at++
		}
	}
}

// putBefore moves a shown row before another in a list, or last. Topics fit anywhere:
// each takes a level that its place allows.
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
	at, moved := indexOf(order, id), shown[from]
	lowest, highest := p.levelsBetween(order, at)
	level := p.levelOf(moved)
	if moved.topic != nil {
		level = min(max(level, lowest), highest)
		moved.topic.Level = level
	} else if level < lowest || level > highest {
		return refuse(CodeInvalid, "Its level does not fit between those rows.")
	}
	// Those that need another place in the stored order: this row, and each topic that
	// gets its level just now, which can be stored in another order than it is shown.
	moving := map[string]bool{id: true}
	for i, r := range order {
		if r.topic == nil || i == at {
			continue
		}
		fits := max(r.topic.Level, level)
		if i > at {
			fits = min(r.topic.Level, level)
		}
		if fits != r.topic.Level {
			r.topic.Level, moving[r.id()] = fits, true
		}
	}
	var rest []row
	to := 0
	for _, r := range p.rows(h) {
		if !moving[r.id()] {
			rest = append(rest, r)
		} else if r.id() == id {
			to = len(rest)
		}
	}
	// Each goes next to one of its level, before the next one or else after the last that
	// stays. Beside another level, display order says nothing about places, except that a
	// topic put first stays there.
	alikes := slices.DeleteFunc(slices.Clone(order), func(r row) bool { return p.levelOf(r) != level })
	for _, r := range alikes {
		if !moving[r.id()] {
			to = indexOf(rest, r.id()) + 1
		}
	}
	for i, r := range slices.Backward(alikes) {
		if !moving[r.id()] {
			continue
		}
		if i+1 < len(alikes) {
			to = indexOf(rest, alikes[i+1].id())
		}
		if moved.topic != nil && at == 0 && r.id() == id {
			to = 0
		}
		rest = slices.Insert(rest, to, r)
	}
	for i, r := range rest {
		*r.positionIn(h) = i
		if r.annual != nil {
			r.annual.PlacedFor = r.annual.Next(p.today)
		}
	}
	return nil
}

// levelsBetween returns the levels that fit a place in display order. Topics give way,
// so they do not count.
func (p *Planner) levelsBetween(order []row, at int) (lowest, highest Level) {
	highest = Urgent
	for _, r := range order[:at] {
		if r.topic == nil {
			highest = p.levelOf(r)
		}
	}
	for _, r := range order[at+1:] {
		if r.topic == nil {
			return p.levelOf(r), highest
		}
	}
	return NoLevel, highest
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
