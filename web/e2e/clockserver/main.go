// Command clockserver serves Horizon for browser tests with a clock that the
// test sets by writing a file. The real service has no such control.
package main

import (
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/kirinmurphy/horizon-manager/internal/httpapi"
	"github.com/kirinmurphy/horizon-manager/internal/store"
	"github.com/kirinmurphy/horizon-manager/web"
)

func main() {
	dir := flag.String("data-dir", "", "disposable data directory")
	port := flag.String("port", "0", "loopback port")
	zone := flag.String("timezone", "UTC", "planning time zone")
	clock := flag.String("clock", "", "file holding the current time as RFC 3339")
	flag.Parse()

	now := func() time.Time {
		raw, err := os.ReadFile(*clock)
		if err != nil {
			log.Fatal(err)
		}
		at, err := time.Parse(time.RFC3339, strings.TrimSpace(string(raw)))
		if err != nil {
			log.Fatal(err)
		}
		return at
	}
	s, err := store.Open(store.Options{Dir: *dir, Zone: *zone, Now: now})
	if err != nil {
		log.Fatal(err)
	}
	listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", *port))
	if err != nil {
		log.Fatal(err)
	}
	host := listener.Addr().String()
	log.Printf("Horizon is running at http://%s", host)
	log.Fatal(http.Serve(listener, httpapi.New(s, httpapi.Config{Hosts: []string{host}, Web: web.Files()})))
}
