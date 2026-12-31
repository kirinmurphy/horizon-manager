package store

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"time"

	_ "modernc.org/sqlite"
)

// applicationID marks a SQLite file as Horizon v1's, so no other database is
// ever opened, migrated or restored by mistake.
const applicationID = 0x48525a31 // "HRZ1"

// step brings a database from one schema version to the next: SQL, or a function
// for what SQL cannot do.
type step struct {
	sql string
	run func(tx *sql.Tx, now time.Time) error
}

func (s step) apply(tx *sql.Tx, now time.Time) error {
	if s.run != nil {
		return s.run(tx, now)
	}
	_, err := tx.Exec(s.sql)
	return err
}

// migrations holds one step per schema version. Append; never edit a released step.
var migrations = []step{{sql: `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE tasks (
	id TEXT PRIMARY KEY,
	text TEXT NOT NULL,
	project TEXT NOT NULL,
	grp TEXT NOT NULL,
	icon TEXT NOT NULL,
	warn INTEGER NOT NULL,
	card_kind TEXT NOT NULL,
	card_period TEXT NOT NULL,
	position INTEGER NOT NULL,
	numbered INTEGER NOT NULL,
	circled INTEGER NOT NULL,
	deadline TEXT NOT NULL,
	deadline_time TEXT NOT NULL,
	pinned INTEGER NOT NULL,
	auto_reason TEXT NOT NULL,
	done INTEGER NOT NULL,
	completed_at TEXT NOT NULL,
	completed_on TEXT NOT NULL,
	archived INTEGER NOT NULL,
	archived_at TEXT NOT NULL,
	archived_by TEXT NOT NULL,
	carryovers INTEGER NOT NULL,
	review_pending INTEGER NOT NULL,
	review_seen_on TEXT NOT NULL,
	newly_available INTEGER NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	rev INTEGER NOT NULL
);
CREATE TABLE links (
	id TEXT PRIMARY KEY,
	task_id TEXT NOT NULL REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
	prereq_id TEXT NOT NULL REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
	delay_kind TEXT NOT NULL,
	delay_n INTEGER NOT NULL,
	release_at TEXT NOT NULL,
	released INTEGER NOT NULL,
	detached_by TEXT NOT NULL,
	created_by TEXT NOT NULL
);
CREATE TABLE conditions (
	id TEXT PRIMARY KEY,
	task_id TEXT NOT NULL REFERENCES tasks(id) DEFERRABLE INITIALLY DEFERRED,
	text TEXT NOT NULL,
	resolved INTEGER NOT NULL,
	resolved_at TEXT NOT NULL,
	checkin_on TEXT NOT NULL
);
CREATE TABLE birthdays (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	month INTEGER NOT NULL,
	day INTEGER NOT NULL,
	contacted_for TEXT NOT NULL,
	rev INTEGER NOT NULL
);
CREATE TABLE contacts (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	flagged INTEGER NOT NULL,
	last_contacted TEXT NOT NULL,
	rev INTEGER NOT NULL
);
CREATE TABLE events (
	seq INTEGER PRIMARY KEY AUTOINCREMENT,
	subject_id TEXT NOT NULL,
	subject_type TEXT NOT NULL,
	other_id TEXT NOT NULL,
	action_id TEXT NOT NULL,
	at TEXT NOT NULL,
	planning_date TEXT NOT NULL,
	action TEXT NOT NULL,
	source TEXT NOT NULL,
	from_card TEXT NOT NULL,
	to_card TEXT NOT NULL,
	data TEXT NOT NULL
);
CREATE INDEX events_subject ON events(subject_id, seq);
CREATE INDEX events_from ON events(from_card, action);
-- Receipts recognize retries. They hold no task content and outlive history.
CREATE TABLE receipts (
	action_id TEXT PRIMARY KEY,
	subject_id TEXT NOT NULL,
	at TEXT NOT NULL
);
-- Original rows from an imported planner, kept for recovery.
CREATE TABLE legacy_records (
	record_id TEXT PRIMARY KEY,
	kind TEXT NOT NULL,
	payload TEXT NOT NULL
);
`}, {sql: `
ALTER TABLE contacts ADD COLUMN contacted_before TEXT NOT NULL DEFAULT '';
`}, {sql: `
ALTER TABLE contacts ADD COLUMN flagged_before INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN before_move TEXT NOT NULL DEFAULT '';
`}, {sql: `
ALTER TABLE tasks ADD COLUMN note TEXT NOT NULL DEFAULT '';
`}, {run: convertCards}, {run: nameAnnualEvents}, {run: gatherLinkedTasks}, {sql: `
ALTER TABLE tasks RENAME COLUMN circled TO level;
ALTER TABLE topics ADD COLUMN level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE annual ADD COLUMN now_position INTEGER NOT NULL DEFAULT 0;
ALTER TABLE annual ADD COLUMN placed_for TEXT NOT NULL DEFAULT '';
`}}

func openDB(path string) (*sql.DB, error) {
	q := url.Values{"_txlock": {"immediate"}, "_pragma": {
		"busy_timeout(5000)", "journal_mode(WAL)", "synchronous(FULL)", "foreign_keys(1)",
		// Overwrite deleted content so erased text does not linger in free pages.
		"secure_delete(1)",
	}}
	escaped := (&url.URL{Path: path}).EscapedPath()
	db, err := sql.Open("sqlite", "file:"+escaped+"?"+q.Encode())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

func pragmaInt(db *sql.DB, name string) (int, error) {
	var n int
	err := db.QueryRow("PRAGMA " + name).Scan(&n)
	return n, err
}

// checkIdentity confirms db is a Horizon v1 database this build can read, and
// returns its schema version (0 for a new file).
func checkIdentity(db *sql.DB, steps []step) (int, error) {
	var tables int
	if err := db.QueryRow("SELECT count(*) FROM sqlite_schema").Scan(&tables); err != nil {
		return 0, fmt.Errorf("not a readable SQLite database: %w", err)
	}
	version, err := pragmaInt(db, "user_version")
	if err != nil {
		return 0, err
	}
	id, err := pragmaInt(db, "application_id")
	if err != nil {
		return 0, err
	}
	if tables == 0 && version == 0 {
		return 0, nil
	}
	if id != applicationID {
		return 0, fmt.Errorf("this is not a Horizon v1 database")
	}
	if version > len(steps) {
		return 0, fmt.Errorf("the database uses schema %d, newer than this build's %d", version, len(steps))
	}
	return version, nil
}

// migrate brings db to the latest schema in one transaction. now is the time that
// steps record in history.
func migrate(db *sql.DB, version int, steps []step, now time.Time) error {
	if version == len(steps) {
		return nil
	}
	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for i := version; i < len(steps); i++ {
		if err := steps[i].apply(tx, now); err != nil {
			return fmt.Errorf("schema step %d: %w", i+1, err)
		}
	}
	mark := fmt.Sprintf("PRAGMA application_id=%d; PRAGMA user_version=%d", applicationID, len(steps))
	if _, err := tx.Exec(mark); err != nil {
		return err
	}
	return tx.Commit()
}

func checkIntegrity(db *sql.DB) error {
	var result string
	if err := db.QueryRow("PRAGMA integrity_check").Scan(&result); err != nil {
		return err
	}
	if result != "ok" {
		return fmt.Errorf("integrity check failed: %s", result)
	}
	// The check above does not notice a record that refers to a missing one.
	var dangling int
	if err := db.QueryRow("SELECT count(*) FROM pragma_foreign_key_check").Scan(&dangling); err != nil {
		return err
	}
	if dangling > 0 {
		return fmt.Errorf("integrity check failed: %d records refer to missing ones", dangling)
	}
	return nil
}
