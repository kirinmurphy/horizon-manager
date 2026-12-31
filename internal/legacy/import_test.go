package legacy

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
	"github.com/kirinmurphy/horizon-manager/internal/store"
)

const zone = "America/Chicago"

var now = time.Date(2027, 3, 3, 15, 0, 0, 0, time.UTC) // a Wednesday

// original is a fictional Python planner on disk, made with that planner's own
// schema and example configuration. Its connection stays open, so recent
// commits live only in the write-ahead log.
type original struct {
	t   *testing.T
	dir string
	db  *sql.DB
}

func readRepoFile(t *testing.T, name string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", name))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func newOriginal(t *testing.T) *original {
	t.Helper()
	dir := t.TempDir()
	_, rest, _ := strings.Cut(readRepoFile(t, "horizon/db.py"), `SCHEMA = """`)
	schema, _, ok := strings.Cut(rest, `"""`)
	if !ok {
		t.Fatal("no schema in horizon/db.py")
	}
	if err := os.WriteFile(filepath.Join(dir, sourceConfig), []byte(readRepoFile(t, "config.example.yaml")), 0o600); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", "file:"+filepath.Join(dir, sourceDB)+"?_pragma=journal_mode(WAL)&_pragma=wal_autocheckpoint(0)")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	o := &original{t, dir, db}
	o.exec(schema)
	return o
}

func (o *original) exec(q string, args ...any) {
	o.t.Helper()
	if _, err := o.db.Exec(q, args...); err != nil {
		o.t.Fatal(err)
	}
}

func (o *original) add(i item) {
	o.t.Helper()
	null := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	if i.Section == "" {
		i.Section = "todo"
	}
	if i.Status == "" {
		i.Status = "active"
	}
	if i.CreatedAt == "" {
		i.CreatedAt = "2027-01-05T08:30:00"
	}
	if i.UpdatedAt == "" {
		i.UpdatedAt = i.CreatedAt
	}
	o.exec("INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", i.ID, i.ListID, i.Section, null(i.Subheader),
		i.Text, null(i.Icon), i.High, i.Warn, i.Status, null(i.Due), null(i.CompletedAt), null(i.SourceList),
		i.CreatedAt, i.UpdatedAt, i.SortOrder)
}

func (o *original) fill() {
	for _, i := range []item{
		{ID: "t2", ListID: "today", Text: "Second", SortOrder: 2, Subheader: "Errands", Icon: "🧰", Warn: true},
		{ID: "t1", ListID: "today", Text: "First", SortOrder: 1, High: true},
		{ID: "t0", ListID: "today", Text: "Dated", Section: "deadlines", SortOrder: 9, Due: "2027-03-04 14:30"},
		{ID: "w1", ListID: "this-week", Text: "Weekly", SortOrder: 1},
		{ID: "m1", ListID: "this-month", Text: "Monthly", SortOrder: 1, Due: "2027-03-30"},
		{ID: "p1", ListID: "example-project", Text: "Project step", Section: "top", SortOrder: 1},
		{ID: "d1", ListID: "today", Text: "Finished", Section: "completed", Status: "done", CompletedAt: "2027-02-20", SourceList: "example-project", SortOrder: 1},
		{ID: "c1", ListID: "contacts", Text: "Alex Example", Section: "top", High: true},
		{ID: "c2", ListID: "contacts", Text: "Kim Example", Section: "top"},
		{ID: "b1", ListID: "birthdays", Text: "Sam Example", Section: "top", Due: "02-29"},
		{ID: "b2", ListID: "birthdays", Text: "Robin Example @01-02", Section: "top"},
	} {
		o.add(i)
	}
	o.exec("INSERT INTO list_meta VALUES ('this-month', '[\"# This Month\"]', '{\"90-day win\":[\"Finish\"]}')")
}

func options(o *original, to string) Options {
	return Options{From: o.dir, To: to, Zone: zone, Date: "2027-03-03", Now: now, Accept: map[string]bool{},
		Place: map[string]planner.HomeKind{"example-project": planner.Eventually}}
}

func readBack(t *testing.T, dir string) store.Export {
	t.Helper()
	s, err := store.Open(store.Options{Dir: dir, Zone: zone, Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	e, err := s.Export()
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestImportAccountsForEverything(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	if info, err := os.Stat(filepath.Join(o.dir, sourceDB+"-wal")); err != nil || info.Size() == 0 {
		t.Fatal("the fixture should hold its commits in the write-ahead log")
	}
	before, err := os.ReadFile(filepath.Join(o.dir, sourceDB))
	if err != nil {
		t.Fatal(err)
	}
	to := filepath.Join(t.TempDir(), "v1")
	report, err := Import(options(o, to))
	if err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	after, _ := os.ReadFile(filepath.Join(o.dir, sourceDB))
	if string(before) != string(after) {
		t.Fatal("the original database changed")
	}

	e := readBack(t, to)
	if len(e.Topics) != 1 {
		t.Fatalf("topics: %+v", e.Topics)
	}
	inNow := planner.Home{Kind: planner.Now}
	topic := e.Tasks["p1"].Home
	if got := e.Topics[topic.TopicID]; got.Name != "Example Project" || got.List != planner.Eventually || got.Archived {
		t.Errorf("topic: %+v", got)
	}
	for id, want := range map[string]planner.Task{
		"t0": {Text: "Dated", Home: inNow, Position: 0, Deadline: "2027-03-04", DeadlineTime: "14:30"},
		"t1": {Text: "First", Home: inNow, Position: 1, Level: planner.Priority},
		"t2": {Text: "Second", Home: inNow, Position: 2, Group: "Errands", Icon: "🧰", Warn: true},
		"w1": {Text: "Weekly", Home: inNow, Position: 3},
		"m1": {Text: "Monthly", Home: planner.Home{Kind: planner.Soon}, Deadline: "2027-03-30"},
		"p1": {Text: "Project step", Home: topic, Position: 1},
		"d1": {Text: "Finished", Home: topic,
			Done: true, CompletedOn: "2027-02-20", CompletedAt: time.Date(2027, 2, 20, 6, 0, 0, 0, time.UTC)},
	} {
		got := *e.Tasks[id]
		if created := time.Date(2027, 1, 5, 14, 30, 0, 0, time.UTC); got.CreatedAt != created || got.UpdatedAt != created {
			t.Errorf("%s: timestamps %v, %v", id, got.CreatedAt, got.UpdatedAt)
		}
		want.ID, want.CreatedAt, want.UpdatedAt, want.Rev = id, got.CreatedAt, got.UpdatedAt, got.Rev
		if got != want {
			t.Errorf("%s:\n got %+v\nwant %+v", id, got, want)
		}
	}
	if b := e.Annual["b1"]; b.Month != 2 || b.Day != 29 {
		t.Errorf("leap birthday: %+v", b)
	}
	if b := e.Annual["b2"]; b.Name != "Robin Example Birthday" || b.Month != 1 || b.Day != 2 {
		t.Errorf("birthday from text: %+v", b)
	}
	if len(report.Corrections) != 1 || report.Corrections[0].RecordID != "b2" {
		t.Errorf("corrections: %+v", report.Corrections)
	}
	if !e.Contacts["c1"].Flagged || e.Contacts["c2"].Flagged {
		t.Error("contact flags changed")
	}
	if len(e.History) != 11 {
		t.Errorf("history has %d events, want one per record", len(e.History))
	}
	for _, h := range e.History {
		if h.Action != "imported" {
			t.Errorf("inferred past action %q", h.Action)
		}
	}
	if len(e.Legacy) != 13 { // 11 rows, one list header, the configuration
		t.Errorf("kept %d originals", len(e.Legacy))
	}

	// Repeating the import never duplicates or replaces work.
	if _, err := Import(options(o, to)); err == nil {
		t.Fatal("imported over an existing planner")
	}
	if again := readBack(t, to); len(again.Tasks) != len(e.Tasks) {
		t.Fatal("the repeated import changed the planner")
	}
}

func TestImportStopsOnWhatItCannotPlace(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	o.add(item{ID: "x1", ListID: "mystery", Text: "Whose list?"})
	o.add(item{ID: "x2", ListID: "today", Text: "Half a date", Due: "03-15"})
	o.add(item{ID: "x3", ListID: "birthdays", Text: "No Date Example", Section: "top"})
	o.add(item{ID: "x4", ListID: "today", Text: "Finished sometime", Status: "done", SourceList: "today"})
	to := filepath.Join(t.TempDir(), "v1")
	opt := options(o, to)
	opt.Place = map[string]planner.HomeKind{}
	report, err := Import(opt)
	if !errors.Is(err, ErrUnresolved) {
		t.Fatalf("got %v", err)
	}
	found := map[string]bool{}
	for _, f := range report.Unresolved {
		found[f.RecordID] = true
	}
	for _, id := range []string{"p1", "x1", "x2", "x3", "x4"} {
		if !found[id] {
			t.Errorf("%s was not reported", id)
		}
	}
	if store.HasPlanner(to) {
		t.Fatal("an incomplete import was activated")
	}
	if _, err := os.Stat(filepath.Join(to, ReportFile)); err != nil {
		t.Fatal(err)
	}

	// The same directory works once every question is answered.
	opt.Place = map[string]planner.HomeKind{"example-project": planner.Eventually, "mystery": planner.Soon}
	opt.Accept = map[string]bool{"x2": true, "x3": true, "x4": true}
	if report, err = Import(opt); err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	e := readBack(t, to)
	if e.Tasks["x2"].Deadline != "" || e.Contacts["x3"] == nil || !e.Tasks["x4"].Done || e.Topics[e.Tasks["x1"].Home.TopicID].Name != "mystery" {
		t.Error("accepted fallbacks were not applied")
	}
	// The original still opens and holds everything.
	var n int
	if err := o.db.QueryRow("SELECT count(*) FROM items").Scan(&n); err != nil || n != 15 {
		t.Fatalf("original has %d rows, %v", n, err)
	}
}

func TestImportStopsOnUnknownColumns(t *testing.T) {
	o := newOriginal(t)
	o.exec("ALTER TABLE items ADD COLUMN mood TEXT")
	if _, err := Import(options(o, filepath.Join(t.TempDir(), "v1"))); err == nil || !strings.Contains(err.Error(), "items.mood") {
		t.Fatalf("got %v", err)
	}
}

func TestSavedRecordsAreCheckedAgainstTheSource(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	loc, _ := time.LoadLocation(zone)
	for name, damage := range map[string]func(*planner.State){
		"missing": func(s *planner.State) { delete(s.Tasks, "w1") },
		"text":    func(s *planner.State) { s.Tasks["w1"].Text = "Changed" },
		"mark":    func(s *planner.State) { s.Tasks["t1"].Level = planner.NoLevel },
		"time":    func(s *planner.State) { s.Tasks["t0"].DeadlineTime = "" },
		"order":   func(s *planner.State) { s.Tasks["t0"].Position = 7 },
		"date":    func(s *planner.State) { s.Annual["b1"].Day = 28 },
		"flag":    func(s *planner.State) { s.Contacts["c1"].Flagged = false },
	} {
		src, err := findSource(o.dir)
		if err != nil {
			t.Fatal(err)
		}
		if err := src.take(o.dir, filepath.Join(t.TempDir(), "copy")); err != nil {
			t.Fatal(err)
		}
		m := newMapper(options(o, ""), loc, src)
		m.mapAll()
		if err := reconcile(src, m, m.state); err != nil {
			t.Fatal(err)
		}
		damage(m.state)
		if reconcile(src, m, m.state) == nil {
			t.Errorf("%s: damage went unnoticed", name)
		}
	}
}

func TestDatesRepeatedInBirthdayText(t *testing.T) {
	o := newOriginal(t)
	o.add(item{ID: "same", ListID: "birthdays", Text: "Robin Example @01-02", Due: "01-02"})
	o.add(item{ID: "other", ListID: "birthdays", Text: "Kim Example @03-04", Due: "05-06"})
	o.add(item{ID: "nameless", ListID: "birthdays", Text: "@01-02"})
	o.add(item{ID: "invalid", ListID: "birthdays", Text: "Sam @13-45 Example"})
	to := filepath.Join(t.TempDir(), "v1")
	opt := options(o, to)
	report, err := Import(opt)
	if !errors.Is(err, ErrUnresolved) || len(report.Unresolved) != 1 || report.Unresolved[0].RecordID != "invalid" {
		t.Fatalf("got %v, %+v", err, report.Unresolved)
	}
	opt.Accept["invalid"] = true
	if report, err = Import(opt); err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	e := readBack(t, to)
	if b := e.Annual["same"]; b.Name != "Robin Example Birthday" || b.Month != 1 || b.Day != 2 {
		t.Errorf("repeated date: %+v", b)
	}
	if b := e.Annual["other"]; b.Name != "Kim Example @03-04 Birthday" || b.Month != 5 || b.Day != 6 {
		t.Errorf("different date: %+v", b)
	}
	if b := e.Annual["nameless"]; b.Name != "Birthday" || b.Month != 1 || b.Day != 2 {
		t.Errorf("only a date: %+v", b)
	}
	if c := e.Contacts["invalid"]; c == nil || c.Name != "Sam @13-45 Example" {
		t.Errorf("accepted contact: %+v", c)
	}
}

func TestImportFromAStoppedPlanner(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	if err := o.db.Close(); err != nil {
		t.Fatal(err)
	}
	before := readFile(t, filepath.Join(o.dir, sourceDB))
	if report, err := Import(options(o, filepath.Join(t.TempDir(), "v1"))); err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	if readFile(t, filepath.Join(o.dir, sourceDB)) != before {
		t.Fatal("the original database changed")
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestAcceptedTimestampAndDroppedMark(t *testing.T) {
	o := newOriginal(t)
	o.add(item{ID: "when", ListID: "today", Text: "Undated", CreatedAt: "last spring", UpdatedAt: "2027-01-05T08:30:00"})
	o.add(item{ID: "marked", ListID: "birthdays", Text: "Sam Example", Due: "02-29", High: true})
	to := filepath.Join(t.TempDir(), "v1")
	opt := options(o, to)
	opt.Accept["when"] = true
	report, err := Import(opt)
	if err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	task := readBack(t, to).Tasks["when"]
	if !task.CreatedAt.Equal(now) || !task.UpdatedAt.Equal(time.Date(2027, 1, 5, 14, 30, 0, 0, time.UTC)) {
		t.Errorf("timestamps: %v, %v", task.CreatedAt, task.UpdatedAt)
	}
	if len(report.Notes) != 1 || report.Notes[0].RecordID != "marked" {
		t.Errorf("notes: %+v", report.Notes)
	}
}

func TestImportStartsOverAfterStoppingPartway(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	to := filepath.Join(t.TempDir(), "v1")
	if err := os.MkdirAll(to, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(to, "planner.db.importing"), []byte("half a database"), 0o600); err != nil {
		t.Fatal(err)
	}
	if report, err := Import(options(o, to)); err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	if e := readBack(t, to); len(e.Tasks)+len(e.Annual)+len(e.Contacts) != 11 {
		t.Fatal("the second import is incomplete")
	}
}

func TestDatedWorkKeepsTheOrderItWasShownIn(t *testing.T) {
	o := newOriginal(t)
	for _, i := range []item{
		{ID: "later", ListID: "today", Text: "Later", Section: "deadlines", Due: "2027-03-20", SortOrder: 1},
		{ID: "sooner", ListID: "today", Text: "Sooner", Section: "deadlines", Due: "2027-03-10", SortOrder: 2},
		{ID: "undated", ListID: "example-project", Text: "Undated", Section: "top", SortOrder: 1},
		{ID: "dated", ListID: "example-project", Text: "Dated", Section: "top", Due: "2027-04-01", SortOrder: 2},
	} {
		o.add(i)
	}
	to := filepath.Join(t.TempDir(), "v1")
	if report, err := Import(options(o, to)); err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	tasks := readBack(t, to).Tasks
	if tasks["sooner"].Position > tasks["later"].Position || tasks["dated"].Position > tasks["undated"].Position {
		t.Error("dated work is out of order")
	}
}

func TestFinishedWorkFromTodayAndThisWeekKeepsItsOrder(t *testing.T) {
	o := newOriginal(t)
	for n, from := range []string{"this-week", "today"} {
		o.add(item{ID: from, ListID: "today", Text: from, Section: "completed", Status: "done",
			CompletedAt: "2027-02-20", SourceList: from, SortOrder: n})
	}
	to := filepath.Join(t.TempDir(), "v1")
	if report, err := Import(options(o, to)); err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	if tasks := readBack(t, to).Tasks; tasks["this-week"].Position > tasks["today"].Position {
		t.Error("finished work is out of order")
	}
}

func TestImportNeverTouchesTheOriginalThroughALink(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	to := t.TempDir()
	if err := os.Symlink(o.dir, filepath.Join(to, keepDir)); err != nil {
		t.Fatal(err)
	}
	if _, err := Import(options(o, to)); err == nil {
		t.Fatal("imported over the original")
	}
	if _, err := os.Stat(filepath.Join(o.dir, sourceDB)); err != nil {
		t.Fatal("the original database is gone")
	}
}

func TestImportCanBeRepeatedWhenItsReportCannotBeWritten(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	to := t.TempDir()
	blocked := filepath.Join(to, ReportFile)
	if err := os.Mkdir(blocked, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := Import(options(o, to)); err == nil || store.HasPlanner(to) {
		t.Fatalf("activated without a report: %v", err)
	}
	if err := os.Remove(blocked); err != nil {
		t.Fatal(err)
	}
	if _, err := Import(options(o, to)); err != nil {
		t.Fatal(err)
	}
}

func TestImportAcceptsAnyItemID(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	o.add(item{ID: "config", ListID: "today", Text: "Set up the printer", SortOrder: 20})
	to := filepath.Join(t.TempDir(), "v1")
	if _, err := Import(options(o, to)); err != nil {
		t.Fatal(err)
	}
	if readBack(t, to).Tasks["config"] == nil {
		t.Fatal("the task lost its ID")
	}
}

func TestImportAsksBeforeShorteningAReminderWindow(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	raw := "lists:\n  - {id: birthdays, kind: registry, date_kind: mmdd, escalation: {today_window: 90}}\n" +
		"  - {id: contacts, kind: registry}\n  - {id: today}\n  - {id: this-week}\n  - {id: this-month}\n  - {id: example-project}\n"
	if err := os.WriteFile(filepath.Join(o.dir, sourceConfig), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	opt := options(o, filepath.Join(t.TempDir(), "v1"))
	report, err := Import(opt)
	if !errors.Is(err, ErrUnresolved) || len(report.Unresolved) != 1 {
		t.Fatalf("got %v: %+v", err, report.Unresolved)
	}
	opt.Accept[report.Unresolved[0].RecordID] = true
	if _, err := Import(opt); err != nil {
		t.Fatal(err)
	}
	if lead := readBack(t, opt.To).Settings.AnnualNotice; lead != 60 {
		t.Fatalf("lead = %d", lead)
	}
}

func TestImportKeepsALongerDeadlineWindow(t *testing.T) {
	for days, want := range map[string]int{"-1": 7, "0": 7, "21": 21} {
		o := newOriginal(t)
		if err := os.WriteFile(filepath.Join(o.dir, sourceConfig), []byte("transfer: {escalation_window_days: "+days+"}\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		to := filepath.Join(t.TempDir(), "v1")
		report, err := Import(options(o, to))
		if err != nil {
			t.Fatalf("%s days: %v: %+v", days, err, report.Unresolved)
		}
		if got := readBack(t, to).Settings.DueSoonDays; got != want {
			t.Errorf("%s days became %d, want %d", days, got, want)
		}
	}
}

func TestErasingAnImportedRecordErasesItsOriginal(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	o.add(item{ID: "config", ListID: "today", Text: "Set up the printer", SortOrder: 20})
	for name, key := range map[string]string{"as imported now": "item:config", "as imported before": "earlier-key"} {
		t.Run(name, func(t *testing.T) {
			to := filepath.Join(t.TempDir(), "v1")
			if _, err := Import(options(o, to)); err != nil {
				t.Fatal(err)
			}
			db, err := sql.Open("sqlite", filepath.Join(to, "planner.db"))
			if err != nil {
				t.Fatal(err)
			}
			_, err = db.Exec("UPDATE legacy_records SET record_id=? WHERE record_id='item:config'", key)
			if err := errors.Join(err, db.Close()); err != nil {
				t.Fatal(err)
			}
			before := readBack(t, to)
			s, err := store.Open(store.Options{Dir: to, Zone: zone, Now: func() time.Time { return now }})
			if err != nil {
				t.Fatal(err)
			}
			_, err = s.Do(planner.Command{ID: "00000000-0000-4000-8000-000000000001", Type: "erase", TaskID: "config", Rev: &before.Tasks["config"].Rev, Confirm: true})
			if err := errors.Join(err, s.Close()); err != nil {
				t.Fatal(err)
			}
			after := readBack(t, to)
			if len(after.Legacy) != len(before.Legacy)-1 {
				t.Fatalf("%d originals became %d", len(before.Legacy), len(after.Legacy))
			}
			for _, r := range after.Legacy {
				if strings.Contains(string(r.Payload), "Set up the printer") {
					t.Fatalf("%s still holds the erased text", r.RecordID)
				}
			}
		})
	}
}

func TestImportLeavesADirectoryInUseAlone(t *testing.T) {
	o := newOriginal(t)
	o.fill()
	to := t.TempDir()
	claim, err := store.ClaimUnused(to)
	if err != nil {
		t.Fatal(err)
	}
	defer claim.Close()
	if _, err := Import(options(o, to)); err == nil {
		t.Fatal("imported into a directory another import is filling")
	}
	if _, err := os.Stat(filepath.Join(to, keepDir)); err == nil {
		t.Fatal("replaced the other import's copy")
	}
}

func TestProjectListsBecomeTopics(t *testing.T) {
	o := newOriginal(t)
	raw := "lists:\n  - {id: garden, label: Garden}\n  - {id: garden-old, label: GARDEN}\n  - {id: shed, label: Shed}\n  - {id: shed-old, label: SHED}\n  - {id: shed-older, label: shed}\n  - {id: this-month, label: This Month}\n"
	if err := os.WriteFile(filepath.Join(o.dir, sourceConfig), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	o.add(item{ID: "a", ListID: "garden", Text: "Dig"})
	o.add(item{ID: "b", ListID: "garden-old", Text: "Weed"})
	o.add(item{ID: "c", ListID: "today", Text: "Built", Status: "done", CompletedAt: "2027-02-20", SourceList: "shed"})
	o.add(item{ID: "c2", ListID: "today", Text: "Painted", Status: "done", CompletedAt: "2027-02-21", SourceList: "shed-old"})
	o.add(item{ID: "c3", ListID: "today", Text: "Swept", Status: "done", CompletedAt: "2027-02-22", SourceList: "shed-older"})
	o.add(item{ID: "d", ListID: "this-month", Text: "Order seeds", SortOrder: 1})
	o.add(item{ID: "e", ListID: "this-month", Text: "Sharpen the tools", SortOrder: 2})
	to := filepath.Join(t.TempDir(), "v1")
	opt := options(o, to)
	opt.Place = map[string]planner.HomeKind{"garden": planner.Eventually, "garden-old": planner.Soon, "shed": planner.Eventually, "shed-old": planner.Eventually, "shed-older": planner.Soon}
	report, err := Import(opt)
	if err != nil {
		t.Fatalf("%v: %+v", err, report.Unresolved)
	}
	e := readBack(t, to)
	garden, shed := e.Topics[e.Tasks["a"].Home.TopicID], e.Topics[e.Tasks["c"].Home.TopicID]
	if len(e.Topics) != 2 || e.Tasks["b"].Home != e.Tasks["a"].Home || garden.List != planner.Soon || garden.Archived {
		t.Errorf("one topic for both spellings: %+v", garden)
	}
	if shed.Name != "Shed" || !shed.Archived || shed.List != planner.Soon {
		t.Errorf("one archived topic for three lists with only finished work, in Soon as one of them is: %+v", shed)
	}
	d, last := e.Tasks["d"], e.Tasks["e"]
	if d.Home.Kind != planner.Soon || garden.Position >= d.Position || d.Position >= last.Position {
		t.Errorf("topics above tasks, in one order: %d, %d, %d", garden.Position, d.Position, last.Position)
	}
}
