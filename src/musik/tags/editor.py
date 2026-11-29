"""Browser tag editor shared with musik-tool-gui's supported Mutagen formats."""
from __future__ import annotations

from pathlib import Path
from typing import Any
import base64

from mutagen import File

FIELDS = ("title artist album albumartist genre date track tracktotal disc disctotal composer publisher copyright bpm comment lyrics grouping lyricist isrc rating rg_track_gain rg_track_peak rg_album_gain rg_album_peak mb_trackid mb_albumid mb_artistid".split())
MAP = {
    "title":"title", "artist":"artist", "album":"album", "albumartist":"albumartist", "genre":"genre", "date":"date",
    "composer":"composer", "publisher":"organization", "copyright":"copyright", "bpm":"bpm", "comment":"comment", "lyrics":"lyrics",
    "grouping":"grouping", "lyricist":"lyricist", "isrc":"isrc", "rating":"rating", "rg_track_gain":"replaygain_track_gain",
    "rg_track_peak":"replaygain_track_peak", "rg_album_gain":"replaygain_album_gain", "rg_album_peak":"replaygain_album_peak",
    "mb_trackid":"musicbrainz_releasetrackid", "mb_albumid":"musicbrainz_albumid", "mb_artistid":"musicbrainz_artistid",
}

def _read(path: Path) -> dict[str, str]:
    audio = File(path, easy=True)
    if audio is None or audio.tags is None:
        raise ValueError("Формат файла не поддерживает чтение тегов")
    out = {key: "; ".join(map(str, audio.tags.get(tag, []))) for key, tag in MAP.items()}
    for field, tag in (("track", "tracknumber"), ("tracktotal", "tracktotal"), ("disc", "discnumber"), ("disctotal", "disctotal")):
        out[field] = "; ".join(map(str, audio.tags.get(tag, [])))
    for key, src in (("track", "tracknumber"), ("disc", "discnumber")):
        pair = out.get(key, "")
        if "/" in pair:
            out[key], out[key + ("total" if key == "track" else "total")] = pair.split("/", 1)
    lrc = path.with_suffix(".lrc")
    out["lrc"] = lrc.read_text(encoding="utf-8", errors="replace") if lrc.exists() else ""
    try:
        from musik.tags.toolbox import _cover_bytes
        cover = _cover_bytes(path)
        out["cover_base64"] = base64.b64encode(cover[0]).decode("ascii") if cover else ""
        out["cover_mime"] = cover[1] if cover else ""
    except Exception:
        out["cover_base64"] = ""; out["cover_mime"] = ""
    return {**{key: out.get(key, "") for key in FIELDS}, "cover_base64": out.get("cover_base64", ""), "cover_mime": out.get("cover_mime", "")}

def _write(path: Path, changes: dict[str, Any]) -> dict[str, str]:
    audio = File(path, easy=True)
    if audio is None:
        raise ValueError("Формат файла не поддерживает запись тегов")
    if audio.tags is None:
        audio.add_tags()
    for key, tag in MAP.items():
        if key not in changes:
            continue
        value = str(changes[key] or "").strip()
        if value:
            audio[tag] = [part.strip() for part in value.split(";") if part.strip()] if key in {"artist", "albumartist", "genre", "composer", "lyricist"} else [value]
        else:
            audio.pop(tag, None)
    for key, num, total in (("track", "tracknumber", "tracktotal"), ("disc", "discnumber", "disctotal")):
        if key in changes or total in changes:
            current_value = "; ".join(map(str, audio.tags.get(num, [])))
            current_count = "; ".join(map(str, audio.tags.get(total, [])))
            if "/" in current_value:
                current_value, packed_count = current_value.split("/", 1)
                current_count = current_count or packed_count
            value = str(changes[key] if key in changes else current_value).strip()
            count = str(changes[total] if total in changes else current_count).strip()
            packed = f"{value}/{count}" if value and count else value
            if packed: audio[num] = [packed]
            else: audio.pop(num, None)
    audio.save()
    if "cover_base64" in changes or changes.get("cover_remove"):
        from musik.tags.toolbox import _set_cover
        if changes.get("cover_remove"):
            _set_cover(path, None)
        elif changes.get("cover_base64"):
            _set_cover(path, (base64.b64decode(str(changes["cover_base64"])), str(changes.get("cover_mime") or "image/jpeg")))
    if "lrc" in changes:
        lrc = path.with_suffix(".lrc"); text = str(changes["lrc"] or "")
        if text.strip(): lrc.write_text(text.rstrip() + "\n", encoding="utf-8")
        elif lrc.exists(): lrc.unlink()
    return _read(path)
