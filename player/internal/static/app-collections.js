const AUDIO_EXTS = new Set([".mp3", ".flac", ".m4a", ".wav", ".ogg", ".opus"]);
const ARCHIVE_EXTS = [".zip", ".tar", ".tar.gz", ".tgz"];
const UPLOAD_BATCH = 8;

function uploadSupported(name) {
  const lower = String(name || "").toLowerCase();
  return AUDIO_EXTS.has(audioExt(lower)) || ARCHIVE_EXTS.some((ext) => lower.endsWith(ext));
}
function audioExt(name) {
  const i = String(name || "").lastIndexOf(".");
  return i < 0 ? "" : String(name).slice(i).toLowerCase();
}

function fileRelPath(file) {
  return String(file._relPath || file.webkitRelativePath || file.name || "").replaceAll("\\", "/");
}

function withRelPath(file, rel) {
  try {
    Object.defineProperty(file, "_relPath", { value: rel.replaceAll("\\", "/"), configurable: true });
  } catch (_) {}
  return file;
}

function readAllEntries(reader) {
  return new Promise((resolve, reject) => {
    const out = [];
    const tick = () => {
      reader.readEntries((entries) => {
        if (!entries.length) {
          resolve(out);
          return;
        }
        out.push(...entries);
        tick();
      }, reject);
    };
    tick();
  });
}

async function filesFromEntry(entry, prefix = "") {
  if (!entry) return [];
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    return [withRelPath(file, prefix + file.name)];
  }
  if (!entry.isDirectory) return [];
  const nextPrefix = prefix + entry.name + "/";
  const children = await readAllEntries(entry.createReader());
  const nested = await Promise.all(children.map((child) => filesFromEntry(child, nextPrefix)));
  return nested.flat();
}

async function filesFromDataTransfer(dt) {
  const items = [...(dt.items || [])];
  if (items.some((item) => typeof item.webkitGetAsEntry === "function" && item.webkitGetAsEntry())) {
    const groups = await Promise.all(
      items
        .filter((item) => item.kind === "file")
        .map((item) => filesFromEntry(item.webkitGetAsEntry()))
    );
    return groups.flat();
  }
  return [...(dt.files || [])];
}

function setUploadBusy(busy) {
  ["btn-upload-file", "btn-upload-files", "btn-upload-folder"].forEach((id) => {
    const btn = $(id);
    if (!btn) return;
    btn.disabled = busy;
    btn.classList.toggle("loading", busy);
  });
  $("upload-drop")?.classList.toggle("is-busy", busy);
}

function setOpBar({ state = "idle", title, detail, pct } = {}) {
  const bar = $("op-bar");
  const fill = $("op-fill");
  const titleEl = $("op-title");
  const detailEl = $("op-detail");
  const pctEl = $("op-pct");
  const track = $("op-track");
  if (!bar) return;
  const value = Math.max(0, Math.min(100, Number(pct) || 0));
  bar.dataset.state = state;
  if (titleEl && title) titleEl.textContent = title;
  if (detailEl && detail != null) detailEl.textContent = detail;
  if (pctEl) pctEl.textContent = `${Math.round(value)}%`;
  if (fill) fill.style.setProperty("--op-pct", `${value}%`);
  if (track) track.setAttribute("aria-valuenow", String(Math.round(value)));
}

function jobProgress(job) {
  const prog = job?.progress || job?.result?.progress || {};
  const pct = Number(prog.pct);
  const bits = [prog.phase, prog.message].filter(Boolean);
  return {
    pct: Number.isFinite(pct) ? pct : null,
    detail: bits.join(" · ") || "",
  };
}

const JOB_NAMES = {
  full_rescan: "Обновление библиотеки",
  scan: "Сканирование",
  embed: "Аудиоэмбеддинги",
  clusters: "Кластеры",
  daily: "Daily Mix",
  album_tips: "Подсказки альбомов",
  mix_pack: "Набор миксов",
};

const JOB_STATES = {
  pending: "В очереди",
  running: "Выполняется",
  done: "Готово",
  failed: "Ошибка",
};

function renderBackgroundJobs(jobs) {
  const list = $("jobs-list");
  const badge = $("jobs-badge");
  if (!list || !badge) return;
  const active = jobs.filter((job) => job.status === "pending" || job.status === "running");
  badge.textContent = active.length ? `${active.length} активн.` : "нет активных";
  list.replaceChildren();
  if (!jobs.length) {
    const empty = document.createElement("p");
    empty.className = "jobs-empty";
    empty.textContent = "Фоновых задач пока нет.";
    list.append(empty);
    return;
  }
  jobs.slice(0, 12).forEach((job) => {
    const progress = jobProgress(job);
    const pct = job.status === "done"
      ? 100
      : Math.max(0, Math.min(100, progress.pct ?? 0));
    const row = document.createElement("article");
    row.className = "job-row";
    row.dataset.status = job.status || "";

    const head = document.createElement("div");
    head.className = "job-row-head";
    const title = document.createElement("strong");
    title.textContent = `${JOB_NAMES[job.kind] || job.kind || "Задача"} #${job.id}`;
    const state = document.createElement("span");
    state.className = "job-state";
    state.textContent = JOB_STATES[job.status] || job.status || "—";
    head.append(title, state);

    const track = document.createElement("div");
    track.className = "job-progress";
    const fill = document.createElement("span");
    fill.style.setProperty("--job-pct", `${pct}%`);
    track.append(fill);

    const meta = document.createElement("div");
    meta.className = "job-row-meta";
    const message = document.createElement("span");
    message.className = "job-message";
    message.textContent = job.error || progress.detail || (job.status === "pending" ? "Ожидает запуска" : "—");
    const percent = document.createElement("span");
    percent.textContent = `${Math.round(pct)}%`;
    meta.append(message, percent);
    row.append(head, track, meta);
    list.append(row);
  });
}

async function refreshBackgroundJobs({ initial = false } = {}) {
  const out = await api("/api/jobs?limit=20");
  const jobs = Array.isArray(out?.jobs) ? out.jobs : [];
  if (!initial) {
    let libraryChanged = false;
    jobs.forEach((job) => {
      const previous = knownJobStatuses.get(job.id);
      if (previous && previous !== job.status && job.status === "done") {
        toast(`${JOB_NAMES[job.kind] || job.kind} завершено`);
        if (["full_rescan", "scan", "embed", "clusters"].includes(job.kind)) {
          libraryChanged = true;
        }
      } else if (previous && previous !== job.status && job.status === "failed") {
        toast(`${JOB_NAMES[job.kind] || job.kind}: ошибка`);
      }
    });
    if (libraryChanged) {
      library = [];
      homeHydrated = false;
      loadLibrary().catch(() => {});
      loadHomeCatalog().catch(() => {});
    }
  }
  jobs.forEach((job) => knownJobStatuses.set(job.id, job.status));
  renderBackgroundJobs(jobs);
  return jobs;
}

function startBackgroundJobsMonitor() {
  clearInterval(backgroundJobsTimer);
  refreshBackgroundJobs({ initial: true }).catch(console.error);
  backgroundJobsTimer = setInterval(() => {
    if (!document.hidden) refreshBackgroundJobs().catch(() => {});
  }, 3000);
}

function queueMusicUpload(fileList) {
  const files = [...fileList];
  if (!files.length) return Promise.resolve();
  const waiting = uploadQueueDepth;
  uploadQueueDepth++;
  if (waiting > 0) {
    toast(`Добавлено в очередь загрузки: ${files.length}`);
  }
  uploadQueue = uploadQueue
    .catch(() => {})
    .then(() => uploadMusicFiles(files))
    .finally(() => {
      uploadQueueDepth = Math.max(0, uploadQueueDepth - 1);
    });
  return uploadQueue;
}

async function uploadMusicFiles(fileList) {
  const all = [...fileList];
  const files = all.filter((f) => uploadSupported(f.name));
  const skippedExt = all.length - files.length;
  if (!files.length) {
    setOpBar({
      state: "error",
      title: "Нет музыки или поддерживаемых архивов",
      detail: skippedExt
        ? `Пропущено ${skippedExt}: нужны аудиофайлы, ZIP, TAR или TAR.GZ.`
        : "Файлы не выбраны.",
      pct: 0,
    });
    return;
  }
  setUploadBusy(true);
  setOpBar({
    state: "run",
    title: "Загрузка на диск",
    detail: `0 из ${files.length}`,
    pct: 0,
  });
  let saved = 0;
  let skipped = skippedExt;
  try {
    for (let i = 0; i < files.length; i += UPLOAD_BATCH) {
      const batch = files.slice(i, i + UPLOAD_BATCH);
      const fd = new FormData();
      batch.forEach((file) => {
        fd.append("file", file);
        fd.append("path", fileRelPath(file));
      });
      const res = await fetch("/api/library/upload", {
        method: "POST",
        credentials: "same-origin",
        headers: csrfHeaders(),
        body: fd,
      });
      if (res.status === 401) {
        showLogin("Нужен вход");
        throw new Error("unauthorized");
      }
      if (!res.ok) {
        let msg = res.statusText;
        try {
          const j = await res.json();
          msg = j.error || msg;
        } catch (_) {}
        throw new Error(msg);
      }
      const out = await res.json();
      saved += Number(out.count || 0);
      skipped += Array.isArray(out.skipped) ? out.skipped.length : 0;
      const done = Math.min(i + batch.length, files.length);
      setOpBar({
        state: "run",
        title: "Загрузка на диск",
        detail: `${done} из ${files.length} · треков сохранено ${saved}${skipped ? ` · пропущено ${skipped}` : ""}`,
        pct: (done / files.length) * 55,
      });
    }
    if (!saved) {
      setOpBar({
        state: "error",
        title: "Ничего не сохранено",
        detail: skipped ? `Пропущено ${skipped} файлов.` : "Сервер не принял файлы.",
        pct: 0,
      });
      return;
    }
    setOpBar({
      state: "run",
      title: "Постановка в очередь",
      detail: `На диске ${saved} файлов. Создаём фоновую задачу…`,
      pct: 95,
    });
    const job = await api("/api/library/rescan", { method: "POST", body: "{}" });
    const id = job.id || job.job_id;
    await refreshBackgroundJobs().catch(() => {});
    setOpBar({
      state: "done",
      title: "Файлы загружены",
      detail: skipped
        ? `Добавлено ${saved}, пропущено ${skipped}. Обработка идёт в задаче #${id || "—"}.`
        : `Добавлено ${saved}. Обработка идёт в задаче #${id || "—"}.`,
      pct: 100,
    });
    toast(`Фоновая задача #${id || "—"} добавлена`);
  } catch (e) {
    setOpBar({
      state: "error",
      title: "Операция прервалась",
      detail: e.message || String(e),
      pct: 0,
    });
  } finally {
    setUploadBusy(false);
    ["upload-file", "upload-files", "upload-folder"].forEach((id) => {
      const el = $(id);
      if (el) el.value = "";
    });
  }
}
function wireUploads() {
  const bind = (btnId, inputId) => {
    const btn = $(btnId);
    const input = $(inputId);
    if (!btn || !input) return;
    btn.onclick = () => input.click();
    input.onchange = () => {
      if (input.files?.length) queueMusicUpload(input.files).catch((e) => {
        setOpBar({ state: "error", title: "Ошибка", detail: e.message || String(e), pct: 0 });
      });
    };
  };
  bind("btn-upload-file", "upload-file");
  bind("btn-upload-files", "upload-files");
  bind("btn-upload-folder", "upload-folder");

  const zone = $("upload-drop");
  const view = $("view-upload");
  if (!zone || !view) return;
  zone.onclick = () => $("upload-files")?.click();
  zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      $("upload-files")?.click();
    }
  });

  let dragDepth = 0;
  const highlight = (on) => zone.classList.toggle("is-drag", on);
  const onDragOver = (e) => {
    if (![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDragEnter = (e) => {
    if (![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    dragDepth++;
    highlight(true);
  };
  const onDragLeave = () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) highlight(false);
  };
  const onDrop = (e) => {
    if (![...e.dataTransfer.types].includes("Files")) return;
    e.preventDefault();
    dragDepth = 0;
    highlight(false);
    filesFromDataTransfer(e.dataTransfer)
      .then((files) => queueMusicUpload(files))
      .catch((err) => setOpBar({ state: "error", title: "Ошибка", detail: err.message || String(err), pct: 0 }));
  };
  [view].forEach((el) => {
    el.addEventListener("dragenter", onDragEnter);
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("dragleave", onDragLeave);
    el.addEventListener("drop", onDrop);
  });
}

async function refreshMixes() {
  const btn = $("btn-refresh-mixes");
  const label = $("refresh-label");
  const status = $("job-status");
  btn.disabled = true;
  btn.classList.add("loading");
  label.textContent = "Собираем…";
  status.hidden = false;
  status.textContent = "Миксы генерируются в фоне";
  try {
    const job = await api("/api/jobs/mix_pack", { method: "POST", body: "{}" });
    const id = job.id || job.job_id;
    toast("Миксы поставлены в очередь");
    clearInterval(jobPollTimer);
    let tries = 0;
    jobPollTimer = setInterval(async () => {
      tries++;
      try {
        if (id) {
          const j = await api(`/api/jobs/${id}`);
          const prog = j.progress || j.result?.progress;
          if (prog?.message) {
            status.textContent = prog.message;
          } else if (prog?.pct != null) {
            status.textContent = `${prog.phase || "job"} ${prog.pct}%`;
          }
          if (j.status === "done") {
            clearInterval(jobPollTimer);
            status.textContent = "Готово";
            toast("Миксы обновлены");
            await Promise.all([loadMixes(), loadSimilarRecs()]);
            setTimeout(() => {
              status.hidden = true;
            }, 1500);
            btn.disabled = false;
            btn.classList.remove("loading");
            label.textContent = "Обновить миксы";
            return;
          }
          if (j.status === "failed") {
            clearInterval(jobPollTimer);
            status.hidden = true;
            btn.disabled = false;
            btn.classList.remove("loading");
            label.textContent = "Обновить миксы";
            toast(j.error || "Не удалось обновить миксы");
            return;
          }
        }
      } catch (e) {
        console.warn("mix job poll failed", e);
      }
      if (tries > 40) {
        clearInterval(jobPollTimer);
        await Promise.all([loadMixes(), loadSimilarRecs()]);
        status.hidden = true;
        btn.disabled = false;
        btn.classList.remove("loading");
        label.textContent = "Обновить миксы";
        toast("Проверь полки — возможно уже готово");
      }
    }, 2000);
  } catch (e) {
    status.hidden = true;
    btn.disabled = false;
    btn.classList.remove("loading");
    label.textContent = "Обновить миксы";
    toast(e.message || String(e));
  }
}

let selectedPlaylistId = null;
let playlistCache = [];
let plAddTimer = null;
let playlistPickTrackId = null;
let playlistPickTrackIds = [];

function isCustomPlaylist(pl) {
  return pl && (pl.type === "manual" || pl.type === "smart" || pl.kind === "user");
}

function playlistKindLabel(pl) {
  if (!pl) return "свой список";
  if (typeof pl === "string") {
    if (pl === "smart") return "собирается сам";
    if (pl === "generated") return "микс";
    return "свой список";
  }
  if (pl.type === "smart") return "собирается сам";
  if (isCustomPlaylist(pl)) return "свой список";
  return "микс";
}

async function addTracksToPlaylist(playlistId, trackIds) {
  const ids = [...new Set((trackIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return toast("Нечего добавить");
  try {
    const data = await api(`/api/playlists/${playlistId}/tracks`, {
      method: "POST",
      body: JSON.stringify({ track_ids: ids, source: "manual" }),
    });
    const added = data.added ?? ids.length;
    const skipped = data.skipped || 0;
    if (added && skipped) toast(`Добавлено ${added}, уже были ${skipped}`);
    else if (added) toast(added === 1 ? "Добавлено в плейлист" : `Добавлено ${added} ${ruTracks(added)}`);
    else toast("Это уже есть в плейлисте");
    if (selectedPlaylistId === Number(playlistId) && $("pl-detail") && !$("pl-detail").hidden) {
      await refreshPlaylistTracks(playlistId);
    }
    loadPlaylists().catch(() => {});
  } catch (e) {
    const msg = e.message || String(e);
    toast(/duplicate/i.test(msg) ? "Эта песня уже в плейлисте" : msg);
  }
}

async function addTrackToPlaylist(playlistId, trackId) {
  return addTracksToPlaylist(playlistId, [trackId]);
}

function closePlaylistPicker() {
  playlistPickTrackId = null;
  playlistPickTrackIds = [];
  const box = $("pl-picker");
  if (box) box.hidden = true;
}

async function pickPlaylistForTracks(trackIds) {
  const ids = [...new Set((trackIds || []).map(Number).filter(Boolean))];
  if (!ids.length) return toast("Нечего добавить");
  playlistPickTrackIds = ids;
  playlistPickTrackId = ids[0];
  if (!playlistCache.length) {
    const data = await api("/api/playlists");
    playlistCache = data.playlists || [];
  }
  const box = $("pl-picker");
  const list = $("pl-picker-list");
  if (!box || !list) return;
  const manuals = playlistCache.filter((p) => isCustomPlaylist(p) && p.type !== "smart");
  list.innerHTML = manuals.length
    ? manuals
        .map(
          (p) =>
            `<button type="button" data-pick-pl="${p.id}">${escapeHtml(p.name)} · ${p.track_count || 0}</button>`
        )
        .join("")
    : '<p class="sub">Пока нет своего плейлиста — создай ниже.</p>';
  list.querySelectorAll("[data-pick-pl]").forEach((btn) => {
    btn.onclick = async () => {
      const id = Number(btn.dataset.pickPl);
      const tracks = playlistPickTrackIds.length ? playlistPickTrackIds : [playlistPickTrackId];
      closePlaylistPicker();
      await addTracksToPlaylist(id, tracks);
    };
  });
  box.hidden = false;
}

async function pickPlaylistForTrack(trackId) {
  return pickPlaylistForTracks([trackId]);
}

async function hideNow(targetType, preset) {
  if (!current?.id) return toast("Сейчас ничего не играет");
  const body = {
    target_type: targetType,
    action: "block",
    scope: preset === "session" ? "session" : "global",
    session_id: sessionId || undefined,
    preset,
    track_id: current.id,
    artist: current.artist,
    album: current.album,
  };
  const data = await api("/api/rules", { method: "POST", body: JSON.stringify(body) });
  toast(targetType === "artist" ? "Артист скрыт" : "Трек скрыт");
  if (data.playback) applyPlayPayload(data.playback);
  loadSimilarRecs().catch(() => {});
  loadMixes().catch(() => {});
  if ($("rules-box")) loadRules().catch(() => {});
}

async function loadContexts() {
  const box = $("contexts-box");
  if (!box) return;
  const data = await api("/api/contexts");
  const items = data.contexts || [];
  const kindLabel = { mood: "настроение", place: "место", activity: "занятие" };
  box.innerHTML = `<header class="panel-head">
      <h3>Настроение</h3>
      <p>Подсказка радио: ночь, дорога, уборка. Можно включить несколько сразу.</p>
    </header>
    <div class="profile-compose">
      <input id="ctx-name" type="text" placeholder="Ночная дорога" aria-label="Название настроения" />
      <select id="ctx-kind" aria-label="Тип">
        <option value="mood">настроение</option>
        <option value="place">место</option>
        <option value="activity">занятие</option>
      </select>
      <button type="button" class="btn" id="btn-ctx-create">Добавить</button>
    </div>
    <div id="ctx-list">${items.map((c) => `
      <div class="collection-item">
        <span>${escapeHtml(c.name)}<small> · ${escapeHtml(kindLabel[c.kind] || c.kind)}</small></span>
        <span class="profile-row-actions">
          <button type="button" class="chip context-chip" data-ctx="${c.context_id}" data-on="1">в радио</button>
          <button type="button" class="chip" data-ctx="${c.context_id}" data-on="0">выкл</button>
          <button type="button" class="chip" data-archive-ctx="${c.context_id}">удалить</button>
        </span>
      </div>`).join("") || "<p class='profile-empty'>Пока пусто — добавь, если хочешь сменить настроение</p>"}</div>`;
  $("btn-ctx-create").onclick = async () => {
    await api("/api/contexts", {
      method: "POST",
      body: JSON.stringify({
        name: $("ctx-name").value,
        kind: $("ctx-kind").value,
        influence: 1,
        learning_enabled: true,
      }),
    });
    toast("Добавлено");
    loadContexts();
  };
  box.querySelectorAll("[data-ctx]").forEach((btn) => {
    btn.onclick = async () => {
      if (!sessionId) return toast("Сначала запусти радио");
      const on = btn.dataset.on === "1";
      await api(`/api/contexts/${btn.dataset.ctx}/${on ? "activate" : "deactivate"}`, {
        method: "POST",
        body: JSON.stringify({ session_id: sessionId }),
      });
      toast(on ? "Включено в радио" : "Выключено");
    };
  });
  box.querySelectorAll("[data-archive-ctx]").forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/contexts/${btn.dataset.archiveCtx}`, { method: "DELETE" });
      loadContexts();
    };
  });
}

async function loadRules() {
  const box = $("rules-box");
  if (!box) return;
  const data = await api("/api/rules?all=1");
  const items = data.rules || [];
  const actionLabel = { block: "скрыто", downrank: "реже", cooldown: "пауза" };
  const targetLabel = { track: "трек", artist: "артист", album: "альбом", genre: "жанр", cluster: "похожее" };
  box.innerHTML = `<header class="panel-head">
      <h3>Скрыто</h3>
      <p>Не попадает в радио, миксы и рекомендации, пока запрет не кончится.</p>
    </header>
    <div class="profile-actions">
      <button type="button" class="btn" id="btn-rule-undo">Вернуть последнее</button>
    </div>
    ${items.map((r) => `
      <div class="collection-item">
        <span>${escapeHtml(actionLabel[r.action] || r.action)} · ${escapeHtml(targetLabel[r.target_type] || r.target_type)} «${escapeHtml(r.target_key)}»</span>
        <button type="button" class="chip" data-archive-rule="${r.rule_id}">вернуть</button>
      </div>`).join("") || "<p class='profile-empty'>Ничего не скрыто</p>"}`;
  $("btn-rule-undo").onclick = async () => {
    await api("/api/rules/undo", { method: "POST", body: "{}" });
    loadRules();
  };
  box.querySelectorAll("[data-archive-rule]").forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/rules/${btn.dataset.archiveRule}`, { method: "DELETE" });
      loadRules();
    };
  });
}

const OFFLINE_CACHE_PREFIX = "musik-offline-v1-";
const OFFLINE_IDENTITY_KEY = "musik_offline_identity_v1";

function offlineSupported() {
  return "caches" in window && "serviceWorker" in navigator && window.isSecureContext;
}

function offlineScope() {
  const user = account?.user?.id || "single";
  const profile = account?.active_profile?.id || "default";
  return encodeURIComponent(`${user}_${profile}`);
}

function offlineManifestKey() {
  return `/__musik_offline/${offlineScope()}/manifest`;
}

function offlineAudioKey(trackId) {
  return `/__musik_offline/${offlineScope()}/audio/${Number(trackId)}`;
}

async function offlineCache() {
  if (!offlineSupported()) throw new Error("Офлайн-загрузка доступна через HTTPS или localhost.");
  return caches.open(OFFLINE_CACHE_PREFIX + offlineScope());
}

async function readOfflineManifest() {
  if (!offlineSupported()) return { playlists: {}, trackBytes: {} };
  const response = await (await offlineCache()).match(offlineManifestKey());
  if (!response) return { playlists: {}, trackBytes: {} };
  try {
    const data = await response.json();
    return { playlists: data?.playlists || {}, trackBytes: data?.trackBytes || {} };
  } catch (_) {
    return { playlists: {}, trackBytes: {} };
  }
}

async function writeOfflineManifest(manifest) {
  const cache = await offlineCache();
  await cache.put(offlineManifestKey(), new Response(JSON.stringify(manifest), { headers: { "Content-Type": "application/json" } }));
}

function formatOfflineBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 ** 2)).toFixed(1)} МБ`;
  return `${(bytes / (1024 ** 3)).toFixed(2)} ГБ`;
}

async function offlineStorageText(manifest) {
  const bytes = Object.values(manifest.trackBytes || {}).reduce((sum, size) => sum + (Number(size) || 0), 0);
  const estimate = await navigator.storage?.estimate?.().catch(() => null);
  return estimate?.quota
    ? `Сохранено ${formatOfflineBytes(bytes)} · доступно около ${formatOfflineBytes(Math.max(0, estimate.quota - (estimate.usage || 0)))}`
    : `Сохранено ${formatOfflineBytes(bytes)} на этом устройстве`;
}

async function downloadPlaylistOffline(id, button) {
  if (offlineDownload) {
    if (offlineDownload.id === Number(id)) offlineDownload.controller.abort();
    else toast("Дождись завершения текущей загрузки");
    return;
  }
  if (!offlineSupported()) return toast("Офлайн-загрузка доступна через HTTPS или localhost");
  if (offlineMode || !navigator.onLine) return toast("Для загрузки нужна сеть");
  const controller = new AbortController();
  offlineDownload = { id: Number(id), controller };
  const originalLabel = button?.textContent || "Скачать для офлайна";
  const added = [];
  try {
    const pl = await api(`/api/playlists/${id}`, { signal: controller.signal });
    const tracks = (pl.tracks || []).filter((track) => Number(track.track_id) > 0);
    if (!tracks.length) throw new Error("В плейлисте нет доступных треков");
    const cache = await offlineCache();
    const manifest = await readOfflineManifest();
    const unique = [...new Set(tracks.map((track) => Number(track.track_id)))];
    const lyrics = { ...(manifest.playlists[id]?.lyrics || {}) };
    for (let index = 0; index < unique.length; index++) {
      if (controller.signal.aborted) throw new DOMException("Загрузка отменена", "AbortError");
      const trackId = unique[index];
      if (button) button.textContent = `Отменить · ${index + 1}/${unique.length}`;
      if (!(await cache.match(offlineAudioKey(trackId)))) {
        const response = await fetch(`/api/stream/${trackId}?q=mp3`, { credentials: "same-origin", signal: controller.signal });
        if (!response.ok || !response.headers.get("Content-Type")?.startsWith("audio/")) {
          throw new Error(`Не удалось загрузить трек ${trackId}`);
        }
        manifest.trackBytes[trackId] = Number(response.headers.get("Content-Length")) || 0;
        await cache.put(offlineAudioKey(trackId), response);
        added.push(trackId);
      }
      if (!lyrics[trackId]) {
        try {
          const text = await api(`/api/tracks/${trackId}/lyrics`, { signal: controller.signal });
          if (text?.plain_lyrics || text?.synced_lyrics) lyrics[trackId] = text;
        } catch (error) {
          if (controller.signal.aborted) throw error;
        }
      }
    }
    manifest.playlists[id] = {
      id: Number(id), name: pl.name, type: pl.type, track_count: tracks.length,
      tracks, lyrics, savedAt: new Date().toISOString(),
    };
    await writeOfflineManifest(manifest);
    const used = new Set(Object.values(manifest.playlists).flatMap((saved) => saved.tracks.map((track) => Number(track.track_id))));
    for (const trackId of Object.keys(manifest.trackBytes)) {
      if (used.has(Number(trackId))) continue;
      await cache.delete(offlineAudioKey(trackId));
      delete manifest.trackBytes[trackId];
    }
    await writeOfflineManifest(manifest);
    toast(`«${pl.name}» доступен без сети`);
    await loadPlaylists();
    if (selectedPlaylistId === Number(id) && !offlineMode) {
      openPlaylist(id).catch((error) => console.warn("playlist detail refresh", error));
    }
  } catch (error) {
    const manifest = await readOfflineManifest();
    const used = new Set(Object.values(manifest.playlists).flatMap((pl) => pl.tracks.map((track) => Number(track.track_id))));
    const cache = await offlineCache();
    await Promise.all(added.filter((trackId) => !used.has(trackId)).map((trackId) => cache.delete(offlineAudioKey(trackId))));
    toast(error.name === "AbortError" ? "Загрузка отменена" : `Не удалось сохранить плейлист: ${error.message || error}`);
  } finally {
    offlineDownload = null;
    if (button) button.textContent = originalLabel;
  }
}

async function discardPlaylistOffline(id) {
  const manifest = await readOfflineManifest();
  const saved = manifest.playlists[id];
  if (!saved) return false;
  delete manifest.playlists[id];
  const used = new Set(Object.values(manifest.playlists).flatMap((pl) => pl.tracks.map((track) => Number(track.track_id))));
  const cache = await offlineCache();
  for (const track of saved.tracks) {
    const trackId = Number(track.track_id);
    if (used.has(trackId)) continue;
    await cache.delete(offlineAudioKey(trackId));
    delete manifest.trackBytes[trackId];
  }
  await writeOfflineManifest(manifest);
  if (offlineActive && offlinePlaylistId === Number(id)) {
    offlinePlayGeneration++;
    $("audio")?.pause();
    offlineActive = false;
    offlineQueue = [];
    $("audio")?.removeAttribute("src");
    $("audio")?.load();
    if (offlineObjectURL) URL.revokeObjectURL(offlineObjectURL);
    offlineObjectURL = "";
  }
  return true;
}

async function removePlaylistOffline(id) {
  const saved = (await readOfflineManifest()).playlists[id];
  if (!saved) return;
  if (!confirm(`Удалить загрузку «${saved.name}» с этого устройства? Сам плейлист останется.`)) return;
  await discardPlaylistOffline(id);
  toast("Загрузка удалена, плейлист сохранён");
  await loadPlaylists();
  if (selectedPlaylistId === Number(id)) {
    if (offlineMode) $("pl-detail").hidden = true;
    else await openPlaylist(id);
  }
}

async function playOfflineTrack(index) {
  const generation = ++offlinePlayGeneration;
  const track = offlineQueue[index];
  if (!track) {
    $("audio")?.pause();
    setPlayIcon(false);
    return toast("Конец плейлиста");
  }
  const response = await (await offlineCache()).match(offlineAudioKey(track.track_id));
  if (!response) throw new Error("Трек не сохранён на этом устройстве");
  const url = URL.createObjectURL(await response.blob());
  if (generation !== offlinePlayGeneration || !offlineActive) {
    URL.revokeObjectURL(url);
    return;
  }
  const previous = offlineObjectURL;
  offlineObjectURL = url;
  offlineIndex = index;
  $("audio").dataset.trackId = "";
  renderNow({ id: Number(track.track_id), title: track.title, artist: track.artist, album: track.album, duration: track.duration, stream: url }, { announce: false });
  renderPlaylist(offlineQueue.map((item) => ({ id: Number(item.track_id), title: item.title, artist: item.artist, duration: item.duration })), index);
  $("playlist").hidden = false;
  $("queue").hidden = true;
  if (previous) URL.revokeObjectURL(previous);
}

async function startOfflinePlaylist(id, startIndex = 0) {
  const saved = (await readOfflineManifest()).playlists[id];
  if (!saved?.tracks?.length) throw new Error("Плейлист не загружен на это устройство");
  offlineQueue = saved.tracks;
  offlineLyrics = saved.lyrics || {};
  offlinePlaylistId = Number(id);
  offlineActive = true;
  fixedMode = true;
  setSession(null);
  $("mode-label").textContent = `${saved.name} · офлайн`;
  await playOfflineTrack(Math.min(Math.max(0, startIndex), offlineQueue.length - 1));
  setView("player");
}

async function openOfflinePlaylist(id) {
  const saved = (await readOfflineManifest()).playlists[id];
  if (!saved) throw new Error("Плейлист не найден на устройстве");
  selectedPlaylistId = Number(id);
  const box = $("pl-detail");
  box.hidden = false;
  box.innerHTML = `<div class="pl-detail-head"><div>
    <button type="button" class="text-link" id="btn-pl-back">← ко всем</button>
    <h2>${escapeHtml(saved.name)}</h2>
    <p class="sub">${saved.tracks.length} ${ruTracks(saved.tracks.length)} · сохранён на устройстве</p>
  </div><div class="form-row"><button type="button" class="btn primary" id="btn-pl-play-here">Играть офлайн</button>
    <button type="button" class="btn quiet" id="btn-pl-remove-offline">Удалить загрузку</button></div></div>
    <div id="pl-now-list">${saved.tracks.map((track, index) => `<div class="pl-track"><span class="sub">${index + 1}</span>
      <button type="button" class="linkish" data-offline-item="${index}">${escapeHtml(track.artist || "")} — ${escapeHtml(track.title || "")}</button>
      <span class="sub">${fmtTime(track.duration || 0)}</span></div>`).join("")}</div>`;
  $("btn-pl-back").onclick = () => { box.hidden = true; selectedPlaylistId = null; };
  $("btn-pl-play-here").onclick = () => startOfflinePlaylist(id).catch((error) => toast(error.message));
  $("btn-pl-remove-offline").onclick = () => removePlaylistOffline(id).catch((error) => toast(error.message));
  box.querySelectorAll("[data-offline-item]").forEach((button) => {
    button.onclick = () => startOfflinePlaylist(id, Number(button.dataset.offlineItem)).catch((error) => toast(error.message));
  });
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadPlaylists() {
  const host = $("pl-list");
  if (!host) return;
  const saved = await readOfflineManifest();
  let storage = $("pl-offline-storage");
  if (!storage) {
    storage = document.createElement("p");
    storage.id = "pl-offline-storage";
    storage.className = "sub pl-offline-storage";
    host.before(storage);
  }
  if (storage) storage.textContent = offlineSupported() ? await offlineStorageText(saved) : "Офлайн-загрузка доступна через HTTPS или localhost";
  try {
    if (offlineMode && !navigator.onLine) throw new TypeError("offline");
    const data = await api("/api/playlists");
    playlistCache = data.playlists || [];
    offlineMode = false;
  } catch (e) {
    if (!(e instanceof TypeError) && navigator.onLine && !offlineMode) {
      host.innerHTML = `<p class="sub">Не удалось загрузить плейлисты: ${escapeHtml(e.message || String(e))}</p>`;
      return;
    }
    offlineMode = true;
    playlistCache = Object.values(saved.playlists).map((pl) => ({ ...pl, track_count: pl.tracks.length }));
  }
  document.body.classList.toggle("offline-mode", offlineMode);
  if (!playlistCache.length) {
    host.innerHTML = offlineMode
      ? '<p class="sub">На этом устройстве нет загруженных плейлистов. Подключись к сети и скачай нужный плейлист.</p>'
      : '<p class="sub">Пока пусто. Создай сверху или нажми «Из библиотеки».</p>';
    return;
  }
  host.innerHTML = playlistCache
    .map(
      (p) => `
    <article class="pl-card" data-open-pl="${p.id}">
      <strong>${escapeHtml(p.name)}</strong>
      <div class="pl-meta">${p.track_count || 0} ${ruTracks(p.track_count || 0)} · ${playlistKindLabel(p)}${saved.playlists[p.id] ? " · загружено" : ""}</div>
      <div class="pl-card-actions">
        ${offlineMode ? "" : `<button type="button" class="tiny" data-del-pl="${p.id}">убрать</button>`}
        <button type="button" class="pl-card-play" data-play-pl="${p.id}" title="Играть">играть</button>
      </div>
    </article>`
    )
    .join("");
  host.querySelectorAll("[data-open-pl]").forEach((card) => {
    card.onclick = (e) => {
      if (e.target.closest("[data-play-pl], [data-del-pl]")) return;
      openPlaylist(Number(card.dataset.openPl)).catch((err) => toast(err.message || String(err)));
    };
  });
  host.querySelectorAll("[data-play-pl]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      (offlineMode
        ? startOfflinePlaylist(Number(b.dataset.playPl))
        : api(`/api/playlists/${b.dataset.playPl}/play`, { method: "POST", body: "{}" })
        .then((data) => {
          applyPlayPayload(data);
          setView("player");
        }))
        .catch((err) => toast(err.message || String(err)));
    };
  });
  host.querySelectorAll("[data-del-pl]").forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const id = Number(b.dataset.delPl);
      const pl = playlistCache.find((p) => p.id === id);
      deletePlaylist(id, pl?.name || "плейлист").catch((err) => toast(err.message || String(err)));
    };
  });
}

async function deletePlaylist(id, name) {
  if (!confirm(`Удалить плейлист «${name}»?`)) return;
  await api(`/api/playlists/${id}?hard=1`, { method: "DELETE" });
  await discardPlaylistOffline(id);
  if (selectedPlaylistId === Number(id)) {
    const box = $("pl-detail");
    if (box) box.hidden = true;
    selectedPlaylistId = null;
  }
  toast("Плейлист убран");
  await loadPlaylists();
}

function ruTracks(n) {
  const abs = Math.abs(n) % 100;
  const d = abs % 10;
  if (abs > 10 && abs < 20) return "песен";
  if (d === 1) return "песня";
  if (d >= 2 && d <= 4) return "песни";
  return "песен";
}

function playlistTrackHTML(tracks, canEdit) {
  if (!tracks.length) {
    return '<p class="sub">Пусто. Ниже — вся библиотека: треки, артисты и альбомы. Нажми, чтобы добавить.</p>';
  }
  return tracks
    .map(
      (t, i) => `
      <div class="pl-track">
        <span class="sub">${i + 1}</span>
        <button type="button" class="linkish" data-play-item="${t.track_id || ""}">${escapeHtml(t.artist || t.unresolved_artist || "")} — ${escapeHtml(t.title || t.unresolved_title || "не найден")}</button>
        <span class="sub">${fmtTime(t.duration || 0)}</span>
        ${canEdit && (t.item_id || t.track_id) ? `<button type="button" class="tiny" data-del-item="${escapeHtml(t.item_id || String(t.track_id))}">убрать</button>` : "<span></span>"}
      </div>`
    )
    .join("");
}

function bindPlaylistTrackRows(box, playlistId) {
  box.querySelectorAll("[data-play-item]").forEach((btn) => {
    btn.onclick = () => {
      const tid = Number(btn.dataset.playItem);
      if (!tid) return;
      playFixed({ track_id: tid, name: btn.textContent }).catch((e) => toast(e.message || String(e)));
    };
  });
  box.querySelectorAll("[data-del-item]").forEach((b) => {
    b.onclick = async () => {
      await api(`/api/playlists/${playlistId}/tracks/${encodeURIComponent(b.dataset.delItem)}`, { method: "DELETE" });
      refreshPlaylistTracks(playlistId);
    };
  });
}

async function refreshPlaylistTracks(id) {
  const pl = await api(`/api/playlists/${id}`);
  const tracks = pl.tracks || [];
  const canEdit = isCustomPlaylist(pl);
  const count = $("pl-count");
  if (count) count.textContent = `${tracks.length} ${ruTracks(tracks.length)} · ${playlistKindLabel(pl)}`;
  const host = $("pl-now-list");
  if (host) {
    host.innerHTML = playlistTrackHTML(tracks, canEdit);
    bindPlaylistTrackRows(host, id);
  }
}

function renderPlaylistBrowser(playlistId) {
  const q = ($("pl-add-q")?.value || "").trim().toLowerCase();
  const ul = $("pl-add-list");
  const grid = $("pl-add-grid");
  if (!ul || !grid) return;
  const { artists, albums } = groupCatalog(library);

  document.querySelectorAll("#pl-add-tabs .seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.plTab === plAddTab);
  });

  if (plAddTab === "tracks" || plAddTab === "favorites") {
    ul.hidden = false;
    grid.hidden = true;
    grid.innerHTML = "";
    ul.innerHTML = "";
    const source = plAddTab === "favorites" ? library.filter((t) => favoriteIds.has(t.id)) : library;
    const rows = sortTracks(
      source.filter((t) => !q || `${t.artist} ${t.title} ${t.album}`.toLowerCase().includes(q)),
      plAddSort
    ).slice(0, 400);
    if (!rows.length) {
      ul.innerHTML = `<li class="sub" style="padding:.8rem 0">${q ? "Ничего не нашлось" : "Пусто"}</li>`;
      return;
    }
    rows.forEach((t) => {
      const li = document.createElement("li");
      li.className = "track-row";
      li.innerHTML = `
        <button type="button" class="linkish">${escapeHtml(t.artist || "")} — ${escapeHtml(t.title || "")}</button>
        <span class="dur">${fmtTime(t.duration || 0)}</span>
        <span class="row-actions"><button type="button" class="tiny">добавить</button></span>`;
      const add = () => addTrackToPlaylist(playlistId, t.id);
      li.querySelector(".linkish").onclick = add;
      li.querySelector(".tiny").onclick = add;
      ul.appendChild(li);
    });
    return;
  }

  ul.hidden = true;
  ul.innerHTML = "";
  grid.hidden = false;
  grid.innerHTML = "";

  if (plAddTab === "artists") {
    sortArtists(
      artists.filter((a) => !q || a.artist.toLowerCase().includes(q)),
      plAddSort
    ).forEach((a) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lib-tile artist";
      btn.innerHTML = `
        ${tileArtHTML(a.cover, a.artist)}
        <strong>${escapeHtml(a.artist)}</strong>
        <span>${a.tracks} ${ruTracks(a.tracks)}</span>
        <div class="mix-meta">добавить всё</div>`;
      btn.onclick = () =>
        addTracksToPlaylist(
          playlistId,
          tracksOfArtist(a.artist).map((t) => t.id)
        );
      grid.appendChild(btn);
    });
    return;
  }

  sortAlbums(
    albums.filter((al) => !q || `${al.artist} ${al.album}`.toLowerCase().includes(q)),
    plAddSort
  ).forEach((al) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lib-tile";
    btn.innerHTML = `
      ${tileArtHTML(al.cover, al.album)}
      <strong>${escapeHtml(al.album)}</strong>
      <span>${escapeHtml(al.artist)}</span>
      <div class="mix-meta">добавить ${al.tracks} ${ruTracks(al.tracks)}</div>`;
    btn.onclick = () =>
      addTracksToPlaylist(
        playlistId,
        tracksOfAlbum(al.artist, al.album).map((t) => t.id)
      );
    grid.appendChild(btn);
  });
}

async function openPlaylist(id) {
  if (offlineMode) return openOfflinePlaylist(id);
  selectedPlaylistId = Number(id);
  const pl = await api(`/api/playlists/${id}`);
  const savedOffline = (await readOfflineManifest()).playlists[id];
  const box = $("pl-detail");
  box.hidden = false;
  const tracks = pl.tracks || [];
  const canEdit = isCustomPlaylist(pl);
  box.innerHTML = `
    <div class="pl-detail-head">
      <div>
        <button type="button" class="text-link" id="btn-pl-back">← ко всем</button>
        <h2 style="margin:.25rem 0 0">${escapeHtml(pl.name)}</h2>
        <p class="sub" id="pl-count">${tracks.length} ${ruTracks(tracks.length)} · ${playlistKindLabel(pl)}</p>
      </div>
      <div class="form-row" style="margin:0">
        <button type="button" class="btn primary" id="btn-pl-play-here">Играть</button>
        <button type="button" class="btn" id="btn-pl-radio">Радио отсюда</button>
        <button type="button" class="btn" id="btn-pl-download">${savedOffline ? "Обновить список" : "Скачать для офлайна"}</button>
        ${savedOffline ? `<button type="button" class="btn quiet" id="btn-pl-remove-offline">Удалить загрузку</button>` : ""}
        ${canEdit ? `<button type="button" class="btn quiet" id="btn-pl-del">Убрать плейлист</button>` : ""}
      </div>
    </div>
    <p class="sub" id="pl-offline-status">${savedOffline ? "Сохранён на этом устройстве" : "Скачай плейлист, чтобы слушать без сети"}</p>
    <div id="pl-now-list">${playlistTrackHTML(tracks, canEdit)}</div>
    ${
      canEdit
        ? `<div class="pl-browser">
      <h3>Добавить из библиотеки</h3>
      <div class="seg" id="pl-add-tabs" role="tablist">
        <button type="button" class="seg-btn active" data-pl-tab="tracks">Треки</button>
        <button type="button" class="seg-btn" data-pl-tab="artists">Артисты</button>
        <button type="button" class="seg-btn" data-pl-tab="albums">Альбомы</button>
        <button type="button" class="seg-btn" data-pl-tab="favorites">Избранное</button>
      </div>
      <div class="lib-tools">
        <input id="pl-add-q" type="search" placeholder="Поиск…" autocomplete="off" />
        <select id="pl-add-sort" aria-label="Сортировка"></select>
      </div>
      <ul id="pl-add-list" class="track-list"></ul>
      <div id="pl-add-grid" class="lib-grid" hidden></div>
      <div class="form-row">
        <button type="button" class="btn" id="btn-pl-now">Добавить то, что играет</button>
        <button type="button" class="btn" id="btn-pl-queue">Добавить очередь радио</button>
      </div>
    </div>`
        : ""
    }
    <div class="form-row">
      <button type="button" class="btn quiet" id="btn-pl-dup">Копия</button>
      <button type="button" class="btn quiet" id="btn-pl-export">Скачать</button>
    </div>`;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
  $("btn-pl-back").onclick = () => {
    box.hidden = true;
    selectedPlaylistId = null;
  };
  $("btn-pl-play-here").onclick = async () => {
    const data = await api(`/api/playlists/${id}/play`, { method: "POST", body: "{}" });
    applyPlayPayload(data);
    setView("player");
  };
  $("btn-pl-radio").onclick = async () => {
    const data = await api(`/api/playlists/${id}/radio`, { method: "POST", body: "{}" });
    applyPlayPayload(data);
    setView("player");
  };
  $("btn-pl-download").onclick = () => downloadPlaylistOffline(id, $("btn-pl-download")).catch((error) => toast(error.message || String(error)));
  const removeOffline = $("btn-pl-remove-offline");
  if (removeOffline) removeOffline.onclick = () => removePlaylistOffline(id).catch((error) => toast(error.message || String(error)));
  bindPlaylistTrackRows($("pl-now-list") || box, id);
  const addQ = $("pl-add-q");
  if (addQ) {
    await ensureLibrary().catch(() => {});
    plAddSort = fillSortSelect($("pl-add-sort"), plAddTab, plAddSort);
    renderPlaylistBrowser(id);
    addQ.oninput = () => {
      clearTimeout(plAddTimer);
      plAddTimer = setTimeout(() => renderPlaylistBrowser(id), 80);
    };
    $("pl-add-sort").onchange = () => {
      plAddSort = $("pl-add-sort").value;
      renderPlaylistBrowser(id);
    };
    $("pl-add-tabs").querySelectorAll("[data-pl-tab]").forEach((btn) => {
      btn.onclick = () => {
        plAddTab = btn.dataset.plTab;
        plAddSort = fillSortSelect($("pl-add-sort"), plAddTab, plAddSort);
        addQ.placeholder =
          plAddTab === "artists" ? "Поиск артиста…" : plAddTab === "albums" ? "Поиск альбома…" : "Артист, трек, альбом…";
        renderPlaylistBrowser(id);
      };
    });
  }
  const addNow = $("btn-pl-now");
  if (addNow) {
    addNow.onclick = () => {
      if (!current?.id) return toast("Сейчас ничего не играет");
      addTrackToPlaylist(id, current.id);
    };
  }
  const addQueue = $("btn-pl-queue");
  if (addQueue) {
    addQueue.onclick = async () => {
      if (!sessionId) return toast("Сначала запусти радио");
      await api(`/api/playlists/${id}/from-queue`, { method: "POST", body: JSON.stringify({ session_id: sessionId }) });
      toast("Очередь добавлена");
      openPlaylist(id);
    };
  }
  $("btn-pl-dup").onclick = async () => {
    const copy = await api(`/api/playlists/${id}/duplicate`, { method: "POST", body: "{}" });
    toast("Сделана копия");
    await loadPlaylists();
    if (copy?.id) openPlaylist(copy.id);
  };
  $("btn-pl-export").onclick = () => {
    window.location.href = `/api/playlists/${id}/export`;
  };
  const delBtn = $("btn-pl-del");
  if (delBtn) {
    delBtn.onclick = () => deletePlaylist(id, pl.name).catch((e) => toast(e.message || String(e)));
  }
}

const SMART_PRESETS = {
  often: {
    name: "Часто слушаю",
    rule: {
      schema_version: 1,
      limit: 100,
      sort: "plays_desc",
      all: [{ field: "plays", op: "gte", value: 3 }],
    },
  },
  forgotten: {
    name: "Забытое",
    rule: {
      schema_version: 1,
      limit: 100,
      sort: "last_played",
      all: [
        { field: "last_played", op: "older_than_days", value: 60 },
        { field: "plays", op: "gte", value: 1 },
      ],
    },
  },
};

async function openSmartPreset(key) {
  const preset = SMART_PRESETS[key];
  if (!preset) return;
  await loadPlaylists();
  const existing = (playlistCache || []).find((p) => p.type === "smart" && p.name === preset.name);
  if (existing) {
    await openPlaylist(existing.id);
    return;
  }
  const pl = await api("/api/playlists", {
    method: "POST",
    body: JSON.stringify({
      name: preset.name,
      type: "smart",
      kind: "user",
      rule_json: JSON.stringify(preset.rule),
    }),
  });
  toast(preset.name);
  await loadPlaylists();
  if (pl?.id) await openPlaylist(pl.id);
}

async function createEmptyPlaylist() {
  const name = ($("pl-name").value || "").trim();
  if (!name) return toast("Напиши название");
  const pl = await api("/api/playlists", {
    method: "POST",
    body: JSON.stringify({ name, type: "manual", kind: "user" }),
  });
  $("pl-name").value = "";
  const pending = playlistPickTrackIds.length
    ? playlistPickTrackIds.slice()
    : playlistPickTrackId
      ? [playlistPickTrackId]
      : [];
  playlistPickTrackId = null;
  playlistPickTrackIds = [];
  toast("Готово — добавь песни из библиотеки ниже");
  await loadPlaylists();
  if (pl?.id) {
    await openPlaylist(pl.id);
    if (pending.length) await addTracksToPlaylist(pl.id, pending);
  }
}

async function startFromLibrary() {
  let name = ($("pl-name").value || "").trim();
  if (!name) name = "Из библиотеки";
  const pl = await api("/api/playlists", {
    method: "POST",
    body: JSON.stringify({ name, type: "manual", kind: "user" }),
  });
  $("pl-name").value = "";
  toast("Открыл библиотеку — жми трек, артиста или альбом");
  await loadPlaylists();
  if (pl?.id) {
    plAddTab = "tracks";
    await openPlaylist(pl.id);
    $("pl-add-q")?.focus();
  }
}
