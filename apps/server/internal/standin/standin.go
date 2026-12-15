// Package standin writes a small graph with rolling hills around Annecy, for the end-to-end and
// integration tests: routes there have an elevation gain and a mix of surfaces without OSM or IGN data.
package standin

import (
	"math"
	"path/filepath"
	"time"

	"github.com/lesloi/path-finder/apps/server/engine"
	"github.com/lesloi/path-finder/apps/server/geo"
)

// Start is the point the route scenarios start from, as longitude and latitude.
var Start = [2]float64{6.1294, 45.8992}

const (
	side       = 61  // nodes per side of the lattice
	stepMetres = 150 // between two neighbours: a lattice of about 9 km
	baseHeight = 600
	hillHeight = 80
	wavelength = 2500
	// technicalFrom is the lattice column from which the tracks are technical: 1.2 km east of the start.
	technicalFrom = side/2 + 8
)

// DataTime is the instant the stand-in's data claims to be from, the one of the sample answer of the coverage that the
// web app's tests read too.
var DataTime = time.Date(2026, 12, 14, 0, 0, 0, 0, time.UTC)

// Files are what Write produced.
type Files struct {
	Graph     string
	Landmarks map[engine.Mode]string
}

// Write writes the graph and the landmarks of every profile into dir. Ways west of the start
// are paved residential streets, those east of it rough tracks, so loops cover both surfaces. The tracks
// from column technicalFrom on are tagged technical, so that a route set with and without them differs.
func Write(dir string) (Files, error) {
	var b engine.Builder
	const metresPerDegree = geo.MetersPerDegree
	cosLat := math.Cos(Start[1] * math.Pi / 180)
	at := func(x, y int) int { return y*side + x }
	for y := 0; y < side; y++ {
		for x := 0; x < side; x++ {
			east, north := float64(x-side/2)*stepMetres, float64(y-side/2)*stepMetres
			height := baseHeight + hillHeight*math.Sin(east*2*math.Pi/wavelength)*math.Cos(north*2*math.Pi/wavelength)
			b.AddNode(Start[1]+north/metresPerDegree, Start[0]+east/(metresPerDegree*cosLat), height)
		}
	}
	way := func(a, c, x int) {
		switch {
		case x < side/2:
			b.Connect(a, c, engine.KindResidential, engine.SurfacePaved)
		case x >= technicalFrom:
			b.ConnectTechnical(a, c, engine.KindTrack, engine.SurfaceRough)
		default:
			b.Connect(a, c, engine.KindTrack, engine.SurfaceRough)
		}
	}
	for y := 0; y < side; y++ {
		for x := 0; x < side; x++ {
			if x+1 < side {
				way(at(x, y), at(x+1, y), x)
			}
			if y+1 < side {
				way(at(x, y), at(x, y+1), x)
			}
		}
	}
	f := Files{Graph: filepath.Join(dir, engine.GraphFileName), Landmarks: map[engine.Mode]string{}}
	if err := b.WriteGraphDated(f.Graph, DataTime); err != nil {
		return Files{}, err
	}
	for _, mode := range []engine.Mode{engine.Foot, engine.Bike} {
		f.Landmarks[mode] = filepath.Join(dir, engine.LandmarksFileName(mode))
		if err := engine.WriteLandmarks(f.Graph, f.Landmarks[mode], engine.LandmarkRequest{Mode: mode, Count: 8}); err != nil {
			return Files{}, err
		}
	}
	return f, nil
}
