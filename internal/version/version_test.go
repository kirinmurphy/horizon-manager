package version

import (
	"regexp"
	"runtime/debug"
	"strings"
	"testing"
)

const twoVersions = "About this file.\n\n## 0.2.0\n\nFeature: a new list.\n\n## 0.1.1\n\nFix: the first one.\n"

func TestTheFirstEntryIsTheVersion(t *testing.T) {
	if got := describe(twoVersions, nil).Version; got != "0.2.0" {
		t.Fatalf("version %q, want 0.2.0", got)
	}
}

func TestTheBuildStampTellsAReleaseFromADevelopmentBuild(t *testing.T) {
	stamp := func(modified string) *debug.BuildInfo {
		return &debug.BuildInfo{Settings: []debug.BuildSetting{
			{Key: "vcs.revision", Value: "5eef7e5"},
			{Key: "vcs.time", Value: "2026-12-30T06:30:05Z"},
			{Key: "vcs.modified", Value: modified},
		}}
	}
	for name, c := range map[string]struct {
		build *debug.BuildInfo
		want  Info
	}{
		"clean":         {stamp("false"), Info{"0.2.0", "5eef7e5", "2026-12-30T06:30:05Z", false}},
		"edited":        {stamp("true"), Info{"0.2.0", "5eef7e5", "2026-12-30T06:30:05Z", true}},
		"no stamp":      {&debug.BuildInfo{}, Info{Version: "0.2.0", Development: true}},
		"no build info": {nil, Info{Version: "0.2.0", Development: true}},
	} {
		if got := describe(twoVersions, c.build); got != c.want {
			t.Errorf("%s: %+v, want %+v", name, got, c.want)
		}
	}
}

func TestEveryEntryInTheRealFileCanBeRead(t *testing.T) {
	line := regexp.MustCompile(`^(Breaking|Feature|Fix|Release): \S.*$`)
	entries := strings.Split("\n"+changes, "\n## ")[1:]
	if len(entries) == 0 {
		t.Fatal("no entries")
	}
	for i, entry := range entries {
		number, rest, _ := strings.Cut(entry, "\n")
		if !heading.MatchString("## " + number) {
			t.Errorf("entry %d: %q is not a version", i+1, number)
		}
		if text := strings.TrimSpace(rest); !line.MatchString(text) {
			t.Errorf("%s: %q does not start with its level", number, text)
		}
		if i == 0 && Running().Version != number {
			t.Errorf("running %q, want %q", Running().Version, number)
		}
	}
}
