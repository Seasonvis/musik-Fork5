const COVER_TINT_KEY = "musik_cover_tint";
let coverAccentActive = false;
let coverAccentSnapshot = "";

function coverTintEnabled() {
  return localStorage.getItem(COVER_TINT_KEY) === "1";
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, sat = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [h, sat, l];
}

function clearCoverTint() {
  const root = document.documentElement;
  root.classList.remove("cover-tint");
  root.style.removeProperty("--np-tint");
  root.style.removeProperty("--np-cover");
  if (!coverAccentActive) return;
  if (coverAccentSnapshot) root.style.setProperty("--accent", coverAccentSnapshot);
  else root.style.removeProperty("--accent");
  coverAccentSnapshot = "";
  coverAccentActive = false;
}

function setAccentHue(h, sat = 0.62) {
  const root = document.documentElement;
  if (!coverAccentActive) {
    coverAccentSnapshot = root.style.getPropertyValue("--accent");
    coverAccentActive = true;
  }
  const s = Math.round(Math.max(0.35, Math.min(0.75, sat)) * 100);
  const hue = Math.round(h);
  root.style.setProperty("--accent", `hsl(${hue} ${s}% 60%)`);
  root.style.setProperty("--np-tint", `hsl(${hue} ${Math.round(s * 0.45)}% 11%)`);
  root.style.setProperty("--np-cover", `hsl(${hue} ${Math.round(s * 0.5)}% 26%)`);
  root.classList.add("cover-tint");
}

function applyCoverAccent(track) {
  if (!coverTintEnabled() || !track) {
    clearCoverTint();
    return;
  }
  const fallback = () => setAccentHue(coverHue(track.album || track.title || ""));
  const img = $("art-img");
  if (!track.artwork || !img) return fallback();
  const sample = () => {
    if (!coverTintEnabled()) return clearCoverTint();
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 16;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, 16, 16);
      const d = ctx.getImageData(0, 0, 16, 16).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [, sat, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
        if (l < 0.08 || l > 0.92) continue;
        const w = 0.2 + sat;
        r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
      }
      if (!n) return fallback();
      const [h, sat] = rgbToHsl(r / n, g / n, b / n);
      setAccentHue(h, sat);
    } catch {
      fallback();
    }
  };
  if (img.complete && img.naturalWidth) sample();
  else {
    img.addEventListener("load", sample, { once: true });
    img.addEventListener("error", fallback, { once: true });
  }
}

function wireCoverTint() {
  const input = $("cover-tint");
  if (!input) return;
  input.checked = coverTintEnabled();
  input.onchange = () => {
    localStorage.setItem(COVER_TINT_KEY, input.checked ? "1" : "0");
    if (input.checked && current) applyCoverAccent(current);
    else clearCoverTint();
  };
}

const THEME_ACTIVE_KEY = "musik_theme";
const THEME_CUSTOM_KEY = "musik_custom_themes";
const THEME_TOKEN_KEYS = [
  "--bg", "--fg", "--accent", "--accent2", "--on-accent",
  "--radius", "--radius-sm", "--radius-pill",
  "--font", "--display", "--brand-font", "--mono",
];
const FONT_PRESETS = {
  ember: {
    "--font": '"Manrope", system-ui, sans-serif',
    "--display": '"Syne", "Manrope", sans-serif',
    "--brand-font": '"Syne", "Manrope", sans-serif',
    "--mono": '"DM Mono", ui-monospace, monospace',
  },
  grotesk: {
    "--font": '"Space Grotesk", "Manrope", system-ui, sans-serif',
    "--display": '"Space Grotesk", "Manrope", sans-serif',
    "--brand-font": '"Space Grotesk", "Manrope", sans-serif',
    "--mono": '"DM Mono", "Manrope", ui-monospace, monospace',
  },
  pixel: {
    "--font": '"Manrope", system-ui, sans-serif',
    "--display": '"Manrope", system-ui, sans-serif',
    "--brand-font": '"Press Start 2P", "Manrope", sans-serif',
    "--mono": '"DM Mono", ui-monospace, monospace',
  },
  system: {
    "--font": "system-ui, sans-serif",
    "--display": "system-ui, sans-serif",
    "--brand-font": "system-ui, sans-serif",
    "--mono": "ui-monospace, monospace",
  },
};
const THEME_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
let installedThemes = [
  { id: "ember", name: "Ember", blurb: "Тёплая", swatch: ["#100c0a", "#e07a3a", "#3d8f7a"], color: "#1a120c", installed: true },
  { id: "retro", name: "Retro", blurb: "Пиксели", swatch: ["#080a0c", "#d6ff3f", "#ff4f9a"], color: "#080a0c", installed: true },
];

function hexLuma(hex) {
  const n = String(hex || "").replace("#", "");
  if (n.length !== 6) return 0;
  const ch = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(ch[0]) + 0.7152 * f(ch[1]) + 0.0722 * f(ch[2]);
}

function safeThemeValue(value) {
  return typeof value === "string" && value.length > 0 && value.length < 180 && !/[;{}]|url\s*\(|expression\s*\(/i.test(value);
}

function readCustomThemes() {
  try {
    const list = JSON.parse(localStorage.getItem(THEME_CUSTOM_KEY) || "[]");
    return Array.isArray(list) ? list.filter((t) => t && t.id && t.tokens) : [];
  } catch {
    return [];
  }
}

function readActiveTheme() {
  try {
    const saved = JSON.parse(localStorage.getItem(THEME_ACTIVE_KEY) || "null");
    if (saved && saved.id === "omarchy") {
      saved.id = "retro";
      localStorage.setItem(THEME_ACTIVE_KEY, JSON.stringify(saved));
    }
    return saved;
  } catch {
    return null;
  }
}

let appliedThemeId = readActiveTheme()?.id || "ember";

function radiusTokens(px) {
  const r = Math.max(0, Math.min(28, Number(px) || 0));
  return {
    "--radius": `${r}px`,
    "--radius-sm": `${Math.round(r * 0.66)}px`,
    "--radius-pill": r < 4 ? "0px" : "999px",
  };
}

function fontPresetId(tokens) {
  const brand = tokens["--brand-font"] || "";
  const font = tokens["--font"] || "";
  if (brand.includes("Press Start")) return "pixel";
  if (font.includes("Space Grotesk")) return "grotesk";
  if (font.startsWith("system-ui")) return "system";
  return "ember";
}

function fillThemeForm(theme) {
  if (!theme?.tokens || !$("theme-bg")) return;
  const tokens = theme.tokens;
  $("theme-name").value = theme.name || "";
  $("theme-bg").value = tokens["--bg"] || "#100c0a";
  $("theme-fg").value = tokens["--fg"] || "#f7f0e8";
  $("theme-accent").value = tokens["--accent"] || "#e07a3a";
  $("theme-accent2").value = tokens["--accent2"] || "#3d8f7a";
  const radius = parseInt(tokens["--radius"], 10);
  if (Number.isFinite(radius)) {
    $("theme-radius").value = String(radius);
    $("theme-radius-val").textContent = String(radius);
  }
  $("theme-font").value = fontPresetId(tokens);
}

function tokensFromForm() {
  const bg = $("theme-bg").value;
  const fg = $("theme-fg").value;
  const accent = $("theme-accent").value;
  const accent2 = $("theme-accent2").value;
  const preset = FONT_PRESETS[$("theme-font").value] || FONT_PRESETS.ember;
  return {
    "--bg": bg,
    "--fg": fg,
    "--accent": accent,
    "--accent2": accent2,
    "--on-accent": hexLuma(accent) > 0.45 ? "#090b08" : "#ffffff",
    ...radiusTokens($("theme-radius").value),
    ...preset,
  };
}

function ensureThemeStylesheet(id) {
  if (!THEME_ID_RE.test(id) || id === "ember") return;
  const href = `/themes/${id}.css?v=retro6`;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some((link) => link.getAttribute("href") === href)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
}

function applyTheme(theme, { persist = true } = {}) {
  const root = document.documentElement;
  coverAccentActive = false;
  coverAccentSnapshot = "";
  THEME_TOKEN_KEYS.forEach((key) => root.style.removeProperty(key));
  root.classList.remove("theme-light");
  root.style.colorScheme = "";
  const id = theme?.id || "ember";
  appliedThemeId = id;
  if (id === "ember") delete root.dataset.theme;
  else if (theme.installed && THEME_ID_RE.test(id)) {
    root.dataset.theme = id;
    ensureThemeStylesheet(id);
  } else {
    root.dataset.theme = "custom";
    const tokens = theme.tokens || {};
    THEME_TOKEN_KEYS.forEach((key) => {
      if (safeThemeValue(tokens[key])) root.style.setProperty(key, tokens[key]);
    });
    const scheme = hexLuma(tokens["--bg"]) > 0.55 ? "light" : "dark";
    if (scheme === "light") {
      root.classList.add("theme-light");
      root.style.colorScheme = "light";
    }
    theme = { ...theme, scheme };
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  const color = theme?.color || theme?.tokens?.["--bg"] || "#1a120c";
  if (meta) meta.setAttribute("content", color);
  if (persist) {
    const stored = { id, color };
    if (!theme?.installed && id !== "ember") {
      stored.tokens = theme.tokens;
      stored.scheme = theme.scheme;
    }
    localStorage.setItem(THEME_ACTIVE_KEY, JSON.stringify(stored));
  }
  renderThemeList();
  syncRetroField();
  if (coverTintEnabled() && current) applyCoverAccent(current);
  else clearCoverTint();
}

let retroField = null;

function syncRetroField() {
  if (document.documentElement.dataset.theme === "retro") startRetroField();
  else stopRetroField();
}

function stopRetroField() {
  if (!retroField) return;
  cancelAnimationFrame(retroField.raf);
  retroField.canvas.remove();
  window.removeEventListener("resize", retroField.resize);
  document.removeEventListener("visibilitychange", retroField.onHide);
  window.removeEventListener("pointermove", retroField.onMove);
  retroField = null;
}

function startRetroField() {
  if (retroField || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = document.createElement("canvas");
  canvas.className = "retro-field";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");
  const colors = ["#d6ff3f", "#ff4f9a", "#62d9ff", "#ffb23e"];
  let dots = [];
  let w = 0;
  let h = 0;
  let glowX = 0;
  let glowY = 0;
  let aimX = 0;
  let aimY = 0;
  const resize = () => {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
    aimX = glowX = w * 0.62;
    aimY = glowY = h * 0.16;
    const count = Math.min(78, Math.max(28, Math.floor(w * h / 22000)));
    dots = Array.from({ length: count }, () => {
      const s = Math.random() < 0.82 ? 2 : 4;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        vx: (Math.random() - 0.5) * (s === 2 ? 0.35 : 0.18),
        vy: (Math.random() - 0.5) * 0.22,
        s,
        a: 0.18 + Math.random() * 0.55,
        color: colors[Math.floor(Math.random() * colors.length)],
        blink: Math.random() < 0.35 ? 400 + Math.random() * 900 : 0,
      };
    });
  };
  const onMove = (event) => {
    aimX = event.clientX;
    aimY = event.clientY;
  };
  const step = (now) => {
    if (!retroField) return;
    if (document.hidden) {
      retroField.raf = requestAnimationFrame(step);
      return;
    }
    glowX += (aimX - glowX) * 0.04;
    glowY += (aimY - glowY) * 0.04;
    ctx.clearRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, Math.min(w, h) * 0.42);
    glow.addColorStop(0, "rgba(214,255,63,0.09)");
    glow.addColorStop(1, "rgba(214,255,63,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    for (const dot of dots) {
      dot.x += dot.vx;
      dot.y += dot.vy;
      if (dot.x < 0 || dot.x > w) dot.vx *= -1;
      if (dot.y < 0 || dot.y > h) dot.vy *= -1;
      const on = !dot.blink || Math.floor(now / dot.blink) % 2 === 0;
      ctx.globalAlpha = on ? dot.a : 0.04;
      ctx.fillStyle = dot.color;
      ctx.fillRect(Math.round(dot.x / 2) * 2, Math.round(dot.y / 2) * 2, dot.s, dot.s);
    }
    ctx.globalAlpha = 1;
    retroField.raf = requestAnimationFrame(step);
  };
  retroField = { canvas, raf: 0, resize, onMove, onHide: () => {} };
  window.addEventListener("resize", resize);
  window.addEventListener("pointermove", onMove);
  resize();
  retroField.raf = requestAnimationFrame(step);
}

async function loadInstalledThemes() {
  try {
    const data = await api("/api/themes");
    if (!Array.isArray(data.themes) || !data.themes.length) return;
    installedThemes = data.themes.filter((theme) => theme && THEME_ID_RE.test(theme.id)).map((theme) => ({
      id: theme.id,
      name: theme.name,
      blurb: theme.blurb,
      swatch: theme.swatch,
      color: theme.color,
      installed: true,
    }));
    installedThemes.forEach((theme) => ensureThemeStylesheet(theme.id));
    renderThemeList();
  } catch (err) {
    console.error(err);
  }
}

function renderThemeList() {
  const box = $("theme-list");
  if (!box) return;
  const activeId = appliedThemeId || "ember";
  const cards = [
    ...installedThemes.map((theme) => ({ ...theme, builtin: true })),
    ...readCustomThemes().map((theme) => ({
      ...theme,
      blurb: "Своя",
      swatch: [theme.tokens["--bg"], theme.tokens["--accent"], theme.tokens["--accent2"]],
      builtin: false,
    })),
  ];
  box.replaceChildren();
  cards.forEach((theme) => {
    const row = document.createElement("div");
    row.className = "theme-card-row";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-card" + (theme.id === activeId ? " active" : "");
    btn.setAttribute("aria-pressed", theme.id === activeId ? "true" : "false");
    const swatch = document.createElement("span");
    swatch.className = "theme-swatches";
    (theme.swatch || []).forEach((color) => {
      const bit = document.createElement("i");
      bit.style.background = safeThemeValue(color) ? color : "transparent";
      swatch.appendChild(bit);
    });
    const name = document.createElement("strong");
    name.textContent = theme.name || "Тема";
    const blurb = document.createElement("span");
    blurb.textContent = theme.blurb || "";
    btn.append(swatch, name, blurb);
    btn.onclick = () => {
      if (theme.tokens) fillThemeForm(theme);
      applyTheme(theme);
    };
    row.appendChild(btn);
    if (!theme.builtin) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "theme-delete";
      del.textContent = "×";
      del.title = "Удалить тему";
      del.setAttribute("aria-label", `Удалить тему ${theme.name || ""}`);
      del.onclick = () => deleteCustomTheme(theme.id);
      row.appendChild(del);
    }
    box.appendChild(row);
  });
}

function deleteCustomTheme(id) {
  const next = readCustomThemes().filter((theme) => theme.id !== id);
  localStorage.setItem(THEME_CUSTOM_KEY, JSON.stringify(next));
  if (readActiveTheme()?.id === id) applyTheme({ id: "ember" });
  else renderThemeList();
}

function saveCustomTheme(event) {
  event.preventDefault();
  const name = $("theme-name").value.trim();
  if (!name) return;
  const tokens = tokensFromForm();
  const theme = {
    id: `custom:${Date.now().toString(36)}`,
    name,
    tokens,
    color: tokens["--bg"],
  };
  const list = readCustomThemes();
  list.push(theme);
  localStorage.setItem(THEME_CUSTOM_KEY, JSON.stringify(list.slice(-12)));
  applyTheme(theme);
  toast("Тема сохранена");
}

// The server picks the page by the musik_ui cookie (MUSIK_UI sets the
// default); all editions share this script.
function wireUiChoice() {
  const select = $("ui-choice");
  if (!select) return;
  select.value = document.documentElement.dataset.ui === "blakaut" ? "nord"
    : document.documentElement.dataset.ui === "rainedev" ? "rainedev"
    : hasAuroraLayout() || document.querySelector('link[href^="/aurora.css"]') ? "aurora"
    : document.querySelector('link[href^="/redesign.css"]') ? "mozgolika" : "original";
  if (hasAuroraLayout()) {
    const profileLabel = document.querySelector('.tab[data-nav="me"][data-view="profile"] span');
    if (profileLabel) profileLabel.textContent = "Профиль";
  }
  if (document.documentElement.dataset.ui === "rainedev") {
    document.addEventListener("keydown", (event) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey
          || event.target?.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      libTab = "tracks";
      libArtist = null;
      setView("library", "collection");
      $("lib-filter")?.focus();
    });
  }
  select.onchange = () => {
    document.cookie = `musik_ui=${select.value}; path=/; max-age=31536000; SameSite=Lax`;
    location.assign("/");
  };
}

function wireEditorNavigation() {
  const nav = document.querySelector(".top .tabs");
  const main = document.querySelector(".shell main");
  if (!nav || !main) return;

  if (!nav.querySelector('[data-view="editor"]')) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tab";
    button.dataset.view = "editor";
    button.dataset.nav = "editor";
    button.setAttribute("aria-label", "Редактор");
    button.innerHTML = "<span>Редактор</span>";
    const anchor = nav.querySelector('[data-view="equalizer"]') || nav.querySelector('[data-view="home"]') || nav.lastElementChild;
    anchor?.after(button);
  }

  if (!$("view-editor")) {
    const view = document.createElement("section");
    view.id = "view-editor";
    view.className = "view";
    view.setAttribute("aria-label", "Редактор");
    view.classList.add("tag-editor-view");
    view.innerHTML = `
      <header class="tag-editor-head">
        <div class="tag-editor-head-copy">
          <span class="eyebrow">Мастерская библиотеки</span>
          <h1 class="page-title">Редактор</h1>
          <p class="sub">Наведи порядок в метаданных, обложках и файлах — всё в одном месте.</p>
        </div>
        <div class="tag-editor-capabilities" aria-label="Возможности редактора">
          <span>Теги</span><span>Обложки</span><span>Пакетно</span>
        </div>
      </header>

      <section class="tag-editor-pick panel" aria-labelledby="editor-pick-title">
        <div class="tag-editor-section-title">
          <span class="tag-editor-section-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
          </span>
          <div><h2 id="editor-pick-title">Выбери трек или альбом</h2><p>Редактируй один файл либо общие теги всего альбома.</p></div>
        </div>
        <div class="editor-source-mode" role="tablist" aria-label="Режим редактора">
          <button type="button" class="active" role="tab" aria-selected="true" data-editor-mode="track">Один трек</button>
          <button type="button" role="tab" aria-selected="false" data-editor-mode="album">Целый альбом</button>
        </div>
        <div class="tag-editor-pick-controls">
          <label><span>Поиск по библиотеке</span><input type="search" data-editor-search placeholder="Название, исполнитель или альбом"></label>
          <label><span data-editor-choice-label>Трек</span><select data-editor-track><option value="">Загрузка библиотеки…</option></select></label>
          <button type="button" class="btn primary tag-editor-open" data-editor-load>Открыть</button>
        </div>
      </section>

      <form class="tag-editor-workspace editor-album-workspace panel" data-editor-album-form hidden>
        <header class="tag-editor-workspace-head">
          <div><span class="panel-kicker">Целый альбом</span><h2 data-editor-album-title>Общие теги альбома</h2><p class="editor-album-sub" data-editor-album-meta></p></div>
          <span class="tag-editor-save-state" data-editor-album-status></span>
        </header>
        <div class="editor-album-layout">
          <aside class="editor-album-tracks-wrap">
            <div class="editor-album-tracks-head"><strong>Треки</strong><span>Нажми, чтобы редактировать отдельно</span></div>
            <div class="editor-album-tracks" data-editor-album-tracks></div>
          </aside>
          <div class="editor-album-common">
            <p class="editor-album-hint">Отметь только те поля, которые нужно одинаково изменить у всех треков.</p>
            <div class="editor-album-fields" data-editor-album-fields></div>
            <div class="editor-album-cover-row">
              <label class="editor-album-apply"><input type="checkbox" data-album-cover-apply><span>Применить новую обложку ко всем трекам</span></label>
              <label class="editor-file-button"><span>Выбрать изображение</span><input type="file" accept="image/*" data-editor-album-cover></label>
              <label class="editor-album-apply editor-danger-check"><input type="checkbox" data-editor-album-cover-remove><span>Удалить обложку у всех треков</span></label>
            </div>
          </div>
        </div>
        <footer class="tag-editor-actions">
          <p>Изменения будут записаны во все музыкальные файлы выбранного альбома.</p>
          <button type="submit" class="btn primary">Сохранить весь альбом</button>
        </footer>
      </form>

      <form class="tag-editor-workspace panel" data-editor-form hidden>
        <header class="tag-editor-workspace-head">
          <div><button type="button" class="tiny editor-back-album" data-editor-back-album hidden>К выбранному альбому</button><span class="panel-kicker">Один трек</span><h2>Метаданные файла</h2></div>
          <span class="tag-editor-save-state" data-editor-status></span>
        </header>
        <div class="tag-editor-workspace-grid">
          <aside class="tag-editor-cover">
            <div class="editor-cover-frame">
              <span class="editor-cover-placeholder" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>
              </span>
              <img data-editor-cover alt="Обложка трека">
            </div>
            <div class="tag-editor-cover-copy"><strong>Обложка</strong><span>JPG, PNG или WebP</span></div>
            <label class="editor-file-button"><span>Заменить изображение</span><input type="file" accept="image/*" data-editor-cover-file></label>
            <label class="editor-tool-check editor-danger-check"><input type="checkbox" data-editor-cover-remove><span>Удалить вшитую обложку</span></label>
          </aside>
          <div class="tag-editor-fields" data-editor-fields></div>
        </div>
        <footer class="tag-editor-actions">
          <p>Изменения будут записаны непосредственно в музыкальный файл.</p>
          <button type="submit" class="btn primary">Сохранить изменения</button>
        </footer>
      </form>

      <details class="editor-toolbox panel">
        <summary>
          <span class="tag-editor-section-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5-5L12 3.6 8.4 7.2 6.1 4.9a4 4 0 0 0 5 5L4 17a2.1 2.1 0 0 0 3 3l7.1-7.1a4 4 0 0 0 5-5l-2.3 2.3-3-3Z"/></svg>
          </span>
          <span class="editor-toolbox-summary-copy"><strong>Пакетные инструменты</strong><small>Обработка нескольких треков, переименование и конвертация</small></span>
          <span class="editor-toolbox-chevron" aria-hidden="true"></span>
        </summary>
        <div class="editor-toolbox-body">
          <div class="editor-batch-picker">
            <div><span class="panel-kicker">Область действия</span><h3>Треки для операции</h3><p>Используй Ctrl или Shift, чтобы выбрать несколько записей.</p></div>
            <select multiple size="7" data-editor-batch aria-label="Треки для пакетной операции"></select>
            <label class="editor-tool-check editor-all-check"><input type="checkbox" data-tool-all><span><strong>Вся библиотека</strong><small>Игнорировать выбранные треки</small></span></label>
          </div>
          <div class="editor-tool-grid">
            <label><span>Шаблон имени → теги</span><input data-tool-parse value="{artist} - {title}"></label>
            <label><span>Шаблон переименования</span><input data-tool-rename value="{track:02d} - {title}"></label>
            <label><span>Правка текста</span><select data-tool-text><option value="trim">Удалить лишние пробелы</option><option value="title">Заглавные буквы</option><option value="upper">ВЕРХНИЙ РЕГИСТР</option><option value="lower">нижний регистр</option><option value="sentence">Первое слово с большой</option><option value="brackets">Удалить текст в скобках</option><option value="feat">Перенести feat. в исполнитель</option></select></label>
            <label><span>Формат конвертации</span><select data-tool-convert><option value="flac">FLAC без потерь</option><option value="alac">ALAC / M4A без потерь</option><option value="wav16">WAV 16 бит</option><option value="wav24">WAV 24 бита</option><option value="mp3_320">MP3 320 kbps</option><option value="mp3_v0">MP3 VBR V0</option><option value="mp3_192">MP3 192 kbps</option><option value="aac256">AAC M4A 256 kbps</option><option value="ogg6">OGG Vorbis</option><option value="opus160">Opus 160 kbps</option></select></label>
            <label class="editor-tool-check"><input type="checkbox" data-tool-converted><span>Сохранять результат в папку converted</span></label>
            <label class="editor-tool-check editor-danger-check"><input type="checkbox" data-tool-delete-source><span>Удалить оригиналы после конвертации</span></label>
            <label class="editor-tool-check"><input type="checkbox" data-tool-force-cover><span>Перезаписать существующие обложки</span></label>
            <label class="editor-cue-field"><span>CUE-лист</span><input type="file" accept=".cue,text/plain" data-tool-cue></label>
          </div>
          <div class="editor-tool-actions-head"><div><span class="panel-kicker">Действие</span><h3>Что сделать с файлами</h3></div></div>
          <div class="editor-tool-buttons">
            <button type="button" class="btn" data-tool-run="parse_filename">Теги из имени файла</button>
            <button type="button" class="btn" data-tool-run="text_ops">Исправить текст</button>
            <button type="button" class="btn" data-tool-run="autonumber">Пронумеровать альбомы</button>
            <button type="button" class="btn" data-tool-run="rename">Переименовать файлы</button>
            <button type="button" class="btn" data-tool-run="clean_tags">Очистить теги</button>
            <button type="button" class="btn" data-tool-run="clean_names">Очистить имена файлов</button>
            <button type="button" class="btn" data-tool-run="embed_artwork">Встроить обложки</button>
            <button type="button" class="btn" data-tool-run="albumartist_from_artist">Заполнить исполнителя альбома</button>
            <button type="button" class="btn" data-tool-run="title_from_filename">Название из файла</button>
            <button type="button" class="btn" data-tool-run="convert">Конвертировать</button>
            <button type="button" class="btn" data-tool-run="cue_split">Разрезать по CUE</button>
          </div>
          <p class="editor-tool-status" data-tool-status aria-live="polite"></p>
        </div>
      </details>`;
    main.append(view);
    wireTagEditor(view);
  }
}

function wireTagEditor(view) {
  const search = view.querySelector("[data-editor-search]"), select = view.querySelector("[data-editor-track]");
  const batch = view.querySelector("[data-editor-batch]");
  const form = view.querySelector("[data-editor-form]"), fieldsBox = view.querySelector("[data-editor-fields]"), status = view.querySelector("[data-editor-status]");
  const albumForm = view.querySelector("[data-editor-album-form]"), albumFields = view.querySelector("[data-editor-album-fields]");
  const albumStatus = view.querySelector("[data-editor-album-status]"), albumTracksBox = view.querySelector("[data-editor-album-tracks]");
  const labels = {title:"Название",artist:"Исполнитель",album:"Альбом",albumartist:"Исполнитель альбома",genre:"Жанр",date:"Год / дата",track:"Номер трека",tracktotal:"Всего треков",disc:"Номер диска",disctotal:"Всего дисков",composer:"Композитор",publisher:"Издатель / лейбл",copyright:"Copyright",bpm:"BPM",comment:"Комментарий",lyrics:"Текст песни",grouping:"Группировка",lyricist:"Автор текста",isrc:"ISRC",rating:"Рейтинг 0–5",rg_track_gain:"ReplayGain трека",rg_track_peak:"ReplayGain пик трека",rg_album_gain:"ReplayGain альбома",rg_album_peak:"ReplayGain пик альбома",mb_trackid:"MusicBrainz Track ID",mb_albumid:"MusicBrainz Album ID",mb_artistid:"MusicBrainz Artist ID",lrc:"Синхронный текст LRC"};
  const albumLabels = {album:"Альбом",albumartist:"Исполнитель альбома",genre:"Жанр",date:"Год / дата",tracktotal:"Всего треков",disc:"Номер диска",disctotal:"Всего дисков",composer:"Композитор",publisher:"Издатель / лейбл",copyright:"Copyright",grouping:"Группировка",rg_album_gain:"ReplayGain альбома",rg_album_peak:"ReplayGain пик альбома",mb_albumid:"MusicBrainz Album ID"};
  let catalog = [];
  let originalLrc = "";
  let editorMode = "track";
  let albumGroups = [];
  let activeAlbum = null;
  let activeTrackID = 0;
  const waitJob = async (id) => {
    for (let i = 0; i < 180; i++) {
      const job = await api(`/api/editor/jobs/${id}`);
      if (job.status === "done") return job.result;
      if (job.status === "error" || job.status === "failed") throw new Error(job.error || "Не удалось выполнить задачу редактора");
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("Истекло время ожидания обработки файла");
  };
  const buildAlbumGroups = () => {
    const groups = new Map();
    for (const track of catalog) {
      const album = String(track.album || "").trim();
      if (!album) continue;
      const artist = String(track.album_artist || track.artist || "Неизвестный исполнитель").trim();
      const key = JSON.stringify([artist.toLocaleLowerCase(), album.toLocaleLowerCase()]);
      if (!groups.has(key)) groups.set(key, { key, artist, album, tracks: [] });
      groups.get(key).tracks.push(track);
    }
    albumGroups = [...groups.values()].sort((a, b) => `${a.artist} ${a.album}`.localeCompare(`${b.artist} ${b.album}`, "ru"));
  };
  const refreshOptions = () => {
    const q = search.value.trim().toLocaleLowerCase();
    const current = select.value;
    select.replaceChildren(new Option(editorMode === "album" ? "Выбери альбом" : "Выбери трек", ""));
    if (editorMode === "album") {
      for (const group of albumGroups.filter((item) => `${item.artist} ${item.album} ${item.tracks.map((track) => track.title).join(" ")}`.toLocaleLowerCase().includes(q))) {
        select.add(new Option(`${group.artist} — ${group.album} · ${group.tracks.length} тр.`, group.key));
      }
      if (albumGroups.some((group) => group.key === current)) select.value = current;
    } else {
      for (const track of catalog.filter((t) => `${t.artist} ${t.title} ${t.album}`.toLocaleLowerCase().includes(q))) {
        select.add(new Option(`${track.artist} — ${track.title}${track.album ? ` · ${track.album}` : ""}`, track.id));
      }
      if (catalog.some((t) => String(t.id) === current)) select.value = current;
    }
    const selected = new Set([...batch.selectedOptions].map((o) => o.value)); batch.replaceChildren();
    for (const track of catalog.filter((t) => `${t.artist} ${t.title} ${t.album}`.toLocaleLowerCase().includes(q))) {
      const option = new Option(`${track.artist} — ${track.title}${track.album ? ` · ${track.album}` : ""}`, track.id); option.selected = selected.has(String(track.id)); batch.add(option);
    }
  };
  api("/api/library").then((rows) => { catalog = rows || []; buildAlbumGroups(); refreshOptions(); }).catch((error) => { status.textContent = error.message; });
  search.addEventListener("input", refreshOptions);
  const setEditorMode = (mode) => {
    editorMode = mode;
    view.querySelectorAll("[data-editor-mode]").forEach((button) => {
      const active = button.dataset.editorMode === mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-selected", String(active));
    });
    view.querySelector("[data-editor-choice-label]").textContent = mode === "album" ? "Альбом" : "Трек";
    select.value = "";
    form.hidden = true;
    albumForm.hidden = true;
    refreshOptions();
  };
  view.querySelectorAll("[data-editor-mode]").forEach((button) => button.onclick = () => setEditorMode(button.dataset.editorMode));
  const loadTrack = async (trackID = select.value, fromAlbum = false) => {
    if (!trackID) return;
    activeTrackID = Number(trackID);
    view.querySelector("[data-editor-back-album]").hidden = !fromAlbum;
    form.hidden = true;
    status.textContent = "Читаю теги файла…";
    try {
      const queued = await api(`/api/tracks/${activeTrackID}/tags`);
      const result = await waitJob(queued.job_id);
      fieldsBox.replaceChildren();
      for (const [key, label] of Object.entries(labels)) {
        const wrap = document.createElement("label"); wrap.className = "tag-editor-field"; wrap.textContent = label;
        const input = ["comment", "lyrics", "lrc"].includes(key) ? document.createElement("textarea") : document.createElement("input");
        input.name = key; input.value = result.tags?.[key] || ""; if (input.tagName === "TEXTAREA") input.rows = key === "lrc" || key === "lyrics" ? 7 : 3;
        wrap.append(input); fieldsBox.append(wrap);
      }
      originalLrc = result.tags?.lrc || "";
      const cover = view.querySelector("[data-editor-cover]"); cover.src = result.tags?.cover_base64 ? `data:${result.tags.cover_mime || "image/jpeg"};base64,${result.tags.cover_base64}` : ""; cover.hidden = !result.tags?.cover_base64; view.querySelector("[data-editor-cover-remove]").checked = false; view.querySelector("[data-editor-cover-file]").value = ""; form.hidden = false; status.textContent = result.path ? `Файл: ${result.path}` : "Теги загружены";
    } catch (error) { status.textContent = error.message; toast(error.message); }
  };
  const openAlbum = () => {
    activeAlbum = albumGroups.find((group) => group.key === select.value) || null;
    if (!activeAlbum) return;
    form.hidden = true;
    view.querySelector("[data-editor-album-title]").textContent = activeAlbum.album;
    view.querySelector("[data-editor-album-meta]").textContent = `${activeAlbum.artist} · ${activeAlbum.tracks.length} ${ruPlural(activeAlbum.tracks.length, "трек", "трека", "треков")}`;
    albumStatus.textContent = "Выбери поля для массового изменения";
    albumTracksBox.replaceChildren();
    activeAlbum.tracks.forEach((track, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "editor-album-track";
      button.innerHTML = `<span>${index + 1}</span><strong>${escapeHtml(track.title || `Трек ${index + 1}`)}</strong><small>${escapeHtml(track.artist || "")}</small>`;
      button.onclick = () => {
        setEditorMode("track");
        select.value = String(track.id);
        loadTrack(track.id, true);
      };
      albumTracksBox.append(button);
    });
    albumFields.replaceChildren();
    const defaults = {album: activeAlbum.album, albumartist: activeAlbum.artist, tracktotal: String(activeAlbum.tracks.length)};
    for (const [key, label] of Object.entries(albumLabels)) {
      const wrap = document.createElement("label");
      wrap.className = "editor-album-field";
      const apply = document.createElement("input");
      apply.type = "checkbox";
      apply.checked = key === "album" || key === "albumartist";
      apply.dataset.albumApply = key;
      const name = document.createElement("span");
      name.textContent = label;
      const input = document.createElement("input");
      input.name = key;
      input.value = defaults[key] || "";
      input.disabled = !apply.checked;
      apply.onchange = () => { input.disabled = !apply.checked; };
      wrap.append(apply, name, input);
      albumFields.append(wrap);
    }
    const selectedIDs = new Set(activeAlbum.tracks.map((track) => String(track.id)));
    [...batch.options].forEach((option) => { option.selected = selectedIDs.has(option.value); });
    view.querySelector("[data-editor-album-cover]").value = "";
    view.querySelector("[data-album-cover-apply]").checked = false;
    view.querySelector("[data-editor-album-cover-remove]").checked = false;
    albumForm.hidden = false;
  };
  const load = () => editorMode === "album" ? openAlbum() : loadTrack();
  view.querySelector("[data-editor-load]").onclick = load;
  select.addEventListener("change", load);
  view.querySelector("[data-editor-back-album]").onclick = () => {
    if (!activeAlbum) return;
    setEditorMode("album");
    select.value = activeAlbum.key;
    openAlbum();
  };
  view.querySelector("[data-album-cover-apply]").onchange = (event) => {
    if (event.target.checked) view.querySelector("[data-editor-album-cover-remove]").checked = false;
  };
  view.querySelector("[data-editor-album-cover-remove]").onchange = (event) => {
    if (event.target.checked) view.querySelector("[data-album-cover-apply]").checked = false;
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); if (!activeTrackID) return;
    const lrcField = fieldsBox.querySelector("[name=lrc]");
    if ((view.querySelector("[data-editor-cover-remove]").checked || (originalLrc && lrcField && !lrcField.value.trim())) && !confirm("Удалить вшитую обложку или файл LRC? Продолжить?")) return;
    const tags = Object.fromEntries([...fieldsBox.querySelectorAll("[name]")].map((el) => [el.name, el.value]));
    const coverFile = view.querySelector("[data-editor-cover-file]").files?.[0];
    if (coverFile) { tags.cover_base64 = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = reject; reader.readAsDataURL(coverFile); }); tags.cover_mime = coverFile.type || "image/jpeg"; }
    if (view.querySelector("[data-editor-cover-remove]").checked) tags.cover_remove = "true";
    const save = form.querySelector('[type="submit"]'); save.disabled = true; status.textContent = "Сохраняю файл…";
    try {
      const queued = await api(`/api/tracks/${activeTrackID}/tags`, { method: "PUT", body: JSON.stringify(tags) });
      await waitJob(queued.job_id); status.textContent = "Теги сохранены";
      library = []; await loadLibrary(); toast("Теги сохранены");
    } catch (error) { status.textContent = error.message; toast(error.message); }
    finally { save.disabled = false; }
  });
  albumForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!activeAlbum?.tracks.length) return;
    const tags = {};
    albumFields.querySelectorAll("[data-album-apply]:checked").forEach((checkbox) => {
      tags[checkbox.dataset.albumApply] = albumFields.querySelector(`[name="${checkbox.dataset.albumApply}"]`).value;
    });
    const coverApply = view.querySelector("[data-album-cover-apply]").checked;
    const coverRemove = view.querySelector("[data-editor-album-cover-remove]").checked;
    const coverFile = view.querySelector("[data-editor-album-cover]").files?.[0];
    if (coverApply && !coverFile) return toast("Выбери изображение для обложки");
    if (coverApply && coverFile) {
      tags.cover_base64 = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = reject; reader.readAsDataURL(coverFile); });
      tags.cover_mime = coverFile.type || "image/jpeg";
    }
    if (coverRemove) tags.cover_remove = "true";
    if (!Object.keys(tags).length) return toast("Отметь хотя бы одно поле");
    const count = activeAlbum.tracks.length;
    if (!confirm(`Записать выбранные поля во все ${count} ${ruPlural(count, "трек", "трека", "треков")} альбома?`)) return;
    const save = albumForm.querySelector('[type="submit"]');
    save.disabled = true;
    albumStatus.textContent = `Сохраняю 0 из ${count}…`;
    try {
      const queued = await api("/api/editor/tools", { method: "POST", body: JSON.stringify({ operation: "write_tags", track_ids: activeAlbum.tracks.map((track) => track.id), options: { tags } }) });
      const result = await waitJob(queued.job_id);
      albumStatus.textContent = `Готово: изменено ${result.changed ?? count}, ошибок ${result.failed ?? 0}`;
      library = [];
      await loadLibrary();
      window.dispatchEvent(new Event("musik-library-changed"));
      toast("Теги альбома сохранены");
    } catch (error) { albumStatus.textContent = error.message; toast(error.message); }
    finally { save.disabled = false; }
  });
  const toolStatus = view.querySelector("[data-tool-status]");
  view.querySelectorAll("[data-tool-run]").forEach((button) => button.onclick = async () => {
    const operation = button.dataset.toolRun;
    let ids = [...batch.selectedOptions].map((o) => Number(o.value)).filter(Boolean);
    if (!view.querySelector("[data-tool-all]").checked && !ids.length && select.value) ids = [Number(select.value)];
    if (!view.querySelector("[data-tool-all]").checked && !ids.length && !["clean_names", "embed_artwork"].includes(operation)) return toast("Выбери один или несколько треков");
    if (["rename", "clean_names"].includes(operation) && !confirm("Операция изменит имена файлов в библиотеке. Продолжить?")) return;
    if (operation === "convert" && view.querySelector("[data-tool-delete-source]").checked && !confirm("После успешной конвертации оригинальные файлы будут удалены. Продолжить?")) return;
    const options = { all_library: view.querySelector("[data-tool-all]").checked };
    if (operation === "parse_filename") options.pattern = view.querySelector("[data-tool-parse]").value;
    if (operation === "rename") options.pattern = view.querySelector("[data-tool-rename]").value;
    if (operation === "text_ops") options.options = { action: view.querySelector("[data-tool-text]").value, fields: ["title", "artist", "album", "genre", "composer"] };
    if (operation === "convert") { options.preset = view.querySelector("[data-tool-convert]").value; options.converted_folder = view.querySelector("[data-tool-converted]").checked; options.delete_source = view.querySelector("[data-tool-delete-source]").checked; }
    if (operation === "embed_artwork") options.force = view.querySelector("[data-tool-force-cover]").checked;
    if (operation === "cue_split") {
      const file = view.querySelector("[data-tool-cue]").files?.[0]; if (!file) return toast("Выбери CUE-файл");
      options.cue_text = await file.text(); options.cue_name = file.name; options.preset = view.querySelector("[data-tool-convert]").value;
    }
    button.disabled = true; toolStatus.textContent = "Выполняется…";
    try {
      const queued = await api("/api/editor/tools", { method: "POST", body: JSON.stringify({ operation, track_ids: ids, options }) });
      const result = await waitJob(queued.job_id); toolStatus.textContent = `Готово: изменено ${result.changed ?? ""}, ошибок ${result.failed ?? 0}`;
      library = []; await loadLibrary(); window.dispatchEvent(new Event("musik-library-changed"));
      toast("Инструмент завершён");
    } catch (error) { toolStatus.textContent = error.message; toast(error.message); }
    finally { button.disabled = false; }
  });
}

function wireTrashNavigation() {
  const nav = document.querySelector(".top .tabs");
  const main = document.querySelector(".shell main");
  if (!nav || !main || nav.querySelector('[data-view="trash"]')) return;
  const button = document.createElement("button");
  button.type = "button"; button.className = "tab trash-nav-hidden"; button.dataset.view = "trash"; button.dataset.nav = "trash"; button.innerHTML = '<span class="sidebar-nav-label">Корзина</span>';
  const trashIcon = '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>';
  const nord = document.documentElement.dataset.ui === "blakaut";
  const aurora = document.documentElement.dataset.edition === "aurora" || document.documentElement.dataset.edition === "blakaut";
  if (nord || aurora) button.insertAdjacentHTML("afterbegin", `<svg class="sidebar-nav-icon nav-ico aurora-nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${trashIcon}</svg>`);
  const anchor = nav.querySelector('[data-view="editor"]') || nav.lastElementChild;
  anchor?.after(button);
  const view = document.createElement("section"); view.id = "view-trash"; view.className = "view trash-view-hidden";
  view.innerHTML = '<h1 class="page-title">Корзина</h1><p class="sub">Удалённые треки хранятся 14 дней</p><div class="trash-tools"><label class="trash-search-wrap"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input type="search" placeholder="Поиск по трекам, альбомам и артистам" data-trash-search></label><button class="btn" data-restore-all>Восстановить всё</button></div><div data-trash-list></div>';
  main.append(view);
  const list = view.querySelector("[data-trash-list]"), search = view.querySelector("[data-trash-search]");
  const restoreAll = view.querySelector("[data-restore-all]");
  const render = async () => {
    try {
      const data = await api(`/api/trash?q=${encodeURIComponent(search.value)}`);
      const hasItems = Number(data.count) > 0;
      restoreAll.hidden = !hasItems;
      if (hasItems) {
        const wasHidden = button.classList.contains("trash-nav-hidden");
        button.classList.remove("trash-nav-hidden", "trash-nav-exit"); view.classList.remove("trash-view-hidden");
        if (wasHidden) { button.classList.add("trash-nav-enter"); setTimeout(() => button.classList.remove("trash-nav-enter"), 260); }
      } else {
        view.classList.add("trash-view-hidden");
        if (!button.classList.contains("trash-nav-hidden") && !button.classList.contains("trash-nav-exit")) {
          button.classList.add("trash-nav-exit");
          setTimeout(() => { button.classList.remove("trash-nav-exit"); button.classList.add("trash-nav-hidden"); }, 240);
        }
      }
      list.replaceChildren();
      for (const track of data.tracks || []) {
        const row = document.createElement("div"); row.className = "track-row trash-row";
        row.innerHTML = `<button class="linkish trash-play">${escapeHtml(track.artist)} — ${escapeHtml(track.title)} <small>${escapeHtml(track.album)}</small></button><button class="btn" data-restore>Восстановить</button><button class="btn danger" data-purge>Удалить навсегда</button>`;
        row.querySelector(".trash-play").onclick = () => playFixed({ track_id: track.id, name: track.title }).catch((error) => toast(error.message));
        row.querySelector("[data-restore]").onclick = async () => { await api(`/api/trash/${track.id}/restore`, { method: "POST", body: "{}" }); render(); loadLibrary().catch(() => {}); };
        row.querySelector("[data-purge]").onclick = async () => { if (!confirm("Удалить трек безвозвратно?")) return; await api(`/api/trash/${track.id}`, { method: "DELETE" }); render(); };
        list.append(row);
      }
    } catch (error) { list.textContent = error.message; }
  };
  search.addEventListener("input", render); button.onclick = () => { setView("trash", "trash"); render(); };
  restoreAll.onclick = async () => { await api("/api/trash/restore-all", { method: "POST", body: "{}" }); search.value = ""; window.dispatchEvent(new Event("musik-trash-updated")); loadLibrary().catch(() => {}); toast("Все элементы восстановлены"); };
  window.addEventListener("musik-trash-updated", render);
  render();
}

function wireAuroraEnhancements() {
  if (!hasAuroraLayout()) return;

  const iconPaths = {
    home: '<path d="M4 13.5V10l8-6 8 6v10h-5v-6H9v6H4Z"/>',
    equalizer: '<path d="M5 4v6m0 4v6M12 4v2m0 4v10M19 4v9m0 4v3"/><path d="M3 10h4m3-4h4m3 7h4"/>',
    editor: '<path d="M12 3a9 9 0 0 0 0 18h1.2a2 2 0 0 0 0-4H12a2 2 0 0 1 0-4h5a4 4 0 0 0 4-4c0-3.3-4-6-9-6Z"/><circle cx="8" cy="8" r=".8"/><circle cx="12" cy="6" r=".8"/><path d="m14 15 4.8-4.8a1.4 1.4 0 0 1 2 2L16 17"/><path d="M16 17c-.7 2-2 3-4 3 .2-2 1.2-3.4 2-5Z"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    collection: '<path d="M4 5h4v14H4zM10 5h4v14h-4zM16 5l4-1 2 14-4 1z"/>',
    profile: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
    player: '<path d="M9 18V5l11-2v13M9 8l11-2"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    playlists: '<path d="M4 6h11M4 11h11M4 16h7M18 13v8m-4-4h8"/>',
    upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6"/>',
  };
  document.querySelectorAll(".tabs .tab[data-view]").forEach((tab) => {
    if (tab.querySelector(".aurora-nav-ico")) return;
    let key = tab.dataset.view;
    if (key === "library") key = tab.dataset.nav === "search" ? "search" : "collection";
    if (key === "collections") key = "playlists";
    if (key === "profile") key = "profile";
    if (key === "player") key = "player";
    const path = iconPaths[key];
    if (!path) return;
    tab.insertAdjacentHTML("afterbegin", `<svg class="nav-ico aurora-nav-ico" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`);
    tab.classList.add("has-aurora-icon");
  });

  const art = $("art");
  const player = $("view-player");
  if (art && player) {
    art.setAttribute("role", "button");
    art.setAttribute("tabindex", "0");
    art.setAttribute("aria-controls", "now-passport");
    art.setAttribute("aria-expanded", "false");
    art.setAttribute("title", "Показать информацию о треке");
    const togglePassport = () => {
      if (!$("now-passport")?.childElementCount) return;
      const open = !player.classList.contains("passport-open");
      player.classList.toggle("passport-open", open);
      art.setAttribute("aria-expanded", String(open));
      art.setAttribute("title", open ? "Скрыть информацию о треке" : "Показать информацию о треке");
    };
    art.addEventListener("click", togglePassport);
    art.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      togglePassport();
    });
  }

  const seg = document.querySelector("#view-library .seg");
  if (seg && typeof ResizeObserver !== "undefined") {
    new ResizeObserver(updateAuroraSegIndicator).observe(seg);
  }
  requestAnimationFrame(updateAuroraSegIndicator);

  // Every catalog repaint gets a short, capped stagger. The cap keeps large
  // libraries from taking seconds to finish appearing.
  const catalogTargets = [$("lib-list"), $("lib-grid")].filter(Boolean);
  let catalogFrame = 0;
  const animateCatalog = () => {
    catalogFrame = 0;
    catalogTargets.forEach((container) => {
      if (container.hidden || !container.childElementCount) return;
      container.classList.remove("aurora-catalog-enter");
      Array.from(container.children).forEach((item, index) => {
        item.style.setProperty("--catalog-delay", `${Math.min(index, 12) * 30}ms`);
      });
      // Force the old animation state to be discarded before replaying it.
      void container.offsetWidth;
      container.classList.add("aurora-catalog-enter");
    });
  };
  const scheduleCatalogMotion = () => {
    if (catalogFrame) cancelAnimationFrame(catalogFrame);
    catalogFrame = requestAnimationFrame(animateCatalog);
  };
  if (typeof MutationObserver !== "undefined") {
    const catalogObserver = new MutationObserver(scheduleCatalogMotion);
    catalogTargets.forEach((container) => catalogObserver.observe(container, { childList: true }));
  }
  scheduleCatalogMotion();
}

function wireTheme() {
  renderThemeList();
  loadInstalledThemes();
  const radius = $("theme-radius");
  const radiusVal = $("theme-radius-val");
  if (radius && radiusVal) {
    radius.oninput = () => { radiusVal.textContent = radius.value; };
  }
  $("theme-preview")?.addEventListener("click", () => {
    const tokens = tokensFromForm();
    applyTheme({ id: "custom:preview", name: "Preview", tokens, color: tokens["--bg"] }, { persist: false });
  });
  $("theme-form")?.addEventListener("submit", saveCustomTheme);
  syncRetroField();
}

const BLAKAUT_EQ_STORAGE = "musik_equalizer_v2";
const BLAKAUT_EQ_LEGACY_STORAGE = "musik_blakaut_equalizer_v1";
const BLAKAUT_EQ_BANDS = [
  { hz: 31, label: "31" }, { hz: 62, label: "62" }, { hz: 125, label: "125" },
  { hz: 250, label: "250" }, { hz: 500, label: "500" }, { hz: 1000, label: "1k" },
  { hz: 2000, label: "2k" }, { hz: 4000, label: "4k" }, { hz: 8000, label: "8k" },
  { hz: 16000, label: "16k" },
];
const BLAKAUT_EQ_TONE = [
  { id: "bass", label: "Бас", type: "lowshelf", hz: 110, hint: "Низкие" },
  { id: "mid", label: "Середина", type: "peaking", hz: 1000, q: .72, hint: "Средние" },
  { id: "treble", label: "Высокие", type: "highshelf", hz: 8500, hint: "Верхние" },
];
const BLAKAUT_EQ_PRESETS = [
  { id: "flat", name: "Ровный", bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0 },
  { id: "bass", name: "Больше баса", bands: [4, 5, 4, 2, 0, 0, 0, 1, 2, 2], preamp: -2 },
  { id: "bass-light", name: "Меньше баса", bands: [-4, -4, -2, 0, 1, 1, 0, 0, 0, 0], preamp: 0 },
  { id: "vocal", name: "Вокал", bands: [-3, -2, 0, 2, 4, 4, 3, 1, -1, -2], preamp: -1 },
  { id: "rock", name: "Рок", bands: [4, 3, 1, -2, -1, 2, 4, 5, 3, 3], preamp: -2 },
  { id: "electronic", name: "Электроника", bands: [3, 4, 2, 0, -2, 1, 0, 2, 3, 4], preamp: -2 },
  { id: "jazz", name: "Джаз", bands: [3, 2, 0, 2, -2, -2, 0, 1, 3, 4], preamp: -1 },
  { id: "classical", name: "Классика", bands: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4], preamp: -2 },
  { id: "speech", name: "Речь", bands: [-5, -3, -1, 2, 4, 5, 4, 2, 0, -2], preamp: -1 },
];
let blakautEqContext = null;
let blakautEqSource = null;
let blakautEqPreamp = null;
let blakautEqToneFilters = [];
let blakautEqFilters = [];
let blakautEqState = { enabled: false, bands: Array(10).fill(0), tone: { bass: 0, mid: 0, treble: 0 }, preamp: 0, preset: "preset:flat" };

function readBlakautEqState() {
  try {
    const saved = JSON.parse(localStorage.getItem(BLAKAUT_EQ_STORAGE) || localStorage.getItem(BLAKAUT_EQ_LEGACY_STORAGE) || "null");
    if (!saved || typeof saved !== "object") return;
    blakautEqState = {
      enabled: saved.enabled === true,
      bands: BLAKAUT_EQ_BANDS.map((_, i) => Math.max(-12, Math.min(12, Number(saved.bands?.[i]) || 0))),
      tone: Object.fromEntries(BLAKAUT_EQ_TONE.map((control) => [control.id, Math.max(-12, Math.min(12, Number(saved.tone?.[control.id]) || 0))])),
      preamp: Math.max(-12, Math.min(12, Number(saved.preamp) || 0)),
      preset: typeof saved.preset === "string" ? saved.preset : "manual",
    };
  } catch (_) {}
}

function readBlakautEqCustomPresets() {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${BLAKAUT_EQ_STORAGE}_presets`) || localStorage.getItem(`${BLAKAUT_EQ_LEGACY_STORAGE}_presets`) || "[]");
  return Array.isArray(parsed) ? parsed.filter((preset) => preset && typeof preset.id === "string" && typeof preset.name === "string" && Array.isArray(preset.bands) && preset.bands.length === BLAKAUT_EQ_BANDS.length) : [];
  } catch (_) {
    return [];
  }
}

function saveBlakautEqState() {
  try { localStorage.setItem(BLAKAUT_EQ_STORAGE, JSON.stringify(blakautEqState)); } catch (_) {}
}

function setBlakautEqStatus(message) {
  const status = $("eq-status");
  if (status) status.textContent = message;
}

function renderBlakautEqPresets() {
  const select = $("eq-preset");
  if (!select) return;
  const custom = readBlakautEqCustomPresets();
  select.replaceChildren();
  const manual = document.createElement("option");
  manual.value = "manual";
  manual.textContent = "Своя настройка";
  select.appendChild(manual);
  const builtins = document.createElement("optgroup");
  builtins.label = "Готовые пресеты";
  BLAKAUT_EQ_PRESETS.forEach((preset) => {
    const option = document.createElement("option");
    option.value = `preset:${preset.id}`;
    option.textContent = preset.name;
    builtins.appendChild(option);
  });
  select.appendChild(builtins);
  if (custom.length) {
    const mine = document.createElement("optgroup");
    mine.label = "Мои пресеты";
    custom.forEach((preset) => {
      const option = document.createElement("option");
      option.value = `custom:${preset.id}`;
      option.textContent = preset.name;
      mine.appendChild(option);
    });
    select.appendChild(mine);
  }
  select.value = [...select.options].some((option) => option.value === blakautEqState.preset) ? blakautEqState.preset : "manual";
  const remove = $("eq-delete");
  if (remove) remove.disabled = !select.value.startsWith("custom:");
}

function updateBlakautEqGraph() {
  if (!blakautEqContext) return;
  const now = blakautEqContext.currentTime;
  const preamp = blakautEqState.enabled ? 10 ** (blakautEqState.preamp / 20) : 1;
  blakautEqPreamp.gain.setTargetAtTime(preamp, now, .035);
  blakautEqToneFilters.forEach((filter, index) => {
    filter.gain.setTargetAtTime(blakautEqState.enabled ? blakautEqState.tone[BLAKAUT_EQ_TONE[index].id] : 0, now, .035);
  });
  blakautEqFilters.forEach((filter, index) => {
    filter.gain.setTargetAtTime(blakautEqState.enabled ? blakautEqState.bands[index] : 0, now, .035);
  });
}

function ensureBlakautEqGraph() {
  if (blakautEqContext) return true;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const audio = $("audio");
  if (!AudioContextClass || !audio) return false;
  blakautEqContext = new AudioContextClass();
  blakautEqSource = blakautEqContext.createMediaElementSource(audio);
  blakautEqPreamp = blakautEqContext.createGain();
  blakautEqToneFilters = BLAKAUT_EQ_TONE.map((control) => {
    const filter = blakautEqContext.createBiquadFilter();
    filter.type = control.type;
    filter.frequency.value = control.hz;
    if (control.q) filter.Q.value = control.q;
    return filter;
  });
  blakautEqFilters = BLAKAUT_EQ_BANDS.map((band) => {
    const filter = blakautEqContext.createBiquadFilter();
    filter.type = "peaking";
    filter.frequency.value = band.hz;
    filter.Q.value = 1.15;
    return filter;
  });
  blakautEqSource.connect(blakautEqPreamp);
  let previous = blakautEqPreamp;
  blakautEqToneFilters.forEach((filter) => {
    previous.connect(filter);
    previous = filter;
  });
  blakautEqFilters.forEach((filter) => {
    previous.connect(filter);
    previous = filter;
  });
  previous.connect(blakautEqContext.destination);
  updateBlakautEqGraph();
  return true;
}

function updateBlakautEqToneKnob(id, value) {
  const numeric = Math.max(-12, Math.min(12, Math.round(Number(value) * 2) / 2));
  blakautEqState.tone[id] = numeric;
  const knob = $(`eq-tone-${id}`);
  const output = $(`eq-tone-value-${id}`);
  if (knob) {
    knob.style.setProperty("--knob-angle", `${(numeric / 12) * 135}deg`);
    knob.setAttribute("aria-valuenow", String(numeric));
    knob.setAttribute("aria-valuetext", `${numeric > 0 ? "+" : ""}${numeric} dB`);
  }
  if (output) output.textContent = `${numeric > 0 ? "+" : ""}${numeric} dB`;
  blakautEqState.preset = "manual";
  renderBlakautEqPresets();
  saveBlakautEqState();
  updateBlakautEqGraph();
  renderBlakautEqCurve();
}

function renderBlakautEqCurve() {
  if (document.documentElement.dataset.edition === "aurora") {
    document.querySelectorAll("#view-equalizer .eq-fader").forEach((fader) => {
      const slider = fader.querySelector(".eq-band-slider");
      if (!slider) return;
      const min = Number(slider.min);
      const max = Number(slider.max);
      fader.style.setProperty("--aurora-fill", `${((Number(slider.value) - min) / (max - min)) * 100}%`);
    });
    const preamp = $("eq-preamp");
    if (preamp) preamp.style.setProperty("--aurora-fill", `${((Number(preamp.value) - Number(preamp.min)) / (Number(preamp.max) - Number(preamp.min))) * 100}%`);
  }
  const line = $("eq-curve-line");
  const area = $("eq-curve-area");
  const markers = $("eq-curve-points");
  if (!line || !area || !markers) return;
  const x0 = 48, x1 = 790, y0 = 100, yScale = 78, bottom = 178;
  const responseAt = (frequency) => {
    let db = blakautEqState.preamp;
    const bass = blakautEqState.tone.bass;
    const mid = blakautEqState.tone.mid;
    const treble = blakautEqState.tone.treble;
    db += bass / (1 + (frequency / 110) ** 4);
    db += mid * Math.exp(-.5 * (Math.log(frequency / 1000) / .48) ** 2);
    db += treble / (1 + (8500 / frequency) ** 4);
    BLAKAUT_EQ_BANDS.forEach((band, index) => {
      const width = .30;
      db += blakautEqState.bands[index] * Math.exp(-.5 * (Math.log(frequency / band.hz) / width) ** 2);
    });
    return Math.max(-24, Math.min(24, db));
  };
  const xyAt = (frequency) => {
    const x = x0 + (Math.log10(frequency / 20) / 3) * (x1 - x0);
    const y = y0 - (responseAt(frequency) / 24) * yScale;
    return [x, y];
  };
  const points = Array.from({ length: 151 }, (_, index) => xyAt(20 * 1000 ** (index / 150)));
  const path = points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  line.setAttribute("d", path);
  area.setAttribute("d", `${path} L${x1},${bottom} L${x0},${bottom} Z`);
  markers.replaceChildren();
  const namespace = "http://www.w3.org/2000/svg";
  BLAKAUT_EQ_BANDS.forEach((band) => {
    const [cx, cy] = xyAt(band.hz);
    const marker = document.createElementNS(namespace, "circle");
    marker.setAttribute("cx", cx.toFixed(1));
    marker.setAttribute("cy", cy.toFixed(1));
    marker.setAttribute("r", "2.7");
    markers.appendChild(marker);
  });
}

function applyBlakautEqPreset(id) {
  let preset = null;
  if (id.startsWith("preset:")) preset = BLAKAUT_EQ_PRESETS.find((item) => `preset:${item.id}` === id);
  if (id.startsWith("custom:")) preset = readBlakautEqCustomPresets().find((item) => `custom:${item.id}` === id);
  if (!preset) {
    blakautEqState.preset = "manual";
    renderBlakautEqPresets();
    return;
  }
  blakautEqState.bands = BLAKAUT_EQ_BANDS.map((_, i) => Math.max(-12, Math.min(12, Number(preset.bands[i]) || 0)));
  blakautEqState.tone = Object.fromEntries(BLAKAUT_EQ_TONE.map((control) => [control.id, Math.max(-12, Math.min(12, Number(preset.tone?.[control.id]) || 0))]));
  blakautEqState.preamp = Math.max(-12, Math.min(12, Number(preset.preamp) || 0));
  blakautEqState.preset = id;
  BLAKAUT_EQ_BANDS.forEach((_, i) => {
    const slider = $(`eq-band-${i}`);
    const output = $(`eq-band-value-${i}`);
    if (slider) slider.value = String(blakautEqState.bands[i]);
    if (output) output.textContent = `${blakautEqState.bands[i] > 0 ? "+" : ""}${blakautEqState.bands[i]} dB`;
  });
  $("eq-preamp").value = String(blakautEqState.preamp);
  $("eq-preamp-value").textContent = `${blakautEqState.preamp > 0 ? "+" : ""}${blakautEqState.preamp} dB`;
  BLAKAUT_EQ_TONE.forEach((control) => updateBlakautEqToneKnob(control.id, blakautEqState.tone[control.id]));
  blakautEqState.preset = id;
  renderBlakautEqPresets();
  saveBlakautEqState();
  updateBlakautEqGraph();
  renderBlakautEqCurve();
  setBlakautEqStatus(`Пресет «${preset.name}» применён.`);
}

function wireBlakautEqualizer() {
  readBlakautEqState();
  const bands = $("eq-bands");
  if (!bands) return;
  bands.replaceChildren();
  BLAKAUT_EQ_BANDS.forEach((band, index) => {
    const fader = document.createElement("label");
    fader.className = "eq-fader";
    fader.setAttribute("for", `eq-band-${index}`);
    const value = document.createElement("output");
    value.id = `eq-band-value-${index}`;
    value.textContent = `${blakautEqState.bands[index] > 0 ? "+" : ""}${blakautEqState.bands[index]} dB`;
    const slider = document.createElement("input");
    slider.id = `eq-band-${index}`;
    slider.className = "eq-band-slider";
    slider.type = "range";
    slider.min = "-12";
    slider.max = "12";
    slider.step = "0.5";
    slider.value = String(blakautEqState.bands[index]);
    slider.setAttribute("aria-label", `${band.label} герц`);
    slider.addEventListener("input", () => {
      blakautEqState.bands[index] = Number(slider.value);
      value.textContent = `${blakautEqState.bands[index] > 0 ? "+" : ""}${blakautEqState.bands[index]} dB`;
      blakautEqState.preset = "manual";
      renderBlakautEqPresets();
      saveBlakautEqState();
      updateBlakautEqGraph();
      renderBlakautEqCurve();
      setBlakautEqStatus("Своя настройка обновлена.");
    });
    const zero = document.createElement("span");
    zero.className = "eq-zero-mark";
    const frequency = document.createElement("span");
    frequency.className = "eq-frequency";
    frequency.textContent = band.label;
    fader.append(value, slider, zero, frequency);
    bands.appendChild(fader);
  });

  const curveWrap = document.querySelector("#view-equalizer .eq-curve-wrap");
  const curveSvg = $("eq-curve");
  if (curveWrap && curveSvg) {
    let curveDragging = false;
    const editCurveAt = (event) => {
      const point = curveSvg.createSVGPoint();
      point.x = event.clientX;
      point.y = event.clientY;
      const local = point.matrixTransform(curveSvg.getScreenCTM().inverse());
      const x = Math.max(48, Math.min(790, local.x));
      const hz = 20 * 1000 ** ((x - 48) / (790 - 48));
      let nearest = 0;
      BLAKAUT_EQ_BANDS.forEach((band, index) => {
        if (Math.abs(Math.log(hz / band.hz)) < Math.abs(Math.log(hz / BLAKAUT_EQ_BANDS[nearest].hz))) nearest = index;
      });
      const db = Math.max(-12, Math.min(12, ((100 - local.y) / 78) * 24));
      const slider = $(`eq-band-${nearest}`);
      slider.value = String(Math.round(db * 2) / 2);
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    };
    curveWrap.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      curveDragging = true;
      curveWrap.setPointerCapture(event.pointerId);
      editCurveAt(event);
    });
    curveWrap.addEventListener("pointermove", (event) => { if (curveDragging) editCurveAt(event); });
    curveWrap.addEventListener("pointerup", () => { curveDragging = false; });
    curveWrap.addEventListener("pointercancel", () => { curveDragging = false; });
  }

  const toneControls = $("eq-tone-controls");
  toneControls.replaceChildren();
  BLAKAUT_EQ_TONE.forEach((control) => {
    const wrap = document.createElement("div");
    wrap.className = "eq-tone-control";
    const name = document.createElement("span");
    name.className = "eq-tone-name";
    name.textContent = control.label;
    const knob = document.createElement("button");
    knob.type = "button";
    knob.className = "eq-tone-knob";
    knob.id = `eq-tone-${control.id}`;
    knob.setAttribute("role", "slider");
    knob.setAttribute("aria-label", `${control.label}, настройка тона`);
    knob.setAttribute("aria-valuemin", "-12");
    knob.setAttribute("aria-valuemax", "12");
    knob.setAttribute("aria-valuenow", String(blakautEqState.tone[control.id]));
    knob.setAttribute("aria-valuetext", `${blakautEqState.tone[control.id]} dB`);
    const value = document.createElement("output");
    value.id = `eq-tone-value-${control.id}`;
    const range = document.createElement("span");
    range.className = "eq-tone-range";
    range.innerHTML = "−12 <i></i> +12";
    updateBlakautEqToneKnob(control.id, blakautEqState.tone[control.id]);
    let dragging = false;
    const setFromPointer = (event) => {
      const rect = knob.getBoundingClientRect();
      const angle = Math.atan2(event.clientX - (rect.left + rect.width / 2), -(event.clientY - (rect.top + rect.height / 2))) * 180 / Math.PI;
      updateBlakautEqToneKnob(control.id, Math.max(-12, Math.min(12, ((Math.max(-135, Math.min(135, angle)) + 135) / 270) * 24 - 12)));
    };
    knob.addEventListener("pointerdown", (event) => { dragging = true; knob.setPointerCapture(event.pointerId); setFromPointer(event); });
    knob.addEventListener("pointermove", (event) => { if (dragging) setFromPointer(event); });
    knob.addEventListener("pointerup", () => { dragging = false; });
    knob.addEventListener("pointercancel", () => { dragging = false; });
    knob.addEventListener("keydown", (event) => {
      let next = blakautEqState.tone[control.id];
      if (event.key === "ArrowUp" || event.key === "ArrowRight") next += .5;
      else if (event.key === "ArrowDown" || event.key === "ArrowLeft") next -= .5;
      else if (event.key === "Home") next = -12;
      else if (event.key === "End") next = 12;
      else return;
      event.preventDefault();
      updateBlakautEqToneKnob(control.id, next);
    });
    wrap.append(name, knob, value, range);
    toneControls.appendChild(wrap);
    updateBlakautEqToneKnob(control.id, blakautEqState.tone[control.id]);
  });

  const preamp = $("eq-preamp");
  const preampValue = $("eq-preamp-value");
  preamp.value = String(blakautEqState.preamp);
  preampValue.textContent = `${blakautEqState.preamp > 0 ? "+" : ""}${blakautEqState.preamp} dB`;
  preamp.addEventListener("input", () => {
    blakautEqState.preamp = Number(preamp.value);
    preampValue.textContent = `${blakautEqState.preamp > 0 ? "+" : ""}${blakautEqState.preamp} dB`;
    blakautEqState.preset = "manual";
    renderBlakautEqPresets();
    saveBlakautEqState();
    updateBlakautEqGraph();
    renderBlakautEqCurve();
  });

  const enabled = $("eq-enabled");
  const powerCaption = $("eq-power-caption");
  enabled.checked = blakautEqState.enabled;
  const updatePowerLabel = () => {
    powerCaption.textContent = enabled.checked ? "Включён для текущего звука" : "Выключен";
    $("view-equalizer").classList.toggle("eq-is-on", enabled.checked);
    $("eq-power").classList.toggle("is-on", enabled.checked);
  };
  enabled.addEventListener("change", async () => {
    blakautEqState.enabled = enabled.checked;
    updatePowerLabel();
    if (enabled.checked) {
      try {
        if (!ensureBlakautEqGraph()) throw new Error("Web Audio API недоступен в этом браузере.");
        await blakautEqContext.resume();
        updateBlakautEqGraph();
        setBlakautEqStatus("Эквалайзер включён.");
      } catch (error) {
        enabled.checked = false;
        blakautEqState.enabled = false;
        updatePowerLabel();
        setBlakautEqStatus(error.message || "Не удалось включить эквалайзер.");
      }
    } else {
      updateBlakautEqGraph();
      setBlakautEqStatus("Эквалайзер выключен; звук идёт без обработки.");
    }
    saveBlakautEqState();
  });
  const audio = $("audio");
  audio?.addEventListener("play", () => {
    if (blakautEqState.enabled && blakautEqContext?.state === "suspended") blakautEqContext.resume().catch(() => {});
  });

  const select = $("eq-preset");
  renderBlakautEqPresets();
  select.addEventListener("change", () => {
    if (select.value === "manual") return;
    applyBlakautEqPreset(select.value);
  });
  $("eq-reset").addEventListener("click", () => applyBlakautEqPreset("preset:flat"));
  $("eq-save-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = $("eq-preset-name").value.trim().slice(0, 32);
    if (!name) {
      $("eq-preset-name").focus();
      return;
    }
    const custom = readBlakautEqCustomPresets();
    const id = Date.now().toString(36);
    custom.push({ id, name, bands: [...blakautEqState.bands], tone: { ...blakautEqState.tone }, preamp: blakautEqState.preamp });
    try { localStorage.setItem(`${BLAKAUT_EQ_STORAGE}_presets`, JSON.stringify(custom.slice(-24))); } catch (_) {}
    blakautEqState.preset = `custom:${id}`;
    saveBlakautEqState();
    renderBlakautEqPresets();
    $("eq-preset-name").value = "";
    setBlakautEqStatus(`Пресет «${name}» сохранён в этом браузере.`);
  });
  $("eq-delete").addEventListener("click", () => {
    if (!select.value.startsWith("custom:")) return;
    const selected = select.value.slice("custom:".length);
    const custom = readBlakautEqCustomPresets().filter((preset) => preset.id !== selected);
    try { localStorage.setItem(`${BLAKAUT_EQ_STORAGE}_presets`, JSON.stringify(custom)); } catch (_) {}
    applyBlakautEqPreset("preset:flat");
    setBlakautEqStatus("Пользовательский пресет удалён.");
  });
  $("eq-export").addEventListener("click", () => {
    const presets = readBlakautEqCustomPresets();
    const blob = new Blob([JSON.stringify({ format: "musik-equalizer-presets", version: 1, presets }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "musik-equalizer-presets.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBlakautEqStatus(`Экспортировано пресетов: ${presets.length}.`);
  });
  $("eq-import-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const source = Array.isArray(data) ? data : data?.presets;
      if (!Array.isArray(source)) throw new Error("В файле не найден список пресетов.");
      const imported = source.slice(0, 24).map((preset) => {
        if (!preset || typeof preset.name !== "string" || !Array.isArray(preset.bands) || preset.bands.length !== BLAKAUT_EQ_BANDS.length) throw new Error("Файл содержит пресет неверного формата.");
        return {
          id: `import-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          name: preset.name.trim().slice(0, 32) || "Импортированный пресет",
          bands: BLAKAUT_EQ_BANDS.map((_, i) => Math.max(-12, Math.min(12, Number(preset.bands[i]) || 0))),
          tone: Object.fromEntries(BLAKAUT_EQ_TONE.map((control) => [control.id, Math.max(-12, Math.min(12, Number(preset.tone?.[control.id]) || 0))])),
          preamp: Math.max(-12, Math.min(12, Number(preset.preamp) || 0)),
        };
      });
      const merged = [...readBlakautEqCustomPresets(), ...imported].slice(-24);
      localStorage.setItem(`${BLAKAUT_EQ_STORAGE}_presets`, JSON.stringify(merged));
      renderBlakautEqPresets();
      setBlakautEqStatus(`Импортировано пресетов: ${imported.length}.`);
    } catch (error) {
      setBlakautEqStatus(error.message || "Не удалось прочитать файл пресетов.");
    } finally {
      event.target.value = "";
    }
  });
  updatePowerLabel();
  if (blakautEqState.enabled) {
    try { ensureBlakautEqGraph(); } catch (_) {
      blakautEqState.enabled = false;
      enabled.checked = false;
      updatePowerLabel();
      setBlakautEqStatus("В этом браузере не удалось запустить обработку звука.");
    }
  }
  updateBlakautEqGraph();
  renderBlakautEqCurve();
}

function wireBlakautHomeShelves() {
  if (document.documentElement.dataset.ui !== "blakaut") return;
  const tabs = [...document.querySelectorAll("[data-home-shelf]")];
  const panels = [...document.querySelectorAll("#view-home [data-home-panel]")];
  if (!tabs.length || !panels.length) return;
  const switcher = document.querySelector(".blakaut-home-switches");
  const panelFor = (key) => panels.find((panel) => panel.dataset.homePanel === key);

  const updateIndicator = () => {
    const active = tabs.find((tab) => tab.classList.contains("active") && !tab.hidden);
    if (!switcher || !active) return;
    switcher.style.setProperty("--seg-x", `${active.offsetLeft}px`);
    switcher.style.setProperty("--seg-w", `${active.offsetWidth}px`);
    switcher.classList.add("indicator-ready");
  };

  const activate = (key, persist = true) => {
    let panel = panelFor(key);
    if (!panel || panel.hidden) {
      panel = panels.find((candidate) => !candidate.hidden);
      key = panel?.dataset.homePanel || "mixes";
    }
    panels.forEach((candidate) => {
      candidate.classList.toggle("blakaut-home-inactive", candidate !== panel);
    });
    tabs.forEach((tab) => {
      const active = tab.dataset.homeShelf === key;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.hidden = !panelFor(tab.dataset.homeShelf) || panelFor(tab.dataset.homeShelf).hidden;
    });
    requestAnimationFrame(updateIndicator);
    if (persist) localStorage.setItem("musik_blakaut_home_shelf", key);
    if (panel) {
      requestAnimationFrame(() => {
        panel.querySelectorAll(".shelf-row").forEach((row) => {
          wireShelfScroll(row);
          updateShelfNav(row);
        });
      });
    }
  };

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => activate(tab.dataset.homeShelf));
  });
  switcher?.addEventListener("scroll", () => requestAnimationFrame(updateIndicator), { passive: true });
  if (switcher && typeof ResizeObserver !== "undefined") new ResizeObserver(updateIndicator).observe(switcher);
  window.addEventListener("resize", updateIndicator, { passive: true });
  const saved = localStorage.getItem("musik_blakaut_home_shelf") || "mixes";
  activate(saved, false);
  if (typeof MutationObserver !== "undefined") {
    const observer = new MutationObserver(() => {
      const current = tabs.find((tab) => tab.classList.contains("active"))?.dataset.homeShelf || "mixes";
      activate(current, false);
    });
    panels.forEach((panel) => observer.observe(panel, { attributes: true, attributeFilter: ["hidden"] }));
  }
}

function wireSharedEqualizerNavigation() {
  if (!$('view-equalizer')) return;
  document.querySelectorAll('.tabs, .mobile-nav').forEach((nav) => {
    if (nav.querySelector('[data-view="equalizer"]')) return;
    const home = nav.querySelector('[data-view="home"]');
    if (!home) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tab';
    button.dataset.view = 'equalizer';
    button.dataset.nav = 'equalizer';
    button.setAttribute('aria-label', 'Эквалайзер');
    const rainedev = document.documentElement.dataset.ui === 'rainedev';
    button.innerHTML = rainedev
      ? '<svg class="rd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4v6m0 4v6M12 4v2m0 4v10M19 4v9m0 4v3"/><path d="M3 10h4m3-4h4m3 7h4"/></svg><span>Эквалайзер</span>'
      : '<span>Эквалайзер</span>';
    home.after(button);
  });
}

function wireSidebarCollapse() {
  if (!document.documentElement.dataset.ui && !document.documentElement.dataset.edition &&
      !document.querySelector('link[href*="/redesign.css"]')) return;
  const top = document.querySelector('.top');
  const brandBlock = top?.querySelector('.brand-block');
  if (!top || !brandBlock) return;
  const storageKey = 'musik_sidebar_collapsed';
  document.documentElement.classList.add('sidebar-collapse-ready');
  const syncExpandedWidth = () => {
    if (!document.body.classList.contains('sidebar-collapsed')) {
      top.style.setProperty('--sidebar-open-width', `${top.getBoundingClientRect().width}px`);
    }
  };
  syncExpandedWidth();
  window.addEventListener('resize', syncExpandedWidth, { passive: true });
  const apply = (collapsed) => {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? 'Развернуть панель' : 'Свернуть панель');
    toggle.title = collapsed ? 'Развернуть панель' : 'Свернуть панель';
  };
  let toggle = top.querySelector('.sidebar-toggle');
  if (!toggle) {
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'sidebar-toggle';
    toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg>';
    brandBlock.appendChild(toggle);
  }
  syncSidebarNavIcons(top);
  const brand = brandBlock.querySelector('.brand');
  if (brand) {
    const wrapWords = (parent) => [...parent.childNodes].forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
        const wordmark = document.createElement('span');
        wordmark.className = 'sidebar-brand-wordmark';
        wordmark.textContent = node.textContent.trim();
        parent.replaceChild(wordmark, node);
      } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches('img, .brand-dot, small, .sidebar-brand-mark')) {
        wrapWords(node);
      }
    });
    wrapWords(brand);
    brand.querySelectorAll('.sidebar-brand-wordmark').forEach((wordmark) => wordmark.setAttribute('aria-hidden', 'true'));
    const visibleLogo = [...brand.querySelectorAll('img')].some((img) => getComputedStyle(img).display !== 'none');
    if (!visibleLogo && !brand.querySelector('.sidebar-brand-mark')) {
      brand.insertAdjacentHTML('afterbegin', '<svg class="sidebar-brand-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 23V9m7 18V5m7 20V11m7 14V7"/><path d="M3 22h4m3-9h4m3 5h4m3-8h4"/></svg>');
    }
  }
  const iconPaths = {
    home: '<path d="M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
    equalizer: '<path d="M5 4v6m0 4v6M12 4v2m0 4v10M19 4v9m0 4v3"/><path d="M3 10h4m3-4h4m3 7h4"/>',
    editor: '<path d="M12 3a9 9 0 0 0 0 18h1.2a2 2 0 0 0 0-4H12a2 2 0 0 1 0-4h5a4 4 0 0 0 4-4c0-3.3-4-6-9-6Z"/><circle cx="8" cy="8" r=".8"/><circle cx="12" cy="6" r=".8"/><path d="m14 15 4.8-4.8a1.4 1.4 0 0 1 2 2L16 17"/><path d="M16 17c-.7 2-2 3-4 3 .2-2 1.2-3.4 2-5Z"/>',
    player: '<path d="M9 18V5l11-2v13M9 8l11-2"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    library: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    collections: '<path d="M4 6h12M4 11h12M4 16h7M18 13v8m-4-4h8"/>',
    profile: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
    upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6"/>',
  };
  top.querySelectorAll('.tabs .tab[data-view]').forEach((tab) => {
    if (!tab.querySelector('svg')) {
      let key = tab.dataset.view;
      if (key === 'library') key = tab.dataset.nav === 'collection' ? 'collections' : 'library';
      const path = iconPaths[key];
      if (path) tab.insertAdjacentHTML('afterbegin', `<svg class="sidebar-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`);
    }
    [...tab.childNodes].forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
        const label = document.createElement('span');
        label.className = 'sidebar-nav-label';
        label.textContent = node.textContent.trim();
        tab.replaceChild(label, node);
      }
    });
    tab.querySelectorAll(':scope > span:not(.equalizer-nav-icon)').forEach((label) => label.classList.add('sidebar-nav-label'));
  });
  apply(localStorage.getItem(storageKey) === '1');
  toggle.addEventListener('click', () => {
    const collapsed = !document.body.classList.contains('sidebar-collapsed');
    apply(collapsed);
    localStorage.setItem(storageKey, collapsed ? '1' : '0');
  });
}

function syncSidebarNavIcons(root = document) {
  const nav = root.querySelector?.('.tabs');
  if (!nav) return;
  const iconPaths = {
    'plugin-hub': '<path d="M12 4v11m-4-4 4 4 4-4M4 17v3h16v-3"/>',
    logout: '<path d="M12 3v9"/><path d="M6.2 5.8a8 8 0 1 0 11.6 0"/>',
  };
  const hub = nav.querySelector('[data-plugin-tab="hub"]');
  if (hub && !hub.querySelector('.sidebar-nav-icon, .aurora-nav-ico')) {
    hub.classList.add('has-aurora-icon');
    hub.insertAdjacentHTML('afterbegin', `<svg class="sidebar-nav-icon nav-ico aurora-nav-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths['plugin-hub']}</svg>`);
  }
  const logout = nav.querySelector('.logout-tab') || document.querySelector('.top .logout-tab');
  if (logout && !logout.querySelector('.sidebar-nav-icon')) {
    logout.insertAdjacentHTML('afterbegin', `<svg class="sidebar-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths.logout}</svg>`);
    [...logout.childNodes].forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
        const label = document.createElement('span');
        label.className = 'sidebar-nav-label';
        label.textContent = node.textContent.trim();
        logout.replaceChild(label, node);
      }
    });
  }
}

function wire() {
  wireTheme();
  if ($("btn-deezer")) $("btn-deezer").onclick = () => startDeezerEnrich().catch((e) => toast(e.message || String(e)));
  wireUiChoice();
  wireSharedEqualizerNavigation();
  wireEditorNavigation();
  wireTrashNavigation();
  wireAuroraEnhancements();
  wireSidebarCollapse();
  wireBlakautHomeShelves();
  wireBlakautEqualizer();
  wireCoverTint();
  wireMediaSession();
  document.querySelectorAll(".tab[data-view]").forEach((b) => {
    b.onclick = () => {
      if (b.dataset.libDefault) libTab = b.dataset.libDefault;
      setView(b.dataset.view, b.dataset.nav);
      if (b.dataset.nav === "search") setTimeout(() => $("lib-filter")?.focus(), 60);
    };
  });
  document.querySelectorAll("[data-lib-tab]").forEach((b) => {
    b.onclick = () => {
      libTab = b.dataset.libTab;
      libArtist = null;
      setView("library", "collection");
    };
  });
  document.querySelectorAll("#view-library .seg-btn[data-lib]").forEach((b) => {
    b.onclick = () => {
      libArtist = null;
      setLibTab(b.dataset.lib);
    };
  });
  document.querySelectorAll("[data-collection-shortcut]").forEach((button) => {
    button.onclick = () => {
      const target = button.dataset.collectionShortcut;
      if (target === "playlists") {
        syncCollectionShortcuts("playlists");
        setView("collections", "collection");
        return;
      }
      libArtist = null;
      const filter = $("lib-filter");
      if (filter) filter.value = "";
      setLibTab(target);
      setView("library", "collection");
    };
  });
  if ($("seg-playlists")) $("seg-playlists").onclick = () => setView("collections", "collection");
  $("lib-artist-back").onclick = () => {
    libArtist = null;
    setLibTab("artists");
  };
  $("lib-artist-play").onclick = () => {
    if (libArtist) playFixed({ artist: libArtist }).catch((e) => toast(e.message || String(e)));
  };
  $("lib-artist-radio").onclick = () => {
    if (libArtist) startRadio({ artist: libArtist }).catch((e) => toast(e.message || String(e)));
  };
  $("lib-artist-playlist").onclick = () => {
    const ids = tracksOfArtist(libArtist).map((t) => t.id);
    if (ids.length) pickPlaylistForTracks(ids).catch((e) => toast(e.message || String(e)));
  };
  $("lib-artist-delete").onclick = () => {
    if (!libArtist) return;
    moveLibraryGroupToTrash({
      type: "artist",
      artist: libArtist,
      trackIds: tracksOfArtist(libArtist).map((track) => track.id),
      label: `артиста «${libArtist}»`,
    }).then((moved) => {
      if (!moved) return;
      libArtist = null;
      setLibTab("artists");
    }).catch((error) => toast(error.message || String(error)));
  };
  $("lib-sort").onchange = () => {
    libSort = $("lib-sort").value;
    renderLib($("lib-filter").value || "");
  };
  wireAllShelves();
  $("btn-radio").onclick = () => startRadio().catch((e) => toast(e.message || String(e)));
  $("btn-radio-forgotten") &&
    ($("btn-radio-forgotten").onclick = () =>
      startRadio({ station: "forgotten" }).catch((e) =>
        toast(e.message === "nothing forgotten yet" ? "Пока нечего вспоминать: нужно несколько дослушиваний и пауза в пару месяцев" : e.message || String(e))
      ));
  $("btn-radio-closer") &&
    ($("btn-radio-closer").onclick = () => tuneRadio("closer").catch((e) => toast(e.message || String(e))));
  $("btn-radio-wider") &&
    ($("btn-radio-wider").onclick = () => tuneRadio("wider").catch((e) => toast(e.message || String(e))));
  $("btn-share-radio").onclick = () => createShareLink().catch((e) => toast(e.message || String(e)));
  $("btn-share-radio-profile").onclick = () => createShareLink().catch((e) => toast(e.message || String(e)));
  $("btn-refresh-mixes").onclick = () => refreshMixes();
  wireUploads();
  $("btn-play").onclick = togglePlay;
  $("mini-play").onclick = (e) => {
    e.stopPropagation();
    togglePlay();
  };
  $("btn-like").onclick = () => {
    if (!current?.id) return toast("Сейчас ничего не играет");
    toggleFavorite({ type: "track", track_id: current.id }).catch((e) =>
      toast(e.message || String(e))
    );
  };
  $("btn-fav-artist").onclick = () => {
    if (!current?.artist) return toast("Нет артиста");
    toggleFavorite({ type: "artist", artist: current.artist }, { withLike: false }).catch((e) =>
      toast(e.message || String(e))
    );
  };
  $("btn-fav-album").onclick = () => {
    if (!current?.album) return toast("Нет альбома");
    toggleFavorite(
      { type: "album", artist: albumOwner(current), album: current.album },
      { withLike: false }
    ).catch((e) => toast(e.message || String(e)));
  };
  $("btn-similar-now").onclick = async () => {
    if (!current?.id) return toast("Сейчас ничего не играет");
    try {
      const [arts, albs, tracks] = await Promise.all([
        current.artist
          ? api(`/api/similar/artists?artist=${encodeURIComponent(current.artist)}`)
          : { artists: [] },
        current.album
          ? api(
              `/api/similar/albums?artist=${encodeURIComponent(current.artist || "")}&album=${encodeURIComponent(current.album)}`
            )
          : { albums: [] },
        api(`/api/similar/${current.id}`),
      ]);
      const ids = (Array.isArray(tracks) ? tracks : []).map((t) => t.id);
      if (ids.length) {
        await playFixed({
          track_ids: ids,
          name: `Похоже на «${current.title}»`,
        });
        toast("Похожие треки");
      } else if (arts.artists?.[0]) {
        await playFixed({ artist: arts.artists[0].artist });
      } else if (albs.albums?.[0]) {
        await playFixed({ artist: albs.albums[0].artist, album: albs.albums[0].album });
      } else toast("Мало похожего в библиотеке");
      // refresh similar shelf in background
      loadSimilarRecs().catch(() => {});
    } catch (e) {
      toast(e.message || String(e));
    }
  };
  $("btn-hide-track").onclick = () => hideNow("track", "day").catch((e) => toast(e.message || String(e)));
  $("btn-hide-artist").onclick = () => hideNow("artist", "week").catch((e) => toast(e.message || String(e)));
  $("btn-pl-create").onclick = () => createEmptyPlaylist().catch((e) => toast(e.message || String(e)));
  $("pl-name").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      createEmptyPlaylist().catch((err) => toast(err.message || String(err)));
    }
  });
  $("btn-pl-from-lib").onclick = () => startFromLibrary().catch((e) => toast(e.message || String(e)));
  $("btn-pl-from-fav").onclick = () =>
    api("/api/playlists/from-favorites", { method: "POST", body: "{}" })
      .then(async (pl) => {
        toast("Скопировал любимое");
        await loadPlaylists();
        if (pl?.id) openPlaylist(pl.id);
      })
      .catch((e) => toast(e.message || String(e)));
  $("btn-pl-often") &&
    ($("btn-pl-often").onclick = () => openSmartPreset("often").catch((e) => toast(e.message || String(e))));
  $("btn-pl-forgotten") &&
    ($("btn-pl-forgotten").onclick = () =>
      openSmartPreset("forgotten").catch((e) => toast(e.message || String(e))));
  $("btn-pl-from-later").onclick = () =>
    api("/api/playlists/from-later", { method: "POST", body: "{}" })
      .then(async (pl) => {
        toast("Скопировал «Потом»");
        await loadPlaylists();
        if (pl?.id) openPlaylist(pl.id);
      })
      .catch((e) => toast(e.message || String(e)));
  $("btn-add-pl").onclick = () => {
    if (!current?.id) return toast("Сначала включи песню");
    pickPlaylistForTrack(current.id).catch((e) => toast(e.message || String(e)));
  };
  $("btn-pl-picker-cancel").onclick = closePlaylistPicker;
  $("btn-pl-picker-new").onclick = () => {
    const trackId = playlistPickTrackId;
    $("pl-picker").hidden = true;
    playlistPickTrackId = trackId;
    setView("collections");
    $("pl-name").focus();
  };
  $("pl-picker").addEventListener("click", (e) => {
    if (e.target.id === "pl-picker") closePlaylistPicker();
  });
  $("btn-pl-import").onclick = () => $("pl-import-file").click();
  $("pl-import-file").onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const ct = file.name.endsWith(".json") ? "application/json" : "audio/x-mpegurl";
      const res = await fetch("/api/playlists/import?name=" + encodeURIComponent(file.name), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": ct, ...csrfHeaders() },
        body: text,
      });
      if (!res.ok) throw new Error((await res.json()).error || res.statusText);
      toast("Импортировано");
      await loadPlaylists();
    } catch (err) {
      toast(err.message || String(err));
    }
    e.target.value = "";
  };
  $("btn-dislike").onclick = () => postEvent("dislike").catch((e) => toast(e.message || String(e)));
  if ($("btn-more")) $("btn-more").onclick = () => {
    if (!current?.id) return toast("Сейчас ничего не играет");
    postEvent("like")
      .then(() => toast("Понял — больше такого"))
      .catch((e) => toast(e.message || String(e)));
  };
  if ($("btn-notthis")) $("btn-notthis").onclick = async () => {
    if (!current?.id) return toast("Сейчас ничего не играет");
    try {
      await postEvent("dislike");
      await skipTrack();
    } catch (e) {
      toast(e.message || String(e));
    }
  };
  document.querySelectorAll(".np-tab").forEach((b) => (b.onclick = () => setNowTab(b.dataset.npTab)));
  window.addEventListener("resize", updateNowTabIndicator, { passive: true });
  if ($("btn-np-share")) $("btn-np-share").onclick = () => createShareLink().catch((e) => toast(e.message || String(e)));
  if ($("btn-np-more")) $("btn-np-more").onclick = () => {
    const extra = document.querySelector("#view-player .fav-extra");
    const open = !extra.classList.contains("open");
    extra.classList.toggle("open", open);
    $("btn-np-more").setAttribute("aria-expanded", String(open));
  };
  $("btn-skip").onclick = () => skipTrack().catch((e) => toast(e.message || String(e)));
  $("mini-skip").onclick = (e) => {
    e.stopPropagation();
    skipTrack().catch((e2) => toast(e2.message || String(e2)));
  };
  $("btn-back").onclick = () => backTrack().catch((e) => toast(e.message || String(e)));
  $("mini-back").onclick = (e) => {
    e.stopPropagation();
    backTrack().catch((e2) => toast(e2.message || String(e2)));
  };
  volumeOn = savedVolume("musik_volume_on", 1) || 1;
  setVolume(savedVolume("musik_volume", 1));
  $("volume").oninput = () => setVolume($("volume").value);
  $("mini-volume").oninput = () => setVolume($("mini-volume").value);
  $("btn-mute").onclick = toggleMute;
  $("mini-open").onclick = () => setView("player");
  $("btn-queue-open").onclick = openQueueModal;
  $("btn-queue-close").onclick = closeQueueModal;
  $("queue-modal").addEventListener("click", (e) => {
    if (e.target === $("queue-modal")) closeQueueModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeQueueModal();
  });
  $("btn-discover-new").onclick = () => showTips("new").catch((e) => toast(e.message || String(e)));
  $("btn-discover-old").onclick = () => showTips("old").catch((e) => toast(e.message || String(e)));
  $("lib-filter").oninput = (e) => {
    clearTimeout(libTimer);
    libTimer = setTimeout(() => renderLib(e.target.value), 120);
  };

  document.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.code === "Space") {
      e.preventDefault();
      togglePlay();
    } else if (e.key === "b" || e.key === "B") {
      backTrack().catch(() => {});
    } else if (e.key === "n" || e.key === "N") {
      skipTrack().catch(() => {});
    } else if (e.key === "l" || e.key === "L") {
      if (current?.id) toggleFavorite({ type: "track", track_id: current.id }).catch(() => {});
    }
  });
}

async function bootApp() {
  if (offlineMode) {
    setView("collections", "collection");
    return;
  }
  if (!multiUser || account?.user?.roles?.includes("admin")) {
    startBackgroundJobsMonitor();
    loadPluginTabs().catch(() => clearPluginTabs());
  }
  api("/api/profile")
    .then((p) => renderMaturity(p.maturity))
    .catch(console.error);
  loadMixes().catch(console.error);
  loadArtistPhotos().finally(() => loadHomeCatalog().catch(console.error));
  restorePlayback().catch(console.error);
}
