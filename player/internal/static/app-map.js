// Library map (Mozgolika "Карта"): the worker job library_map lays the CLAP
// embeddings out with UMAP into [0,1]² and adds mood labels and sound
// neighbours. Everything else is data the player already keeps per profile:
// plays and k-means clusters from /api/library, favourites, and listened
// transitions (sent with the map). The view is a scale plus a pan in CSS px.
const MAP_PLAY_LIMIT = 500;
const MAP_REFRESH_MS = 120000;
const MAP_LAYERS_KEY = "musik_map_layers";
const MAP_PANEL_KEY = "musik_map_panel_collapsed";
const MAP_LAYERS = [
  ["similar", "Связи звучания"],
  ["transitions", "Мои переходы"],
  ["favorites", "Любимое"],
  ["focus", "Подсветка узла"],
  ["artists", "Цепочки артистов"],
  ["islands", "Подписи островов"],
];
const MAP_LAYERS_DEFAULT = {
  similar: true,
  transitions: true,
  favorites: true,
  focus: true,
  artists: false,
  islands: false,
  heat: false,
};
const MAP_TASTE_KEY = "musik_map_taste";
const MAP_TASTE_DEFAULT = {
  mode: "global",
  colorBy: "mood",
  sizeBy: "plays",
  taste: "all",
  density: 55,
};
// Denser than this many points on screen, neighbour lines are only noise.
const MAP_SIMILAR_MAX = 20000;
// Transitions drawn at once: the strongest of those touching the screen.
const MAP_TRANSITIONS_SHOWN = 250;
const MAP_COVER_START = 1.5;
const MAP_COVER_END = 8;
const MAP_COVER_CACHE_LIMIT = 256;
const MAP_PAN_PAD = 160;
const libMap = {
  data: null,
  loading: null,
  loadedAt: 0,
  genre: -1,
  lasso: false,
  path: null,
  selected: null,
  zones: [],
  lassoSubtract: false,
  focus: -1,
  focusNbrs: null,
  view: { s: 1, tx: 0, ty: 0 },
  w: 0,
  h: 0,
  dpr: 1,
  dirty: true,
  raf: 0,
  idle: 0,
  atmosphereAt: 0,
  panBase: null,
  pointers: new Map(),
  gesture: null,
  wired: false,
  layers: loadMapLayers(),
  taste: loadMapTaste(),
  localSet: null,
  labelItems: [],
  sprite: null,
  covers: new Map(),
  coverProgress: 0,
  coverTime: 0,
  coverAnimating: false,
  tastePos: null,
  tasteTarget: null,
  tasteTrail: [],
  tasteMoving: false,
};

function loadMapLayers() {
  try {
    const saved = JSON.parse(localStorage.getItem(MAP_LAYERS_KEY) || "null");
    if (saved && typeof saved === "object") return { ...MAP_LAYERS_DEFAULT, ...saved };
  } catch {
    // Storage may be blocked; defaults are fine.
  }
  return { ...MAP_LAYERS_DEFAULT };
}

function saveMapLayers() {
  try {
    localStorage.setItem(MAP_LAYERS_KEY, JSON.stringify(libMap.layers));
  } catch {
    // Not remembered, still applied.
  }
}

function loadMapTaste() {
  try {
    const saved = JSON.parse(localStorage.getItem(MAP_TASTE_KEY) || "null");
    if (saved && typeof saved === "object") return { ...MAP_TASTE_DEFAULT, ...saved };
  } catch {}
  return { ...MAP_TASTE_DEFAULT };
}

function saveMapTaste() {
  try {
    localStorage.setItem(MAP_TASTE_KEY, JSON.stringify(libMap.taste));
  } catch {}
}

function setMapPanelCollapsed(collapsed, persist = true) {
  const panel = $("map-panel");
  const toggle = $("map-panel-toggle");
  if (!panel || !toggle) return;
  panel.classList.toggle("is-collapsed", collapsed);
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.setAttribute("aria-label", collapsed ? "Развернуть настройки графа" : "Свернуть настройки графа");
  toggle.title = collapsed ? "Развернуть настройки графа" : "Свернуть настройки графа";
  toggle.textContent = collapsed ? "›" : "‹";
  if (persist) {
    try { localStorage.setItem(MAP_PANEL_KEY, collapsed ? "1" : "0"); } catch {}
  }
}

function syncMapTasteControls() {
  const t = libMap.taste;
  const set = (id, value) => { const el = $(id); if (el) el.value = value; };
  set("map-mode", t.mode);
  set("map-color-by", t.colorBy);
  set("map-size-by", t.sizeBy);
  set("map-taste", t.taste);
  const density = $("map-density");
  if (density) density.value = String(t.density);
  syncMapDensitySeg();
}

function mapDensityHint(density) {
  if (density <= 25) return "Мало линий: только самые близкие по звучанию соседи.";
  if (density <= 70) return "Обычный граф: у каждого трека несколько похожих связей.";
  return "Много линий: почти все ближайшие соседи — граф гуще.";
}

function syncMapDensitySeg() {
  const density = Number(libMap.taste.density) || 55;
  const nearest = [15, 55, 90].reduce((a, b) => Math.abs(b - density) < Math.abs(a - density) ? b : a);
  document.querySelectorAll("#map-density-seg .map-seg-btn").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.density) === nearest));
  });
  const hint = $("map-density-hint");
  if (hint) hint.textContent = mapDensityHint(density);
}

function drawMapAtmosphere(t) {
  const canvas = $("map-bg");
  if (!canvas || !libMap.w) return;
  const ctx = canvas.getContext("2d");
  const col = mapColors();
  const { w, h, dpr } = libMap;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, w, h);

  const time = (t || performance.now()) * 0.00004;
  const blobs = [
    { x: 0.22 + Math.sin(time) * 0.04, y: 0.28 + Math.cos(time * 0.8) * 0.03, r: 0.42, c: col.accent, a: 0.14 },
    { x: 0.78 + Math.cos(time * 0.7) * 0.05, y: 0.62 + Math.sin(time * 0.9) * 0.04, r: 0.38, c: col.accent2, a: 0.12 },
    { x: 0.52 + Math.sin(time * 1.1) * 0.03, y: 0.82 + Math.cos(time) * 0.02, r: 0.34, c: col.fg, a: 0.05 },
    { x: 0.12 + Math.cos(time * 0.5) * 0.02, y: 0.78, r: 0.28, c: col.accent2, a: 0.07 },
  ];
  for (const b of blobs) {
    const x = b.x * w, y = b.y * h, R = b.r * Math.max(w, h);
    const g = ctx.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, b.c);
    g.addColorStop(1, "transparent");
    ctx.globalAlpha = b.a;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine drifting dust — constellation feel.
  ctx.fillStyle = col.fg;
  const seed = Math.floor(time * 20);
  for (let i = 0; i < 90; i++) {
    const px = ((i * 97 + seed * 3) % 1000) / 1000 * w;
    const py = ((i * 57 + seed * 5) % 1000) / 1000 * h;
    ctx.globalAlpha = 0.035 + (i % 5) * 0.01;
    ctx.beginPath();
    ctx.arc(px, py, i % 4 === 0 ? 1.4 : 0.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft vignette so the graph sinks into the page.
  const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.72);
  vig.addColorStop(0, "transparent");
  vig.addColorStop(1, col.bg);
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
}

async function loadMapExplore() {
  try {
    const p = await api("/api/profile");
    const lo = Number(p.explore_lo ?? 0.1);
    const hi = Number(p.explore_hi ?? 0.4);
    const mid = Math.round(((lo + hi) / 2) * 100);
    const el = $("map-explore");
    if (el) el.value = String(Math.max(5, Math.min(70, mid)));
    updateMapExploreLabels();
  } catch {}
}

function updateMapExploreLabels() {
  const el = $("map-explore");
  if (!el) return;
  const v = Number(el.value) || 25;
  const val = $("map-explore-val");
  if (val) val.textContent = `${v}%`;
  const hint = $("map-explore-hint");
  if (hint) {
    hint.textContent = v < 20
      ? "Радио держится ближе к уже знакомому"
      : v < 40
        ? "Смесь знакомого и немного нового"
        : "Радио чаще уходит в незнакомое";
  }
}

async function saveMapExplore() {
  const el = $("map-explore");
  if (!el) return;
  const mid = (Number(el.value) || 25) / 100;
  const lo = Math.max(0, Math.min(0.6, +(mid * 0.7).toFixed(2)));
  const hi = Math.max(0.1, Math.min(0.8, +(mid * 1.35).toFixed(2)));
  const data = await api("/api/profile/explore", {
    method: "PUT",
    body: JSON.stringify({ explore_lo: lo, explore_hi: Math.max(hi, lo + 0.05) }),
  });
  const next = Math.round((((data.explore_lo || lo) + (data.explore_hi || hi)) / 2) * 100);
  el.value = String(next);
  updateMapExploreLabels();
  toast("Вкус радио обновлён");
}

function renderMapMoods() {
  const box = $("map-moods");
  if (!box || !libMap.data) return;
  box.replaceChildren();
  const labels = (libMap.data.labels || []).slice(0, 8);
  if (!labels.length) {
    const empty = document.createElement("p");
    empty.className = "map-help";
    empty.textContent = "Настроения появятся после пересчёта карты.";
    box.append(empty);
    return;
  }
  for (const l of labels) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "map-mood";
    b.style.setProperty("--c", l.color || "var(--accent)");
    b.textContent = l.name;
    b.title = "Включить как вкус радио и подсветить на карте";
    b.onclick = () => applyMapMood(l, b).catch((e) => toast(e.message || String(e)));
    box.append(b);
  }
}

async function applyMapMood(label, btn) {
  document.querySelectorAll("#map-moods .map-mood").forEach((el) => el.setAttribute("aria-pressed", "false"));
  btn?.setAttribute("aria-pressed", "true");
  // Visual filter: highlight tracks of this mood on the map.
  if (libMap.data) {
    const set = new Set();
    for (const id of label.track_ids || []) {
      const i = libMap.data.index.get(id);
      if (i !== undefined) set.add(i);
    }
    libMap.zones = [];
    libMap.selected = set.size ? set : null;
    renderMapSelection();
    libMap.dirty = true;
    requestMap();
  }
  // Real taste: create/activate mood context for radio.
  const list = (await api("/api/contexts")).contexts || [];
  let ctx = list.find((c) => (c.name || "").toLowerCase() === String(label.name || "").toLowerCase());
  if (!ctx) {
    ctx = await api("/api/contexts", {
      method: "POST",
      body: JSON.stringify({
        name: label.name,
        kind: "mood",
        influence: 1,
        learning_enabled: true,
        seeds: { schema_version: 1, tracks: (label.track_ids || []).slice(0, 40) },
      }),
    });
  }
  if (!sessionId) await startRadio().catch(() => {});
  if (sessionId && ctx?.context_id) {
    await api(`/api/contexts/${ctx.context_id}/activate`, {
      method: "POST",
      body: JSON.stringify({ session_id: sessionId }),
    });
  }
  toast(`Вкус: ${label.name}`);
}

async function mapSelectionToTaste() {
  const ids = mapSelectionIds(false);
  if (!ids.length) {
    toast("Сначала выдели область на карте");
    return;
  }
  const name = `С карты · ${ids.length}`;
  const ctx = await api("/api/contexts", {
    method: "POST",
    body: JSON.stringify({
      name,
      kind: "mood",
      influence: 1.2,
      learning_enabled: true,
      seeds: { schema_version: 1, tracks: ids.slice(0, 60) },
    }),
  });
  if (!sessionId) await startRadio().catch(() => {});
  if (sessionId && ctx?.context_id) {
    await api(`/api/contexts/${ctx.context_id}/activate`, {
      method: "POST",
      body: JSON.stringify({ session_id: sessionId }),
    });
  }
  toast(`Вкус из выделения: ${ids.length} треков`);
}

function refreshMapLocalSet() {
  const d = libMap.data;
  if (!d || libMap.taste.mode !== "local") {
    libMap.localSet = null;
    return;
  }
  const seed = current ? d.index.get(current.id) : (libMap.focus >= 0 ? libMap.focus : undefined);
  if (seed === undefined) {
    libMap.localSet = null;
    return;
  }
  const set = new Set([seed]);
  if (d.k) {
    for (let j = 0; j < d.k; j++) {
      const t = d.nbrs[seed * d.k + j];
      if (t >= 0) set.add(t);
    }
  }
  for (const [a, b] of d.trans) {
    if (a === seed) set.add(b);
    if (b === seed) set.add(a);
  }
  libMap.localSet = set;
}

function mapVisible() {
  const el = $("lib-map");
  return !!el && !el.hidden && !!$("view-library")?.classList.contains("active");
}

function noteMapListen(track) {
  if (!track?.id || !libMap.data) return;
  const i = libMap.data.index.get(Number(track.id));
  if (i === undefined) return;
  const x = libMap.data.xs[i];
  const y = libMap.data.ys[i];
  const prev = libMap.tasteTrail[libMap.tasteTrail.length - 1];
  if (!prev || prev.id !== track.id) {
    libMap.tasteTrail.push({ x, y, id: track.id, at: performance.now() });
    if (libMap.tasteTrail.length > 28) libMap.tasteTrail.shift();
  }
  libMap.tasteTarget = { x, y, i };
  if (!libMap.tastePos) libMap.tastePos = { x, y };
  libMap.tasteMoving = true;
  if (mapVisible()) mapSoftFollow(x, y);
}

function mapSoftFollow(wx, wy) {
  if (!libMap.w || !libMap.h) return;
  const [sx, sy] = mapToScreen(wx, wy);
  const mx = libMap.w * 0.42;
  const my = libMap.h * 0.5;
  const dx = sx - mx;
  const dy = sy - my;
  const reach = Math.min(libMap.w, libMap.h) * 0.3;
  if (Math.hypot(dx, dy) < reach) return;
  libMap.view.tx -= dx * 0.32;
  libMap.view.ty -= dy * 0.32;
  libMap.dirty = true;
}

function mapTasteHome() {
  const d = libMap.data;
  if (!d?.ids.length) return null;
  let sx = 0, sy = 0, w = 0;
  for (let i = 0; i < d.ids.length; i++) {
    const weight = (d.plays[i] || 0) + (favoriteIds.has(d.ids[i]) ? 4 : 0);
    if (weight <= 0) continue;
    sx += d.xs[i] * weight;
    sy += d.ys[i] * weight;
    w += weight;
  }
  if (w < 1) return null;
  return [sx / w, sy / w];
}

function updateMapTastePos(dt) {
  if (!libMap.tasteTarget) {
    libMap.tasteMoving = false;
    return false;
  }
  if (!libMap.tastePos) {
    libMap.tastePos = { x: libMap.tasteTarget.x, y: libMap.tasteTarget.y };
    libMap.tasteMoving = false;
    return true;
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const k = reduce ? 1 : (1 - Math.exp(-(dt || 16) / 260));
  libMap.tastePos.x += (libMap.tasteTarget.x - libMap.tastePos.x) * k;
  libMap.tastePos.y += (libMap.tasteTarget.y - libMap.tastePos.y) * k;
  const dist = Math.hypot(libMap.tasteTarget.x - libMap.tastePos.x, libMap.tasteTarget.y - libMap.tastePos.y);
  libMap.tasteMoving = dist > 0.0008;
  return true;
}

function drawMapTasteCursor(ctx, t) {
  const col = mapColors();
  const home = mapTasteHome();
  if (home) {
    const [hx, hy] = mapToScreen(home[0], home[1]);
    const pulse = 0.5 + 0.5 * Math.sin((t || 0) * 0.0015);
    ctx.globalAlpha = 0.1 + 0.06 * pulse;
    ctx.fillStyle = col.accent2;
    ctx.beginPath();
    ctx.arc(hx, hy, 26 + pulse * 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = col.accent2;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.arc(hx, hy, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = col.fg;
    ctx.font = "600 10px var(--font, sans-serif)";
    ctx.textAlign = "center";
    ctx.fillText("вкус", hx, hy - 18);
  }

  const trail = libMap.tasteTrail;
  if (trail.length > 1) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = col.accent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    trail.forEach((p, k) => {
      const [x, y] = mapToScreen(p.x, p.y);
      if (k) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.globalAlpha = 0.28;
    ctx.stroke();
    for (let k = 0; k < trail.length; k++) {
      const [x, y] = mapToScreen(trail[k].x, trail[k].y);
      ctx.globalAlpha = 0.12 + 0.55 * (k / (trail.length - 1));
      ctx.fillStyle = col.accent;
      ctx.beginPath();
      ctx.arc(x, y, 2.2 + 2.2 * (k / (trail.length - 1)), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (libMap.tastePos) {
    const [px, py] = mapToScreen(libMap.tastePos.x, libMap.tastePos.y);
    const phase = ((t || 0) % 1800) / 1800;
    const g = ctx.createRadialGradient(px, py, 0, px, py, 34);
    g.addColorStop(0, col.accent);
    g.addColorStop(1, "transparent");
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = col.accent;
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1 - phase;
    ctx.strokeStyle = col.fg;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(px, py, 8 + phase * 16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = col.fg;
    ctx.font = "600 10px var(--font, sans-serif)";
    ctx.textAlign = "center";
    ctx.fillText("сейчас", px, py + 22);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = "start";
}

function prepareMap(d) {
  const pts = d.points || [];
  const n = pts.length;
  const k = pts.reduce((m, p) => Math.max(m, p.length - 4), 0);
  const out = {
    ready: !!d.ready,
    total: d.total || 0,
    genres: d.genres || [],
    labels: d.labels || [],
    ids: new Array(n),
    xs: new Float32Array(n),
    ys: new Float32Array(n),
    gs: new Int16Array(n),
    index: new Map(),
    k,
    nbrs: new Int32Array(n * k).fill(-1),
    trans: [],
    maxTrans: 0,
    bbox: [0, 0, 1, 1],
    plays: new Float32Array(n),
    maxPlays: 0,
    clusters: new Int16Array(n).fill(-1),
    artists: new Array(n).fill(""),
    artwork: new Array(n).fill(""),
    artistGroups: [],
    islands: [],
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  pts.forEach(([id, x, y, g], i) => {
    out.ids[i] = id;
    out.xs[i] = x;
    out.ys[i] = y;
    out.gs[i] = g;
    out.index.set(id, i);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  });
  if (n) out.bbox = [x0, y0, x1, y1];
  pts.forEach((p, i) => {
    for (let j = 0; j < k; j++) {
      const t = p[4 + j] >= 0 ? out.index.get(p[4 + j]) : undefined;
      if (t !== undefined) out.nbrs[i * k + j] = t;
    }
  });
  for (const [from, to, count] of d.transitions || []) {
    const a = out.index.get(from);
    const b = out.index.get(to);
    if (a === undefined || b === undefined) continue;
    out.trans.push([a, b, count]);
    out.maxTrans = Math.max(out.maxTrans, count);
  }
  return out;
}

// Per-profile data from /api/library: plays, clusters and artists. Rerun
// whenever the library reloads; the layout itself does not change.
function joinMapProfile(d) {
  const byId = new Map(library.map((t) => [t.id, t]));
  const groups = new Map();
  d.maxPlays = 0;
  for (let i = 0; i < d.ids.length; i++) {
    const t = byId.get(d.ids[i]);
    d.plays[i] = t?.plays || 0;
    d.clusters[i] = t && t.cluster_id >= 0 ? t.cluster_id : -1;
    d.artists[i] = (t?.artist || "").trim();
    d.artwork[i] = t?.artwork || "";
    d.maxPlays = Math.max(d.maxPlays, d.plays[i]);
    const key = d.artists[i].toLowerCase();
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  d.artistGroups = [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => d.xs[a] - d.xs[b]));
  d.islands = mapIslands(d);
}

function mapDensestSpot(d, members) {
  // The densest point of a sample, then the mean of the members around it, so
  // a cluster split over two islands is labelled on its main part.
  const step = Math.max(1, Math.floor(members.length / 300));
  const sample = members.filter((_, k) => k % step === 0);
  let best = sample[0];
  let bestN = -1;
  for (const a of sample) {
    let near = 0;
    for (const b of sample) if (Math.hypot(d.xs[a] - d.xs[b], d.ys[a] - d.ys[b]) < 0.06) near++;
    if (near > bestN) {
      bestN = near;
      best = a;
    }
  }
  let sx = 0, sy = 0, m = 0;
  for (const i of members) {
    if (Math.hypot(d.xs[i] - d.xs[best], d.ys[i] - d.ys[best]) > 0.1) continue;
    sx += d.xs[i];
    sy += d.ys[i];
    m++;
  }
  return [sx / m, sy / m];
}

// Islands are the existing k-means clusters (features.cluster_id): labelled
// with their main genre and their "capital", the artist played most there.
function mapIslands(d) {
  const by = new Map();
  for (let i = 0; i < d.ids.length; i++) {
    const c = d.clusters[i];
    if (c < 0) continue;
    if (!by.has(c)) by.set(c, []);
    by.get(c).push(i);
  }
  const minSize = Math.max(d.ids.length < 200 ? 4 : 8, d.ids.length * (d.ids.length < 200 ? 0.015 : 0.02));
  const islands = [];
  for (const members of by.values()) {
    if (members.length < minSize) continue;
    const genreCount = new Map();
    const artistPlays = new Map();
    const artistTracks = new Map();
    for (const i of members) {
      if (d.gs[i] >= 0) genreCount.set(d.gs[i], (genreCount.get(d.gs[i]) || 0) + 1);
      const a = d.artists[i];
      if (!a) continue;
      artistPlays.set(a, (artistPlays.get(a) || 0) + d.plays[i]);
      artistTracks.set(a, (artistTracks.get(a) || 0) + 1);
    }
    const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    const g = top(genreCount);
    const genre = g && g[1] >= members.length * 0.25 ? d.genres[g[0]] : "";
    const played = top(artistPlays);
    const most = top(artistTracks);
    const artist = played && played[1] > 0 ? played[0] : most && most[1] >= 3 ? most[0] : "";
    if (!genre && !artist) continue;
    const [x, y] = mapDensestSpot(d, members);
    const order = [...members].sort((a, b) => d.plays[b] - d.plays[a]);
    islands.push({ x, y, genre, artist, ids: order.map((i) => d.ids[i]) });
  }
  return islands;
}

async function loadLibraryMap() {
  libMap.loading ||= api("/api/library/map")
    .then((d) => {
      libMap.data = prepareMap(d);
      joinMapProfile(libMap.data);
      libMap.loadedAt = Date.now();
      libMap.selected = null;
      libMap.zones = [];
      libMap.focus = -1;
      renderMapChrome();
    })
    .finally(() => {
      libMap.loading = null;
    });
  return libMap.loading;
}

window.addEventListener("musik-library-changed", () => {
  libMap.data = null;
  libMap.loadedAt = 0;
  libMap.loading = null;
  if ($("view-library")?.classList.contains("active") && libTab === "map") showLibraryMap().catch(console.error);
});

async function showLibraryMap() {
  wireLibraryMap();
  syncMapTasteControls();
  refreshMapLocalSet();
  const stale = Date.now() - libMap.loadedAt > MAP_REFRESH_MS;
  if (!libMap.data || stale) {
    try {
      if (libMap.data) loadLibraryMap().catch(console.error);
      else await loadLibraryMap();
    } catch (e) {
      const empty = $("map-empty");
      empty.hidden = false;
      empty.textContent = `Не удалось загрузить карту: ${e.message || e}`;
      return;
    }
  } else {
    // Plays may have changed since the map came in.
    joinMapProfile(libMap.data);
    renderMapChrome();
  }
  resizeMap();
}

function renderMapChrome() {
  const d = libMap.data;
  if (!d || !$("lib-map")) return;
  const n = d.ids.length;
  const empty = $("map-empty");
  empty.hidden = n > 0;
  empty.textContent = !d.ready
    ? "Граф ещё строится — подожди пересчёт или задачу «Карта библиотеки»."
    : "Пока пусто: нужны эмбеддинги треков.";

  const meta = $("map-panel-meta");
  if (meta) meta.textContent = n ? `${n.toLocaleString("ru-RU")} узлов` : "";

  const select = $("map-genre");
  const keep = select.value;
  select.innerHTML = '<option value="">Все</option>';
  d.genres.forEach((g, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = g;
    select.appendChild(opt);
  });
  select.value = keep && +keep < d.genres.length ? keep : "";
  libMap.genre = select.value === "" ? -1 : +select.value;
  select.disabled = !d.genres.length;

  syncMapTasteControls();
  refreshMapLocalSet();
  renderMapLayers();
  renderMapLabels();
  renderMapMoods();
  renderMapSelection();
  loadMapExplore().catch(() => {});
  libMap.dirty = true;
  requestMap();
}

function renderMapLayers() {
  const box = $("map-layers");
  if (!box) return;
  const d = libMap.data;
  const unavailable = {
    favorites: !favoriteIds.size && "В избранном пусто",
    transitions: !d.trans.length && "Переходов пока нет",
    similar: !d.k && "Связи появятся после пересчёта",
    artists: !d.artistGroups.length && "Нет артистов с несколькими треками",
    islands: !d.islands.length && "Острова появятся после пересчёта",
  };
  box.innerHTML = "";
  for (const [key, name] of MAP_LAYERS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "map-chip";
    b.textContent = name;
    b.setAttribute("aria-pressed", String(!!libMap.layers[key]));
    if (unavailable[key]) {
      b.disabled = true;
      b.title = unavailable[key];
    }
    b.onclick = () => {
      libMap.layers[key] = !libMap.layers[key];
      saveMapLayers();
      b.setAttribute("aria-pressed", String(libMap.layers[key]));
      if (key === "islands") renderMapLabels();
      libMap.dirty = true;
      requestMap();
    };
    box.appendChild(b);
  }
}

function playMapIds(ids, name) {
  return playFixed({ track_ids: ids.slice(0, MAP_PLAY_LIMIT), name }).catch((e) => toast(e.message || String(e)));
}

const MAP_ZONE_MIN = 8;

async function playZoneRadio() {
  const ids = mapSelectionIds(false);
  if (ids.length < MAP_ZONE_MIN) {
    toast(`Для радио нужно хотя бы ${MAP_ZONE_MIN} треков — обведи шире или нажми «Играть»`);
    return;
  }
  await startRadio({ allow_track_ids: ids });
  toast("Радио только из выделенных зон");
}

function renderMapLabels() {
  const d = libMap.data;
  const box = $("map-labels");
  box.innerHTML = "";
  libMap.labelItems = [];
  // Moods go down first; island labels fill the room that is left.
  const add = (el, x, y, rank) => {
    box.appendChild(el);
    libMap.labelItems.push({ el, x, y, rank });
  };
  if (libMap.layers.islands) {
    for (const isl of d.islands) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "map-island";
      b.innerHTML = `${isl.genre ? `<b>${escapeHtml(isl.genre)}</b>` : ""}${isl.artist ? `<span>${escapeHtml(isl.artist)}</span>` : ""}`;
      const title = isl.genre || isl.artist;
      b.title = `Включить остров «${title}» — ${isl.ids.length} ${ruPlural(isl.ids.length, "трек", "трека", "треков")}, сначала любимые`;
      b.onclick = () => playMapIds(isl.ids, `Карта · ${title}`);
      add(b, isl.x, isl.y, 1);
    }
  }
  for (const l of d.labels) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "map-label";
    b.style.setProperty("--c", l.color);
    b.textContent = l.name;
    b.title = `Включить «${l.name}» — ${l.track_ids.length} ${ruPlural(l.track_ids.length, "трек", "трека", "треков")}`;
    b.onclick = () => playMapIds(l.track_ids, `Карта · ${l.name}`);
    add(b, l.x, l.y, 0);
  }
}

function resizeMap() {
  const stage = $("map-stage");
  if (!stage) return;
  const map = $("lib-map");
  if (map && hasAuroraLayout() && !map.hidden && !map.classList.contains("is-full")) {
    const mobile = window.matchMedia("(max-width: 720px)").matches;
    const top = Math.max(0, map.getBoundingClientRect().top + window.scrollY);
    let bottom = window.innerHeight - 16;
    const mini = $("mini");
    if (mini && !mini.hidden) bottom = Math.min(bottom, mini.getBoundingClientRect().top - 12);
    const nav = document.querySelector("nav.tabs");
    if (nav && getComputedStyle(nav).position === "fixed") bottom = Math.min(bottom, nav.getBoundingClientRect().top - 12);
    const height = `${Math.max(360, Math.round(bottom - top))}px`;
    if (mobile) {
      map.style.removeProperty("height");
      if (map.style.getPropertyValue("--map-stage-height") !== height) map.style.setProperty("--map-stage-height", height);
    } else if (map.style.height !== height) {
      map.style.height = height;
    }
  }
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  finishMapPanPreview(false);
  libMap.w = rect.width;
  libMap.h = rect.height;
  libMap.dpr = Math.min(window.devicePixelRatio || 1, 2);
  libMap.atmosphereAt = 0;
  for (const c of [$("map-bg"), $("map-canvas"), $("map-overlay")]) {
    if (!c) continue;
    const pad = c.id === "map-bg" ? 0 : MAP_PAN_PAD * 2;
    c.width = Math.round((rect.width + pad) * libMap.dpr);
    c.height = Math.round((rect.height + pad) * libMap.dpr);
  }
  libMap.dirty = true;
  requestMap();
}

// The view fits the points' bounding box, so a wide map fills a wide screen.
function mapFrame() {
  const n = libMap.data?.ids.length || 0;
  const [x0, y0, x1, y1] = libMap.data?.bbox || [0, 0, 1, 1];
  // Small libraries: keep a wider frame so a tight UMAP clump does not look
  // like a lonely speck in the middle of nowhere.
  const minSpan = n > 0 && n < 220 ? 0.16 : n < 600 ? 0.09 : 0.05;
  const pad = n > 0 && n < 220 ? 84 : n < 600 ? 64 : 48;
  const bw = Math.max(x1 - x0, minSpan);
  const bh = Math.max(y1 - y0, minSpan);
  const base = Math.min((libMap.w - pad) / bw, (libMap.h - pad) / bh);
  return { b: Math.max(base, 1) * libMap.view.s, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

function mapToScreen(x, y) {
  const { b, cx, cy } = mapFrame();
  return [(x - cx) * b + libMap.w / 2 + libMap.view.tx, (y - cy) * b + libMap.h / 2 + libMap.view.ty];
}

function mapToWorld(px, py) {
  const { b, cx, cy } = mapFrame();
  return [(px - libMap.w / 2 - libMap.view.tx) / b + cx, (py - libMap.h / 2 - libMap.view.ty) / b + cy];
}

function mapZoomAt(px, py, k) {
  finishMapPanPreview(false);
  const [wx, wy] = mapToWorld(px, py);
  libMap.view.s = Math.min(40, Math.max(0.6, libMap.view.s * k));
  const [nx, ny] = mapToScreen(wx, wy);
  libMap.view.tx += px - nx;
  libMap.view.ty += py - ny;
  libMap.dirty = true;
  requestMap();
}

function mapPointRadius() {
  const n = libMap.data?.ids.length || 0;
  const boost = n > 0 && n < 180 ? 1.7 : n < 450 ? 1.3 : 1;
  return Math.min(10, Math.max(2.8, 2.35 * Math.sqrt(libMap.view.s) * boost));
}

function mapCoverTarget(scale) {
  const p = Math.max(0, Math.min(1, Math.log(scale / MAP_COVER_START) / Math.log(MAP_COVER_END / MAP_COVER_START)));
  return p * p * (3 - 2 * p);
}

function mapHighlighted(i) {
  if (libMap.selected) return libMap.selected.has(i);
  if (libMap.genre >= 0 && libMap.data.gs[i] !== libMap.genre) return false;
  if (libMap.localSet) return libMap.localSet.has(i);
  return null;
}

function mapGenrePalette(n) {
  const hues = [18, 42, 160, 198, 268, 320, 8, 72];
  return Array.from({ length: n }, (_, i) => `hsl(${hues[i % hues.length]} 42% 62%)`);
}

function mapFamiliarity(i) {
  const d = libMap.data;
  const plays = d.plays[i] || 0;
  const fav = favoriteIds.has(d.ids[i]);
  if (libMap.taste.taste === "familiar") return fav || plays > 0 ? 1 : 0.18;
  if (libMap.taste.taste === "fresh") return fav || plays > 2 ? 0.22 : 1;
  return 1;
}

function mapNodeRadius(i, base) {
  const d = libMap.data;
  const mode = libMap.taste.sizeBy;
  if (mode === "favorites" && favoriteIds.has(d.ids[i])) return base * 1.55;
  if (mode === "plays" && d.maxPlays > 0) {
    const k = Math.log1p(d.plays[i]) / Math.log1p(d.maxPlays);
    return base * (0.75 + 1.1 * k);
  }
  return base;
}

function mapColors() {
  const css = getComputedStyle(document.body);
  const c = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  return {
    muted: c("--muted", "#9a968e"),
    fg: c("--fg", "#ece8e1"),
    bg: c("--bg", "#12131a"),
    accent: c("--accent", "#e8a33d"),
    accent2: c("--accent2", "#5fb3a8"),
  };
}

// A soft round brush for the heat layer, recoloured with the theme accent.
function mapHeatSprite(color) {
  if (libMap.sprite?.color === color) return libMap.sprite.canvas;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, color);
  grad.addColorStop(1, "transparent");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  libMap.sprite = { color, canvas: c };
  return c;
}

// Only request covers for visible, non-overlapping points at close zoom.
function mapCover(url) {
  let entry = libMap.covers.get(url);
  if (entry) return entry;
  const img = new Image();
  entry = { img, ready: false };
  libMap.covers.set(url, entry);
  while (libMap.covers.size > MAP_COVER_CACHE_LIMIT) {
    libMap.covers.delete(libMap.covers.keys().next().value);
  }
  img.onload = () => { entry.ready = true; entry.readyAt = performance.now(); libMap.dirty = true; requestMap(); };
  img.onerror = () => { entry.failed = true; };
  img.src = thumbURL(url, 96);
  return entry;
}

function drawMapLayer(t) {
  const d = libMap.data;
  const canvas = $("map-canvas");
  const ctx = canvas.getContext("2d");
  const col = mapColors();
  const { w, h, dpr, layers } = libMap;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, MAP_PAN_PAD * dpr, MAP_PAN_PAD * dpr);
  // Leave the canvas clear: atmosphere lives on #map-bg underneath.

  const n = d.ids.length;
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const baseR = mapPointRadius();
  const margin = Math.max(18, baseR * 4);
  for (let i = 0; i < n; i++) [sx[i], sy[i]] = mapToScreen(d.xs[i], d.ys[i]);
  const off = (i, m = margin) => sx[i] < -MAP_PAN_PAD - m || sy[i] < -MAP_PAN_PAD - m || sx[i] > w + MAP_PAN_PAD + m || sy[i] > h + MAP_PAN_PAD + m;
  // A link can cross the viewport even when one endpoint has left it.
  const edgeOff = (a, b) =>
    (sx[a] < -MAP_PAN_PAD && sx[b] < -MAP_PAN_PAD) ||
    (sx[a] > w + MAP_PAN_PAD && sx[b] > w + MAP_PAN_PAD) ||
    (sy[a] < -MAP_PAN_PAD && sy[b] < -MAP_PAN_PAD) ||
    (sy[a] > h + MAP_PAN_PAD && sy[b] > h + MAP_PAN_PAD);
  const visible = (i) => mapHighlighted(i) !== false;

  const moodColor = new Array(n);
  if (libMap.taste.colorBy === "mood") {
    for (const l of d.labels) {
      for (const id of l.track_ids || []) {
        const i = d.index.get(id);
        if (i !== undefined && !moodColor[i]) moodColor[i] = l.color;
      }
    }
    // Labels only carry a mix-sized sample; paint the rest by nearest mood island.
    if (d.labels.length) {
      for (let i = 0; i < n; i++) {
        if (moodColor[i]) continue;
        let best = null, bestD = Infinity;
        for (const l of d.labels) {
          const dd = (d.xs[i] - l.x) ** 2 + (d.ys[i] - l.y) ** 2;
          if (dd < bestD) { bestD = dd; best = l.color; }
        }
        if (best) moodColor[i] = best;
      }
    }
  }
  const genreColors = libMap.taste.colorBy === "genre" ? mapGenrePalette(d.genres.length || 1) : null;
  const nodeColor = (i) => {
    if (libMap.taste.colorBy === "mood" && moodColor[i]) return moodColor[i];
    if (genreColors && d.gs[i] >= 0) return genreColors[d.gs[i]];
    return col.muted;
  };

  // Edges first — Obsidian graph style.
  const density = Math.max(0, Math.min(1, (libMap.taste.density || 0) / 100));
  // Tiny graphs look nicer with fewer lines even at the same UI density.
  const densityScale = n < 140 ? 0.55 : n < 320 ? 0.75 : 1;
  const maxNbr = d.k ? Math.max(0, Math.ceil(d.k * density * densityScale)) : 0;
  if (layers.similar && maxNbr && density > 0) {
    ctx.lineCap = "round";
    ctx.strokeStyle = col.fg;
    ctx.lineWidth = n < 220 ? 1.15 : 1;
    ctx.beginPath();
    let strokes = 0;
    for (let i = 0; i < n; i++) {
      if (!visible(i)) continue;
      for (let j = 0; j < maxNbr; j++) {
        const t = d.nbrs[i * d.k + j];
        if (t < i || t < 0 || !visible(t)) continue;
        if (edgeOff(i, t)) continue;
        ctx.moveTo(sx[i], sy[i]);
        ctx.lineTo(sx[t], sy[t]);
        strokes++;
      }
    }
    ctx.globalAlpha = strokes > 8000 ? 0.04 : n < 220 ? 0.12 : 0.075;
    ctx.stroke();
  }

  if (layers.artists) {
    ctx.strokeStyle = col.accent2;
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (const g of d.artistGroups) {
      if (!g.some(visible)) continue;
      ctx.moveTo(sx[g[0]], sy[g[0]]);
      for (let k = 1; k < g.length; k++) ctx.lineTo(sx[g[k]], sy[g[k]]);
    }
    ctx.stroke();
  }

  if (layers.transitions && d.trans.length) {
    let left = MAP_TRANSITIONS_SHOWN;
    const lmax = Math.log1p(d.maxTrans || 1);
    ctx.strokeStyle = col.accent;
    for (const [a, b, c] of d.trans) {
      if (!visible(a) || !visible(b)) continue;
      if (edgeOff(a, b)) continue;
      if (left-- <= 0) break;
      const k = Math.log1p(c) / lmax;
      ctx.globalAlpha = 0.05 + 0.22 * k;
      ctx.lineWidth = 0.7 + 1.4 * k;
      mapArc(ctx, sx[a], sy[a], sx[b], sy[b]);
    }
  }

  // Soft node glow then core — like Obsidian nodes.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      if (!visible(i) || off(i)) continue;
      const hl = mapHighlighted(i);
      const fam = mapFamiliarity(i);
      if (fam < 0.05) continue;
      const color = nodeColor(i);
      const rr = mapNodeRadius(i, baseR);
      const fav = layers.favorites && favoriteIds.has(d.ids[i]);
      if (pass === 0) {
        const glow = rr * (fav ? 3.2 : 2.4);
        const g = ctx.createRadialGradient(sx[i], sy[i], 0, sx[i], sy[i], glow);
        g.addColorStop(0, color);
        g.addColorStop(1, "transparent");
        ctx.globalAlpha = (hl === false ? 0.03 : 0.16) * fam;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sx[i], sy[i], glow, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.globalAlpha = (hl === false ? 0.12 : hl === true ? 0.98 : 0.82) * fam;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx[i], sy[i], fav ? rr + 0.8 : rr, 0, Math.PI * 2);
        ctx.fill();
        if (fav) {
          ctx.globalAlpha = 0.7 * fam;
          ctx.strokeStyle = col.fg;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }
  }

  libMap.coverAnimating = false;
  if (libMap.coverProgress > 0) {
    const size = Math.min(44, 34 + Math.max(0, Math.log2(libMap.view.s / MAP_COVER_END)) * 4);
    const occupied = [];
    for (let i = 0; i < n; i++) {
      if (!d.artwork[i] || !visible(i) || off(i, size / 2) || mapHighlighted(i) === false) continue;
      const x = sx[i] - size / 2, y = sy[i] - size / 2;
      if (occupied.some((p) => Math.abs(p[0] - x) < size + 3 && Math.abs(p[1] - y) < size + 3)) continue;
      if (occupied.length >= 80) break;
      occupied.push([x, y]);
      const cover = mapCoverTarget(libMap.view.s) > 0 ? mapCover(d.artwork[i]) : libMap.covers.get(d.artwork[i]);
      if (!cover?.ready) continue;
      const fade = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : Math.min(1, Math.max(0, (t - cover.readyAt) / 250));
      if (fade < 1) libMap.coverAnimating = true;
      const progress = libMap.coverProgress * fade * mapFamiliarity(i);
      const radius = mapNodeRadius(i, baseR) + (size / 2 - baseR) * progress;
      const side = Math.min(cover.img.naturalWidth, cover.img.naturalHeight);
      if (!side) continue;
      ctx.save();
      ctx.globalAlpha = progress;
      ctx.beginPath();
      ctx.arc(sx[i], sy[i], radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(cover.img, (cover.img.naturalWidth - side) / 2, (cover.img.naturalHeight - side) / 2, side, side,
        sx[i] - radius, sy[i] - radius, radius * 2, radius * 2);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}

// Curved, so A→B and B→A stay two visible lines.
function mapArc(ctx, ax, ay, bx, by) {
  const mx = (ax + bx) / 2 - (by - ay) * 0.18;
  const my = (ay + by) / 2 + (bx - ax) * 0.18;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.quadraticCurveTo(mx, my, bx, by);
  ctx.stroke();
}

// Labels are DOM buttons over the canvas. Each tries its own spot, then one
// step below, above or to a side. A label with no room that close is hidden
// rather than pushed away from its points; zooming in brings it back.
function placeMapLabels() {
  const placed = [];
  const items = libMap.labelItems.map((it) => {
    const [sx, sy] = mapToScreen(it.x, it.y);
    return { ...it, sx, sy, bw: it.el.offsetWidth, bh: it.el.offsetHeight };
  });
  items.sort((a, b) => a.rank - b.rank || a.sy - b.sy);
  const hits = (x, y, it) =>
    placed.some((p) => x < p.x + p.bw + 4 && p.x < x + it.bw + 4 && y < p.y + p.bh + 4 && p.y < y + it.bh + 4);
  for (const it of items) {
    const cx = it.sx - it.bw / 2;
    const cy = it.sy - it.bh / 2;
    const dy = it.bh + 4;
    const dx = it.bw / 2 + 6;
    let spot = null;
    for (const [ox, oy] of [[0, 0], [0, dy], [0, -dy], [dx, 0], [-dx, 0], [dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy]]) {
      const x = cx + ox;
      const y = cy + oy;
      const inside = x >= 4 && y >= 4 && x + it.bw <= libMap.w - 4 && y + it.bh <= libMap.h - 4;
      if (inside && !hits(x, y, it)) {
        spot = [x, y];
        break;
      }
    }
    it.el.style.visibility = spot ? "" : "hidden";
    if (!spot) continue;
    placed.push({ x: spot[0], y: spot[1], bw: it.bw, bh: it.bh });
    it.el.style.transform = `translate(${Math.round(spot[0])}px, ${Math.round(spot[1])}px)`;
  }
}

// Points go on the base canvas (redrawn only when the view changes); the
// focused track's links, the lasso and the now-playing pulse go on an overlay
// above the labels.
function drawMapFrame(t) {
  const d = libMap.data;
  if (libMap.dirty) {
    drawMapLayer(t);
    placeMapLabels();
    libMap.dirty = false;
  }
  const overlay = $("map-overlay");
  const ctx = overlay.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  ctx.setTransform(libMap.dpr, 0, 0, libMap.dpr, MAP_PAN_PAD * libMap.dpr, MAP_PAN_PAD * libMap.dpr);
  const col = mapColors();
  const r = mapPointRadius();

  const f = libMap.focus;
  if (f >= 0 && libMap.layers.focus) {
    // Dim the field so the focused node and its edges read like a local graph.
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = col.bg;
    ctx.fillRect(-MAP_PAN_PAD, -MAP_PAN_PAD, libMap.w + MAP_PAN_PAD * 2, libMap.h + MAP_PAN_PAD * 2);
    const [fx, fy] = mapToScreen(d.xs[f], d.ys[f]);
    const ends = [];
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = col.accent2;
    const nbrs = d.k ? Array.from(d.nbrs.subarray(f * d.k, f * d.k + d.k)) : libMap.focusNbrs || [];
    for (const nb of nbrs) {
      if (nb < 0) continue;
      const [x, y] = mapToScreen(d.xs[nb], d.ys[nb]);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(x, y);
      ctx.stroke();
      ends.push([x, y, col.accent2]);
    }
    ctx.strokeStyle = col.accent;
    for (const [a, b] of d.trans) {
      if (a !== f && b !== f) continue;
      const o = a === f ? b : a;
      const [x, y] = mapToScreen(d.xs[o], d.ys[o]);
      const [ax, ay, bx, by] = a === f ? [fx, fy, x, y] : [x, y, fx, fy];
      mapArc(ctx, ax, ay, bx, by);
      ends.push([x, y, col.accent]);
    }
    for (const [x, y, c] of ends) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x, y, r + 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = col.fg;
    ctx.beginPath();
    ctx.arc(fx, fy, r + 2, 0, Math.PI * 2);
    ctx.fill();
  }

  drawMapZones(ctx, col);

  if (libMap.path && libMap.path.length > 1) {
    ctx.beginPath();
    libMap.path.forEach(([x, y], k) => {
      const [px, py] = mapToScreen(x, y);
      if (k) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.closePath();
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = col.accent;
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = col.accent;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  const i = current ? d.index.get(current.id) : undefined;
  if (i !== undefined) {
    const [px, py] = mapToScreen(d.xs[i], d.ys[i]);
    const phase = (t % 1600) / 1600;
    ctx.fillStyle = col.accent;
    ctx.strokeStyle = col.accent;
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    ctx.arc(px, py, r + 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1 - phase;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, r + 4 + phase * 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(px, py, r + 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
  drawMapTasteCursor(ctx, t);
  ctx.globalAlpha = 1;
  return i !== undefined || libMap.tasteMoving || !!libMap.tastePos;
}

function drawMapZones(ctx, col) {
  const zones = libMap.zones || [];
  for (const zone of zones) {
    if (!zone.poly || zone.poly.length < 3) continue;
    ctx.beginPath();
    zone.poly.forEach(([x, y], k) => {
      const [px, py] = mapToScreen(x, y);
      if (k) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.closePath();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = col.accent;
    ctx.fill();
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = col.accent;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function mapTick(t) {
  libMap.raf = 0;
  // The compositor moves the existing graph layers during a pan. Repainting
  // them here would duplicate the movement and block high-refresh displays.
  if (libMap.panBase) return;
  if (!mapVisible() || !libMap.data || !libMap.w) {
    clearTimeout(libMap.idle);
    libMap.idle = 0;
    return;
  }
  if (libMap.taste.mode === "local") {
    const seed = current ? libMap.data.index.get(current.id) : undefined;
    if (seed !== libMap._localSeed) {
      libMap._localSeed = seed;
      refreshMapLocalSet();
      libMap.dirty = true;
    }
  }
  // The background drifts slowly; painting it at display refresh speed only
  // steals time from the graph while panning on high-refresh screens.
  if (!libMap.atmosphereAt || t - libMap.atmosphereAt >= 1000 / 30) {
    drawMapAtmosphere(t);
    libMap.atmosphereAt = t;
  }
  const target = mapCoverTarget(libMap.view.s);
  const elapsed = libMap.coverTime ? Math.min(50, t - libMap.coverTime) : 16;
  libMap.coverTime = t;
  updateMapTastePos(elapsed);
  const previous = libMap.coverProgress;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) libMap.coverProgress = target;
  else {
    libMap.coverProgress += (target - libMap.coverProgress) * (1 - Math.exp(-elapsed / 110));
    if (Math.abs(target - libMap.coverProgress) < 0.005) libMap.coverProgress = target;
  }
  if (previous !== libMap.coverProgress || libMap.coverAnimating) libMap.dirty = true;
  const pulsing = drawMapFrame(t);
  // Animate only while something moves; otherwise look for a track change twice a second.
  if (pulsing || libMap.path || libMap.coverProgress !== target || libMap.coverAnimating || libMap.tasteMoving) {
    libMap.raf = requestAnimationFrame(mapTick);
  } else {
    // Quiet graph: keep atmosphere alive, but not at full 60fps.
    libMap.idle = setTimeout(() => requestMap(), 40);
  }
}

function requestMap() {
  if (libMap.panBase) return;
  if (libMap.raf) return;
  clearTimeout(libMap.idle);
  libMap.idle = 0;
  libMap.raf = requestAnimationFrame(mapTick);
}

function previewMapPan() {
  if (!libMap.panBase) libMap.panBase = { tx: libMap.view.tx, ty: libMap.view.ty };
  const dx = libMap.view.tx - libMap.panBase.tx;
  const dy = libMap.view.ty - libMap.panBase.ty;
  // A canvas contains only the viewport. Refresh its contents occasionally
  // so a long drag does not expose the clipped edge of the old image.
  if (Math.abs(dx) > 96 || Math.abs(dy) > 96) {
    finishMapPanPreview(false);
    drawMapFrame(performance.now());
    return;
  }
  const transform = `translate3d(${dx}px, ${dy}px, 0)`;
  for (const id of ["map-canvas", "map-labels", "map-overlay"]) {
    const layer = $(id);
    if (layer) layer.style.transform = transform;
  }
  $("map-stage")?.classList.add("is-panning");
}

function finishMapPanPreview(redraw = true) {
  if (!libMap.panBase) return;
  libMap.panBase = null;
  for (const id of ["map-canvas", "map-labels", "map-overlay"]) {
    const layer = $(id);
    if (layer) layer.style.removeProperty("transform");
  }
  $("map-stage")?.classList.remove("is-panning");
  libMap.dirty = true;
  if (redraw) requestMap();
}

function mapPointerPos(e) {
  // Canvas can be translated by the compositor while panning; the stage stays
  // fixed and remains the coordinate origin for hit tests and gestures.
  const rect = $("map-stage").getBoundingClientRect();
  return [e.clientX - rect.left, e.clientY - rect.top];
}

function mapHit(px, py) {
  const d = libMap.data;
  let best = -1;
  let bestD = Math.max(16, mapPointRadius() + 8, 24 * libMap.coverProgress) ** 2;
  for (let i = 0; i < d.ids.length; i++) {
    if (mapHighlighted(i) === false) continue;
    const [sx, sy] = mapToScreen(d.xs[i], d.ys[i]);
    const dd = (sx - px) ** 2 + (sy - py) ** 2;
    if (dd < bestD) {
      bestD = dd;
      best = i;
    }
  }
  return best;
}

let libraryById = null;
function mapTrackInfo(id) {
  if (!libraryById || libraryById.size !== library.length) libraryById = new Map(library.map((t) => [t.id, t]));
  const t = libraryById.get(id);
  if (t) return Promise.resolve(t);
  return api(`/api/tracks/${id}`);
}

function closeMapCard() {
  $("map-card").hidden = true;
  if (libMap.focus >= 0) {
    libMap.focus = -1;
    libMap.focusNbrs = null;
    requestMap();
  }
}

async function showMapCard(i, px, py) {
  const card = $("map-card");
  const d = libMap.data;
  const id = d.ids[i];
  card.dataset.id = String(id);
  libMap.focus = i;
  libMap.focusNbrs = null;
  requestMap();
  if (!d.k) {
    // A map built before sound neighbours: ask the live index instead.
    api(`/api/similar/${id}`)
      .then((hits) => {
        if (libMap.focus !== i) return;
        libMap.focusNbrs = hits.slice(0, 5).map((h) => d.index.get(h.id)).filter((x) => x !== undefined);
        requestMap();
      })
      .catch(() => {});
  }
  let t;
  try {
    t = await mapTrackInfo(id);
  } catch (e) {
    toast(e.message || String(e));
    return;
  }
  if (card.dataset.id !== String(id)) return;
  const art = t.artwork || `/api/artwork/${id}`;
  const plays = d.plays[i];
  const sub = [t.artist, t.album].filter(Boolean).join(" · ");
  const heard = plays ? `слушал ${plays} ${ruPlural(plays, "раз", "раза", "раз")}` : "ещё не слушал";
  card.innerHTML = `
    <img class="map-card-art" src="${escapeHtml(art)}" alt="" loading="lazy" />
    <div class="map-card-text">
      <b>${escapeHtml(t.title || "Без названия")}</b>
      <span>${escapeHtml(sub)}</span>
      <small>${heard}${favoriteIds.has(id) ? " · в избранном" : ""}</small>
    </div>
    <div class="map-card-actions">
      <button type="button" class="btn primary" data-act="play">Играть</button>
      <button type="button" class="btn" data-act="radio">Радио</button>
    </div>
    <button type="button" class="map-icon map-card-close" data-act="close" aria-label="Закрыть">×</button>`;
  card.querySelector(".map-card-art").onerror = (e) => {
    const stub = document.createElement("div");
    stub.className = "map-card-art";
    stub.textContent = (t.title || "?").trim().charAt(0).toUpperCase();
    e.target.replaceWith(stub);
  };
  card.onclick = (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "close") closeMapCard();
    if (act === "play") playFixed({ track_id: id, name: t.title }).catch((err) => toast(err.message || String(err)));
    if (act === "radio") startRadio({ track_id: id }).catch((err) => toast(err.message || String(err)));
  };
  card.hidden = false;
  const cw = card.offsetWidth;
  const ch = card.offsetHeight;
  const x = Math.min(libMap.w - cw - 8, Math.max(8, px - cw / 2));
  const y = py + 14 + ch < libMap.h - 8 ? py + 14 : Math.max(8, py - ch - 14);
  card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

function finishMapLasso() {
  const poly = libMap.path;
  const subtract = !!libMap.lassoSubtract;
  libMap.path = null;
  libMap.lassoSubtract = false;
  if (!poly || poly.length < 3) {
    requestMap();
    return;
  }
  const d = libMap.data;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const inside = (x, y) => {
    let hit = false;
    for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
      const [ax, ay] = poly[a];
      const [bx, by] = poly[b];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  };
  const picked = new Set();
  for (let i = 0; i < d.ids.length; i++) {
    const x = d.xs[i];
    const y = d.ys[i];
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    if (libMap.genre >= 0 && d.gs[i] !== libMap.genre) continue;
    if (inside(x, y)) picked.add(i);
  }
  if (!picked.size) {
    toast("В выделенной области нет треков");
    requestMap();
    return;
  }
  if (!libMap.zones) libMap.zones = [];
  if (subtract) {
    if (!libMap.selected) libMap.selected = new Set();
    for (const i of picked) libMap.selected.delete(i);
    for (const zone of libMap.zones) zone.indices = zone.indices.filter((i) => !picked.has(i));
    libMap.zones = libMap.zones.filter((z) => z.indices.length);
  } else if (!libMap.zones.length) {
    libMap.zones = [{ poly, indices: [...picked] }];
    libMap.selected = picked;
  } else {
    libMap.zones.push({ poly, indices: [...picked] });
    if (!libMap.selected) libMap.selected = new Set();
    for (const i of picked) libMap.selected.add(i);
  }
  if (libMap.selected && !libMap.selected.size) libMap.selected = null;
  renderMapSelection();
  libMap.dirty = true;
  requestMap();
}

function renderMapSelection() {
  const bar = $("map-selection");
  const n = libMap.selected?.size || 0;
  bar.hidden = !n;
  if (n) {
    const zones = libMap.zones?.length || 0;
    const zoneBit = zones > 1 ? ` · ${zones} ${ruPlural(zones, "зона", "зоны", "зон")}` : "";
    $("map-sel-count").textContent = `${n} ${ruPlural(n, "трек", "трека", "треков")}${zoneBit}`;
  }
  const fromSel = $("map-taste-from-sel");
  if (fromSel) fromSel.hidden = !n;
}

function mapSelectionIds(shuffle) {
  const d = libMap.data;
  // Left to right across the selection, so a stretched lasso plays as a walk.
  const rows = [...libMap.selected].sort((a, b) => d.xs[a] - d.xs[b]);
  if (shuffle) {
    for (let k = rows.length - 1; k > 0; k--) {
      const j = Math.floor(Math.random() * (k + 1));
      [rows[k], rows[j]] = [rows[j], rows[k]];
    }
  }
  return rows.slice(0, MAP_PLAY_LIMIT).map((i) => d.ids[i]);
}

function setMapFull(on) {
  const el = $("lib-map");
  if (!el) return;
  el.classList.toggle("is-full", on);
  $("map-full").setAttribute("aria-pressed", String(on));
  $("map-full").setAttribute("aria-label", on ? "Выйти из полноэкранного режима" : "На весь экран");
  document.body.style.overflow = on ? "hidden" : "";
  if (on && !document.fullscreenElement) el.requestFullscreen?.().catch(() => {});
  if (!on && document.fullscreenElement === el) document.exitFullscreen?.().catch(() => {});
  resizeMap();
}

function setMapLasso(on) {
  libMap.lasso = on;
  $("map-lasso").setAttribute("aria-pressed", String(on));
  $("map-stage").classList.toggle("lasso", on);
}

function wireLibraryMap() {
  if (libMap.wired || !$("lib-map")) return;
  libMap.wired = true;
  const canvas = $("map-canvas");
  const stage = $("map-stage");
  const panelToggle = $("map-panel-toggle");
  if (panelToggle) {
    panelToggle.onclick = () => setMapPanelCollapsed(!$("map-panel").classList.contains("is-collapsed"));
    let collapsed = false;
    try { collapsed = localStorage.getItem(MAP_PANEL_KEY) === "1"; } catch {}
    setMapPanelCollapsed(collapsed, false);
  }
  new ResizeObserver(() => resizeMap()).observe(stage);
  // Right and middle buttons pan the map, so no browser menu over it.
  stage.addEventListener("contextmenu", (e) => e.preventDefault());

  $("map-genre").onchange = (e) => {
    libMap.genre = e.target.value === "" ? -1 : +e.target.value;
    libMap.dirty = true;
    requestMap();
  };
  const bindTaste = (id, key, cast = (v) => v) => {
    const el = $(id);
    if (!el) return;
    el.onchange = () => {
      libMap.taste[key] = cast(el.value);
      saveMapTaste();
      if (key === "mode") refreshMapLocalSet();
      if (key === "density") {
        const densVal = $("map-density-val");
        if (densVal) densVal.textContent = `${libMap.taste.density}%`;
      }
      libMap.dirty = true;
      requestMap();
    };
  };
  bindTaste("map-mode", "mode");
  bindTaste("map-color-by", "colorBy");
  bindTaste("map-size-by", "sizeBy");
  bindTaste("map-taste", "taste");
  document.querySelectorAll("#map-density-seg .map-seg-btn").forEach((btn) => {
    btn.onclick = () => {
      libMap.taste.density = Number(btn.dataset.density) || 55;
      saveMapTaste();
      syncMapDensitySeg();
      const hidden = $("map-density");
      if (hidden) hidden.value = String(libMap.taste.density);
      libMap.dirty = true;
      requestMap();
    };
  });
  const explore = $("map-explore");
  if (explore) {
    explore.oninput = updateMapExploreLabels;
    explore.onchange = () => saveMapExplore().catch((e) => toast(e.message || String(e)));
  }
  $("map-taste-from-sel")?.addEventListener("click", () => {
    mapSelectionToTaste().catch((e) => toast(e.message || String(e)));
  });
  $("map-sel-taste")?.addEventListener("click", () => {
    mapSelectionToTaste().catch((e) => toast(e.message || String(e)));
  });
  $("map-lasso").onclick = () => setMapLasso(!libMap.lasso);
  $("map-zoom-in").onclick = () => mapZoomAt(libMap.w / 2, libMap.h / 2, 1.5);
  $("map-zoom-out").onclick = () => mapZoomAt(libMap.w / 2, libMap.h / 2, 1 / 1.5);
  $("map-full").onclick = () => setMapFull(!$("lib-map").classList.contains("is-full"));
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && $("lib-map").classList.contains("is-full")) setMapFull(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (mapVisible() && ((libMap.zones && libMap.zones.length) || libMap.selected || libMap.path)) {
      libMap.zones = [];
      libMap.selected = null;
      libMap.path = null;
      renderMapSelection();
      libMap.dirty = true;
      requestMap();
      return;
    }
    if ($("lib-map")?.classList.contains("is-full")) setMapFull(false);
  });
  $("map-fit").onclick = () => {
    libMap.view = { s: 1, tx: 0, ty: 0 };
    libMap.dirty = true;
    requestMap();
  };
  $("map-sel-clear").onclick = () => {
    libMap.selected = null;
    libMap.zones = [];
    libMap.path = null;
    renderMapSelection();
    libMap.dirty = true;
    requestMap();
  };
  const playSelection = (shuffle) => playMapIds(mapSelectionIds(shuffle), "Карта · выделение");
  $("map-sel-play").onclick = () => playSelection(false);
  $("map-sel-shuffle").onclick = () => playSelection(true);
  $("map-sel-radio")?.addEventListener("click", () => {
    playZoneRadio().catch((e) => toast(e.message || String(e)));
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (!libMap.data) return;
    // No text selection or image drag while panning with the mouse.
    if (e.pointerType === "mouse") e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = mapPointerPos(e);
    libMap.pointers.set(e.pointerId, p);
    closeMapCard();
    if (libMap.pointers.size === 2) {
      // A second finger turns any drag or lasso into a pinch.
      finishMapPanPreview(false);
      libMap.path = null;
      const [a, b] = [...libMap.pointers.values()];
      libMap.gesture = { pinch: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    } else if (libMap.lasso && e.button === 0) {
      libMap.lassoSubtract = !!e.altKey;
      libMap.path = [mapToWorld(...p)];
      libMap.gesture = null;
    } else {
      libMap.gesture = { start: p, last: p, moved: e.button !== 0 };
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!libMap.pointers.has(e.pointerId)) return;
    const p = mapPointerPos(e);
    libMap.pointers.set(e.pointerId, p);
    const g = libMap.gesture;
    if (g?.pinch && libMap.pointers.size === 2) {
      const [a, b] = [...libMap.pointers.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      libMap.view.tx += mid[0] - g.mid[0];
      libMap.view.ty += mid[1] - g.mid[1];
      mapZoomAt(mid[0], mid[1], dist / Math.max(g.pinch, 1));
      g.pinch = dist;
      g.mid = mid;
    } else if (libMap.path) {
      const [lx, ly] = mapToScreen(...libMap.path[libMap.path.length - 1]);
      if (Math.hypot(p[0] - lx, p[1] - ly) > 3) libMap.path.push(mapToWorld(...p));
      requestMap();
    } else if (g?.start) {
      if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) > 6) g.moved = true;
      if (g.moved) {
        if (!libMap.panBase) libMap.panBase = { tx: libMap.view.tx, ty: libMap.view.ty };
        libMap.view.tx += p[0] - g.last[0];
        libMap.view.ty += p[1] - g.last[1];
        previewMapPan();
      }
      g.last = p;
    }
  });
  const release = (e) => {
    if (!libMap.pointers.has(e.pointerId)) return;
    libMap.pointers.delete(e.pointerId);
    finishMapPanPreview();
    if (libMap.pointers.size) return;
    const g = libMap.gesture;
    libMap.gesture = null;
    if (libMap.path) {
      finishMapLasso();
    } else if (g?.start && !g.moved && e.type === "pointerup") {
      const i = mapHit(...g.start);
      if (i >= 0) showMapCard(i, ...mapToScreen(libMap.data.xs[i], libMap.data.ys[i]));
    }
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!libMap.data) return;
      e.preventDefault();
      mapZoomAt(...mapPointerPos(e), Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false }
  );
}
