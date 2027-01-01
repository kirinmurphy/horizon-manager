// Package legacy copies the original Python planner's records into a new v1
// store. It never writes to the original, and stops rather than guess.
package legacy

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/planner"
	"github.com/kirinmurphy/horizon-manager/internal/store"
)

const (
	// ReportFile is the private account of what an import did, or why it stopped.
	ReportFile = "import-report.json"
	keepDir    = "import-source"
)

type Options struct {
	From string // the Python planner's data directory
	To   string // a new v1 data directory
	Zone string
	// Date is the day the import counts from.
	Date planner.Date
	// Place says whether the topic made of each project list goes in Soon or Eventually.
	Place map[string]planner.HomeKind
	// Accept lists record IDs whose reported fallback the owner agreed to.
	Accept map[string]bool
	Now    time.Time
}

// Finding is one thing the owner should know about a record.
type Finding struct {
	RecordID string `json:"recordId"`
	List     string `json:"list,omitempty"`
	Text     string `json:"text,omitempty"`
	What     string `json:"what"`
	// Fallback is what accepting this record would do; empty when it cannot be accepted.
	Fallback string `json:"fallback,omitempty"`
}

type Mapping struct {
	RecordID string `json:"recordId"`
	From     string `json:"from"`
	To       string `json:"to"`
}

type Report struct {
	Status      string         `json:"status"` // imported or stopped
	Source      string         `json:"source"`
	Date        planner.Date   `json:"migrationDate"`
	Zone        string         `json:"timeZone"`
	Records     int            `json:"records"`
	Counts      map[string]int `json:"counts"`
	Mapped      []Mapping      `json:"mapped"`
	Corrections []Finding      `json:"corrections"`
	Notes       []Finding      `json:"notes"`
	Unresolved  []Finding      `json:"unresolved"`
}

// ErrUnresolved means the report lists records that need the owner's answer.
var ErrUnresolved = errors.New("some records need an answer before they can be imported")

// Import copies the source and activates the result only when every record is
// accounted for and reads back correctly.
func Import(opt Options) (Report, error) {
	if err := store.CheckDataDir(opt.To); err != nil {
		return Report{}, err
	}
	loc, err := planner.LoadZone(opt.Zone)
	if err != nil {
		return Report{}, err
	}
	if opt.Date > planner.DateOf(opt.Now.In(loc)) {
		return Report{}, errors.New("the migration date cannot be in the future")
	}
	src, err := findSource(opt.From)
	if err != nil {
		return Report{}, err
	}
	claim, err := store.ClaimUnused(opt.To)
	if err != nil {
		return Report{}, err
	}
	defer claim.Close()
	if err := src.take(opt.From, filepath.Join(opt.To, keepDir)); err != nil {
		return Report{}, err
	}
	m := newMapper(opt, loc, src)
	m.mapAll()
	if len(m.report.Unresolved) > 0 {
		m.report.Status = "stopped"
		return m.report, errors.Join(ErrUnresolved, writeReport(opt.To, m.report))
	}
	// The report comes before activation: failing to write it afterwards would
	// leave a planner that a second try refuses to replace.
	reported := false
	err = claim.CreateImported(m.state, m.events, m.originals, opt.Now, func(saved *planner.State) error {
		if err := reconcile(src, m, saved); err != nil {
			return err
		}
		m.report.Status = "imported"
		err := writeReport(opt.To, m.report)
		reported = err == nil
		return err
	})
	if err != nil {
		m.report.Status = "stopped"
		if reported {
			err = errors.Join(err, os.Remove(filepath.Join(opt.To, ReportFile)))
		}
	}
	return m.report, err
}

func writeReport(dir string, r Report) error {
	raw, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, ReportFile), raw, 0o600)
}

type mapper struct {
	opt       Options
	loc       *time.Location
	src       source
	state     *planner.State
	events    []planner.Event
	originals []store.LegacyRecord
	report    Report
	// placed holds every task in the order its home will show it.
	placed []placedTask
}

// placedTask is a task with what decides its order: Today's before This Week's,
// while they are open.
type placedTask struct {
	*planner.Task
	rank int
}

func newMapper(opt Options, loc *time.Location, src source) *mapper {
	return &mapper{opt: opt, loc: loc, src: src,
		state: planner.NewState(planner.DefaultSettings(opt.Zone)),
		report: Report{Source: opt.From, Date: opt.Date, Zone: opt.Zone, Records: len(src.items),
			Counts: map[string]int{}, Mapped: []Mapping{}, Corrections: []Finding{}, Notes: []Finding{}, Unresolved: []Finding{}},
	}
}

func (m *mapper) mapAll() {
	m.state.LastDate = m.opt.Date
	m.mapSettings()
	for _, i := range m.src.items {
		m.keep("item:"+i.ID, "item", i)
		m.mapItem(i)
	}
	m.orderTasks()
	for _, l := range m.src.meta {
		m.keep("list_meta:"+l.ListID, "list_meta", l)
		m.note(Finding{RecordID: "list_meta:" + l.ListID, List: l.ListID,
			What: "The list's header and extra sections have no place in v1. They are kept with the original records."})
	}
	m.keep("config", "config", m.src.config.text)
}

func (m *mapper) keep(id, kind string, v any) {
	raw, err := json.Marshal(v)
	if err != nil {
		// Every kept value is plain strings, numbers and JSON already checked.
		panic(err)
	}
	m.originals = append(m.originals, store.LegacyRecord{RecordID: id, Kind: kind, Payload: raw})
}

func (m *mapper) note(f Finding) { m.report.Notes = append(m.report.Notes, f) }

// ask reports a problem and says whether the owner already accepted its fallback.
func (m *mapper) ask(f Finding) bool {
	if f.Fallback != "" && m.opt.Accept[f.RecordID] {
		f.What += " Accepted: " + f.Fallback
		m.report.Corrections = append(m.report.Corrections, f)
		return true
	}
	m.report.Unresolved = append(m.report.Unresolved, f)
	return false
}

func (m *mapper) mapSettings() {
	s := &m.state.Settings
	if d := m.src.config.Transfer.EscalationWindowDays; d != nil {
		s.DueSoonDays = m.window("deadline-window", "The deadline window", max(s.DueSoonDays, *d))
	}
	leads := map[int]bool{}
	for _, l := range m.src.config.Lists {
		if l.isBirthdays() {
			lead := 2 // the Python default
			if l.Escalation.TodayWindow != nil {
				lead = m.window("reminder-window:"+l.ID, fmt.Sprintf("The reminder window of list %q", l.ID), *l.Escalation.TodayWindow)
			}
			leads[lead] = true
			s.AnnualNotice = lead
		}
	}
	if len(leads) > 1 {
		longest := 0
		for lead := range leads {
			longest = max(longest, lead)
		}
		s.AnnualNotice = longest
		m.ask(Finding{RecordID: "birthday-lead", What: "Birthday lists use different reminder windows, and v1 has one.",
			Fallback: fmt.Sprintf("use %d days for every birthday", longest)})
	}
}

// window fits a number of days into what v1 allows, and asks when that changes it.
func (m *mapper) window(id, what string, days int) int {
	fits := min(max(days, 0), 60)
	if fits != days {
		m.ask(Finding{RecordID: id, What: fmt.Sprintf("%s is %d days, and v1 allows 0 to 60.", what, days),
			Fallback: fmt.Sprintf("use %d days", fits)})
	}
	return fits
}

func (l listConfig) isBirthdays() bool { return l.Kind == "registry" && l.DateKind == "mmdd" }

func (m *mapper) finding(i item, what, fallback string) Finding {
	return Finding{RecordID: i.ID, List: i.ListID, Text: i.Text, What: what, Fallback: fallback}
}

func (m *mapper) mapped(i item, kind, to string) {
	m.report.Counts[kind]++
	m.report.Mapped = append(m.report.Mapped, Mapping{i.ID, i.ListID, to})
}

func (m *mapper) mapItem(i item) {
	if i.Status != "active" && i.Status != "done" {
		m.ask(m.finding(i, fmt.Sprintf("Unknown status %q.", i.Status), ""))
		return
	}
	// The Python planner moves completed work to Today and remembers its list.
	origin := i.ListID
	if i.Status == "done" && i.SourceList != "" {
		origin = i.SourceList
	}
	l, known := m.src.config.list(origin)
	if l.Kind == "registry" {
		// A contact's high mark becomes its reminder; a birthday has nothing like it.
		if i.Subheader != "" || i.Icon != "" || i.Warn || i.High && l.isBirthdays() {
			m.note(m.finding(i, "Its group, icon or marks are kept only with the original record.", ""))
		}
		if l.isBirthdays() {
			m.mapBirthday(i)
		} else {
			m.mapContact(i, i.Due != "")
		}
		return
	}
	m.mapTask(i, l, known)
}

// ---- tasks ----

var fullDate = regexp.MustCompile(`^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$`)
var dateInText = regexp.MustCompile(`@?\b(\d{4}-)?\d{2}-\d{2}\b`)

func splitDate(s string) (planner.Date, string, bool) {
	parts := fullDate.FindStringSubmatch(s)
	if parts == nil {
		return "", "", false
	}
	d, err := planner.ParseDate(parts[1])
	if err != nil {
		return "", "", false
	}
	if parts[2] != "" {
		if _, err := time.Parse("15:04", parts[2]); err != nil {
			return "", "", false
		}
	}
	return d, parts[2], true
}

func (m *mapper) mapTask(i item, l listConfig, known bool) {
	t := &planner.Task{ID: i.ID, Text: i.Text, Group: i.Subheader, Icon: i.Icon, Warn: i.Warn}
	if i.High {
		t.Level = planner.Priority
	}
	// Only finished work can have lost the list it came from.
	single, isSingle := map[string]planner.HomeKind{"today": planner.Now, "this-week": planner.Now,
		"this-month": planner.Soon, "": planner.Now}[l.ID]
	list, isPlaced := m.opt.Place[l.ID]
	ok, rank := true, 0
	if l.ID == "this-week" && i.Status == "active" {
		rank = 1
	}
	if i.Status == "done" {
		ok = m.finish(i, t, known)
	}
	switch {
	case isSingle && (known || i.Status == "done"):
		t.Home = planner.Home{Kind: single}
	case i.Status == "done", isPlaced:
		t.Home = m.topicHome(l.label(), list, i.Status == "active")
	case known:
		ok = m.ask(m.finding(i, fmt.Sprintf("List %q becomes a topic. Choose where it goes with --place %s=soon or --place %s=eventually.", l.ID, l.ID, l.ID), ""))
	default:
		ok = m.ask(m.finding(i, fmt.Sprintf("List %q is not in the configuration. Choose where its topic goes with --place %s=soon or --place %s=eventually.", l.ID, l.ID, l.ID), ""))
	}
	if i.Due != "" {
		var valid bool
		if t.Deadline, t.DeadlineTime, valid = splitDate(i.Due); !valid {
			ok = m.ask(m.finding(i, fmt.Sprintf("The deadline %q is not a full date.", i.Due), "import it without a deadline")) && ok
		}
	} else if dateInText.MatchString(i.Text) {
		m.note(m.finding(i, "The text mentions a date, which was not turned into a deadline.", ""))
	}
	ok = m.timestamps(i, t) && ok
	if !ok {
		return
	}
	m.placed = append(m.placed, placedTask{t, rank})
	m.state.Tasks[t.ID] = t
	m.recordImport(t.ID, "task", t.Home.String())
	m.mapped(i, "tasks", m.describe(t.Home))
}

// describe names a home for the report, which is private and may hold names.
func (m *mapper) describe(h planner.Home) string {
	if topic := m.state.Topics[h.TopicID]; topic != nil {
		return "topic " + topic.Name
	}
	return string(h.Kind)
}

// topicHome finds or makes the topic for a project list. Lists whose names
// differ only in case share one. A topic with no active work is archived, and
// Soon wins when the lists that share it were placed differently.
func (m *mapper) topicHome(name string, list planner.HomeKind, active bool) planner.Home {
	var topic *planner.Topic
	for _, t := range m.state.Topics {
		if strings.EqualFold(t.Name, name) {
			topic = t
		}
	}
	if topic == nil {
		topic = &planner.Topic{ID: store.NewID(), Name: name, List: list, Position: len(m.state.Topics), Archived: true}
		m.state.Topics[topic.ID] = topic
	}
	if topic.List == "" || list == planner.Soon {
		topic.List = list
	}
	topic.Archived = topic.Archived && !active
	return planner.Home{Kind: planner.InTopic, TopicID: topic.ID}
}

func (m *mapper) orderTasks() {
	slices.SortStableFunc(m.placed, func(a, b placedTask) int { return a.rank - b.rank })
	ends := map[planner.Home]int{}
	// A list's topics go above its tasks, in the one order they share. They were
	// numbered as they were found.
	for _, t := range m.state.Topics {
		// Lists with only finished work can have been placed nowhere.
		t.List = cmp.Or(t.List, planner.Soon)
		h := planner.Home{Kind: t.List}
		ends[h] = max(ends[h], t.Position+1)
	}
	for _, t := range m.placed {
		t.Position = ends[t.Home]
		ends[t.Home]++
	}
}

// finish marks a task as done on the day the original says.
func (m *mapper) finish(i item, t *planner.Task, known bool) bool {
	t.Done = true
	if !known {
		m.note(m.finding(i, fmt.Sprintf("Its original list %q is no longer configured. The name is kept as its topic.", i.SourceList), ""))
	}
	d, clock, valid := splitDate(i.CompletedAt)
	if !valid {
		return m.ask(m.finding(i, "It is completed, but has no completion date.", "keep it as completed, with no date"))
	}
	t.CompletedOn = d
	t.CompletedAt = d.StartIn(m.loc).UTC()
	if clock != "" {
		at, _ := time.ParseInLocation("2006-01-02 15:04", string(d)+" "+clock, m.loc)
		t.CompletedAt = at.UTC()
	}
	return true
}

func (m *mapper) timestamps(i item, t *planner.Task) bool {
	for _, f := range []struct {
		to   *time.Time
		from string
	}{{&t.CreatedAt, i.CreatedAt}, {&t.UpdatedAt, i.UpdatedAt}} {
		// The Python planner writes local time without an offset.
		at, err := time.ParseInLocation("2006-01-02T15:04:05", f.from, m.loc)
		if err != nil {
			at, err = time.Parse(time.RFC3339Nano, f.from)
		}
		if err != nil {
			if !m.ask(m.finding(i, fmt.Sprintf("The timestamp %q cannot be read.", f.from), "use the import time")) {
				return false
			}
			at = m.opt.Now
		}
		*f.to = at.UTC()
	}
	return true
}

// ---- people ----

var monthDay = regexp.MustCompile(`^(?:\d{4}-)?(\d{2})-(\d{2})$`)
var monthDayInText = regexp.MustCompile(`@(\d{2}-\d{2})\b`)

// withoutDate removes one "@MM-DD" from a name.
func withoutDate(text, date string) string {
	return strings.Join(strings.Fields(strings.ReplaceAll(text, "@"+date, "")), " ")
}

// birthdayName says what a yearly date is, which its list no longer does.
func birthdayName(person string) string {
	if strings.Contains(strings.ToLower(person), "birthday") {
		return person
	}
	return strings.TrimSpace(person + " Birthday")
}

func (m *mapper) mapBirthday(i item) {
	b := &planner.Annual{ID: i.ID, Name: birthdayName(strings.TrimSpace(i.Text))}
	value, correction := i.Due, ""
	if found := monthDayInText.FindStringSubmatch(i.Text); found != nil {
		switch {
		case value == "":
			value = found[1]
			correction = "The birthday was only in the text. It is now stored as " + value + "."
		case strings.HasSuffix(value, found[1]):
			correction = "The birthday was also in the text. It is now stored only as the date."
		}
		if correction != "" {
			b.Name = birthdayName(withoutDate(i.Text, found[1]))
		}
	}
	parts := monthDay.FindStringSubmatch(value)
	if parts != nil {
		fmt.Sscan(strings.TrimLeft(parts[1], "0"), &b.Month)
		fmt.Sscan(strings.TrimLeft(parts[2], "0"), &b.Day)
	}
	switch {
	case parts == nil || !planner.ValidMonthDay(b.Month, b.Day):
		what := "This birthday has no date."
		if value != "" {
			what = fmt.Sprintf("The birthday %q is not a real month and day.", value)
		}
		if m.ask(m.finding(i, what, "keep the name as a contact without a birthday")) {
			m.addContact(i, strings.TrimSpace(i.Text))
		}
		return
	case len(value) > 5:
		if !m.ask(m.finding(i, fmt.Sprintf("The birthday %q includes a year, which v1 does not store.", value), "keep only the month and day")) {
			return
		}
	}
	if correction != "" {
		m.report.Corrections = append(m.report.Corrections, m.finding(i, correction, ""))
	}
	if i.Status == "done" {
		m.note(m.finding(i, "It was marked done on "+i.CompletedAt+". The birthday stays in the annual list.", ""))
	}
	m.state.Annual[b.ID] = b
	m.recordImport(b.ID, "annual", "")
	m.mapped(i, "birthdays", fmt.Sprintf("birthday %02d-%02d", b.Month, b.Day))
}

func (m *mapper) mapContact(i item, dated bool) {
	if dated && !m.ask(m.finding(i, fmt.Sprintf("This contact has the date %q, which v1 contacts do not store.", i.Due), "keep the contact without the date")) {
		return
	}
	m.addContact(i, strings.TrimSpace(i.Text))
}

func (m *mapper) addContact(i item, name string) {
	c := &planner.Contact{ID: i.ID, Name: name, Flagged: i.High && i.Status == "active"}
	if d, _, ok := splitDate(i.CompletedAt); ok && i.Status == "done" {
		c.LastContacted = d
	}
	m.state.Contacts[c.ID] = c
	m.recordImport(c.ID, "contact", "")
	m.mapped(i, "contacts", "contact")
}

// recordImport starts a record's history with the one fact known now: that it
// was imported. Nothing about its past is inferred.
func (m *mapper) recordImport(id, kind, home string) {
	m.events = append(m.events, planner.Event{SubjectID: id, SubjectType: kind, At: m.opt.Now.UTC().Round(0),
		PlanningDate: planner.DateOf(m.opt.Now.In(m.loc)), Action: "imported", Source: planner.Imported, To: home})
}

// ---- reconciliation ----

// reconcile checks what was saved against the source rows, by ID and record
// type, independently of how the mapper built it.
func reconcile(src source, m *mapper, saved *planner.State) error {
	found := len(saved.Tasks) + len(saved.Annual) + len(saved.Contacts)
	if found != len(src.items) {
		return fmt.Errorf("the original has %d records but %d were saved", len(src.items), found)
	}
	last := map[string]*planner.Task{}
	for _, i := range src.items {
		t, b, c := saved.Tasks[i.ID], saved.Annual[i.ID], saved.Contacts[i.ID]
		switch {
		case t != nil:
			wrong := t.Text != i.Text || t.Done != (i.Status == "done") || (t.Level == planner.Priority) != i.High || t.Warn != i.Warn ||
				t.Icon != i.Icon || t.Group != i.Subheader
			if !m.opt.Accept[i.ID] {
				wrong = wrong || strings.TrimSpace(string(t.Deadline)+" "+t.DeadlineTime) != i.Due ||
					t.Done && !strings.HasPrefix(i.CompletedAt, string(t.CompletedOn))
			}
			if wrong {
				return fmt.Errorf("task %s was not saved as it was", i.ID)
			}
			from := i.ListID + "/" + i.Status + "/" + t.Home.String()
			if before := last[from]; before != nil && before.Position >= t.Position {
				return fmt.Errorf("task %s lost its place in the order", i.ID)
			}
			last[from] = t
		case b != nil:
			date := fmt.Sprintf("%02d-%02d", b.Month, b.Day)
			if !strings.Contains(i.Due+" "+i.Text, date) || withoutDate(b.Name, date) != birthdayName(withoutDate(i.Text, date)) {
				return fmt.Errorf("birthday %s was not saved as it was", i.ID)
			}
		case c != nil:
			if c.Name != strings.TrimSpace(i.Text) || c.Flagged != (i.High && i.Status == "active") {
				return fmt.Errorf("contact %s was not saved as it was", i.ID)
			}
		default:
			return fmt.Errorf("record %s is missing", i.ID)
		}
	}
	return nil
}
