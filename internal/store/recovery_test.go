package store

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

var errInterrupted = errors.New("interrupted")

func TestRetryIsRecognizedBeforeRevisions(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Buy stamps")
	c := planner.Command{ID: "lost-reply", Type: "complete", TaskID: id, Rev: ptr(r.task(id).Rev)}
	r.do(c)
	r.restart()
	equal(t, "duplicate", r.do(c).Duplicate, true)
	equal(t, "completions", r.count(id, "completed"), 1)

	// The receipt survives a backup and restore, and clearing history.
	b, err := r.s.BackUp()
	if err != nil {
		t.Fatal(err)
	}
	if err := r.s.Restore(b.Name, true); err != nil {
		t.Fatal(err)
	}
	equal(t, "duplicate after restore", r.do(c).Duplicate, true)
	equal(t, "completions", r.count(id, "completed"), 1)
	r.do(planner.Command{Type: "clear_history", Confirm: true})
	equal(t, "duplicate after clearing", r.do(c).Duplicate, true)
	equal(t, "history", len(r.history(id)), 0)
}

func TestStaleEditIsRefusedWhole(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Draft")
	seen := r.task(id).Rev
	r.do(planner.Command{Type: "edit", TaskID: id, Rev: &seen, Text: ptr("From the phone")})
	r.refused(planner.CodeConflict, planner.Command{Type: "edit", TaskID: id, Rev: &seen, Text: ptr("From the desk")})
	equal(t, "text", r.task(id).Text, "From the phone")

	// Changes that other work caused count as changes too.
	seen = r.task(id).Rev
	r.on(id, planner.Command{Type: "add_condition", Text: ptr("a reply")})
	r.refused(planner.CodeConflict, planner.Command{Type: "complete", TaskID: id, Rev: &seen})
	r.refused(planner.CodeInvalid, planner.Command{Type: "complete", TaskID: id})
}

func TestTogetherDevicesPassEachMidnightOnce(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inSoon, "Sweep")
	r.on(id, planner.Command{Type: "add_condition", Text: ptr("a broom"), Checkin: ptr("2027-03-03")})
	r.at("2027-03-04 00:00")
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			if _, err := r.s.Board(); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	equal(t, "check-ins", r.count(id, "checkin_due"), 1)
}

func TestArchiveRestoreAndErase(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	const secret = "Zanzibar surprise"
	create := planner.Command{ID: "create-secret", Type: "create", Text: ptr(secret), Home: &inSoon}
	id := r.do(create).SubjectID
	follow := r.add(inSoon, "Follow-up", after(id, planner.Delay{}))
	r.on(id, planner.Command{Type: "move", Home: &inNow})
	link := r.task(follow).Blockers[0].LinkID
	release := map[string]planner.Resolution{link: {Do: "release"}}

	r.on(id, planner.Command{Type: "remove", Resolutions: release})
	r.visit("2027-03-08 09:00")
	equal(t, "archive", func() []string { a, _ := r.s.Archive(); return ids(a.Tasks) }(), []string{id})
	r.on(id, planner.Command{Type: "restore"})
	r.wantHome(id, inNow)

	erase := planner.Command{Type: "erase", TaskID: id, Rev: ptr(r.task(id).Rev)}
	r.refused(planner.CodeConfirm, erase)
	equal(t, "still there", r.task(id).Text, secret)
	erase.Confirm = true
	r.do(erase)
	if _, err := r.s.Task(id); err == nil {
		t.Fatal("the task survived erasure")
	}
	equal(t, "late retry", r.do(create), Ack{ID: "create-secret", SubjectID: id, Duplicate: true})
	equal(t, "tasks", func() []string { a, _ := r.s.OpenTasks(); return ids(a) }(), []string{follow})
	for _, name := range []string{dbFile, dbFile + "-wal"} {
		raw, err := os.ReadFile(filepath.Join(r.opt.Dir, name))
		if err == nil && bytes.Contains(raw, []byte(secret)) {
			t.Fatalf("%s still holds the erased text", name)
		}
	}
	e, err := r.s.Export()
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(e)
	if strings.Contains(string(raw), id) {
		t.Fatal("the export still mentions the erased task")
	}
}

func TestClearingHistoryKeepsTheRulesRunning(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inNow, "First")
	next := r.add(inSoon, "Next", after(first, planner.Delay{Kind: planner.DelayDays, N: 5}))
	idle := r.add(inNow, "Idle")
	complete(r, first)
	r.visit("2027-03-03 09:00")
	r.refused(planner.CodeConfirm, planner.Command{Type: "clear_history", TaskID: idle})
	r.do(planner.Command{Type: "clear_history", TaskID: idle, Confirm: true})
	equal(t, "cleared", len(r.history(idle)), 0)
	equal(t, "others kept", len(r.history(first)), 2)
	r.do(planner.Command{Type: "clear_history", Confirm: true})
	info, err := r.s.DataInfo()
	if err != nil {
		t.Fatal(err)
	}
	equal(t, "events", info.Events, 0)
	r.at("2027-03-05 23:59")
	equal(t, "asks", len(r.board().Attention.Asks), 0)
	r.at("2027-03-06 00:00")
	equal(t, "asks", r.board().Attention.Asks[0].Task.ID, next)
}

func TestHistoryHoldsNoTypedContent(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Quokka", func(c *planner.Command) { c.Note = ptr("Numbat") })
	r.on(id, planner.Command{Type: "edit", Text: ptr("Wombat"), Note: ptr("Bilby")})
	equal(t, "what changed", r.detail(id).History[1].Data, "map[fields:[text note]]")
	topic := r.newTopic("Koala", planner.Soon)
	r.move(id, topic)
	r.onTopic(topic, planner.Command{Type: "save_topic", Name: ptr("Platypus")})
	r.do(planner.Command{Type: "save_annual", Name: ptr("Possum"), Kind: planner.Anniversary, Month: 3, Day: 1})
	r.on(id, planner.Command{Type: "add_condition", Text: ptr("Dingo")})
	r.do(planner.Command{Type: "save_contact", Name: ptr("Emu"), Flagged: ptr(true)})
	e, err := r.s.Export()
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(e.History)
	for _, word := range []string{"Quokka", "Numbat", "Wombat", "Bilby", "Koala", "Platypus", "Possum", "Dingo", "Emu"} {
		if strings.Contains(string(raw), word) {
			t.Fatalf("history repeats %q: %s", word, raw)
		}
	}
}

func TestBackupsHoldTasksAndHistoryAndExpire(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Backed up")
	maintain := func() {
		t.Helper()
		if err := r.s.Maintain(); err != nil {
			t.Fatal(err)
		}
	}
	maintain()
	maintain() // one daily backup however often the service checks
	if _, err := r.s.BackUp(); err != nil {
		t.Fatal(err)
	}
	r.s.Close()
	r.opt.migrations = append(append([]step{}, migrations...), step{sql: "CREATE TABLE future (id TEXT)"})
	r.open()
	list, err := r.s.Backups()
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[BackupKind]int{}
	for _, b := range list {
		kinds[b.Kind]++
		dir := filepath.Join(t.TempDir(), "recovered")
		if err := RestoreTo(r.s.backupPath(b.Name), dir); err != nil {
			t.Fatal(err)
		}
		s, err := Open(Options{Dir: dir, Zone: testZone, Now: r.opt.Now})
		if err != nil {
			t.Fatal(err)
		}
		d, err := s.Task(id)
		if err != nil {
			t.Fatal(err)
		}
		equal(t, "recovered", []any{d.Task.Text, len(d.History)}, []any{"Backed up", 1})
		s.Close()
		if err := RestoreTo(r.s.backupPath(b.Name), dir); err == nil {
			t.Fatal("restored over an existing planner")
		}
	}
	equal(t, "kinds", kinds, map[BackupKind]int{KindDaily: 1, KindManual: 1, KindMigration: 1})

	r.at("2027-03-31 08:00") // clocks changed on the 14th, so 30 days end at 10:00
	maintain()
	list, _ = r.s.Backups()
	equal(t, "kept for 30 days", len(list), 4)
	r.at("2027-03-31 10:00")
	maintain()
	list, _ = r.s.Backups()
	equal(t, "expired", len(list), 1)
}

func TestRestoreReplacesOnlyAfterConfirmation(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	erased := r.add(inNow, "Erased later")
	b, err := r.s.BackUp()
	if err != nil {
		t.Fatal(err)
	}
	r.on(erased, planner.Command{Type: "erase", Confirm: true})
	newer := r.add(inNow, "Newer")
	seen := r.task(newer).Rev
	var refusal *planner.Error
	if err := r.s.Restore(b.Name, false); !errors.As(err, &refusal) || refusal.Code != planner.CodeConfirm {
		t.Fatalf("unconfirmed restore: %v", err)
	}
	equal(t, "live data", r.task(newer).Text, "Newer")

	// A damaged copy is refused and the live store keeps working.
	bad := strings.Replace(b.Name, "manual", "daily", 1)
	if err := os.WriteFile(r.s.backupPath(bad), []byte("not a database"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := r.s.Restore(bad, true); err == nil {
		t.Fatal("restored a damaged backup")
	}
	equal(t, "live data", r.task(newer).Text, "Newer")

	r.at("2027-03-01 09:05")
	if err := r.s.Restore(b.Name, true); err != nil {
		t.Fatal(err)
	}
	equal(t, "older copy", r.task(erased).Text, "Erased later")
	if r.task(erased).Rev <= seen {
		t.Fatal("a restored revision could match an open screen")
	}
	list, _ := r.s.Backups()
	equal(t, "safety backup", list[0].Kind, KindPreRestore)
}

func TestFailedSchemaUpgradeLeavesTheStoreUsable(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Survivor")
	r.s.Close()
	broken := r.opt
	broken.migrations = append(append([]step{}, migrations...), step{sql: "CREATE TABLE half (id TEXT); BROKEN"})
	if _, err := Open(broken); err == nil {
		t.Fatal("a broken upgrade succeeded")
	}
	r.at("2027-03-01 09:01")
	r.open()
	equal(t, "text", r.task(id).Text, "Survivor")
}

func TestRestoreRefusesWhileAnotherProgramHasTheDatabase(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.add(inNow, "Backed up")
	b, err := r.s.BackUp()
	if err != nil {
		t.Fatal(err)
	}
	newer := r.add(inNow, "Newer")
	other, err := openDB(filepath.Join(r.opt.Dir, dbFile))
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	if _, err := pragmaInt(other, "user_version"); err != nil {
		t.Fatal(err)
	}
	r.at("2027-03-01 09:01")
	var refusal *planner.Error
	if err := r.s.Restore(b.Name, true); !errors.As(err, &refusal) || !strings.Contains(refusal.Message, "Another program") {
		t.Fatalf("restore beside another program: %v", err)
	}
	equal(t, "live data", r.task(newer).Text, "Newer")
	r.add(inNow, "Still saving")

	other.Close()
	r.at("2027-03-01 09:02")
	if err := r.s.Restore(b.Name, true); err != nil {
		t.Fatal(err)
	}
	equal(t, "restored", len(r.list(inNow).Open), 1)
	if err := checkIntegrity(r.s.db); err != nil {
		t.Fatal(err)
	}
}

func TestRecoveryRefusesPartOfAnotherPlanner(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	b, err := r.s.BackUp()
	if err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"-wal", "-shm", ".previous"} {
		dir := t.TempDir()
		left := filepath.Join(dir, dbFile+suffix)
		if err := os.WriteFile(left, []byte("from another planner"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := RestoreTo(r.s.backupPath(b.Name), dir); err == nil {
			t.Fatalf("restored beside %s", suffix)
		}
		if _, err := ClaimUnused(dir); err == nil {
			t.Fatalf("imported beside %s", suffix)
		}
		if raw, err := os.ReadFile(left); err != nil || string(raw) != "from another planner" {
			t.Fatalf("%s was changed: %q, %v", suffix, raw, err)
		}
	}
}

func TestUnsuitableDirectoriesAreRefusedUntouched(t *testing.T) {
	list := func(dir string) string {
		entries, _ := os.ReadDir(dir)
		var names []string
		for _, e := range entries {
			names = append(names, e.Name())
		}
		return strings.Join(names, " ")
	}
	for _, name := range []string{"horizon.db", "horizon.config.yaml", ".git"} {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := Open(Options{Dir: dir, Zone: testZone}); err == nil {
			t.Fatalf("opened a directory holding %s", name)
		}
		equal(t, "contents", list(dir), name)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, dbFile), []byte("something else entirely"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(Options{Dir: dir, Zone: testZone}); err == nil {
		t.Fatal("opened a foreign file")
	}
}

func TestOneServicePerDirectory(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	if _, err := Open(r.opt); err == nil {
		t.Fatal("two services opened one store")
	}
}

func TestInterruptedRestorePutsTheOriginalBack(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Original")
	r.s.Close()
	if err := os.Rename(r.s.dbPath(), r.s.previousPath()); err != nil {
		t.Fatal(err)
	}
	r.open()
	equal(t, "text", r.task(id).Text, "Original")
}

func TestUnfinishedCopiesAreRemovedAtStart(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Original")
	left := []string{r.s.incomingPath(), r.s.incomingPath() + "-wal",
		r.s.backupPath("horizon-20270301T090000.000Z-daily.db" + partialSuffix)}
	r.s.Close()
	for _, path := range left {
		if err := os.WriteFile(path, []byte("unfinished"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	r.open()
	for _, path := range left {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Errorf("%s is still there: %v", path, err)
		}
	}
	equal(t, "text", r.task(id).Text, "Original")
}

func TestFailedRecoveryKeepsTheOriginal(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Original")
	r.s.Close()
	if err := os.Rename(r.s.dbPath(), r.s.previousPath()); err != nil {
		t.Fatal(err)
	}
	dir := r.s.opt.Dir
	// A directory that cannot be changed makes the recovery fail, as a full or
	// failing disk might.
	failing := &Store{opt: r.s.opt}
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	err := failing.recoverAndOpen()
	if chmodErr := os.Chmod(dir, 0o700); chmodErr != nil {
		t.Fatal(chmodErr)
	}
	if err == nil {
		t.Fatal("the recovery should have failed")
	}
	if _, err := os.Stat(r.s.dbPath()); !os.IsNotExist(err) {
		t.Fatalf("a new database took the original's place: %v", err)
	}
	r.open()
	equal(t, "text", r.task(id).Text, "Original")
}

func TestStoppedFirstStartsAndRecoveriesCanBeRepeated(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	id := r.add(inNow, "Kept")
	backup, err := r.s.BackUp()
	if err != nil {
		t.Fatal(err)
	}

	first := t.TempDir()
	db, err := openDB(filepath.Join(first, dbFile))
	if err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(migrate(db, 0, migrations, r.now), db.Close()); err != nil {
		t.Fatal(err)
	}
	s, err := Open(Options{Dir: first, Zone: testZone, Now: r.opt.Now})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Board(); err != nil {
		t.Fatal(err)
	}
	s.Close()

	recovered := t.TempDir()
	if err := os.WriteFile(filepath.Join(recovered, dbFile+incomingSuffix), []byte("half a copy"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := RestoreTo(r.s.backupPath(backup.Name), recovered); err != nil {
		t.Fatal(err)
	}
	if s, err = Open(Options{Dir: recovered, Zone: testZone, Now: r.opt.Now}); err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.Task(id); err != nil {
		t.Fatal(err)
	}
}

func TestABackupWithMissingRecordsIsRefused(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	first := r.add(inNow, "Measure")
	r.add(inSoon, "Order", after(first, planner.Delay{}))
	b, err := r.s.BackUp()
	if err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", "file:"+r.s.backupPath(b.Name))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("DELETE FROM tasks WHERE id=?", first); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if err := r.s.Restore(b.Name, true); err == nil {
		t.Fatal("restored a backup with a missing task")
	}
	equal(t, "live data", r.task(first).Text, "Measure")
}

func TestAnImportHasItsDirectoryToItself(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	state := planner.NewState(planner.DefaultSettings(testZone))
	claim, err := ClaimUnused(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer claim.Close()
	err = claim.CreateImported(state, nil, nil, time.Now(), func(*planner.State) error {
		if info, err := os.Stat(dir); err != nil || info.Mode().Perm() != 0o700 {
			t.Errorf("others can read the directory: %v, %v", info.Mode(), err)
		}
		if s, err := Open(Options{Dir: dir, Zone: testZone}); err == nil {
			s.Close()
			t.Error("a service started in the middle of an import")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestARecoveryHasItsDirectoryToItself(t *testing.T) {
	r := newRig(t, "2027-03-01 09:00")
	r.add(inNow, "Kept")
	backup, err := r.s.BackUp()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	other, err := ClaimUnused(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := RestoreTo(r.s.backupPath(backup.Name), dir); err == nil || HasPlanner(dir) {
		t.Fatalf("recovered into a directory being filled: %v", err)
	}
	other.Close()
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := RestoreTo(r.s.backupPath(backup.Name), dir); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(dir); err != nil || info.Mode().Perm() != 0o700 {
		t.Fatalf("others can read the directory: %v, %v", info.Mode(), err)
	}
}
