// Push the now-playing track to the OS (lock screen / notification / headset).
function updateMediaSession(track) {
  if (!("mediaSession" in navigator)) return;
  try {
    if (!track) {
      navigator.mediaSession.metadata = null;
      return;
    }
    const art = trackArtAbsolute(track, 512);
    const meta = {
      title: track.title || "#" + (track.id || ""),
      artist: track.artist || "",
      album: track.album || "",
    };
    if (art) meta.artwork = [{ src: art, sizes: "512x512", type: "image/jpeg" }];
    if (typeof MediaMetadata !== "undefined") {
      navigator.mediaSession.metadata = new MediaMetadata(meta);
    }
  } catch (_) {}
}
function updatePositionState() {
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  const audio = $("audio");
  if (!audio || !audio.duration || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position: Math.max(0, Math.min(audio.currentTime, audio.duration)),
    });
  } catch (_) {}
}

function wireMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const guard = (fn) => (...args) => {
    try {
      const r = fn(...args);
      if (r && r.catch) r.catch(() => {});
    } catch (_) {}
  };
  const set = (action, fn) => {
    try {
      ms.setActionHandler(action, guard(fn));
    } catch (_) {}
  };
  set("play", () => {
    if ($("audio").paused) togglePlay();
  });
  set("pause", () => {
    if (!$("audio").paused) togglePlay();
  });
  set("previoustrack", () => backTrack());
  set("nexttrack", () => skipTrack());
  set("seekto", (d) => {
    const audio = $("audio");
    if (!d || typeof d.seekTime !== "number" || !Number.isFinite(d.seekTime)) return;
    const t = Math.max(0, Math.min(d.seekTime, audio.duration || d.seekTime));
    if (d.fastSeek && typeof audio.fastSeek === "function") audio.fastSeek(t);
    else audio.currentTime = t;
    updatePositionState();
  });
  set("seekbackward", (d) => {
    const audio = $("audio");
    audio.currentTime = Math.max(0, audio.currentTime - ((d && d.seekOffset) || 10));
  });
  set("seekforward", (d) => {
    const audio = $("audio");
    const step = (d && d.seekOffset) || 10;
    audio.currentTime = Math.min(audio.duration || audio.currentTime + step, audio.currentTime + step);
  });
}

function updateMini(track) {
  const mini = $("mini");
  document.body.classList.toggle("has-mini", !!track);
  if (!track) {
    mini.hidden = true;
    return;
  }
  mini.hidden = false;
  $("mini-title").textContent = track.title || "—";
  $("mini-artist").textContent = track.artist || "";
  setCoverImg($("mini-art-img"), track.artwork ? thumbURL(track.artwork, 96) : "", $("mini-art"));
}

function applyPlayPayload(data, { autoplay = true } = {}) {
  const wasOffline = offlineActive;
  if (wasOffline) {
    offlineActive = false;
    offlineQueue = [];
    offlineLyrics = {};
  }
  if (data.session_id) setSession(data.session_id);
  if (data.maturity) renderMaturity(data.maturity);
  fixedMode = !!data.fixed || (Array.isArray(data.tracks) && data.tracks.length > 0);
  if (data.name || data.mode) {
    const MODE_LABELS = { radio: "Играет радио", fixed: "Играет подборка" };
    $("mode-label").textContent = data.name || MODE_LABELS[data.mode] || data.mode || "";
  }
  if (Array.isArray(data.tracks)) {
    playlist = data.tracks;
    renderPlaylist(playlist, data.index);
    $("queue").hidden = true;
    $("playlist").hidden = false;
  } else if (data.queue) {
    playlist = [];
    renderQueue(data.queue);
    $("playlist").hidden = true;
    $("queue").hidden = false;
  }
  if (data.current) {
    if (autoplay) renderNow(data.current);
    // Restoring: load the track paused and do not announce a new listen.
    else renderNow(data.current, { autoplay: false, announce: false });
  }
  if (wasOffline && offlineObjectURL) {
    URL.revokeObjectURL(offlineObjectURL);
    offlineObjectURL = "";
  }
  syncRadioChrome(data);
}

// autoplay=false loads the track paused (resume after reload / from another
// device); startAt and listened restore the position and the listened time so
// the eventual track_end reports the whole listen; announce=false skips
// track_start because that listen was already started elsewhere.
function renderNow(track, { autoplay = true, startAt = 0, listened = 0, announce = true } = {}) {
  current = track;
  const art = $("art");
  const title = $("title");
  const artist = $("artist");
  if (!track) {
    title.textContent = "Выбери микс";
    artist.textContent = "или трек в библиотеке";
    title.classList.remove("track-copy-enter");
    artist.classList.remove("track-copy-enter");
    art.classList.remove("has-art");
    setCoverImg($("art-img"), "", art);
    setNowSource("");
    updateMini(null);
    updateMediaSession(null);
    setPlayIcon(false);
    clearCoverTint();
    return;
  }
  title.classList.remove("track-copy-enter");
  artist.classList.remove("track-copy-enter");
  void title.offsetWidth;
  title.textContent = track.title || "#" + track.id;
  artist.textContent = [track.artist, track.album].filter(Boolean).join(" · ");
  title.classList.add("track-copy-enter");
  artist.classList.add("track-copy-enter");
  setNowSource(track.source);
  $("art-fallback").textContent = (track.title || "").slice(0, 1).toUpperCase();
  if (track.artwork) {
    setCoverImg($("art-img"), thumbURL(track.artwork, 640), art);
  } else {
    setCoverImg($("art-img"), "", art);
  }
  updateMini(track);
  renderWhy(track);
  applyCoverAccent(track);
  updateMediaSession(track);
  noteMapListen(track);
  const audio = $("audio");
  const url = track.stream || `/api/stream/${track.id}`;
  if (audio.dataset.trackId !== String(track.id)) {
    closeEvent = null;
    const gen = bumpPlayback();
    audio.dataset.trackId = String(track.id);
    delete audio.dataset.compatibleRetry;
    audio.dataset.retryAutoplay = String(autoplay);
    audio.dataset.gen = String(gen);
    // Only a track meant to play moves on by itself when it fails (see "error").
    audio.dataset.autoplay = autoplay ? "1" : "";
    audio.src = url;
    const at = Math.max(0, Number(startAt) || 0);
    if (at > 0) {
      audio.addEventListener(
        "loadedmetadata",
        () => {
          if (audio.dataset.gen !== String(gen)) return;
          // lastPos first, so timeupdate does not count the jump as listening.
          lastPos = Math.min(at, audio.duration || at);
          audio.currentTime = lastPos;
        },
        { once: true }
      );
    }
    if (autoplay) audio.play().then(() => setPlayIcon(true)).catch(() => setPlayIcon(false));
    else setPlayIcon(false);
    listenedAccum = Math.max(0, Number(listened) || 0);
    lastPos = at;
    const dur = track.duration || 0;
    const pctAt = dur > 0 ? (at / dur) * 100 : 0;
    $("seek").value = Math.round(pctAt * 10);
    setSeekPct(pctAt);
    $("time-cur").textContent = fmtTime(at);
    $("time-dur").textContent = fmtTime(dur);
    setRatingUI(null);
    setFavoriteUI(favoriteIds.has(track.id));
    setEntityFavChips();
    if (announce) postEvent("track_start", { track_id: track.id }).catch(() => {});
    loadLyrics(track.id);
    if (!offlineActive) loadPassport(track.id);
  } else {
    setFavoriteUI(favoriteIds.has(track.id));
    setEntityFavChips();
  }
  highlightPlaylist(track.id);
}

// ---------- now playing: passport, "why", colour from the cover ----------

function keyLabel(key, mode) {
  if (!key) return "";
  return mode ? `${key} ${mode === "minor" ? "minor" : "major"}` : key;
}

function playedOn(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("ru", { day: "numeric", month: "short" });
}

async function loadPassport(trackId) {
  const box = $("now-passport");
  if (!box) return;
  box.innerHTML = "";
  const aurora = hasAuroraLayout();
  if (aurora) {
    $("view-player")?.classList.remove("passport-open");
    $("art")?.setAttribute("aria-expanded", "false");
  }
  try {
    const t = await api(`/api/tracks/${trackId}`);
    if (current?.id !== trackId || !t?.passport) return;
    const p = t.passport;
    if (aurora) {
      const quality = [];
      if (p.format) quality.push(p.bitrate ? `${p.format} · ${Math.round(p.bitrate / 1000)} кбит/с` : p.format);
      if (p.sample_rate) quality.push(`${(p.sample_rate / 1000).toFixed(p.sample_rate % 1000 ? 1 : 0)} кГц`);
      const analysis = [];
      if (p.bpm) analysis.push(`${Math.round(p.bpm)} BPM`);
      if (p.key) analysis.push(keyLabel(p.key, p.mode));
      if (p.lufs != null) analysis.push(`${p.lufs.toFixed(0).replace("-", "−")} LUFS`);
      const release = [];
      if (p.year) release.push(String(p.year));
      if (p.duration) release.push(fmtTime(p.duration));
      const history = [];
      history.push(!p.plays ? "ни разу" : `${p.plays} ${ruPlural(p.plays, "раз", "раза", "раз")}`);
      if (p.finishes) history.push(`${p.finishes} дослушано`);
      if (p.early_skips) history.push(`${p.early_skips} ${ruPlural(p.early_skips, "ранний скип", "ранних скипа", "ранних скипов")}`);
      if (p.rating === "like") history.push("лайк");
      if (p.rating === "dislike") history.push("дизлайк");
      const last = playedOn(p.last_played_at);
      if (last) history.push(`последний раз ${last}`);
      const groups = [
        ["Качество", quality],
        ["Анализ", analysis],
        ["Релиз", release],
        ["Жанр", p.genres || []],
        ["История", history],
      ].filter(([, values]) => values.length);
      box.innerHTML = groups.map(([label, values]) => `
        <span class="passport-item">
          <small>${escapeHtml(label)}</small>
          <strong>${escapeHtml(values.join(" · "))}</strong>
        </span>`).join("");
      return;
    }
    const chips = [];
    if (p.format) chips.push(p.bitrate ? `${p.format} · ${Math.round(p.bitrate / 1000)} кбит/с` : p.format);
    if (p.sample_rate) chips.push(`${(p.sample_rate / 1000).toFixed(p.sample_rate % 1000 ? 1 : 0)} кГц`);
    if (p.bpm) chips.push(`${Math.round(p.bpm)} BPM`);
    if (p.key) chips.push(keyLabel(p.key, p.mode));
    if (p.lufs != null) chips.push(`${p.lufs.toFixed(0).replace("-", "−")} LUFS`);
    if (p.year) chips.push(String(p.year));
    if (p.duration) chips.push(fmtTime(p.duration));
    if (p.genres?.length) chips.push(p.genres.join(" · "));
    if (!p.plays) chips.push("ни разу");
    else chips.push(`${p.plays} ${ruPlural(p.plays, "раз", "раза", "раз")}`);
    if (p.finishes) chips.push(`${p.finishes} дослушано`);
    if (p.early_skips) chips.push(`${p.early_skips} ${ruPlural(p.early_skips, "ранний скип", "ранних скипа", "ранних скипов")}`);
    if (p.rating === "like") chips.push("лайк");
    if (p.rating === "dislike") chips.push("дизлайк");
    const last = playedOn(p.last_played_at);
    if (last) chips.push(`последний раз ${last}`);
    box.innerHTML = chips.map((c) => `<span>${escapeHtml(c)}</span>`).join("");
  } catch {
    /* passport is decorative; ignore */
  }
}

// Ranker features that read as "reasons" when high (see queue.FeatureNames).
const queueFeatures = new Map();

const WHY_FEATURES = [
  ["sim_taste", "похоже на твой вкус"],
  ["sim_current", "звучит как предыдущий трек"],
  ["sim_session", "в духе этой сессии"],
  ["sim_mood", "под выбранное настроение"],
  ["sim_activity", "под занятие"],
  ["sim_place", "под место"],
  ["sim_daypart", "подходит ко времени суток"],
  ["sim_centroid_max", "рядом с одним из твоих «островов» вкуса"],
  ["transition_score", "часто звучит после этого"],
];

function parseFeatures(item) {
  try {
    const f = typeof item?.features_json === "string" ? JSON.parse(item.features_json) : item?.features_json;
    if (!f?.names || !f?.values) return null;
    const out = {};
    f.names.forEach((n, i) => (out[n] = f.values[i]));
    return out;
  } catch {
    return null;
  }
}

function setQueueWhy(text) {
  const el = $("queue-why");
  if (!el) return;
  el.hidden = !text;
  el.innerHTML = text || "";
}

function renderWhy(item) {
  const box = $("now-why");
  if (!box) return;
  const remembered = queueFeatures.get(item?.id || item?.track_id);
  const source = sourceLabel(item?.source || remembered?.source);
  const f = parseFeatures(item) || parseFeatures(remembered);
  if (!f) {
    const lead = fixedMode
      ? "Ты выбрал это сам — микс, альбом или плейлист."
      : item?.source === "radio_start"
        ? "С этого трека радио стартовало. Следующие подбираются от него и от твоего вкуса — открой «Почему» на них."
        : `Радио: ${source || "подбор"}.`;
    box.innerHTML = `<p class="np-why-lead">${escapeHtml(lead)}</p>`;
    setQueueWhy(fixedMode ? "" : escapeHtml(lead));
    return;
  }
  const bars = WHY_FEATURES.map(([k, label]) => [label, Math.max(0, Math.min(1, f[k] || 0))])
    .filter(([, v]) => v >= 0.05)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const flags = [];
  if (bars.length) {
    const top = bars.slice(0, 2).map(([label]) => label);
    setQueueWhy(`Этот трек: <strong>${escapeHtml(top.join(" и "))}</strong>. Следом радио подмешает немного нового.`);
  } else setQueueWhy("");
  if (f.key_compat > 0) flags.push("совместим по тональности");
  if (!f.bpm_missing && f.bpm_distance < 0.1) flags.push("близкий темп");
  if (f.never_played > 0) flags.push("ещё ни разу не звучал");
  if (f.new_boost > 0) flags.push("новое в библиотеке");
  box.innerHTML = `
    <p class="np-why-lead">Радио: <strong>${escapeHtml(source || "подбор")}</strong>. Вот что сработало сильнее всего:</p>
    ${bars
      .map(
        ([label, v]) => `<div class="taste-row"><span>${escapeHtml(label)}</span><span class="taste-pct">${Math.round(v * 100)}%</span>
          <div class="taste-bar"><i style="width:${Math.round(v * 100)}%"></i></div></div>`
      )
      .join("")}
    ${flags.length ? `<div class="np-why-flags">${flags.map((x) => `<span>${escapeHtml(x)}</span>`).join("")}</div>` : ""}
    <p class="np-why-note">Жми «Больше такого» или «Не то» — это сразу меняет вкус радио.</p>`;
}

function setNowTab(tab) {
  document.querySelectorAll(".np-tab").forEach((b) => {
    const on = b.dataset.npTab === tab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll("[data-np-pane]").forEach((p) => (p.hidden = p.dataset.npPane !== tab));
  requestAnimationFrame(updateNowTabIndicator);
}

function updateNowTabIndicator() {
  if (!hasAuroraLayout()) return;
  const tabs = document.querySelector(".np-tabs");
  const active = tabs?.querySelector(".np-tab.active");
  if (!tabs || !active) return;
  tabs.style.setProperty("--np-tab-x", `${active.offsetLeft}px`);
  tabs.style.setProperty("--np-tab-w", `${active.offsetWidth}px`);
  tabs.classList.add("indicator-ready");
}

let lyricCues = [];
let lyricActiveIndex = -1;
let lyricLoadGen = 0;
let lyricFollowPauseUntil = 0;
let offlineMode = false;
let offlineActive = false;
let offlineQueue = [];
let offlineIndex = -1;
let offlinePlaylistId = 0;
let offlineLyrics = {};
let offlineObjectURL = "";
let offlineDownload = null;
let offlinePlayGeneration = 0;

function parseSyncedLyrics(raw) {
  const cues = [];
  let offset = 0;
  for (const line of String(raw || "").split(/\r?\n/)) {
    const shift = line.match(/^\[offset:([+-]?\d+)\]/i);
    if (shift) { offset = Number(shift[1]) / 1000; continue; }
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const words = line.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, "").trim();
    if (!words) continue;
    for (const stamp of stamps) {
      const fraction = Number((stamp[3] || "0").padEnd(3, "0"));
      cues.push({ time: Math.max(0, Number(stamp[1]) * 60 + Number(stamp[2]) + fraction / 1000 + offset), text: words });
    }
  }
  return cues.sort((a, b) => a.time - b.time);
}

function updateSyncedLyrics(position) {
  if (!lyricCues.length) return;
  let next = -1;
  for (let i = 0; i < lyricCues.length; i++) {
    if (lyricCues[i].time > position + .08) break;
    next = i;
  }
  if (next === lyricActiveIndex) return;
  const el = $("lyrics-text");
  el?.querySelectorAll(".lyrics-line.is-current").forEach((line) => {
    line.classList.remove("is-current");
    line.removeAttribute("aria-current");
  });
  lyricActiveIndex = next;
  const line = next >= 0 ? el?.children[next] : null;
  if (!line) return;
  line.classList.add("is-current");
  line.setAttribute("aria-current", "true");
  if (!el.closest("[hidden]") && Date.now() > lyricFollowPauseUntil) {
    el.scrollTo({ top: line.offsetTop - el.clientHeight / 2 + line.clientHeight / 2, behavior: "smooth" });
  }
}

function showLyrics(ly) {
  const el = $("lyrics-text");
  if (!el) return;
  lyricCues = parseSyncedLyrics(ly?.synced_lyrics);
  lyricActiveIndex = -1;
  el.classList.toggle("has-sync", lyricCues.length > 0);
  if (!lyricCues.length) {
    el.textContent = ly?.plain_lyrics || ly?.synced_lyrics || "—";
    return;
  }
  el.replaceChildren();
  for (const cue of lyricCues) {
    const line = document.createElement("button");
    line.type = "button";
    line.className = "lyrics-line";
    line.textContent = cue.text;
    line.title = `Перейти к ${fmtTime(cue.time)}`;
    line.onclick = () => {
      const audio = $("audio");
      if (!audio?.src) return;
      const position = Number.isFinite(audio.duration) ? Math.min(cue.time, audio.duration) : cue.time;
      audio.currentTime = position;
      updateSyncedLyrics(position);
    };
    el.appendChild(line);
  }
  updateSyncedLyrics($("audio")?.currentTime || 0);
}

async function loadLyrics(trackId) {
  const el = $("lyrics-text");
  if (!el) return;
  const generation = ++lyricLoadGen;
  lyricCues = [];
  lyricActiveIndex = -1;
  el.classList.remove("has-sync");
  el.textContent = "…";
  try {
    const ly = offlineActive ? offlineLyrics[trackId] : await api(`/api/tracks/${trackId}/lyrics`);
    if (generation !== lyricLoadGen) return;
    if (!ly || ly.status === "absent" || ly.status === "missing") {
      el.textContent = "Текста нет (musik lyrics)";
      return;
    }
    if (ly.instrumental) {
      el.textContent = "(instrumental)";
      return;
    }
    showLyrics(ly);
  } catch {
    if (generation === lyricLoadGen) el.textContent = "не удалось загрузить";
  }
}

function bumpPlayback() {
  playbackGen += 1;
  return playbackGen;
}

function trackArtURL(t) {
  if (t?.artwork) return thumbURL(t.artwork, 96);
  const id = t?.id || t?.track_id;
  return id ? `/api/artwork/${id}?w=96` : "";
}

function queueRowHTML(t, i, { why = false, now = false } = {}) {
  const id = t.id || t.track_id;
  const art = trackArtURL(t);
  const letter = escapeHtml((t.title || t.artist || "?").slice(0, 1).toUpperCase());
  const reason = why ? whyLabel(t) : "";
  return `
    <span class="q-art" data-letter="${letter}">${
      art ? `<img src="${escapeHtml(art)}" alt="" width="96" height="96" loading="lazy" decoding="async" onerror="this.remove()">` : ""
    }</span>
    <span class="q-body">
      <strong>${escapeHtml(t.title || "#" + id)}</strong>
      <span class="meta">
        ${escapeHtml(t.artist || "")}
        ${reason ? `<em class="q-why">${escapeHtml(reason)}</em>` : ""}
      </span>
    </span>
    <span class="dur">${fmtTime(t.duration || 0)}</span>
    <span class="pos">${i + 1}</span>`;
}

function bindRowRate(btn, trackId) {
  btn.querySelectorAll(".rate-btn").forEach((el) => {
    const stop = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener("pointerdown", stop);
    el.addEventListener("click", (e) => {
      stop(e);
      rateTrack(Number(trackId), el.dataset.rate).catch(() => {});
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        stop(e);
        rateTrack(Number(trackId), el.dataset.rate).catch(() => {});
      }
    });
  });
}

async function rateTrack(trackId, type) {
  if (!trackId) return;
  if (type === "like") {
    await toggleFavorite({ type: "track", track_id: trackId }, { withLike: false });
    trackRatings.set(trackId, "like");
  } else {
    if (!sessionId) toast("Сначала запусти трек");
    trackRatings.set(trackId, "dislike");
    postEvent("dislike", { track_id: trackId }).catch(() => {});
  }
  refreshRatedRows(trackId);
}

function refreshRatedRows(trackId) {
  document.querySelectorAll(`.playlist-item[data-track-id="${trackId}"]`).forEach((btn) => {
    const rated = trackRatings.get(Number(trackId));
    btn.querySelector(".rate-btn.like")?.classList.toggle("on", favoriteIds.has(Number(trackId)));
    btn.querySelector(".rate-btn.dislike")?.classList.toggle("on", rated === "dislike");
  });
}

let radioQueueReordering = false;

async function reorderRadioQueue(from, to, trackId, focusList = null) {
  if (!sessionId || radioQueueReordering || from === to) return;
  radioQueueReordering = true;
  try {
    const data = await api("/api/session/queue/reorder", {
      method: "POST",
      body: JSON.stringify({ session_id: sessionId, from, to, track_id: trackId }),
    });
    renderQueue(data.queue);
    if (!$('queue-modal').hidden) openQueueModal();
    if (focusList) {
      const list = $(focusList);
      list?.querySelectorAll('.queue-sort-handle')[to]?.focus();
    }
  } catch (error) {
    try {
      const data = await api(`/api/now?session_id=${encodeURIComponent(sessionId)}`);
      renderQueue(data.queue);
      if (!$('queue-modal').hidden) openQueueModal();
    } catch (_) {
      renderQueue(currentQueue);
      if (!$('queue-modal').hidden) openQueueModal();
    }
    toast(error.message || 'Не удалось изменить порядок радио');
  } finally {
    radioQueueReordering = false;
  }
}

function attachRadioQueueHandle(li, list, index, trackId) {
  if (!trackId) return;
  li.classList.add('queue-sort-item');
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'queue-sort-handle';
  handle.setAttribute('aria-label', `Переместить трек ${index + 1} в очереди радио`);
  handle.title = 'Перетащить трек';
  handle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="6" r="1"/><circle cx="16" cy="6" r="1"/><circle cx="8" cy="12" r="1"/><circle cx="16" cy="12" r="1"/><circle cx="8" cy="18" r="1"/><circle cx="16" cy="18" r="1"/></svg>';
  let dragging = false;
  let pointerId = null;
  const stop = () => {
    dragging = false;
    pointerId = null;
    li.classList.remove('queue-sort-dragging');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', cancel);
  };
  const move = (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.queue-sort-item');
    if (!target || target === li || target.parentElement !== list) return;
    const before = event.clientY < target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
    list.insertBefore(li, before ? target : target.nextSibling);
  };
  const finish = (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    stop();
    const to = [...list.children].indexOf(li);
    if (to !== index) reorderRadioQueue(index, to, trackId, list.id);
  };
  const cancel = (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    stop();
    renderQueue(currentQueue);
    if (!$('queue-modal').hidden) openQueueModal();
  };
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || radioQueueReordering) return;
    event.preventDefault();
    dragging = true;
    pointerId = event.pointerId;
    li.classList.add('queue-sort-dragging');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
  });
  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const to = index + (event.key === 'ArrowUp' ? -1 : 1);
    if (to >= 0 && to < currentQueue.length) reorderRadioQueue(index, to, trackId, list.id);
  });
  li.appendChild(handle);
}

function renderQueue(queue) {
  const ol = $("queue");
  ol.innerHTML = "";
  const list = queue || [];
  // The server drops features_json once a queued track becomes current; keep them for "Почему".
  list.forEach((q) => {
    const id = q.track_id || q.id;
    if (id && q.features_json) queueFeatures.set(id, { source: q.source, features_json: q.features_json });
  });
  currentQueue = list;
  queueKind = "queue";
  updateQueueOpenButton();
  $("playlist-label").textContent = "Дальше в радио";
  const next = list[0];
  setNextSource(next);
  setQueueHint(next ? `Дальше: ${sourceLabel(next.source)}` : "Нажми песню — сразу она");
  $("queue-count").textContent = list.length ? `${list.length}` : "";
  list.forEach((q, i) => {
    const id = q.track_id || q.id;
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "playlist-item";
    if (id) btn.dataset.trackId = String(id);
    btn.innerHTML = queueRowHTML(q, i, { why: true });
    bindTrackButton(btn, () => jumpTo(id, i).catch((e) => toast(e.message || String(e))));
    li.appendChild(btn);
    attachRadioQueueHandle(li, ol, i, id);
    ol.appendChild(li);
  });
}

function renderPlaylist(tracks, currentIndex) {
  const ol = $("playlist");
  ol.innerHTML = "";
  const list = tracks || [];
  currentQueue = list;
  queueKind = "playlist";
  updateQueueOpenButton();
  $("playlist-label").textContent = "В этом списке";
  setNextSource(null);
  setQueueHint("Нажми песню — сразу она");
  $("queue-count").textContent = list.length ? `${list.length}` : "";
  list.forEach((t, i) => {
    const id = t.id || t.track_id;
    const li = document.createElement("li");
    const btn = document.createElement("button");
    const now = !!(t.current || i === currentIndex || (current && id === current.id));
    btn.type = "button";
    btn.className = "playlist-item";
    if (id) btn.dataset.trackId = String(id);
    if (now) btn.classList.add("current");
    btn.innerHTML = queueRowHTML(t, i, { now });
    bindTrackButton(btn, () => jumpTo(id, t.position ?? i).catch((e) => toast(e.message || String(e))));
    li.appendChild(btn);
    ol.appendChild(li);
  });
}

function normalizeQueueTrack(item) {
  const id = Number(item?.id || item?.track_id || 0);
  if (!id) return null;
  return {
    id, title: item.title || "", artist: item.artist || "", album: item.album || "",
    duration: item.duration || 0, artwork: item.artwork || `/api/artwork/${id}`,
    stream: item.stream || `/api/stream/${id}`,
    impression_id: item.impression_id || "", source: item.source || "",
    features_json: item.features_json,
  };
}

function peekLocalNext(fromId) {
  const list = currentQueue || [];
  if (!list.length) return null;
  if (queueKind === "playlist") {
    const idx = list.findIndex((track) => Number(track.id || track.track_id) === Number(fromId));
    if (idx < 0 || idx + 1 >= list.length) return null;
    return normalizeQueueTrack(list[idx + 1]);
  }
  return normalizeQueueTrack(list[0]);
}

function updateQueueOpenButton() {
  const btn = $("btn-queue-open");
  if (!btn) return;
  btn.hidden = currentQueue.length === 0;
  btn.textContent = queueKind === "playlist" ? "Список" : "Дальше в радио";
}

function openQueueModal() {
  const modal = $("queue-modal");
  const list = $("queue-modal-list");
  if (!modal || !list) return;
  $("queue-modal-title").textContent =
    queueKind === "playlist" ? "В этом списке" : "Дальше в радио";
  list.innerHTML = "";
  currentQueue.forEach((t, i) => {
    const id = t.track_id || t.id;
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "playlist-item";
    if (id) btn.dataset.trackId = String(id);
    const isNow = !!(current && id === current.id);
    if (isNow) btn.classList.add("current");
    btn.innerHTML = queueRowHTML(t, i, { why: queueKind === "queue", now: isNow });
    bindTrackButton(btn, () => {
      closeQueueModal();
      jumpTo(id, t.position ?? i).catch((e) => toast(e.message || String(e)));
    });
    li.appendChild(btn);
    if (queueKind === "queue") attachRadioQueueHandle(li, list, i, id);
    list.appendChild(li);
  });
  modal.hidden = false;
}

function closeQueueModal() {
  const modal = $("queue-modal");
  if (modal) modal.hidden = true;
}

function highlightPlaylist(trackId) {
  const ol = $("playlist");
  if (!ol || ol.hidden) return;
  ol.querySelectorAll(".playlist-item").forEach((btn, i) => {
    const on = Number(btn.dataset.trackId) === trackId;
    btn.classList.toggle("current", on);
    const pos = btn.querySelector(".pos");
    if (pos) pos.textContent = String(i + 1);
  });
}

async function postEvent(type, extra = {}) {
  if (offlineActive) throw new Error("Оценки и история обновятся только при прослушивании онлайн");
  if (!sessionId && type !== "track_start") {
    toast("Сначала запусти микс или трек");
    throw new Error("no session");
  }
  const startedGen = playbackGen;
  const audio = $("audio");
  const closing = type === "track_end" || type === "skip";
  const body = {
    type,
    event_id: extra.event_id || (closing ? closeEventId(extra.track_id ?? current?.id) : randomId()),
    track_id: current?.id,
    session_id: sessionId,
    impression_id: extra.impression_id || current?.impression_id,
    client_id: clientId(),
    device_id: deviceId(),
    position_sec: audio.currentTime || 0,
    duration_sec: audio.duration || current?.duration || 0,
    listened_sec: listenedAccum,
    ...extra,
  };
  const data = await api("/api/events", { method: "POST", body: JSON.stringify(body) });
  if (data.session_id) setSession(data.session_id);
  if (data.maturity) renderMaturity(data.maturity);
  if (data.name) $("mode-label").textContent = data.name;
  syncRadioChrome(data);
  const refreshList = type === "skip" || type === "track_end" || type === "like" || type === "dislike";
  if (refreshList) {
    if (Array.isArray(data.tracks)) {
      playlist = data.tracks;
      renderPlaylist(playlist, data.index);
      $("queue").hidden = true;
      $("playlist").hidden = false;
    } else if (data.queue) {
      renderQueue(data.queue);
      $("playlist").hidden = true;
      $("queue").hidden = false;
    }
  }
  if (closing && data.ignored) {
    const nextId = Number(data.next?.id || data.next_id || 0);
    if (!nextId || nextId === Number(current?.id)) return data;
  }
  if (data.next) {
    if (startedGen !== playbackGen) return data;
    renderNow(data.next);
    setRatingUI(null);
  } else if (data.ended) {
    setPlayIcon(false);
    toast("Конец плейлиста");
  }
  if (type === "dislike") {
    if (data.ignored) toast("Уже дизлайк");
    else toast("Дизлайк");
    setRatingUI(data.rating || type);
  }
  return data;
}

function setViewPlayerUnlessMap() {
  if (mapVisible() || (libTab === "map" && $("view-library")?.classList.contains("active"))) {
    noteMapListen(current);
    requestMap();
    return;
  }
  setView("player");
}

async function startDeezerEnrich() {
  const button = $("btn-deezer");
  const listed = await api("/api/jobs?limit=20").catch(() => null);
  const active = (listed?.jobs || []).some((job) => job.kind === "deezer" && (job.status === "pending" || job.status === "running"));
  if (active) return toast("Уже ищу обложки и тексты");
  if (button) button.disabled = true;
  try {
    const job = await api("/api/jobs/deezer", { method: "POST", body: "{}" });
    const id = job?.id || job?.job_id;
    toast(id ? `Ищу обложки и тексты, задача #${id}` : "Ищу обложки и тексты");
    await refreshBackgroundJobs().catch(() => {});
  } finally {
    if (button) button.disabled = false;
  }
}

async function startRadio(seed) {
  const body = {};
  if (seed && typeof seed === "object") {
    if (seed.track_id) body.seed_track_id = seed.track_id;
    if (seed.artist) body.seed_artist = seed.artist;
    if (seed.album) body.seed_album = seed.album;
    if (seed.proximity) body.proximity = seed.proximity;
    if (seed.session_id) body.session_id = seed.session_id;
    if (seed.station) body.station = seed.station;
    if (seed.allow_track_ids) body.allow_track_ids = seed.allow_track_ids;
  } else if (seed) {
    body.seed_track_id = seed;
  }
  const data = await api("/api/radio/start", { method: "POST", body: JSON.stringify(body) });
  applyPlayPayload(data);
  setViewPlayerUnlessMap();
  return data;
}

async function tuneRadio(proximity) {
  if (!sessionId || !radioAnchor?.kind) return;
  return startRadio({ session_id: sessionId, proximity });
}

function syncRadioChrome(data) {
  if (data && Object.prototype.hasOwnProperty.call(data, "anchor")) {
    radioAnchor = data.anchor || null;
  } else if (data && (data.fixed || (data.mode && data.mode !== "radio"))) {
    radioAnchor = null;
  }
  const on = !!(radioAnchor && radioAnchor.kind) && !fixedMode;
  const closer = $("btn-radio-closer");
  const wider = $("btn-radio-wider");
  if (closer) {
    closer.hidden = !on;
    closer.disabled = !on || radioAnchor?.proximity === "close";
  }
  if (wider) {
    wider.hidden = !on;
    wider.disabled = !on || radioAnchor?.proximity === "wide";
  }
  if (data?.mode === "radio" && data.name) $("mode-label").textContent = data.name;
}

async function playFixed(body) {
  const data = await api("/api/play", { method: "POST", body: JSON.stringify(body) });
  applyPlayPayload(data);
  setViewPlayerUnlessMap();
  return data;
}

async function playMix(kind, cardEl, opts = {}) {
  if (cardEl) cardEl.classList.add("busy");
  try {
    const data = await api(`/api/mixes/${encodeURIComponent(kind)}/play`, {
      method: "POST",
      body: JSON.stringify(opts),
    });
    applyPlayPayload(data);
    setViewPlayerUnlessMap();
  } finally {
    if (cardEl) cardEl.classList.remove("busy");
  }
}

function bindTrackButton(btn, onClick) {
  let startY = 0;
  let moved = false;
  btn.addEventListener("pointerdown", (e) => {
    startY = e.clientY;
    moved = false;
  });
  btn.addEventListener("pointermove", (e) => {
    if (Math.abs(e.clientY - startY) > 8) moved = true;
  });
  btn.addEventListener("click", (e) => {
    if (moved) {
      e.preventDefault();
      return;
    }
    onClick();
  });
}

async function jumpTo(trackId, index) {
  if (offlineActive) {
    const target = typeof index === "number" ? index : offlineQueue.findIndex((track) => Number(track.track_id) === Number(trackId));
    return playOfflineTrack(target);
  }
  if (!sessionId) throw new Error("no session");
  if (current && Number(trackId) === Number(current.id)) {
    return;
  }
  bumpPlayback();
  const audio = $("audio");
  audio.pause();
  const data = await api("/api/session/jump", {
    method: "POST",
    body: JSON.stringify({
      session_id: sessionId,
      track_id: trackId,
      index: typeof index === "number" ? index : undefined,
    }),
  });
  // force reload even if same src logic — clear dataset
  $("audio").dataset.trackId = "";
  applyPlayPayload(data);
}
