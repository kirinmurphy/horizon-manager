package store

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

// HasPlanner reports whether dir already holds a v1 store or part of one: log
// files, which SQLite would replay over a new database, or the original that an
// interrupted restore set aside, which the next start would delete.
func HasPlanner(dir string) bool {
	return anyExists(filepath.Join(dir, dbFile), "", "-wal", "-shm", ".previous")
}

func anyExists(path string, suffixes ...string) bool {
	for _, suffix := range suffixes {
		if _, err := os.Lstat(path + suffix); err == nil {
			return true
		}
	}
	return false
}

// OpenReadOnly opens another program's SQLite file without changing it.
func OpenReadOnly(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", "file:"+(&url.URL{Path: path}).EscapedPath()+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

// Claim holds an unused directory while it is filled with a new planner, so that
// nothing else can start or fill one there meanwhile.
type Claim struct {
	dir  string
	lock *os.File
}

func (c *Claim) Close() error { return c.lock.Close() }

// ClaimUnused claims dir, and makes it private before any data arrives.
func ClaimUnused(dir string) (*Claim, error) {
	taken := fmt.Errorf("%s already holds a planner, or part of one; use an unused directory", dir)
	if HasPlanner(dir) {
		return nil, taken
	}
	if err := os.MkdirAll(filepath.Join(dir, backupDir), 0o700); err != nil {
		return nil, err
	}
	if err := os.Chmod(dir, 0o700); err != nil {
		return nil, err
	}
	lock, err := lockDir(dir)
	if err != nil {
		return nil, err
	}
	if HasPlanner(dir) {
		lock.Close()
		return nil, taken
	}
	return &Claim{dir, lock}, nil
}

// CreateImported builds a new store from records another planner held. The store
// becomes active only after check accepts what was read back from disk; until
// then the directory has no planner to open.
func (c *Claim) CreateImported(state *planner.State, events []planner.Event, originals []LegacyRecord,
	now time.Time, check func(*planner.State) error) (err error) {
	pending := filepath.Join(c.dir, dbFile+".importing")
	removeDB(pending)
	defer func() {
		if err != nil {
			removeDB(pending)
		}
	}()
	db, err := openDB(pending)
	if err != nil {
		return err
	}
	err = fillImported(db, state, events, originals, now, check)
	if err = errors.Join(err, db.Close()); err != nil {
		return err
	}
	if err := os.Chmod(pending, 0o600); err != nil {
		return err
	}
	return os.Rename(pending, filepath.Join(c.dir, dbFile))
}

func fillImported(db *sql.DB, state *planner.State, events []planner.Event, originals []LegacyRecord,
	now time.Time, check func(*planner.State) error) error {
	if err := migrate(db, 0, migrations, now); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := saveState(tx, snapshot{}, state, now.UTC().Round(0)); err != nil {
		return err
	}
	for _, e := range events {
		if err := writeEvent(tx, e); err != nil {
			return err
		}
	}
	for _, r := range originals {
		if _, err := tx.Exec("INSERT INTO legacy_records VALUES (?,?,?)", r.RecordID, r.Kind, string(r.Payload)); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	if err := checkIntegrity(db); err != nil {
		return err
	}
	read, err := db.Begin()
	if err != nil {
		return err
	}
	defer read.Rollback()
	saved, err := loadState(read)
	if err != nil {
		return err
	}
	return check(saved)
}
