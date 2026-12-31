package store

import (
	"cmp"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

// convertCards is a released schema step. It turns the dated cards, projects and
// birthdays of earlier versions into lists, topics and yearly dates. Its table
// and value names are written out here, so that later changes to the planner
// cannot change what it does.
func convertCards(tx *sql.Tx, now time.Time) error {
	if _, err := tx.Exec(`
CREATE TABLE topics (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	list TEXT NOT NULL,
	position INTEGER NOT NULL,
	archived INTEGER NOT NULL,
	rev INTEGER NOT NULL
);
CREATE TABLE annual (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	kind TEXT NOT NULL,
	month INTEGER NOT NULL,
	day INTEGER NOT NULL,
	notice_days INTEGER,
	settled_for TEXT NOT NULL,
	settled_on TEXT NOT NULL,
	rev INTEGER NOT NULL
);
ALTER TABLE tasks ADD COLUMN home_kind TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN topic_id TEXT REFERENCES topics(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE tasks ADD COLUMN in_now INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tasks ADD COLUMN now_position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE links ADD COLUMN ask_on TEXT NOT NULL DEFAULT '';
ALTER TABLE links RENAME COLUMN release_at TO ends_at;
UPDATE links SET ends_at = '' WHERE delay_kind = '';
DROP INDEX events_from;
ALTER TABLE events RENAME COLUMN from_card TO from_home;
ALTER TABLE events RENAME COLUMN to_card TO to_home;
`); err != nil {
		return err
	}
	seq, err := revSeq(tx)
	if err != nil {
		return err
	}
	c := &conversion{tx: tx, now: now.UTC().Round(0), rev: seq, ends: map[string]int{}}
	for _, convert := range []func() error{c.settings, c.tasks, c.birthdays} {
		if err := convert(); err != nil {
			return err
		}
	}
	if err := setMeta(tx, "rev_seq", strconv.FormatInt(c.rev, 10)); err != nil {
		return err
	}
	_, err = tx.Exec(`
DROP TABLE birthdays;
ALTER TABLE tasks DROP COLUMN project;
ALTER TABLE tasks DROP COLUMN card_kind;
ALTER TABLE tasks DROP COLUMN card_period;
ALTER TABLE tasks DROP COLUMN pinned;
ALTER TABLE tasks DROP COLUMN auto_reason;
ALTER TABLE tasks DROP COLUMN carryovers;
ALTER TABLE tasks DROP COLUMN review_pending;
ALTER TABLE tasks DROP COLUMN review_seen_on;
ALTER TABLE tasks DROP COLUMN newly_available;
`)
	return err
}

type conversion struct {
	tx  *sql.Tx
	now time.Time
	rev int64
	// today is the latest day that the older version processed.
	today planner.Date
	// ends holds the next free place in each list and topic.
	ends map[string]int
}

// place takes the next free place in a list or topic.
func (c *conversion) place(home string) int { c.ends[home]++; return c.ends[home] - 1 }

func (c *conversion) nextRev() int64 { c.rev++; return c.rev }

// settings reads the planning day and rewrites the settings. A new planner has
// neither yet.
func (c *conversion) settings() error {
	raw, err := getMeta(c.tx, "settings")
	if err != nil {
		return err
	}
	old := struct {
		TimeZone     string `json:"timeZone"`
		WeekDays     int    `json:"weekDays"`
		BirthdayLead int    `json:"birthdayLead"`
	}{TimeZone: "UTC"}
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &old); err != nil {
			return fmt.Errorf("stored settings: %w", err)
		}
		converted, err := json.Marshal(map[string]any{"timeZone": old.TimeZone, "dueSoonDays": old.WeekDays,
			"gapDays": 3, "annualNotice": old.BirthdayLead})
		if err != nil {
			return err
		}
		if err := setMeta(c.tx, "settings", string(converted)); err != nil {
			return err
		}
	}
	last, err := getMeta(c.tx, "last_date")
	if err != nil {
		return err
	}
	c.today = planner.Date(last)
	if last == "" {
		loc, err := time.LoadLocation(old.TimeZone)
		if err != nil {
			return err
		}
		c.today = planner.DateOf(c.now.In(loc))
	}
	return nil
}

type cardTask struct {
	id, project, kind string
	period            planner.Date
	position          int
	deadline          planner.Date
	open, waiting     bool

	list string // where its card leads: now, soon or eventually
	rank int    // the order of cards of different kinds
}

func (t *cardTask) card() string {
	if t.kind == "someday" {
		return t.kind
	}
	return t.kind + ":" + string(t.period)
}

// follow finds the list a task's card leads to. Cards that lead to Now rank
// before those that lead to Soon.
func (t *cardTask) follow(today planner.Date) {
	weekday := today.StartIn(time.UTC).Weekday()
	monday := today.AddDays(-(int(weekday) + 6) % 7)
	soonest := max(today.AddDays(1), monday.AddDays(6))
	switch {
	case t.kind == "someday":
		t.list, t.rank = "eventually", 8
	case t.kind == "day" && t.period <= today:
		t.list, t.rank = "now", 0
	case t.kind == "day" && t.period <= soonest:
		t.list, t.rank = "now", 1
	case t.kind == "week" && t.period <= monday:
		t.list, t.rank = "now", 2
	case t.kind == "month" && t.period < today[:8]+"01":
		t.list, t.rank = "now", 3
	case t.kind == "day":
		t.list, t.rank = "soon", 4
	case t.kind == "week":
		t.list, t.rank = "soon", 5
	default:
		t.list, t.rank = "soon", 6
	}
}

func (c *conversion) cardTasks() ([]*cardTask, error) {
	var out []*cardTask
	err := each(c.tx, `SELECT id, trim(project), card_kind, card_period, position, deadline, NOT done AND NOT archived,
		EXISTS (SELECT 1 FROM links WHERE task_id=tasks.id AND detached_by='' AND NOT released)
		OR EXISTS (SELECT 1 FROM conditions WHERE task_id=tasks.id AND NOT resolved) FROM tasks`,
		func(r *sql.Rows) error {
			t := &cardTask{}
			out = append(out, t)
			return r.Scan(&t.id, &t.project, &t.kind, &t.period, &t.position, &t.deadline, &t.open, &t.waiting)
		})
	for _, t := range out {
		t.follow(c.today)
	}
	slices.SortFunc(out, func(a, b *cardTask) int {
		return cmp.Or(cmp.Compare(a.rank, b.rank), cmp.Compare(a.period, b.period),
			cmp.Compare(a.position, b.position), cmp.Compare(a.id, b.id))
	})
	return out, err
}

type projectTopic struct {
	id, name string
	list     string
	open     bool
}

// topicNamed finds a project's topic, ignoring case in any alphabet.
func topicNamed(topics []*projectTopic, name string) *projectTopic {
	for _, t := range topics {
		if strings.EqualFold(t.name, name) {
			return t
		}
	}
	return nil
}

// topics makes one topic of each project name, spelled as its first open task
// spells it.
func (c *conversion) topics(tasks []*cardTask) ([]*projectTopic, error) {
	var topics []*projectTopic
	for _, t := range tasks {
		if t.project == "" {
			continue
		}
		topic := topicNamed(topics, t.project)
		if topic == nil {
			topic = &projectTopic{id: NewID(), name: t.project, list: "soon"}
			topics = append(topics, topic)
		}
		if !t.open {
			continue
		}
		if !topic.open {
			topic.open, topic.name, topic.list = true, t.project, "eventually"
		}
		if t.list != "eventually" {
			topic.list = "soon"
		}
	}
	// A list's topics go above its tasks, in the one order they share.
	for _, topic := range topics {
		if _, err := c.tx.Exec("INSERT INTO topics (id, name, list, position, archived, rev) VALUES (?,?,?,?,?,?)",
			topic.id, topic.name, topic.list, c.place(topic.list), !topic.open, c.nextRev()); err != nil {
			return nil, err
		}
	}
	return topics, nil
}

func (c *conversion) tasks() error {
	tasks, err := c.cardTasks()
	if err != nil {
		return err
	}
	topics, err := c.topics(tasks)
	if err != nil {
		return err
	}
	for _, t := range tasks {
		list := t.list
		if t.open && t.waiting && list == "now" {
			list = "soon"
		}
		data := map[string]any{}
		if t.open && t.kind == "day" && t.list == "soon" && t.deadline == "" {
			t.deadline = t.period
			data["deadline"] = t.deadline
		}
		home, kind, inNow, nowPosition := list, list, false, 0
		var topicID any
		if topic := topicNamed(topics, t.project); topic != nil {
			home, kind, topicID = "topic:"+topic.id, "topic", topic.id
			if t.open && list == "now" {
				inNow, nowPosition = true, c.place("now")
				data["inNow"] = true
			}
		}
		if _, err := c.tx.Exec(`UPDATE tasks SET home_kind=?, topic_id=?, position=?, in_now=?, now_position=?,
			deadline=?, before_move='', rev=? WHERE id=?`,
			kind, topicID, c.place(home), inNow, nowPosition, t.deadline, c.nextRev(), t.id); err != nil {
			return err
		}
		raw, err := json.Marshal(data)
		if err != nil {
			return err
		}
		if _, err := c.tx.Exec(`INSERT INTO events (subject_id, subject_type, other_id, action_id, at, planning_date,
			action, source, from_home, to_home, data) VALUES (?,'task','','',?,?,'converted','rule',?,?,?)`,
			t.id, formatTime(c.now), c.today, t.card(), home, string(raw)); err != nil {
			return err
		}
	}
	return nil
}

func (c *conversion) birthdays() error {
	var found []string
	if err := each(c.tx, "SELECT id FROM birthdays ORDER BY id", func(r *sql.Rows) error {
		var id string
		err := r.Scan(&id)
		found = append(found, id)
		return err
	}); err != nil {
		return err
	}
	for _, id := range found {
		if _, err := c.tx.Exec(`INSERT INTO annual (id, name, kind, month, day, notice_days, settled_for, settled_on, rev)
			SELECT id, name, 'birthday', month, day, NULL, contacted_for, '', ? FROM birthdays WHERE id=?`, c.nextRev(), id); err != nil {
			return err
		}
	}
	return nil
}

// nameAnnualEvents is a schema step. It puts the type of a yearly date in its
// name, which then says all there is to say, such as "Sam Birthday". Each gets a
// new revision, so that an open page cannot put the old name back unseen.
func nameAnnualEvents(tx *sql.Tx, _ time.Time) error {
	seq, err := revSeq(tx)
	if err != nil {
		return err
	}
	var found []string
	if err := each(tx, "SELECT id FROM annual ORDER BY id", func(r *sql.Rows) error {
		var id string
		err := r.Scan(&id)
		found = append(found, id)
		return err
	}); err != nil {
		return err
	}
	for _, id := range found {
		seq++
		if _, err := tx.Exec(`UPDATE annual SET rev = ?, name = CASE
			WHEN kind = 'birthday' AND name NOT LIKE '%birthday%' THEN name || ' Birthday'
			WHEN kind = 'anniversary' AND name NOT LIKE '%anniversary%' THEN name || ' Anniversary'
			ELSE name END WHERE id = ?`, seq, id); err != nil {
			return err
		}
	}
	if len(found) > 0 {
		if err := setMeta(tx, "rev_seq", strconv.FormatInt(seq, 10)); err != nil {
			return err
		}
	}
	_, err = tx.Exec("ALTER TABLE annual DROP COLUMN kind")
	return err
}
