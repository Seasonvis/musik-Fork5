/* plugin-panels */
const pluginJobWatch = {};
const pluginAuthPoll = {};

function isOriginalPluginUI() {
  const ui = document.documentElement.dataset.ui || "";
  return hasAuroraLayout() || (ui !== "rainedev" && ui !== "mozgolika");
}

function clearPluginTabs() {
  document.querySelectorAll("[data-plugin-tab], [data-plugin-view]").forEach((el) => el.remove());
  stopAllPluginAuthPolls();
}

async function loadPluginTabs() {
  if (multiUser && !account?.user?.roles?.includes("admin")) {
    clearPluginTabs();
    return;
  }
  const catalog = await api("/api/plugins");
  renderPluginTabs(catalog.plugins || []);
}

function pluginHasWork(plugin) {
  if (!plugin || !/^[a-z][a-z0-9-]{0,62}$/.test(plugin.id || "")) return false;
  const caps = plugin.capabilities || [];
  return caps.includes("library.import_url")
    || caps.includes("library.search")
    || caps.includes("account.auth");
}

function renderPluginTabs(plugins) {
  clearPluginTabs();
  const usable = (plugins || []).filter((plugin) => pluginHasWork(plugin));
  if (!usable.length && !hasAuroraLayout()) return;
  if (isOriginalPluginUI()) {
    renderImportHub(usable);
    return;
  }
  renderLegacyPluginTabs(usable);
}

function renderLegacyPluginTabs(plugins) {
  const navs = document.querySelectorAll("nav.tabs, nav.mobile-nav");
  const main = document.querySelector("main");
  if (!main) return;
  for (const plugin of plugins) {
    const canSearch = (plugin.capabilities || []).includes("library.search");
    const canImport = (plugin.capabilities || []).includes("library.import_url");
    const canAuth = (plugin.capabilities || []).includes("account.auth");
    const label = plugin.name || plugin.id;
    const viewName = "plugin-" + plugin.id;
    navs.forEach((nav) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tab";
      button.dataset.view = viewName;
      button.dataset.pluginTab = plugin.id;
      button.textContent = label;
      button.addEventListener("click", () => setView(viewName));
      const foot = nav.querySelector(".nav-foot");
      if (foot) nav.insertBefore(button, foot);
      else nav.append(button);
    });
    const section = document.createElement("section");
    section.id = "view-" + viewName;
    section.className = "view";
    section.dataset.pluginView = plugin.id;
    const title = document.createElement("h1");
    title.className = "page-title";
    title.textContent = label;
    section.append(title);
    if (plugin.description) {
      const hint = document.createElement("p");
      hint.className = "sub";
      hint.textContent = plugin.description;
      section.append(hint);
    }
    const status = document.createElement("p");
    status.className = "status-line plugin-status";
    status.hidden = true;
    const panel = document.createElement("div");
    panel.className = "plugin-import";
    panel.hidden = true;
    if (canAuth) {
      section.append(buildPluginAuthCard(plugin));
      refreshPluginAuth(section).catch(console.error);
    }
    if (canSearch) section.append(pluginSearchForm(plugin, status, panel));
    if (canImport) section.append(pluginAddressForm(plugin, status, panel));
    section.append(status, panel);
    if (canSearch) {
      const list = document.createElement("ul");
      list.className = "plugin-results";
      list.dataset.pluginResults = plugin.id;
      section.append(list);
    }
    main.append(section);
  }
}

function renderImportHub(plugins) {
  const navs = document.querySelectorAll("nav.tabs, nav.mobile-nav");
  const main = document.querySelector("main");
  if (!main) return;
  const viewName = "import";
  navs.forEach((nav) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tab";
    button.dataset.view = viewName;
    button.dataset.pluginTab = "hub";
    button.title = "Импорт и подключаемые источники";
    if (hasAuroraLayout() && nav.classList.contains("tabs")) {
      button.classList.add("has-aurora-icon");
      button.innerHTML = '<svg class="nav-ico aurora-nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m-4-4 4 4 4-4M4 17v3h16v-3"/></svg><span class="sidebar-nav-label">Импорт</span>';
    } else button.textContent = "Импорт";
    button.addEventListener("click", () => setView(viewName));
    const foot = nav.querySelector(".nav-foot");
    if (foot) nav.insertBefore(button, foot);
    else nav.append(button);
  });
  const editorButton = document.querySelector('.top .tabs [data-view="editor"]');
  const importButton = document.querySelector('.top .tabs [data-view="import"]');
  if (editorButton && importButton) importButton.after(editorButton);
  document.querySelectorAll('.top').forEach((top) => syncSidebarNavIcons(top));

  const section = document.createElement("section");
  section.id = "view-" + viewName;
  section.className = "view import-hub";
  section.dataset.pluginView = "hub";

  const head = document.createElement("div");
  head.className = "import-hub-head";
  head.innerHTML = `
    <h1 class="page-title">Импорт</h1>
    <p class="sub">Найди трек или вставь ссылку — musik скачает в библиотеку и просканирует сам.</p>`;
  section.append(head);

  if (!plugins.length) {
    const empty = document.createElement("div");
    empty.className = "panel import-empty";
    empty.innerHTML = '<h2>Источники не подключены</h2><p>Плагины импорта появятся здесь после установки. В Docker Compose они читаются из папки <code>data/plugins</code> проекта.</p>';
    section.append(empty);
    main.append(section);
    return;
  }

  const sources = document.createElement("div");
  sources.className = "import-sources";
  sources.setAttribute("role", "tablist");
  sources.setAttribute("aria-label", "Источник");

  const panes = document.createElement("div");
  panes.className = "import-panes";

  plugins.forEach((plugin, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "import-source" + (index === 0 ? " active" : "");
    btn.dataset.source = plugin.id;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", index === 0 ? "true" : "false");
    btn.textContent = plugin.name || plugin.id;
    sources.append(btn);

    const pane = document.createElement("div");
    pane.className = "import-pane" + (index === 0 ? " active" : "");
    pane.dataset.pane = plugin.id;
    pane.hidden = index !== 0;
    pane.append(buildImportPane(plugin));
    panes.append(pane);

    btn.addEventListener("click", () => {
      sources.querySelectorAll(".import-source").forEach((el) => {
        el.classList.toggle("active", el === btn);
        el.setAttribute("aria-selected", el === btn ? "true" : "false");
      });
      panes.querySelectorAll(".import-pane").forEach((el) => {
        const on = el.dataset.pane === plugin.id;
        el.classList.toggle("active", on);
        el.hidden = !on;
      });
      if ((plugin.capabilities || []).includes("account.auth")) refreshPluginAuth(pane).catch(console.error);
    });
  });

  section.append(sources, panes);
  main.append(section);
  const first = plugins[0];
  if ((first?.capabilities || []).includes("account.auth")) {
    const pane = panes.querySelector(`[data-pane="${first.id}"]`);
    if (pane) refreshPluginAuth(pane).catch(console.error);
  }
}

function buildImportPane(plugin) {
  const wrap = document.createElement("div");
  wrap.className = "import-pane-body";
  wrap.dataset.pluginId = plugin.id;

  if ((plugin.capabilities || []).includes("account.auth")) {
    wrap.append(buildPluginAuthCard(plugin));
  }

  const status = document.createElement("p");
  status.className = "status-line plugin-status";
  status.hidden = true;
  const panel = document.createElement("div");
  panel.className = "plugin-import import-progress";
  panel.hidden = true;

  const canSearch = (plugin.capabilities || []).includes("library.search");
  const canImport = (plugin.capabilities || []).includes("library.import_url");
  if (canSearch) {
    const searchBlock = document.createElement("div");
    searchBlock.className = "import-block";
    const label = document.createElement("h2");
    label.className = "import-block-title";
    label.textContent = "Поиск";
    searchBlock.append(label, pluginSearchForm(plugin, status, panel, true));
    const list = document.createElement("ul");
    list.className = "plugin-results import-results";
    list.dataset.pluginResults = plugin.id;
    searchBlock.append(list);
    wrap.append(searchBlock);
  }

  if (canImport) {
    const linkBlock = document.createElement("div");
    linkBlock.className = "import-block";
    const linkTitle = document.createElement("h2");
    linkTitle.className = "import-block-title";
    linkTitle.textContent = "Ссылка";
    const hint = document.createElement("p");
    hint.className = "sub import-hint";
    hint.textContent = plugin.description || "Адрес, который понимает этот источник";
    linkBlock.append(linkTitle, hint, pluginAddressForm(plugin, status, panel, true));
    wrap.append(linkBlock);
  }
  wrap.append(status, panel);
  return wrap;
}

function stopAllPluginAuthPolls() {
  Object.keys(pluginAuthPoll).forEach((id) => stopPluginAuthPoll(id));
}

function stopPluginAuthPoll(pluginId) {
  const poll = pluginAuthPoll[pluginId];
  if (!poll) return;
  if (poll.timer) clearInterval(poll.timer);
  delete pluginAuthPoll[pluginId];
}

function buildPluginAuthCard(plugin) {
  const card = document.createElement("section");
  card.className = "plugin-auth";
  card.dataset.pluginAuth = plugin.id;
  card.innerHTML = `
    <div class="plugin-auth-top">
      <div>
        <h2 class="import-block-title">Аккаунт</h2>
        <p class="sub plugin-auth-state">Проверяем вход…</p>
      </div>
      <div class="plugin-auth-actions"></div>
    </div>
    <div class="plugin-auth-body" hidden></div>
    <p class="plugin-auth-warn sub" hidden></p>`;
  return card;
}

function refreshPluginAuth(root) {
  const card = root?.querySelector?.("[data-plugin-auth]");
  if (!card) return;
  return refreshPluginAuthCard(card);
}

async function refreshPluginAuthCard(card) {
  const pluginId = card.dataset.pluginAuth;
  const state = card.querySelector(".plugin-auth-state");
  const actions = card.querySelector(".plugin-auth-actions");
  const body = card.querySelector(".plugin-auth-body");
  const warn = card.querySelector(".plugin-auth-warn");
  if (!pluginId || !state || !actions || !body || !warn) return;
  stopPluginAuthPoll(pluginId);
  body.hidden = true;
  body.replaceChildren();
  actions.replaceChildren();
  warn.hidden = true;
  warn.textContent = "";
  state.textContent = "Проверяем вход…";
  try {
    const status = await api(`/api/plugins/${encodeURIComponent(pluginId)}/auth`);
    const methods = new Set(status.methods || []);
    if (status.connected) {
      const who = status.account ? `Вошли: ${status.account}` : "Вход выполнен";
      state.textContent = status.detail ? `${who} · ${status.detail}` : who;
      const logout = document.createElement("button");
      logout.type = "button";
      logout.className = "btn";
      logout.textContent = "Выйти";
      logout.addEventListener("click", async () => {
        logout.disabled = true;
        try {
          await api(`/api/plugins/${encodeURIComponent(pluginId)}/auth`, { method: "DELETE" });
          await refreshPluginAuthCard(card);
        } catch (error) {
          toast(error.message);
          logout.disabled = false;
        }
      });
      actions.append(logout);
    } else {
      state.textContent = methods.size ? "Нужен вход" : "Плагин не описал способ входа";
      if (methods.has("device")) {
        const login = document.createElement("button");
        login.type = "button";
        login.className = "btn primary";
        login.textContent = "Войти по коду";
        login.addEventListener("click", () => startPluginDeviceLogin(card).catch((error) => toast(error.message)));
        actions.append(login);
      }
      if (methods.has("secret")) {
        const paste = document.createElement("button");
        paste.type = "button";
        paste.className = "btn";
        paste.textContent = "Вставить секрет";
        paste.addEventListener("click", () => showPluginSecretForm(card));
        actions.append(paste);
      }
    }
    if (status.warning) {
      warn.hidden = false;
      warn.textContent = status.warning;
    }
  } catch (error) {
    state.textContent = "Вход недоступен";
    warn.hidden = false;
    warn.textContent = error.message || "Плагин не ответил";
  }
}

function showPluginSecretForm(card) {
  const pluginId = card.dataset.pluginAuth;
  const body = card.querySelector(".plugin-auth-body");
  body.hidden = false;
  body.replaceChildren();
  const form = document.createElement("form");
  form.className = "plugin-secret-form";
  const input = document.createElement("input");
  input.type = "password";
  input.required = true;
  input.maxLength = 4096;
  input.autocomplete = "off";
  input.placeholder = "Секрет";
  input.setAttribute("aria-label", "Секрет");
  const save = document.createElement("button");
  save.type = "submit";
  save.className = "btn primary";
  save.textContent = "Сохранить";
  form.append(input, save);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save.disabled = true;
    api(`/api/plugins/${encodeURIComponent(pluginId)}/auth/secret`, {
      method: "POST",
      body: JSON.stringify({ secret: input.value.trim() }),
    }).then(() => refreshPluginAuthCard(card)).catch((error) => {
      toast(error.message);
      save.disabled = false;
    });
  });
  body.append(form);
}

async function startPluginDeviceLogin(card) {
  const pluginId = card.dataset.pluginAuth;
  stopPluginAuthPoll(pluginId);
  const body = card.querySelector(".plugin-auth-body");
  const state = card.querySelector(".plugin-auth-state");
  state.textContent = "Запрашиваем код…";
  const start = await api(`/api/plugins/${encodeURIComponent(pluginId)}/auth/start`, { method: "POST", body: "{}" });
  body.hidden = false;
  body.replaceChildren();
  const box = document.createElement("div");
  box.className = "plugin-device";
  box.innerHTML = `
    <div class="plugin-device-code" aria-live="polite">${escapeHtml(start.user_code || "")}</div>
    <div class="plugin-device-actions"></div>
    <p class="sub plugin-device-wait">${escapeHtml(start.message || "Ждём подтверждение…")}</p>`;
  const actions = box.querySelector(".plugin-device-actions");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "btn primary";
  open.textContent = "Открыть подтверждение";
  open.addEventListener("click", () => {
    const url = start.verification_url;
    if (typeof url === "string" && url.startsWith("https://")) window.open(url, "_blank", "noopener");
  });
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn";
  cancel.textContent = "Отмена";
  cancel.addEventListener("click", () => {
    stopPluginAuthPoll(pluginId);
    refreshPluginAuthCard(card).catch(console.error);
  });
  actions.append(open, cancel);
  body.append(box);
  state.textContent = "Подтвердите вход";
  pluginAuthPoll[pluginId] = {
    handle: start.handle || "",
    intervalMs: Math.max(3000, (Number(start.interval) || 5) * 1000),
    timer: 0,
  };
  const tick = async () => {
    const pollState = pluginAuthPoll[pluginId];
    if (!pollState) return;
    try {
      const poll = await api(`/api/plugins/${encodeURIComponent(pluginId)}/auth/poll`, {
        method: "POST",
        body: JSON.stringify({ handle: pollState.handle }),
      });
      if (poll.status === "authorized") {
        stopPluginAuthPoll(pluginId);
        await refreshPluginAuthCard(card);
        return;
      }
      if (poll.status === "error") {
        stopPluginAuthPoll(pluginId);
        box.querySelector(".plugin-device-wait").textContent = poll.error || "Код устарел — начните вход снова";
      }
    } catch (error) {
      stopPluginAuthPoll(pluginId);
      box.querySelector(".plugin-device-wait").textContent = error.message || "Ошибка входа";
    }
  };
  pluginAuthPoll[pluginId].timer = setInterval(tick, pluginAuthPoll[pluginId].intervalMs);
  tick();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function pluginSearchForm(plugin, status, panel, rich = false) {
  const form = document.createElement("form");
  form.className = rich ? "import-search form-row" : "form-row";
  const input = document.createElement("input");
  input.type = "text";
  input.required = true;
  input.maxLength = 500;
  input.autocomplete = "off";
  input.placeholder = "Запрос";
  input.setAttribute("aria-label", "Запрос");
  const button = document.createElement("button");
  button.className = "btn primary";
  button.type = "submit";
  button.textContent = "Найти";
  form.append(input, button);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const list = form.closest(".import-pane-body, .view")?.querySelector("[data-plugin-results]");
    runPluginSearch(plugin, input.value.trim(), list, status, button, panel).catch((error) => {
      status.hidden = false;
      status.textContent = error.message || "Не получилось";
      toast(error.message);
    });
  });
  return form;
}

function pluginAddressForm(plugin, status, panel, rich = false) {
  const form = document.createElement("form");
  form.className = rich ? "import-link form-row" : "form-row";
  const input = document.createElement("input");
  input.type = "text";
  input.required = true;
  input.maxLength = 4096;
  input.autocomplete = "off";
  input.placeholder = "Адрес";
  input.setAttribute("aria-label", "Адрес");
  const button = document.createElement("button");
  button.className = "btn primary";
  button.type = "submit";
  button.textContent = "В библиотеку";
  form.append(input, button);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    button.disabled = true;
    importPluginURL(plugin.id, pluginAddress(input.value), status, panel)
      .catch((error) => {
        status.hidden = false;
        status.textContent = error.message || "Не получилось";
        toast(error.message);
      })
      .finally(() => { button.disabled = false; });
  });
  return form;
}

async function runPluginSearch(plugin, query, list, status, button, panel) {
  if (!query || !list) return;
  button.disabled = true;
  status.hidden = false;
  status.textContent = "Ищем…";
  list.replaceChildren();
  try {
    const data = await api(`/api/plugins/${encodeURIComponent(plugin.id)}/search`, {
      method: "POST",
      body: JSON.stringify({ query, limit: 12 }),
    });
    const items = data.items || [];
    if (!items.length) {
      status.textContent = "Ничего не нашлось";
      return;
    }
    status.hidden = true;
    for (const item of items) {
      list.append(pluginResultRow(plugin, item, status, panel));
    }
  } finally {
    button.disabled = false;
  }
}

function pluginKindLabel(kind) {
  return ({ track: "Трек", album: "Альбом", artist: "Исполнитель", playlist: "Плейлист" })[kind] || "";
}

function pluginResultRow(plugin, item, status, panel) {
  const row = document.createElement("li");
  row.className = "plugin-result" + (isOriginalPluginUI() ? " import-result" : "");
  if (isOriginalPluginUI()) {
    const art = document.createElement("div");
    art.className = "import-result-art";
    if (item.cover) {
      const img = document.createElement("img");
      img.src = item.cover;
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      art.append(img);
    } else {
      art.textContent = (item.title || "?").slice(0, 1).toUpperCase();
    }
    row.append(art);
  }
  const text = document.createElement("div");
  text.className = "plugin-result-text";
  const title = document.createElement("strong");
  title.textContent = item.title || "";
  const meta = document.createElement("span");
  const bits = [];
  const kind = pluginKindLabel(item.kind);
  if (kind) bits.push(kind);
  if (item.artist) bits.push(item.artist);
  if (Number.isFinite(item.duration)) bits.push(fmtTime(item.duration));
  meta.textContent = bits.join(" · ");
  text.append(title, meta);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = "В библиотеку";
  button.addEventListener("click", () => {
    button.disabled = true;
    importPluginURL(plugin.id, item.url, status, panel)
      .catch((error) => {
        status.hidden = false;
        status.textContent = error.message || "Не получилось";
        toast(error.message);
      })
      .finally(() => { button.disabled = false; });
  });
  row.append(text, button);
  return row;
}

function pluginAddress(value) {
  const text = String(value || "").trim();
  const match = text.match(/https?:\/+/i);
  if (!match) return text;
  const tail = text.slice(match.index + match[0].length).replace(/^\/+/, "");
  return `${match[0].split(":")[0].toLowerCase()}://${tail}`;
}

async function importPluginURL(pluginId, url, status, panel) {
  status.hidden = false;
  status.textContent = "Ставим в очередь…";
  if (panel) {
    panel.hidden = true;
    panel.replaceChildren();
  }
  const job = await api(`/api/plugins/${encodeURIComponent(pluginId)}/import`, {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  await watchPluginJob(pluginId, job.id, status, panel);
}

async function watchPluginJob(pluginId, jobId, status, panel) {
  const token = (pluginJobWatch[pluginId] || 0) + 1;
  pluginJobWatch[pluginId] = token;
  for (;;) {
    if (pluginJobWatch[pluginId] !== token) return;
    const job = await api(`/api/plugin-jobs/${encodeURIComponent(jobId)}`);
    if (pluginJobWatch[pluginId] !== token) return;
    renderPluginImport(status, panel, job, jobId);
    if (job.status === "done" || job.status === "error" || job.status === "cancelled") return;
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
}

const PLUGIN_JOB_NAMES = {
  pending: "Ждём",
  running: "Скачиваем",
  done: "В библиотеке",
  error: "Не получилось",
  cancelled: "Отменено",
};

const PLUGIN_TRACK_NAMES = {
  pending: "Ждёт",
  running: "Качается",
  done: "Готово",
  error: "Ошибка",
};

function pluginImportItems(job) {
  const items = Array.isArray(job?.progress?.items) ? job.progress.items : [];
  if (job?.status !== "done") return items;
  return items.map((item) => (
    item?.status === "error" ? item : { ...item, status: "done", pct: 100 }
  ));
}

function pluginJobLabel(job) {
  const progress = job.progress || {};
  const items = pluginImportItems(job);
  let text = PLUGIN_JOB_NAMES[job.status] || "Скачиваем";
  if (items.length > 1) {
    const finished = items.filter((item) => item.status === "done" || item.status === "error").length;
    const current = items.some((item) => item.status === "running") ? finished + 1 : finished;
    text += ` · ${Math.min(items.length, Math.max(current, 1))} из ${items.length}`;
  } else if (progress.message) {
    text += ` · ${progress.message}`;
  }
  if (job.error) text += ` · ${job.error}`;
  return text;
}

function renderPluginImport(status, panel, job, jobId) {
  status.textContent = pluginJobLabel(job);
  if (!panel) {
    status.hidden = false;
    return;
  }
  status.hidden = true;
  const items = pluginImportItems(job);
  const pct = job.status === "done"
    ? 100
    : Math.max(0, Math.min(100, Number(job.progress?.pct) || 0));
  panel.hidden = false;
  panel.replaceChildren();

  const head = document.createElement("div");
  head.className = "plugin-import-head";
  const label = document.createElement("span");
  label.textContent = status.textContent;
  const percent = document.createElement("span");
  percent.textContent = `${Math.round(pct)}%`;
  head.append(label, percent);

  const bar = document.createElement("div");
  bar.className = "plugin-import-bar";
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", String(Math.round(pct)));
  bar.setAttribute("aria-label", status.textContent);
  const fill = document.createElement("span");
  fill.style.setProperty("--plugin-pct", `${pct}%`);
  bar.append(fill);
  panel.append(head, bar);

  if (job.status === "running" || job.status === "pending") {
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn import-cancel";
    cancel.textContent = "Отменить";
    cancel.addEventListener("click", async () => {
      cancel.disabled = true;
      try {
        await api(`/api/plugin-jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: "{}" });
      } catch (error) {
        toast(error.message);
        cancel.disabled = false;
      }
    });
    panel.append(cancel);
  }

  if (!items.length) return;
  const list = document.createElement("ol");
  list.className = "plugin-import-tracks";
  items.forEach((item, index) => {
    const state = PLUGIN_TRACK_NAMES[item.status] ? item.status : "pending";
    const row = document.createElement("li");
    row.className = "plugin-import-track";
    row.dataset.status = state;
    const title = document.createElement("strong");
    title.textContent = item.title || `Песня ${index + 1}`;
    const note = document.createElement("span");
    note.className = "plugin-import-state";
    note.textContent = state === "running" && Number.isFinite(Number(item.pct))
      ? `${PLUGIN_TRACK_NAMES[state]} ${Math.round(item.pct)}%`
      : PLUGIN_TRACK_NAMES[state];
    row.append(title, note);
    if (state === "running") {
      const trackBar = document.createElement("span");
      trackBar.className = "plugin-track-bar";
      const trackFill = document.createElement("span");
      const trackPct = Math.max(0, Math.min(100, Number(item.pct) || 0));
      trackFill.style.setProperty("--plugin-pct", `${trackPct}%`);
      trackBar.append(trackFill);
      row.append(trackBar);
    }
    list.append(row);
  });
  panel.append(list);
}
/* /plugin-panels */
