// Package planner holds Horizon's planning rules. It works on an in-memory
// State with the clock and time zone supplied by the caller, and knows nothing
// about HTTP or SQLite.
package planner

import "time"

type HomeKind string

const (
	Now        HomeKind = "now"
	Soon       HomeKind = "soon"
	Eventually HomeKind = "eventually"
	InTopic    HomeKind = "topic"
)

// Home is the one place a task lives: a list or a topic.
type Home struct {
	Kind HomeKind `json:"kind"`
	// TopicID is set only in a topic.
	TopicID string `json:"topicId,omitempty"`
}

// String is the form that history keeps. It names a topic by its ID, because
// history holds no text the owner typed.
func (h Home) String() string {
	if h.Kind == InTopic {
		return string(InTopic) + ":" + h.TopicID
	}
	return string(h.Kind)
}

type Task struct {
	ID   string
	Text string
	Note string
	// Group, Icon and Warn carry display marks from an imported planner.
	Group string
	Icon  string
	Warn  bool

	Home     Home
	Position int
	// InNow also shows a topic's task in Now, at NowPosition. Positions in Now
	// form one sequence with those of the tasks whose home it is.
	InNow       bool
	NowPosition int
	// Numbered holds a mark from earlier versions of Horizon. Nothing sets or shows it.
	Numbered bool
	// Level is the one the owner set. A close deadline can raise it: see shownLevel.
	Level Level

	Deadline     Date
	DeadlineTime string // HH:MM in the planning zone, or empty

	Done        bool
	CompletedAt time.Time
	CompletedOn Date

	Archived   bool
	ArchivedAt time.Time
	ArchivedBy string // action that archived it, so that action can be undone

	// BeforeMove is what the last move replaced, by the owner or to join a topic, so
	// that it can be undone.
	BeforeMove *BeforeMove `json:",omitempty"`

	CreatedAt time.Time
	UpdatedAt time.Time
	Rev       int64
}

// Level says how much something stands out.
type Level int

const (
	NoLevel Level = iota
	Priority
	Urgent
)

// BeforeMove is a task's place as it was before a move.
type BeforeMove struct {
	ActionID    string
	Home        Home
	Position    int
	InNow       bool
	NowPosition int
	// NewTopic is the topic that the move itself created.
	NewTopic string `json:",omitempty"`
}

func (t *Task) Open() bool { return !t.Done && !t.Archived }

// ShownInNow reports whether the owner put this task in Now.
func (t *Task) ShownInNow() bool { return t.Home.Kind == Now || t.InNow }

// Topic groups the tasks of one goal, and is a row in one of the three lists.
type Topic struct {
	ID   string
	Name string
	List HomeKind // Now, Soon or Eventually
	// Position is in one sequence with those of the tasks whose home is the list.
	Position int
	// Level is that of the tasks the owner put it among. It only orders the topic, and
	// is never shown: the urgency is in the tasks.
	Level    Level
	Archived bool
	Rev      int64
}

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
	// EndsAt is when the wait is over. It is set while the prerequisite is
	// complete, if there is a wait.
	EndsAt time.Time
	// AskOn is the day the owner chose with "more time", which replaces EndsAt.
	AskOn Date
	// Released is set by the owner's answer, or at once where there is no wait.
	Released bool
	// DetachedBy names the action that dropped this link; empty while in force.
	DetachedBy string
	CreatedBy  string
}

// Annual is a date that returns every year.
type Annual struct {
	ID    string
	Name  string
	Month int
	Day   int
	// Notice is how many days ahead to remind; nil uses the setting.
	Notice *int
	// SettledFor is the yearly date already handled, and SettledOn the day the
	// owner checked it off.
	SettledFor Date
	SettledOn  Date
	// NowPosition is its place in Now, for the yearly date PlacedFor only. It is in
	// one sequence with those of the tasks and topics there.
	NowPosition int
	PlacedFor   Date
	Rev         int64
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
	TimeZone string `json:"timeZone"`
	// DueSoonDays is how far ahead a date brings a task into Now.
	DueSoonDays int `json:"dueSoonDays"`
	// GapDays is the room left between tasks that depend on each other.
	GapDays int `json:"gapDays"`
	// AnnualNotice is the notice for yearly dates that have none of their own.
	AnnualNotice int `json:"annualNotice"`
}

func DefaultSettings(zone string) Settings {
	return Settings{TimeZone: zone, DueSoonDays: 7, GapDays: 3, AnnualNotice: 2}
}

// State is everything the rules read and change.
type State struct {
	Tasks    map[string]*Task
	Topics   map[string]*Topic
	Links    map[string]*Link
	Annual   map[string]*Annual
	Contacts map[string]*Contact
	Settings Settings
	// LastDate is the latest planning date whose boundary has been processed.
	LastDate Date
}

// Revs returns the revision of every task, topic, yearly date and contact by ID.
func (s *State) Revs() map[string]int64 {
	revs := map[string]int64{}
	for id, t := range s.Tasks {
		revs[id] = t.Rev
	}
	for id, t := range s.Topics {
		revs[id] = t.Rev
	}
	for id, a := range s.Annual {
		revs[id] = a.Rev
	}
	for id, c := range s.Contacts {
		revs[id] = c.Rev
	}
	return revs
}

func NewState(s Settings) *State {
	return &State{
		Tasks: map[string]*Task{}, Topics: map[string]*Topic{}, Links: map[string]*Link{},
		Annual: map[string]*Annual{}, Contacts: map[string]*Contact{}, Settings: s,
	}
}

type Source string

const (
	Owner    Source = "owner"
	Rule     Source = "rule"
	Imported Source = "import"
)

// Event is one line of behavioral history. Data never holds task text, topic
// or contact names, or other content the owner typed.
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
	CodeInvalid         = "invalid"
	CodeNotFound        = "not_found"
	CodeConflict        = "conflict"
	CodeNeedsResolution = "needs_resolution"
	CodeOpenTasks       = "open_tasks"
	CodeBlocked         = "blocked"
	CodeCycle           = "cycle"
	CodeConfirm         = "confirmation_required"
)

func refuse(code, message string) *Error { return &Error{Code: code, Message: message} }
