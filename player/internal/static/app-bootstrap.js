
wireAudio();
wireSync();
wire();
if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("/sw.js?v=map-layout1").catch((error) => console.warn("offline shell", error));
}
for (const eventName of ["wheel", "touchstart", "pointerdown"]) {
  $("lyrics-text")?.addEventListener(eventName, () => { lyricFollowPauseUntil = Date.now() + 8000; }, { passive: true });
}
window.addEventListener("offline", () => {
  offlineMode = true;
  if ($("view-collections")?.classList.contains("active")) loadPlaylists().catch(console.error);
  toast("Нет сети · загруженные плейлисты доступны в коллекции");
});
window.addEventListener("online", () => {
  offlineMode = false;
  document.body.classList.remove("offline-mode");
  if ($("view-collections")?.classList.contains("active")) loadPlaylists().catch(console.error);
  toast("Сеть снова доступна");
});

$("login-form").onsubmit = (e) => {
  e.preventDefault();
  const pw = $("login-password").value;
  doLogin(pw).catch((err) => showLogin(err.message || "Ошибка входа"));
};
$("btn-logout").onclick = () => doLogout().catch((e) => toast(e.message || String(e)));
$("btn-logout-profile").onclick = () => doLogout().catch((e) => toast(e.message || String(e)));
$("password-form").onsubmit = async (event) => {
  event.preventDefault();
  try {
    await api("/api/account/password", { method: "POST", body: JSON.stringify({ current: $("password-current").value, new: $("password-new").value }) });
    event.target.reset();
    toast("Пароль изменён");
  } catch (error) { toast(error.message); }
};
$("oidc-link").onclick = async () => {
  try {
    const result = await api("/api/auth/oidc/default/link", { method: "POST", body: "{}" });
    location.assign(result.authorization_url);
  } catch (error) { toast(error.message); }
};

function reloadProfile() {
  $("audio")?.pause();
  sessionStorage.removeItem("musik_session");
  location.reload();
}
document.querySelectorAll("[data-profile-switch]").forEach((select) => select.onchange = async (event) => {
  try { await api(`/api/profiles/${encodeURIComponent(event.target.value)}/activate`, { method: "POST", body: "{}" }); reloadProfile(); }
  catch (error) { toast(error.message); await ensureAuth(); }
});
$("profile-create-form").onsubmit = async (event) => {
  event.preventDefault();
  try { await api("/api/profiles", { method: "POST", body: JSON.stringify({ name: $("profile-new-name").value }) }); $("profile-new-name").value = ""; await ensureAuth(); toast("Профиль создан"); }
  catch (error) { toast(error.message); }
};
$("profile-rename-form").onsubmit = async (event) => {
  event.preventDefault();
  try { await api(`/api/profiles/${account.active_profile.id}`, { method: "PATCH", body: JSON.stringify({ name: $("profile-active-name").value }) }); await ensureAuth(); toast("Название сохранено"); }
  catch (error) { toast(error.message); }
};
$("profile-delete").onclick = async () => {
  if (!confirm(`Удалить профиль «${account.active_profile.name}»? Его данные будут сохранены в архиве.`)) return;
  try { await api(`/api/profiles/${account.active_profile.id}`, { method: "DELETE" }); reloadProfile(); }
  catch (error) { toast(error.message); }
};
$("device-token-form").onsubmit = async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/account/device-tokens", {
      method: "POST",
      body: JSON.stringify({ name: $("device-token-name").value, profile_id: $("device-token-profile").value }),
    });
    $("device-token-name").value = "";
    showDeviceTokenSecret(result.token, result.qr);
    await refreshDeviceTokens();
  } catch (error) { toast(error.message); }
};
$("device-token-copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("device-token-secret").value);
    toast("Токен скопирован");
  } catch (_) {
    $("device-token-secret").select();
    toast("Выдели токен и скопируй его вручную");
  }
};
$("device-token-dismiss").onclick = () => {
  $("device-token-secret").value = "";
  $("device-token-qr").replaceChildren();
  $("device-token-created").hidden = true;
};
$("invitation-form").onsubmit = async (event) => {
  event.preventDefault();
  try { const invite = await api("/api/admin/invitations", { method: "POST", body: JSON.stringify({ email: $("invitation-email").value, ttl_hours: Number($("invitation-hours").value) }) }); $("invitation-url").value = invite.url; $("invitation-result").hidden = false; }
  catch (error) { toast(error.message); }
};
window.addEventListener("focus", async () => {
  if (!multiUser || !account) return;
  try {
    const me = await api("/api/auth/me");
    if (!me.authenticated || me.user.id !== account.user.id || me.active_profile.id !== account.active_profile.id) reloadProfile();
    await refreshDeviceTokens();
  }
  catch (_) {}
});

ensureAuth()
  .then((ok) => {
    if (ok) return bootApp();
  })
  .catch((e) => {
    console.error(e);
    showLogin(e.message || "Нужен вход");
  });
