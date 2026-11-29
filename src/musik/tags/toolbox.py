"""Batch library operations exposed by the web tag editor."""
from __future__ import annotations

import re
import shutil
import subprocess
import base64
import mimetypes
from pathlib import Path
from typing import Any

from mutagen import File
from mutagen.flac import FLAC, Picture
from mutagen.id3 import APIC, ID3
from mutagen.mp4 import MP4, MP4Cover
from sqlalchemy import select

from musik.config import get_settings
from musik.db.models import Track
from musik.db.schema import connect
from musik.db.store import update_track_tags
from musik.scanner.tags import read_tags
from musik.tags.editor import _read, _write

AUDIO = {".mp3", ".flac", ".m4a", ".m4b", ".mp4", ".aac", ".ogg", ".oga", ".opus", ".spx", ".wav", ".wma", ".asf", ".ape", ".wv", ".mpc", ".tta", ".aiff", ".aif", ".aifc", ".dsf", ".dff", ".tak", ".ofr"}
PRESETS = {
    "flac": (".flac", ["-c:a", "flac", "-compression_level", "8"]),
    "alac": (".m4a", ["-c:a", "alac"]),
    "wav16": (".wav", ["-c:a", "pcm_s16le"]), "wav24": (".wav", ["-c:a", "pcm_s24le"]),
    "mp3_320": (".mp3", ["-c:a", "libmp3lame", "-b:a", "320k"]),
    "mp3_v0": (".mp3", ["-c:a", "libmp3lame", "-q:a", "0"]), "mp3_192": (".mp3", ["-c:a", "libmp3lame", "-b:a", "192k"]),
    "aac256": (".m4a", ["-c:a", "aac", "-b:a", "256k"]), "ogg6": (".ogg", ["-c:a", "libvorbis", "-q:a", "6"]),
    "opus160": (".opus", ["-c:a", "libopus", "-b:a", "160k"]),
}

def _cover_bytes(path: Path):
    audio = File(path)
    if audio is not None and isinstance(audio.tags, ID3):
        pic = next(iter(audio.tags.getall("APIC")), None)
        if pic: return pic.data, pic.mime
    elif isinstance(audio, FLAC) and audio.pictures:
        pic = audio.pictures[0]; return pic.data, pic.mime
    elif isinstance(audio, MP4) and audio.tags and audio.tags.get("covr"):
        pic = audio.tags["covr"][0]
        return bytes(pic), "image/png" if pic.imageformat == MP4Cover.FORMAT_PNG else "image/jpeg"
    elif audio is not None and getattr(audio, "tags", None) and audio.tags.get("metadata_block_picture"):
        pic = Picture(base64.b64decode(audio.tags["metadata_block_picture"][0])); return pic.data, pic.mime
    return None

def _set_cover(path: Path, cover) -> None:
    audio = File(path)
    if audio is None: raise ValueError("Формат не поддерживает обложку")
    if isinstance(audio.tags, ID3):
        audio.tags.delall("APIC")
        if cover: audio.tags.add(APIC(encoding=3, mime=cover[1], type=3, desc="Cover", data=cover[0]))
    elif isinstance(audio, FLAC):
        audio.clear_pictures()
        if cover:
            pic=Picture(); pic.type=3; pic.mime=cover[1]; pic.desc="Cover"; pic.data=cover[0]; audio.add_picture(pic)
    elif isinstance(audio, MP4):
        if cover: audio["covr"]=[MP4Cover(cover[0], imageformat=MP4Cover.FORMAT_PNG if cover[1]=="image/png" else MP4Cover.FORMAT_JPEG)]
        else: audio.pop("covr", None)
    elif getattr(audio, "tags", None) is not None:
        if cover:
            pic=Picture(); pic.type=3; pic.mime=cover[1]; pic.desc="Cover"; pic.data=cover[0]
            audio.tags["metadata_block_picture"]=[base64.b64encode(pic.write()).decode("ascii")]
        else: audio.tags.pop("metadata_block_picture", None)
    else: raise ValueError("Формат не поддерживает обложку")
    audio.save()

def _tracks(ids: list[int] | None) -> list[Track]:
    with connect() as conn:
        stmt = select(Track).where(Track.is_active == 1)
        if ids: stmt = stmt.where(Track.id.in_(ids))
        return list(conn.session.scalars(stmt.order_by(Track.path)))

def _update(path: Path) -> None:
    update_track_tags(str(path), read_tags(path).__dict__)

def _rename_path(src: Path, dst: Path) -> None:
    src.rename(dst)
    with connect() as conn:
        for track in conn.session.scalars(select(Track).where(Track.path.like(str(src).replace("%", "\\%").replace("_", "\\_") + "/%", escape="\\"))):
            track.path = str(dst / Path(track.path).relative_to(src))
        track = conn.session.scalar(select(Track).where(Track.path == str(src)))
        if track is not None: track.path = str(dst)

def _safe(text: str) -> str:
    return re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", re.sub(r"\s+", " ", text)).strip(" .-_\t")

def _embed_covers(root: Path, force: bool) -> dict[str, int]:
    done = failed = missing = 0
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in AUDIO: continue
        cover = next((p for stem in ("cover", "folder", "front", "album", "albumart", "artwork") for ext in (".jpg", ".jpeg", ".png", ".webp") if (p := path.parent / (stem + ext)).is_file()), None)
        if cover is None: missing += 1; continue
        try:
            audio = File(path)
            if audio is None: failed += 1; continue
            data = cover.read_bytes(); mime = mimetypes.guess_type(cover.name)[0] or "image/jpeg"
            if isinstance(audio.tags, ID3):
                audio.tags.delall("APIC") if force else None
                if force or not audio.tags.getall("APIC"): audio.tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=data))
                audio.save()
            elif isinstance(audio, FLAC):
                if force: audio.clear_pictures()
                if force or not audio.pictures:
                    pic=Picture(); pic.type=3; pic.mime=mime; pic.desc="Cover"; pic.data=data; audio.add_picture(pic); audio.save()
            elif isinstance(audio, MP4):
                if force or not audio.tags.get("covr"):
                    audio["covr"]=[MP4Cover(data, imageformat=MP4Cover.FORMAT_PNG if mime=="image/png" else MP4Cover.FORMAT_JPEG)]; audio.save()
            elif getattr(audio, "tags", None) is not None:
                if force or not audio.tags.get("metadata_block_picture"):
                    pic=Picture(); pic.type=3; pic.mime=mime; pic.desc="Cover"; pic.data=data
                    audio.tags["metadata_block_picture"]=[base64.b64encode(pic.write()).decode("ascii")]; audio.save()
            done += 1
        except Exception: failed += 1
    return {"changed":done,"failed":failed,"missing_cover":missing}

def run_tool(operation: str, payload: dict[str, Any]) -> dict[str, Any]:
    selected = [int(x) for x in payload.get("track_ids", []) if str(x).isdigit()]
    if operation == "write_tags" and not selected:
        raise ValueError("Выбери треки альбома")
    tracks = _tracks(selected or None)
    changed = failed = 0
    if operation == "write_tags":
        changes = payload.get("tags") or {}
        if not isinstance(changes, dict) or not changes:
            raise ValueError("Не выбраны теги для записи")
        for t in tracks:
            try:
                _write(Path(t.path), changes)
                _update(Path(t.path))
                changed += 1
            except Exception:
                failed += 1
    elif operation == "clean_tags":
        for t in tracks:
            try:
                tags = _read(Path(t.path)); changes = {k: re.sub(r"\s+", " ", tags[k]).strip() for k in ("title", "artist", "album", "albumartist", "genre", "composer", "comment") if tags.get(k)}
                changes = {k:v for k,v in changes.items() if v != tags[k]}
                if changes: _write(Path(t.path), changes); _update(Path(t.path)); changed += 1
            except Exception: failed += 1
    elif operation == "albumartist_from_artist":
        for t in tracks:
            try: _write(Path(t.path), {"albumartist": t.artist or ""}); _update(Path(t.path)); changed += 1
            except Exception: failed += 1
    elif operation == "title_from_filename":
        for t in tracks:
            try:
                tags = _read(Path(t.path))
                if not tags.get("title"):
                    _write(Path(t.path), {"title": Path(t.path).stem}); _update(Path(t.path)); changed += 1
            except Exception: failed += 1
    elif operation == "parse_filename":
        pattern = str(payload.get("pattern", "{artist} - {title}"))
        fields = re.findall(r"\{(artist|title|album|track|genre|date)\}", pattern)
        if not fields: raise ValueError("Шаблон должен содержать поля, например {artist} - {title}")
        expression = ""; cursor = 0
        for match in re.finditer(r"\{(artist|title|album|track|genre|date)\}", pattern):
            expression += re.escape(pattern[cursor:match.start()]) + "(.+?)"; cursor = match.end()
        expression += re.escape(pattern[cursor:])
        rx = re.compile("^" + expression + "$")
        for t in tracks:
            try:
                match = rx.match(Path(t.path).stem)
                if match:
                    changes = {key:value.strip() for key,value in zip(fields,match.groups())}
                    _write(Path(t.path), changes); _update(Path(t.path)); changed += 1
            except Exception: failed += 1
    elif operation == "autonumber":
        groups: dict[tuple[str,str], list[Track]] = {}
        for t in tracks: groups.setdefault((str(Path(t.path).parent), t.album or ""), []).append(t)
        for group in groups.values():
            for no,t in enumerate(sorted(group,key=lambda x:(x.track_number or 999999,Path(x.path).name.lower())),1):
                try: _write(Path(t.path), {"track":str(no),"tracktotal":str(len(group))}); _update(Path(t.path)); changed += 1
                except Exception: failed += 1
    elif operation == "rename":
        pattern = str(payload.get("pattern", "{track:02d} - {title}"))
        for t in tracks:
            try:
                tags = _read(Path(t.path)); values = {**tags,"artist":tags.get("artist") or "","album":tags.get("album") or "","title":tags.get("title") or Path(t.path).stem,"track":int(tags.get("track") or 0),"disc":int(tags.get("disc") or 0)}
                name = pattern.format(**values); dst = Path(t.path).with_name(_safe(name) + Path(t.path).suffix)
                if dst != Path(t.path) and not dst.exists(): _rename_path(Path(t.path),dst); changed += 1
            except Exception: failed += 1
    elif operation == "text_ops":
        opts = payload.get("options") or {}; fields = set(opts.get("fields") or ["title", "artist", "album"]); action = opts.get("action", "trim")
        for t in tracks:
            try:
                tags = _read(Path(t.path)); changes = {}
                for key in fields:
                    val = tags.get(key, ""); out = val
                    if action == "title": out = re.sub(r"(?<![\w'’])(\w)(\w*)", lambda m:m[1].upper()+m[2].lower(), val)
                    elif action == "upper": out = val.upper()
                    elif action == "lower": out = val.lower()
                    elif action == "sentence": out = val[:1].upper()+val[1:].lower()
                    elif action == "trim": out = re.sub(r"[ \t]+", " ", val).strip()
                    elif action == "replace": out = re.sub(opts.get("find", ""), opts.get("replace", ""), val, flags=re.I if opts.get("nocase") else 0) if opts.get("find") else val
                    elif action == "prefix": out = str(opts.get("text", ""))+val if val else val
                    elif action == "suffix": out = val+str(opts.get("text", "")) if val else val
                    elif action == "brackets": out = re.sub(r"\s*[([][^)\]]*[)\]]", "", val).strip()
                    elif action == "feat" and key == "title":
                        m = re.search(r"\s*\(?\b(?:feat\.?|ft\.?)\s+(.+?)\)?\s*$", val, re.I)
                        if m:
                            changes["artist"] = ", ".join(x for x in (tags.get("artist", ""), m.group(1).strip()) if x)
                            out = val[:m.start()].strip(" -–—")
                    if out != val: changes[key] = out
                if changes: _write(Path(t.path), changes); _update(Path(t.path)); changed += 1
            except Exception: failed += 1
    elif operation == "convert":
        key = str(payload.get("preset", "flac")); ext, args = PRESETS[key]; delete_source = bool(payload.get("delete_source")); folder = bool(payload.get("converted_folder"))
        for t in tracks:
            src = Path(t.path); dst_dir = src.parent / "converted" if folder else src.parent; dst = dst_dir / (src.stem + ext)
            if dst == src: dst = src.with_name(src.stem + "_converted" + ext)
            try:
                dst_dir.mkdir(parents=True, exist_ok=True)
                cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(src), "-map", "0:a:0", "-vn", "-map_metadata", "-1", *args, str(dst)]
                subprocess.run(cmd, check=True, timeout=3600, capture_output=True)
                # Copy the tag set after transcoding to the destination format.
                source_tags = _read(src); _write(dst, source_tags); _update(dst); changed += 1
                if delete_source: src.unlink()
            except Exception: failed += 1
    elif operation == "clean_names":
        root = get_settings().library
        for path in sorted(root.rglob("*"), key=lambda p: -len(p.parts)):
            name = re.sub(r"\s+", " ", path.name).strip(" .-_\t")
            if name and name != path.name:
                dst = path.with_name(name)
                if not dst.exists():
                    try: _rename_path(path,dst); changed += 1
                    except OSError: failed += 1
    elif operation == "embed_artwork":
        return _embed_covers(get_settings().library, force=bool(payload.get("force")))
    elif operation == "cue_split":
        if not selected:
            raise ValueError("Для CUE-разрезания выбери трек-образ в библиотеке")
        source = Path(tracks[0].path)
        text = str(payload.get("cue_text") or "")
        if not text.strip(): raise ValueError("CUE-файл пуст")
        cue_tracks: list[dict[str, Any]] = []
        current: dict[str, Any] | None = None
        album = ""
        performer = ""
        for line in text.splitlines():
            m = re.match(r'\s*TITLE\s+"(.*)"', line, re.I)
            if m:
                if current is None: album = m.group(1)
                else: current["title"] = m.group(1)
            m = re.match(r'\s*PERFORMER\s+"(.*)"', line, re.I)
            if m:
                if current is None: performer = m.group(1)
                else: current["artist"] = m.group(1)
            m = re.match(r'\s*TRACK\s+(\d+)\s+AUDIO', line, re.I)
            if m:
                current = {"number": int(m.group(1)), "title": "", "artist": performer, "start": None, "end": None}
                cue_tracks.append(current)
            m = re.match(r'\s*INDEX\s+01\s+(\d+):(\d+):(\d+)', line, re.I)
            if m and current is not None:
                current["start"] = int(m[1])*60 + int(m[2]) + int(m[3])/75
        for i, item in enumerate(cue_tracks[:-1]): item["end"] = cue_tracks[i+1]["start"]
        if not cue_tracks or any(item["start"] is None for item in cue_tracks): raise ValueError("В CUE не найдены аудиотреки с INDEX 01")
        ext, args = PRESETS.get(str(payload.get("preset", "flac")), PRESETS["flac"])
        outdir = source.parent / _safe(album or source.stem)
        outdir.mkdir(parents=True, exist_ok=True)
        for item in cue_tracks:
            title = item["title"] or "Track %02d" % item["number"]
            dst = outdir / f'{item["number"]:02d} - {_safe(title)}{ext}'
            cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-ss", str(item["start"]), "-i", str(source)]
            if item["end"] is not None: cmd += ["-t", str(item["end"] - item["start"])]
            cmd += ["-map", "0:a:0", "-vn", "-map_metadata", "-1", *args, str(dst)]
            subprocess.run(cmd, check=True, timeout=3600, capture_output=True)
            _write(dst, {"title": item["title"] or dst.stem, "artist": item["artist"] or performer, "album": album, "track": str(item["number"]), "tracktotal": str(len(cue_tracks))})
            changed += 1
    else:
        raise ValueError(f"Неизвестный инструмент: {operation}")
    return {"operation": operation, "changed": changed, "failed": failed}
