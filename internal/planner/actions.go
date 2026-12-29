package planner

import (
	"sort"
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
	// Rev is the revision of the task, birthday or contact the owner saw.
	Rev *int64 `json:"rev,omitempty"`
	// CardRev is the card ordering the owner saw when reordering.
	CardRev string `json:"cardRev,omitempty"`

	Text         *string `json:"text,omitempty"`
	Project      *string `json:"project,omitempty"`
	Deadline     *string `json:"deadline,omitempty"`
	DeadlineTime *string `json:"deadlineTime,omitempty"`
	Circled      *bool   `json:"circled,omitempty"`

	Card     *Card  `json:"card,omitempty"`
	BeforeID string `json:"beforeId,omitempty"`
	// Confirm accepts the consequence a previous refusal described.
	Confirm bool `json:"confirm,omitempty"`
	Undo    bool `json:"undo,omitempty"`

	Choice string   `json:"choice,omitempty"`
	Tasks  []string `json:"tasks,omitempty"`

	PrereqID    string  `json:"prereqId,omitempty"`
	LinkID      string  `json:"linkId,omitempty"`
	Delay       *Delay  `json:"delay,omitempty"`
	ConditionID string  `json:"conditionId,omitempty"`
	Checkin     *string `json:"checkin,omitempty"`

	// Resolutions answers, per link, what happens to work waiting on a task
	// that is being removed.
	Resolutions  map[string]Resolution `json:"resolutions,omitempty"`
	UndoActionID string                `json:"undoActionId,omitempty"`

	PersonID string  `json:"personId,omitempty"`
	Name     *string `json:"name,omitempty"`
	Month    int     `json:"month,omitempty"`
	Day      int     `json:"day,omitempty"`
	Flagged  *bool   `json:"flagged,omitempty"`
	// On is the occurrence a birthday reminder was about.
	On       Date            `json:"on,omitempty"`
	Settings *SettingsChange `json:"settings,omitempty"`
}

// SettingsChange names only the settings to change, so that saving one never
// restores an old value of another.
type SettingsChange struct {
	TimeZone     *string `json:"timeZone,omitempty"`
	WeekDays     *int    `json:"weekDays,omitempty"`
	TodayDays    *int    `json:"todayDays,omitempty"`
	BirthdayLead *int    `json:"birthdayLead,omitempty"`
}

func (c SettingsChange) applyTo(s Settings) Settings {
	if c.TimeZone != nil {
		s.TimeZone = *c.TimeZone
	}
	if c.WeekDays != nil {
		s.WeekDays = *c.WeekDays
	}
	if c.TodayDays != nil {
		s.TodayDays = *c.TodayDays
	}
	if c.BirthdayLead != nil {
		s.BirthdayLead = *c.BirthdayLead
	}
	return s
}

type Resolution struct {
	Do            string `json:"do"` // release, remove or replace
	ReplacementID string `json:"replacementId,omitempty"`
}

type handler func(*Planner, Command) (string, error)

var handlers = map[string]handler{
	"create": (*Planner).create, "edit": (*Planner).edit,
	"complete": (*Planner).complete, "reopen": (*Planner).reopen,
	"move": (*Planner).move, "undo_move": (*Planner).undoMove, "reorder": (*Planner).reorder, "mark": (*Planner).mark,
	"review": (*Planner).review, "review_seen": (*Planner).reviewSeen,
	"dismiss_available": (*Planner).dismissAvailable,
	"link":              (*Planner).link, "unlink": (*Planner).unlink, "set_delay": (*Planner).setDelay,
	"add_condition": (*Planner).addCondition, "resolve_condition": (*Planner).resolveCondition,
	"reopen_condition": (*Planner).reopenCondition, "set_checkin": (*Planner).setCheckin,
	"remove": (*Planner).remove, "undo_remove": (*Planner).undoRemove,
	"restore": (*Planner).restore, "erase": (*Planner).erase,
	"clear_history": (*Planner).clearHistory,
	"save_birthday": (*Planner).saveBirthday, "delete_birthday": (*Planner).deleteBirthday,
	"birthday_contacted": (*Planner).birthdayContacted,
	"save_contact":       (*Planner).saveContact, "delete_contact": (*Planner).deleteContact,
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

func (p *Planner) targetCard(c *Card) (Card, error) {
	if c == nil {
		return Card{}, refuse(CodeInvalid, "Choose a card.")
	}
	card, err := NewCard(c.Kind, string(c.Period))
	if err != nil {
		return Card{}, refuse(CodeInvalid, err.Error())
	}
	if card.Ended(p.today) {
		return Card{}, refuse(CodeInvalid, "That card is in the past.")
	}
	return card, nil
}

// conflictsWithDeadline reports a plan that leaves dated work until after its
// deadline. The current period is never a conflict: overdue work has to go
// somewhere.
func (p *Planner) conflictsWithDeadline(c Card, deadline Date) bool {
	if deadline == "" {
		return false
	}
	if c.Kind == Someday {
		// Someday can hold dated work until the rules call for it.
		_, called := p.ruleCard(deadline)
		return called
	}
	return c.Period > deadline && c.Period > p.today
}

type DeadlineConflict struct {
	Card     Card `json:"card"`
	Deadline Date `json:"deadline"`
}

func (p *Planner) confirmDeadline(c Card, deadline Date, confirmed bool) error {
	if confirmed || !p.conflictsWithDeadline(c, deadline) {
		return nil
	}
	message := "That is after the deadline."
	if c.Kind == Someday {
		message = "Someday has no date, but this task is due soon."
	}
	return &Error{Code: CodeDeadlineConflict, Message: message, Details: DeadlineConflict{c, deadline}}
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
	// A new deadline ends any earlier decision to hold the task against the rules.
	t.Pinned = false
	t.AutoReason = ""
	return nil
}

func (p *Planner) create(c Command) (string, error) {
	text, err := cleanText(c.Text, "Task text")
	if err != nil {
		return "", err
	}
	card, err := p.targetCard(c.Card)
	if err != nil {
		return "", err
	}
	t := &Task{ID: p.newID(), Text: text, Card: card, Position: p.endOf(card), CreatedAt: p.now}
	if c.Project != nil {
		t.Project = strings.TrimSpace(*c.Project)
	}
	if err := p.setDeadline(t, c.Deadline, c.DeadlineTime); err != nil {
		return "", err
	}
	if err := p.confirmDeadline(card, t.Deadline, c.Confirm); err != nil {
		return "", err
	}
	t.Pinned = p.conflictsWithDeadline(card, t.Deadline)
	p.State.Tasks[t.ID] = t
	data := map[string]any{}
	if t.Deadline != "" {
		data["deadline"] = t.Deadline
	}
	p.record(t.ID, "created", Owner, Event{To: card.String(), Data: data})
	if c.PrereqID != "" {
		if _, err := p.addLink(t, c.PrereqID, c.Delay); err != nil {
			return "", err
		}
	}
	return t.ID, nil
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
	if c.Project != nil {
		if project := strings.TrimSpace(*c.Project); project != t.Project {
			t.Project = project
			fields = append(fields, "project")
		}
	}
	if len(fields) > 0 {
		p.record(t.ID, "edited", Owner, Event{Data: map[string]any{"fields": fields}})
	}
	day, clock := t.Deadline, t.DeadlineTime
	if err := p.changeDeadline(t, c); err != nil {
		return "", err
	}
	if t.Deadline != day || t.DeadlineTime != clock {
		// Undoing an earlier move would take this deadline back too.
		t.BeforeMove = nil
	}
	return t.ID, nil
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
		return "", refuse(CodeBlocked, "This task is still waiting on something else.")
	}
	t.Done, t.CompletedAt, t.CompletedOn = true, p.now, p.today
	p.record(t.ID, "completed", Owner, Event{From: t.Card.String()})
	for _, l := range p.linksFrom(t.ID) {
		p.schedule(l, t.CompletedAt)
	}
	return t.ID, nil
}

// returnToCard keeps a returning task where it was, unless that period is
// over: then it starts fresh on the current card of the same kind.
func (p *Planner) returnToCard(t *Task) {
	if t.Card.Ended(p.today) {
		p.place(t, CurrentCard(t.Card.Kind, p.today))
	}
}

func (p *Planner) reopen(c Command) (string, error) {
	t, err := p.taskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if !t.Done || t.Archived {
		return "", refuse(CodeInvalid, "That task is not completed.")
	}
	from := t.Card
	t.Done, t.CompletedAt, t.CompletedOn = false, time.Time{}, ""
	p.returnToCard(t)
	action := "reopened"
	if c.Undo {
		action = "completion_undone"
	}
	p.record(t.ID, action, Owner, Event{From: from.String(), To: t.Card.String()})
	for _, l := range p.linksFrom(t.ID) {
		l.Released, l.ReleaseAt = false, time.Time{}
	}
	return t.ID, nil
}

func (p *Planner) move(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	before := &BeforeMove{ActionID: c.ID, Card: t.Card, Position: t.Position,
		Deadline: t.Deadline, DeadlineTime: t.DeadlineTime, Pinned: t.Pinned, AutoReason: t.AutoReason,
		NewlyAvailable: t.NewlyAvailable, Carryovers: t.Carryovers, ReviewPending: t.ReviewPending, ReviewSeenOn: t.ReviewSeenOn}
	if err := p.changeDeadline(t, c); err != nil {
		return "", err
	}
	if err := p.moveTo(t, c, "moved"); err != nil {
		return "", err
	}
	t.BeforeMove = before
	return t.ID, nil
}

// undoMove puts a task back as it was before its last move, in its old place
// unless that period is over.
func (p *Planner) undoMove(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	b := t.BeforeMove
	if b == nil || b.ActionID != c.UndoActionID {
		return "", refuse(CodeNotFound, "There is nothing left to undo.")
	}
	day, clock := string(b.Deadline), b.DeadlineTime
	if err := p.changeDeadline(t, Command{Deadline: &day, DeadlineTime: &clock}); err != nil {
		return "", err
	}
	for _, o := range p.State.Tasks {
		if o != t && o.Card == b.Card && o.Position >= b.Position {
			o.Position++
		}
	}
	from := t.Card
	t.Card, t.Position, t.Pinned, t.AutoReason = b.Card, b.Position, b.Pinned, b.AutoReason
	t.NewlyAvailable, t.Carryovers, t.ReviewPending, t.ReviewSeenOn = b.NewlyAvailable, b.Carryovers, b.ReviewPending, b.ReviewSeenOn
	t.BeforeMove = nil
	if !t.NewlyAvailable && !p.blocked[t.ID] {
		p.returnToCard(t)
	}
	p.record(t.ID, "move_undone", Owner, Event{From: from.String(), To: t.Card.String(),
		Data: map[string]any{"undoes": c.UndoActionID}})
	return t.ID, nil
}

func (p *Planner) moveTo(t *Task, c Command, action string) error {
	to, err := p.targetCard(c.Card)
	if err != nil {
		return err
	}
	from := t.Card
	if to == from && !t.NewlyAvailable {
		return nil
	}
	if err := p.confirmDeadline(to, t.Deadline, c.Confirm); err != nil {
		return err
	}
	p.place(t, to)
	_, ruleDisagrees := p.ruleWouldMove(to, t.Deadline)
	t.Pinned = ruleDisagrees || p.conflictsWithDeadline(to, t.Deadline)
	data := map[string]any{}
	if t.Pinned {
		data["overDeadline"] = t.Deadline
	}
	p.record(t.ID, action, Owner, Event{From: from.String(), To: to.String(), Data: data})
	return nil
}

func (p *Planner) reorder(c Command) (string, error) {
	t := p.State.Tasks[c.TaskID]
	if t == nil || !t.Open() {
		return "", refuse(CodeNotFound, "That task is no longer active.")
	}
	if c.CardRev == "" {
		return "", refuse(CodeInvalid, "The card order you saw is required.")
	}
	if c.CardRev != p.CardRev(t.Card) {
		return "", refuse(CodeConflict, "This card changed on another device since you opened it.")
	}
	order := p.actionable(t.Card)
	from := indexOf(order, t.ID)
	if from < 0 {
		return "", refuse(CodeInvalid, "Waiting tasks cannot be reordered.")
	}
	p.setCircled(t, c.Circled)
	order = append(order[:from:from], order[from+1:]...)
	to := len(order)
	if c.BeforeID != "" {
		if to = indexOf(order, c.BeforeID); to < 0 {
			return "", refuse(CodeInvalid, "Drop the task next to one on the same card.")
		}
	}
	order = append(order[:to:to], append([]*Task{t}, order[to:]...)...)
	for i, o := range order {
		o.Position = i
	}
	// Everything else on the card stays below, in its existing order.
	next := len(order)
	for _, o := range p.sortedTasks() {
		if o.Card == t.Card && indexOf(order, o.ID) < 0 {
			o.Position = next
			next++
		}
	}
	p.record(t.ID, "reordered", Owner, Event{Data: map[string]any{
		"from": from + 1, "to": indexOf(p.actionable(t.Card), t.ID) + 1}})
	return t.ID, nil
}

func indexOf(tasks []*Task, id string) int {
	for i, t := range tasks {
		if t.ID == id {
			return i
		}
	}
	return -1
}

// actionable lists a card's open, unblocked tasks in display order: highlighted
// work first, each group in the owner's order.
func (p *Planner) actionable(c Card) []*Task {
	var out []*Task
	for _, t := range p.sortedTasks() {
		if t.Card == c && t.Open() && !p.blocked[t.ID] {
			out = append(out, t)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return p.highlighted(out[i]) && !p.highlighted(out[j]) })
	return out
}

// nearDeadline is how long before a timed deadline a task is highlighted.
const nearDeadline = 12 * time.Hour

// highlighted reports whether a task stands out: the owner highlighted it, or it
// is overdue, due today or due within hours. The web app applies the same rule
// between refreshes.
func (p *Planner) highlighted(t *Task) bool {
	if t.Circled || t.Deadline == "" {
		return t.Circled
	}
	at, timed := p.dueAt(t)
	return p.today.DaysUntil(t.Deadline) <= 0 || timed && at.Sub(p.now) < nearDeadline
}

// dueAt is the instant of a deadline that has a time.
func (p *Planner) dueAt(t *Task) (time.Time, bool) {
	if t.DeadlineTime == "" {
		return time.Time{}, false
	}
	at, err := time.ParseInLocation(dateLayout+" 15:04", string(t.Deadline)+" "+t.DeadlineTime, p.loc)
	return at, err == nil
}

func (p *Planner) mark(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	p.setCircled(t, c.Circled)
	return t.ID, nil
}

func (p *Planner) setCircled(t *Task, circled *bool) {
	if circled != nil && *circled != t.Circled {
		t.Circled = *circled
		p.record(t.ID, "marked", Owner, Event{Data: map[string]any{"circled": t.Circled}})
	}
}

// ---- review ----

var deferTo = map[CardKind]CardKind{Day: Week, Week: Month, Month: Someday}

func (p *Planner) review(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if t.Card.Kind == Someday {
		return "", refuse(CodeInvalid, "Someday has no review.")
	}
	outcome := func() {
		p.record(t.ID, "reviewed", Owner, Event{Data: map[string]any{"outcome": c.Choice}})
	}
	switch c.Choice {
	case "keep":
		outcome()
		t.resetReview()
		return t.ID, nil
	case "defer":
		to := CurrentCard(deferTo[t.Card.Kind], p.today)
		c.Card = &to
		if err := p.changeDeadline(t, c); err != nil {
			return "", err
		}
		outcome()
		return t.ID, p.moveTo(t, c, "deferred")
	case "move":
		if err := p.changeDeadline(t, c); err != nil {
			return "", err
		}
		outcome()
		if c.Card != nil && *c.Card == t.Card {
			t.resetReview()
			return t.ID, nil
		}
		return t.ID, p.moveTo(t, c, "moved")
	case "remove":
		outcome()
		return p.remove(c)
	}
	return "", refuse(CodeInvalid, "Choose keep, defer, move or remove.")
}

// reviewSeen notes that a prompt was shown, so it turns quiet the next day.
func (p *Planner) reviewSeen(c Command) (string, error) {
	for _, id := range c.Tasks {
		if t := p.State.Tasks[id]; t != nil && t.Open() && t.ReviewPending && t.ReviewSeenOn == "" {
			t.ReviewSeenOn = p.today
			p.record(t.ID, "review_seen", Owner, Event{})
		}
	}
	return "", nil
}

// dismissAvailable leaves a released task without a date on Someday.
func (p *Planner) dismissAvailable(c Command) (string, error) {
	t, err := p.openTaskAt(c.TaskID, c.Rev)
	if err != nil {
		return "", err
	}
	if !t.NewlyAvailable || t.Card.Kind != Someday {
		return "", refuse(CodeInvalid, "Choose a card for this task.")
	}
	t.NewlyAvailable = false
	t.Pinned = p.conflictsWithDeadline(t.Card, t.Deadline)
	p.record(t.ID, "kept_unscheduled", Owner, Event{})
	return t.ID, nil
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
	if s.TodayDays < 0 || s.WeekDays < s.TodayDays || s.WeekDays > 60 {
		return "", refuse(CodeInvalid, "Use 0 to 60 days, with the week threshold at least the day threshold.")
	}
	if s.BirthdayLead < 0 || s.BirthdayLead > 60 {
		return "", refuse(CodeInvalid, "Use a birthday lead time of 0 to 60 days.")
	}
	zoneChanged := s.TimeZone != p.State.Settings.TimeZone
	p.State.Settings = s
	p.loc = loc
	if zoneChanged {
		p.rescheduleDayDelays()
	}
	p.setNow(p.now)
	// Moving the zone west can go back to a day that had already ended. Its end is
	// still to come, so it must be processed again. Moving it east can start a new
	// day at once.
	if p.today < p.State.LastDate {
		p.State.LastDate = p.today
	}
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
