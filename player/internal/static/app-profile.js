// ---- Profile → Settings: listen address, music folder, phone connection ----
// Values are saved to .env on the server and take effect after a restart; the
// panel shows what is saved and offers the restart.
let settingsData = null;
let settingsDirPath = "";
let settingsExternalIp = "";

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    // http on a LAN address is not a secure context: no clipboard API there.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch (_) {}
    ta.remove();
  }
  toast("Скопировано");
}

function splitListenAddr(addr) {
  const m = String(addr || "").match(/^(.*):(\d+)$/);
  const host = m ? m[1] : "";
  const port = m ? Number(m[2]) : 8787;
  if (!host || host === "0.0.0.0" || host === "::") return { mode: "lan", host: "", port };
  if (host === "127.0.0.1" || host === "localhost") return { mode: "local", host, port };
  return { mode: "ip", host, port };
}

async function loadSettings() {
  const box = $("settings-box");
  if (!box || (multiUser && !account?.user?.roles?.includes("admin"))) return;
  try {
    settingsData = await api("/api/settings");
  } catch (e) {
    box.innerHTML = `<p class="profile-empty">${escapeHtml(e.message || String(e))}</p>`;
    return;
  }
  renderSettings();
}

function renderSettings() {
  const box = $("settings-box");
  const s = settingsData;
  const saved = splitListenAddr(s.saved.addr);
  const ips = s.local_ips || [];
  const phone = s.phone || {};
  box.innerHTML = `
    <div class="settings-banner" id="settings-pending" ${s.restart_pending ? "" : "hidden"}>
      <span>Изменения сохранены и заработают после перезапуска сервера.</span>
      <button type="button" class="btn primary" id="settings-restart">Перезапустить сервер</button>
    </div>

    <div class="settings-section">
      <h3>Адрес сервера</h3>
      <label class="settings-radio"><input type="radio" name="listen" value="lan"> Вся домашняя сеть — открывается с телефона по Wi-Fi</label>
      <label class="settings-radio"><input type="radio" name="listen" value="internet"> Интернет — откуда угодно (мобильный интернет, другой город)</label>
      <label class="settings-radio"><input type="radio" name="listen" value="local"> Только этот компьютер</label>
      <label class="settings-radio" ${ips.length ? "" : "hidden"}><input type="radio" name="listen" value="ip"> Только адрес
        <select id="settings-ip">${ips.map((ip) => `<option>${escapeHtml(ip)}</option>`).join("")}</select></label>
      <div class="form-row">
        <label class="settings-field">Порт <input id="settings-port" type="number" min="1" max="65535"></label>
      </div>
      <label class="settings-field settings-wide"><span id="settings-public-label">Адрес для телефона и ссылок «Поделиться»</span>
        <input id="settings-public" type="text" placeholder="http://192.168.1.5:8787" autocomplete="off">
      </label>
      <div class="settings-suggest" id="settings-public-suggest"></div>
      <div class="settings-internet" id="settings-internet" hidden>
        <p>Сервер будет слушать все сети, но из интернета его откроет не он, а один из вариантов:</p>
        <ul>
          <li><b>Tailscale</b> (проще и безопаснее всего): поставь его на компьютер и телефон, войди в один аккаунт. Порт открывать не нужно, адрес — <code>http://&lt;Tailscale-IP компьютера&gt;:${saved.port}</code>.</li>
          <li><b>Cloudflare Tunnel</b>: даёт домен с HTTPS даже без белого IP. Адрес — <code>https://твой-домен</code>.</li>
          <li><b>Белый IP</b>: на роутере пробрось TCP-порт ${saved.port} на этот компьютер. Адрес — <code>http://&lt;внешний IP&gt;:${saved.port}</code>; лучше поставить перед сервером Caddy с HTTPS.</li>
        </ul>
        <p>${multiUser ? "Вход в аккаунт включён; для multi-user нужен HTTPS." : s.phone?.auth_enabled ? "Пароль включён — без него в интернет выходить нельзя." : "<b>Сейчас сервер без пароля — в интернет так выходить нельзя.</b> Задай MUSIK_PASSWORD в .env."}
          Работаешь по HTTPS — добавь в .env <code>MUSIK_SECURE_COOKIE=1</code>.</p>
      </div>
    </div>

    <div class="settings-section">
      <h3>Папка с музыкой</h3>
      <div class="form-row settings-folder-row">
        <input id="settings-library" type="text" autocomplete="off">
        <button type="button" class="btn" id="settings-browse">Выбрать…</button>
      </div>
      <div class="settings-browser" id="settings-browser" hidden></div>
      <p class="sub">После смены папки нужно пересканирование: треки из старой папки пропадут из библиотеки, история прослушиваний останется.</p>
    </div>

    <div class="profile-actions settings-save-row">
      <button type="button" class="btn primary" id="settings-save">Сохранить</button>
      <span class="sub" id="settings-hint">${escapeHtml(s.env_path || "")}</span>
    </div>

    <div class="settings-section">
      <h3>Подключение телефона</h3>
      ${
        (phone.urls || []).length
          ? `<p class="sub">Адрес сервера для приложения или браузера на телефоне:</p>
             <ul class="settings-list">${phone.urls
               .map(
                 (u) => `<li><code>${escapeHtml(u)}</code>
                   <button type="button" class="tiny" data-copy="${escapeAttr(u)}">копировать</button></li>`
               )
               .join("")}</ul>`
          : `<p class="sub">Сейчас сервер открыт только на этом компьютере — выбери «Вся домашняя сеть» выше и перезапусти.</p>`
      }
      ${
        phone.auth_enabled && phone.token
          ? `<p class="sub">API-токен (вход в приложении, заголовок <code>Authorization: Bearer …</code>):</p>
             <div class="settings-token">
               <code id="settings-token">••••••••••••••••</code>
               <button type="button" class="tiny" id="settings-token-show">показать</button>
               <button type="button" class="tiny" id="settings-token-copy">копировать</button>
             </div>`
          : multiUser
            ? `<p class="sub">Создай персональный токен и QR в блоке «Устройства» выше. Он привязан к выбранному профилю.</p>`
            : phone.auth_enabled
            ? `<p class="sub">API-токен не задан — в приложении входи по паролю.</p>`
            : `<p class="sub">Сервер работает без пароля: токен не нужен.</p>`
      }
      <div class="settings-qr" ${multiUser ? "hidden" : ""}>
        <h4>QR-код для приложения</h4>
        <div class="form-row">
          <select id="settings-qr-url"></select>
          <button type="button" class="btn" id="settings-qr-show">Показать QR</button>
        </div>
        <p class="sub" id="settings-qr-note"></p>
        <div class="settings-qr-box" id="settings-qr-box" hidden>
          <img id="settings-qr-img" alt="QR-код для подключения" width="240" height="240">
          <p class="sub">Открой приложение musik (iPhone) или Sirin Music (Android) → «Сканировать QR».
            В коде есть токен доступа — не показывай его посторонним.</p>
        </div>
      </div>
      <div class="settings-token settings-external">
        <span class="sub">Внешний IP (так компьютер виден из интернета):</span>
        <code id="settings-external-ip">…</code>
        <button type="button" class="tiny" id="settings-external-copy" hidden>копировать</button>
        <button type="button" class="tiny" id="settings-external-refresh">обновить</button>
      </div>
      <p class="sub" id="settings-external-hint"></p>
      <p class="sub">Описание API: <a href="${escapeAttr(phone.openapi || "/api/openapi.json")}" target="_blank" rel="noopener">openapi.json</a>
        · проверка: <code>curl ${escapeHtml((phone.urls || [])[0] || location.origin)}/api/health</code></p>
    </div>`;

  // 0.0.0.0 plus a public address outside the LAN is the "internet" setup.
  if (saved.mode === "lan" && s.saved.public_base_url && !isLanUrl(s.saved.public_base_url)) saved.mode = "internet";
  box.querySelectorAll('input[name="listen"]').forEach((r) => {
    r.checked = r.value === saved.mode;
    r.onchange = renderPublicSuggest;
  });
  if (saved.mode === "ip") $("settings-ip").value = saved.host;
  $("settings-ip").onchange = () => {
    box.querySelector('input[name="listen"][value="ip"]').checked = true;
    renderPublicSuggest();
  };
  $("settings-port").value = saved.port;
  $("settings-port").oninput = renderPublicSuggest;
  $("settings-public").value = s.saved.public_base_url || "";
  $("settings-library").value = s.saved.library || "";
  renderPublicSuggest();

  $("settings-browse").onclick = () => {
    const el = $("settings-browser");
    if (!el.hidden) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    browseSettingsDir($("settings-library").value.trim()).catch(() => browseSettingsDir(""));
  };
  $("settings-save").onclick = () => saveSettings().catch((e) => toast(e.message || String(e)));
  $("settings-restart").onclick = () => restartServer().catch((e) => toast(e.message || String(e)));
  box.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copyText(b.dataset.copy)));
  $("settings-external-refresh").onclick = () => loadExternalIp(true);
  $("settings-qr-url").onchange = () => showQr(!$("settings-qr-box").hidden);
  $("settings-qr-show").onclick = () => showQr($("settings-qr-box").hidden);
  $("settings-public").addEventListener("input", renderQrOptions);
  renderQrOptions();
  $("settings-external-copy").onclick = () => copyText(settingsExternalIp);
  loadExternalIp(false);
  const show = $("settings-token-show");
  if (show) {
    show.onclick = () => {
      const code = $("settings-token");
      const open = code.dataset.open === "1";
      code.textContent = open ? "••••••••••••••••" : phone.token;
      code.dataset.open = open ? "0" : "1";
      show.textContent = open ? "показать" : "скрыть";
    };
    $("settings-token-copy").onclick = () => copyText(phone.token);
  }
}

// The external address from the settings field (a domain or an IP outside the
// home network), or "" when none is set.
function externalAddress() {
  const pub = ($("settings-public")?.value || "").trim().replace(/\/+$/, "");
  return pub && !isLanUrl(pub) ? pub : "";
}

// Addresses the QR can carry. A configured external address is the address:
// the QR carries only it, in any mode. In the "internet" mode without one the
// external IP is offered; a phone on mobile data cannot reach 192.168.x.x.
function qrUrlOptions() {
  const mode = document.querySelector('#settings-box input[name="listen"]:checked')?.value;
  const port = Number($("settings-port")?.value) || 8787;
  const external = externalAddress();
  if (external) return [external];
  const out = [];
  const add = (u) => {
    if (u && !out.includes(u)) out.push(u);
  };
  if (mode === "internet") {
    if (settingsExternalIp) add(`http://${settingsExternalIp.includes(":") ? `[${settingsExternalIp}]` : settingsExternalIp}:${port}`);
    return out;
  }
  (settingsData.phone?.urls || []).forEach(add);
  return out.filter((u) => !/^https?:\/\/(127\.|localhost|\[::1\])/.test(u));
}

function renderQrOptions() {
  const sel = $("settings-qr-url");
  if (!sel) return;
  const prev = sel.value;
  const opts = qrUrlOptions();
  sel.innerHTML = opts.map((u) => `<option>${escapeHtml(u)}</option>`).join("");
  if (opts.includes(prev)) sel.value = prev;
  const internet = document.querySelector('#settings-box input[name="listen"]:checked')?.value === "internet";
  const note = $("settings-qr-note");
  sel.disabled = !opts.length;
  $("settings-qr-show").disabled = !opts.length;
  note.textContent = opts.length
    ? externalAddress()
      ? "В QR — внешний адрес из настроек: телефон подключится к нему откуда угодно."
      : internet
      ? "Режим «Интернет»: в QR только внешний адрес (домен или внешний IP)."
      : "Телефон должен быть в той же сети Wi-Fi, что и компьютер."
    : internet
      ? "Укажи внешний адрес выше (домен или IP в интернете) — без него QR не сделать."
      : "Нет адреса для телефона: выбери «Вся домашняя сеть» и перезапусти сервер.";
  if (!opts.length) $("settings-qr-box").hidden = true;
  else if (!$("settings-qr-box").hidden) showQr(true);
}

function showQr(visible) {
  const box = $("settings-qr-box");
  const url = $("settings-qr-url").value;
  box.hidden = !visible || !url;
  $("settings-qr-show").textContent = box.hidden ? "Показать QR" : "Скрыть QR";
  if (!box.hidden) $("settings-qr-img").src = `/api/settings/qr?url=${encodeURIComponent(url)}`;
}

// The server asks api.ipify.org (cached on the server for 10 minutes).
async function loadExternalIp(refresh) {
  const code = $("settings-external-ip");
  const hint = $("settings-external-hint");
  if (!code) return;
  code.textContent = "…";
  try {
    const data = await api(`/api/settings/external-ip${refresh ? "?refresh=1" : ""}`);
    settingsExternalIp = data.ip || "";
  } catch (e) {
    settingsExternalIp = "";
    code.textContent = "не удалось узнать";
    hint.textContent = "Нет связи с интернетом или сервис недоступен — нажми «обновить» позже.";
    $("settings-external-copy").hidden = true;
    return;
  }
  code.textContent = settingsExternalIp;
  $("settings-external-copy").hidden = !settingsExternalIp;
  renderQrOptions();
  const own = (settingsData.local_ips || []).includes(settingsExternalIp);
  hint.textContent = own
    ? "Этот IP назначен самому компьютеру — роутер не нужен, достаточно открыть порт в брандмауэре."
    : "Это адрес роутера. Чтобы открыть сервер из интернета, пробрось на роутере порт на этот компьютер. " +
      "Если провайдер даёт «серый» IP (общий на многих), проброс не поможет — используй Tailscale или Cloudflare Tunnel.";
  renderPublicSuggest();
}

function settingsListenAddr() {
  const mode = document.querySelector('#settings-box input[name="listen"]:checked')?.value || "lan";
  const port = Number($("settings-port").value) || 8787;
  if (mode === "local") return `127.0.0.1:${port}`;
  if (mode === "ip") return `${$("settings-ip").value}:${port}`;
  return `0.0.0.0:${port}`;
}

function isLanUrl(raw) {
  let host = "";
  try {
    host = new URL(raw).hostname;
  } catch (_) {
    return true;
  }
  if (host === "localhost" || host.endsWith(".local")) return true;
  const m = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

// One-click values for the phone address: http://<this computer's IP>:<port>.
function renderPublicSuggest() {
  const el = $("settings-public-suggest");
  if (!el) return;
  const port = Number($("settings-port").value) || 8787;
  const mode = document.querySelector('#settings-box input[name="listen"]:checked')?.value;
  const internet = mode === "internet";
  $("settings-internet").hidden = !internet;
  renderQrOptions();
  $("settings-public-label").textContent = internet
    ? "Внешний адрес сервера (домен или IP в интернете)"
    : "Адрес для телефона и ссылок «Поделиться»";
  $("settings-public").placeholder = internet ? "https://music.example.com" : "http://192.168.1.5:8787";
  const ips =
    mode === "ip"
      ? [$("settings-ip").value]
      : mode === "local"
        ? []
        : internet
          ? settingsExternalIp ? [settingsExternalIp] : []
          : settingsData.local_ips || [];
  el.innerHTML = ips
    .map((ip) => {
      const url = `http://${ip.includes(":") ? `[${ip}]` : ip}:${port}`; // IPv6 needs brackets
      return `<button type="button" class="chip" data-url="${escapeAttr(url)}">${escapeHtml(url)}</button>`;
    })
    .join("");
  el.querySelectorAll("[data-url]").forEach((b) => (b.onclick = () => ($("settings-public").value = b.dataset.url)));
}

async function browseSettingsDir(path) {
  const el = $("settings-browser");
  const data = await api(`/api/settings/dirs?path=${encodeURIComponent(path || "")}`);
  settingsDirPath = data.path || "";
  el.innerHTML = `
    <div class="settings-browser-head">
      <button type="button" class="tiny" data-dir="${escapeAttr(data.parent || "")}" ${data.path ? "" : "disabled"}>↑ выше</button>
      <code>${escapeHtml(data.path || "Диски")}</code>
      <button type="button" class="tiny primary-tiny" id="settings-pick" ${data.path ? "" : "disabled"}>Выбрать эту папку</button>
    </div>
    <div class="settings-roots">${(data.roots || [])
      .map((r) => `<button type="button" class="chip" data-dir="${escapeAttr(r.path)}">${escapeHtml(r.name)}</button>`)
      .join("")}</div>
    <ul class="settings-dirs">${
      (data.dirs || []).length
        ? data.dirs
            .map((d) => `<li><button type="button" class="linkish" data-dir="${escapeAttr(d.path)}">📁 ${escapeHtml(d.name)}</button></li>`)
            .join("")
        : '<li class="sub">Вложенных папок нет</li>'
    }</ul>`;
  el.querySelectorAll("[data-dir]").forEach((b) => {
    b.onclick = () => browseSettingsDir(b.dataset.dir).catch((e) => toast(e.message || String(e)));
  });
  $("settings-pick").onclick = () => {
    $("settings-library").value = settingsDirPath;
    el.hidden = true;
  };
}

async function saveSettings() {
  const mode = document.querySelector('#settings-box input[name="listen"]:checked')?.value;
  const publicUrl = $("settings-public").value.trim();
  if (mode === "internet" && (!publicUrl || isLanUrl(publicUrl))) {
    toast("Для доступа из интернета укажи внешний адрес: домен, Tailscale-IP или белый IP");
    $("settings-public").focus();
    return;
  }
  const body = {
    addr: settingsListenAddr(),
    public_base_url: $("settings-public").value.trim(),
    library: $("settings-library").value.trim(),
  };
  const libraryChanged = body.library !== settingsData.saved.library;
  settingsData = await api("/api/settings", { method: "PUT", body: JSON.stringify(body) });
  if (libraryChanged) settingsData.rescan_after_restart = true;
  renderSettings();
  toast(settingsData.restart_pending ? "Сохранено — нужен перезапуск" : "Сохранено");
}

// Where this page will live after the restart: the listen address or port may
// have changed.
function urlAfterRestart(s) {
  const next = splitListenAddr(s.saved.addr);
  const loopbackPage = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  if (loopbackPage || next.mode === "local") return `http://127.0.0.1:${next.port}`;
  if (next.mode === "ip") return `http://${next.host}:${next.port}`;
  return `${location.protocol}//${location.hostname}:${next.port}`;
}

async function restartServer() {
  const s = settingsData;
  if (!s.restart_supported) {
    toast("Перезапусти сервер вручную: scripts/start-musik.ps1 -Restart или scripts/musik.sh restart");
    return;
  }
  const target = urlAfterRestart(s);
  const sameOrigin = target === location.origin;
  const rescan = !!s.rescan_after_restart;
  const btn = $("settings-restart");
  btn.disabled = true;
  btn.textContent = "Перезапуск…";
  pushPlaybackState({ playing: false, keepalive: true });
  await api("/api/settings/restart", { method: "POST", body: "{}" });
  if (!sameOrigin) {
    // Another address or port: the new server is not reachable from here.
    setTimeout(() => (location.href = target), 8000);
    toast(`Сервер переезжает на ${target}`);
    return;
  }
  await new Promise((r) => setTimeout(r, 3000));
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) {
        if (rescan) await api("/api/library/rescan", { method: "POST", body: "{}" }).catch(() => {});
        location.reload();
        return;
      }
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  btn.disabled = false;
  btn.textContent = "Перезапустить сервер";
  toast("Сервер не ответил за минуту — проверь логи в папке data");
}

async function loadProfile() {
  const [p, week, memory] = await Promise.all([
    api("/api/profile"),
    api("/api/metrics/weekly"),
    api("/api/metrics/listening"),
  ]);
  renderMaturity(p.maturity);
  renderTasteCard(p);
  renderMonitor(week, memory);
  bindExploreBounds();
  loadShares().catch(console.error);
}

function renderTasteCard(p) {
  const readyAt = Math.max(1, p.ready_at || 8);
  const likes = p.n_positive || 0;
  const skips = p.n_negative || 0;
  const progress = Math.min(100, Math.round((likes / readyAt) * 100));
  const status = tasteStatus(p.maturity);
  const artists = (p.top_artists || []).map((a) =>
    `<span class="artist-chip">${escapeHtml(a.artist)}</span>`
  ).join("") || `<span class="profile-detail">Появятся после нескольких прослушиваний</span>`;
  $("profile-box").innerHTML = `
    <header class="panel-head">
      <div class="panel-title-row">
        <h3>${escapeHtml(status.title)}</h3>
        <span class="chip ${p.maturity === "ready" ? "on" : ""}">${escapeHtml(status.chip)}</span>
      </div>
      <p>${escapeHtml(status.lead)}</p>
    </header>
    <div class="taste-meter" aria-hidden="true"><i style="width:${progress}%"></i></div>
    <div class="stat-grid">
      <div class="stat"><b>${likes}</b><span>лайков</span></div>
      <div class="stat"><b>${skips}</b><span>скипов</span></div>
      <div class="stat"><b>${pct(p.explore_ratio)}</b><span>нового сейчас</span></div>
    </div>
    <div class="profile-block explore-bounds">
      <h4>Сколько нового в радио</h4>
      <p class="profile-detail">Знакомое — похожее на лайки. Новое — соседнее, забытое и случайное.</p>
      <label class="bound-row">
        <span class="bound-name">не меньше</span>
        <input class="slider" id="explore-lo" type="range" min="0" max="0.6" step="0.05" value="${Number(p.explore_lo ?? 0.1)}">
        <span class="bound-val" id="explore-lo-val"></span>
      </label>
      <label class="bound-row">
        <span class="bound-name">не больше</span>
        <input class="slider" id="explore-hi" type="range" min="0.1" max="0.8" step="0.05" value="${Number(p.explore_hi ?? 0.4)}">
        <span class="bound-val" id="explore-hi-val"></span>
      </label>
      <p class="profile-detail" id="explore-bounds-label"></p>
      <div class="profile-actions">
        <button type="button" class="btn" id="btn-explore-save">Сохранить</button>
      </div>
    </div>
    <div class="profile-block profile-artists">
      <h4>Часто играет</h4>
      <div class="artist-row">${artists}</div>
    </div>`;
}

function tasteStatus(value) {
  return {
    discovering: {
      title: "Радио ещё знакомится",
      chip: "начало",
      lead: "Слушай и скипай — так оно запоминает, что тебе заходит.",
    },
    forming: {
      title: "Вкус уже проявляется",
      chip: "учится",
      lead: "Ещё несколько лайков — и подбор станет увереннее.",
    },
    ready: {
      title: "Радио знает твой вкус",
      chip: "готово",
      lead: "Дальше оно опирается на лайки и то, что ты дослушиваешь.",
    },
  }[value] || { title: "Твой вкус", chip: "—", lead: "" };
}


function fmtListen(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h} ч ${m} мин`;
  if (m > 0) return `${m} мин`;
  return "0 мин";
}

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

function monthName(month) {
  return MONTHS[(Number(month) || 1) - 1] || "";
}

function memoryLabel(t) {
  return t.artist ? `${t.artist} — ${t.title}` : t.title || "#" + t.track_id;
}

function memoryButton(t, list) {
  return `<button type="button" class="collection-item" data-track="${t.track_id}" data-list="${list}">
    <span>${escapeHtml(memoryLabel(t))}</span>
    <span class="listen-mark">${t.plays || 0}</span>
  </button>`;
}

function playMemoryList(tracks, startId, name) {
  const ids = (tracks || []).map((t) => Number(t.track_id)).filter(Boolean);
  if (!ids.length) return Promise.resolve();
  return playFixed({ track_ids: ids, start_track_id: startId || ids[0], name });
}

async function loadOnThisDay() {
  const shelf = $("on-this-day-shelf");
  const list = $("on-this-day-list");
  if (!shelf || !list) return;
  const memory = await api("/api/metrics/listening");
  const day = memory?.on_this_day || {};
  const tracks = day.tracks || [];
  if (!tracks.length) {
    shelf.hidden = true;
    list.innerHTML = "";
    return;
  }
  shelf.hidden = false;
  const hint = $("on-this-day-hint");
  if (hint) hint.textContent = `${day.day} ${monthName(day.month)}, прошлые годы`;
  list.innerHTML = tracks
    .map(
      (t) => `<li class="track-row">
        <button type="button" class="linkish" data-track="${t.track_id}">${escapeHtml(memoryLabel(t))}</button>
        <span class="listen-mark">${t.plays || 0}</span>
      </li>`
    )
    .join("");
  list.querySelectorAll("[data-track]").forEach((btn) => {
    btn.onclick = () =>
      playMemoryList(tracks, Number(btn.dataset.track), "В этот день").catch((e) => toast(e.message || String(e)));
  });
}
function renderMonitor(week, memory) {
  const box = $("monitor-box");
  if (!box) return;
  const listen = week?.listening || {};
  const tracks = listen.top_tracks || [];
  const artists = listen.top_artists || [];
  const day = memory?.on_this_day || {};
  const dayTracks = day.tracks || [];
  const year = memory?.year || {};
  const yearTracks = year.top_tracks || [];
  const yearArtists = year.top_artists || [];
  const trackRows = tracks.length
    ? tracks.map((t) => memoryButton(t, "week")).join("")
    : `<p class="profile-detail">За неделю ещё ничего не запускалось.</p>`;
  const artistRows = artists.length
    ? `<div class="artist-row">${artists
        .map((a) => `<span class="artist-chip">${escapeHtml(a.artist)} · ${a.count || 0}</span>`)
        .join("")}</div>`
    : "";
  const dayBlock = dayTracks.length
    ? `<div class="profile-block">
        <h4>В этот день</h4>
        <p class="profile-detail">${day.day} ${escapeHtml(monthName(day.month))}, прошлые годы</p>
        ${dayTracks.map((t) => memoryButton(t, "day")).join("")}
      </div>`
    : "";
  const yearArtistRow = yearArtists.length
    ? `<div class="artist-row">${yearArtists
        .map((a) => `<span class="artist-chip">${escapeHtml(a.artist)} · ${a.count || 0}</span>`)
        .join("")}</div>`
    : "";
  const yearBlock = `<div class="profile-block">
      <h4>${year.year || ""} в музыке</h4>
      <div class="stat-grid">
        <div class="stat"><b>${fmtListen(year.listened_sec)}</b><span>время</span></div>
        <div class="stat"><b>${pct(year.finish_rate)}</b><span>дослушано</span></div>
        <div class="stat"><b>${year.plays || 0}</b><span>запусков</span></div>
      </div>
      ${yearTracks.length ? yearTracks.map((t) => memoryButton(t, "year")).join("") : `<p class="profile-detail">В этом году ещё ничего не запускалось.</p>`}
      ${yearArtistRow}
    </div>`;
  box.innerHTML = `
    <header class="panel-head">
      <h3>За неделю</h3>
      <p>Время, дослушивания и то, что звучало чаще. Это твои прослушивания, не служебные метрики подбора.</p>
    </header>
    <div class="stat-grid">
      <div class="stat"><b>${fmtListen(listen.listened_sec)}</b><span>время</span></div>
      <div class="stat"><b>${pct(listen.finish_rate)}</b><span>дослушано</span></div>
      <div class="stat"><b>${listen.plays || 0}</b><span>запусков</span></div>
    </div>
    <div class="profile-block">
      <h4>Треки</h4>
      ${trackRows}
    </div>
    ${artists.length ? `<div class="profile-block profile-artists"><h4>Артисты</h4>${artistRows}</div>` : ""}
    ${dayBlock}
    ${yearBlock}`;
  box.querySelectorAll("[data-track]").forEach((btn) => {
    btn.onclick = () => {
      const id = Number(btn.dataset.track);
      const play = btn.dataset.list === "day" ? playMemoryList(dayTracks, id, "В этот день") : playFixed({ track_id: id });
      play.catch((e) => toast(e.message || String(e)));
    };
  });
}

function paintRange(input) {
  if (!input) return;
  const min = Number(input.min);
  const max = Number(input.max);
  const span = max - min;
  const pct = span > 0 ? ((Number(input.value) - min) / span) * 100 : 0;
  input.style.setProperty("--fill", `${Math.max(0, Math.min(100, pct))}%`);
}

function bindExploreBounds() {
  const lo = $("explore-lo");
  const hi = $("explore-hi");
  const label = $("explore-bounds-label");
  const save = $("btn-explore-save");
  const loVal = $("explore-lo-val");
  const hiVal = $("explore-hi-val");
  if (!lo || !hi || !label || !save) return;
  const render = () => {
    let a = Number(lo.value);
    let b = Number(hi.value);
    if (a >= b) {
      a = Math.max(0, b - 0.05);
      lo.value = String(a);
    }
    if (loVal) loVal.textContent = pct(a);
    if (hiVal) hiVal.textContent = pct(b);
    label.textContent = `Нового будет от ${pct(a)} до ${pct(b)}`;
    paintRange(lo);
    paintRange(hi);
  };
  lo.oninput = render;
  hi.oninput = render;
  save.onclick = async () => {
    const data = await api("/api/profile/explore", {
      method: "PUT",
      body: JSON.stringify({
        explore_lo: Number(lo.value),
        explore_hi: Number(hi.value),
      }),
    });
    lo.value = data.explore_lo;
    hi.value = data.explore_hi;
    render();
    toast("Сохранено");
  };
  render();
}

async function createShareLink() {
  const data = await api("/api/share/radio", {
    method: "POST",
    body: JSON.stringify({ name: "musik radio" }),
  });
  const url = data.url || data.url_bare;
  try {
    await navigator.clipboard.writeText(url);
    toast("Ссылка скопирована");
  } catch (_) {
    toast("Ссылка создана");
  }
  const line = $("share-url-line");
  if (line) {
    line.hidden = false;
    line.innerHTML = `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>`;
  }
  await loadShares().catch(() => {});
  return url;
}

async function loadShares() {
  const list = $("share-list");
  if (!list) return;
  const data = await api("/api/share/radio");
  const shares = data.shares || [];
  if (!shares.length) {
    list.innerHTML = `<li class="share-empty">Пока нет ссылок — нажми «Создать»</li>`;
    return;
  }
  list.innerHTML = shares
    .map((sh) => {
      const active = sh.active !== false;
      return `<li class="share-item ${active ? "" : "revoked"}">
        <div class="share-main">
          <a href="${escapeHtml(sh.url)}" target="_blank" rel="noopener">${escapeHtml(sh.url)}</a>
          <span class="shelf-hint">${active ? `слушали ${sh.listen_count || 0}` : "отозвана"}</span>
        </div>
        ${
          active
            ? `<button type="button" class="chip" data-revoke="${escapeHtml(sh.token)}">отозвать</button>
               <button type="button" class="chip" data-copy="${escapeHtml(sh.url)}">копировать</button>`
            : ""
        }
      </li>`;
    })
    .join("");
  list.querySelectorAll("[data-revoke]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/share/radio/${encodeURIComponent(btn.dataset.revoke)}`, {
          method: "DELETE",
        });
        toast("Ссылка отозвана");
        loadShares().catch(console.error);
      } catch (e) {
        toast(e.message || String(e));
      }
    };
  });
  list.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        toast("Скопировано");
      } catch (_) {
        toast(btn.dataset.copy);
      }
    };
  });
}

function togglePlay() {
  const audio = $("audio");
  if (!audio.src) {
    // A session restored after a reload shows its track but has no audio attached yet.
    if (current?.id) return renderNow(current);
    toast("Сначала выбери микс или трек");
    return;
  }
  if (audio.paused) {
    audio.play().then(() => setPlayIcon(true)).catch(() => toast("Не удалось начать воспроизведение"));
  } else {
    audio.pause();
    setPlayIcon(false);
  }
}

async function skipTrack() {
  if (offlineActive) return playOfflineTrack(offlineIndex + 1);
  const audio = $("audio");
  const fromId = current?.id;
  bumpPlayback();
  audio.pause();
  const data = await postEvent("skip", {
    reason: "skipped",
    track_id: fromId,
    impression_id: current?.impression_id,
    listened_sec: listenedAccum,
    duration_sec: audio.duration || current?.duration || 0,
  });
  const nextId = data?.next?.id || data?.next_id;
  if (audio.paused && (!nextId || Number(nextId) === Number(fromId))) {
    audio.play().catch(() => {});
  }
}

let volumeOn = 1;

function savedVolume(key, fallback) {
  const n = Number(localStorage.getItem(key));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function setVolume(level) {
  const audio = $("audio");
  const value = Math.max(0, Math.min(1, Number(level) || 0));
  if (audio) audio.volume = value;
  for (const id of ["volume", "mini-volume"]) {
    const input = $(id);
    if (!input) continue;
    input.value = String(value);
    paintRange(input);
  }
  const mute = $("btn-mute");
  if (mute) {
    mute.textContent = value <= 0.001 ? "тихо" : "звук";
    mute.title = value <= 0.001 ? "Включить звук" : "Выключить звук";
  }
  localStorage.setItem("musik_volume", String(value));
  if (value > 0.001) {
    volumeOn = value;
    localStorage.setItem("musik_volume_on", String(value));
  }
}

function toggleMute() {
  const audio = $("audio");
  if (!audio) return;
  if (audio.volume > 0.001) setVolume(0);
  else setVolume(volumeOn > 0.001 ? volumeOn : 1);
}

async function backTrack() {
  const audio = $("audio");
  if (!audio?.src || !current) {
    toast("Сейчас ничего не играет");
    return;
  }
  if ((audio.currentTime || 0) > 3) {
    audio.currentTime = 0;
    lastPos = 0;
    listenedAccum = 0;
    const seek = $("seek");
    if (seek) seek.value = 0;
    setSeekPct(0);
    $("time-cur").textContent = "0:00";
    if (audio.paused) audio.play().then(() => setPlayIcon(true)).catch(() => {});
    return;
  }
  if (offlineActive) return playOfflineTrack(Math.max(0, offlineIndex - 1));
  const data = await api("/api/session/back", {
    method: "POST",
    body: JSON.stringify({ session_id: sessionId }),
  });
  audio.dataset.trackId = "";
  applyPlayPayload(data);
}

let resumeAfterSeek = false;

function finishSeek() {
  const audio = $("audio");
  seeking = false;
  lastPos = audio.currentTime || 0;
  if (resumeAfterSeek && audio.paused && audio.src) {
    audio.play().catch(() => {});
  }
  resumeAfterSeek = false;
}

function commitSeek() {
  const audio = $("audio");
  const seek = $("seek");
  if (!seeking) return;
  if (!audio.duration || !Number.isFinite(audio.duration)) {
    finishSeek();
    return;
  }
  const t = Math.max(0, Math.min(audio.duration - 0.05, (Number(seek.value) / 1000) * audio.duration));
  if (!audio.paused) resumeAfterSeek = true;
  audio.currentTime = t;
  lastPos = t;
  setSeekPct((t / audio.duration) * 100);
  if (Math.abs((audio.currentTime || 0) - t) < 0.05 && !audio.seeking) finishSeek();
}

// ---- Playback sync (reload resume + hand-off between devices) ----
// The server keeps one "where am I listening" row. Only the tab that is
// actually playing writes it (syncOwner); every other tab or device reads it,
// pauses itself when someone else starts playing, and keeps its paused player
// cued to the latest track and position, so pressing play continues there.
const syncTabId = randomId(); // per page load: two tabs are two players
const SYNC_WRITE_MS = 5000;
const SYNC_POLL_MS = 5000;
let syncOwner = false;
let lastSyncWrite = 0;
let lastSyncSeen = 0; // ms timestamp of the newest state already applied/written

function syncStamp(st) {
  const t = Date.parse(st?.updated_at || "");
  return Number.isFinite(t) ? t : 0;
}

// claim=true when playback starts on this tab (takes the state over); other
// writes are heartbeats the server accepts only while this tab still owns it.
function pushPlaybackState({ playing, keepalive = false, claim = false } = {}) {
  if (offlineActive) return;
  const audio = $("audio");
  if (!syncOwner || !current?.id) return;
  lastSyncWrite = Date.now();
  const body = JSON.stringify({
    session_id: sessionId || "",
    track_id: current.id,
    position_sec: audio.currentTime || 0,
    listened_sec: listenedAccum,
    playing: typeof playing === "boolean" ? playing : !audio.paused,
    client_id: syncTabId,
    claim,
  });
  fetch("/api/playback/state", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive,
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (!d?.state) return;
      if (d.ok) {
        const at = syncStamp(d.state);
        if (at > lastSyncSeen) lastSyncSeen = at;
      } else {
        // Another device claimed playback in the meantime.
        lastSyncSeen = syncStamp(d.state);
        yieldPlayback(d.state).catch(() => {});
      }
    })
    .catch(() => {});
}

// Another device owns playback now: stop here (ownership first, so the pause
// handler does not write back) and cue its track and position.
async function yieldPlayback(st, track) {
  const audio = $("audio");
  syncOwner = false;
  if (st.playing && !audio.paused) {
    audio.pause();
    setPlayIcon(false);
    toast("Играет на другом устройстве");
  }
  if (audio.paused) await cuePlaybackState(st, track);
}

// Cue the given state into this (paused) player: same session, same track,
// same position and listened time. Refreshes the queue/playlist when the
// track changed, so next/prev continue the same list.
async function cuePlaybackState(st, track) {
  const audio = $("audio");
  if (st.session_id && st.session_id !== sessionId) setSession(st.session_id);
  if (current?.id === st.track_id && audio.src) {
    if (Math.abs((audio.currentTime || 0) - st.position_sec) > 2) {
      lastPos = st.position_sec;
      audio.currentTime = st.position_sec;
    }
    listenedAccum = st.listened_sec || 0;
    return;
  }
  let cueTrack = track;
  if (sessionId) {
    try {
      const now = await api(`/api/now?session_id=${encodeURIComponent(sessionId)}`);
      applyPlayPayload({ ...now, current: null }, { autoplay: false });
      // /api/now carries impression_id for the session's current track, which
      // ties the resumed listen to the original recommendation.
      if (now?.current?.id === st.track_id) cueTrack = now.current;
    } catch (_) {
      setSession(null);
    }
  }
  if (!cueTrack) return;
  audio.dataset.trackId = "";
  renderNow(cueTrack, {
    autoplay: false,
    announce: false,
    startAt: st.position_sec,
    listened: st.listened_sec,
  });
}

// Boot: resume where the owner last listened (this or another device).
async function restorePlayback() {
  let data = null;
  try {
    data = await api("/api/playback/state");
  } catch (_) {}
  const st = data?.state;
  if (st?.track_id) {
    lastSyncSeen = syncStamp(st);
    await cuePlaybackState(st, data.track);
    return;
  }
  // No saved position yet: fall back to the session this browser remembers.
  if (!sessionId) return;
  try {
    const now = await api(`/api/now?session_id=${encodeURIComponent(sessionId)}`);
    if (now?.current) applyPlayPayload(now, { autoplay: false });
  } catch (_) {
    setSession(null);
  }
}

async function pollPlaybackState() {
  if (offlineActive || offlineMode) return;
  const audio = $("audio");
  if (!authReady) return;
  if (document.hidden && audio.paused) return;
  let data;
  try {
    data = await api("/api/playback/state");
  } catch (_) {
    return;
  }
  const st = data?.state;
  if (!st?.track_id || st.client_id === syncTabId) return;
  const at = syncStamp(st);
  if (at <= lastSyncSeen) return;
  lastSyncSeen = at;
  await yieldPlayback(st, data.track);
}

// After a deploy an open tab (a phone keeps them for days) would go on running
// the old UI scripts, which know nothing about new features such as the sync
// above. /api/health reports a hash of the UI files; when it changes the page
// reloads itself as soon as nothing is playing, and resumes where it was.
const VERSION_CHECK_MS = 60000;
let loadedStaticVersion = "";
let reloadPending = false;

async function checkStaticVersion() {
  let health;
  try {
    const res = await fetch("/api/health", { cache: "no-store", credentials: "same-origin" });
    health = await res.json();
  } catch (_) {
    return;
  }
  const v = health?.static || "";
  if (!v) return;
  if (!loadedStaticVersion) {
    loadedStaticVersion = v;
    return;
  }
  if (v !== loadedStaticVersion) {
    reloadPending = true;
    reloadIfIdle();
  }
}

function reloadIfIdle() {
  const audio = $("audio");
  // "ended" and a skip also pause for a moment before the next track starts.
  if (!reloadPending || (audio && (!audio.paused || audio.ended))) return;
  pushPlaybackState({ playing: false, keepalive: true });
  location.reload();
}

function wireSync() {
  setInterval(() => pollPlaybackState().catch(() => {}), SYNC_POLL_MS);
  checkStaticVersion();
  setInterval(() => checkStaticVersion(), VERSION_CHECK_MS);
  // iOS restores pages from the back/forward cache without a reload.
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      checkStaticVersion();
      pollPlaybackState().catch(() => {});
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pushPlaybackState({ keepalive: true });
    else {
      checkStaticVersion();
      pollPlaybackState().catch(() => {});
    }
  });
  window.addEventListener("focus", () => pollPlaybackState().catch(() => {}));
  // Closing the tab stops the music: save the position as paused.
  window.addEventListener("pagehide", () => pushPlaybackState({ playing: false, keepalive: true }));
}

function wireAudio() {
  const audio = $("audio");
  const seek = $("seek");

  audio.addEventListener("timeupdate", () => {
    const pos = audio.currentTime || 0;
    updateSyncedLyrics(pos);
    if (pos > lastPos) listenedAccum += pos - lastPos;
    lastPos = pos;
    if (!seeking && !audio.seeking && audio.duration && Number.isFinite(audio.duration)) {
      const pct = (pos / audio.duration) * 100;
      seek.value = Math.round((pos / audio.duration) * 1000);
      setSeekPct(pct);
      $("time-cur").textContent = fmtTime(pos);
      $("time-dur").textContent = fmtTime(audio.duration);
    }
    const now = Date.now();
    if (!offlineActive && !audio.paused && now - lastSyncWrite > SYNC_WRITE_MS) pushPlaybackState();
    if (!offlineActive && !audio.paused && now - lastProgressAt > 4000 && current) {
      lastProgressAt = now;
      postEvent("progress", {
        position_sec: pos,
        duration_sec: audio.duration || current.duration || 0,
        listened_sec: listenedAccum,
      }).catch(() => {});
    }
  });
  audio.addEventListener("loadedmetadata", () => {
    $("time-dur").textContent = fmtTime(audio.duration || 0);
    updatePositionState();
  });
  audio.addEventListener("play", () => {
    audio.dataset.retryAutoplay = "true";
    setPlayIcon(true);
    updatePositionState();
    // Playing here takes the shared state over from any other device.
    if (!offlineActive) {
      syncOwner = true;
      pushPlaybackState({ playing: true, claim: true });
    }
  });
  audio.addEventListener("pause", () => {
    if (!audio.error) audio.dataset.retryAutoplay = "false";
    if (seeking || audio.seeking) return;
    setPlayIcon(false);
    updatePositionState();
    pushPlaybackState({ playing: false });
    if (reloadPending) setTimeout(reloadIfIdle, 3000);
  });
  audio.addEventListener("seeked", () => {
    finishSeek();
    updatePositionState();
    pushPlaybackState();
  });
  // A file the browser cannot play (a broken or unusual rip) fires "error" and
  // would leave the radio standing on it, silently in a background tab. Close
  // it as an ended track with no verdict, so taste is untouched, and move on.
  // Several failures in a row stop, so a dead server does not loop.
  audio.addEventListener("error", () => {
    if (offlineActive) {
      toast("Не удалось воспроизвести сохранённый трек");
      playOfflineTrack(offlineIndex + 1).catch((error) => toast(error.message || String(error)));
      return;
    }
    const id = Number(audio.dataset.trackId || 0);
    const gen = Number(audio.dataset.gen || 0);
    if (!id || gen !== playbackGen || id !== current?.id || !sessionId) return;
    // A track cued paused (resume, another device playing) is not skipped.
    if (!audio.dataset.autoplay && audio.paused) return;
    if (audio.error?.code === MediaError.MEDIA_ERR_ABORTED) return;
    // Some browsers cannot decode ALAC or other valid library formats.
    // Retry this impression once through the compatible stream before skipping.
    if ((audio.error?.code === MediaError.MEDIA_ERR_DECODE || audio.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED)
        && audio.dataset.compatibleRetry !== "true") {
      audio.dataset.compatibleRetry = "true";
      const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const resume = audio.dataset.retryAutoplay === "true";
      const url = new URL(`/api/stream/${id}`, location.origin);
      url.searchParams.set("q", "mp3");
      audio.src = url.href;
      if (position > 0) audio.addEventListener("loadedmetadata", () => {
        if (Number(audio.dataset.gen) !== gen || current?.id !== id) return;
        audio.currentTime = position;
        lastPos = position;
      }, { once: true });
      if (resume) audio.play().catch(() => setPlayIcon(false));
      return;
    }
    unplayableRun += 1;
    if (unplayableRun > 3) {
      toast("Не получается воспроизвести треки подряд");
      return;
    }
    toast(`Не удалось воспроизвести «${current.title || "трек"}», дальше`);
    postEvent("track_end", {
      reason: "unplayable",
      track_id: id,
      impression_id: current?.impression_id,
      listened_sec: listenedAccum,
      duration_sec: current?.duration || 0,
    }).catch(console.error);
  });
  audio.addEventListener("playing", () => {
    unplayableRun = 0;
  });
  audio.addEventListener("ended", () => {
    if (offlineActive) {
      playOfflineTrack(offlineIndex + 1).catch((error) => toast(error.message || String(error)));
      return;
    }
    const id = Number(audio.dataset.trackId || 0);
    const gen = Number(audio.dataset.gen || 0);
    if (!id || gen !== playbackGen || id !== current?.id) return;
    const impression = current?.impression_id;
    const listened = listenedAccum;
    const duration = audio.duration || current?.duration || 0;
    const localNext = peekLocalNext(id);
    if (localNext) renderNow(localNext, { announce: false });
    postEvent("track_end", {
      reason: "completed",
      track_id: id,
      impression_id: impression,
      listened_sec: listened,
      duration_sec: duration,
    }).then((data) => {
      const nextId = Number(data?.next?.id || data?.next_id || 0);
      if (localNext && nextId && Number(localNext.id) === nextId && Number(current?.id) === nextId) {
        postEvent("track_start", { track_id: nextId }).catch(() => {});
      }
    }).catch(console.error);
  });

  const startSeek = () => {
    seeking = true;
  };
  seek.addEventListener("pointerdown", startSeek);
  seek.addEventListener("mousedown", startSeek);
  seek.addEventListener("touchstart", startSeek, { passive: true });
  seek.addEventListener("pointerup", commitSeek);
  seek.addEventListener("mouseup", commitSeek);
  seek.addEventListener("touchend", commitSeek);
  seek.addEventListener("change", commitSeek);
  seek.addEventListener("input", () => {
    seeking = true;
    if (audio.duration) {
      const t = (Number(seek.value) / 1000) * audio.duration;
      $("time-cur").textContent = fmtTime(t);
      setSeekPct((Number(seek.value) / 1000) * 100);
    }
  });
  seek.addEventListener("keydown", (e) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
      seeking = true;
      setTimeout(commitSeek, 0);
    }
  });
}
