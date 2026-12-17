/* Sign-in (ROADMAP #10). Off when supabaseUrl or supabaseAnonKey is empty in config.js.
 *
 * Talks to Supabase's Auth and REST endpoints with fetch, so there's no library to vendor. Sign-in is
 * a 6-digit code by email rather than a link: on iPhone a link opens in Safari, which doesn't share
 * its storage with the installed app. Admin screens also ask for a code from an authenticator app
 * (secondStep). What each role may do is decided by the database (supabase/): hiding a button here is
 * only tidiness, never the protection. The screens for moderators, admins and businesses are in staff.js.
 */
(() => {
  "use strict";
  const STORE = "account"; // localStorage key: { access, refresh, expires (ms), id, email, mfa }
  const STEP_HOURS = 12; // how long a second-step code counts, as in supabase/updates (second_step_fresh)
  let cfg, tr, toast, esc, $;
  let session = null, role = null, pendingEmail = "";

  const enabled = () => !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
  const isStaff = () => role === "moderator" || role === "admin";
  const staff = () => window.TunnelStaff;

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
  // The oldest verified authenticator app: the one the database remembers (trust_second_step).
  const verifiedFactor = (user) => (user?.factors || []).filter((f) => f.factor_type === "totp" && f.status === "verified")
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0];
  function keep(s, mfa = !!verifiedFactor(s?.user)) {
    session = s && { access: s.access_token, refresh: s.refresh_token, expires: Date.now() + (s.expires_in || 3600) * 1000, id: s.user.id, email: s.user.email, mfa };
    if (session) localStorage.setItem(STORE, JSON.stringify(session));
    else { localStorage.removeItem(STORE); role = null; staff()?.clear(); }
  }
  // A token that's good for at least another minute. Refresh tokens are single-use, so two calls at
  // once must share one refresh.
  let refreshing = null;
  async function token() {
    if (!session) throw new ApiError(401);
    if (session.expires - Date.now() > 60e3) return session.access;
    refreshing ??= call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh } })
      .then((s) => keep(s))
      .catch((e) => { if (e instanceof ApiError && e.status < 500) { keep(null); render(); } throw e; }) // signed out elsewhere or expired
      .finally(() => { refreshing = null; });
    await refreshing;
    return session.access;
  }
  const rest = async (path, opts = {}) => call(`/rest/v1/${path}`, { ...opts, token: await token() });
  const auth = async (path, opts = {}) => call(`/auth/v1/${path}`, { ...opts, token: await token() });

  async function loadRole() {
    const me = session.id, rows = await rest(`profiles?id=eq.${encodeURIComponent(me)}&select=role`);
    if (session?.id !== me) return; // signed out while this was loading
    role = rows?.[0]?.role || "user";
    if (isStaff()) await staff()?.loadQueue(); else staff()?.clear();
    staff()?.syncChecks();
  }

  // ---------------------------------------------------------------- menu section
  function render() {
    const box = $("account");
    box.hidden = !enabled();
    if (box.hidden) return;
    if (session) {
      const buttons = [
        isStaff() && ["acctReview", tr("acctReview", staff()?.count() ?? 0)],
        role === "admin" && ["acctAdmin", tr("acctAdmin")],
        role === "business" && ["acctOwner", tr("acctOwner")],
      ].filter(Boolean).map(([id, text]) => `<button id="${id}" class="btn small">${esc(text)}</button>`).join("");
      box.innerHTML = `<p>${esc(tr("acctAs", session.email))}${role ? ` · <b>${esc(tr(`role_${role}`))}</b>` : ""}</p>
        <div class="row wrap">${buttons}<button id="acctOut" class="btn ghost small">${esc(tr("acctOut"))}</button></div>
        ${isStaff() && !session.mfa ? `<button id="acctStep" class="link">${esc(tr("stepTurnOn"))}</button>` : ""}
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

  // ---------------------------------------------------------------- the second step (authenticator app)
  // The token itself says whether a second factor was used and when. Reading it here only decides whether
  // to ask; the database reads the signed copy and has the final say.
  function stepFresh() {
    try {
      const claims = JSON.parse(atob(session.access.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      const used = claims.amr.find((m) => m?.method === "totp");
      return claims.aal === "aal2" && used.timestamp * 1000 > Date.now() - STEP_HOURS * 3600e3 + 5 * 60e3;
    } catch { return false; }
  }
  // Resolves true once a code is accepted, false if the person closes the window. Sets up the
  // authenticator app first if there isn't one yet.
  async function secondStep(again = false) {
    if (!again && stepFresh()) return true;
    let factor, setup = null;
    try {
      const user = await auth("user");
      factor = verifiedFactor(user);
      if (!factor) {
        // Clear half-finished attempts first: the name has to be unique.
        for (const f of user.factors || []) if (f.factor_type === "totp") await auth(`factors/${encodeURIComponent(f.id)}`, { method: "DELETE" });
        setup = factor = await auth("factors", { method: "POST", body: { factor_type: "totp", friendly_name: "Tunnel Guide", issuer: "Tunnel Guide" } });
      }
    } catch { netError(); return false; }

    const dlg = $("stepDlg"), box = $("stepBody"), form = $("stepForm");
    const uri = /^otpauth:\/\/totp\//.test(setup?.totp?.uri || "") ? setup.totp.uri : "";
    let qr = "";
    if (uri && window.qrcode) {
      const q = window.qrcode(0, "M");
      q.addData(uri);
      q.make();
      qr = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: tr("stepQr") });
    }
    box.innerHTML = setup ? `<p>${esc(tr("stepWhy"))}</p>
      <ol class="setup"><li>${esc(tr("stepAdd"))}<br>${uri ? `<a class="btn small" href="${esc(uri)}">${esc(tr("stepOpen"))}</a>` : ""}
        <details><summary>${esc(tr("stepOther"))}</summary><div class="qr">${qr}</div><p class="key"><code>${esc(setup.totp?.secret)}</code> <button type="button" id="stepCopy" class="btn ghost small">${esc(tr("stepCopy"))}</button></p></details></li>
      <li>${esc(tr("stepSave"))}</li><li>${esc(tr("stepType"))}</li></ol>` : `<p>${esc(tr("stepAsk"))}</p>`;
    $("stepCopy")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(setup.totp.secret); toast(tr("stepCopied")); } catch { /* the key is on screen to copy by hand */ }
    });
    $("stepCode").value = "";
    dlg.showModal();
    if (!setup) $("stepCode").focus();

    return new Promise((done) => {
      const finish = (ok) => {
        form.removeEventListener("submit", onSubmit);
        dlg.removeEventListener("close", onClose);
        dlg.close();
        box.innerHTML = ""; // don't leave the setup key in the page
        render();
        if (ok && setup) toast(tr("stepOn"), 4000);
        done(ok);
      };
      const onClose = () => finish(false);
      const onSubmit = async (e) => {
        e.preventDefault(); // stay open until the code is right
        const code = $("stepCode").value.replace(/\s/g, "");
        if (!/^\d{6}$/.test(code)) { toast(tr("acctBadCode"), 5000); return; }
        try {
          const id = encodeURIComponent(factor.id), challenge = await auth(`factors/${id}/challenge`, { method: "POST", body: {} });
          keep(await auth(`factors/${id}/verify`, { method: "POST", body: { challenge_id: challenge.id, code } }), true);
          // The database remembers the first authenticator app and accepts no other.
          if (!(await rest("rpc/trust_second_step", { method: "POST", body: {} }))) { toast(tr("stepOtherApp"), 8000); return; }
        } catch (err) { err instanceof ApiError && err.status < 500 ? toast(tr(err.status === 429 ? "acctTooMany" : "acctBadCode"), 5000) : netError(); return; }
        finish(true);
      };
      form.addEventListener("submit", onSubmit);
      dlg.addEventListener("close", onClose);
    });
  }

  // ---------------------------------------------------------------- what app.js and staff.js use
  window.TunnelAccount = {
    ApiError, rest, netError, secondStep, render, isStaff,
    // Started with no signal? Load the role now that something needs it.
    async ensureRole() { if (session && !role) { await loadRole().catch(() => {}); render(); } },
    get me() { return session?.id; },
    async setup(deps) {
      ({ cfg, tr, toast, esc, $ } = deps);
      render();
      if (!enabled()) return;
      $("account").addEventListener("click", (e) => {
        const id = e.target.closest("button")?.id;
        if (id === "acctSend") sendCode();
        if (id === "acctVerify") verify();
        if (id === "acctOther") { pendingEmail = ""; render(); }
        if (id === "acctOut") signOut();
        if (id === "acctDelete") deleteAccount();
        if (id === "acctReview") staff().openQueue();
        if (id === "acctAdmin") staff().openAdmin();
        if (id === "acctOwner") staff().openOwner();
        if (id === "acctStep") secondStep();
      });
      $("account").addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        if (e.target.id === "acctEmail") sendCode();
        if (e.target.id === "acctCode") verify();
      });
      try { session = JSON.parse(localStorage.getItem(STORE) || "null"); } catch { session = null; }
      render();
      if (session) { await loadRole().catch(() => {}); render(); } // quiet when offline: you stay signed in
    },
    // The menu just opened: pick up new reports, a changed role, or a role that couldn't load at startup
    // because there was no signal. Redraws only if something changed, so buttons don't jump.
    async refresh() {
      if (!cfg || !enabled() || !session) return;
      const shown = () => `${role} ${staff()?.count()}`, before = shown();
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
