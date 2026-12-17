/* Sign-in, shared reports and the moderator queue (ROADMAP #10). Off when supabaseUrl or
 * supabaseAnonKey is empty in config.js.
 *
 * Talks to Supabase's Auth and REST endpoints with fetch, so there's no library to vendor. Sign-in is
 * a 6-digit code by email rather than a link: on iPhone a link opens in Safari, which doesn't share
 * its storage with the installed app. What each role may do is decided by the database
 * (supabase/schema.sql). Hiding a button here is only tidiness, never the protection.
 */
(() => {
  "use strict";
  const STORE = "account"; // localStorage key: { access, refresh, expires (ms), id, email }
  let cfg, tr, toast, esc, $;
  let session = null, role = null, pendingEmail = "", queue = [];

  const enabled = () => !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
  const isStaff = () => role === "moderator" || role === "admin";

  // ---------------------------------------------------------------- talking to Supabase
  class ApiError extends Error { constructor(status) { super(`HTTP ${status}`); this.status = status; } }
  async function call(path, { method = "GET", body, token, headers = {} } = {}) {
    const res = await fetch(cfg.supabaseUrl.replace(/\/$/, "") + path, {
      method,
      headers: { apikey: cfg.supabaseAnonKey, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new ApiError(res.status);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  function keep(s) {
    session = s && { access: s.access_token, refresh: s.refresh_token, expires: Date.now() + (s.expires_in || 3600) * 1000, id: s.user.id, email: s.user.email };
    if (session) localStorage.setItem(STORE, JSON.stringify(session));
    else { localStorage.removeItem(STORE); role = null; queue = []; }
  }
  // A token that's good for at least another minute. Refresh tokens are single-use, so two calls at
  // once must share one refresh.
  let refreshing = null;
  async function token() {
    if (!session) throw new ApiError(401);
    if (session.expires - Date.now() > 60e3) return session.access;
    refreshing ??= call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh } })
      .then(keep)
      .catch((e) => { if (e instanceof ApiError && e.status < 500) { keep(null); render(); } throw e; }) // signed out elsewhere or expired
      .finally(() => { refreshing = null; });
    await refreshing;
    return session.access;
  }
  const rest = async (path, opts = {}) => call(`/rest/v1/${path}`, { ...opts, token: await token() });

  async function loadRole() {
    const me = session.id, rows = await rest(`profiles?id=eq.${encodeURIComponent(me)}&select=role`);
    if (session?.id !== me) return; // signed out while this was loading
    role = rows?.[0]?.role || "user";
    if (isStaff()) await loadQueue(); else queue = [];
  }
  async function loadQueue() {
    const rows = await rest("reports?status=eq.new&select=id,author,kind,details,context,lat,lng,created_at,who:profiles!author(display_name)&order=created_at.asc&limit=100");
    if (session) queue = rows || [];
  }

  // ---------------------------------------------------------------- menu section
  function render() {
    const box = $("account");
    box.hidden = !enabled();
    if (box.hidden) return;
    if (session) {
      box.innerHTML = `<p>${esc(tr("acctAs", session.email))}${role ? ` · <b>${esc(tr(`role_${role}`))}</b>` : ""}</p>
        <div class="row">${isStaff() ? `<button id="acctReview" class="btn small">${esc(tr("acctReview", queue.length))}</button>` : ""}
        <button id="acctOut" class="btn ghost small">${esc(tr("acctOut"))}</button></div>
        ${role === "admin" ? "" : `<button id="acctDelete" class="link">${esc(tr("acctDelete"))}</button>`}`;
    } else if (pendingEmail) {
      box.innerHTML = `<p>${esc(tr("acctCodeHelp", pendingEmail))}</p>
        <div class="row"><input id="acctCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10" aria-label="${esc(tr("acctCodeLabel"))}">
        <button id="acctVerify" class="btn small">${esc(tr("acctSignIn"))}</button></div>
        <button id="acctOther" class="link">${esc(tr("acctOther"))}</button>`;
    } else {
      box.innerHTML = `<p><b>${esc(tr("acctTitle"))}</b><br><span class="muted small">${esc(tr("acctHelp"))} ${esc(tr("acctPrivacy"))}</span></p>
        <div class="row"><input id="acctEmail" type="email" autocomplete="email" placeholder="${esc(tr("acctEmailPh"))}" aria-label="${esc(tr("acctEmailLabel"))}">
        <button id="acctSend" class="btn small">${esc(tr("acctSend"))}</button></div>`;
    }
  }
  const netError = () => toast(tr("acctNet"), 5000);

  async function sendCode() {
    const email = $("acctEmail").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast(tr("acctBadEmail")); return; }
    try {
      await call("/auth/v1/otp", { method: "POST", body: { email, create_user: true } });
      pendingEmail = email;
      render();
      $("acctCode").focus();
      toast(tr("acctCodeSent"));
    } catch (e) { e instanceof ApiError && e.status === 429 ? toast(tr("acctTooMany"), 5000) : netError(); }
  }
  async function verify() {
    const code = $("acctCode").value.replace(/\s/g, "");
    if (!code) return;
    try {
      keep(await call("/auth/v1/verify", { method: "POST", body: { type: "email", email: pendingEmail, token: code } }));
    } catch (e) { e instanceof ApiError && e.status < 500 ? toast(tr("acctBadCode"), 5000) : netError(); return; }
    pendingEmail = "";
    render();
    await loadRole().catch(netError);
    render();
  }
  async function signOut() {
    const t = session?.access;
    keep(null); // sign out on this phone even with no signal
    render();
    if (t) call("/auth/v1/logout", { method: "POST", token: t }).catch(() => {});
  }

  async function deleteAccount() {
    if (!confirm(tr("acctDeleteAsk", session.email))) return;
    try { await rest("rpc/delete_my_account", { method: "POST", body: {} }); } catch { netError(); return; }
    keep(null);
    render();
    toast(tr("acctDeleted"), 5000);
  }

  // ---------------------------------------------------------------- moderator queue
  function renderQueue() {
    $("reviewList").innerHTML = queue.length ? queue.map((r) => `<article class="rev" data-id="${Number(r.id)}">
      <p><b>${esc(r.kind)}</b><br><small class="muted">${esc(new Date(r.created_at).toLocaleString())} · ${esc(r.author === session?.id ? tr("you") : r.who?.display_name || tr("someone"))}</small></p>
      ${r.details ? `<p>${esc(r.details)}</p>` : ""}
      <p class="muted small">${esc(r.context)}${r.lat != null && r.lng != null ? ` <a href="https://www.openstreetmap.org/?mlat=${Number(r.lat)}&mlon=${Number(r.lng)}#map=19/${Number(r.lat)}/${Number(r.lng)}" target="_blank" rel="noopener">${esc(tr("revMap"))}</a>` : ""}</p>
      <div class="row">${["fixed", "accepted", "rejected"].map((s) => `<button class="btn ghost small" data-status="${s}">${esc(tr(`rev_${s}`))}</button>`).join("")}</div>
    </article>`).join("") : `<p class="muted">${esc(tr("reviewEmpty"))}</p>`;
  }
  async function review(id, status) {
    try {
      // Ask for the row back: zero rows means the database refused (say, the role was taken away).
      const rows = await rest(`reports?id=eq.${id}&select=id`, { method: "PATCH", body: { status }, headers: { Prefer: "return=representation" } });
      if (!rows?.length) { toast(tr("revRefused"), 5000); return; }
      queue = queue.filter((r) => Number(r.id) !== id);
      renderQueue();
      render();
    } catch { netError(); }
  }

  // ---------------------------------------------------------------- what app.js uses
  window.TunnelAccount = {
    async setup(deps) {
      ({ cfg, tr, toast, esc, $ } = deps);
      render();
      if (!enabled()) return;
      $("account").addEventListener("click", async (e) => {
        const id = e.target.closest("button")?.id;
        if (id === "acctSend") sendCode();
        if (id === "acctVerify") verify();
        if (id === "acctOther") { pendingEmail = ""; render(); }
        if (id === "acctOut") signOut();
        if (id === "acctDelete") deleteAccount();
        if (id === "acctReview") { await loadQueue().catch(netError); render(); renderQueue(); $("reviewDlg").showModal(); }
      });
      $("account").addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        if (e.target.id === "acctEmail") sendCode();
        if (e.target.id === "acctCode") verify();
      });
      $("reviewList").addEventListener("click", (e) => {
        const status = e.target.closest("[data-status]")?.dataset.status, id = Number(e.target.closest(".rev")?.dataset.id);
        if (status && id) review(id, status);
      });
      try { session = JSON.parse(localStorage.getItem(STORE) || "null"); } catch { session = null; }
      render();
      if (session) { await loadRole().catch(() => {}); render(); } // quiet when offline: you stay signed in
    },
    // The menu just opened: pick up new reports, a changed role, or a role that couldn't load at startup
    // because there was no signal. Redraws only if something changed, so buttons don't jump.
    async refresh() {
      if (!cfg || !enabled() || !session) return;
      const shown = () => `${role} ${queue.length}`, before = shown();
      await loadRole().catch(() => {}); // quiet when offline
      if (shown() !== before) render();
    },
    // Share a report if signed in. "sent" = the server has it, "limit" = today's limit is used up,
    // false = it's only on this phone.
    async share(report) {
      if (!cfg || !enabled() || !session) return false;
      try { await rest("reports", { method: "POST", body: report, headers: { Prefer: "return=minimal" } }); return "sent"; }
      catch (e) { return e instanceof ApiError && e.status === 429 ? "limit" : false; }
    },
  };
})();
