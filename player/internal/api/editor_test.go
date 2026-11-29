package api

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestToolboxWriteTagsValidation(t *testing.T) {
	for _, test := range []struct {
		name string
		body string
	}{
		{"tracks required", `{"operation":"write_tags","track_ids":[],"options":{"tags":{"album":"Album"}}}`},
		{"tags required", `{"operation":"write_tags","track_ids":[1],"options":{}}`},
		{"known fields required", `{"operation":"write_tags","track_ids":[1],"options":{"tags":{"unknown":"value"}}}`},
		{"string values required", `{"operation":"write_tags","track_ids":[1],"options":{"tags":{"album":42}}}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			req := httptest.NewRequest("POST", "/api/editor/tools", strings.NewReader(test.body))
			res := httptest.NewRecorder()
			(&Server{}).handleToolbox(res, req)
			if res.Code != 400 {
				t.Fatalf("status = %d, want 400; body=%s", res.Code, res.Body.String())
			}
		})
	}
}
