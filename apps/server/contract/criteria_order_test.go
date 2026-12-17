package contract

import (
	"encoding/json"
	"errors"
	"testing"
)

// A request with several faults names the first one in this order, which is also that of the web app's check.
func TestParseCriteriaNamesTheFirstFaultyField(t *testing.T) {
	// Arrange: every field is wrong, then each is put right in turn.
	body := map[string]any{
		"start": "x", "target": "x", "elevationGain": "x", "surface": "x", "pace": "x", "end": "x",
		"repeats": "x", "includeTechnical": "x", "waypoints": "x", "avoidedAreas": "x",
	}
	start := []any{6.0, 45.0}
	for _, step := range []struct {
		field string
		fix   any
	}{
		{"start", start},
		{"target", map[string]any{"distance": 10}},
		{"elevationGain", "flat"},
		{"surface", "any"},
		{"pace", 6},
		{"end", []any{6.01, 45.0}},
		{"repeats", false},
		{"includeTechnical", false},
		{"waypoints", []any{}},
		{"avoidedAreas", []any{}},
	} {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}

		// Act
		_, err = ParseCriteria(raw, true)

		// Assert
		var fault *CriteriaError
		if !errors.As(err, &fault) || fault.Field != step.field {
			t.Fatalf("err = %v, want the field %s", err, step.field)
		}
		body[step.field] = step.fix
	}
}
