package engine

import (
	"context"
	"encoding/binary"
	"fmt"
	"hash/fnv"
	"math"
	"slices"
	"testing"
)

// routeFingerprint names a route by its length and a hash of every point, so that any change of its way shows.
func routeFingerprint(r *Route) string {
	h := fnv.New32a()
	for _, p := range r.Points {
		_ = binary.Write(h, binary.LittleEndian, [2]float64{p.Lat, p.Lon})
	}
	return fmt.Sprintf("%.0fm %08x", r.Distance, h.Sum32())
}

// TestSeededRoutesStayTheSame pins what each seed gives, so that a change meant to keep the behaviour cannot move a
// route unnoticed. When the routes are meant to change (a new cost, a new source of loops), update the lists from
// the failure message.
//
// No request sets Enough, which stops the search on whichever loops finished first. The lists are sorted, as the
// loops come in the order their goroutines end.
func TestSeededRoutesStayTheSame(t *testing.T) {
	// A terrain with no symmetry, so that the climb steers the loops and no two ways cost the same.
	hills := func(x, y int) float64 { return 100 + 40*math.Sin(float64(x)/3) + 25*math.Cos(float64(y)/4) }
	smallGrid := func() (*testGraph, func(x, y int) int) {
		g := &testGraph{}
		return g, g.grid(21, 21, hills)
	}
	band := AscentBand{Share: 0.2, FloorM: 50}

	for _, tc := range []struct {
		name      string
		graph     func() (*testGraph, func(x, y int) int)
		landmarks bool
		request   func(g *testGraph, at func(x, y int) int) LoopRequest
		want      []string
	}{
		{
			name:  "loop",
			graph: smallGrid,
			request: func(g *testGraph, at func(x, y int) int) LoopRequest {
				return LoopRequest{Start: pointOf(g, at(10, 10)), Distance: 3000, Candidates: 6, Seed: 7}
			},
			want: []string{"2800m ddd19900", "2800m fdc06ab5", "3000m 1300ee30", "3000m 80c0596e", "3000m 92d0efb9", "3000m b7bdf47a"},
		},
		{
			name:      "loop with a gain and landmarks",
			graph:     smallGrid,
			landmarks: true,
			request: func(g *testGraph, at func(x, y int) int) LoopRequest {
				return LoopRequest{Start: pointOf(g, at(10, 10)), Distance: 3000, Ascent: 100, AscentBand: band, Candidates: 6, Seed: 7}
			},
			want: []string{"2800m 4bfc19fc", "2800m 5f220533", "3000m 560826cb", "3000m 80c0596e", "3000m b7bdf47a", "3200m 06c790f7"},
		},
		{
			name:  "loop through a waypoint",
			graph: smallGrid,
			request: func(g *testGraph, at func(x, y int) int) LoopRequest {
				return LoopRequest{Start: pointOf(g, at(10, 10)), Waypoints: []Point{pointOf(g, at(14, 12))}, Distance: 3000, Candidates: 6, Seed: 7}
			},
			want: []string{"2800m 7054bfd1", "3000m 48d79dce", "3000m 85832f69", "3000m c8c5a042", "3400m 06e0b9ec", "3400m 2eb200a2"},
		},
		{
			name:  "route to an end point",
			graph: smallGrid,
			request: func(g *testGraph, at func(x, y int) int) LoopRequest {
				end := pointOf(g, at(17, 10))
				return LoopRequest{Start: pointOf(g, at(3, 10)), End: &end, Distance: 3000, Candidates: 6, Seed: 7}
			},
			want: []string{"3000m 1d274058", "3000m 3ea3b5c3", "3000m 9f9a483e", "3000m b03f3d1a", "3000m bd36dd67", "3000m d1c7897e"},
		},
		{
			name:  "summit source",
			graph: summitTestGraph,
			request: func(g *testGraph, at func(x, y int) int) LoopRequest {
				return LoopRequest{Start: pointOf(g, at(20, 20)), Distance: 8000, Ascent: 250, AscentBand: band, Candidates: 3, Seed: 1}
			},
			want: []string{"6800m bafd8116", "8000m 044cbe6c", "8000m 397eb2cb", "8000m a6ee8f72", "8000m eb198ff2", "8000m f0ae727e"},
		},
		{
			name:  "lollipop",
			graph: lollipopTestGraph,
			request: func(g *testGraph, at func(x, y int) int) LoopRequest {
				return LoopRequest{Start: pointOf(g, at(10, 10)), Distance: 16000, Ascent: 300, AscentBand: band, Candidates: 3, Seed: 1}
			},
			want: []string{"15800m 657e8782", "16000m bf29c814", "16000m d1aa6b7c", "16000m d5edd0ad", "16200m 102a7640", "16400m 13feaacc"},
		},
		{
			name:  "repair",
			graph: repairTestGraph,
			request: func(g *testGraph, at func(x, y int) int) LoopRequest {
				return LoopRequest{Start: pointOf(g, at(10, 10)), Distance: 16000, Ascent: 200, AscentBand: band, DistanceBand: 0.1, Candidates: 5, Seed: 1}
			},
			want: []string{"15000m c89d5548", "15400m fbf17e43", "15600m f0ff9900", "15800m 7b131378", "15800m 927810f1", "16000m 7d6bbdbc", "16000m ef35b0eb", "16200m 20f68b28", "16600m 4e871163", "16600m ceed80d5", "17200m e515d4d5", "17600m 6f2dad10"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// Arrange
			g, at := tc.graph()
			e := openTest(t, g, tc.landmarks)

			// Act
			routes, err := e.Loops(context.Background(), tc.request(g, at))

			// Assert
			if err != nil {
				t.Fatal(err)
			}
			got := make([]string, len(routes))
			for i, r := range routes {
				got[i] = routeFingerprint(r)
			}
			slices.Sort(got)
			if !slices.Equal(got, tc.want) {
				t.Errorf("routes changed, got %#v", got)
			}
		})
	}
}
