package planner

import (
	"strings"
	"time"
	"unicode/utf8"
)

// Command is one owner action. Pointer fields distinguish "leave alone" from
// "clear".
type Command struct {
	ID   string `json:"id"`
	Type string `json:"type"`

	TaskID string `json:"taskId,omitempty"`
	// Rev is the revision of the task, topic, yearly date or contact the owner saw.
	Rev *int64 `json:"rev,omitempty"`
	// ListRev is the order the owner saw when reordering.
	ListRev string `json:"listRev,omitempty"`

	Text         *string `json:"text,omitempty"`
	Note         *string `json:"note,omitempty"`
	Deadline     *string `json:"deadline,omitempty"`
	DeadlineTime *string `json:"deadlineTime,omitempty"`
	// Level is the one the owner gives a task, or the one that orders a topic in its
	// new place.
	Level *Level `json:"level,omitempty"`

	// Home is where a task goes, or the list being ordered. A move to a topic
	// without an ID creates one called Name, and so does linking single tasks.
	Home *Home `json:"home,omitempty"`
	// InNow false takes a topic's task out of Now, or keeps it out as it moves.
	InNow    *bool  `json:"inNow,omitempty"`
	BeforeID string `json:"beforeId,omitempty"`
	// Confirm accepts the consequence a previous refusal described.
	Confirm bool `json:"confirm,omitempty"`
	Undo    bool `json:"undo,omitempty"`

	TopicID string   `json:"topicId,omitempty"`
	List    HomeKind `json:"list,omitempty"`
	// Choice says what happens to the open tasks of an archived topic: keep or remove.
	Choice string `json:"choice,omitempty"`
	// Seen lists the open tasks the owner was asked about.
	Seen []string `json:"seen,omitempty"`

	PrereqID string  `json:"prereqId,omitempty"`
	LinkID   string  `json:"linkId,omitempty"`
	Delay    *Delay  `json:"delay,omitempty"`
	AskOn    *string `json:"askOn,omitempty"`

	// Resolutions answers, per link, what happens to work waiting on a task
	// that is being removed.
	Resolutions  map[string]Resolution `json:"resolutions,omitempty"`
	UndoActionID string                `json:"undoActionId,omitempty"`

	PersonID string  `json:"personId,omitempty"`
	AnnualID string  `json:"annualId,omitempty"`
	Name     *string `json:"name,omitempty"`
	Month    int     `json:"month,omitempty"`
	Day      int     `json:"day,omitempty"`
	Notice   *int    `json:"notice,omitempty"`
	Flagged  *bool   `json:"flagged,omitempty"`
	// On is the occurrence a yearly reminder was about.
	On       Date            `json:"on,omitempty"`
	Settings *SettingsChange `json:"settings,omitempty"`
}

// SettingsChange names only the settings to change, so that saving one never
// restores an old value of another.
type SettingsChange struct {
	TimeZone     *string `json:"timeZone,omitempty"`
	DueSoonDays  *int    `json:"dueSoonDays,omitempty"`
	GapDays      *int    `json:"gapDays,omitempty"`
	AnnualNotice *int    `json:"annualNotice,omitempty"`
}

func (c SettingsChange) applyTo(s Settings) Settings {
	if c.TimeZone != nil {
		s.TimeZone = *c.TimeZone
	}
	if c.DueSoonDays != nil {
		s.DueSoonDays = *c.DueSoonDays
	}
	if c.GapDays != nil {
		s.GapDays = *c.GapDays
	}
	if c.AnnualNotice != nil {
		s.AnnualNotice = *c.AnnualNotice
	}
	return s
}

type Resolution struct {
	Do            string `json:"do"` // release, remove or replace
	ReplacementID string `json:"replacementId,omitempty"`
}

type handler func(*Planner, Command) (string, error)

var handlers = map[string]handler{
	"create": (*Planner).create, "create_before": (*Planner).createBefore, "edit": (*Planner).edit,
	"complete": (*Planner).complete, "reopen": (*Planner).reopen,
	"move": (*Planner).move, "undo_move": (*Planner).undoMove, "reorder": (*Planner).reorder, "mark": (*Planner).mark,
	"save_topic": (*Planner).saveTopic, "move_topic": (*Planner).moveTopic, "reorder_topic": (*Planner).reorderTopic,
	"archive_topic": (*Planner).archiveTopic, "restore_topic": (*Planner).restoreTopic, "delete_topic": (*Planner).deleteTopic,
	"link": (*Planner).link, "unlink": (*Planner).unlink, "undo_unlink": (*Planner).undoUnlink, "set_delay": (*Planner).setDelay,
	"end_wait": (*Planner).endWait, "more_time": (*Planner).moreTime,
	"remove": (*Planner).remove, "undo_remove": (*Planner).undoRemove,
	"restore": (*Planner).restore, "erase": (*Planner).erase,
	"clear_history": (*Planner).clearHistory,
	"save_annual":   (*Planner).saveAnnual, "delete_annual": (*Planner).deleteAnnual,
	"settle_annual": (*Planner).settleAnnual, "reorder_annual": (*Planner).reorderAnnual,
	"save_contact": (*Planner).saveContact, "delete_contact": (*Planner).deleteContact,
	"contact_contacted": (*Planner).contactContacted,
	"settings":          (*Planner).saveSettings,
}

// Apply runs one owner action and returns the ID of the record it created or
// changed. On error the caller must discard the State.
func (p *Planner) Apply(c Command) (string, error) {
	h, ok := handlers[c.Type]
	if !ok {
		return "", refuse(CodeInvalid, "Unknown action.")
	}
	p.actionID = c.ID
	subject, err := h(p, c)
	if err != nil {
		return "", err
	}
	p.settle()
	return subject, nil
}

// ---- lookups and validation ----

func checkRev(got *int64, current int64) error {
	if got == nil {
		return refuse(CodeInvalid, "The revision you saw is required.")
	}
	if *got != current {
		return refuse(CodeConflict, "This changed on another device since you opened it.")
	}
	return nil
}

func (p *Planner) taskAt(id string, rev *int64) (*Task, error) {
	t := p.State.Tasks[id]
	if t == nil {
		return nil, refuse(CodeNotFound, "That task no longer exists.")
	}
	return t, checkRev(rev, t.Rev)
}

func (p *Planner) openTaskAt(id string, rev *int64) (*Task, error) {
	t, err := p.taskAt(id, rev)
	if err != nil {
		return nil, err
	}
	if !t.Open() {
		return nil, refuse(CodeInvalid, "That task is not active.")
	}
	return t, nil
}

func cleanText(s *string, what string) (string, error) {
	if s == nil {
		return "", refuse(CodeInvalid, what+" is required.")
	}
	v := strings.TrimSpace(*s)
	if v == "" {
		return "", refuse(CodeInvalid, what+" is required.")
	}
	if utf8.RuneCountInString(v) > 2000 {
		return "", refuse(CodeInvalid, what+" is too long.")
	}
	return v, nil
}

const maxNote = 5000

func cleanNote(s string) (string, error) {
	v := strings.TrimSpace(s)
	if utf8.RuneCountInString(v) > maxNote {
		return "", refuse(CodeInvalid, "The note is longer than 5,000 characters.")
	}
	return v, nil
}

func optionalDate(s *string) (Date, error) {
	if s == nil || *s == "" {
		return "", nil
	}
	d, err := ParseDate(*s)
	if err != nil {
		return "", refuse(CodeInvalid, err.Error())
	}
	return d, nil
}

// ---- tasks ----

func (p *Planner) setDeadline(t *Task, day, clock *string) error {
	d := t.Deadline
	if day != nil {
		var err error
		if d, err = optionalDate(day); err != nil {
			return err
		}
	}
	at := t.DeadlineTime
	if clock != nil {
		at = *clock
	}
	if d == "" {
		at = ""
	}
	if at != "" {
		if parsed, err := time.Parse("15:04", at); err != nil || parsed.Format("15:04") != at {
			return refuse(CodeInvalid, "The deadline time must be HH:MM.")
		}
	}
	if d == t.Deadline && at == t.DeadlineTime {
		return nil
	}
	t.Deadline, t.DeadlineTime = d, at
	return nil
}

func (p *Planner) create(c Command) (string, error) {
	text, err := cleanText(c.Text, "Task text")
	if err != nil {
		return "", err
	}
	if c.Home == nil {
		c.Home = p.followUpHome(c.PrereqID)
	}
	home, err := p.targetHome(c.Home)
	if err != nil {
		return "", err
	}
	t := &Task{ID: p.newID(), Text: text, Home: home, Position: p.endOf(home), CreatedAt: p.now}
	if c.Note != nil {
		if t.Note, err = cleanNote(*c.Note); err != nil {
			return "", err
		}
	}
	if err := p.setDeadline(t, c.Deadline, c.DeadlineTime); err != nil {
		return "", err
	}
	p.State.Tasks[t.ID] = t
	data := map[string]any{}
	if t.Deadline != "" {
		data["deadline"] = t.Deadline
	}
	p.record(t.ID, "created", Owner, Event{To: home.String(), Data: data})
	if c.PrereqID != "" {
		l, err := p.addLink(t, c.PrereqID, c.Delay)
		if err != nil {
			return "", err
		}
		if home.Kind == Now {
			if err := p.refuseWaitingInNow(t); err != nil {
				return "", err
			}
		}
		return t.ID, p.gather(l, c.Name)
	}
	return t.ID, nil
}

// createBefore adds a task that must be done before an existing one.
func (p *Planner) createBefore(c Command) (string, error) {
	next, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	id, err := p.create(Command{Text: c.Text, Note: c.Note, Deadline: c.Deadline, DeadlineTime: c.DeadlineTime, Home: p.followUpHome(next.ID)})
	if err != nil {
		return "", err
	}
	l, err := p.addLink(next, id, c.Delay)
	if err != nil {
		return "", err
	}
	return next.ID, p.gather(l, c.Name)
}

func (p *Planner) edit(c Command) (string, error) {
	t, err := p.taskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if t.Archived {
		return "", refuse(CodeInvalid, "Restore this task before editing it.")
	}
	var fields []string
	if c.Text != nil {
		text, err := cleanText(c.Text, "Task text")
		if err != nil {
			return "", err
		}
		if text != t.Text {
			t.Text = text
			fields = append(fields, "text")
		}
	}
	if c.Note != nil {
		note, err := cleanNote(*c.Note)
		if err != nil {
			return "", err
		}
		if note != t.Note {
			t.Note = note
			fields = append(fields, "note")
		}
	}
	if len(fields) > 0 {
		p.record(t.ID, "edited", Owner, Event{Data: map[string]any{"fields": fields}})
	}
	return t.ID, p.changeDeadline(t, c)
}

func (p *Planner) changeDeadline(t *Task, c Command) error {
	day, clock := t.Deadline, t.DeadlineTime
	if err := p.setDeadline(t, c.Deadline, c.DeadlineTime); err != nil {
		return err
	}
	if t.Deadline != day || t.DeadlineTime != clock {
		p.record(t.ID, "deadline_changed", Owner, Event{Data: map[string]any{
			"from": strings.TrimSpace(string(day) + " " + clock),
			"to":   strings.TrimSpace(string(t.Deadline) + " " + t.DeadlineTime)}})
	}
	return nil
}

func (p *Planner) complete(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if p.blocked[t.ID] {
		return "", refuse(CodeBlocked, "This task is still waiting for something.")
	}
	t.Done, t.CompletedAt, t.CompletedOn = true, p.now, p.today
	p.record(t.ID, "completed", Owner, Event{From: t.Home.String()})
	// Dropped links follow too, since undoing a removal can bring them back.
	for _, l := range p.State.Links {
		if l.PrereqID == t.ID {
			p.startWait(l, t.CompletedAt)
		}
	}
	return t.ID, nil
}

func (p *Planner) reopen(c Command) (string, error) {
	t, err := p.taskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if !t.Done || t.Archived {
		return "", refuse(CodeInvalid, "That task is not completed.")
	}
	from := t.Home
	t.Done, t.CompletedAt, t.CompletedOn = false, time.Time{}, ""
	p.outOfArchive(t)
	action := "reopened"
	if c.Undo {
		action = "completion_undone"
	}
	p.record(t.ID, action, Owner, Event{From: from.String(), To: t.Home.String()})
	for _, l := range p.State.Links {
		if l.PrereqID == t.ID {
			l.clearWait()
		}
	}
	return t.ID, nil
}

func (p *Planner) mark(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	return t.ID, p.setLevel(t, c.Level)
}

// setLevel gives a task the owner's level, or leaves it alone without one.
func (p *Planner) setLevel(t *Task, level *Level) error {
	if level == nil || *level == t.Level {
		return nil
	}
	if err := checkLevel(*level); err != nil {
		return err
	}
	t.Level = *level
	p.record(t.ID, "marked", Owner, Event{Data: map[string]any{"level": t.Level}})
	return nil
}

func checkLevel(level Level) error {
	if level < NoLevel || level > Urgent {
		return refuse(CodeInvalid, "Unknown level.")
	}
	return nil
}

// ---- settings and history ----

func (p *Planner) saveSettings(c Command) (string, error) {
	if c.Settings == nil {
		return "", refuse(CodeInvalid, "Settings are required.")
	}
	s := c.Settings.applyTo(p.State.Settings)
	loc, err := LoadZone(s.TimeZone)
	if err != nil {
		return "", refuse(CodeInvalid, "Unknown time zone.")
	}
	for _, days := range []int{s.DueSoonDays, s.GapDays, s.AnnualNotice} {
		if days < 0 || days > 60 {
			return "", refuse(CodeInvalid, "Use 0 to 60 days.")
		}
	}
	zoneChanged := s.TimeZone != p.State.Settings.TimeZone
	p.State.Settings = s
	p.loc = loc
	if zoneChanged {
		p.rescheduleDayDelays()
	}
	p.setNow(p.now)
	// Moving the zone east can start a new day at once. Moving it west can go back
	// to a day that was already processed, which must not be processed twice.
	p.Reconcile()
	return "", nil
}

// LoadZone accepts only named zones, since "Local" would change meaning with the host.
func LoadZone(name string) (*time.Location, error) {
	if name == "" || name == "Local" {
		return nil, refuse(CodeInvalid, "Unknown time zone.")
	}
	return time.LoadLocation(name)
}

func (p *Planner) clearHistory(c Command) (string, error) {
	if !c.Confirm {
		return "", refuse(CodeConfirm, "Clearing history cannot be undone.")
	}
	if c.TaskID == "" {
		p.ClearedAll = true
		for _, t := range p.State.Tasks {
			t.BeforeMove = nil
		}
		return "", nil
	}
	t := p.State.Tasks[c.TaskID]
	if t == nil {
		return "", refuse(CodeNotFound, "That task no longer exists.")
	}
	t.BeforeMove = nil
	p.ClearedTasks = append(p.ClearedTasks, c.TaskID)
	return c.TaskID, nil
}
