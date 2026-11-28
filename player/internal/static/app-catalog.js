// Collaborator segments are parsed once at scan time and delivered by the API
// (row.artists). The UI never re-splits a credit — it only shows what it got.
function trackArtists(t) {
  const list = Array.isArray(t?.artists)
    ? t.artists.map((s) => String(s || "").trim()).filter(Boolean)
    : [];
  if (list.length) return list;
  const raw = String(t?.artist || "").trim();
  return raw ? [raw] : [];
}
function primaryArtist(t) {
  return trackArtists(t)[0] || String(t?.artist || "").trim();
}

// Who the track's album is listed under: the album credit of a compilation
// ("Various Artists"), else the primary artist. Same rule as the server.
function albumOwner(t) {
  return String(t?.album_artist || "").trim() || primaryArtist(t);
}

async function loadFavorites() {
  try {
    const data = await api("/api/favorites");
    favoriteIds = new Set((data.ids || []).map(Number));
    favoriteArtists = new Set(
      (data.artists || []).map((a) => String(a.artist || "").trim()).filter(Boolean)
    );
    favoriteAlbums = new Set(
      (data.albums || [])
        .map((a) => albumKey(String(a.artist || "").trim(), a.album))
        .filter((k) => !k.startsWith("\0"))
    );
    return data;
  } catch (_) {
    favoriteIds = new Set();
    favoriteArtists = new Set();
    favoriteAlbums = new Set();
    return { tracks: [], artists: [], albums: [], ids: [], count: 0 };
  }
}
function setFavoriteUI(on) {
  const btn = $("btn-like");
  if (!btn) return;
  btn.classList.toggle("active-rate", !!on);
  btn.textContent = on ? "в любимых" : "любимое";
  btn.title = on ? "Убрать из любимых песен" : "Любимая песня";
}

function setEntityFavChips() {
  const a = $("btn-fav-artist");
  const b = $("btn-fav-album");
  if (!current) {
    if (a) a.classList.remove("on");
    if (b) b.classList.remove("on");
    return;
  }
  const artistOn = trackArtists(current).some((s) => favoriteArtists.has(s));
  if (a) a.classList.toggle("on", artistOn);
  if (b) b.classList.toggle("on", favoriteAlbums.has(albumKey(albumOwner(current), current.album)));
}

async function toggleFavorite(payload, { withLike = true } = {}) {
  const body =
    typeof payload === "number" || typeof payload === "string"
      ? { type: "track", track_id: Number(payload) }
      : payload;
  if (!body.type) body.type = "track";
  if (body.type === "artist" || body.type === "album") {
    body.artist = String(body.artist || "").trim();
  }
  const data = await api("/api/favorites/toggle", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (data.type === "track" || body.type === "track") {
    const id = data.track_id || body.track_id;
    if (data.favorited) favoriteIds.add(id);
    else favoriteIds.delete(id);
    if (current?.id === id) setFavoriteUI(data.favorited);
    toast(data.favorited ? "Любимая песня" : "Песня убрана из любимых");
    if (data.favorited && withLike) postEvent("like").catch(() => {});
  } else if (data.type === "artist" || body.type === "artist") {
    const name = String(data.artist || body.artist || "").trim();
    if (data.favorited) favoriteArtists.add(name);
    else favoriteArtists.delete(name);
    toast(data.favorited ? "Любимый артист" : "Артист убран");
  } else if (data.type === "album" || body.type === "album") {
    const key = albumKey(
      String(data.artist || body.artist || "").trim(),
      data.album || body.album
    );
    if (data.favorited) favoriteAlbums.add(key);
    else favoriteAlbums.delete(key);
    toast(data.favorited ? "Любимый альбом" : "Альбом убран");
  }
  setEntityFavChips();
  loadHomeFavorites().catch(() => {});
  loadSimilarRecs().catch(() => {});
  return data;
}

function groupCatalog(tracks) {
  const artists = new Map();
  const albums = new Map();
  for (const t of tracks) {
    const segments = trackArtists(t);
    for (const artist of segments.length ? segments : ["Unknown"]) {
      if (!artists.has(artist)) {
        artists.set(artist, { artist, tracks: 0, cover: t.artwork || null, sampleId: t.id });
      }
      const a = artists.get(artist);
      a.tracks += 1;
      if (!a.cover && t.artwork) a.cover = t.artwork;
    }

    const album = (t.album || "").trim();
    if (!album) continue;
    const albumArtist = albumOwner(t) || "Unknown";
    const key = albumArtist + "\0" + album;
    if (!albums.has(key)) {
      albums.set(key, {
        artist: albumArtist,
        album,
        tracks: 0,
        cover: t.artwork || null,
        sampleId: t.id,
      });
    }
    const al = albums.get(key);
    al.tracks += 1;
    if (!al.cover && t.artwork) al.cover = t.artwork;
  }
  return {
    artists: sortArtists([...artists.values()], "tracks"),
    albums: sortAlbums([...albums.values()], "tracks"),
  };
}

const GAME_ALBUM_RE = /(^|[^a-zа-я])(o\.?s\.?t\.?|soundtrack|sound track|original (game )?score|game music|саундтрек)([^a-zа-я]|$)/i;

// Server flag `game` (files under "Steam OST" / "GOG OST") is the source of truth;
// the title check only helps albums added some other way.
let gameAlbumKeys = new Set();

function isGameAlbum(al) {
  return !!al.game || gameAlbumKeys.has(albumKey(al.artist, al.album)) || GAME_ALBUM_RE.test(al.album || "");
}

// Soundtracks credit a different artist on almost every track, so artist+album grouping
// splits one game into many cards. Merge game albums by title; artist "" plays the whole album.
function mergeGameAlbums(albums) {
  const by = new Map();
  for (const al of albums) {
    const key = (al.album || "").trim().toLowerCase();
    const g = by.get(key);
    if (!g) {
      by.set(key, { ...al, artists: new Set([al.artist]) });
      continue;
    }
    g.tracks = (g.tracks || 0) + (al.tracks || 0);
    g.artists.add(al.artist);
    if (!g.cover && al.cover) g.cover = al.cover;
    if (!g.artwork && al.artwork) g.artwork = al.artwork;
    g.game = g.game || al.game;
  }
  return [...by.values()]
    .map(({ artists, ...g }) => (artists.size > 1 ? { ...g, artist: "", artistLabel: "разные исполнители" } : g))
    .sort((a, b) => (b.tracks || 0) - (a.tracks || 0));
}

async function loadGameAlbumKeys() {
  const res = await api("/api/albums?limit=500");
  const albums = res.albums || [];
  gameAlbumKeys = new Set(albums.filter((a) => a.game).map((a) => albumKey(a.artist, a.album)));
  return albums;
}

function cmpText(a, b) {
  return String(a || "").localeCompare(String(b || ""), "ru", { sensitivity: "base" });
}

function sortTracks(list, sort) {
  const out = [...list];
  out.sort((a, b) => {
    if (sort === "title") return cmpText(a.title, b.title) || cmpText(a.artist, b.artist);
    if (sort === "album") return cmpText(a.album, b.album) || cmpText(a.artist, b.artist) || cmpText(a.title, b.title);
    if (sort === "plays") return (b.plays || 0) - (a.plays || 0) || cmpText(a.artist, b.artist);
    if (sort === "stale") return cmpLastPlayed(a, b);
    if (sort === "never") return ((a.plays || 0) === 0 ? 0 : 1) - ((b.plays || 0) === 0 ? 0 : 1) || cmpText(a.artist, b.artist);
    return cmpText(a.artist, b.artist) || cmpText(a.album, b.album) || cmpText(a.title, b.title);
  });
  return out;
}

function cmpLastPlayed(a, b) {
  const ap = a.last_played_at || "";
  const bp = b.last_played_at || "";
  if (!ap && !bp) return cmpText(a.title, b.title);
  if (!ap) return 1;
  if (!bp) return -1;
  return ap < bp ? -1 : ap > bp ? 1 : cmpText(a.title, b.title);
}

function listenMark(t) {
  const plays = Number(t?.plays) || 0;
  const skips = Number(t?.early_skips) || 0;
  if (plays <= 0) return "ни разу";
  if (plays >= 3 && skips / plays >= 0.5) return `${plays} · часто бросаешь`;
  return String(plays);
}

function sortArtists(list, sort) {
  const out = [...list];
  out.sort((a, b) => {
    if (sort === "tracks") return (b.tracks || 0) - (a.tracks || 0) || cmpText(a.artist, b.artist);
    return cmpText(a.artist, b.artist);
  });
  return out;
}

function sortAlbums(list, sort) {
  const out = [...list];
  out.sort((a, b) => {
    if (sort === "tracks") return (b.tracks || 0) - (a.tracks || 0) || cmpText(a.album, b.album);
    if (sort === "artist") return cmpText(a.artist, b.artist) || cmpText(a.album, b.album);
    return cmpText(a.album, b.album) || cmpText(a.artist, b.artist);
  });
  return out;
}

function catalogSortOptions(tab) {
  if (tab === "artist-page") {
    return [
      ["album", "по альбому"],
      ["title", "по песне"],
      ["plays", "чаще"],
      ["stale", "давно не играло"],
      ["never", "ни разу"],
    ];
  }
  if (tab === "artists") {
    return [
      ["name", "по имени"],
      ["tracks", "у кого больше песен"],
    ];
  }
  if (tab === "albums") {
    return [
      ["album", "по альбому"],
      ["artist", "по артисту"],
      ["tracks", "по числу песен"],
    ];
  }
  return [
    ["artist", "по артисту"],
    ["title", "по песне"],
    ["album", "по альбому"],
    ["plays", "чаще"],
    ["stale", "давно не играло"],
    ["never", "ни разу"],
  ];
}

function fillSortSelect(el, tab, current) {
  if (!el) return current;
  const opts = catalogSortOptions(tab);
  const allowed = new Set(opts.map((o) => o[0]));
  const value = allowed.has(current) ? current : opts[0][0];
  el.innerHTML = opts.map(([v, label]) => `<option value="${v}">${label}</option>`).join("");
  el.value = value;
  return value;
}

function tracksOfArtist(artist) {
  const name = (artist || "Unknown").trim() || "Unknown";
  return library.filter((t) =>
    trackArtists(t).some((seg) => seg.toLowerCase() === name.toLowerCase())
  );
}

function tracksOfAlbum(artist, album) {
  const a = (artist || "").trim().toLowerCase();
  const al = (album || "").trim();
  // artist "" = a merged soundtrack album: every artist on it
  return library.filter((t) => {
    if ((t.album || "").trim() !== al) return false;
    if (!a) return true;
    if (String(t.album_artist || "").trim().toLowerCase() === a) return true;
    return trackArtists(t).some((seg) => seg.toLowerCase() === a);
  });
}

function coverImgHTML(src, width = 256, height = 256) {
  if (!src) return "";
  return `<img src="${escapeHtml(src)}" alt="" width="${width}" height="${height}" loading="lazy" decoding="async" onerror="this.remove()">`;
}

// Stable hue per name, so a cover-less album still gets its own colour tile.
function coverHue(name) {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function letterTileHTML(name) {
  const first = escapeHtml((name || "?").slice(0, 1).toUpperCase());
  return `<div class="letter" style="--cover-h:${coverHue(name)}">${first}</div>`;
}

function entityCoverHtml(cover, letter, round) {
  if (cover) {
    return `<div class="entity-art${round ? " round" : ""}">${coverImgHTML(thumbURL(cover, 256))}</div>`;
  }
  return letterTileHTML(letter);
}

// Artist photos found online (musik artist-photos): normalized name -> URL.
let artistPhotos = new Map();

function artistKey(name) {
  return String(name || "").trim().split(/\s+/).join(" ").toLowerCase();
}

function artistPhoto(name) {
  return artistPhotos.get(artistKey(name)) || "";
}

async function loadArtistPhotos() {
  try {
    const data = await api("/api/artist-photos");
    artistPhotos = new Map(Object.entries(data?.photos || {}));
  } catch (_) {}
}

function tileArtHTML(cover, letter) {
  if (cover) {
    return `<div class="tile-art">${coverImgHTML(thumbURL(cover, 256))}</div>`;
  }
  return letterTileHTML(letter);
}

function setCoverImg(img, src, host) {
  if (!img) return;
  if (!src) {
    img.removeAttribute("src");
    host?.classList.remove("has-art");
    return;
  }
  const show = () => host?.classList.add("has-art");
  img.onload = show;
  img.onerror = () => {
    img.removeAttribute("src");
    host?.classList.remove("has-art");
  };
  if (img.getAttribute("src") === src) {
    if (img.complete && img.naturalWidth) show();
    return;
  }
  host?.classList.remove("has-art");
  img.src = src;
}

function renderMaturity(m) {
  const el = $("maturity");
  if (!el) return;
  const map = {
    discovering: "изучаем вкус · слушай и скипай",
    forming: "вкус формируется",
    ready: "вкус готов",
  };
  el.textContent = map[m] || "твой локальный микс";
}

function setRatingUI(rating) {
  const dislike = $("btn-dislike");
  if (!dislike) return;
  dislike.classList.toggle("active-rate", rating === "dislike");
  dislike.disabled = rating === "dislike";
  // heart = favorites state (not session like lock)
  if (current?.id) setFavoriteUI(favoriteIds.has(current.id));
}

const PLAY_ICON = `<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8.75 5.5v13l10-6.5z"/></svg>`;
const PAUSE_ICON = `<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.8 5.5h3.4v13H6.8zm7 0h3.4v13h-3.4z"/></svg>`;

function setPlayIcon(playing) {
  const icon = playing ? PAUSE_ICON : PLAY_ICON;
  for (const id of ["btn-play", "mini-play"]) {
    const btn = $(id);
    if (!btn) continue;
    btn.innerHTML = icon;
    btn.setAttribute("aria-label", playing ? "Пауза" : "Играть");
  }
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    } catch (_) {}
  }
}

function trackArtAbsolute(t, width = 512) {
  const raw = t?.artwork || (t?.id ? `/api/artwork/${t.id}` : "");
  if (!raw) return "";
  try {
    return new URL(thumbURL(raw, width), location.href).href;
  } catch (_) {
    return raw;
  }
}
