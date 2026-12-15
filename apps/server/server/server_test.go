package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5/middleware"
	"github.com/lesloi/path-finder/apps/server/contract"
)

// generatorFunc adapts a function to a RouteSetGenerator.
type generatorFunc func(ctx context.Context, body json.RawMessage) (any, error)

func (f generatorFunc) Generate(ctx context.Context, body json.RawMessage) (any, error) {
	return f(ctx, body)
}

func okGenerator(context.Context, json.RawMessage) (any, error) {
	return map[string]any{"routes": []string{"route"}}, nil
}

func webRoot(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	write := func(name, content string) {
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "<html>app</html>")
	write("build-id", "build-2\n")
	write("assets/app-abc123.js", "console.log(1)")
	return dir
}

func newServer(t *testing.T, mutate func(*Config)) http.Handler {
	t.Helper()
	cfg := Config{WebRoot: webRoot(t), Generator: generatorFunc(okGenerator)}
	if mutate != nil {
		mutate(&cfg)
	}
	return New(cfg)
}

type reply struct {
	*httptest.ResponseRecorder
}

func (r reply) errorCode(t *testing.T) string {
	t.Helper()
	var body refusal
	if err := json.Unmarshal(r.Body.Bytes(), &body); err != nil {
		t.Fatalf("body %q is not a JSON refusal: %v", r.Body.String(), err)
	}
	return body.Error
}

func do(h http.Handler, method, path, body, remote string, headers map[string]string) reply {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if remote != "" {
		req.RemoteAddr = remote
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return reply{rec}
}

// postHeaders posts JSON with the media type the route requires, plus any extra header.
func postHeaders(h http.Handler, body, remote string, headers map[string]string) reply {
	all := map[string]string{"Content-Type": "application/json"}
	for k, v := range headers {
		all[k] = v
	}
	return do(h, http.MethodPost, "/api/v1/route-sets", body, remote, all)
}

func post(h http.Handler, body string) reply {
	return postHeaders(h, body, "", nil)
}

func TestEveryAnswerSendsTheSecurityHeaders(t *testing.T) {
	h := newServer(t, nil)
	names := []string{
		"Referrer-Policy", "Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options", "Permissions-Policy",
	}
	for _, path := range []string{"/", "/sw.js", "/assets/app.js", "/api/v1/coverage", "/healthz", "/missing"} {
		header := do(h, http.MethodGet, path, "", "", nil).Header()
		for _, name := range names {
			if header.Get(name) == "" {
				t.Errorf("%s: %s is missing", path, name)
			}
		}
	}
}

func TestRouteSetsAnswerTheRoutes(t *testing.T) {
	r := post(newServer(t, nil), `{"start":[2,48]}`)
	if r.Code != http.StatusOK || strings.TrimSpace(r.Body.String()) != `{"routes":["route"]}` {
		t.Errorf("got %d %s", r.Code, r.Body.String())
	}
}

func TestRouteSetsAnswerTheClosestGain(t *testing.T) {
	closest := 296.0
	h := newServer(t, func(c *Config) {
		c.Generator = generatorFunc(func(context.Context, json.RawMessage) (any, error) {
			return contract.RouteSet{Routes: []contract.Route{}, ClosestElevationGain: &closest}, nil
		})
	})
	r := post(h, `{"start":[2,48]}`)
	if r.Code != http.StatusOK || strings.TrimSpace(r.Body.String()) != `{"routes":[],"closestElevationGain":296}` {
		t.Errorf("got %d %s", r.Code, r.Body.String())
	}
}

func TestRouteSetsRequireAJSONContentType(t *testing.T) {
	h := newServer(t, nil)
	cases := map[string]struct {
		headers  map[string]string
		body     string
		want     int
		wantCode string
	}{
		"application/json":        {map[string]string{"Content-Type": "application/json"}, `{"start":[2.35,48.85]}`, 200, ""},
		"with a charset":          {map[string]string{"Content-Type": "application/json; charset=utf-8"}, `{"start":[2.35,48.85]}`, 200, ""},
		"text/plain":              {map[string]string{"Content-Type": "text/plain"}, `{"start":[2.35,48.85]}`, 400, "invalid-json"},
		"no content type":         {nil, `{"start":[2.35,48.85]}`, 400, "invalid-json"},
		"a malformed media type":  {map[string]string{"Content-Type": "application/json; charset"}, `{"start":[2.35,48.85]}`, 400, "invalid-json"},
		"another JSON media type": {map[string]string{"Content-Type": "application/json-patch+json"}, `{"start":[2.35,48.85]}`, 400, "invalid-json"},
		"a body that is not JSON": {map[string]string{"Content-Type": "application/json"}, `{"start":[2.35,48.85`, 400, "invalid-json"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			r := do(h, http.MethodPost, "/api/v1/route-sets", tc.body, "", tc.headers)

			if r.Code != tc.want {
				t.Errorf("status = %d, want %d", r.Code, tc.want)
			}
			if tc.wantCode != "" && (r.errorCode(t) != tc.wantCode || strings.Contains(r.Body.String(), "2.35")) {
				t.Errorf("body = %s, want %q without the start point", r.Body.String(), tc.wantCode)
			}
		})
	}
}

func TestRouteSetsRefusals(t *testing.T) {
	failing := func(err error) func(*Config) {
		return func(c *Config) {
			c.Generator = generatorFunc(func(context.Context, json.RawMessage) (any, error) { return nil, err })
		}
	}
	t.Run("invalid JSON never echoes the body", func(t *testing.T) {
		r := post(newServer(t, nil), `{"start":[2.35,48.85`)
		if r.Code != 400 || r.errorCode(t) != "invalid-json" || strings.Contains(r.Body.String(), "2.35") {
			t.Errorf("got %d %s", r.Code, r.Body.String())
		}
	})
	t.Run("invalid criteria names the field", func(t *testing.T) {
		r := post(newServer(t, failing(&contract.CriteriaError{Field: "pace"})), `{}`)
		if r.Code != 400 || strings.TrimSpace(r.Body.String()) != `{"error":"invalid-criteria","field":"pace"}` {
			t.Errorf("got %d %s", r.Code, r.Body.String())
		}
	})
	t.Run("a refused waypoint is told by its number", func(t *testing.T) {
		r := post(newServer(t, failing(&contract.CriteriaError{Field: "waypoints", Waypoint: 2})), `{}`)
		if r.Code != 400 || strings.TrimSpace(r.Body.String()) != `{"error":"invalid-criteria","field":"waypoints","waypoint":2}` {
			t.Errorf("got %d %s", r.Code, r.Body.String())
		}
	})
	t.Run("a bug is a 500 without its message", func(t *testing.T) {
		r := post(newServer(t, failing(os.ErrPermission)), `{}`)
		if r.Code != 500 || r.Body.Len() != 0 {
			t.Errorf("got %d %q", r.Code, r.Body.String())
		}
	})
	t.Run("a slow generation is a 504", func(t *testing.T) {
		h := newServer(t, func(c *Config) {
			c.GenerationTimeout = 20 * time.Millisecond
			c.Generator = generatorFunc(func(ctx context.Context, _ json.RawMessage) (any, error) {
				<-ctx.Done()
				return nil, ctx.Err()
			})
		})
		if r := post(h, `{}`); r.Code != 504 || r.errorCode(t) != "generation-timeout" {
			t.Errorf("got %d %s", r.Code, r.Body.String())
		}
	})
}

func TestStaleBuildMustReload(t *testing.T) {
	h := newServer(t, nil)
	cases := map[string]struct {
		headers map[string]string
		want    int
	}{
		"other build":   {map[string]string{"X-Api-Version": "build-1"}, 426},
		"current build": {map[string]string{"X-Api-Version": "build-2"}, 200},
		"no header":     {nil, 200},
	}
	for name, tc := range cases {
		r := postHeaders(h, `{}`, "", tc.headers)
		if r.Code != tc.want {
			t.Errorf("%s: got %d, want %d", name, r.Code, tc.want)
		}
		if tc.want == 426 && r.errorCode(t) != "stale-build" {
			t.Errorf("%s: got %s", name, r.Body.String())
		}
	}
}

func TestRateLimitCountsPerAddress(t *testing.T) {
	h := newServer(t, func(c *Config) { c.Limits = true })
	from := func(remote string) reply { return postHeaders(h, `{}`, remote, nil) }
	for i := 0; i < 60; i++ {
		if r := from("198.51.100.1:1000"); r.Code != 200 {
			t.Fatalf("request %d: got %d", i+1, r.Code)
		}
	}
	r := from("198.51.100.1:1000")
	if r.Code != 429 || r.errorCode(t) != "rate-limited" || r.Header().Get("Retry-After") == "" {
		t.Errorf("61st request: got %d %s, Retry-After %q", r.Code, r.Body.String(), r.Header().Get("Retry-After"))
	}
	if r := from("198.51.100.2:1000"); r.Code != 200 {
		t.Errorf("another address: got %d", r.Code)
	}
}

func TestRateLimitIsForgottenWhenTheWindowEnds(t *testing.T) {
	l := newRateLimiter(1, time.Hour)
	if _, ok := l.admit("a"); !ok {
		t.Fatal("first request refused")
	}
	if retry, ok := l.admit("a"); ok || retry < 1 {
		t.Errorf("second request: admitted %v, retry after %d", ok, retry)
	}
	l.rotate()
	if _, ok := l.admit("a"); !ok {
		t.Error("request refused after the window ended")
	}
}

func TestRateKeyCountsAnIPv6HostAsOne(t *testing.T) {
	if rateKey("2001:db8:1:2:aaaa::1") != rateKey("2001:db8:1:2:bbbb::2") {
		t.Error("two addresses of one /64 count apart")
	}
	if rateKey("2001:db8:1:3::1") == rateKey("2001:db8:1:2::1") {
		t.Error("two /64 count together")
	}
	if rateKey("::ffff:198.51.100.1") != "198.51.100.1" {
		t.Errorf("mapped IPv4 key = %s", rateKey("::ffff:198.51.100.1"))
	}
}

func TestConcurrentGenerationsAreCappedNotQueued(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	h := newServer(t, func(c *Config) {
		c.Limits = true
		c.Generator = generatorFunc(func(context.Context, json.RawMessage) (any, error) {
			started <- struct{}{}
			<-release
			return []string{}, nil
		})
	})
	first := make(chan reply)
	go func() { first <- post(h, `{}`) }()
	<-started

	r := post(h, `{}`)
	if r.Code != 429 || r.errorCode(t) != "overloaded" || r.Header().Get("Retry-After") != "1" {
		t.Errorf("second request: got %d %s, Retry-After %q", r.Code, r.Body.String(), r.Header().Get("Retry-After"))
	}
	if got := r.Header().Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q", got)
	}
	close(release)
	if r := <-first; r.Code != 200 {
		t.Errorf("running request: got %d", r.Code)
	}
}

func TestHealthzAnswersEveryone(t *testing.T) {
	h := newServer(t, func(c *Config) { c.Limits = true })
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		if r := do(h, method, "/healthz", "", "203.0.113.9:1", nil); r.Code != 200 {
			t.Errorf("%s /healthz: got %d", method, r.Code)
		}
	}
	if r := do(h, http.MethodGet, "/healthz", "", "", nil); r.Body.String() != "." {
		t.Errorf("body = %q", r.Body.String())
	}
}

func TestClientAddressIsTheConnectionUnlessAProxyIsTrusted(t *testing.T) {
	proxies, _ := ParseAddressRanges("10.0.0.0/8", "TRUSTED_PROXIES")
	// The address the server takes the client for, as a generation sees it.
	clientSeenBy := func(trusted []netip.Prefix) func(remote, forwarded string) string {
		var seen string
		h := newServer(t, func(c *Config) {
			c.TrustedProxies = trusted
			c.Generator = generatorFunc(func(ctx context.Context, _ json.RawMessage) (any, error) {
				seen = middleware.GetClientIP(ctx)
				return nil, nil
			})
		})
		return func(remote, forwarded string) string {
			headers := map[string]string{}
			if forwarded != "" {
				headers["X-Forwarded-For"] = forwarded
			}
			postHeaders(h, `{}`, remote, headers)
			return seen
		}
	}

	t.Run("without trusted proxies the header is ignored", func(t *testing.T) {
		client := clientSeenBy(nil)
		if got := client("10.1.2.3:1", "192.0.2.5"); got != "10.1.2.3" {
			t.Errorf("client = %s, want the connection's 10.1.2.3", got)
		}
	})
	t.Run("a trusted proxy names the client", func(t *testing.T) {
		client := clientSeenBy(proxies)
		for forwarded, want := range map[string]string{
			"192.0.2.5":               "192.0.2.5",
			"192.0.2.5, 10.9.9.9":     "192.0.2.5", // two proxies
			"198.51.100.1, 192.0.2.5": "192.0.2.5", // an entry forged by the client comes first
			"192.0.2.5, 198.51.100.1": "198.51.100.1",
			"not-an-address":          "10.1.2.3", // fails closed, the connection stays
		} {
			if got := client("10.1.2.3:1", forwarded); got != want {
				t.Errorf("X-Forwarded-For %q: client = %s, want %s", forwarded, got, want)
			}
		}
	})
	t.Run("a connection that is not a trusted proxy cannot name the client", func(t *testing.T) {
		client := clientSeenBy(proxies)
		if got := client("203.0.113.9:1", "192.0.2.5"); got != "203.0.113.9" {
			t.Errorf("client = %s, want the connection's 203.0.113.9: the header is forged", got)
		}
	})
	t.Run("a trusted proxy without the header stays the client", func(t *testing.T) {
		if got := clientSeenBy(proxies)("10.1.2.3:1", ""); got != "10.1.2.3" {
			t.Errorf("client = %s", got)
		}
	})
}

func TestDevelopmentLogShowsRequestsAndFailures(t *testing.T) {
	var out strings.Builder
	h := newServer(t, func(c *Config) {
		c.Log = log.New(&out, "", 0)
		c.Generator = generatorFunc(func(context.Context, json.RawMessage) (any, error) { return nil, errors.New("graph is corrupt") })
	})
	post(h, `{}`)
	do(h, http.MethodGet, "/healthz?x=1", "", "", nil)

	for _, want := range []string{"POST http://example.com/api/v1/route-sets", "500", "route-sets: generation failed: graph is corrupt", "healthz?x=1"} {
		if !strings.Contains(out.String(), want) {
			t.Errorf("log lacks %q:\n%s", want, out.String())
		}
	}
}

func TestNoLogByDefault(t *testing.T) {
	var out strings.Builder
	log.SetOutput(&out)
	defer log.SetOutput(os.Stderr)
	h := newServer(t, func(c *Config) {
		c.Generator = generatorFunc(func(context.Context, json.RawMessage) (any, error) { return nil, errors.New("boom") })
	})
	post(h, `{}`)
	if out.Len() != 0 {
		t.Errorf("production wrote a log: %s", out.String())
	}
}

func TestParseAddressRanges(t *testing.T) {
	ranges, err := ParseAddressRanges(" 10.0.0.0/8, 2001:db8::/32 ,198.51.100.1,", "X")
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"10.0.0.0/8", "2001:db8::/32", "198.51.100.1/32"}
	if len(ranges) != len(want) {
		t.Fatalf("ranges = %v", ranges)
	}
	for i, r := range ranges {
		if r.String() != want[i] {
			t.Errorf("range %d = %s, want %s", i, r, want[i])
		}
	}
	for _, bad := range []string{"10.0.0.0/33", "not-an-ip", "10.0.0.0/8/1"} {
		if _, err := ParseAddressRanges(bad, "TRUSTED_PROXIES"); err == nil || !strings.Contains(err.Error(), "TRUSTED_PROXIES") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
}

func TestStaticFilesAreCachedByKind(t *testing.T) {
	h := newServer(t, nil)
	for path, want := range map[string]string{
		"/":                     "no-cache",
		"/assets/app-abc123.js": immutable,
		"/build-id":             "no-cache",
		"/assets/missing.js":    "",
	} {
		r := do(h, http.MethodGet, path, "", "", nil)
		if got := r.Header().Get("Cache-Control"); got != want {
			t.Errorf("%s: Cache-Control = %q (status %d), want %q", path, got, r.Code, want)
		}
	}
	if r := do(h, http.MethodGet, "/", "", "", nil); !strings.Contains(r.Body.String(), "app") {
		t.Errorf("index not served: %q", r.Body.String())
	}
	if r := do(h, http.MethodGet, "/assets/missing.js", "", "", nil); r.Code != 404 {
		t.Errorf("missing file: got %d", r.Code)
	}
	if r := do(h, http.MethodPost, "/", "", "", nil); r.Code != 404 {
		t.Errorf("POST to a static path: got %d", r.Code)
	}
}

func TestWithoutABuiltWebAppAnyBuildIsAccepted(t *testing.T) {
	h := New(Config{WebRoot: t.TempDir(), Generator: generatorFunc(okGenerator)})
	r := postHeaders(h, `{}`, "", map[string]string{"X-Api-Version": "build-0"})
	if r.Code != 200 {
		t.Errorf("no build-id file: got %d", r.Code)
	}
}

func TestWrappedWritersExposeTheirResponseWriter(t *testing.T) {
	rec := httptest.NewRecorder()
	if (&cacheWriter{ResponseWriter: rec}).Unwrap() != rec || (&overloadedWriter{ResponseWriter: rec}).Unwrap() != rec {
		t.Error("Unwrap must return the writer it wraps, for http.ResponseController")
	}
}

func TestRateLimitForgetsAddressesOnItsOwnTimer(t *testing.T) {
	l := newRateLimiter(1, 20*time.Millisecond)
	l.admit("a")
	if _, ok := l.admit("a"); ok {
		t.Fatal("second request admitted")
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, ok := l.admit("a"); ok {
			return // the timer rotated the window, and the address is forgotten
		}
		if time.Now().After(deadline) {
			t.Fatal("the window never ended")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestAPanicAnswers500AndTheServerLivesOn(t *testing.T) {
	calls := 0
	h := newServer(t, func(c *Config) {
		c.Generator = generatorFunc(func(context.Context, json.RawMessage) (any, error) {
			calls++
			if calls == 1 {
				panic("boom")
			}
			return []string{}, nil
		})
	})
	if r := post(h, `{}`); r.Code != 500 || r.Body.Len() != 0 {
		t.Errorf("panic: got %d %q", r.Code, r.Body.String())
	}
	if r := post(h, `{}`); r.Code != 200 {
		t.Errorf("after the panic: got %d", r.Code)
	}
}

func TestASlowUploadDoesNotHoldAGenerationSlot(t *testing.T) {
	h := newServer(t, func(c *Config) { c.Limits = true; c.LoopLimit = 1 })
	pipe, writer := io.Pipe()
	slow := httptest.NewRequest(http.MethodPost, "/api/v1/route-sets", pipe)
	slow.Header.Set("Content-Type", "application/json")
	done := make(chan struct{})
	go func() {
		h.ServeHTTP(httptest.NewRecorder(), slow)
		close(done)
	}()
	_, _ = writer.Write([]byte(`{"sta`)) // the body is on its way, and stays unfinished
	time.Sleep(50 * time.Millisecond)

	if r := post(h, `{}`); r.Code != 200 {
		t.Errorf("another user while an upload is slow: got %d, want 200 (the slot is free)", r.Code)
	}
	_, _ = writer.Write([]byte(`rt":1}`))
	writer.Close()
	<-done
}

func TestRateLimitTableHasABound(t *testing.T) {
	l := newRateLimiter(1, time.Hour)
	for i := 0; i < maxTrackedAddresses; i++ {
		if _, ok := l.admit(fmt.Sprint("address-", i)); !ok {
			t.Fatalf("address %d refused", i)
		}
	}
	if _, ok := l.admit("newcomer-1"); !ok {
		t.Error("the first newcomer shares an empty overflow counter")
	}
	if _, ok := l.admit("newcomer-2"); ok {
		t.Error("newcomers beyond the bound must share one counter")
	}
	if _, ok := l.admit("address-0"); ok {
		t.Error("a known address keeps its own counter: its second request is over the limit")
	}
	if len(l.counts) > maxTrackedAddresses+1 {
		t.Errorf("table has %d entries", len(l.counts))
	}
}

type coverageFunc func() [][4]float64

func (f coverageFunc) Coverage() [][4]float64 { return f() }
func (f coverageFunc) DataTime() time.Time    { return time.Time{} }

// datedCoverage is a coverage of one cell whose data was extracted at a given time.
type datedCoverage struct{ at time.Time }

func (d datedCoverage) Coverage() [][4]float64 { return [][4]float64{{6, 45.8, 6.1, 45.9}} }
func (d datedCoverage) DataTime() time.Time    { return d.at }

func TestCoverageAnswersTheCellsOfTheSource(t *testing.T) {
	h := newServer(t, func(c *Config) {
		c.Coverage = coverageFunc(func() [][4]float64 { return [][4]float64{{6, 45.8, 6.1, 45.9}} })
	})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/coverage", nil))
	if rec.Code != 200 {
		t.Fatalf("status %d", rec.Code)
	}
	if got := strings.TrimSpace(rec.Body.String()); got != `{"cells":[[6,45.8,6.1,45.9]]}` {
		t.Errorf("body %s", got)
	}
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("Cache-Control = %q", rec.Header().Get("Cache-Control"))
	}
	if rec.Header().Get("ETag") == "" {
		t.Error("no ETag")
	}
}

func TestCoverageOfNothingIsAnEmptyList(t *testing.T) {
	h := newServer(t, func(c *Config) { c.Coverage = coverageFunc(func() [][4]float64 { return nil }) })
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/coverage", nil))
	if got := strings.TrimSpace(rec.Body.String()); got != `{"cells":[]}` {
		t.Errorf("body %s", got)
	}
	etag := rec.Header().Get("ETag")
	if etag == "" {
		t.Fatal("no ETag for an empty coverage")
	}
	again := do(h, http.MethodGet, "/api/v1/coverage", "", "", map[string]string{"If-None-Match": etag})
	if again.Code != http.StatusNotModified {
		t.Errorf("status %d for the empty coverage revalidated, want 304", again.Code)
	}
}

// The validator of an answer is the same while its cells are, so that a reload that leaves the
// coverage alone does not make every client fetch it again.
func TestCoverageKeepsTheSameValidatorForTheSameCells(t *testing.T) {
	cells := [][4]float64{{6, 45.8, 6.1, 45.9}}
	h := newServer(t, func(c *Config) { c.Coverage = coverageFunc(func() [][4]float64 { return cells }) })

	first := do(h, http.MethodGet, "/api/v1/coverage", "", "", nil)
	second := do(h, http.MethodGet, "/api/v1/coverage", "", "", nil)

	if first.Code != http.StatusOK || second.Code != http.StatusOK {
		t.Fatalf("status %d and %d", first.Code, second.Code)
	}
	etag := first.Header().Get("ETag")
	if etag == "" {
		t.Fatal("no ETag")
	}
	if got := second.Header().Get("ETag"); got != etag {
		t.Errorf("ETag = %q on the second answer, want %q", got, etag)
	}
	if first.Body.String() != second.Body.String() {
		t.Error("the body changed though the cells did not")
	}

	// The validator comes from the answer itself, so a restarted server keeps it for the same cells.
	restarted := newServer(t, func(c *Config) { c.Coverage = coverageFunc(func() [][4]float64 { return cells }) })
	if got := do(restarted, http.MethodGet, "/api/v1/coverage", "", "", nil).Header().Get("ETag"); got != etag {
		t.Errorf("ETag after a restart = %q, want %q", got, etag)
	}
}

func TestCoverageValidatorChangesWithTheCells(t *testing.T) {
	cells := [][4]float64{{6, 45.8, 6.1, 45.9}}
	h := newServer(t, func(c *Config) { c.Coverage = coverageFunc(func() [][4]float64 { return cells }) })

	before := do(h, http.MethodGet, "/api/v1/coverage", "", "", nil)
	cells = [][4]float64{{-2.6, 48, -2.5, 48.1}}
	after := do(h, http.MethodGet, "/api/v1/coverage", "", "", nil)

	if before.Header().Get("ETag") == after.Header().Get("ETag") {
		t.Errorf("ETag = %q for both coverages", before.Header().Get("ETag"))
	}
	if got := strings.TrimSpace(after.Body.String()); got != `{"cells":[[-2.6,48,-2.5,48.1]]}` {
		t.Errorf("body %s", got)
	}
}

func TestCoverageAnswersNotModifiedToItsValidator(t *testing.T) {
	h := newServer(t, func(c *Config) {
		c.Coverage = coverageFunc(func() [][4]float64 { return [][4]float64{{6, 45.8, 6.1, 45.9}} })
	})
	first := do(h, http.MethodGet, "/api/v1/coverage", "", "", nil)
	etag := first.Header().Get("ETag")

	for _, header := range []string{etag, "W/" + etag, `"other", ` + etag, "*"} {
		r := do(h, http.MethodGet, "/api/v1/coverage", "", "", map[string]string{"If-None-Match": header})
		if r.Code != http.StatusNotModified {
			t.Errorf("If-None-Match %q: status %d, want 304", header, r.Code)
		}
		if r.Body.Len() != 0 {
			t.Errorf("If-None-Match %q: body %q, want none", header, r.Body.String())
		}
		if got := r.Header().Get("ETag"); got != etag {
			t.Errorf("If-None-Match %q: ETag %q, want %q", header, got, etag)
		}
		if got := r.Header().Get("Content-Type"); got != "" {
			t.Errorf("If-None-Match %q: Content-Type %q on a 304", header, got)
		}
		if got := r.Header().Get("Cache-Control"); got != "no-cache" {
			t.Errorf("If-None-Match %q: Cache-Control %q on a 304", header, got)
		}
	}

	stale := do(h, http.MethodGet, "/api/v1/coverage", "", "", map[string]string{"If-None-Match": `"other"`})
	if stale.Code != http.StatusOK {
		t.Errorf("a stale validator: status %d, want 200", stale.Code)
	}
	if got := strings.TrimSpace(stale.Body.String()); got != `{"cells":[[6,45.8,6.1,45.9]]}` {
		t.Errorf("a stale validator: body %s", got)
	}
}

func poiDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "518"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "518", "352.json"), []byte(`{"pois":[{"category":"water","position":[2.35,48.85]}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestPOITileIsServedFromTheDirectory(t *testing.T) {
	h := newServer(t, func(c *Config) { c.POIDir = poiDir(t) })

	got := do(h, http.MethodGet, "/api/v1/poi-tiles/518/352", "", "", nil)

	if got.Code != http.StatusOK || !strings.Contains(got.Body.String(), `"water"`) {
		t.Errorf("status %d, body %q", got.Code, got.Body.String())
	}
	if ct := got.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("Content-Type = %q", ct)
	}
	if cc := got.Header().Get("Cache-Control"); cc != "public, max-age=86400" {
		t.Errorf("Cache-Control = %q", cc)
	}
}

func TestPOITileWithoutPOIsIsEmpty(t *testing.T) {
	for name, dir := range map[string]string{"no tile": poiDir(t), "no directory": filepath.Join(t.TempDir(), "missing")} {
		t.Run(name, func(t *testing.T) {
			h := newServer(t, func(c *Config) { c.POIDir = dir })

			got := do(h, http.MethodGet, "/api/v1/poi-tiles/1/2", "", "", nil)

			if got.Code != http.StatusOK || strings.TrimSpace(got.Body.String()) != `{"pois":[]}` {
				t.Errorf("status %d, body %q", got.Code, got.Body.String())
			}
			if cc := got.Header().Get("Cache-Control"); cc != "public, max-age=86400" {
				t.Errorf("Cache-Control = %q", cc)
			}
		})
	}
}

func TestPOITileRefusesWhatIsNotATileOfTheGrid(t *testing.T) {
	h := newServer(t, func(c *Config) { c.POIDir = poiDir(t) })
	for _, path := range []string{
		"/api/v1/poi-tiles/1024/0", "/api/v1/poi-tiles/0/1024", "/api/v1/poi-tiles/-1/0",
		"/api/v1/poi-tiles/a/0", "/api/v1/poi-tiles/518/352.json", "/api/v1/poi-tiles/518/352/x", "/api/v1/poi-tiles/%2e%2e/etc",
		"/api/v1/poi-tiles/0518/352", "/api/v1/poi-tiles/+518/352",
	} {
		if got := do(h, http.MethodGet, path, "", "", nil); got.Code != http.StatusNotFound {
			t.Errorf("%s: status %d, want 404", path, got.Code)
		}
	}
}

func TestPOITilesAreNeverLogged(t *testing.T) {
	var out strings.Builder
	h := newServer(t, func(c *Config) {
		c.Log = log.New(&out, "", 0)
		c.POIDir = poiDir(t)
	})

	do(h, http.MethodGet, "/api/v1/poi-tiles/518/352", "", "", nil)
	do(h, http.MethodGet, "/api/v1/poi-tiles/1/1", "", "", nil)

	if out.Len() != 0 {
		t.Errorf("a tile request was logged: %s", out.String())
	}
}

func TestWithoutPOIDirTheTileRouteIsNotServed(t *testing.T) {
	h := newServer(t, nil)

	got := do(h, http.MethodGet, "/api/v1/poi-tiles/518/352", "", "", nil)

	if strings.Contains(got.Body.String(), "pois") {
		t.Errorf("body %q", got.Body.String())
	}
}

func TestCoverageTellsTheInstantTheDataWasExtractedInUTC(t *testing.T) {
	// Arrange: a time given in another zone, which the web app converts to the one of the user
	at := time.Date(2026, 12, 15, 0, 30, 0, 0, time.FixedZone("CET", 3600))
	h := newServer(t, func(c *Config) { c.Coverage = datedCoverage{at} })

	// Act
	rec := do(h, http.MethodGet, "/api/v1/coverage", "", "", nil)

	// Assert
	if got := strings.TrimSpace(rec.Body.String()); got != `{"cells":[[6,45.8,6.1,45.9]],"dataTime":"2026-12-14T23:30:00Z"}` {
		t.Errorf("body %s", got)
	}
}

func TestCoverageValidatorChangesWithTheDateOfTheData(t *testing.T) {
	before := newServer(t, func(c *Config) { c.Coverage = datedCoverage{time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)} })
	after := newServer(t, func(c *Config) { c.Coverage = datedCoverage{time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)} })

	first := do(before, http.MethodGet, "/api/v1/coverage", "", "", nil).Header().Get("ETag")
	second := do(after, http.MethodGet, "/api/v1/coverage", "", "", nil).Header().Get("ETag")

	if first == "" || first == second {
		t.Errorf("ETag = %q and %q for two dates of the same cells", first, second)
	}
}

func TestCoverageKeepsTheValidatorWhileTheDateIsTheSame(t *testing.T) {
	at := time.Date(2026, 12, 14, 21, 0, 0, 0, time.UTC)
	h := newServer(t, func(c *Config) { c.Coverage = datedCoverage{at} })

	first := do(h, http.MethodGet, "/api/v1/coverage", "", "", nil)
	second := do(h, http.MethodGet, "/api/v1/coverage", "", "", map[string]string{"If-None-Match": first.Header().Get("ETag")})

	if second.Code != http.StatusNotModified {
		t.Errorf("status %d, want 304", second.Code)
	}
}
