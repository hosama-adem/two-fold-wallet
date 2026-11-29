package security

import (
	"fmt"
	"sort"
	"strings"

	"github.com/getkin/kin-openapi/openapi3"
)

// RouteKey is METHOD + normalized OpenAPI path (e.g. "GET /v1/topups/{id}").
type RouteKey struct {
	Method string
	Path   string
}

func (r RouteKey) String() string {
	return r.Method + " " + r.Path
}

// CustomerIDRoutes lists every /v1 path+method whose path has a parameter
// (object-level id). Admin routes and webhooks are out of scope for Day 28.
func CustomerIDRoutes(doc *openapi3.T) []RouteKey {
	if doc == nil || doc.Paths == nil {
		return nil
	}
	var out []RouteKey
	for path, item := range doc.Paths.Map() {
		if !strings.HasPrefix(path, "/v1/") {
			continue
		}
		if !strings.Contains(path, "{") {
			continue
		}
		if item == nil {
			continue
		}
		for method, op := range item.Operations() {
			if op == nil {
				continue
			}
			out = append(out, RouteKey{
				Method: strings.ToUpper(method),
				Path:   path,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Path == out[j].Path {
			return out[i].Method < out[j].Method
		}
		return out[i].Path < out[j].Path
	})
	return out
}

// MissingBOLACases returns OpenAPI ID routes that have no matching BOLA case key.
func MissingBOLACases(doc *openapi3.T, covered map[string]struct{}) []string {
	var missing []string
	for _, r := range CustomerIDRoutes(doc) {
		if _, ok := covered[r.String()]; ok {
			continue
		}
		missing = append(missing, r.String())
	}
	return missing
}

// RequireBOLACoverage fails the test helper string when OpenAPI grew a new
// ID-bearing customer route without a BOLA case.
func RequireBOLACoverage(doc *openapi3.T, covered map[string]struct{}) error {
	missing := MissingBOLACases(doc, covered)
	if len(missing) == 0 {
		return nil
	}
	return fmt.Errorf("BOLA suite missing cases for ID-bearing routes:\n  - %s", strings.Join(missing, "\n  - "))
}
