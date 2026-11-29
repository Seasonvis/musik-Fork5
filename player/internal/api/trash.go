package api

import (
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
)

func (s *Server) handleLibraryDelete(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Type   string  `json:"type"`
		ID     int64   `json:"id"`
		Artist string  `json:"artist"`
		Album  string  `json:"album"`
		IDs    []int64 `json:"track_ids"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil {
		writeErr(w, 400, "bad_json", "bad json")
		return
	}
	deleted, err := s.Store.DeleteCatalogTracks(req.Type, req.Artist, req.Album, req.ID, req.IDs)
	if err != nil {
		writeErr(w, 400, "delete", err.Error())
		return
	}
	if deleted == 0 {
		writeErr(w, 404, "not_found", "no active tracks matched")
		return
	}
	_ = s.Reload()
	writeJSON(w, map[string]any{"ok": true, "deleted": deleted})
}

func (s *Server) handleTrash(w http.ResponseWriter, r *http.Request) {
	s.purgeExpiredTrash()
	rows, err := s.Store.TrashTracks()
	if err != nil {
		writeErr(w, 500, "db", err.Error())
		return
	}
	q := r.URL.Query().Get("q")
	out := rows[:0]
	for _, t := range rows {
		if q == "" || strings.Contains(strings.ToLower(t.Title+" "+t.Artist+" "+t.Album), strings.ToLower(q)) {
			t.Path = ""
			out = append(out, t)
		}
	}
	writeJSON(w, map[string]any{"tracks": out, "count": len(rows)})
}

func (s *Server) handleTrashRestore(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if id <= 0 {
		writeErr(w, 400, "bad_id", "bad id")
		return
	}
	if err := s.Store.RestoreTrack(id); err != nil {
		writeErr(w, 500, "db", err.Error())
		return
	}
	_ = s.Reload()
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleTrashRestoreAll(w http.ResponseWriter, _ *http.Request) {
	if err := s.Store.RestoreAllTracks(); err != nil {
		writeErr(w, 500, "db", err.Error())
		return
	}
	_ = s.Reload()
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) handleTrashPurge(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if id <= 0 {
		writeErr(w, 400, "bad_id", "bad id")
		return
	}
	var path string
	if err := s.Store.DB.QueryRow(`SELECT path FROM tracks WHERE id = ? AND deleted_at IS NOT NULL`, id).Scan(&path); err != nil {
		writeErr(w, 404, "not_found", "track not found")
		return
	}
	// Keep the immutable listening-history foreign key intact; retire the row
	// from the catalog and remove the media immediately.
	if _, err := s.Store.DB.Exec(`UPDATE tracks SET is_active = 0, deleted_at = NULL, path = '__purged__/' || id WHERE id = ? AND deleted_at IS NOT NULL`, id); err != nil {
		writeErr(w, 500, "db", err.Error())
		return
	}
	_ = os.Remove(path)
	_ = s.Reload()
	writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) isTrashed(id int64) bool {
	var deleted bool
	return s.Store.DB.QueryRow(`SELECT deleted_at IS NOT NULL FROM tracks WHERE id = ?`, id).Scan(&deleted) == nil && deleted
}

func (s *Server) handleTrashDelete(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID int64 `json:"id"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || req.ID <= 0 {
		writeErr(w, 400, "bad_json", "bad id")
		return
	}
	r.SetPathValue("id", strconv.FormatInt(req.ID, 10))
	s.handleTrashPurge(w, r)
}

func (s *Server) purgeExpiredTrash() {
	rows, err := s.Store.PurgeExpiredTrash()
	if err != nil {
		return
	}
	for _, t := range rows {
		_ = os.Remove(t.Path)
	}
}
