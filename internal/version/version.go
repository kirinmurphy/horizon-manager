// Package version says which Horizon this program is.
package version

import (
	_ "embed"
	"regexp"
	"runtime/debug"
)

// changes holds one entry per version, newest first. scripts/check-version.mjs
// checks its form, and that a change to the program adds an entry.
//
//go:embed CHANGES.md
var changes string

var heading = regexp.MustCompile(`(?m)^## (\d+\.\d+\.\d+)$`)

// Info describes a build of Horizon.
type Info struct {
	Version string `json:"version"`
	Commit  string `json:"commit,omitempty"`
	// MergedAt is the commit's time in RFC 3339. GitHub makes the commit on main
	// when it merges a pull request, so for merged code this is the merge.
	MergedAt string `json:"mergedAt,omitempty"`
	// Development marks a build that no commit describes: one with uncommitted
	// edits or new files, or without a build stamp, as `go run` makes.
	Development bool `json:"development"`
}

// Running describes the running program.
func Running() Info {
	build, _ := debug.ReadBuildInfo()
	return describe(changes, build)
}

func describe(changes string, build *debug.BuildInfo) Info {
	var info Info
	if first := heading.FindStringSubmatch(changes); first != nil {
		info.Version = first[1]
	}
	clean := false
	if build != nil {
		for _, setting := range build.Settings {
			switch setting.Key {
			case "vcs.revision":
				info.Commit = setting.Value
			case "vcs.time":
				info.MergedAt = setting.Value
			case "vcs.modified":
				clean = setting.Value == "false"
			}
		}
	}
	info.Development = !clean || info.Commit == "" || info.MergedAt == ""
	return info
}
