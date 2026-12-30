// Package store keeps the planner in one private SQLite database. Every change
// is one transaction holding the affected records, their history and a receipt.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

type Options struct {
	Dir string
	// Zone is the planning time zone for a new store; an existing store keeps its own.
	Zone string
	Now  func() time.Time
	// BeforeCommit lets tests fail a transaction at the last moment.
	BeforeCommit func() error

	migrations []string
}

type Store struct {
	mu   sync.Mutex
	db   *sql.DB
	lock *os.File
	opt  Options
}

// Open prepares the data directory and database. It refuses, without changing
// anything, a directory that belongs to the Python planner or a source checkout.
func Open(opt Options) (*Store, error) {
	if opt.Now == nil {
		opt.Now = time.Now
	}
	if opt.migrations == nil {
		opt.migrations = migrations
	}
	if err := CheckDataDir(opt.Dir); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Join(opt.Dir, backupDir), 0o700); err != nil {
		return nil, err
	}
	if err := os.Chmod(opt.Dir, 0o700); err != nil {
		return nil, err
	}
	lock, err := lockDir(opt.Dir)
	if err != nil {
		return nil, err
	}
	s := &Store{lock: lock, opt: opt}
	if err := s.recoverAndOpen(); err != nil {
		lock.Close()
		return nil, err
	}
	return s, nil
}

// recoverAndOpen stops at the first failure: opening after a failed recovery
// would create an empty database in the place of the original.
func (s *Store) recoverAndOpen() error {
	if err := s.finishInterruptedRestore(); err != nil {
		return err
	}
	if err := s.removeUnfinishedCopies(); err != nil {
		return err
	}
	return s.openDatabase()
}

func (s *Store) dbPath() string { return filepath.Join(s.opt.Dir, dbFile) }

func (s *Store) openDatabase() error {
	db, err := openDB(s.dbPath())
	if err != nil {
		return err
	}
	s.db = db
	if err := s.prepare(); err != nil {
		db.Close()
		return err
	}
	return nil
}

func (s *Store) prepare() error {
	version, err := checkIdentity(s.db, s.opt.migrations)
	if err != nil {
		return err
	}
	if version > 0 && version < len(s.opt.migrations) {
		if _, err := s.backup(KindMigration); err != nil {
			return fmt.Errorf("backup before migration: %w", err)
		}
	}
	if err := migrate(s.db, version, s.opt.migrations); err != nil {
		return err
	}
	if err := os.Chmod(s.dbPath(), 0o600); err != nil {
		return err
	}
	return s.initialize()
}

// initialize writes the first settings. It looks for them rather than at the
// schema version, because a first start can stop between the two.
func (s *Store) initialize() error {
	var found bool
	if err := s.db.QueryRow("SELECT EXISTS (SELECT 1 FROM meta WHERE key='settings')").Scan(&found); err != nil || found {
		return err
	}
	if _, err := planner.LoadZone(s.opt.Zone); err != nil {
		return fmt.Errorf("planning time zone %q: %w", s.opt.Zone, err)
	}
	settings, err := json.Marshal(planner.DefaultSettings(s.opt.Zone))
	if err != nil {
		return err
	}
	_, err = s.db.Exec("INSERT INTO meta VALUES ('settings', ?)", string(settings))
	return err
}

func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return errors.Join(s.db.Close(), s.lock.Close())
}

func newID() string { return uuid.Must(uuid.NewV7()).String() }

// Ack confirms a saved action. It carries no task content, so a late retry
// cannot reveal erased data.
type Ack struct {
	ID        string `json:"id"`
	SubjectID string `json:"subjectId,omitempty"`
	// Changed holds each record this action gave a new revision, so its sender can
	// follow with another action. A duplicate has none: others may have changed
	// them since.
	Changed   map[string]RevChange `json:"changed,omitempty"`
	Duplicate bool                 `json:"duplicate"`
}

type RevChange struct {
	From int64 `json:"from"`
	To   int64 `json:"to"`
}

func (s *Store) planner(tx *sql.Tx) (*planner.Planner, error) {
	state, err := loadState(tx)
	if err != nil {
		return nil, err
	}
	loc, err := planner.LoadZone(state.Settings.TimeZone)
	if err != nil {
		return nil, err
	}
	return planner.New(state, s.opt.Now(), loc, newID), nil
}

// transact loads the state, processes elapsed time, runs work, and commits
// everything together. A nil work only reconciles.
func (s *Store) transact(work func(*sql.Tx, *planner.Planner) error) error {
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	p, err := s.planner(tx)
	if err != nil {
		return err
	}
	before, lastDate := takeSnapshot(p.State), p.State.LastDate
	p.Reconcile()
	if work != nil {
		if err := work(tx, p); err != nil {
			return err
		}
	} else if len(p.Events) == 0 && p.State.LastDate == lastDate {
		return nil
	}
	if err := saveState(tx, before, p.State, s.opt.Now().UTC().Round(0)); err != nil {
		return err
	}
	if err := saveHistory(tx, p); err != nil {
		return err
	}
	if s.opt.BeforeCommit != nil {
		if err := s.opt.BeforeCommit(); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Do applies one owner action exactly once. A repeat of a committed action is
// recognized before revisions are checked.
func (s *Store) Do(c planner.Command) (Ack, error) {
	if len(c.ID) < 8 || len(c.ID) > 100 {
		return Ack{}, &planner.Error{Code: planner.CodeInvalid, Message: "Every action needs a unique ID."}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ack := Ack{ID: c.ID}
	err := s.db.QueryRow("SELECT subject_id FROM receipts WHERE action_id=?", c.ID).Scan(&ack.SubjectID)
	if err == nil {
		ack.Duplicate = true
		return ack, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Ack{}, err
	}
	// Elapsed time commits on its own so refusing the action does not undo it.
	if err := s.transact(nil); err != nil {
		return Ack{}, err
	}
	deleted := false
	var after *planner.State
	var before map[string]int64
	err = s.transact(func(tx *sql.Tx, p *planner.Planner) error {
		after, before = p.State, p.State.Revs()
		subject, err := p.Apply(c)
		if err != nil {
			return err
		}
		ack.SubjectID = subject
		deleted = len(p.Erased) > 0 || len(p.ClearedTasks) > 0 || p.ClearedAll
		_, err = tx.Exec("INSERT INTO receipts VALUES (?,?,?)", c.ID, subject, formatTime(s.opt.Now()))
		return err
	})
	if err != nil {
		return Ack{}, err
	}
	ack.Changed = map[string]RevChange{}
	for id, rev := range after.Revs() {
		if from := before[id]; from != 0 && from != rev {
			ack.Changed[id] = RevChange{from, rev}
		}
	}
	if deleted {
		// The write-ahead log can still hold the deleted content, so empty it. The
		// action is already saved; a failure here only delays that to the next checkpoint.
		_, _ = s.db.Exec("PRAGMA wal_checkpoint(TRUNCATE)")
	}
	return ack, nil
}

// read reconciles, then runs a query against the current state.
func (s *Store) read(fn func(*sql.Tx, *planner.Planner) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.transact(nil); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	p, err := s.planner(tx)
	if err != nil {
		return err
	}
	p.IndexForReading()
	return fn(tx, p)
}

func (s *Store) Board() (planner.Board, error) {
	var b planner.Board
	err := s.read(func(tx *sql.Tx, p *planner.Planner) error {
		b = p.Board()
		for i := range b.Cards {
			if err := addNotes(tx, p, &b.Cards[i]); err != nil {
				return err
			}
		}
		return nil
	})
	return b, err
}

func (s *Store) Card(c planner.Card) (planner.CardView, error) {
	var v planner.CardView
	err := s.read(func(tx *sql.Tx, p *planner.Planner) error {
		v = p.CardView(c)
		return addNotes(tx, p, &v)
	})
	return v, err
}

// addNotes lists tasks that were moved off a card and still exist elsewhere.
func addNotes(tx *sql.Tx, p *planner.Planner, v *planner.CardView) error {
	rows, err := tx.Query(`SELECT subject_id, to_card, source FROM events WHERE seq IN (
		SELECT max(seq) FROM events WHERE from_card=? AND action IN ('moved','deferred','deadline_moved')
		AND NOT EXISTS (SELECT 1 FROM events undo WHERE undo.subject_id=events.subject_id
			AND undo.action='move_undone' AND json_extract(undo.data, '$.undoes')=events.action_id)
		GROUP BY subject_id) ORDER BY seq`, v.Card.String())
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, to string
		var n planner.Note
		if err := rows.Scan(&id, &to, &n.Source); err != nil {
			return err
		}
		t := p.State.Tasks[id]
		if t == nil || t.Archived || t.Card == v.Card {
			continue
		}
		// Someday never ends, so its notes would pile up without this.
		if v.Card.Kind == planner.Someday && t.Done {
			continue
		}
		n.TaskID, n.Text, n.To, n.Status, n.Now = id, t.Text, planner.ParseCard(to), p.View(t).Status, t.Card
		v.Notes = append(v.Notes, n)
	}
	return rows.Err()
}

type TaskDetail struct {
	Task    planner.TaskView `json:"task"`
	History []planner.Event  `json:"history"`
	// BackupsUntil is when the last managed backup expires, if there is one. Until
	// then a deleted task can survive in a backup.
	BackupsUntil *time.Time `json:"backupsUntil,omitempty"`
}

func (s *Store) Task(id string) (TaskDetail, error) {
	var d TaskDetail
	err := s.read(func(tx *sql.Tx, p *planner.Planner) error {
		t := p.State.Tasks[id]
		if t == nil {
			return &planner.Error{Code: planner.CodeNotFound, Message: "That task no longer exists."}
		}
		d.Task = p.View(t)
		var err error
		d.History, err = loadEvents(tx, "WHERE subject_id=?", id)
		return err
	})
	if err != nil {
		return d, err
	}
	backups, err := s.Backups()
	if len(backups) > 0 {
		d.BackupsUntil = &backups[0].ExpiresAt
	}
	return d, err
}

func loadEvents(tx *sql.Tx, where string, args ...any) ([]planner.Event, error) {
	out := []planner.Event{}
	rows, err := tx.Query(`SELECT seq, subject_id, subject_type, other_id, action_id, at, planning_date, action,
		source, from_card, to_card, data FROM events `+where+" ORDER BY seq", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var e planner.Event
		var at, data string
		if err := rows.Scan(&e.Seq, &e.SubjectID, &e.SubjectType, &e.OtherID, &e.ActionID, &at, &e.PlanningDate,
			&e.Action, &e.Source, &e.From, &e.To, &data); err != nil {
			return nil, err
		}
		if e.At, err = parseTime(at); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(data), &e.Data); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (s *Store) tasks(keep func(*planner.Task) bool) ([]planner.TaskView, error) {
	var out []planner.TaskView
	err := s.read(func(_ *sql.Tx, p *planner.Planner) error {
		out = p.Tasks(keep)
		return nil
	})
	return out, err
}

func (s *Store) OpenTasks() ([]planner.TaskView, error) {
	return s.tasks((*planner.Task).Open)
}

func (s *Store) Archive() ([]planner.TaskView, error) {
	return s.tasks(func(t *planner.Task) bool { return t.Archived })
}

type People struct {
	Birthdays []planner.BirthdayView `json:"birthdays"`
	Contacts  []planner.ContactView  `json:"contacts"`
}

func (s *Store) People() (People, error) {
	var out People
	err := s.read(func(_ *sql.Tx, p *planner.Planner) error {
		out = People{p.Birthdays(), p.Contacts()}
		return nil
	})
	return out, err
}

// LegacyRecord is one original record kept from an imported planner.
type LegacyRecord struct {
	RecordID string          `json:"recordId"`
	Kind     string          `json:"kind"`
	Payload  json.RawMessage `json:"payload"`
}

// Export is a complete, readable copy of the owner's records.
type Export struct {
	Format     string                        `json:"format"`
	ExportedAt time.Time                     `json:"exportedAt"`
	Settings   planner.Settings              `json:"settings"`
	Tasks      map[string]*planner.Task      `json:"tasks"`
	Links      map[string]*planner.Link      `json:"links"`
	Conditions map[string]*planner.Condition `json:"conditions"`
	Birthdays  map[string]*planner.Birthday  `json:"birthdays"`
	Contacts   map[string]*planner.Contact   `json:"contacts"`
	History    []planner.Event               `json:"history"`
	Legacy     []LegacyRecord                `json:"importedOriginals"`
}

func (s *Store) Export() (Export, error) {
	var out Export
	err := s.read(func(tx *sql.Tx, p *planner.Planner) error {
		st := p.State
		history, err := loadEvents(tx, "")
		if err != nil {
			return err
		}
		out = Export{"horizon-v1", s.opt.Now().UTC(), st.Settings, st.Tasks, st.Links, st.Conditions,
			st.Birthdays, st.Contacts, history, []LegacyRecord{}}
		return each(tx, "SELECT record_id, kind, payload FROM legacy_records ORDER BY record_id", func(r *sql.Rows) error {
			var l LegacyRecord
			var payload string
			if err := r.Scan(&l.RecordID, &l.Kind, &payload); err != nil {
				return err
			}
			l.Payload = json.RawMessage(payload)
			out.Legacy = append(out.Legacy, l)
			return nil
		})
	})
	return out, err
}

// DataInfo describes what clearing history or restoring would affect.
type DataInfo struct {
	Tasks   int      `json:"tasks"`
	Events  int      `json:"events"`
	Backups []Backup `json:"backups"`
}

func (s *Store) DataInfo() (DataInfo, error) {
	var d DataInfo
	err := s.read(func(tx *sql.Tx, p *planner.Planner) error {
		d.Tasks = len(p.State.Tasks)
		return tx.QueryRow("SELECT count(*) FROM events").Scan(&d.Events)
	})
	if err != nil {
		return d, err
	}
	d.Backups, err = s.Backups()
	return d, err
}
