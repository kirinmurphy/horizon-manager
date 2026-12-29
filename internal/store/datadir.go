package store

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

const (
	dbFile    = "planner.db"
	lockFile  = "horizon.lock"
	backupDir = "backups"
)

// CheckDataDir refuses directories that would put private data in a source
// checkout or point this service at the original Python planner's store. It
// changes nothing.
func CheckDataDir(dir string) error {
	for _, name := range []string{"horizon.db", "horizon.config.yaml"} {
		if _, err := os.Lstat(filepath.Join(dir, name)); err == nil {
			return fmt.Errorf("%s holds the original Python planner's data (%s); choose another directory, or use `horizon import` to copy it", dir, name)
		}
	}
	return OutsideCheckout(dir)
}

// OutsideCheckout refuses paths inside a Git working tree.
func OutsideCheckout(path string) error {
	at, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	// Resolve links through the nearest existing ancestor; the rest does not exist yet.
	for {
		if real, err := filepath.EvalSymlinks(at); err == nil {
			at = real
			break
		}
		parent := filepath.Dir(at)
		if parent == at {
			break
		}
		at = parent
	}
	for {
		if _, err := os.Lstat(filepath.Join(at, ".git")); err == nil {
			return fmt.Errorf("%s is inside the Git checkout %s; private data belongs outside it", path, at)
		}
		parent := filepath.Dir(at)
		if parent == at {
			return nil
		}
		at = parent
	}
}

// lockDir makes this process the directory's only service.
func lockDir(dir string) (*os.File, error) {
	f, err := os.OpenFile(filepath.Join(dir, lockFile), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, fmt.Errorf("another Horizon process is already using %s", dir)
		}
		return nil, err
	}
	return f, nil
}
