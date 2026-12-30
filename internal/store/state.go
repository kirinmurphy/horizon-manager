package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

func formatTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339Nano)
}

func parseTime(s string) (time.Time, error) {
	if s == "" {
		return time.Time{}, nil
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	return t.UTC(), err
}

func getMeta(tx *sql.Tx, key string) (string, error) {
	var v string
	err := tx.QueryRow("SELECT value FROM meta WHERE key=?", key).Scan(&v)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return v, err
}

func setMeta(tx *sql.Tx, key, value string) error {
	_, err := tx.Exec("INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, value)
	return err
}

func each(tx *sql.Tx, query string, scan func(*sql.Rows) error) error {
	rows, err := tx.Query(query)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := scan(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

func loadState(tx *sql.Tx) (*planner.State, error) {
	s := planner.NewState(planner.Settings{})
	raw, err := getMeta(tx, "settings")
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(raw), &s.Settings); err != nil {
		return nil, fmt.Errorf("stored settings: %w", err)
	}
	last, err := getMeta(tx, "last_date")
	if err != nil {
		return nil, err
	}
	s.LastDate = planner.Date(last)
	for _, load := range []func(*sql.Tx, *planner.State) error{
		loadTopics, loadTasks, loadLinks, loadConditions, loadAnnual, loadContacts,
	} {
		if err := load(tx, s); err != nil {
			return nil, err
		}
	}
	return s, nil
}

const taskColumns = `id, text, note, grp, icon, warn, home_kind, topic_id, position, in_now, now_position, numbered,
	circled, deadline, deadline_time, done, completed_at, completed_on, archived, archived_at, archived_by,
	created_at, updated_at, rev, before_move`

func loadTasks(tx *sql.Tx, s *planner.State) error {
	return each(tx, "SELECT "+taskColumns+" FROM tasks", func(r *sql.Rows) error {
		t := &planner.Task{}
		var topic sql.NullString
		var completed, archived, created, updated, beforeMove string
		if err := r.Scan(&t.ID, &t.Text, &t.Note, &t.Group, &t.Icon, &t.Warn, &t.Home.Kind, &topic,
			&t.Position, &t.InNow, &t.NowPosition, &t.Numbered, &t.Circled, &t.Deadline, &t.DeadlineTime,
			&t.Done, &completed, &t.CompletedOn, &t.Archived, &archived, &t.ArchivedBy,
			&created, &updated, &t.Rev, &beforeMove); err != nil {
			return err
		}
		t.Home.TopicID = topic.String
		if beforeMove != "" {
			if err := json.Unmarshal([]byte(beforeMove), &t.BeforeMove); err != nil {
				return err
			}
		}
		for _, f := range []struct {
			to   *time.Time
			from string
		}{{&t.CompletedAt, completed}, {&t.ArchivedAt, archived}, {&t.CreatedAt, created}, {&t.UpdatedAt, updated}} {
			var err error
			if *f.to, err = parseTime(f.from); err != nil {
				return err
			}
		}
		s.Tasks[t.ID] = t
		return nil
	})
}

func loadTopics(tx *sql.Tx, s *planner.State) error {
	return each(tx, "SELECT id, name, list, position, archived, rev FROM topics", func(r *sql.Rows) error {
		t := &planner.Topic{}
		if err := r.Scan(&t.ID, &t.Name, &t.List, &t.Position, &t.Archived, &t.Rev); err != nil {
			return err
		}
		s.Topics[t.ID] = t
		return nil
	})
}

func loadLinks(tx *sql.Tx, s *planner.State) error {
	return each(tx, `SELECT id, task_id, prereq_id, delay_kind, delay_n, ends_at, ask_on, released, detached_by,
		created_by FROM links`, func(r *sql.Rows) error {
		l := &planner.Link{}
		var ends string
		err := r.Scan(&l.ID, &l.TaskID, &l.PrereqID, &l.Delay.Kind, &l.Delay.N, &ends, &l.AskOn, &l.Released,
			&l.DetachedBy, &l.CreatedBy)
		if err != nil {
			return err
		}
		s.Links[l.ID] = l
		l.EndsAt, err = parseTime(ends)
		return err
	})
}

func loadConditions(tx *sql.Tx, s *planner.State) error {
	return each(tx, "SELECT id, task_id, text, resolved, resolved_at, checkin_on FROM conditions", func(r *sql.Rows) error {
		c := &planner.Condition{}
		var resolved string
		err := r.Scan(&c.ID, &c.TaskID, &c.Text, &c.Resolved, &resolved, &c.CheckinOn)
		if err != nil {
			return err
		}
		s.Conditions[c.ID] = c
		c.ResolvedAt, err = parseTime(resolved)
		return err
	})
}

func loadAnnual(tx *sql.Tx, s *planner.State) error {
	return each(tx, `SELECT id, name, kind, month, day, notice_days, settled_for, settled_on, rev
		FROM annual`, func(r *sql.Rows) error {
		a := &planner.Annual{}
		if err := r.Scan(&a.ID, &a.Name, &a.Kind, &a.Month, &a.Day, &a.Notice, &a.SettledFor, &a.SettledOn, &a.Rev); err != nil {
			return err
		}
		s.Annual[a.ID] = a
		return nil
	})
}

func loadContacts(tx *sql.Tx, s *planner.State) error {
	return each(tx, "SELECT id, name, flagged, last_contacted, rev, contacted_before, flagged_before FROM contacts", func(r *sql.Rows) error {
		c := &planner.Contact{}
		if err := r.Scan(&c.ID, &c.Name, &c.Flagged, &c.LastContacted, &c.Rev, &c.ContactedBefore, &c.FlaggedBefore); err != nil {
			return err
		}
		s.Contacts[c.ID] = c
		return nil
	})
}

// snapshot is a value copy of a loaded state, used to write only what changed.
type snapshot struct {
	tasks      map[string]planner.Task
	topics     map[string]planner.Topic
	links      map[string]planner.Link
	conditions map[string]planner.Condition
	annual     map[string]planner.Annual
	contacts   map[string]planner.Contact
}

func copyValues[T any](m map[string]*T) map[string]T {
	out := make(map[string]T, len(m))
	for k, v := range m {
		out[k] = *v
	}
	return out
}

func takeSnapshot(s *planner.State) snapshot {
	return snapshot{copyValues(s.Tasks), copyValues(s.Topics), copyValues(s.Links), copyValues(s.Conditions),
		copyValues(s.Annual), copyValues(s.Contacts)}
}

// diff returns the records to write and the IDs to delete.
func diff[T comparable](before map[string]T, after map[string]*T) (changed []*T, removed []string) {
	for id, v := range after {
		if old, ok := before[id]; !ok || old != *v {
			changed = append(changed, v)
		}
	}
	for id := range before {
		if after[id] == nil {
			removed = append(removed, id)
		}
	}
	return changed, removed
}

// contentOf blanks the fields another device's edit cannot conflict with: order
// (guarded by the list revision) and bookkeeping.
func contentOf(t planner.Task) planner.Task {
	t.Position, t.NowPosition, t.BeforeMove, t.UpdatedAt, t.Rev = 0, 0, nil, time.Time{}, 0
	return t
}

func topicContentOf(t planner.Topic) planner.Topic {
	t.Position, t.Rev = 0, 0
	return t
}

// saveState writes the difference between before and s, giving every task whose
// content, links or conditions changed a new revision. Revisions come from one
// ever-increasing sequence, so a value is never reused.
func saveState(tx *sql.Tx, before snapshot, s *planner.State, now time.Time) error {
	seq, err := revSeq(tx)
	if err != nil {
		return err
	}
	next := func() int64 { seq++; return seq }

	links, removedLinks := diff(before.links, s.Links)
	conditions, removedConditions := diff(before.conditions, s.Conditions)
	touched := map[string]bool{}
	for _, l := range links {
		touched[l.TaskID] = true
	}
	for _, id := range removedLinks {
		touched[before.links[id].TaskID] = true
	}
	for _, c := range conditions {
		touched[c.TaskID] = true
	}
	for _, id := range removedConditions {
		touched[before.conditions[id].TaskID] = true
	}
	for id, t := range s.Tasks {
		old, existed := before.tasks[id]
		if !existed || touched[id] || contentOf(old) != contentOf(*t) {
			t.Rev = next()
			// An imported task arrives with its original time.
			if existed || t.UpdatedAt.IsZero() {
				t.UpdatedAt = now
			}
		}
	}
	for id, t := range s.Topics {
		if old, existed := before.topics[id]; !existed || topicContentOf(old) != topicContentOf(*t) {
			t.Rev = next()
		}
	}
	tasks, removedTasks := diff(before.tasks, s.Tasks)
	topics, removedTopics := diff(before.topics, s.Topics)
	annual, removedAnnual := diff(before.annual, s.Annual)
	contacts, removedContacts := diff(before.contacts, s.Contacts)

	for _, t := range tasks {
		if err := writeTask(tx, t); err != nil {
			return err
		}
	}
	for _, t := range topics {
		if _, err := tx.Exec("INSERT OR REPLACE INTO topics (id, name, list, position, archived, rev) VALUES (?,?,?,?,?,?)",
			t.ID, t.Name, t.List, t.Position, t.Archived, t.Rev); err != nil {
			return err
		}
	}
	for _, l := range links {
		if _, err := tx.Exec(`INSERT OR REPLACE INTO links (id, task_id, prereq_id, delay_kind, delay_n, ends_at, ask_on,
			released, detached_by, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`, l.ID, l.TaskID, l.PrereqID, l.Delay.Kind,
			l.Delay.N, formatTime(l.EndsAt), l.AskOn, l.Released, l.DetachedBy, l.CreatedBy); err != nil {
			return err
		}
	}
	for _, c := range conditions {
		if _, err := tx.Exec("INSERT OR REPLACE INTO conditions VALUES (?,?,?,?,?,?)", c.ID, c.TaskID, c.Text,
			c.Resolved, formatTime(c.ResolvedAt), c.CheckinOn); err != nil {
			return err
		}
	}
	for _, a := range annual {
		a.Rev = next()
		if _, err := tx.Exec(`INSERT OR REPLACE INTO annual (id, name, kind, month, day, notice_days, settled_for,
			settled_on, rev) VALUES (?,?,?,?,?,?,?,?,?)`, a.ID, a.Name, a.Kind, a.Month, a.Day, a.Notice, a.SettledFor,
			a.SettledOn, a.Rev); err != nil {
			return err
		}
	}
	for _, c := range contacts {
		c.Rev = next()
		if _, err := tx.Exec("INSERT OR REPLACE INTO contacts VALUES (?,?,?,?,?,?,?)", c.ID, c.Name, c.Flagged,
			c.LastContacted, c.Rev, c.ContactedBefore, c.FlaggedBefore); err != nil {
			return err
		}
	}
	for table, ids := range map[string][]string{
		"links": removedLinks, "conditions": removedConditions, "tasks": removedTasks,
		"topics": removedTopics, "annual": removedAnnual, "contacts": removedContacts,
	} {
		for _, id := range ids {
			if _, err := tx.Exec("DELETE FROM "+table+" WHERE id=?", id); err != nil {
				return err
			}
		}
	}
	settings, err := json.Marshal(s.Settings)
	if err != nil {
		return err
	}
	for key, value := range map[string]string{
		"settings": string(settings), "last_date": string(s.LastDate), "rev_seq": strconv.FormatInt(seq, 10),
	} {
		if err := setMeta(tx, key, value); err != nil {
			return err
		}
	}
	return nil
}

func writeTask(tx *sql.Tx, t *planner.Task) error {
	beforeMove := ""
	if t.BeforeMove != nil {
		raw, err := json.Marshal(t.BeforeMove)
		if err != nil {
			return err
		}
		beforeMove = string(raw)
	}
	topic := sql.NullString{String: t.Home.TopicID, Valid: t.Home.TopicID != ""}
	_, err := tx.Exec(`INSERT INTO tasks (`+taskColumns+`)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(id) DO UPDATE SET text=excluded.text, note=excluded.note, grp=excluded.grp,
		icon=excluded.icon, warn=excluded.warn, home_kind=excluded.home_kind, topic_id=excluded.topic_id,
		position=excluded.position, in_now=excluded.in_now, now_position=excluded.now_position,
		numbered=excluded.numbered, circled=excluded.circled, deadline=excluded.deadline,
		deadline_time=excluded.deadline_time, done=excluded.done, completed_at=excluded.completed_at,
		completed_on=excluded.completed_on, archived=excluded.archived, archived_at=excluded.archived_at,
		archived_by=excluded.archived_by, updated_at=excluded.updated_at, rev=excluded.rev,
		before_move=excluded.before_move`,
		t.ID, t.Text, t.Note, t.Group, t.Icon, t.Warn, t.Home.Kind, topic, t.Position, t.InNow, t.NowPosition,
		t.Numbered, t.Circled, t.Deadline, t.DeadlineTime, t.Done, formatTime(t.CompletedAt), t.CompletedOn,
		t.Archived, formatTime(t.ArchivedAt), t.ArchivedBy, formatTime(t.CreatedAt), formatTime(t.UpdatedAt),
		t.Rev, beforeMove)
	return err
}

func saveHistory(tx *sql.Tx, p *planner.Planner) error {
	if p.ClearedAll {
		if _, err := tx.Exec("DELETE FROM events"); err != nil {
			return err
		}
	}
	for _, id := range append(append([]string{}, p.ClearedTasks...), p.Erased...) {
		if _, err := tx.Exec("DELETE FROM events WHERE subject_id=?", id); err != nil {
			return err
		}
	}
	erased := map[string]bool{}
	for _, id := range p.Erased {
		erased[id] = true
		if _, err := tx.Exec("UPDATE events SET other_id='' WHERE other_id=?", id); err != nil {
			return err
		}
		// Found by the ID inside it: what record_id holds has changed over time.
		if _, err := tx.Exec("DELETE FROM legacy_records WHERE kind='item' AND payload->>'$.id'=?", id); err != nil {
			return err
		}
	}
	for _, e := range p.Events {
		if erased[e.SubjectID] {
			continue
		}
		if erased[e.OtherID] {
			e.OtherID = ""
		}
		if err := writeEvent(tx, e); err != nil {
			return err
		}
	}
	return nil
}

func writeEvent(tx *sql.Tx, e planner.Event) error {
	data, err := json.Marshal(e.Data)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO events (subject_id, subject_type, other_id, action_id, at, planning_date,
		action, source, from_home, to_home, data) VALUES (?,?,?,?,?,?,?,?,?,?,?)`, e.SubjectID, e.SubjectType,
		e.OtherID, e.ActionID, formatTime(e.At), e.PlanningDate, e.Action, e.Source, e.From, e.To, string(data))
	return err
}
