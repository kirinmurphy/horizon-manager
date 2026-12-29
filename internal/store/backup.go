package store

import (
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

type BackupKind string

const (
	KindDaily      BackupKind = "daily"
	KindManual     BackupKind = "manual"
	KindMigration  BackupKind = "migration"
	KindPreRestore BackupKind = "prerestore"
)

const backupRetention = 30 * 24 * time.Hour

type Backup struct {
	Name      string     `json:"name"`
	Kind      BackupKind `json:"kind"`
	CreatedAt time.Time  `json:"createdAt"`
	ExpiresAt time.Time  `json:"expiresAt"`
	Size      int64      `json:"size"`
}

const (
	partialSuffix  = ".partial"
	incomingSuffix = ".incoming"
)

const backupStamp = "20060102T150405.000Z"

var backupName = regexp.MustCompile(`^horizon-(\d{8}T\d{6}\.\d{3}Z)-(daily|manual|migration|prerestore)\.db$`)

func (s *Store) backupPath(name string) string {
	return filepath.Join(s.opt.Dir, backupDir, name)
}

// SnapshotDB writes a consistent copy of an open database, including changes
// still in its write-ahead log, to a path that must not exist yet.
func SnapshotDB(db *sql.DB, to string) error {
	if _, err := os.Lstat(to); err == nil {
		return fmt.Errorf("%s already exists", to)
	}
	partial := to + partialSuffix
	_ = os.Remove(partial)
	if _, err := db.Exec("VACUUM INTO ?", partial); err != nil {
		_ = os.Remove(partial)
		return err
	}
	if err := os.Chmod(partial, 0o600); err != nil {
		return err
	}
	return os.Rename(partial, to)
}

func (s *Store) backup(kind BackupKind) (Backup, error) {
	at := s.opt.Now().UTC().Truncate(time.Millisecond)
	name := fmt.Sprintf("horizon-%s-%s.db", at.Format(backupStamp), kind)
	if err := SnapshotDB(s.db, s.backupPath(name)); err != nil {
		return Backup{}, err
	}
	info, err := os.Stat(s.backupPath(name))
	if err != nil {
		return Backup{}, err
	}
	return Backup{name, kind, at, at.Add(backupRetention), info.Size()}, nil
}

// BackUp makes an on-demand backup.
func (s *Store) BackUp() (Backup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.backup(KindManual)
}

// Backups lists managed backups, newest first.
func (s *Store) Backups() ([]Backup, error) {
	entries, err := os.ReadDir(filepath.Join(s.opt.Dir, backupDir))
	if err != nil {
		return nil, err
	}
	out := []Backup{}
	for _, e := range entries {
		m := backupName.FindStringSubmatch(e.Name())
		if m == nil {
			continue
		}
		at, err := time.Parse(backupStamp, m[1])
		if err != nil {
			continue
		}
		info, err := e.Info()
		if err != nil {
			return nil, err
		}
		out = append(out, Backup{e.Name(), BackupKind(m[2]), at, at.Add(backupRetention), info.Size()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name > out[j].Name })
	return out, nil
}

// Maintain does the service's periodic work: elapsed time, today's backup and
// expired backups.
func (s *Store) Maintain() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var loc *time.Location
	if err := s.transact(nil); err != nil {
		return err
	}
	err := func() error {
		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		state, err := loadState(tx)
		if err != nil {
			return err
		}
		loc, err = planner.LoadZone(state.Settings.TimeZone)
		return err
	}()
	if err != nil {
		return err
	}
	backups, err := s.Backups()
	if err != nil {
		return err
	}
	now := s.opt.Now()
	haveToday := false
	var failures []error
	for _, b := range backups {
		if !b.ExpiresAt.After(now) {
			failures = append(failures, os.Remove(s.backupPath(b.Name)))
		} else if b.Kind == KindDaily && planner.DateOf(b.CreatedAt.In(loc)) == planner.DateOf(now.In(loc)) {
			haveToday = true
		}
	}
	if !haveToday {
		_, err := s.backup(KindDaily)
		failures = append(failures, err)
	}
	return errors.Join(failures...)
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	return errors.Join(err, out.Sync(), out.Close())
}

func removeDB(path string) {
	for _, suffix := range []string{"", "-wal", "-shm"} {
		_ = os.Remove(path + suffix)
	}
}

// prepareRestore copies a backup to a new path, checks it thoroughly and
// upgrades it. Its records get revisions above minRev so that no screen opened
// before the restore can match one by chance.
func prepareRestore(from, to string, minRev int64, steps []string) (err error) {
	if err := copyFile(from, to); err != nil {
		return err
	}
	db, err := openDB(to)
	if err != nil {
		return err
	}
	defer func() {
		// Closing folds the write-ahead log into the file, so it can be moved alone.
		err = errors.Join(err, db.Close())
		if err != nil {
			removeDB(to)
		}
	}()
	version, err := checkIdentity(db, steps)
	if err != nil {
		return err
	}
	if version == 0 {
		return errors.New("that backup is empty")
	}
	if err := checkIntegrity(db); err != nil {
		return err
	}
	if err := migrate(db, version, steps); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := loadState(tx); err != nil {
		return fmt.Errorf("the backup's records could not be read: %w", err)
	}
	seq, err := revSeq(tx)
	if err != nil {
		return err
	}
	seq = max(seq, minRev) + 1
	for _, table := range []string{"tasks", "birthdays", "contacts"} {
		if _, err := tx.Exec("UPDATE "+table+" SET rev=?", seq); err != nil {
			return err
		}
	}
	if err := setMeta(tx, "rev_seq", strconv.FormatInt(seq, 10)); err != nil {
		return err
	}
	return tx.Commit()
}

func revSeq(tx *sql.Tx) (int64, error) {
	raw, err := getMeta(tx, "rev_seq")
	if err != nil || raw == "" {
		return 0, err
	}
	return strconv.ParseInt(raw, 10, 64)
}

func (s *Store) currentRevSeq() (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	return revSeq(tx)
}

func (s *Store) previousPath() string { return s.dbPath() + ".previous" }

func (s *Store) incomingPath() string { return s.dbPath() + incomingSuffix }

// removeUnfinishedCopies deletes what a stopped backup or restore left behind.
// Those files hold full copies of the data but never expire on their own.
func (s *Store) removeUnfinishedCopies() error {
	removeDB(s.incomingPath())
	partial, err := filepath.Glob(filepath.Join(s.opt.Dir, backupDir, "horizon-*"+partialSuffix+"*"))
	if err != nil {
		return err
	}
	for _, path := range partial {
		err = errors.Join(err, os.Remove(path))
	}
	return err
}

// finishInterruptedRestore settles a restore that stopped partway: it puts the
// original database back if its replacement never arrived, and otherwise drops it.
func (s *Store) finishInterruptedRestore() error {
	if _, err := os.Lstat(s.previousPath()); err != nil {
		return nil
	}
	if _, err := os.Lstat(s.dbPath()); err == nil {
		return os.Remove(s.previousPath())
	}
	return os.Rename(s.previousPath(), s.dbPath())
}

// Restore replaces the live database with a managed backup, after backing up
// the current one. The live store is untouched unless the copy checks out.
func (s *Store) Restore(name string, confirm bool) error {
	if !confirm {
		return &planner.Error{Code: planner.CodeConfirm,
			Message: "Restoring replaces current tasks and history, and can bring back records deleted since that backup."}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	missing := &planner.Error{Code: planner.CodeNotFound, Message: "That backup does not exist."}
	// The pattern also keeps the name from leaving the backup folder.
	if !backupName.MatchString(name) {
		return missing
	}
	if _, err := os.Stat(s.backupPath(name)); err != nil {
		return missing
	}
	rev, err := s.currentRevSeq()
	if err != nil {
		return err
	}
	incoming := s.incomingPath()
	removeDB(incoming)
	if err := prepareRestore(s.backupPath(name), incoming, rev, s.opt.migrations); err != nil {
		return err
	}
	if _, err := s.backup(KindPreRestore); err != nil {
		removeDB(incoming)
		return err
	}
	if err := s.swapIn(incoming); err != nil {
		removeDB(incoming)
		return err
	}
	return nil
}

func (s *Store) swapIn(incoming string) error {
	if err := s.db.Close(); err != nil {
		return errors.Join(err, s.openDatabase())
	}
	// Closing removes the write-ahead log unless another program has the file
	// open. SQLite would replay a log left here over the restored copy.
	if anyExists(s.dbPath(), "-wal", "-shm") {
		inUse := &planner.Error{Code: planner.CodeInvalid,
			Message: "Another program has Horizon's database open. Close it, then restore again. Nothing was changed."}
		if err := s.openDatabase(); err != nil {
			return errors.Join(inUse, err)
		}
		return inUse
	}
	if err := os.Rename(s.dbPath(), s.previousPath()); err != nil {
		return errors.Join(err, s.openDatabase())
	}
	err := os.Rename(incoming, s.dbPath())
	if err == nil {
		err = s.openDatabase()
	}
	if err == nil {
		if err = checkIntegrity(s.db); err != nil {
			err = errors.Join(err, s.db.Close())
		}
	}
	if err != nil {
		removeDB(s.dbPath())
		// Opening without the original in place would create an empty database.
		if back := os.Rename(s.previousPath(), s.dbPath()); back != nil {
			return errors.Join(err, back)
		}
		return errors.Join(err, s.openDatabase())
	}
	return os.Remove(s.previousPath())
}

// RestoreTo recovers a backup file into a separate, unused data directory.
func RestoreTo(backupFile, dir string) error {
	if err := CheckDataDir(dir); err != nil {
		return err
	}
	to := filepath.Join(dir, dbFile)
	if HasPlanner(dir) {
		return fmt.Errorf("%s already holds a planner, or part of one; restore into an unused directory", dir)
	}
	if err := os.MkdirAll(filepath.Join(dir, backupDir), 0o700); err != nil {
		return err
	}
	// Under another name until it is complete, so a stopped copy is never opened.
	pending := to + incomingSuffix
	removeDB(pending)
	if err := prepareRestore(backupFile, pending, 0, migrations); err != nil {
		return err
	}
	return os.Rename(pending, to)
}
