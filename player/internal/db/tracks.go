package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// parseSegments decodes the JSON array stored in tracks.artist_segments.
// A malformed value yields nil; callers fall back to the raw artist label.
func parseSegments(raw string) []string {
	s := strings.TrimSpace(raw)
	if s == "" || s == "[]" {
		return nil
	}
	var out []string
	if err := json.Unmarshal([]byte(s), &out); err != nil {
		return nil
	}
	clean := out[:0]
	for _, name := range out {
		name = strings.TrimSpace(name)
		if name != "" {
			clean = append(clean, name)
		}
	}
	return append([]string(nil), clean...)
}

// VariousArtists credits a compilation whose tags set only the flag.
const VariousArtists = "Various Artists"

// albumArtistSQL is the album-level credit of t: the album artist tag, or
// VariousArtists for a flagged compilation, else ”. The Python worker groups
// albums by the same rule (musik.db.store.ALBUM_OWNER_SQL).
const albumArtistSQL = `COALESCE(NULLIF(trim(t.album_artist), ''), CASE WHEN t.is_compilation = 1 THEN '` + VariousArtists + `' END, '')`

const readyTrackWhere = `
FROM tracks t
JOIN features f ON f.track_id = t.id
WHERE t.is_active = 1 AND t.deleted_at IS NULL AND t.is_duplicate_of IS NULL
  AND f.status = 'ready' AND f.embedding IS NOT NULL`

// LoadCatalogRows reads the profile-independent fields of every ready track,
// without embeddings; LoadEmbeddings fetches the vectors that changed.
func (s *Store) LoadCatalogRows() ([]TrackRow, error) {
	return QueryAll(s.DB, func(rows *sql.Rows, tr *TrackRow) error {
		var bpm, lufs sql.NullFloat64
		var segments string
		if err := rows.Scan(&tr.ID, &tr.Path, &tr.Title, &tr.Artist, &segments, &tr.AlbumArtist, &tr.Album,
			&tr.Duration, &tr.FileMD5, &tr.CreatedAt, &tr.ArtworkPath, &tr.ClusterID,
			&tr.Dim, &tr.EmbeddingStamp, &tr.Year, &bpm, &lufs, &tr.KeyName); err != nil {
			return err
		}
		tr.ArtistSegments = parseSegments(segments)
		if bpm.Valid {
			tr.BPM, tr.HasBPM = bpm.Float64, true
		}
		if lufs.Valid {
			tr.LUFS, tr.HasLUFS = lufs.Float64, true
		}
		return nil
	}, `
SELECT t.id, t.path, COALESCE(t.title,''), COALESCE(t.artist,''), COALESCE(t.artist_segments,''),
       `+albumArtistSQL+` AS album_artist, COALESCE(t.album,''),
       COALESCE(t.duration,0), COALESCE(t.file_md5,''), COALESCE(t.created_at,''),
       COALESCE(t.artwork_path,''), COALESCE(f.cluster_id, -1),
       COALESCE(f.embedding_dim,0), COALESCE(f.computed_at,''),
       COALESCE(t.year, 0), f.bpm, COALESCE(f.lufs, t.lufs), COALESCE(f.key_name,'')`+readyTrackWhere+`
ORDER BY t.id`)
}

// LoadEmbeddings returns the stored embeddings of ids, read in batches.
func (s *Store) LoadEmbeddings(ids []int64) (map[int64][]byte, error) {
	out := make(map[int64][]byte, len(ids))
	const batch = 500
	for start := 0; start < len(ids); start += batch {
		end := min(start+batch, len(ids))
		args := make([]any, 0, end-start)
		for _, id := range ids[start:end] {
			args = append(args, id)
		}
		rows, err := s.DB.Query(`SELECT track_id, embedding FROM features WHERE embedding IS NOT NULL AND track_id IN (`+
			strings.TrimSuffix(strings.Repeat("?,", len(args)), ",")+`)`, args...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id int64
			var blob []byte
			if err := rows.Scan(&id, &blob); err != nil {
				rows.Close()
				return nil, err
			}
			out[id] = blob
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

// TrackStats are one profile's counters for a track.
type TrackStats struct {
	Shown          int
	SkipEarly      int
	Completed      int
	Plays          int
	Finishes       int
	Partial        int
	EarlySkips     int
	Likes          int
	Dislikes       int
	LastPlayedAt   string
	LastFinishedAt string
}

// LoadTrackStats reads this profile's recommendation and listening counters.
func (s *Store) LoadTrackStats() (map[int64]TrackStats, error) {
	out := map[int64]TrackStats{}
	rows, err := s.DB.Query(`SELECT track_id, shown, skipped_early, completed FROM rec_stats WHERE profile_id = ?`, s.ProfileID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id int64
		var st TrackStats
		if err := rows.Scan(&id, &st.Shown, &st.SkipEarly, &st.Completed); err != nil {
			rows.Close()
			return nil, err
		}
		out[id] = st
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return nil, err
	}
	rows, err = s.DB.Query(`
SELECT track_id, plays, finishes, partial, early_skips, likes, dislikes,
       COALESCE(last_played_at,''), COALESCE(last_finished_at,'')
FROM track_stats WHERE profile_id = ?`, s.ProfileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var plays, finishes, partial, early, likes, dislikes int
		var last, finished string
		if err := rows.Scan(&id, &plays, &finishes, &partial, &early, &likes, &dislikes, &last, &finished); err != nil {
			return nil, err
		}
		st := out[id]
		st.Plays, st.Finishes, st.Partial, st.EarlySkips = plays, finishes, partial, early
		st.Likes, st.Dislikes, st.LastPlayedAt, st.LastFinishedAt = likes, dislikes, last, finished
		out[id] = st
	}
	return out, rows.Err()
}

type CatalogTrack struct {
	ID           int64
	Path         string
	Title        string
	Artist       string
	Artists      []string
	AlbumArtist  string
	Album        string
	Duration     float64
	Artwork      string
	Cluster      int
	Status       string
	Plays        int
	EarlySkips   int
	LastPlayedAt string
}

type TrashTrack struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	Artist    string `json:"artist"`
	Album     string `json:"album"`
	DeletedAt string `json:"deleted_at"`
	Path      string `json:"-"`
}

func (s *Store) DeleteCatalogTracks(kind, artist, album string, id int64, trackIDs []int64) (int64, error) {
	if kind != "track" && kind != "artist" && kind != "album" {
		return 0, fmt.Errorf("invalid delete type")
	}
	if len(trackIDs) > 0 {
		if len(trackIDs) > 100000 {
			return 0, fmt.Errorf("too many track ids")
		}
		seen := make(map[int64]struct{}, len(trackIDs))
		args := make([]any, 0, len(trackIDs))
		for _, trackID := range trackIDs {
			if trackID <= 0 {
				return 0, fmt.Errorf("invalid track id")
			}
			if _, exists := seen[trackID]; exists {
				continue
			}
			seen[trackID] = struct{}{}
			args = append(args, trackID)
		}
		placeholders := strings.TrimSuffix(strings.Repeat("?,", len(args)), ",")
		result, err := s.DB.Exec(`UPDATE tracks SET deleted_at = CURRENT_TIMESTAMP WHERE is_active = 1 AND deleted_at IS NULL AND id IN (`+placeholders+`)`, args...)
		if err != nil {
			return 0, err
		}
		return result.RowsAffected()
	}
	where, args := "id = ?", []any{id}
	switch kind {
	case "artist":
		if strings.TrimSpace(artist) == "" {
			return 0, fmt.Errorf("artist required")
		}
		where, args = "lower(trim(artist)) = lower(trim(?))", []any{artist}
	case "album":
		if strings.TrimSpace(artist) == "" || strings.TrimSpace(album) == "" {
			return 0, fmt.Errorf("artist and album required")
		}
		where, args = `lower(trim(COALESCE(NULLIF(album_artist,''), CASE WHEN is_compilation = 1 THEN '`+VariousArtists+`' END, NULLIF(artist,''), ''))) = lower(trim(?)) AND lower(trim(album)) = lower(trim(?))`, []any{artist, album}
	case "track":
		if id <= 0 {
			return 0, fmt.Errorf("track id required")
		}
	}
	result, err := s.DB.Exec(`UPDATE tracks SET deleted_at = CURRENT_TIMESTAMP WHERE is_active = 1 AND deleted_at IS NULL AND `+where, args...)
	if err != nil {
		return 0, err
	}
	return result.RowsAffected()
}

func (s *Store) TrashTracks() ([]TrashTrack, error) {
	return QueryAll(s.DB, func(rows *sql.Rows, t *TrashTrack) error {
		return rows.Scan(&t.ID, &t.Title, &t.Artist, &t.Album, &t.DeletedAt, &t.Path)
	},
		`SELECT id, COALESCE(title,''), COALESCE(artist,''), COALESCE(album,''), deleted_at, path FROM tracks WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`)
}

func (s *Store) RestoreTrack(id int64) error {
	_, err := s.DB.Exec(`UPDATE tracks SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL`, id)
	return err
}

func (s *Store) RestoreAllTracks() error {
	_, err := s.DB.Exec(`UPDATE tracks SET deleted_at = NULL WHERE deleted_at IS NOT NULL`)
	return err
}

func (s *Store) PurgeExpiredTrash() ([]TrashTrack, error) {
	rows, err := QueryAll(s.DB, func(rows *sql.Rows, t *TrashTrack) error { return rows.Scan(&t.ID, &t.Path) }, `SELECT id, path FROM tracks WHERE deleted_at < ?`, time.Now().Add(-14*24*time.Hour).UTC().Format(time.RFC3339))
	if err != nil {
		return nil, err
	}
	for _, t := range rows {
		if _, err = s.DB.Exec(`UPDATE tracks SET is_active = 0, deleted_at = NULL, path = '__purged__/' || id WHERE id = ? AND deleted_at < ?`, t.ID, time.Now().Add(-14*24*time.Hour).UTC().Format(time.RFC3339)); err != nil {
			return nil, err
		}
	}
	return rows, nil
}

func (s *Store) ListCatalogTracks() ([]CatalogTrack, error) {
	return s.ListCatalogTracksLimit(0)
}

func (s *Store) ListCatalogTracksLimit(limit int) ([]CatalogTrack, error) {
	q := `
SELECT t.id, t.path, COALESCE(t.title,''), COALESCE(t.artist,''), COALESCE(t.artist_segments,''),
       ` + albumArtistSQL + ` AS album_artist, COALESCE(t.album,''), COALESCE(t.duration,0), COALESCE(t.artwork_path,''),
       COALESCE(f.cluster_id, -1), COALESCE(f.status, 'pending'),
       COALESCE(ts.plays, 0), COALESCE(ts.early_skips, 0), COALESCE(ts.last_played_at, '')
FROM tracks t
LEFT JOIN features f ON f.track_id = t.id
LEFT JOIN track_stats ts ON ts.track_id = t.id AND ts.profile_id = ?
WHERE t.is_active = 1 AND t.deleted_at IS NULL AND t.is_duplicate_of IS NULL
ORDER BY t.id`
	args := []any{s.ProfileID}
	if limit > 0 {
		q += ` LIMIT ?`
		args = append(args, limit)
	}
	return QueryAll(s.DB, func(rows *sql.Rows, tr *CatalogTrack) error {
		var segments string
		if err := rows.Scan(&tr.ID, &tr.Path, &tr.Title, &tr.Artist, &segments, &tr.AlbumArtist, &tr.Album,
			&tr.Duration, &tr.Artwork, &tr.Cluster, &tr.Status, &tr.Plays, &tr.EarlySkips, &tr.LastPlayedAt); err != nil {
			return err
		}
		tr.Artists = parseSegments(segments)
		return nil
	}, q, args...)
}

func (s *Store) TrackPath(id int64) (string, error) {
	var path string
	err := s.DB.QueryRow(`SELECT path FROM tracks WHERE id = ? AND is_active = 1`, id).Scan(&path)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return path, err
}
