from pathlib import Path
from types import SimpleNamespace

import pytest

from musik.tags import toolbox
from musik.tags import editor


def test_write_tags_updates_each_selected_track(monkeypatch: pytest.MonkeyPatch) -> None:
    tracks = [SimpleNamespace(path="/music/one.flac"), SimpleNamespace(path="/music/two.flac")]
    writes: list[tuple[Path, dict[str, str]]] = []
    updates: list[Path] = []
    monkeypatch.setattr(toolbox, "_tracks", lambda ids: tracks if ids == [11, 12] else [])
    monkeypatch.setattr(toolbox, "_write", lambda path, tags: writes.append((path, tags)))
    monkeypatch.setattr(toolbox, "_update", updates.append)

    result = toolbox.run_tool(
        "write_tags",
        {"track_ids": [11, 12], "tags": {"album": "New album", "genre": "Ambient"}},
    )

    assert result == {"operation": "write_tags", "changed": 2, "failed": 0}
    assert writes == [
        (Path("/music/one.flac"), {"album": "New album", "genre": "Ambient"}),
        (Path("/music/two.flac"), {"album": "New album", "genre": "Ambient"}),
    ]
    assert updates == [Path("/music/one.flac"), Path("/music/two.flac")]


def test_write_tags_requires_selected_tracks() -> None:
    with pytest.raises(ValueError, match="Выбери треки альбома"):
        toolbox.run_tool("write_tags", {"track_ids": [], "tags": {"album": "Album"}})


def test_updating_track_total_preserves_individual_track_number(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    class FakeAudio:
        def __init__(self) -> None:
            self.tags = {"tracknumber": ["3/12"]}

        def save(self) -> None:
            pass

        def __setitem__(self, key: str, value: list[str]) -> None:
            self.tags[key] = value

        def pop(self, key: str, default: object = None) -> object:
            return self.tags.pop(key, default)

    audio = FakeAudio()
    monkeypatch.setattr(editor, "File", lambda _path, easy=True: audio)
    monkeypatch.setattr(editor, "_read", lambda _path: {})

    editor._write(tmp_path / "track.flac", {"tracktotal": "20"})

    assert audio.tags["tracknumber"] == ["3/20"]
