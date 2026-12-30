package legacy

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"go.yaml.in/yaml/v3"

	"github.com/kirinmurphy/horizon-manager/internal/store"
)

const (
	sourceDB     = "horizon.db"
	sourceConfig = "horizon.config.yaml"
)

// item is one row of the Python planner's items table.
type item struct {
	ID          string `json:"id"`
	ListID      string `json:"list_id"`
	Section     string `json:"section"`
	Subheader   string `json:"subheader"`
	Text        string `json:"text"`
	Icon        string `json:"icon"`
	High        bool   `json:"high"`
	Warn        bool   `json:"warn"`
	Status      string `json:"status"`
	Due         string `json:"due"`
	CompletedAt string `json:"completed_at"`
	SourceList  string `json:"source_list"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
	SortOrder   int    `json:"sort_order"`
}

type listMeta struct {
	ListID string          `json:"list_id"`
	Header json.RawMessage `json:"header"`
	Extras json.RawMessage `json:"extras"`
}

type listConfig struct {
	ID         string `yaml:"id"`
	Label      string `yaml:"label"`
	Kind       string `yaml:"kind"`
	DateKind   string `yaml:"date_kind"`
	Escalation struct {
		TodayWindow *int `yaml:"today_window"`
	} `yaml:"escalation"`
}

func (l listConfig) label() string {
	if l.Label != "" {
		return l.Label
	}
	return l.ID
}

type config struct {
	Lists    []listConfig `yaml:"lists"`
	Transfer struct {
		EscalationWindowDays *int `yaml:"escalation_window_days"`
	} `yaml:"transfer"`
	text string
}

func (c config) list(id string) (listConfig, bool) {
	i := slices.IndexFunc(c.Lists, func(l listConfig) bool { return l.ID == id })
	if i < 0 {
		return listConfig{ID: id}, false
	}
	return c.Lists[i], true
}

type source struct {
	items  []item
	meta   []listMeta
	config config
}

// findSource reads the configuration, and checks that there is a store with it.
func findSource(from string) (source, error) {
	var s source
	raw, err := os.ReadFile(filepath.Join(from, sourceConfig))
	if err != nil {
		return s, fmt.Errorf("the matching configuration is required: %w", err)
	}
	if err := yaml.Unmarshal(raw, &s.config); err != nil {
		return s, fmt.Errorf("%s: %w", sourceConfig, err)
	}
	s.config.text = string(raw)
	_, err = os.Stat(filepath.Join(from, sourceDB))
	return s, err
}

// take copies the Python store and its configuration into keep, then reads the
// copy. The original database is only ever opened for reading, though SQLite may
// leave its empty -wal and -shm helper files next to it.
func (s *source) take(from, keep string) error {
	if err := os.MkdirAll(keep, 0o700); err != nil {
		return err
	}
	// The copy replaces an earlier one, which must never be the original itself.
	original, err := os.Stat(from)
	if err != nil {
		return err
	}
	kept, err := os.Stat(keep)
	if err != nil {
		return err
	}
	if os.SameFile(original, kept) {
		return fmt.Errorf("%s is the original planner's own directory; import into an unused directory", keep)
	}
	copied := filepath.Join(keep, sourceDB)
	if err := os.Remove(copied); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.WriteFile(filepath.Join(keep, sourceConfig), []byte(s.config.text), 0o600); err != nil {
		return err
	}
	live, err := store.OpenReadOnly(filepath.Join(from, sourceDB))
	if err != nil {
		return err
	}
	if err := errors.Join(store.SnapshotDB(live, copied), live.Close()); err != nil {
		return fmt.Errorf("snapshot of the original store: %w", err)
	}
	db, err := store.OpenReadOnly(copied)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := checkShape(db); err != nil {
		return err
	}
	return s.read(db)
}

var knownColumns = map[string][]string{
	"items": {"id", "list_id", "section", "subheader", "text", "icon", "high", "warn", "status", "due",
		"completed_at", "source_list", "created_at", "updated_at", "sort_order"},
	"list_meta": {"list_id", "header", "extras"},
}

// checkShape stops on tables or columns this importer would silently drop.
func checkShape(db *sql.DB) error {
	rows, err := db.Query(`SELECT m.name, c.name FROM sqlite_schema m, pragma_table_info(m.name) c
		WHERE m.type='table' AND m.name NOT LIKE 'sqlite_%'`)
	if err != nil {
		return err
	}
	defer rows.Close()
	seen := map[string]int{}
	for rows.Next() {
		var table, column string
		if err := rows.Scan(&table, &column); err != nil {
			return err
		}
		if !slices.Contains(knownColumns[table], column) {
			return fmt.Errorf("the original store has %s.%s, which this importer does not know", table, column)
		}
		seen[table]++
	}
	for table, columns := range knownColumns {
		if seen[table] != len(columns) {
			return fmt.Errorf("the original store's %s table is missing columns", table)
		}
	}
	return rows.Err()
}

func (s *source) read(db *sql.DB) error {
	rows, err := db.Query(`SELECT id, list_id, section, coalesce(subheader,''), text, coalesce(icon,''), high, warn,
		status, coalesce(due,''), coalesce(completed_at,''), coalesce(source_list,''), created_at, updated_at,
		sort_order FROM items`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var i item
		if err := rows.Scan(&i.ID, &i.ListID, &i.Section, &i.Subheader, &i.Text, &i.Icon, &i.High, &i.Warn, &i.Status,
			&i.Due, &i.CompletedAt, &i.SourceList, &i.CreatedAt, &i.UpdatedAt, &i.SortOrder); err != nil {
			return err
		}
		s.items = append(s.items, i)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	s.sortItems()
	metas, err := db.Query("SELECT list_id, coalesce(header,'[]'), coalesce(extras,'{}') FROM list_meta ORDER BY list_id")
	if err != nil {
		return err
	}
	defer metas.Close()
	for metas.Next() {
		var m listMeta
		var header, extras string
		if err := metas.Scan(&m.ListID, &header, &extras); err != nil {
			return err
		}
		if !json.Valid([]byte(header)) || !json.Valid([]byte(extras)) {
			return fmt.Errorf("the header or extra sections of list %q are not readable", m.ListID)
		}
		m.Header, m.Extras = json.RawMessage(header), json.RawMessage(extras)
		s.meta = append(s.meta, m)
	}
	return metas.Err()
}

var sectionOrder = []string{"deadlines", "todo", "top", "contacts"}

// sortItems puts rows in the order the Python planner shows them: by list, then
// section, then position. Its deadlines sections, and lists without sections,
// show dated rows first, by date.
func (s *source) sortItems() {
	rank := func(order []string, v string) int {
		if i := slices.Index(order, v); i >= 0 {
			return i
		}
		return len(order)
	}
	var lists []string
	for _, l := range s.config.Lists {
		lists = append(lists, l.ID)
	}
	slices.SortFunc(s.items, func(a, b item) int {
		if d := rank(lists, a.ListID) - rank(lists, b.ListID); d != 0 {
			return d
		}
		if d := strings.Compare(a.ListID, b.ListID); d != 0 {
			return d
		}
		list, _ := s.config.list(a.ListID)
		sectioned := list.Kind != "adhoc" && list.Kind != "registry"
		if d := rank(sectionOrder, a.Section) - rank(sectionOrder, b.Section); sectioned && d != 0 {
			return d
		}
		if a.Due != b.Due && (!sectioned || a.Section == "deadlines") {
			if a.Due == "" || b.Due == "" {
				return -strings.Compare(a.Due, b.Due)
			}
			return strings.Compare(a.Due, b.Due)
		}
		if d := a.SortOrder - b.SortOrder; d != 0 {
			return d
		}
		return strings.Compare(a.ID, b.ID)
	})
}
