package db

import "testing"

func TestDeleteCatalogTracksByExactIDs(t *testing.T) {
	store, _, _ := openTestTarget(t)
	for _, row := range []struct {
		id          int
		path        string
		artist      string
		albumArtist string
		album       string
		compilation int
	}{
		{1, "/track-1.flac", "First & Guest", "Various Artists", "Shared Album", 1},
		{2, "/track-2.flac", "Second", "Various Artists", "Shared Album", 1},
		{3, "/track-3.flac", "First", "First", "Solo Album", 0},
	} {
		if _, err := store.DB.Exec(
			`INSERT INTO tracks(id, path, title, artist, artist_segments, album_artist, album, is_compilation, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
			row.id, row.path, "Track", row.artist, row.artist, row.albumArtist, row.album, row.compilation,
		); err != nil {
			t.Fatal(err)
		}
	}

	deleted, err := store.DeleteCatalogTracks("album", "Various Artists", "Shared Album", 0, []int64{1, 2, 2})
	if err != nil {
		t.Fatal(err)
	}
	if deleted != 2 {
		t.Fatalf("deleted = %d, want 2", deleted)
	}

	var trashed, active int
	if err := store.DB.QueryRow(`SELECT count(*) FROM tracks WHERE deleted_at IS NOT NULL`).Scan(&trashed); err != nil {
		t.Fatal(err)
	}
	if err := store.DB.QueryRow(`SELECT count(*) FROM tracks WHERE deleted_at IS NULL`).Scan(&active); err != nil {
		t.Fatal(err)
	}
	if trashed != 2 || active != 1 {
		t.Fatalf("trashed = %d, active = %d; want 2 and 1", trashed, active)
	}
}

func TestDeleteCatalogTracksRejectsInvalidRequest(t *testing.T) {
	store, _, _ := openTestTarget(t)
	if _, err := store.DeleteCatalogTracks("unknown", "", "", 0, []int64{1}); err == nil {
		t.Fatal("expected invalid delete type error")
	}
	if _, err := store.DeleteCatalogTracks("artist", "", "", 0, nil); err == nil {
		t.Fatal("expected missing artist error")
	}
	if _, err := store.DeleteCatalogTracks("track", "", "", 0, []int64{-1}); err == nil {
		t.Fatal("expected invalid track id error")
	}
}
