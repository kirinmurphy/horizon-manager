// Package web embeds the built client in the Go executable.
package web

import (
	"embed"
	"io/fs"
)

// The committed placeholder keeps this directory present before the first build.
//
//go:embed all:dist
var dist embed.FS

// Files returns the contents of the client's build folder.
func Files() fs.FS {
	files, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err) // only possible if the embedded path above is misspelled
	}
	return files
}
