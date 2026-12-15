package engine

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/lesloi/path-finder/apps/server/contract"
)

// The web app draws the veil on the grid of contract.json: the engine's must be the same.
func TestCoverageGridIsTheOneOfTheContract(t *testing.T) {
	if CoverageCellsPerDegree != contract.CoverageCellsPerDegree() {
		t.Errorf("the engine has %d cells to the degree, contract.json %d", CoverageCellsPerDegree, contract.CoverageCellsPerDegree())
	}
}

// A reload brings the coverage of the files it maps, not the one of the zones it replaces.
func TestReloadReplacesTheCoverage(t *testing.T) {
	dir := t.TempDir()
	writeZone(t, dir, squareAt(45.905, 6.11, 0.002))
	r := newReloader(t, dir)
	if got := r.Coverage(); !reflect.DeepEqual(got, [][4]float64{{6.1, 45.9, 6.2, 46}}) {
		t.Fatalf("coverage = %v", got)
	}

	replaceZone(t, dir, squareAt(48.05, -2.55, 0.002))
	if swapped, err := r.Reload(); err != nil || !swapped {
		t.Fatalf("reload = %v, %v", swapped, err)
	}

	if got := r.Coverage(); !reflect.DeepEqual(got, [][4]float64{{-2.6, 48, -2.5, 48.1}}) {
		t.Errorf("coverage after the reload = %v", got)
	}
}

// squareAt is four nodes joined in a square whose south-west corner is at the given degrees.
func squareAt(lat, lon, side float64) *testGraph {
	g := &testGraph{}
	for _, d := range [][2]float64{{0, 0}, {0, side}, {side, side}, {side, 0}} {
		g.nodes = append(g.nodes, node{Lat: int32((lat + d[0]) * 1e7), Lon: int32((lon + d[1]) * 1e7), Elev: 1000})
		g.edges = append(g.edges, nil)
	}
	for i := 0; i < 4; i++ {
		g.connect(i, (i+1)%4, KindPath)
	}
	return g
}

func TestCoverageIsTheCellsHoldingANode(t *testing.T) {
	dir := t.TempDir()
	// West of Greenwich, over two cells; and a second zone on the same cells, as zones overlap by design.
	// Then the overseas ones, south of the equator (Réunion, Mayotte) and west of Greenwich (French Guiana).
	writeZone(t, filepath.Join(dir, "brittany"), squareAt(48.01, -2.51, 0.02))
	writeZone(t, filepath.Join(dir, "brittany-east"), squareAt(48.02, -2.49, 0.002))
	writeZone(t, filepath.Join(dir, "annecy"), squareAt(45.905, 6.11, 0.002))
	writeZone(t, filepath.Join(dir, "reunion"), squareAt(-21.155, 55.455, 0.002))
	writeZone(t, filepath.Join(dir, "mayotte"), squareAt(-12.855, 45.155, 0.002))
	writeZone(t, filepath.Join(dir, "guyane"), squareAt(4.945, -52.355, 0.002))
	z, err := OpenZones(dir, footKey("any"), footKey("paved"))
	if err != nil {
		t.Fatal(err)
	}
	want := [][4]float64{
		{55.4, -21.2, 55.5, -21.1},
		{45.1, -12.9, 45.2, -12.8},
		{-52.4, 4.9, -52.3, 5},
		{6.1, 45.9, 6.2, 46},
		{-2.6, 48, -2.5, 48.1},
		{-2.5, 48, -2.4, 48.1},
	}
	if got := z.Coverage(); !reflect.DeepEqual(got, want) {
		t.Errorf("coverage = %v, want %v", got, want)
	}
}

func TestReloaderCoverage(t *testing.T) {
	dir := t.TempDir()
	writeZone(t, dir, squareAt(45.905, 6.11, 0.002))
	r, err := NewReloader(dir, footKey("any"), footKey("paved"))
	if err != nil {
		t.Fatal(err)
	}
	if got := r.Coverage(); !reflect.DeepEqual(got, [][4]float64{{6.1, 45.9, 6.2, 46}}) {
		t.Errorf("coverage = %v", got)
	}
}

func TestCoarseRoundsDown(t *testing.T) {
	for _, tc := range []struct {
		units int64
		want  int64
	}{{0, 0}, {999_999, 0}, {1_000_000, 1}, {-1, -1}, {-1_000_000, -1}, {-1_000_001, -2}, {-25_100_000, -26}} {
		if got := coarse(tc.units, 10); got != tc.want {
			t.Errorf("coarse(%d) = %d, want %d", tc.units, got, tc.want)
		}
	}
}

// A start within the snap distance of a node is served, so the cell it is in counts though it holds no node.
func TestCoverageReachesAsFarAsAStartSnaps(t *testing.T) {
	dir := t.TempDir()
	// 0.0005° (about 40 m) from the west edge of its cell, and 300 m from the south edge of the cell below.
	writeZone(t, dir, squareAt(45.9027, 6.1005, 0.002))
	z, err := OpenZones(dir, footKey("any"), footKey("paved"))
	if err != nil {
		t.Fatal(err)
	}
	want := [][4]float64{
		{6, 45.8, 6.1, 45.9},
		{6.1, 45.8, 6.2, 45.9},
		{6, 45.9, 6.1, 46},
		{6.1, 45.9, 6.2, 46},
	}
	if got := z.Coverage(); !reflect.DeepEqual(got, want) {
		t.Errorf("coverage = %v, want %v", got, want)
	}
}

func TestCoverageLeavesOutWhatIsPastTheSnapDistance(t *testing.T) {
	dir := t.TempDir()
	// More than 400 m from every edge of the cell: it alone is covered.
	writeZone(t, dir, squareAt(45.95, 6.15, 0.002))
	z, err := OpenZones(dir, footKey("any"), footKey("paved"))
	if err != nil {
		t.Fatal(err)
	}
	if got := z.Coverage(); !reflect.DeepEqual(got, [][4]float64{{6.1, 45.9, 6.2, 46}}) {
		t.Errorf("coverage = %v", got)
	}
}

// stampGraph sets the date of the data in the header of a graph file, as a build from a dated extract does.
func stampGraph(t *testing.T, dir string, stamp time.Time) {
	t.Helper()
	path := filepath.Join(dir, GraphFileName)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	head, ok := readGraphHead(data)
	if !ok {
		t.Fatal("not a graph file")
	}
	head.dataTime = stamp.Unix()
	copy(data, head.encode())
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestDataTimeIsTheOldestOfTheZones(t *testing.T) {
	// Arrange
	dir := t.TempDir()
	old, recent := time.Date(2026, 12, 1, 21, 0, 0, 0, time.UTC), time.Date(2026, 12, 14, 21, 0, 0, 0, time.UTC)
	writeZone(t, filepath.Join(dir, "annecy"), squareAt(45.905, 6.11, 0.002))
	writeZone(t, filepath.Join(dir, "brittany"), squareAt(48.01, -2.51, 0.02))
	stampGraph(t, filepath.Join(dir, "annecy"), recent)
	stampGraph(t, filepath.Join(dir, "brittany"), old)

	// Act
	z, err := OpenZones(dir, footKey("any"), footKey("paved"))
	if err != nil {
		t.Fatal(err)
	}
	defer z.close()

	// Assert
	if got := z.DataTime(); !got.Equal(old) {
		t.Errorf("DataTime = %v, want %v", got, old)
	}
}

// touchGraph sets the modification time of the graph file of a zone, which is when it was built or last copied.
func touchGraph(t *testing.T, dir string, at time.Time) {
	t.Helper()
	if err := os.Chtimes(filepath.Join(dir, GraphFileName), at, at); err != nil {
		t.Fatal(err)
	}
}

func TestDataTimeFallsBackOnTheDateOfTheFileWhenAZoneHasNone(t *testing.T) {
	// Arrange: the undated zone is older, as a file, than the dated one
	dir := t.TempDir()
	fileDate := time.Date(2026, 11, 2, 0, 49, 0, 0, time.UTC)
	writeZone(t, filepath.Join(dir, "annecy"), squareAt(45.905, 6.11, 0.002))
	writeZone(t, filepath.Join(dir, "brittany"), squareAt(48.01, -2.51, 0.02))
	stampGraph(t, filepath.Join(dir, "annecy"), time.Date(2026, 12, 14, 21, 0, 0, 0, time.UTC))
	touchGraph(t, filepath.Join(dir, "brittany"), fileDate)

	// Act
	z, err := OpenZones(dir, footKey("any"), footKey("paved"))
	if err != nil {
		t.Fatal(err)
	}
	defer z.close()

	// Assert
	if got := z.DataTime(); !got.Equal(fileDate) {
		t.Errorf("DataTime = %v, want %v, the date of the undated zone's file", got, fileDate)
	}
}

func TestReloadBringsTheDateOfTheFilesItMaps(t *testing.T) {
	dir := t.TempDir()
	writeZone(t, dir, squareAt(45.905, 6.11, 0.002))
	stampGraph(t, dir, time.Date(2026, 12, 1, 21, 0, 0, 0, time.UTC))
	r := newReloader(t, dir)
	later := time.Date(2026, 12, 14, 21, 0, 0, 0, time.UTC)

	replaceZone(t, dir, squareAt(45.905, 6.11, 0.002))
	stampGraph(t, dir, later)
	if swapped, err := r.Reload(); err != nil || !swapped {
		t.Fatalf("reload = %v, %v", swapped, err)
	}

	if got := r.DataTime(); !got.Equal(later) {
		t.Errorf("DataTime after the reload = %v, want %v", got, later)
	}
}
