package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
)

// datedSchemas is how many schema versions kept tasks on dated cards.
const datedSchemas = 4

// outsideWaits is the last schema version in which a task could wait for something
// outside Horizon, and oneHighlight the last in which it was highlighted or not.
const (
	outsideWaits = 6
	oneHighlight = 7
)

const oldSettings = `{"timeZone":"America/Chicago","weekDays":9,"todayDays":2,"birthdayLead":4}`

// cardRow is a task as versions with dated cards stored it.
type cardRow struct {
	id, project, card string // card is kind:period
	position          int
	deadline          string
	done, archived    bool
}

func (c cardRow) insert() string {
	kind, period, _ := strings.Cut(c.card, ":")
	flag := map[bool]int{true: 1}
	completedOn, archivedBy := "", ""
	if c.done {
		completedOn = "2027-02-20"
	}
	if c.archived {
		archivedBy = "old-removal"
	}
	return fmt.Sprintf(`INSERT INTO tasks (id, text, project, grp, icon, warn, card_kind, card_period, position, numbered,
		circled, deadline, deadline_time, pinned, auto_reason, done, completed_at, completed_on, archived, archived_at,
		archived_by, carryovers, review_pending, review_seen_on, newly_available, created_at, updated_at, rev)
		VALUES ('%s', 'Text of %s', '%s', '', '', 0, '%s', '%s', %d, 0, 0, '%s', '', 1, 'deadline_week', %d, '', '%s', %d, '', '%s',
		2, 1, '2027-03-01', 1, '2027-01-01T10:00:00Z', '2027-01-01T10:00:00Z', 7);`,
		c.id, c.id, c.project, kind, period, c.position, c.deadline, flag[c.done], completedOn, flag[c.archived], archivedBy)
}

// oldPlanner makes a rig over a database that an older version wrote.
func oldPlanner(t *testing.T, version int, today string, rows ...string) *rig {
	t.Helper()
	r := &rig{t: t}
	loc, err := time.LoadLocation(testZone)
	if err != nil {
		t.Fatal(err)
	}
	r.loc = loc
	r.at(today + " 09:00")
	r.opt = Options{Dir: t.TempDir(), Zone: testZone, Now: func() time.Time { return r.now }}
	db, err := openDB(filepath.Join(r.opt.Dir, dbFile))
	if err != nil {
		t.Fatal(err)
	}
	err = migrate(db, 0, migrations[:version], r.now)
	rows = append(rows, `INSERT OR REPLACE INTO meta VALUES ('settings', '`+oldSettings+`'), ('last_date', '`+today+`'), ('rev_seq', '40')`)
	for _, row := range rows {
		if _, e := db.Exec(row); e != nil {
			err = errors.Join(err, fmt.Errorf("%s: %w", row, e))
		}
	}
	if err := errors.Join(err, db.Close()); err != nil {
		t.Fatal(err)
	}
	return r
}

func waitRow(id, task, prereq string, delayDays int, endsAt string) string {
	kind := ""
	if delayDays > 0 {
		kind = string(planner.DelayDays)
	}
	return fmt.Sprintf("INSERT INTO links VALUES ('%s', '%s', '%s', '%s', %d, '%s', 0, '', 'old-action')", id, task, prereq, kind, delayDays, endsAt)
}

func TestCardsBecomeLists(t *testing.T) {
	const wednesday, sunday = "2027-03-03", "2027-03-07"
	for _, c := range []struct {
		today, card string
		want        planner.Home
		deadline    planner.Date
	}{
		{wednesday, "day:2027-03-03", inNow, ""},
		{wednesday, "day:2027-03-04", inNow, ""},
		{wednesday, "day:2027-03-07", inNow, ""},
		{wednesday, "day:2027-02-20", inNow, ""},
		{wednesday, "week:2027-03-01", inNow, ""},
		{wednesday, "week:2027-02-22", inNow, ""},
		{wednesday, "month:2027-02-01", inNow, ""},
		{wednesday, "day:2027-03-08", inSoon, "2027-03-08"},
		{wednesday, "week:2027-03-08", inSoon, ""},
		{wednesday, "month:2027-03-01", inSoon, ""},
		{wednesday, "month:2027-04-01", inSoon, ""},
		{wednesday, "someday", inEventually, ""},
		{sunday, "day:2027-03-01", inNow, ""},
		{sunday, "day:2027-03-07", inNow, ""},
		{sunday, "day:2027-03-08", inNow, ""}, // tomorrow, though in the next week
		{sunday, "day:2027-03-09", inSoon, "2027-03-09"},
		{sunday, "week:2027-03-01", inNow, ""},
		{sunday, "week:2027-03-08", inSoon, ""},
	} {
		r := oldPlanner(t, datedSchemas, c.today,
			cardRow{id: "free", card: c.card}.insert(),
			cardRow{id: "dated", card: c.card, deadline: "2027-05-01"}.insert(),
			cardRow{id: "held", card: c.card}.insert(),
			cardRow{id: "done", card: c.card, done: true}.insert(),
			cardRow{id: "removed", card: c.card, archived: true}.insert(),
			waitRow("w", "held", "free", 0, ""))
		r.open()
		what := c.today + " " + c.card
		held := c.want
		if held == inNow {
			held = inSoon
		}
		for id, want := range map[string]planner.Home{"free": c.want, "held": held, "dated": c.want, "done": c.want, "removed": c.want} {
			equal(t, what+" "+id, r.task(id).Home, want)
		}
		equal(t, what+" deadline", r.task("free").Deadline, c.deadline)
		equal(t, what+" own deadline", r.task("dated").Deadline, "2027-05-01")
		equal(t, what+" finished", []any{r.task("done").Deadline, r.task("removed").Deadline, r.task("done").CompletedOn},
			[]any{"", "", "2027-02-20"})
		r.s.Close()
	}
}

func TestProjectsBecomeTopics(t *testing.T) {
	r := oldPlanner(t, datedSchemas, "2027-03-03",
		cardRow{id: "later", project: "Émile", card: "month:2027-03-01"}.insert(),
		cardRow{id: "today", project: " ÉMILE ", card: "day:2027-03-03"}.insert(),
		cardRow{id: "old", project: "émile", card: "day:2027-02-20", done: true}.insert(),
		cardRow{id: "single", card: "day:2027-03-03", position: 1}.insert(),
		cardRow{id: "week", project: "Émile", card: "week:2027-03-01"}.insert(),
		cardRow{id: "waits", project: "Émile", card: "week:2027-03-01", position: 1}.insert(),
		waitRow("w", "waits", "later", 0, ""),
		cardRow{id: "maybe", project: "Chess", card: "someday"}.insert(),
		cardRow{id: "apart", card: "someday", position: -1}.insert(),
		cardRow{id: "wasnow", project: "Chess", card: "day:2027-02-20", done: true}.insert(),
		cardRow{id: "over", project: "Finished", card: "week:2027-02-01", done: true}.insert())
	r.open()
	b := r.board()
	soon, eventually := b.Lists[1].Topics, b.Lists[2].Topics
	equal(t, "topics", []any{len(soon), soon[0].Name, len(eventually), eventually[0].Name}, []any{1, "ÉMILE", 1, "Chess"})
	equal(t, "topics above tasks", b.Lists[2].Order, []string{eventually[0].ID, "apart"})
	topic := inTopic(soon[0].ID)
	for _, id := range []string{"later", "today", "old", "week", "waits"} {
		r.wantHome(id, topic)
	}
	equal(t, "now", ids(b.Lists[0].Open), []string{"today", "single", "week"})
	equal(t, "order in the topic", ids(r.list(topic).Open), []string{"today", "week", "later"})
	equal(t, "waiting", ids(r.list(topic).Waiting), []string{"waits"})
	a, err := r.s.Archive()
	if err != nil {
		t.Fatal(err)
	}
	equal(t, "archived", []any{len(a.Topics), a.Topics[0].Name, r.task("over").Home}, []any{1, "Finished", inTopic(a.Topics[0].ID)})

	e, err := r.s.Export()
	if err != nil {
		t.Fatal(err)
	}
	history, _ := json.Marshal(e.History)
	for _, name := range []string{"mile", "MILE", "Chess", "Finished"} {
		if strings.Contains(string(history), name) {
			t.Fatalf("history repeats %q: %s", name, history)
		}
	}
}

// Older versions also wrote when a link with no wait was satisfied.
func TestALinkWithNoWaitDroppedBeforeConvertingFreesItsTaskWhenPutBack(t *testing.T) {
	r := oldPlanner(t, datedSchemas, "2027-03-03",
		cardRow{id: "first", card: "someday", done: true}.insert(),
		cardRow{id: "next", card: "someday"}.insert(),
		cardRow{id: "removed", card: "someday", archived: true}.insert(),
		waitRow("w", "next", "first", 0, "2027-02-20T10:00:00Z"),
		"UPDATE links SET detached_by = 'old-removal'")
	r.open()
	r.do(planner.Command{Type: "undo_remove", UndoActionID: "old-removal"})
	v := r.list(inEventually)
	equal(t, "waiting", ids(v.Waiting), []string{})
	equal(t, "can start", len(v.Open), 2)
}

func TestUpgradeFromEveryOlderSchemaKeepsEverything(t *testing.T) {
	for version := 1; version <= datedSchemas; version++ {
		rows := []string{
			cardRow{id: "first", card: "day:2027-03-01", done: true}.insert(),
			cardRow{id: "second", card: "day:2027-03-03"}.insert(),
			cardRow{id: "gone", card: "someday", archived: true}.insert(),
			waitRow("w", "second", "first", 3, "2027-03-04T06:00:00Z"),
			`INSERT INTO conditions VALUES ('c', 'gone', 'a reply', 0, '', '2027-03-09')`,
			`INSERT INTO birthdays VALUES ('b', 'Sam Example', 3, 5, '2027-03-05', 12), ('leap', 'Robin Example', 2, 29, '', 13)`,
			`INSERT INTO contacts (id, name, flagged, last_contacted, rev) VALUES ('k', 'Alex Example', 1, '2027-02-01', 14)`,
			`INSERT INTO receipts VALUES ('old-action', 'second', '2027-03-01T15:00:00Z')`,
			`INSERT INTO events (subject_id, subject_type, other_id, action_id, at, planning_date, action, source, from_card, to_card, data)
				VALUES ('second', 'task', '', 'a', '2027-03-01T15:00:00Z', '2027-03-01', 'created', 'owner', '', 'day:2027-03-01', '{}'),
				('second', 'task', '', '', '2027-03-02T06:00:00Z', '2027-03-02', 'carried_over', 'rule', 'day:2027-03-01', 'day:2027-03-02', '{}'),
				('b', 'birthday', '', 'x', '2027-03-02T06:00:00Z', '2027-03-02', 'contacted', 'owner', '', '', '{}')`,
		}
		if version >= 3 {
			rows = append(rows, `UPDATE tasks SET before_move='{"ActionID":"x","Card":{"kind":"day","period":"2027-03-01"}}' WHERE id='second'`)
		}
		r := oldPlanner(t, version, "2027-03-03", rows...)
		r.open()
		check := func(s *Store) {
			t.Helper()
			e, err := s.Export()
			if err != nil {
				t.Fatal(err)
			}
			equal(t, "records", []int{len(e.Tasks), len(e.Links), len(e.Annual), len(e.Contacts), len(e.Topics)},
				[]int{3, 1, 2, 1, 0})
			equal(t, "what a removed task waited for", e.Tasks["gone"].Note, "Waited for a reply")
			equal(t, "events", len(e.History), 3+3)
			equal(t, "settings", e.Settings, planner.Settings{TimeZone: testZone, DueSoonDays: 9, GapDays: 3, AnnualNotice: 4})
			equal(t, "birthday", *e.Annual["b"], planner.Annual{ID: "b", Name: "Sam Example Birthday", Month: 3, Day: 5,
				SettledFor: "2027-03-05", Rev: e.Annual["b"].Rev})
			for id, rev := range map[string]int64{"second": e.Tasks["second"].Rev, "b": e.Annual["b"].Rev, "leap": e.Annual["leap"].Rev} {
				if rev <= 40 {
					t.Errorf("%s kept the revision an open page may hold: %d", id, rev)
				}
			}
			if e.Tasks["second"].BeforeMove != nil {
				t.Error("a move from an old card can still be undone")
			}
			equal(t, "wait", []any{e.Links["w"].Released, e.Links["w"].EndsAt.Format(time.RFC3339)}, []any{false, "2027-03-04T06:00:00Z"})
		}
		check(r.s)
		history := r.detail("second").History
		last := history[len(history)-1]
		equal(t, "converted entry", []any{last.Action, last.Source, last.From, last.To}, []any{"converted", planner.Rule, "day:2027-03-03", "soon"})
		equal(t, "old entry", history[1].From, "day:2027-03-01")
		equal(t, "retry", r.do(planner.Command{ID: "old-action", Type: "complete", TaskID: "second"}).Duplicate, true)
		equal(t, "asks instead of ending", []any{len(r.board().Attention.Asks), len(r.visit("2027-03-04 09:00").Attention.Asks)}, []any{0, 1})

		// The backup made first still has the old schema, and both ways of
		// restoring it convert it again.
		list, err := r.s.Backups()
		if err != nil {
			t.Fatal(err)
		}
		equal(t, "backups", []any{len(list), list[0].Kind}, []any{1, KindMigration})
		seen := r.task("second").Rev
		if err := r.s.Restore(list[0].Name, true); err != nil {
			t.Fatal(err)
		}
		check(r.s)
		if r.task("second").Rev <= seen {
			t.Error("a restored revision could match an open screen")
		}
		dir := filepath.Join(t.TempDir(), "recovered")
		if err := RestoreTo(r.s.backupPath(list[0].Name), dir); err != nil {
			t.Fatal(err)
		}
		s, err := Open(Options{Dir: dir, Zone: testZone, Now: r.opt.Now})
		if err != nil {
			t.Fatal(err)
		}
		check(s)
		s.Close()
		r.s.Close()
	}
}

func TestTheTypeOfAYearlyDateJoinsItsName(t *testing.T) {
	r := oldPlanner(t, datedSchemas+1, "2027-03-03", `INSERT INTO annual VALUES
		('a', 'Sam', 'birthday', 3, 5, 4, '2027-03-05', '2027-03-03', 11),
		('b', 'Dan and Em', 'anniversary', 6, 12, NULL, '', '', 12),
		('c', 'Renew the pass', 'other', 9, 1, 30, '', '', 13),
		('d', 'Robin’s BIRTHDAY', 'birthday', 10, 2, NULL, '', '', 14)`)
	r.open()
	names := []string{}
	for _, a := range r.annual() {
		names = append(names, a.Name)
		if a.Rev <= 40 {
			t.Errorf("%s kept the revision an open page may hold: %d", a.Name, a.Rev)
		}
	}
	equal(t, "names", names, []string{"Sam Birthday", "Dan and Em Anniversary", "Renew the pass", "Robin’s BIRTHDAY"})
	equal(t, "still settled", len(r.board().Attention.AnnualDone), 1)
	equal(t, "own notice", *r.annual()[0].Notice, 4)
}

// listRow is a task as versions with lists and one highlight stored it.
type listRow struct {
	id, text, note, deadline string
	home                     planner.Home
	position                 int
	circled, done, inNow     bool
	nowPosition              int
}

func (l listRow) insert() string {
	flag := map[bool]int{true: 1}
	completedAt, completedOn := "", ""
	if l.done {
		completedAt, completedOn = "2027-03-01T15:00:00Z", "2027-03-01"
	}
	return fmt.Sprintf(`INSERT INTO tasks (id, text, note, grp, icon, warn, home_kind, topic_id, position, in_now, now_position,
		numbered, circled, deadline, deadline_time, done, completed_at, completed_on, archived, archived_at, archived_by,
		created_at, updated_at, rev, before_move)
		VALUES ('%s', '%s', '%s', '', '', 0, '%s', nullif('%s', ''), %d, %d, %d, 0, %d, '%s', '', %d, '%s', '%s', 0, '', '',
		'2027-01-01T10:00:00Z', '2027-01-01T10:00:00Z', 7, '')`,
		l.id, l.text, l.note, l.home.Kind, l.home.TopicID, l.position, flag[l.inNow], l.nowPosition,
		flag[l.circled], l.deadline, flag[l.done], completedAt, completedOn)
}

func TestHighlightsBecomePriorityAndYearlyDatesAreKept(t *testing.T) {
	r := oldPlanner(t, oneHighlight, "2027-03-01",
		`INSERT INTO topics VALUES ('trip', 'Trip', 'soon', 0, 0, 5)`,
		listRow{id: "plain", text: "Plain", home: inNow}.insert(),
		listRow{id: "marked", text: "Marked", home: inNow, position: 1, circled: true}.insert(),
		listRow{id: "today", text: "Today", home: inNow, position: 2, circled: true, deadline: "2027-03-01"}.insert(),
		listRow{id: "packed", text: "Pack", home: inTopic("trip"), circled: true, inNow: true, nowPosition: 3}.insert(),
		`INSERT INTO annual (id, name, month, day, notice_days, settled_for, settled_on, rev) VALUES
			('sam', 'Sam Birthday', 3, 2, NULL, '', '', 11),
			('robin', 'Robin Birthday', 3, 1, 4, '2027-03-01', '2027-03-01', 12)`)
	r.open()
	export := func() Export {
		t.Helper()
		e, err := r.s.Export()
		if err != nil {
			t.Fatal(err)
		}
		return e
	}
	e := export()
	equal(t, "format", e.Format, "horizon-v3")
	for id, want := range map[string]planner.Level{"plain": planner.NoLevel, "marked": planner.Priority, "today": planner.Priority, "packed": planner.Priority} {
		equal(t, id, []any{e.Tasks[id].Level, e.Tasks[id].Rev}, []any{want, 7})
	}
	equal(t, "yearly date", *e.Annual["sam"], planner.Annual{ID: "sam", Name: "Sam Birthday", Month: 3, Day: 2, Rev: 11})
	equal(t, "topic", *e.Topics["trip"], planner.Topic{ID: "trip", Name: "Trip", List: planner.Soon, Rev: 5})
	robin := e.Annual["robin"]
	equal(t, "checked off", []any{*robin.Notice, robin.SettledFor, robin.SettledOn, robin.PlacedFor}, []any{4, "2027-03-01", "2027-03-01", ""})
	equal(t, "what is due today is urgent", ids(r.list(inNow).Open), []string{"today", "marked", "packed", "plain"})

	list, err := r.s.Backups()
	if err != nil {
		t.Fatal(err)
	}
	equal(t, "backup made first", []any{len(list), list[0].Kind}, []any{1, KindMigration})
	dir := filepath.Join(t.TempDir(), "recovered")
	if err := RestoreTo(r.s.backupPath(list[0].Name), dir); err != nil {
		t.Fatal(err)
	}
	r.opt.Dir = dir
	r.restart()
	equal(t, "converted again from the backup", export().Tasks["marked"].Level, planner.Priority)
}

func TestOutsideWaitsBecomeTasksAndLinkedTasksJoinATopic(t *testing.T) {
	const visa, tickets, roofer, pack, bake, eat, bags, alone, finished = "visa", "tickets", "roofer", "pack", "bake", "eat", "bags", "alone", "finished"
	old, trip := inTopic("old"), inTopic("trip")
	link := func(task, prereq string) string {
		return fmt.Sprintf(`INSERT INTO links (id, task_id, prereq_id, delay_kind, delay_n, ends_at, ask_on, released, detached_by, created_by)
			VALUES ('%s-%s', '%s', '%s', '', 0, '', '', 0, '', '')`, task, prereq, task, prereq)
	}
	r := oldPlanner(t, outsideWaits, "2027-03-01",
		`INSERT INTO topics VALUES ('old', 'Old trip', 'soon', 0, 1, 5), ('trip', 'Trip', 'eventually', 0, 0, 6)`,
		listRow{id: visa, text: "Get a visa", home: old, done: true}.insert(),
		listRow{id: tickets, text: "Print the tickets", home: inSoon, position: 1}.insert(),
		listRow{id: roofer, text: "Choose a roofer", home: inSoon, position: 2}.insert(),
		listRow{id: pack, text: "Pack", home: trip}.insert(),
		listRow{id: bake, text: "Bake", home: inEventually, position: 1}.insert(),
		listRow{id: eat, text: "Eat", home: inEventually, position: 2}.insert(),
		listRow{id: bags, text: "Buy bags", home: inNow}.insert(),
		listRow{id: alone, text: "Alone", home: inSoon, position: 3}.insert(),
		listRow{id: finished, text: "Finished", home: inSoon, position: 4, note: "By the door", done: true}.insert(),
		`INSERT INTO conditions VALUES ('a', 'roofer', 'the second estimate', 0, '', '2027-03-05'), ('b', 'alone', 'a reply', 1, '', ''),
			('c', 'finished', 'the paint', 0, '', '')`,
		// Linked to a topic no longer in use, and to one that is.
		link(eat, bake), link(pack, bags), link(tickets, visa), link(tickets, pack))
	r.open()

	r.wantHome(roofer, inSoon)
	estimate := r.task(r.task(roofer).Blockers[0].PrereqID)
	equal(t, "ordinary task", []any{estimate.Text, estimate.Deadline, estimate.Home, r.task(roofer).Status}, []any{"Get the second estimate", "2027-03-05", inSoon, "waiting"})
	complete(r, estimate.ID)
	equal(t, "freed", r.task(roofer).Status, "open")

	r.wantHome(bags, trip)
	equal(t, "still in Now", ids(r.list(inNow).Open), []string{bags})
	r.wantHome(tickets, trip)
	r.wantHome(bake, inEventually)
	r.wantHome(eat, inEventually)
	equal(t, "no new topics", []int{len(r.list(inSoon).Topics), len(r.list(inEventually).Topics)}, []int{0, 1})
	r.wantHome(alone, inSoon)
	equal(t, "nothing new to wait for", r.task(alone).Status, "open")
	equal(t, "note", r.task(finished).Note, "By the door\nWaited for the paint")
}

func TestStepsAreCountedOnceWhereTasksShareThoseBeforeThem(t *testing.T) {
	// Each waits for the two before it. Following every path would never end.
	tasks := []*linkedTask{{}, {}}
	for i := 2; i < 80; i++ {
		tasks = append(tasks, &linkedTask{before: []*linkedTask{tasks[i-2], tasks[i-1]}})
	}
	equal(t, "steps", tasks[79].stepsBefore(), 78)
}

func TestAFailedConversionLeavesTheOldPlannerUsable(t *testing.T) {
	r := oldPlanner(t, datedSchemas, "2027-03-03", cardRow{id: "kept", project: "Example", card: "day:2027-03-03"}.insert())
	broken := r.opt
	broken.migrations = append(append([]step{}, migrations...), step{sql: "BROKEN"})
	if _, err := Open(broken); err == nil {
		t.Fatal("a broken upgrade succeeded")
	}
	db, err := openDB(filepath.Join(r.opt.Dir, dbFile))
	if err != nil {
		t.Fatal(err)
	}
	version, err := pragmaInt(db, "user_version")
	var card string
	err = errors.Join(err, db.QueryRow("SELECT card_kind FROM tasks WHERE id='kept'").Scan(&card), db.Close())
	if err != nil {
		t.Fatal(err)
	}
	equal(t, "untouched", []any{version, card}, []any{datedSchemas, "day"})
	r.at("2027-03-03 09:01")
	r.open()
	equal(t, "topic", r.task("kept").Topic, "Example")
}

func TestAFirstStartThatStoppedBeforeItsSettingsConverts(t *testing.T) {
	for version := 1; version <= len(migrations); version++ {
		dir := t.TempDir()
		db, err := openDB(filepath.Join(dir, dbFile))
		if err != nil {
			t.Fatal(err)
		}
		if err := errors.Join(migrate(db, 0, migrations[:version], time.Now()), db.Close()); err != nil {
			t.Fatal(err)
		}
		s, err := Open(Options{Dir: dir, Zone: testZone})
		if err != nil {
			t.Fatal(err)
		}
		b, err := s.Board()
		if err != nil {
			t.Fatal(err)
		}
		equal(t, "settings", b.Settings, planner.DefaultSettings(testZone))
		s.Close()
	}
}
