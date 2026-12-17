// Package integration tests the server as a whole: HTTP, criteria, route sets and the real engine,
// on the stand-in graph around Annecy.
package integration

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/lesloi/path-finder/apps/server/contract"
	"github.com/lesloi/path-finder/apps/server/engine"
	"github.com/lesloi/path-finder/apps/server/generator"
	"github.com/lesloi/path-finder/apps/server/internal/standin"
	"github.com/lesloi/path-finder/apps/server/server"
)

// footKeys are the engines the server serves: every surface preference of walking.
func footKeys() []engine.EngineKey {
	keys := make([]engine.EngineKey, len(engine.ProfileNames))
	for i, name := range engine.ProfileNames {
		keys[i] = engine.EngineKey{Mode: engine.Foot, Profile: name}
	}
	return keys
}

func newServer(t *testing.T) http.Handler {
	t.Helper()
	dir := t.TempDir()
	if _, err := standin.Write(dir); err != nil {
		t.Fatal(err)
	}
	return serverOn(t, dir)
}

func serverOn(t *testing.T, dir string) http.Handler {
	t.Helper()
	zones, err := engine.OpenZones(dir, footKeys()...)
	if err != nil {
		t.Fatal(err)
	}
	engines := map[engine.EngineKey]generator.Looper{}
	for _, name := range engine.ProfileNames {
		key := engine.EngineKey{Mode: engine.Foot, Profile: name}
		engines[key] = zones.Engine(key)
	}
	web := t.TempDir()
	if err := os.WriteFile(filepath.Join(web, "build-id"), []byte("build-1"), 0o644); err != nil {
		t.Fatal(err)
	}
	return server.New(server.Config{
		WebRoot:  web,
		Coverage: zones,
		// A fixed seed: what the tests assert on the routes found does not depend on chance.
		Generator: &generator.Generator{Engines: engines, Seed: func() uint64 { return 7 }},
	})
}

func routeSets(t *testing.T, h http.Handler, body string) (int, []contract.Route, string) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/route-sets", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var answer struct {
		Routes []contract.Route `json:"routes"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &answer)
	return rec.Code, answer.Routes, rec.Body.String()
}

func criteria(target, rest string) string {
	return `{"start":[6.1294,45.8992],"target":` + target + `,"surface":"any","pace":6` + rest + `}`
}

func TestRouteSetOfTheDefaultCriteria(t *testing.T) {
	h := newServer(t)
	start := time.Now()
	code, routes, body := routeSets(t, h, criteria(`{"distance":10}`, ""))
	t.Logf("route set in %v", time.Since(start))

	if code != 200 {
		t.Fatalf("status %d: %s", code, body)
	}
	if len(routes) < 3 {
		t.Fatalf("%d routes, the web app lists at least three: %s", len(routes), body[:min(len(body), 300)])
	}
	var unpaved, paved bool
	for i, r := range routes {
		if r.Distance < 7.5 || r.Distance > 12.5 {
			t.Errorf("route %d is %.1f km for a 10 km target", i, r.Distance)
		}
		if r.ElevationGain == nil || r.ElevationLoss == nil {
			t.Errorf("route %d has no elevation gain or loss", i)
		}
		first, last := r.Geometry[0], r.Geometry[len(r.Geometry)-1]
		if len(first) != 3 || first[0] != last[0] || first[1] != last[1] {
			t.Errorf("route %d: first %v, last %v: a loop with heights on every point", i, first, last)
		}
		var end float64
		for _, s := range r.Surfaces {
			if s.From != end || s.To <= s.From {
				t.Errorf("route %d: stretch %+v does not follow the previous one, which ends at %v", i, s, end)
			}
			end = s.To
			paved, unpaved = paved || s.Surface == "paved", unpaved || s.Surface == "unpaved"
		}
		if end != r.Distance {
			t.Errorf("route %d: stretches end at %v km, the route at %v", i, end, r.Distance)
		}
	}
	if !paved || !unpaved {
		t.Errorf("the stand-in graph has both surfaces: paved %v, unpaved %v", paved, unpaved)
	}
}

func TestRouteSetsForBothActivitiesAndTargets(t *testing.T) {
	h := newServer(t)
	for name, body := range map[string]string{
		"a short distance":        criteria(`{"distance":8}`, ""),
		"a target duration":       criteria(`{"duration":60}`, ""),
		"a target elevation gain": criteria(`{"distance":10}`, `,"elevationGain":200`),
		"the hilly shortcut":      criteria(`{"distance":10}`, `,"elevationGain":"hilly"`),
	} {
		t.Run(name, func(t *testing.T) {
			code, routes, out := routeSets(t, h, body)
			if code != 200 || len(routes) == 0 {
				t.Errorf("status %d, %d routes: %s", code, len(routes), out[:min(len(out), 200)])
			}
		})
	}
}

func TestRouteSetsAcceptRepeatedLoops(t *testing.T) {
	h := newServer(t)
	code, routes, body := routeSets(t, h, criteria(`{"distance":9}`, `,"elevationGain":1200,"repeats":true`))
	if code != 200 || len(routes) == 0 {
		t.Fatalf("status %d, %d routes: %s", code, len(routes), body[:min(len(body), 200)])
	}
	repeated := false
	for i, r := range routes {
		if r.Laps > contract.MaxLaps() {
			t.Errorf("route %d runs %d laps, over the maximum", i, r.Laps)
		}
		repeated = repeated || r.Laps > 1
		first, last := r.Geometry[0], r.Geometry[len(r.Geometry)-1]
		if first[0] != last[0] || first[1] != last[1] {
			t.Errorf("route %d: first %v, last %v: a loop", i, first, last)
		}
		if end := r.Surfaces[len(r.Surfaces)-1].To; end != r.Distance {
			t.Errorf("route %d: stretches end at %v km, the route at %v", i, end, r.Distance)
		}
	}
	if !repeated {
		t.Errorf("no route runs several laps: %s", body[:min(len(body), 400)])
	}
}

func TestAStartFarFromAnyWayHasNoRoutes(t *testing.T) {
	h := newServer(t)
	body := strings.Replace(criteria(`{"distance":10}`, ""), "[6.1294,45.8992]", "[2.35,48.85]", 1)
	code, routes, out := routeSets(t, h, body)
	if code != 200 || routes == nil || len(routes) != 0 {
		t.Errorf("status %d, routes %v: %s", code, routes, out)
	}
}

func TestRefusals(t *testing.T) {
	h := newServer(t)
	if code, _, out := routeSets(t, h, criteria(`{"distance":51}`, "")); code != 400 || !strings.Contains(out, `"field":"target"`) {
		t.Errorf("a distance over the limit: %d %s", code, out)
	}
	if code, _, out := routeSets(t, h, `{"start":`); code != 400 || !strings.Contains(out, "invalid-json") {
		t.Errorf("broken JSON: %d %s", code, out)
	}
	plain := httptest.NewRequest(http.MethodPost, "/api/v1/route-sets", strings.NewReader(criteria(`{"distance":10}`, "")))
	plain.Header.Set("Content-Type", "text/plain")
	plainRec := httptest.NewRecorder()
	h.ServeHTTP(plainRec, plain)
	if plainRec.Code != 400 || !strings.Contains(plainRec.Body.String(), "invalid-json") {
		t.Errorf("a text/plain body: %d %s", plainRec.Code, plainRec.Body.String())
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/route-sets", strings.NewReader(criteria(`{"distance":10}`, "")))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Api-Version", "build-0")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 426 {
		t.Errorf("stale build: %d", rec.Code)
	}
}

func TestHealth(t *testing.T) {
	h := newServer(t)
	for path, want := range map[string]string{"/healthz": "."} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != want {
			t.Errorf("%s: %d %q", path, rec.Code, rec.Body.String())
		}
	}
}

// A pod mounts the data volume read-only: it must start and answer from it.
func TestServesFromAReadOnlyDataDirectory(t *testing.T) {
	dir := t.TempDir()
	if _, err := standin.Write(dir); err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "*"))
	for _, f := range files {
		if err := os.Chmod(f, 0o444); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	if f, err := os.OpenFile(filepath.Join(dir, "probe"), os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
		f.Close()
		t.Skip("the directory is writable anyway (running as root?)")
	}

	code, routes, body := routeSets(t, serverOn(t, dir), criteria(`{"distance":10}`, ""))
	if code != 200 || len(routes) == 0 {
		t.Errorf("status %d, %d routes: %s", code, len(routes), body[:min(len(body), 200)])
	}
	if now, _ := filepath.Glob(filepath.Join(dir, "*")); len(now) != len(files) {
		t.Errorf("serving wrote into the data directory: %v", now)
	}
}

// A data directory can hold one subdirectory per zone, each with its graph and landmarks.
func TestServesFromADirectoryOfZones(t *testing.T) {
	dir := t.TempDir()
	for _, zone := range []string{"zone-a", "zone-b"} {
		if err := os.MkdirAll(filepath.Join(dir, zone), 0o755); err != nil {
			t.Fatal(err)
		}
		if _, err := standin.Write(filepath.Join(dir, zone)); err != nil {
			t.Fatal(err)
		}
	}
	code, routes, body := routeSets(t, serverOn(t, dir), criteria(`{"distance":10}`, ""))
	if code != 200 || len(routes) == 0 {
		t.Errorf("status %d, %d routes: %s", code, len(routes), body[:min(len(body), 200)])
	}
}

// The surface preference steers the search itself: on a graph with paved ways west of the start and
// rough tracks east of it, the same seeds find loops that are the more unpaved the more it asks for.
func TestTheSurfacePreferenceSteersTheSearch(t *testing.T) {
	dir := t.TempDir()
	if _, err := standin.Write(dir); err != nil {
		t.Fatal(err)
	}
	zones, err := engine.OpenZones(dir, footKeys()...)
	if err != nil {
		t.Fatal(err)
	}
	share := map[string]float64{}
	for _, name := range engine.ProfileNames {
		var unpaved, total float64
		for seed := uint64(1); seed <= 5; seed++ {
			loops, err := zones.Engine(engine.EngineKey{Mode: engine.Foot, Profile: name}).Loops(context.Background(), engine.LoopRequest{
				Start: engine.Point{Lat: standin.Start[1], Lon: standin.Start[0]}, Distance: 8000, Candidates: 10, Seed: seed,
				IncludeTechnical: true, // the stand-in's unpaved ways are the technical ones
			})
			if err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			for _, l := range loops {
				for _, s := range l.Stretches {
					total += s.Meters
					if s.Unpaved {
						unpaved += s.Meters
					}
				}
			}
		}
		if total == 0 {
			t.Fatalf("%s: no loop", name)
		}
		share[name] = unpaved / total
	}
	t.Logf("unpaved share of the loops: %v", share)
	if !(share["paved"] < share["any"] && share["any"] < share["unpaved"]) {
		t.Errorf("unpaved share by preference = %v, want paved < any < unpaved", share)
	}
	if share["paved"] >= 0.5 || share["unpaved"] <= 0.5 {
		t.Errorf("unpaved share by preference = %v, want a majority of paved ways for paved and of unpaved ways for unpaved", share)
	}
}

func TestRoutesThroughTechnicalStretchesAreTold(t *testing.T) {
	h := newServer(t)
	code, routes, body := routeSets(t, h, `{"start":[6.1294,45.8992],"target":{"distance":10},"surface":"unpaved","pace":6,"includeTechnical":true}`)
	if code != 200 {
		t.Fatalf("status %d: %s", code, body)
	}
	technical := 0
	for _, r := range routes {
		if r.Technical {
			technical++
		}
	}
	if technical == 0 {
		t.Errorf("none of %d routes holds a technical stretch though the unpaved ways are the technical ones", len(routes))
	}
}

// The cells the stand-in graph covers are in the sample answer that the web app's tests read too.
func TestCoverageIsTheSampleAnswer(t *testing.T) {
	h := newServer(t)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/coverage", nil))
	if rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	sample, err := os.ReadFile("../contract/testdata/coverage.json")
	if err != nil {
		t.Fatal(err)
	}
	var got, want any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(sample, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("coverage %s, want %s", rec.Body, sample)
	}
}

// The cells of the served graph do not change between requests, so the answer is revalidated rather
// than sent again whole.
func TestCoverageIsRevalidated(t *testing.T) {
	h := newServer(t)
	first := httptest.NewRecorder()
	h.ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/api/v1/coverage", nil))
	if first.Code != http.StatusOK {
		t.Fatalf("status %d: %s", first.Code, first.Body)
	}
	etag := first.Header().Get("ETag")
	if etag == "" {
		t.Fatal("no ETag")
	}

	req := httptest.NewRequest(http.MethodGet, "/api/v1/coverage", nil)
	req.Header.Set("If-None-Match", etag)
	again := httptest.NewRecorder()
	h.ServeHTTP(again, req)
	if again.Code != http.StatusNotModified {
		t.Errorf("status %d, want 304", again.Code)
	}
	if again.Body.Len() != 0 {
		t.Errorf("body %q on a 304", again.Body.String())
	}
}

func TestCoverageRefusesAStaleBuild(t *testing.T) {
	h := newServer(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/coverage", nil)
	req.Header.Set("X-Api-Version", "build-0")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUpgradeRequired {
		t.Errorf("status %d, want 426", rec.Code)
	}
}

func TestRouteSetsThroughWaypoints(t *testing.T) {
	h := newServer(t)
	for name, waypoints := range map[string]string{
		"one waypoint":    `[[6.1380,45.9030]]`,
		"three waypoints": `[[6.1380,45.9030],[6.1450,45.9000],[6.1400,45.8950]]`,
	} {
		t.Run(name, func(t *testing.T) {
			code, routes, out := routeSets(t, h, criteria(`{"distance":10}`, `,"waypoints":`+waypoints))

			if code != 200 || len(routes) == 0 {
				t.Fatalf("status %d, %d routes: %s", code, len(routes), out[:min(len(out), 200)])
			}
			for i, r := range routes {
				first, last := r.Geometry[0], r.Geometry[len(r.Geometry)-1]
				if first[0] != last[0] || first[1] != last[1] {
					t.Errorf("route %d is not a loop", i)
				}
			}
		})
	}
}

func TestRouteSetsToAnEndPoint(t *testing.T) {
	h := newServer(t)

	code, routes, out := routeSets(t, h, criteria(`{"distance":10}`, `,"end":[6.1380,45.9030]`))

	if code != 200 || len(routes) == 0 {
		t.Fatalf("status %d, %d routes: %s", code, len(routes), out[:min(len(out), 200)])
	}
	for i, r := range routes {
		first, last := r.Geometry[0], r.Geometry[len(r.Geometry)-1]
		if first[0] == last[0] && first[1] == last[1] {
			t.Errorf("route %d is a loop, want it to finish at the end point", i)
		}
	}
}

func TestEndPointRefusalsNameTheFieldNeverAPosition(t *testing.T) {
	h := newServer(t)
	cases := map[string]string{
		"an end beyond the longest route": criteria(`{"distance":5}`, `,"end":[9.0,48.0]`),
		"an end off the ways":             criteria(`{"distance":10}`, `,"end":[6.1916,45.8992]`),
	}
	for name, body := range cases {
		t.Run(name, func(t *testing.T) {
			code, _, out := routeSets(t, h, body)

			if code != 400 || strings.TrimSpace(out) != `{"error":"invalid-criteria","field":"end"}` {
				t.Errorf("status %d: %s", code, out)
			}
		})
	}
}

func TestWaypointRefusalsNameAFieldOrANumberNeverAPosition(t *testing.T) {
	h := newServer(t)
	cases := map[string]struct{ criteria, want string }{
		"waypoints beyond the longest route": {criteria(`{"distance":5}`, `,"waypoints":[[9.0,48.0]]`), `{"error":"invalid-criteria","field":"waypoints"}`},
		"a waypoint off the ways":            {criteria(`{"distance":10}`, `,"waypoints":[[6.1380,45.9030],[6.1916,45.8992]]`), `{"error":"invalid-criteria","field":"waypoints","waypoint":2}`},
		"too many waypoints":                 {criteria(`{"distance":10}`, `,"waypoints":[[6.1,45.9],[6.1,45.9],[6.1,45.9],[6.1,45.9],[6.1,45.9],[6.1,45.9]]`), `{"error":"invalid-criteria","field":"waypoints"}`},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			code, _, out := routeSets(t, h, tc.criteria)

			if code != 400 || strings.TrimSpace(out) != tc.want {
				t.Errorf("status %d: %s, want %s", code, out, tc.want)
			}
		})
	}
	t.Run("a start off the ways", func(t *testing.T) {
		// 800 m east of the stand-in graph's last way, which a start may be 400 m from.
		body := strings.Replace(criteria(`{"distance":10}`, `,"waypoints":[[6.1871,45.8992]]`), "[6.1294,45.8992]", "[6.1960,45.8992]", 1)

		code, _, out := routeSets(t, h, body)

		if code != 400 || strings.TrimSpace(out) != `{"error":"invalid-criteria","field":"start"}` {
			t.Errorf("status %d: %s", code, out)
		}
	})
}

func TestARefusedPaceIsNeverAnEmptyAnswer(t *testing.T) {
	h := newServer(t)
	body := strings.Replace(criteria(`{"distance":10}`, ""), `"pace":6`, `"pace":1e308`, 1)

	code, _, out := routeSets(t, h, body)

	if code != http.StatusBadRequest || strings.TrimSpace(out) != `{"error":"invalid-criteria","field":"pace"}` {
		t.Errorf("status %d: %q, want a 400 naming the pace", code, out)
	}
}

func TestRoutesKeepOutOfAnAvoidedArea(t *testing.T) {
	// Arrange
	h := newServer(t)
	centre, radiusM := [2]float64{6.1380, 45.9030}, 300.0
	body := criteria(`{"distance":10}`, `,"avoidedAreas":[{"center":[6.1380,45.9030],"radius":300}]`)
	// Act
	code, routes, out := routeSets(t, h, body)
	// Assert
	if code != 200 || len(routes) == 0 {
		t.Fatalf("status %d, %d routes: %s", code, len(routes), out[:min(len(out), 200)])
	}
	cosl := math.Cos(centre[1] * math.Pi / 180)
	for i, r := range routes {
		for _, p := range r.Geometry {
			if d := math.Hypot((p[0]-centre[0])*111194.9*cosl, (p[1]-centre[1])*111194.9); d <= radiusM {
				t.Fatalf("route %d goes %.0f m from the centre of a %.0f m area", i, d, radiusM)
			}
		}
	}
}

func TestAvoidedAreaRefusalsNameAFieldAndANumberNeverAPosition(t *testing.T) {
	h := newServer(t)
	cases := map[string]struct{ criteria, want string }{
		"a start inside an area": {criteria(`{"distance":10}`, `,"avoidedAreas":[{"center":[6.1380,45.9030],"radius":300},{"center":[6.1294,45.8992],"radius":300}]`), `{"error":"invalid-criteria","field":"avoidedAreas","area":2}`},
		"too many areas":         {criteria(`{"distance":10}`, `,"avoidedAreas":[`+strings.Repeat(`{"center":[6.2,45.9],"radius":100},`, 3)+`{"center":[6.2,45.9],"radius":100}]`), `{"error":"invalid-criteria","field":"avoidedAreas"}`},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			code, _, out := routeSets(t, h, tc.criteria)

			if code != 400 || strings.TrimSpace(out) != tc.want {
				t.Errorf("status %d: %s, want %s", code, out, tc.want)
			}
		})
	}
}
