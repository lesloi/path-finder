package contract

import (
	"encoding/json"
	"fmt"
	"math"

	"github.com/lesloi/path-finder/apps/server/geo"
)

// CriteriaError is a request body that is not valid criteria, with the field that failed.
// Messages name the field, never its value: the server keeps no location.
type CriteriaError struct {
	Field   string // start, end, target, elevationGain, surface, pace, waypoints, avoidedAreas, repeats or includeTechnical
	Message string
	// Waypoint is the waypoint at fault, counted from 1, or 0 when none is singled out.
	Waypoint int
	// Area is the avoided area at fault, counted from 1, or 0 when none is singled out.
	Area int
}

func (e *CriteriaError) Error() string { return e.Message }

// Target is a distance in kilometres or a duration in minutes; exactly one is set.
type Target struct {
	Distance float64 `json:"distance,omitempty"`
	Duration float64 `json:"duration,omitempty"`
}

// ElevationGain is a target in metres, or the "flat" or "hilly" shortcut.
type ElevationGain struct {
	Shortcut string
	Metres   float64
}

func (g ElevationGain) MarshalJSON() ([]byte, error) {
	if g.Shortcut != "" {
		return json.Marshal(g.Shortcut)
	}
	return json.Marshal(g.Metres)
}

// Criteria of a route set. Distances are in kilometres, durations in minutes, elevation gain in
// metres, and pace in minutes per kilometre on flat ground.
type Criteria struct {
	Start [2]float64 `json:"start"` // longitude, latitude
	// End is where a point-to-point route finishes. Without it the route is a loop that ends at Start.
	End           *[2]float64    `json:"end,omitempty"` // longitude, latitude
	Target        Target         `json:"target"`
	ElevationGain *ElevationGain `json:"elevationGain,omitempty"`
	Surface       string         `json:"surface"`
	Pace          float64        `json:"pace"`
	// Waypoints a route goes through, in this order.
	Waypoints [][2]float64 `json:"waypoints,omitempty"` // longitude, latitude
	// AvoidedAreas no route goes through.
	AvoidedAreas []AvoidedArea `json:"avoidedAreas,omitempty"`
	// Repeats allows the engine to run a loop several times, up to contract.MaxLaps(). The count is the engine's.
	Repeats bool `json:"repeats,omitempty"`
	// IncludeTechnical allows the ways flagged technical (on foot, sac_scale T3). Without it they are left out: a hard
	// rule, where a surface preference only weights. It is never assumed.
	IncludeTechnical bool `json:"includeTechnical,omitempty"`
}

// AvoidedArea is a circle routes keep out of: its centre as longitude and latitude, and its radius in metres.
type AvoidedArea struct {
	Center [2]float64 `json:"center"`
	Radius float64    `json:"radius"`
}

// contains tells whether a position, as longitude and latitude, is inside the area.
func (a AvoidedArea) contains(p [2]float64) bool {
	dy := (p[1] - a.Center[1]) * geo.MetersPerDegree
	dx := (p[0] - a.Center[0]) * geo.MetersPerDegree * math.Cos(a.Center[1]*math.Pi/180)
	return math.Hypot(dx, dy) <= a.Radius
}

// TargetDistanceKm is the distance to ask the engine for. It fails when a target duration is too
// short for the target elevation gain.
func (c Criteria) TargetDistanceKm() (float64, error) {
	if c.Target.Distance > 0 {
		return c.Target.Distance, nil
	}
	effort := c.Target.Duration / c.Pace
	var distance float64
	switch {
	case c.ElevationGain != nil && c.ElevationGain.Shortcut == "hilly":
		// The distance plus its least climb, at the match rate per km, makes the effort distance.
		distance = effort / (1 + bounds.HillyMatchPerKm/bounds.ClimbPerEffortKm)
	case c.ElevationGain != nil:
		distance = effort - c.ElevationGain.Metres/bounds.ClimbPerEffortKm
	default:
		distance = effort
	}
	if distance < bounds.MinDistanceKm {
		return 0, fmt.Errorf("target duration leaves %v km, under %v km", distance, bounds.MinDistanceKm)
	}
	return distance, nil
}

// crowFliesKm is the length of the straight lines from the start through the waypoints to the end, or back to the
// start for a loop.
func (c Criteria) crowFliesKm() float64 {
	finish := c.Start
	if c.End != nil {
		finish = *c.End
	}
	points := append(append([][2]float64{c.Start}, c.Waypoints...), finish)
	var metres float64
	for i := 1; i < len(points); i++ {
		a, b := points[i-1], points[i]
		dy := (b[1] - a[1]) * geo.MetersPerDegree
		dx := (b[0] - a[0]) * geo.MetersPerDegree * math.Cos((a[1]+b[1])/2*math.Pi/180)
		metres += math.Hypot(dx, dy)
	}
	return metres / 1000
}

func fail(field, message string) (Criteria, error) {
	return Criteria{}, &CriteriaError{Field: field, Message: message}
}

func number(v any) (float64, bool) {
	n, ok := v.(float64)
	return n, ok && !math.IsNaN(n) && !math.IsInf(n, 0)
}

func within(v any, lo, hi float64) (float64, bool) {
	n, ok := number(v)
	return n, ok && n >= lo && n <= hi
}

// ParseCriteria reads criteria from a request body, within the bounds of
// contract.json. It returns a *CriteriaError naming the field on anything else, including a target
// duration too short for the target elevation gain or too long at the user's pace. Without countElevationGain, the target elevation gain is checked but dropped.
func ParseCriteria(body []byte, countElevationGain bool) (Criteria, error) {
	var raw any
	if err := json.Unmarshal(body, &raw); err != nil {
		return fail("start", "criteria must be JSON")
	}
	obj, ok := raw.(map[string]any)
	if !ok {
		return fail("start", "criteria must be an object")
	}

	var c Criteria
	var gain *ElevationGain
	// The order is the one faults are named in; a later step may read what an earlier one set.
	for _, parse := range []func() error{
		func() (err error) { c.Start, err = parseStart(obj); return },
		func() (err error) { c.Target, err = parseTarget(obj); return },
		func() (err error) { gain, err = parseElevationGain(obj); return },
		func() (err error) { c.Surface, err = parseSurface(obj); return },
		func() (err error) { c.Pace, err = parsePace(obj); return },
		func() (err error) { c.End, err = parseEnd(obj); return },
		func() (err error) { c.Repeats, err = parseRepeats(obj, c.End); return },
		func() (err error) { c.IncludeTechnical, err = parseIncludeTechnical(obj); return },
		func() (err error) { c.Waypoints, err = parseWaypoints(obj); return },
		func() (err error) { c.AvoidedAreas, err = parseAvoidedAreas(obj, c); return },
	} {
		if err := parse(); err != nil {
			return Criteria{}, err
		}
	}

	// No route is shorter than the straight lines through its points.
	if c.End != nil && c.crowFliesKm() > bounds.MaxDistanceKm {
		return fail("end", "end is too far from the start")
	}

	if countElevationGain {
		c.ElevationGain = gain
	}
	// With a target duration, bounds the distance it makes at this pace too.
	distance, err := c.TargetDistanceKm()
	if err != nil {
		return fail("target", err.Error())
	}
	if distance > bounds.MaxDistanceKm {
		return fail("target", "target duration makes too long a route at this pace")
	}
	return c, nil
}

func invalid(field, message string) *CriteriaError {
	return &CriteriaError{Field: field, Message: message}
}

func parseStart(obj map[string]any) ([2]float64, error) {
	start, ok := position(obj["start"])
	if !ok {
		return start, invalid("start", "start must be a longitude and a latitude")
	}
	return start, nil
}

func parseTarget(obj map[string]any) (Target, error) {
	var t Target
	target, ok := obj["target"].(map[string]any)
	if !ok || len(target) != 1 {
		return t, invalid("target", "target must be a distance or a duration")
	}
	if v, isDistance := target["distance"]; isDistance {
		d, ok := within(v, bounds.MinDistanceKm, bounds.MaxDistanceKm)
		if !ok {
			return t, invalid("target", "target distance out of bounds")
		}
		t.Distance = d
	} else {
		d, ok := within(target["duration"], bounds.DurationMinutes.Min, bounds.DurationMinutes.Max)
		if !ok {
			return t, invalid("target", "target duration out of bounds")
		}
		t.Duration = d
	}
	return t, nil
}

// parseElevationGain returns nil when the request asks for none.
func parseElevationGain(obj map[string]any) (*ElevationGain, error) {
	outOfBounds := invalid("elevationGain", "target elevation gain out of bounds")
	switch v := obj["elevationGain"].(type) {
	case nil:
		if _, present := obj["elevationGain"]; present {
			return nil, outOfBounds
		}
		return nil, nil
	case string:
		if v != "flat" && v != "hilly" {
			return nil, outOfBounds
		}
		return &ElevationGain{Shortcut: v}, nil
	default:
		m, ok := within(v, 0, bounds.MaxGainMetres)
		if !ok {
			return nil, outOfBounds
		}
		return &ElevationGain{Metres: m}, nil
	}
}

func parseSurface(obj map[string]any) (string, error) {
	surface, _ := obj["surface"].(string)
	if !contains(bounds.Surfaces, surface) {
		return "", invalid("surface", "unknown surface preference")
	}
	return surface, nil
}

func parsePace(obj map[string]any) (float64, error) {
	pace, ok := within(obj["pace"], bounds.PaceMinutesPerKm.Min, bounds.PaceMinutesPerKm.Max)
	if !ok {
		return 0, invalid("pace", "pace out of bounds")
	}
	return pace, nil
}

// parseEnd returns nil for a loop.
func parseEnd(obj map[string]any) (*[2]float64, error) {
	v, present := obj["end"]
	if !present {
		return nil, nil
	}
	end, ok := position(v)
	if !ok {
		return nil, invalid("end", "end must be a longitude and a latitude")
	}
	return &end, nil
}

func parseRepeats(obj map[string]any, end *[2]float64) (bool, error) {
	v, present := obj["repeats"]
	if !present {
		return false, nil
	}
	repeats, ok := v.(bool)
	if !ok {
		return false, invalid("repeats", "repeats must be true or false")
	}
	// A lap starts where it ends: a route that finishes elsewhere has no loop to repeat.
	if repeats && end != nil {
		return false, invalid("repeats", "a route with an end point cannot repeat its loop")
	}
	return repeats, nil
}

func parseIncludeTechnical(obj map[string]any) (bool, error) {
	v, present := obj["includeTechnical"]
	if !present {
		return false, nil
	}
	include, ok := v.(bool)
	if !ok {
		return false, invalid("includeTechnical", "includeTechnical must be true or false")
	}
	return include, nil
}

func parseWaypoints(obj map[string]any) ([][2]float64, error) {
	raw, present := obj["waypoints"]
	if !present {
		return nil, nil
	}
	list, ok := raw.([]any)
	if !ok || len(list) > bounds.MaxWaypoints {
		return nil, invalid("waypoints", "waypoints must be a short list of longitudes and latitudes")
	}
	var waypoints [][2]float64
	for _, item := range list {
		p, ok := position(item)
		if !ok {
			return nil, invalid("waypoints", "a waypoint must be a longitude and a latitude")
		}
		waypoints = append(waypoints, p)
	}
	return waypoints, nil
}

// parseAvoidedAreas refuses an area that holds a point of c, whose points are read before.
func parseAvoidedAreas(obj map[string]any, c Criteria) ([]AvoidedArea, error) {
	raw, present := obj["avoidedAreas"]
	if !present {
		return nil, nil
	}
	list, ok := raw.([]any)
	if !ok || len(list) > bounds.MaxAvoidedAreas {
		return nil, invalid("avoidedAreas", "avoided areas must be a short list of circles")
	}
	var areas []AvoidedArea
	for i, item := range list {
		atFault := func(message string) error {
			return &CriteriaError{Field: "avoidedAreas", Message: message, Area: i + 1}
		}
		area, ok := avoidedArea(item)
		if !ok {
			return nil, atFault("an avoided area must be a centre and a radius within bounds")
		}
		if area.contains(c.Start) {
			return nil, atFault("the start is inside an avoided area")
		}
		for _, w := range c.Waypoints {
			if area.contains(w) {
				return nil, atFault("a waypoint is inside an avoided area")
			}
		}
		if c.End != nil && area.contains(*c.End) {
			return nil, atFault("the end is inside an avoided area")
		}
		areas = append(areas, area)
	}
	return areas, nil
}

// avoidedArea reads a centre and a radius.
func avoidedArea(v any) (AvoidedArea, bool) {
	obj, ok := v.(map[string]any)
	if !ok {
		return AvoidedArea{}, false
	}
	center, ok := position(obj["center"])
	radius, radiusOK := within(obj["radius"], bounds.AvoidedRadius.Min, bounds.AvoidedRadius.Max)
	return AvoidedArea{Center: center, Radius: radius}, ok && radiusOK
}

// position reads a longitude and a latitude.
func position(v any) (p [2]float64, ok bool) {
	pair, isList := v.([]any)
	if !isList || len(pair) != 2 {
		return p, false
	}
	lon, lonOK := within(pair[0], -180, 180)
	lat, latOK := within(pair[1], -90, 90)
	return [2]float64{lon, lat}, lonOK && latOK
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// ClimbPerEffortKm is the metres of elevation gain that count as 1 km of effort distance when a target duration is turned
// into a distance: no route exists yet, so there is no slope to read, and this rate stands in for it on a typical loop.
func ClimbPerEffortKm() float64 { return bounds.ClimbPerEffortKm }

// HillyMatchPerKm is the metres of elevation gain per km from which a route is hilly.
func HillyMatchPerKm() float64 { return bounds.HillyMatchPerKm }

// MaxDistanceKm is the longest route a request may ask for, and the longest the waypoints may make one.
func MaxDistanceKm() float64 { return bounds.MaxDistanceKm }

// MaxLaps is the most times the engine may repeat a loop when the user allows it.
func MaxLaps() int { return bounds.MaxLaps }

// MinLapDistanceKm is the shortest loop a repeated route may be cut into: under it, the loop search's
// control points snap so far from the circle that a lap can no longer reach the length it is asked for.
func MinLapDistanceKm() float64 { return bounds.MinLapDistanceKm }
