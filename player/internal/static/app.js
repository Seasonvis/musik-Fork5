const $ = (id) => document.getElementById(id);

const WEEKDAY_RU = {
  weekday_mon: "пн",
  weekday_tue: "вт",
  weekday_wed: "ср",
  weekday_thu: "чт",
  weekday_fri: "пт",
  weekday_sat: "сб",
  weekday_sun: "вс",
};

function closeEventId(trackId) {
  const id = Number(trackId) || 0;
  if (!closeEvent || closeEvent.trackId !== id) {
    closeEvent = { trackId: id, eventId: randomId() };
  }
  return closeEvent.eventId;
}

function randomId() {
  // crypto.randomUUID() exists only in a secure context: over http on a LAN
  // address — the setup docs/DEPLOY.md recommends for phones — it is undefined,
  // and every event threw a TypeError. getRandomValues works there, so the
  // fallback keeps the randomness and only formats the UUID by hand.
  if (globalThis.crypto?.randomUUID) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function clientId() {
  let id = localStorage.getItem("musik_client_id");
  if (!id) {
    id = randomId();
    localStorage.setItem("musik_client_id", id);
  }
  return id;
}

function deviceId() {
  return navigator.userAgentData?.platform || navigator.platform || "web";
}

// localStorage, not sessionStorage: the session must survive closing the tab.
let sessionId = localStorage.getItem("musik_session") || null;
let current = null;
let playlist = [];
let currentQueue = [];
let queueKind = "queue"; // "queue" (radio) or "playlist" (fixed list)
let fixedMode = false;
let radioAnchor = null;
let lastProgressAt = 0;
let listenedAccum = 0;
let lastPos = 0;
let library = [];
let libTab = "tracks";
let libCountText = "";
let libArtist = null; // artist page open inside the "artists" tab
let libSort = "artist";
let plAddTab = "tracks";
let plAddSort = "artist";
let libTimer = null;
let seeking = false;
let playbackGen = 0;
let closeEvent = null; // one event_id for track_end/skip of the track now closing
let unplayableRun = 0; // tracks in a row that failed to play
let toastTimer = null;
let jobPollTimer = null;
let backgroundJobsTimer = null;
let uploadQueue = Promise.resolve();
let uploadQueueDepth = 0;
const knownJobStatuses = new Map();
let favoriteIds = new Set();
let favoriteArtists = new Set();
let favoriteAlbums = new Set(); // "artist\0album"
const trackRatings = new Map(); // track_id -> "like" | "dislike" (this browser)
let homeHydrated = false;
const wiredShelves = new WeakSet();
const shelfAnim = new WeakMap();

function albumKey(artist, album) {
  return `${artist || ""}\0${album || ""}`;
}

let authEnabled = false;
let authReady = false;
let appEnterTimer = null;
let multiUser = false;
let account = null;

function csrfHeaders() {
  const cookie = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("musik_csrf="));
  return cookie ? { "X-CSRF-Token": decodeURIComponent(cookie.slice("musik_csrf=".length)) } : {};
}

function renderAccount(me) {
  multiUser = !!me.multi_user;
  account = me.authenticated ? me : null;
  const invitation = new URLSearchParams(location.search).get("invitation");
  $("login-username").hidden = !multiUser;
  $("login-username").required = multiUser;
  $("login-password").autocomplete = invitation ? "new-password" : "current-password";
  $("login-submit").textContent = multiUser && invitation ? "Создать аккаунт" : "Войти";
  $("oidc-login").hidden = !multiUser || !me.oidc;
  $("oidc-login").href = "/api/auth/oidc/default/start" + (invitation ? `?invitation=${encodeURIComponent(invitation)}` : "");
  $("login-tagline").textContent = !multiUser ? "Введи пароль, чтобы открыть библиотеку"
    : invitation ? "Придумай имя и пароль (от 8 символов)" : "Войди по имени и паролю";
  $("account-box").hidden = !account;
  $("profile-switch-wrap").hidden = !account;
  const admin = !!account?.user?.roles?.includes("admin");
  $("invitation-box").hidden = !admin;
  $("settings-box").hidden = multiUser && !admin;
  $("oidc-link").hidden = !multiUser || !account || !me.oidc;
  $("password-form").hidden = !account?.local_account;
  document.querySelector('[data-view="upload"]').hidden = multiUser && !admin;
  if ($("btn-deezer")) $("btn-deezer").hidden = multiUser && !admin;
  if ($("lib-artist-delete")) $("lib-artist-delete").hidden = multiUser && !admin;
  if (admin && !offlineMode) refreshAdminLists().catch((error) => toast(error.message));
  if (!account) return;
  refreshDeviceTokenProfiles();
  if (!offlineMode) refreshDeviceTokens().catch((error) => toast(error.message));
  const identity = `${account.user.id}/${account.active_profile.id}`;
  if (sessionStorage.getItem("musik_identity") !== identity) {
    sessionStorage.removeItem("musik_session");
    sessionId = null;
    sessionStorage.setItem("musik_identity", identity);
  }
  document.querySelectorAll("[data-profile-switch]").forEach((select) => {
    select.replaceChildren();
    for (const profile of account.profiles) {
      const option = document.createElement("option");
      option.value = profile.id;
      option.textContent = profile.name;
      option.selected = profile.id === account.active_profile.id;
      select.append(option);
    }
  });
  $("account-display").textContent = account.user.display_name;
  $("profile-active-name").value = account.active_profile.name;
  $("profile-delete").disabled = account.profiles.length < 2;
}

function adminRow(label, detail) {
  const row = document.createElement("div");
  row.className = "admin-row";
  const title = document.createElement("strong");
  title.textContent = label;
  const subtitle = document.createElement("span");
  subtitle.textContent = detail;
  row.append(title, subtitle);
  return row;
}

function refreshDeviceTokenProfiles() {
  const select = $("device-token-profile");
  if (!select || !account) return;
  select.replaceChildren();
  for (const profile of account.profiles) {
    const option = document.createElement("option");
    option.value = profile.id;
    option.textContent = profile.is_default ? `${profile.name} · основной` : profile.name;
    option.selected = profile.is_default;
    select.append(option);
  }
}
function deviceDate(value) {
  if (!value) return "ещё не использовался";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function showDeviceTokenSecret(secret, qr) {
  $("device-token-secret").value = secret;
  // The server renders the QR (musik://connect with this token) as SVG.
  $("device-token-qr").innerHTML = qr || "";
  $("device-token-qr").hidden = !qr;
  $("device-token-created").hidden = false;
  $("device-token-created").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function deviceTokenRow(token) {
  const row = adminRow(token.name || "Устройство", `Профиль: ${token.profile_name}\nСоздан: ${deviceDate(token.created_at)}\nПоследнее использование: ${deviceDate(token.last_used_at)}\nДействует до: ${deviceDate(token.expires_at)}${token.revoked_at ? `\nОтозван: ${deviceDate(token.revoked_at)}` : ""}`);
  row.classList.add("device-token-row");
  if (!token.revoked_at) {
    const replace = document.createElement("button");
    replace.className = "btn";
    replace.type = "button";
    replace.textContent = "Заменить";
    replace.onclick = async () => {
      if (!confirm(`Выпустить новый токен для «${token.name}»? Текущий перестанет работать.`)) return;
      replace.disabled = true;
      try {
        const result = await api(`/api/account/device-tokens/${encodeURIComponent(token.id)}/replace`, { method: "POST", body: "{}" });
        showDeviceTokenSecret(result.token, result.qr);
        await refreshDeviceTokens();
      } catch (error) { toast(error.message); }
      finally { replace.disabled = false; }
    };
    const revoke = document.createElement("button");
    revoke.className = "btn danger";
    revoke.type = "button";
    revoke.textContent = "Отозвать";
    revoke.onclick = async () => {
      if (!confirm(`Отозвать токен устройства «${token.name}»?`)) return;
      revoke.disabled = true;
      try {
        await api(`/api/account/device-tokens/${encodeURIComponent(token.id)}`, { method: "DELETE" });
        await refreshDeviceTokens();
      } catch (error) { toast(error.message); }
      finally { revoke.disabled = false; }
    };
    row.append(replace, revoke);
  }
  return row;
}

async function refreshDeviceTokens() {
  if (!multiUser || !account) return;
  const data = await api("/api/account/device-tokens");
  const list = $("device-token-list");
  list.replaceChildren();
  for (const token of data.tokens || []) list.append(deviceTokenRow(token));
  if (!list.childElementCount) {
    const empty = document.createElement("p");
    empty.className = "sub";
    empty.textContent = "Пока нет выданных токенов.";
    list.append(empty);
  }
}

async function refreshAdminLists() {
  if (!multiUser || !account?.user?.roles?.includes("admin")) return;
  const [users, invitations] = await Promise.all([
    api("/api/admin/users"),
    api("/api/admin/invitations"),
  ]);
  const userList = $("admin-users");
  userList.replaceChildren();
  for (const user of users) {
    const row = adminRow(user.display_name || "Пользователь", `${user.id} · профилей: ${user.profiles}`);
    const status = document.createElement("select");
    status.setAttribute("aria-label", `Статус ${user.display_name || user.id}`);
    for (const [value, label] of [["active", "Активен"], ["disabled", "Отключён"]]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      status.append(option);
    }
    status.value = user.status;
    const adminLabel = document.createElement("label");
    const admin = document.createElement("input");
    admin.type = "checkbox";
    admin.checked = user.admin;
    adminLabel.append(admin, document.createTextNode(" Администратор"));
    const save = document.createElement("button");
    save.className = "btn";
    save.type = "button";
    save.textContent = "Сохранить";
    save.onclick = async () => {
      try {
        await api(`/api/admin/users/${encodeURIComponent(user.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: status.value, admin: admin.checked }),
        });
        await ensureAuth();
        await refreshAdminLists();
        toast("Доступ обновлён");
      } catch (error) { toast(error.message); }
    };
    row.append(status, adminLabel, save);
    userList.append(row);
  }
  const inviteList = $("admin-invitations");
  inviteList.replaceChildren();
  for (const invitation of invitations) {
    const pending = !invitation.consumed_at && !invitation.revoked_at && Date.parse(invitation.expires_at) > Date.now();
    const state = invitation.consumed_at ? "Использовано" : invitation.revoked_at ? "Отозвано" : pending ? "Ожидает входа" : "Истекло";
    const row = adminRow(invitation.email || "Без привязки к email", `${state} · до ${new Date(invitation.expires_at).toLocaleString()}`);
    if (pending) {
      const revoke = document.createElement("button");
      revoke.className = "btn danger";
      revoke.type = "button";
      revoke.textContent = "Отозвать";
      revoke.onclick = async () => {
        try {
          await api(`/api/admin/invitations/${encodeURIComponent(invitation.id)}`, { method: "DELETE" });
          await refreshAdminLists();
        } catch (error) { toast(error.message); }
      };
      row.append(revoke);
    }
    inviteList.append(row);
  }
  if (!users.length) userList.textContent = "Пользователей пока нет";
  if (!invitations.length) inviteList.textContent = "Приглашений пока нет";
}

function showLogin(message) {
  const gate = $("login-gate");
  if (!gate) return;
  gate.hidden = false;
  document.body.classList.add("locked");
  window.clearTimeout(appEnterTimer);
  document.body.classList.remove("app-entering");
  const err = $("login-error");
  if (message) {
    err.hidden = false;
    err.textContent = message;
  } else {
    err.hidden = true;
  }
  $("login-password")?.focus();
}

function hideLogin() {
  const gate = $("login-gate");
  if (gate) gate.hidden = true;
  document.body.classList.add("app-entering");
  document.body.classList.remove("app-pending");
  document.body.classList.remove("locked");
  window.clearTimeout(appEnterTimer);
  appEnterTimer = window.setTimeout(() => document.body.classList.remove("app-entering"), 800);
  $("btn-logout").hidden = !authEnabled;
  $("btn-logout-profile").hidden = !authEnabled;
}

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...csrfHeaders(), ...(opts.headers || {}) };
  const res = await fetch(path, {
    credentials: "same-origin",
    ...opts,
    headers,
  });
  if (res.status === 401 && !path.startsWith("/api/auth/")) {
    showLogin("Нужен вход");
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const t = await res.text();
      try {
        const j = JSON.parse(t);
        msg = j.error || t || msg;
      } catch (_) {
        msg = t || msg;
      }
    } catch (_) {}
    throw new Error(msg);
  }
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("json")) return res.json();
  return null;
}

async function ensureAuth() {
  let me;
  try {
    me = await api("/api/auth/me");
    offlineMode = false;
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    try { me = JSON.parse(localStorage.getItem(OFFLINE_IDENTITY_KEY) || "null"); } catch (_) {}
    if (!me?.ok) throw new Error("Для прослушивания без сети сначала войди онлайн и скачай плейлист");
    offlineMode = true;
  }
  renderAccount(me);
  authEnabled = !!me.auth_enabled;
  if (!authEnabled || me.ok) {
    if (!offlineMode) {
      try { localStorage.setItem(OFFLINE_IDENTITY_KEY, JSON.stringify(me)); } catch (_) {}
    }
    hideLogin();
    authReady = true;
    return true;
  }
  showLogin();
  authReady = false;
  return false;
}

async function doLogin(password) {
  const invitation = multiUser && new URLSearchParams(location.search).get("invitation");
  await api(invitation ? "/api/auth/register" : "/api/auth/login", {
    method: "POST",
    body: JSON.stringify(multiUser ? { username: $("login-username").value, password, invitation } : { password }),
  });
  if (multiUser) { location.replace("/"); return; }
  await ensureAuth();
  await bootApp();
}

async function doLogout() {
  await api("/api/auth/logout", { method: "POST", body: "{}" });
  localStorage.removeItem(OFFLINE_IDENTITY_KEY);
  setSession(null);
  $("audio")?.pause();
  if (multiUser) { sessionStorage.removeItem("musik_identity"); location.reload(); return; }
  if (authEnabled) {
    showLogin();
    authReady = false;
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function toast(msg) {
  const el = $("toast");
  const raine = document.documentElement.dataset.ui === "rainedev";
  el.textContent = raine && typeof window.rainedevToastMessage === "function"
    ? window.rainedevToastMessage(msg) : msg;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => {
      el.hidden = true;
    }, 220);
  }, raine ? Math.min(7000, Math.max(3200, el.textContent.length * 55)) : 2200);
}

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function setSession(id) {
  sessionId = id || null;
  try {
    if (id) localStorage.setItem("musik_session", id);
    else localStorage.removeItem("musik_session");
  } catch (_) {}
}

function setSeekPct(pct) {
  $("seek").style.setProperty("--seek-pct", `${Math.max(0, Math.min(100, pct))}%`);
}

const NAV_OF_VIEW = { home: "listen", equalizer: "equalizer", editor: "editor", library: "collection", collections: "collection", profile: "me", upload: "me", player: "now" };

function hasAuroraLayout() {
  const edition = document.documentElement.dataset.edition;
  return edition === "aurora" || edition === "blakaut";
}

function setView(name, nav = NAV_OF_VIEW[name]) {
  document.body.dataset.nav = nav || "";
  document.body.classList.toggle("map-view", hasAuroraLayout() && name === "library" && libTab === "map");
  if (name === "collections") syncCollectionShortcuts("playlists");
  else if (name === "library") syncCollectionShortcuts(libTab);
  const title = $("lib-title");
  if (title) title.textContent = nav === "search" ? "Поиск" : nav === "map" ? "Карта" : title.dataset.defaultTitle || "Коллекция";
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.querySelectorAll(".tab[data-view]").forEach((b) => {
    // In Mozgolika edition primary tabs light up for their whole section and
    // secondary ones only for their own screen; the original tabs have no
    // sections and light up for their view.
    const active = !b.dataset.nav || b.classList.contains("tab-secondary") ? b.dataset.view === name : b.dataset.nav === nav;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  const el = document.getElementById("view-" + name);
  if (el) {
    // CSS owns the motion; this extra class lets a newly opened screen enter
    // smoothly without keeping an inactive view in the accessibility tree.
    el.classList.add("active", "view-enter");
    requestAnimationFrame(() => el.classList.remove("view-enter"));
  }
  if (name === "home" && !homeHydrated) {
    loadMixes().catch(console.error);
    loadHomeCatalog().catch(console.error);
  }
  if (name === "library") loadLibrary().catch(console.error);
  if (name === "collections") loadPlaylists().catch(console.error);
  if (name === "profile") {
    loadSettings().catch(console.error);
    loadInstalledThemes();
    loadProfile().catch(console.error);
    loadShares().catch(console.error);
    loadContexts().catch(console.error);
    loadRules().catch(console.error);
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function shelfMax(el) {
  return Math.max(0, el.scrollWidth - el.clientWidth);
}

function shelfPos(el) {
  const state = shelfAnim.get(el);
  if (state && state.raf) return state.target;
  return el.scrollLeft;
}

function animateShelfTo(el, target) {
  if (!el) return;
  const max = shelfMax(el);
  target = Math.max(0, Math.min(max, target));
  let state = shelfAnim.get(el);
  if (!state) {
    state = { target: el.scrollLeft, raf: 0 };
    shelfAnim.set(el, state);
  }
  state.target = target;
  updateShelfNav(el);
  if (state.raf) return;

  const tick = () => {
    const cur = el.scrollLeft;
    const diff = state.target - cur;
    if (Math.abs(diff) < 0.75) {
      el.scrollLeft = state.target;
      state.raf = 0;
      updateShelfNav(el);
      return;
    }
    // Aurora deliberately glides more slowly; the other editions keep their
    // established shelf response.
    const t = Math.min(1, Math.abs(diff) / 280);
    const aurora = hasAuroraLayout();
    const ease = aurora ? 0.065 + t * 0.09 : 0.14 + t * 0.18;
    el.scrollLeft = cur + diff * ease;
    updateShelfNav(el);
    state.raf = requestAnimationFrame(tick);
  };
  state.raf = requestAnimationFrame(tick);
}

function nudgeShelf(el, delta) {
  if (!el) return;
  animateShelfTo(el, shelfPos(el) + delta);
}

function updateShelfNav(el) {
  if (!el?.id) return;
  const max = shelfMax(el);
  const pos = shelfPos(el);
  document.querySelectorAll(`.shelf-nav[data-for="${el.id}"]`).forEach((btn) => {
    const isPrev = btn.classList.contains("prev");
    btn.disabled = max < 8 || (isPrev ? pos <= 1 : pos >= max - 1);
  });
}

function wireShelfScroll(el) {
  if (!el || wiredShelves.has(el)) return;
  wiredShelves.add(el);
  shelfAnim.set(el, { target: el.scrollLeft, raf: 0 });
  el.addEventListener(
    "scroll",
    () => {
      const state = shelfAnim.get(el);
      if (!state?.raf) {
        if (state) state.target = el.scrollLeft;
        updateShelfNav(el);
      }
    },
    { passive: true }
  );

  // resize / content changes
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => updateShelfNav(el));
    ro.observe(el);
  }
  updateShelfNav(el);
}

function wireAllShelves() {
  document.querySelectorAll(".shelf-row").forEach((el) => {
    wireShelfScroll(el);
    // content may have changed width after render
    requestAnimationFrame(() => {
      const state = shelfAnim.get(el);
      if (state && !state.raf) state.target = el.scrollLeft;
      updateShelfNav(el);
    });
  });
  document.querySelectorAll(".shelf-nav").forEach((btn) => {
    if (btn.dataset.wired) return;
    btn.dataset.wired = "1";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      const el = document.getElementById(btn.dataset.for);
      if (!el) return;
      const step = Math.max(240, Math.round(el.clientWidth * 0.85));
      const dir = btn.classList.contains("prev") ? -1 : 1;
      nudgeShelf(el, dir * step);
    });
  });
  if (!window.auroraShelfWheelWired) {
    window.auroraShelfWheelWired = true;
    document.addEventListener("wheel", (event) => {
      if (!hasAuroraLayout()) return;
      const surface = event.target instanceof Element ? event.target.closest(".shelf-rail") : null;
      const row = surface?.querySelector(".shelf-row");
      if (!row || shelfMax(row) < 8) return;
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      const max = shelfMax(row);
      const current = shelfPos(row);
      const direction = Math.sign(delta);
      const cards = [...row.children].filter((card) => card.getBoundingClientRect().width > 0);
      if (!cards.length) return;
      const leftEdge = row.getBoundingClientRect().left + parseFloat(getComputedStyle(row).paddingLeft || "0");
      const rightEdge = row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight || "0");
      let destination;
      if (direction > 0) {
        const next = cards.find((card) => card.getBoundingClientRect().left > leftEdge + 2);
        destination = next ? current + next.getBoundingClientRect().left - leftEdge : max;
      } else {
        const previous = [...cards].reverse().find((card) => card.getBoundingClientRect().right < rightEdge - 2);
        destination = previous ? current - (rightEdge - previous.getBoundingClientRect().right) : 0;
      }
      destination = Math.max(0, Math.min(max, destination));
      if (Math.abs(destination - current) < 1) return;
      event.preventDefault();
      event.stopPropagation();
      animateShelfTo(row, destination);
    }, { capture: true, passive: false });
  }
}
