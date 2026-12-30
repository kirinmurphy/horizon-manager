// Package planner holds Horizon's planning rules. It works on an in-memory
// State with the clock and time zone supplied by the caller, and knows nothing
// about HTTP or SQLite.
package planner

import "time"

type Task struct {
	ID      string
	Text    string
	Project string
	// Group, Icon and Warn carry display marks from an imported planner.
	Group string
	Icon  string
	Warn  bool

	Card     Card
	Position int
	// Numbered holds a mark from earlier versions of Horizon. Nothing sets or shows it.
	Numbered bool
	// Circled marks work the owner highlighted as high priority.
	Circled bool

	Deadline     Date
	DeadlineTime string // HH:MM in the planning zone, or empty
	// Pinned records that the owner chose this card knowing the deadline rules
	// would move it. The rules leave it alone until the owner reschedules it or
	// changes the deadline.
	Pinned bool
	// AutoReason explains the last automatic move while it still applies.
	AutoReason string

	Done        bool
	CompletedAt time.Time
	CompletedOn Date

	Archived   bool
	ArchivedAt time.Time
	ArchivedBy string // action that archived it, so that action can be undone

	Carryovers    int
	ReviewPending bool
	ReviewSeenOn  Date
	// NewlyAvailable marks a released task that still needs the owner to pick a
	// date: its intended period had ended, or it never had one.
	NewlyAvailable bool

	// BeforeMove is what the owner's last move replaced, so that it can be undone.
	BeforeMove *BeforeMove `json:",omitempty"`

	CreatedAt time.Time
	UpdatedAt time.Time
	Rev       int64
}

// BeforeMove is a task's place, deadline and review as they were before a move.
type BeforeMove struct {
	ActionID       string
	Card           Card
	Position       int
	Deadline       Date
	DeadlineTime   string
	Pinned         bool
	AutoReason     string
	NewlyAvailable bool
	Carryovers     int
	ReviewPending  bool
	ReviewSeenOn   Date
}

func (t *Task) Open() bool { return !t.Done && !t.Archived }

type DelayKind string

const (
	NoDelay    DelayKind = ""
	DelayDays  DelayKind = "days"
	DelayHours DelayKind = "hours"
)

type Delay struct {
	Kind DelayKind `json:"kind"`
	N    int       `json:"n"`
}

// Link makes TaskID wait for PrereqID.
type Link struct {
	ID       string
	TaskID   string
	PrereqID string
	Delay    Delay
	// ReleaseAt is set while the prerequisite is complete.
	ReleaseAt time.Time
	Released  bool
	// DetachedBy names the removal that dropped this link; empty while in force.
	DetachedBy string
	CreatedBy  string
}

// Condition is something outside Horizon that the owner resolves by hand.
type Condition struct {
	ID         string
	TaskID     string
	Text       string
	Resolved   bool
	ResolvedAt time.Time
	CheckinOn  Date
}

type Birthday struct {
	ID    string
	Name  string
	Month int
	Day   int
	// ContactedFor is the observed date of the occurrence already handled.
	ContactedFor Date
	Rev          int64
}

type Contact struct {
	ID            string
	Name          string
	Flagged       bool
	LastContacted Date
	// ContactedBefore and FlaggedBefore are the LastContacted and Flagged that
	// today's contact replaced, so that it can be undone.
	ContactedBefore Date
	FlaggedBefore   bool
	Rev             int64
}

type Settings struct {
	TimeZone     string `json:"timeZone"`
	WeekDays     int    `json:"weekDays"`
	TodayDays    int    `json:"todayDays"`
	BirthdayLead int    `json:"birthdayLead"`
}

func DefaultSettings(zone string) Settings {
	return Settings{TimeZone: zone, WeekDays: 7, TodayDays: 2, BirthdayLead: 2}
}

// State is everything the rules read and change.
type State struct {
	Tasks      map[string]*Task
	Links      map[string]*Link
	Conditions map[string]*Condition
	Birthdays  map[string]*Birthday
	Contacts   map[string]*Contact
	Settings   Settings
	// LastDate is the latest planning date whose boundary has been processed.
	LastDate Date
}

// Revs returns the revision of every task, birthday and contact by ID.
func (s *State) Revs() map[string]int64 {
	revs := map[string]int64{}
	for id, t := range s.Tasks {
		revs[id] = t.Rev
	}
	for id, b := range s.Birthdays {
		revs[id] = b.Rev
	}
	for id, c := range s.Contacts {
		revs[id] = c.Rev
	}
	return revs
}

func NewState(s Settings) *State {
	return &State{
		Tasks: map[string]*Task{}, Links: map[string]*Link{}, Conditions: map[string]*Condition{},
		Birthdays: map[string]*Birthday{}, Contacts: map[string]*Contact{}, Settings: s,
	}
}

type Source string

const (
	Owner    Source = "owner"
	Rule     Source = "rule"
	Imported Source = "import"
)

// Event is one line of behavioral history. Data never holds task text, contact
// names or other content the owner typed.
type Event struct {
	Seq          int64          `json:"seq"`
	SubjectID    string         `json:"subjectId"`
	SubjectType  string         `json:"subjectType"`
	OtherID      string         `json:"otherId,omitempty"`
	ActionID     string         `json:"actionId,omitempty"`
	At           time.Time      `json:"at"`
	PlanningDate Date           `json:"planningDate"`
	Action       string         `json:"action"`
	Source       Source         `json:"source"`
	From         string         `json:"from,omitempty"`
	To           string         `json:"to,omitempty"`
	Data         map[string]any `json:"data,omitempty"`
}

// Error is a refusal the owner can act on.
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details any    `json:"details,omitempty"`
}

func (e *Error) Error() string { return e.Message }

const (
	CodeInvalid          = "invalid"
	CodeNotFound         = "not_found"
	CodeConflict         = "conflict"
	CodeDeadlineConflict = "deadline_conflict"
	CodeNeedsResolution  = "needs_resolution"
	CodeBlocked          = "blocked"
	CodeCycle            = "cycle"
	CodeConfirm          = "confirmation_required"
)

func refuse(code, message string) *Error { return &Error{Code: code, Message: message} }
