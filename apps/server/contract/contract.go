// Package contract is what the server and the web app agree on: the criteria of a request, the
// routes of an answer, and the codes of a refusal. The bounds live in contract.json, which the
// web app reads too, and testdata/ holds the cases both sides' tests run. The server alone decides
// whether criteria are valid; the web app only checks them early, to spare the user a round trip.
package contract

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
)

//go:embed contract.json
var contractJSON []byte

type limits struct {
	MaxDistanceKm    float64                    `json:"maxDistanceKm"`
	MinDistanceKm    float64                    `json:"minDistanceKm"`
	DurationMinutes  struct{ Min, Max float64 } `json:"durationMinutes"`
	PaceMinutesPerKm struct{ Min, Max float64 } `json:"paceMinutesPerKm"`
	MaxGainMetres    float64                    `json:"maxElevationGainMetres"`
	MaxWaypoints     int                        `json:"maxWaypoints"`
	MaxLaps          int                        `json:"maxLaps"`
	MinLapDistanceKm float64                    `json:"minLapDistanceKm"`
	MaxAvoidedAreas  int                        `json:"maxAvoidedAreas"`
	AvoidedRadius    struct{ Min, Max float64 } `json:"avoidedAreaRadiusMetres"`
	ClimbPerEffortKm float64                    `json:"climbPerEffortKm"`
	HillyMatchPerKm  float64                    `json:"hillyMatchPerKm"`
	SlopeEffort      SlopeEffort                `json:"slopeEffort"`
	CoverageCell     float64                    `json:"coverageCellDegrees"`
	POITileZoom      int                        `json:"poiTileZoom"`
	Surfaces         []string                   `json:"surfaces"`
	ErrorCodes       []string                   `json:"errorCodes"`
}

// SlopeEffort is the curve that weights a stretch of a route by its grade: the effort distance is the length
// times the mean weight. It is in contract.json, shared with the web app, and the engine reads it to aim a loop at
// a target duration.
type SlopeEffort struct {
	Decay         float64 `json:"decay"`
	EasiestGrade  float64 `json:"easiestGrade"`
	MaxGrade      float64 `json:"maxGrade"`
	StretchMetres float64 `json:"stretchMetres"`
}

var bounds = func() limits {
	var l limits
	if err := json.Unmarshal(contractJSON, &l); err != nil {
		panic(fmt.Sprintf("contract.json: %v", err))
	}
	return l
}()

// Error codes of a refusal, sent as {"error": code}: the server sends no text, the web app words each code.
const (
	CodeInvalidJSON       = "invalid-json"
	CodeInvalidCriteria   = "invalid-criteria"
	CodeStaleBuild        = "stale-build"
	CodeRateLimited       = "rate-limited"
	CodeOverloaded        = "overloaded"
	CodeGenerationTimeout = "generation-timeout"
)

// SurfaceStretch is a part of a route on one surface, from and to in kilometres along the route.
// The stretches of a route are in order and cover it from 0 to its distance without gaps.
type SurfaceStretch struct {
	Surface string  `json:"surface"` // paved or unpaved
	From    float64 `json:"from"`
	To      float64 `json:"to"`
}

// TechnicalStretch is a part of a route on technical ways, from and to in kilometres along the route.
// The stretches of a route are in order, apart and within its distance.
type TechnicalStretch struct {
	From float64 `json:"from"`
	To   float64 `json:"to"`
}

// RouteSet is the answer of POST /api/v1/route-sets: the routes, and what the web app needs to explain a target
// the routes miss. Routes is never null in an answer; a route set with none is an empty list.
type RouteSet struct {
	Routes []Route `json:"routes"`
	// ClosestElevationGain is the gain of the returned route nearest the requested one, in metres, when a
	// numeric gain was asked and no returned route is within the match tolerance of it. Its presence tells the
	// web app that the requested gain was not met, and the value the closest gain it can show.
	ClosestElevationGain *float64 `json:"closestElevationGain,omitempty"`
}

// Route is one route of a route set. A geometry point is longitude, latitude and, with elevation
// data, the height in metres.
type Route struct {
	Geometry          [][]float64 `json:"geometry"`
	Distance          float64     `json:"distance"` // kilometres
	ElevationGain     *float64    `json:"elevationGain,omitempty"`
	ElevationLoss     *float64    `json:"elevationLoss,omitempty"`
	EstimatedDuration float64     `json:"estimatedDuration"` // minutes
	Kind              string      `json:"kind"`              // match or suggestion
	// Laps is how many times the route runs its loop, from 2 up; absent for a loop run once.
	Laps int `json:"laps,omitempty"`
	// Direct marks the shortest or the fastest way to the end point; absent for any other route.
	Direct       bool             `json:"direct,omitempty"`
	UnpavedShare float64          `json:"unpavedShare"`
	Surfaces     []SurfaceStretch `json:"surfaces"`
	Technical    bool             `json:"technical"` // holds a technical stretch
	// TechnicalStretches locates them; empty, never null, for a route with none.
	TechnicalStretches []TechnicalStretch `json:"technicalStretches"`
}

// CoverageCellsPerDegree is how many cells of the coverage grid make a degree: the grid is the same on
// both sides, since the cell size is in contract.json.
func CoverageCellsPerDegree() int { return int(math.Round(1 / bounds.CoverageCell)) }

// Coverage is the answer of GET /api/v1/coverage: the cells of the grid where routes can start, each as
// west, south, east and north in degrees. A place in none of them has no way in the graph served. DataTime is the
// instant (RFC 3339, UTC) of the map: when its OSM data was extracted or, for a graph that does not say, when its file
// was written. The web app shows it in the user's time zone. It is left out only when there is no graph.
type Coverage struct {
	Cells    [][4]float64 `json:"cells"`
	DataTime string       `json:"dataTime,omitempty"`
}

// POI is a point of interest of a tile: a water point, a viewpoint or toilets, at longitude and latitude.
type POI struct {
	Category string     `json:"category"` // water, viewpoint or toilets
	Position [2]float64 `json:"position"`
	Seasonal bool       `json:"seasonal,omitempty"` // water points only
	Name     string     `json:"name,omitempty"`     // the OSM name, when it has one
}

// POITile is what a tile of points of interest holds; a tile with none holds an empty list.
type POITile struct {
	POIs []POI `json:"pois"`
}

// POITileZoom is the zoom of the grid that POI tiles are cut on. A tile is about 27 km wide at the latitudes of France.
func POITileZoom() int { return bounds.POITileZoom }

// POITileOf is the tile of the grid (Web Mercator, x from the west and y from the north, as the XYZ scheme of
// web maps) that holds a position.
func POITileOf(lat, lon float64) (x, y int) {
	n := float64(int(1) << bounds.POITileZoom)
	latRad := lat * math.Pi / 180
	fx := (lon + 180) / 360 * n
	fy := (1 - math.Asinh(math.Tan(latRad))/math.Pi) / 2 * n
	clamp := func(v float64) int { return int(math.Max(0, math.Min(n-1, math.Floor(v)))) }
	return clamp(fx), clamp(fy)
}
