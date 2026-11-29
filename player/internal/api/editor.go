package api

import (
	"encoding/json"
	"net/http"
	"strconv"
)

var editableTagFields = map[string]bool{
	"title": true, "artist": true, "album": true, "albumartist": true, "genre": true, "date": true, "track": true, "tracktotal": true, "disc": true, "disctotal": true, "composer": true, "publisher": true, "copyright": true, "bpm": true, "comment": true, "lyrics": true, "grouping": true, "lyricist": true, "isrc": true, "rating": true, "rg_track_gain": true, "rg_track_peak": true, "rg_album_gain": true, "rg_album_peak": true, "mb_trackid": true, "mb_albumid": true, "mb_artistid": true, "lrc": true, "cover_base64": true, "cover_mime": true, "cover_remove": true,
}

func (s *Server) enqueueTagEditor(w http.ResponseWriter, r *http.Request, action string, tags map[string]string) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		writeErr(w, 400, "bad_id", "bad id")
		return
	}
	var path string
	if err := s.Store.DB.QueryRow(`SELECT path FROM tracks WHERE id = ? AND is_active = 1 AND deleted_at IS NULL`, id).Scan(&path); err != nil {
		writeErr(w, 404, "not_found", "track not found")
		return
	}
	payload := map[string]any{"track_id": id, "action": action, "tags": tags, "profile_id": s.Store.ProfileID}
	queued, err := s.enqueueWorkerJob("tag_editor", payload)
	if err != nil {
		writeErr(w, 503, "enqueue_failed", err.Error())
		return
	}
	if queued.Local {
		writeJSON(w, map[string]any{"job_id": queued.ID, "status": "pending"})
		return
	}
	if queued.Code >= 400 {
		writeErr(w, queued.Code, "worker_error", "worker rejected tag edit")
		return
	}
	writeJSON(w, map[string]any{"job_id": queued.ID, "status": "pending"})
}

func (s *Server) handleTrackTagsGet(w http.ResponseWriter, r *http.Request) {
	s.enqueueTagEditor(w, r, "read", nil)
}
func (s *Server) handleTrackTagsPut(w http.ResponseWriter, r *http.Request) {
	var tags map[string]string
	if json.NewDecoder(r.Body).Decode(&tags) != nil {
		writeErr(w, 400, "bad_json", "bad json")
		return
	}
	for key := range tags {
		if !editableTagFields[key] {
			writeErr(w, 400, "bad_field", "unsupported tag field: "+key)
			return
		}
	}
	s.enqueueTagEditor(w, r, "write", tags)
}
func (s *Server) handleEditorJob(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeErr(w, 400, "bad_id", "bad id")
		return
	}
	j, err := s.Store.GetJob(id)
	if err != nil {
		writeErr(w, 500, "db", err.Error())
		return
	}
	if j == nil || (j.Kind != "tag_editor" && j.Kind != "toolbox") {
		writeErr(w, 404, "not_found", "job not found")
		return
	}
	writeJSON(w, jobPublic(*j))
}

func (s *Server) handleToolbox(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Operation string         `json:"operation"`
		TrackIDs  []int64        `json:"track_ids"`
		Options   map[string]any `json:"options"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil {
		writeErr(w, 400, "bad_json", "bad json")
		return
	}
	allowed := map[string]bool{"clean_tags": true, "clean_names": true, "embed_artwork": true, "albumartist_from_artist": true, "title_from_filename": true, "text_ops": true, "convert": true, "parse_filename": true, "autonumber": true, "rename": true, "cue_split": true, "write_tags": true}
	if !allowed[req.Operation] {
		writeErr(w, 400, "bad_operation", "unsupported operation")
		return
	}
	if req.Operation == "write_tags" {
		if len(req.TrackIDs) == 0 || len(req.TrackIDs) > 2000 {
			writeErr(w, 400, "bad_tracks", "select between 1 and 2000 tracks")
			return
		}
		tags, ok := req.Options["tags"].(map[string]any)
		if !ok || len(tags) == 0 {
			writeErr(w, 400, "bad_tags", "tags required")
			return
		}
		for key, value := range tags {
			if !editableTagFields[key] {
				writeErr(w, 400, "bad_field", "unsupported tag field: "+key)
				return
			}
			if _, ok := value.(string); !ok {
				writeErr(w, 400, "bad_field", "tag values must be strings")
				return
			}
		}
	}
	payload := map[string]any{"operation": req.Operation, "track_ids": req.TrackIDs, "profile_id": s.Store.ProfileID}
	if req.Options != nil {
		for k, v := range req.Options {
			payload[k] = v
		}
	}
	queued, err := s.enqueueWorkerJob("toolbox", payload)
	if err != nil {
		writeErr(w, 503, "enqueue_failed", err.Error())
		return
	}
	if queued.Code >= 400 && !queued.Local {
		writeErr(w, queued.Code, "worker_error", "worker rejected tool job")
		return
	}
	writeJSON(w, map[string]any{"job_id": queued.ID, "status": "pending"})
}
