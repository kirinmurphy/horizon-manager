package store

import (
	"cmp"
	"database/sql"
	"slices"
	"strconv"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

// gatherLinkedTasks is a schema step. It makes an ordinary task of each thing
// outside Horizon that a task still waits for, and puts tasks that wait for each
// other in one topic. As in convertCards, its table and value names are written
// out here.
func gatherLinkedTasks(tx *sql.Tx, now time.Time) error {
	seq, err := revSeq(tx)
	if err != nil {
		return err
	}
	last, err := getMeta(tx, "last_date")
	if err != nil {
		return err
	}
	now = now.UTC().Round(0)
	g := &gathering{tx: tx, now: now, rev: seq, today: planner.Date(cmp.Or(last, string(planner.DateOf(now))))}
	for _, step := range []func() error{g.outsideWaits, g.topics} {
		if err := step(); err != nil {
			return err
		}
	}
	if g.rev != seq {
		if err := setMeta(tx, "rev_seq", strconv.FormatInt(g.rev, 10)); err != nil {
			return err
		}
	}
	_, err = tx.Exec("DROP TABLE conditions")
	return err
}

type gathering struct {
	tx    *sql.Tx
	now   time.Time
	rev   int64
	today planner.Date
}

func (g *gathering) nextRev() int64 { g.rev++; return g.rev }

func (g *gathering) record(id, kind, action, from, to string) error {
	_, err := g.tx.Exec(`INSERT INTO events (subject_id, subject_type, other_id, action_id, at, planning_date,
		action, source, from_home, to_home, data) VALUES (?,?,'','',?,?,?,'rule',?,?,'null')`,
		id, kind, formatTime(g.now), g.today, action, from, to)
	return err
}

// end is the next free place in a list or topic.
func (g *gathering) end(kind, topicID string) (int, error) {
	var end int
	err := g.tx.QueryRow(`SELECT coalesce(max(position), -1) + 1 FROM (
		SELECT position FROM tasks WHERE home_kind=?1 AND coalesce(topic_id, '')=?2
		UNION ALL SELECT position FROM topics WHERE list=?1)`, kind, topicID).Scan(&end)
	return end, err
}

// outsideWaits turns each thing a task still waits for into a task before it, due
// on the day of its check-in. A finished or removed task keeps it as a note.
func (g *gathering) outsideWaits() error {
	type wait struct {
		id, taskID, text, due, home, topicID string
		open                                 bool
	}
	var waits []wait
	if err := each(g.tx, `SELECT c.id, c.task_id, c.text, c.checkin_on, t.home_kind, coalesce(t.topic_id, ''), NOT t.done AND NOT t.archived
		FROM conditions c JOIN tasks t ON t.id = c.task_id WHERE NOT c.resolved ORDER BY c.id`, func(r *sql.Rows) error {
		var w wait
		err := r.Scan(&w.id, &w.taskID, &w.text, &w.due, &w.home, &w.topicID, &w.open)
		waits = append(waits, w)
		return err
	}); err != nil {
		return err
	}
	for _, w := range waits {
		if _, err := g.tx.Exec("UPDATE tasks SET rev=? WHERE id=?", g.nextRev(), w.taskID); err != nil {
			return err
		}
		if !w.open {
			if _, err := g.tx.Exec(`UPDATE tasks SET note = CASE note WHEN '' THEN '' ELSE note || char(10) END || 'Waited for ' || ? WHERE id=?`,
				w.text, w.taskID); err != nil {
				return err
			}
			continue
		}
		end, err := g.end(w.home, w.topicID)
		if err != nil {
			return err
		}
		id, at := NewID(), formatTime(g.now)
		if _, err := g.tx.Exec(`INSERT INTO tasks (id, text, note, grp, icon, warn, home_kind, topic_id, position, in_now, now_position,
			numbered, circled, deadline, deadline_time, done, completed_at, completed_on, archived, archived_at, archived_by,
			created_at, updated_at, rev, before_move)
			VALUES (?,?,'','','',0,?,nullif(?, ''),?,0,0,0,0,?,'',0,'','',0,'','',?,?,?,'')`,
			id, "Get "+w.text, w.home, w.topicID, end, w.due, at, at, g.nextRev()); err != nil {
			return err
		}
		if _, err := g.tx.Exec(`INSERT INTO links (id, task_id, prereq_id, delay_kind, delay_n, ends_at, ask_on, released, detached_by, created_by)
			VALUES (?,?,?,'',0,'','',0,'','')`, NewID(), w.taskID, id); err != nil {
			return err
		}
		home := w.home
		if w.topicID != "" {
			home += ":" + w.topicID
		}
		if err := g.record(id, "task", "created", "", home); err != nil {
			return err
		}
	}
	return nil
}

type linkedTask struct {
	id, text, home, topicID string
	position                int
	inNow                   bool
	nowPosition             int
	before, after           []*linkedTask
}

// stepsBefore is the longest chain of tasks that must be done before this one.
func (t *linkedTask) stepsBefore() int {
	n := 0
	for _, b := range t.before {
		n = max(n, b.stepsBefore()+1)
	}
	return n
}

// topics puts single tasks that wait for each other in one topic: that of a task
// they are linked to, or a new one named after the last of them.
func (g *gathering) topics() error {
	byID := map[string]*linkedTask{}
	var all []*linkedTask
	if err := each(g.tx, `SELECT id, text, home_kind, coalesce(topic_id, ''), position, in_now, now_position FROM tasks
		WHERE NOT archived ORDER BY home_kind DESC, position, id`, func(r *sql.Rows) error {
		t := &linkedTask{}
		err := r.Scan(&t.id, &t.text, &t.home, &t.topicID, &t.position, &t.inNow, &t.nowPosition)
		byID[t.id] = t
		all = append(all, t)
		return err
	}); err != nil {
		return err
	}
	if err := each(g.tx, `SELECT l.task_id, l.prereq_id FROM links l JOIN tasks t ON t.id = l.task_id
		WHERE l.detached_by='' AND NOT l.released AND NOT t.done ORDER BY l.id`, func(r *sql.Rows) error {
		var after, before string
		err := r.Scan(&after, &before)
		if a, b := byID[after], byID[before]; a != nil && b != nil {
			a.before, b.after = append(a.before, b), append(b.after, a)
		}
		return err
	}); err != nil {
		return err
	}
	seen := map[*linkedTask]bool{}
	for _, t := range all {
		if t.topicID != "" || seen[t] || len(t.before)+len(t.after) == 0 {
			continue
		}
		// The single tasks around this one, and the first topic next to any of them.
		group, topicID := []*linkedTask{t}, ""
		seen[t] = true
		for i := 0; i < len(group); i++ {
			for _, other := range slices.Concat(group[i].before, group[i].after) {
				if other.topicID != "" {
					topicID = cmp.Or(topicID, other.topicID)
				} else if !seen[other] {
					seen[other] = true
					group = append(group, other)
				}
			}
		}
		// What has to be done first comes first.
		slices.SortStableFunc(group, func(a, b *linkedTask) int { return a.stepsBefore() - b.stepsBefore() })
		if err := g.join(group, topicID); err != nil {
			return err
		}
	}
	return nil
}

func (g *gathering) join(group []*linkedTask, topicID string) error {
	if topicID != "" {
		var archived bool
		if err := g.tx.QueryRow("SELECT archived FROM topics WHERE id=?", topicID).Scan(&archived); err != nil {
			return err
		}
		if archived {
			topicID = ""
		}
	}
	if topicID == "" && len(group) == 1 {
		return nil
	}
	if topicID == "" {
		var err error
		if topicID, err = g.newTopic(group); err != nil {
			return err
		}
	}
	end, err := g.end("topic", topicID)
	if err != nil {
		return err
	}
	for i, t := range group {
		inNow, nowPosition := t.inNow, t.nowPosition
		if t.home == "now" {
			inNow, nowPosition = true, t.position
		}
		if _, err := g.tx.Exec(`UPDATE tasks SET home_kind='topic', topic_id=?, position=?, in_now=?, now_position=?, before_move='', rev=?
			WHERE id=?`, topicID, end+i, inNow, nowPosition, g.nextRev(), t.id); err != nil {
			return err
		}
		if err := g.record(t.id, "task", "joined_topic", t.home, "topic:"+topicID); err != nil {
			return err
		}
	}
	return nil
}

// newTopic makes a topic in the place of the first task of a group. It goes in
// Eventually only when all of them are there.
func (g *gathering) newTopic(group []*linkedTask) (string, error) {
	list := "eventually"
	for _, t := range group {
		if t.home != "eventually" {
			list = "soon"
		}
	}
	position, err := g.end(list, "")
	if err != nil {
		return "", err
	}
	for _, t := range group {
		if t.home == list {
			position = min(position, t.position)
		}
	}
	last := group[0]
	for len(last.after) > 0 {
		last = last.after[0]
	}
	id := NewID()
	if _, err := g.tx.Exec("INSERT INTO topics (id, name, list, position, archived, rev) VALUES (?,?,?,?,0,?)",
		id, last.text, list, position, g.nextRev()); err != nil {
		return "", err
	}
	return id, g.record(id, "topic", "topic_created", "", list)
}
