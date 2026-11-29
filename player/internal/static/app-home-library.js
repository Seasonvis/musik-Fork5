function thumbURL(url, width = 256) {
  if (!url) return "";
  const u = String(url);
  if (/[?&]w=/.test(u)) return u;
  return u.includes("?") ? `${u}&w=${width}` : `${u}?w=${width}`;
}
function coverStyle(m) {
  if (m.cover_track_id) {
    return `<div class="cover-photo">${coverImgHTML(`/api/artwork/${m.cover_track_id}?w=256`)}</div>`;
  }
  const blobs = ["blob-a", "blob-b", "blob-c", "blob-d"];
  const b = blobs[(m.kind || "").length % blobs.length];
  return `<div class="cover-blob ${b}"></div>`;
}

function metaLabel(m) {
  if (m.kind === "later") return m.tracks ? `${m.tracks} в очереди` : "пусто — добавь с плеера";
  if (m.kind === "favorites") return m.tracks ? `${m.tracks} в любимых` : "жми «любимое» на треке";
  if (!m.ready) return "нажми «Обновить миксы»";
  return `${m.tracks} треков`;
}

async function loadMixes() {
  const main = $("mix-cards");
  const week = $("weekday-cards");
  main.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  week.innerHTML = "";

  const data = await api("/api/mixes");
  main.innerHTML = "";
  const todayKey = data.today_weekday;
  $("mix-hint").textContent = todayKey
    ? `сегодня · ${WEEKDAY_RU[todayKey] || todayKey}`
    : "";

  (data.mixes || []).forEach((m) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mix-card";
    if (m.kind === "for_you" || m.kind === "daily" || m.kind === "favorites") btn.classList.add("highlight");
    if (m.kind === "new_releases") btn.classList.add("tone-b");
    if (m.kind === "later") btn.classList.add("tone-c");
    if (m.kind === "favorites") btn.classList.add("tone-fav");
    if (m.today) btn.classList.add("today-card", "highlight");
    if (!m.ready && m.kind !== "later" && m.kind !== "favorites") btn.classList.add("dim");
    btn.innerHTML = `
      ${coverStyle(m)}
      <strong>${escapeHtml(m.title)}</strong>
      <span>${escapeHtml(m.subtitle || "")}</span>
      <div class="mix-meta">${escapeHtml(metaLabel(m))}</div>`;
    btn.onclick = () => {
      playMix(m.kind, btn).catch((e) => toast(e.message || String(e)));
    };
    if (String(m.kind).startsWith("weekday_")) week.appendChild(btn);
    else main.appendChild(btn);
  });
  wireAllShelves();
}

async function ensureLibrary() {
  if (library.length) return library;
  library = await api("/api/library");
  return library;
}

function makeHeart(on, onClick) {
  const h = document.createElement("button");
  h.type = "button";
  h.className = "card-heart" + (on ? " on" : "");
  h.textContent = on ? "в любимых" : "любимое";
  h.title = on ? "Убрать из любимых" : "В любимые";
  h.onclick = (e) => {
    e.stopPropagation();
    onClick();
  };
  return h;
}

function canManageLibraryFiles() {
  return !multiUser || !!account?.user?.roles?.includes("admin");
}

async function moveLibraryGroupToTrash({ type, artist = "", album = "", trackIds = [], label }) {
  if (!canManageLibraryFiles()) return false;
  const ids = [...new Set(trackIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) {
    toast("В этой группе нет треков");
    return false;
  }
  const tracksLabel = `${ids.length} ${ruPlural(ids.length, "трек", "трека", "треков")}`;
  if (!confirm(`Переместить ${label} и ${tracksLabel} в корзину на 14 дней?`)) return false;
  const result = await api("/api/library/delete", {
    method: "POST",
    body: JSON.stringify({ type, artist, album, track_ids: ids }),
  });
  window.dispatchEvent(new Event("musik-trash-updated"));
  window.dispatchEvent(new Event("musik-library-changed"));
  library = [];
  await loadLibrary();
  toast(`Перемещено в корзину: ${result.deleted || ids.length}`);
  return true;
}

function makeLibraryDeleteButton(options) {
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "tiny trash-action";
  remove.textContent = "В корзину";
  remove.onclick = async (event) => {
    event.stopPropagation();
    remove.disabled = true;
    try {
      await moveLibraryGroupToTrash(options);
    } catch (error) {
      toast(error.message || String(error));
    } finally {
      remove.disabled = false;
    }
  };
  return remove;
}

function renderEntityShelf(el, items, kind) {
  if (!el) return;
  el.innerHTML = "";
  items.forEach((item) => {
    const grouped = kind === "artist" || kind === "album";
    const btn = document.createElement(grouped ? "div" : "button");
    if (grouped) {
      btn.setAttribute("role", "button");
      btn.tabIndex = 0;
      btn.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          btn.click();
        }
      });
    } else {
      btn.type = "button";
    }
    if (kind === "artist") {
      const on = favoriteArtists.has(item.artist);
      btn.className = "mix-card entity-card artist-card";
      btn.innerHTML = `
        ${entityCoverHtml(artistPhoto(item.artist) || item.cover || item.artwork, item.artist, true)}
        <strong>${escapeHtml(item.artist)}</strong>
        <span>артист</span>
        <div class="mix-meta">${item.tracks} треков</div>`;
      btn.appendChild(
        makeHeart(on, () =>
          toggleFavorite({ type: "artist", artist: item.artist }, { withLike: false }).then(() =>
            renderEntityShelf(el, items, kind)
          )
        )
      );
      if (canManageLibraryFiles()) btn.appendChild(makeLibraryDeleteButton({
        type: "artist",
        artist: item.artist,
        trackIds: tracksOfArtist(item.artist).map((track) => track.id),
        label: `артиста «${item.artist}»`,
      }));
      btn.onclick = () => openArtist(item.artist);
    } else if (kind === "album") {
      const on = favoriteAlbums.has(albumKey(item.artist, item.album));
      btn.className = "mix-card entity-card";
      btn.innerHTML = `
        ${entityCoverHtml(item.cover || item.artwork, item.album)}
        <strong>${escapeHtml(item.album)}</strong>
        <span>${escapeHtml(item.artistLabel || item.artist)}</span>
        <div class="mix-meta">${item.tracks || ""} ${item.explanation ? "" : "треков"}</div>
        ${item.explanation ? `<div class="why-line">${escapeHtml(item.explanation)}</div>` : ""}`;
      btn.appendChild(
        makeHeart(on, () =>
          toggleFavorite(
            { type: "album", artist: item.artist, album: item.album },
            { withLike: false }
          ).then(() => renderEntityShelf(el, items, kind))
        )
      );
      if (canManageLibraryFiles()) btn.appendChild(makeLibraryDeleteButton({
        type: "album",
        artist: item.artist,
        album: item.album,
        trackIds: tracksOfAlbum(item.artist, item.album).map((track) => track.id),
        label: `альбом «${item.album}»`,
      }));
      btn.onclick = () =>
        playFixed({ artist: item.artist, album: item.album }).catch((e) =>
          toast(e.message || String(e))
        );
    } else {
      btn.className = "mix-card entity-card track-card";
      const id = item.id || item.track_id;
      const fav = favoriteIds.has(id);
      btn.innerHTML = `
        ${entityCoverHtml(item.artwork, item.title)}
        <strong>${escapeHtml(item.title)}</strong>
        <span>${escapeHtml(item.artist || "")}</span>
        <div class="mix-meta">${fav ? "в любимых · " : ""}${
          item.explanation ? escapeHtml(item.explanation) : fmtTime(item.duration || 0)
        }</div>`;
      btn.appendChild(
        makeHeart(fav, () =>
          toggleFavorite({ type: "track", track_id: id }, { withLike: false }).then(() =>
            renderEntityShelf(el, items, kind)
          )
        )
      );
      btn.onclick = () =>
        playFixed({ track_id: id, name: item.title }).catch((e) =>
          toast(e.message || String(e))
        );
    }
    el.appendChild(btn);
  });
  requestAnimationFrame(() => updateShelfNav(el));
}

function emptyShelfCard(el, title, sub) {
  el.innerHTML = "";
  const empty = document.createElement("button");
  empty.type = "button";
  empty.className = "mix-card entity-card track-card dim";
  empty.innerHTML = `
    <div class="cover-blob blob-b"></div>
    <strong>${escapeHtml(title)}</strong>
    <span>${escapeHtml(sub)}</span>
    <div class="mix-meta">любимое</div>`;
  el.appendChild(empty);
  updateShelfNav(el);
}

async function loadHomeFavorites() {
  const data = await loadFavorites();
  const hint = $("fav-hint");
  const c = data.counts || {};
  if (hint) {
    hint.textContent = `${c.tracks || 0} песен · ${c.artists || 0} артистов · ${c.albums || 0} альбомов`;
  }

  const songs = $("home-favorites");
  if (songs) {
    if (!data.tracks?.length) {
      emptyShelfCard(songs, "Пока пусто", "Жми «любимое» в плеере — песня появится здесь");
    } else {
      const items = data.tracks.map((row) => {
        const t = row.track || row;
        return {
          id: t.id || row.track_id,
          title: t.title,
          artist: t.artist || row.artist,
          artwork: t.artwork,
          duration: t.duration || row.duration,
        };
      });
      renderEntityShelf(songs, items, "track");
      // play as favorites mix when clicking — override
      [...songs.querySelectorAll(".mix-card")].forEach((btn, i) => {
        const id = items[i].id;
        btn.onclick = () =>
          playMix("favorites", null, { track_id: id }).catch((e) =>
            toast(e.message || String(e))
          );
      });
    }
  }

  const arts = $("home-fav-artists");
  if (arts) {
    if (!data.artists?.length) {
      emptyShelfCard(arts, "Нет любимых артистов", "кнопка «любимое» на карточке");
    } else {
      renderEntityShelf(
        arts,
        data.artists.map((a) => ({
          artist: a.artist,
          tracks: a.tracks,
          cover: a.artwork,
        })),
        "artist"
      );
    }
  }

  const albs = $("home-fav-albums");
  if (albs) {
    if (!data.albums?.length) {
      emptyShelfCard(albs, "Нет любимых альбомов", "кнопка «любимое» на карточке");
    } else {
      renderEntityShelf(
        albs,
        data.albums.map((a) => ({
          artist: a.artist,
          album: a.album,
          tracks: a.tracks,
          cover: a.artwork,
        })),
        "album"
      );
    }
  }
}

async function loadSimilarRecs() {
  const el = $("home-similar");
  const hint = $("rec-hint");
  if (!el) return;
  const data = await api("/api/recommend/favorites");
  if (hint) {
    hint.textContent = data.empty
      ? "сначала добавь любимое"
      : data.explanation || "по звучанию";
  }
  if (data.empty || !data.tracks?.length) {
    emptyShelfCard(el, "Мало данных", "Добавь любимые песни / артистов / альбомы");
    return;
  }
  // mix tracks + a few artists/albums in one shelf
  const items = [];
  (data.tracks || []).slice(0, 16).forEach((t) => items.push({ ...t, _kind: "track" }));
  (data.artists || []).slice(0, 6).forEach((a) =>
    items.push({
      artist: a.artist,
      tracks: a.tracks,
      cover: a.artwork,
      explanation: a.explanation,
      _kind: "artist",
    })
  );
  (data.albums || []).slice(0, 6).forEach((a) =>
    items.push({
      artist: a.artist,
      album: a.album,
      tracks: a.tracks,
      cover: a.artwork,
      explanation: a.explanation,
      _kind: "album",
    })
  );
  el.innerHTML = "";
  items.forEach((item) => {
    if (item._kind === "artist") {
      const wrap = document.createElement("div");
      wrap.style.display = "contents";
      renderEntityShelf(el, [item], "artist");
    } else if (item._kind === "album") {
      renderEntityShelf(el, [item], "album");
    } else {
      renderEntityShelf(el, [item], "track");
    }
  });
  // re-render cleanly once
  el.innerHTML = "";
  items.forEach((item) => {
    const tmp = document.createElement("div");
    if (item._kind === "artist") renderEntityShelf(tmp, [item], "artist");
    else if (item._kind === "album") renderEntityShelf(tmp, [item], "album");
    else renderEntityShelf(tmp, [item], "track");
    while (tmp.firstChild) el.appendChild(tmp.firstChild);
  });
  requestAnimationFrame(() => updateShelfNav(el));
}

async function loadHomeCatalog() {
  const favsP = loadFavorites();
  const [artistsRes, albumsRes, tracks] = await Promise.all([
    api("/api/artists?limit=28"),
    api("/api/albums?limit=28"),
    api("/api/library?limit=36"),
  ]);
  await favsP;
  renderEntityShelf($("home-artists"), artistsRes.artists || [], "artist");
  renderEntityShelf($("home-albums"), albumsRes.albums || [], "album");
  loadGamesShelf().catch(console.error);
  loadHomeHero().catch(console.error);
  loadOnThisDay().catch(console.error);
  renderEntityShelf($("home-tracks"), Array.isArray(tracks) ? tracks : [], "track");
  homeHydrated = true;
  wireAllShelves();
  loadHomeFavorites().catch(console.error);
  loadSimilarRecs().catch(console.error);
  ensureLibrary().catch(console.error);
}

async function loadGamesShelf() {
  const games = mergeGameAlbums((await loadGameAlbumKeys()).filter(isGameAlbum));
  const section = $("games-shelf");
  if (section) section.hidden = !games.length;
  renderEntityShelf($("home-games"), games, "album");
}

const HOME_MOODS = ["Фокус", "Эпик", "Ночь", "Джаз", "Спокойно"];

async function startMood(name, btn) {
  btn?.classList.add("busy");
  try {
    const list = (await api("/api/contexts")).contexts || [];
    let ctx = list.find((c) => (c.name || "").toLowerCase() === name.toLowerCase());
    if (!ctx) {
      ctx = await api("/api/contexts", {
        method: "POST",
        body: JSON.stringify({ name, kind: "mood", influence: 1, learning_enabled: true }),
      });
    }
    await startRadio();
    if (sessionId && ctx?.context_id) {
      await api(`/api/contexts/${ctx.context_id}/activate`, {
        method: "POST",
        body: JSON.stringify({ session_id: sessionId }),
      });
    }
    toast(`Радио: ${name}`);
  } catch (e) {
    toast(e.message || String(e));
  } finally {
    btn?.classList.remove("busy");
  }
}

async function loadHomeHero() {
  const moods = $("home-moods");
  if (moods && !moods.childElementCount) {
    HOME_MOODS.forEach((name) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mood-chip";
      b.textContent = name;
      b.onclick = () => startMood(name, b);
      moods.appendChild(b);
    });
  }
  const box = $("home-taste");
  if (!box) return;
  const p = await api("/api/profile");
  const top = (p.top_artists || []).slice(0, 4);
  const total = top.reduce((n, a) => n + (a.count || 0), 0);
  if (!total) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML =
    `<div class="taste-kicker">Сейчас в профиле</div>` +
    top
      .map((a) => {
        const pctv = Math.round((100 * a.count) / total);
        return `<div class="taste-row"><span>${escapeHtml(a.artist)}</span><span class="taste-pct">${pctv}%</span>
          <div class="taste-bar"><i style="width:${pctv}%"></i></div></div>`;
      })
      .join("");
}

async function showTips(kind) {
  const path = kind === "new" ? "/api/discover/albums" : "/api/discover/resurfaced";
  const panel = $("tips-panel");
  panel.classList.remove("hidden");
  panel.innerHTML = '<p class="sub">Загрузка…</p>';
  const data = await api(path);
  panel.innerHTML = "";
  if (!data.tips?.length) {
    panel.innerHTML = '<p class="sub">Пусто. Обнови миксы или добавь музыку в библиотеку.</p>';
    return;
  }
  data.tips.forEach((t) => {
    const div = document.createElement("div");
    div.className = "tip";
    const ids = t.track_ids || [];
    div.innerHTML = `<div>
        <h4>${escapeHtml(t.artist || "")} — ${escapeHtml(t.album || "")}</h4>
        <p>${escapeHtml(t.explanation || "")}</p>
      </div>
      <button type="button" class="btn primary">Слушать альбом</button>`;
    div.querySelector("button").onclick = () => {
      if (!ids.length) return;
      playFixed({
        track_ids: ids,
        name: `${t.artist || ""} — ${t.album || "альбом"}`.trim(),
      }).catch((e) => toast(e.message || String(e)));
    };
    panel.appendChild(div);
  });
}

function setLibTab(tab) {
  libTab = tab;
  document.body.classList.toggle("map-view", hasAuroraLayout() && tab === "map" && !!$("view-library")?.classList.contains("active"));
  if ($("view-library")?.classList.contains("active")) syncCollectionShortcuts(tab);
  const title = $("lib-title");
  if (title) title.textContent = tab === "map" ? "Карта" : document.body.dataset.nav === "search" ? "Поиск" : title.dataset.defaultTitle || "Коллекция";
  document.querySelectorAll("#view-library .seg-btn").forEach((b) => {
    const active = b.dataset.lib === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  requestAnimationFrame(updateAuroraSegIndicator);
  requestAnimationFrame(updateNowTabIndicator);
  const ph = $("lib-filter");
  if (ph) {
    ph.placeholder =
      tab === "artists" && libArtist
        ? "Поиск по трекам артиста…"
        : tab === "artists"
        ? "Поиск артиста…"
        : tab === "albums"
          ? "Поиск альбома…"
          : tab === "games"
            ? "Поиск игры…"
          : tab === "favorites"
            ? "Поиск в избранном…"
            : "Артист, трек, альбом…";
  }
  libSort = fillSortSelect($("lib-sort"), tab === "games" ? "albums" : tab === "artists" && libArtist ? "artist-page" : tab, libSort);
  renderLib(ph?.value || "");
}

function syncCollectionShortcuts(target) {
  document.querySelectorAll("[data-collection-shortcut]").forEach((button) => {
    const active = button.dataset.collectionShortcut === target;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
}

function updateAuroraSegIndicator() {
  if (!hasAuroraLayout()) return;
  const seg = document.querySelector("#view-library .seg");
  const active = seg?.querySelector(".seg-btn.active:not([hidden])");
  if (!seg || !active) return;
  seg.style.setProperty("--seg-x", `${active.offsetLeft}px`);
  seg.style.setProperty("--seg-w", `${active.offsetWidth}px`);
  seg.classList.add("indicator-ready");
}

async function loadLibrary() {
  if (!gameAlbumKeys.size) await loadGameAlbumKeys().catch(() => {});
  library = await api("/api/library");
  await Promise.all([loadFavorites(), loadArtistPhotos()]);
  const { artists, albums } = groupCatalog(library);
  libCountText = `${library.length} треков · ${artists.length} артистов · ${albums.length} альбомов · ${favoriteIds.size} в любимых`;
  $("lib-count").textContent = libCountText;
  setLibTab(libTab);
}

function renderLib(q) {
  const qq = q.trim().toLowerCase();
  const ul = $("lib-list");
  const grid = $("lib-grid");
  if (!ul || !grid) return;
  const mapEl = $("lib-map");
  if (mapEl) {
    const onMap = libTab === "map";
    mapEl.hidden = !onMap;
    const tools = document.querySelector("#view-library .lib-tools");
    if (tools) tools.style.display = onMap ? "none" : "";
    if (onMap) {
      ul.hidden = true;
      grid.hidden = true;
      $("lib-artist-head").hidden = true;
      showLibraryMap();
      return;
    }
    if (libCountText) $("lib-count").textContent = libCountText;
    if (mapEl.classList.contains("is-full")) setMapFull(false);
  }
  const artistPage = libTab === "artists" && !!libArtist;
  $("lib-artist-head").hidden = !artistPage;
  if (artistPage) {
    renderArtistPage(qq);
    return;
  }

  if (libTab === "tracks" || libTab === "favorites") {
    ul.hidden = false;
    grid.hidden = true;
    grid.innerHTML = "";
    ul.innerHTML = "";
    const source =
      libTab === "favorites" ? library.filter((t) => favoriteIds.has(t.id)) : library;
    if (libTab === "tracks" && !source.length && !qq) {
      ul.innerHTML =
        '<li class="sub" style="padding:.8rem 0">Пока пусто. Добавь музыку во вкладке «Загрузка».</li>';
      return;
    }
    if (libTab === "favorites" && !source.length) {
      ul.innerHTML = '<li class="sub" style="padding:.8rem 0">Избранное пусто — жми «любимое» в плеере</li>';
      return;
    }
    renderTrackRows(
      ul,
      sortTracks(
        source.filter((t) => !qq || `${t.artist} ${t.title} ${t.album}`.toLowerCase().includes(qq)),
        libSort
      ).slice(0, 400)
    );
    return;
  }

  ul.hidden = true;
  ul.innerHTML = "";
  grid.hidden = false;
  grid.innerHTML = "";
  const { artists, albums } = groupCatalog(library);

  if (libTab === "artists") {
    sortArtists(
      artists.filter((a) => !qq || a.artist.toLowerCase().includes(qq)),
      libSort
    ).forEach((a) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lib-tile artist";
        btn.innerHTML = `
          ${tileArtHTML(artistPhoto(a.artist) || a.cover, a.artist)}
          <strong>${escapeHtml(a.artist)}</strong>
          <span>${a.tracks} треков</span>
          <div class="mix-meta">
            <span class="tile-count">открыть</span>
            <span class="tile-actions">
              <span class="tiny tile-pl" data-act="radio">радио</span>
              <span class="tiny tile-pl" data-act="playlist">в плейлист</span>
              ${canManageLibraryFiles() ? '<span class="tiny tile-delete" data-act="delete">в корзину</span>' : ""}
            </span>
          </div>`;
        btn.onclick = (e) => {
          if (e.target.closest("[data-act=radio]")) {
            e.preventDefault();
            startRadio({ artist: a.artist }).catch((err) => toast(err.message || String(err)));
            return;
          }
          if (e.target.closest("[data-act=playlist]")) {
            e.preventDefault();
            pickPlaylistForTracks(tracksOfArtist(a.artist).map((t) => t.id)).catch((err) =>
              toast(err.message || String(err))
            );
            return;
          }
          if (e.target.closest("[data-act=delete]")) {
            e.preventDefault();
            moveLibraryGroupToTrash({
              type: "artist",
              artist: a.artist,
              trackIds: tracksOfArtist(a.artist).map((track) => track.id),
              label: `артиста «${a.artist}»`,
            }).catch((err) => toast(err.message || String(err)));
            return;
          }
          // Opening an artist only shows the tracks; playback is an explicit button.
          openArtist(a.artist);
        };
        grid.appendChild(btn);
      });
    return;
  }

  const pool = libTab === "games" ? mergeGameAlbums(albums.filter(isGameAlbum)) : albums;
  const shown = sortAlbums(
    pool.filter((al) => !qq || `${al.artist} ${al.album}`.toLowerCase().includes(qq)),
    libSort
  );
  if (libTab === "games" && !shown.length && !qq) {
    grid.innerHTML =
      '<p class="sub" style="padding:.8rem 0">Саундтреков пока нет. Купленные в Steam и GOG подтянутся сами.</p>';
    return;
  }
  shown.forEach((al) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lib-tile";
      btn.innerHTML = `
        ${tileArtHTML(al.cover, al.album)}
        <strong>${escapeHtml(al.album)}</strong>
        <span>${escapeHtml(al.artistLabel || al.artist)}</span>
        <div class="mix-meta">
          <span class="tile-count">${al.tracks} треков</span>
          <span class="tile-actions">
            <span class="tiny tile-pl" data-act="radio">радио</span>
            <span class="tiny tile-pl" data-act="playlist">в плейлист</span>
            ${canManageLibraryFiles() ? '<span class="tiny tile-delete" data-act="delete">в корзину</span>' : ""}
          </span>
        </div>`;
      btn.onclick = (e) => {
        if (e.target.closest("[data-act=radio]")) {
          e.preventDefault();
          startRadio({ artist: al.artist, album: al.album }).catch((err) =>
            toast(err.message || String(err))
          );
          return;
        }
        if (e.target.closest("[data-act=playlist]")) {
          e.preventDefault();
          pickPlaylistForTracks(tracksOfAlbum(al.artist, al.album).map((t) => t.id)).catch((err) =>
            toast(err.message || String(err))
          );
          return;
        }
        if (e.target.closest("[data-act=delete]")) {
          e.preventDefault();
          moveLibraryGroupToTrash({
            type: "album",
            artist: al.artist,
            album: al.album,
            trackIds: tracksOfAlbum(al.artist, al.album).map((track) => track.id),
            label: `альбом «${al.album}»`,
          }).catch((err) => toast(err.message || String(err)));
          return;
        }
        playFixed({ artist: al.artist, album: al.album }).catch((err) => toast(err.message || String(err)));
      };
      grid.appendChild(btn);
    });
}

// Artist page inside the library: header with explicit play/radio buttons and
// the artist's tracks. Nothing starts playing until the user picks something.
function ruPlural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function renderArtistPage(qq) {
  const ul = $("lib-list");
  const grid = $("lib-grid");
  const tracks = tracksOfArtist(libArtist);
  const albumCount = new Set(tracks.map((t) => (t.album || "").trim()).filter(Boolean)).size;
  $("lib-artist-name").textContent = libArtist;
  const photo = artistPhoto(libArtist);
  const photoBox = $("lib-artist-photo");
  photoBox.hidden = !photo;
  photoBox.innerHTML = photo ? coverImgHTML(thumbURL(photo, 256), 256, 256) : "";
  $("lib-artist-meta").textContent = `${tracks.length} ${ruPlural(tracks.length, "трек", "трека", "треков")}${albumCount ? ` · ${albumCount} ${ruPlural(albumCount, "альбом", "альбома", "альбомов")}` : ""}`;
  grid.hidden = true;
  grid.innerHTML = "";
  ul.hidden = false;
  ul.innerHTML = "";
  if (!tracks.length) {
    ul.innerHTML = '<li class="sub" style="padding:.8rem 0">У артиста нет треков в библиотеке</li>';
    return;
  }
  renderTrackRows(
    ul,
    sortTracks(
      tracks.filter((t) => !qq || `${t.title} ${t.album}`.toLowerCase().includes(qq)),
      libSort
    ),
    { listName: libArtist }
  );
}

function openArtist(name) {
  libTab = "artists";
  libArtist = name;
  const filter = $("lib-filter");
  if (filter) filter.value = "";
  setView("library");
  window.scrollTo(0, 0);
}

// listName: when set, clicking a title plays the whole shown list starting at
// that track (artist page) instead of the single track.
function renderTrackRows(ul, tracks, { listName = "" } = {}) {
  const playRow = (t) =>
    listName
      ? playFixed({ track_ids: tracks.map((x) => x.id), start_track_id: t.id, name: listName })
      : playFixed({ track_id: t.id, name: t.title });
  tracks.forEach((t) => {
    const li = document.createElement("li");
    const aurora = hasAuroraLayout();
    li.className = `track-row${aurora ? " aurora-track-row" : ""}`;
    const isFav = favoriteIds.has(t.id);
    const art = trackArtURL(t);
    const letter = escapeHtml((t.title || t.artist || "?").slice(0, 1).toUpperCase());
    const trackLabel = aurora
      ? `<span class="track-cover" data-letter="${letter}">${
          art ? `<img src="${escapeHtml(art)}" alt="" width="96" height="96" loading="lazy" decoding="async" onerror="this.remove()">` : ""
        }</span>
        <button type="button" class="linkish track-main">
          <strong>${t.ready === false ? "… " : ""}${escapeHtml(t.title || `#${t.id}`)}</strong>
          <small>${escapeHtml(t.artist || "Неизвестный исполнитель")}</small>
        </button>`
      : `<button type="button" class="linkish">${t.ready === false ? "… " : ""}${escapeHtml(t.artist)} — ${escapeHtml(t.title)}</button>`;
    li.innerHTML = `
      ${trackLabel}
      <span class="listen-mark">${escapeHtml(listenMark(t))}</span>
      <span class="dur">${fmtTime(t.duration || 0)}</span>
      <span class="row-actions">
        <button type="button" class="tiny" data-act="track">Трек</button>
        <button type="button" class="tiny" data-act="fav">${isFav ? "убрать" : "любимое"}</button>
        <button type="button" class="tiny" data-act="album">Альбом</button>
        <button type="button" class="tiny" data-act="artist">Артист</button>
        <button type="button" class="tiny" data-act="later">Потом</button>
        <button type="button" class="tiny" data-act="playlist">Плейлист</button>
        <button type="button" class="tiny" data-act="radio">Радио</button>
        ${canManageLibraryFiles() ? '<button type="button" class="tiny" data-act="delete">Удалить</button>' : ""}
      </span>`;
    li.querySelector(".linkish").onclick = () =>
      playRow(t).catch((e) => toast(e.message || String(e)));
    li.querySelectorAll("[data-act]").forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const act = btn.dataset.act;
        try {
          if (act === "delete") { if (!confirm(`Переместить «${t.title}» в корзину?`)) return; await api("/api/library/delete", { method: "POST", body: JSON.stringify({ type: "track", id: t.id }) }); window.dispatchEvent(new Event("musik-trash-updated")); window.dispatchEvent(new Event("musik-library-changed")); library = []; await loadLibrary(); renderLib($("lib-filter").value || ""); toast("Трек перемещён в корзину"); }
          else if (act === "track") await playFixed({ track_id: t.id, name: t.title });
          else if (act === "fav") {
            await toggleFavorite({ type: "track", track_id: t.id }, { withLike: false });
            renderLib($("lib-filter").value || "");
          } else if (act === "album") {
            if (!t.album) return toast("У трека нет альбома");
            await playFixed({ artist: t.artist, album: t.album });
          } else if (act === "artist") {
            if (!t.artist) return toast("Нет артиста");
            await playFixed({ artist: t.artist });
          } else if (act === "later") {
            await api("/api/later", { method: "POST", body: JSON.stringify({ track_id: t.id }) });
            toast("В «Потом»");
          } else if (act === "playlist") {
            await pickPlaylistForTrack(t.id);
          } else if (act === "radio") {
            await startRadio(t.id);
          }
        } catch (err) {
          toast(err.message || String(err));
        }
      };
    });
    ul.appendChild(li);
  });
}

const SOURCE_LABELS = {
  exploit: "похоже на тебя",
  transition: "часто после этой",
  explore_adjacent: "чуть в сторону",
  resurface: "давно не звучало",
  new_in_library: "новое в библиотеке",
  wildcard: "для разнообразия",
  explore: "чуть в сторону",
  radio_start: "старт радио",
  refill: "добор очереди",
  manual: "ты выбрал",
};

function sourceLabel(source) {
  if (source === "aggregate") return "общая доля";
  return SOURCE_LABELS[source] || source || "—";
}

function whyLabel(item) {
  const reason = sourceLabel(item?.source);
  if (item?.new_boost && item.source !== "new_in_library") {
    return `${reason} · свежее`;
  }
  return reason;
}

function setQueueHint(text) {
  const el = $("queue-hint");
  if (el) el.textContent = text;
}

function setNextSource(item) {
  const el = $("next-source");
  if (!el) return;
  if (!item || fixedMode) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  const label = sourceLabel(item.source);
  if (!label || label === "—") {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = "дальше · " + label;
}

function setNowSource(source) {
  const sourceEl = $("now-source");
  if (!sourceEl) return;
  if (source) {
    sourceEl.hidden = false;
    sourceEl.className = `tag source-${source}`;
    sourceEl.textContent = sourceLabel(source);
    return;
  }
  sourceEl.hidden = true;
  sourceEl.textContent = "";
  sourceEl.className = "tag";
}

function pct(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}
