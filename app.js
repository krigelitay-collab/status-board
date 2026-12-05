/* לוח מצב: מסך מרכזי + עדכון מהשטח */
(function () {
  "use strict";

  const CFG = window.BOARD_CONFIG || {};
  const API = (CFG.API_URL || "").trim();
  const DEMO = !API;

  const STATES = [
    { id: "todo", name: "טרם", cls: "s-todo" },
    { id: "doing", name: "בביצוע", cls: "s-doing" },
    { id: "done", name: "בוצע", cls: "s-done" },
    { id: "skip", name: "לא יבוצע", cls: "s-skip" }
  ];
  const SEVERITIES = [
    { id: "near", name: "כמעט תאונה", rank: 1 },
    { id: "light", name: "קל", rank: 2 },
    { id: "medium", name: "בינוני", rank: 3 },
    { id: "severe", name: "חמור", rank: 4 }
  ];
  // ברירות מחדל כלליות. השמות האמיתיים נקבעים במסך ההגדרות ונשמרים בשרת.
  const DEFAULT_CONFIG = {
    title: "לוח מצב",
    org: "",
    unitLabel: "יחידה",
    teamLabel: "קבוצה",
    hqLabel: "מרכזית",
    metrics: [
      { id: "m1", name: "משימה א׳", short: "משימה א׳" },
      { id: "m2", name: "משימה ב׳", short: "משימה ב׳" },
      { id: "m3", name: "משימה ג׳", short: "משימה ג׳" },
      { id: "m4", name: "משימה ד׳", short: "משימה ד׳" }
    ],
    categories: ["חום והתייבשות", "פציעה", "רכב", "אש", "ציוד", "אחר"],
    units: ["a", "b", "c", "d", "e"].map((id, i) => ({
      id, name: "יחידה " + (i + 1),
      teams: [1, 2, 3, 4].map(n => "קבוצה " + (i * 4 + n))
    }))
  };
  const MAX_TEAM = 15;
  const normConfig = c => {
    const out = Object.assign({}, DEFAULT_CONFIG, c || {});
    if (!Array.isArray(out.units) || !out.units.length) out.units = DEFAULT_CONFIG.units;
    if (!Array.isArray(out.metrics) || !out.metrics.length) out.metrics = DEFAULT_CONFIG.metrics;
    if (!Array.isArray(out.categories) || !out.categories.length) out.categories = DEFAULT_CONFIG.categories;
    return out;
  };

  /* ---------- שכבת נתונים ---------- */
  const LS_KEY = "statusboard_v1";
  const demoStore = {
    read() {
      try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) return JSON.parse(raw);
      } catch (e) { /* ignore */ }
      return { config: null, statuses: {}, incidents: [], manpower: {} };
    },
    write(db) {
      try { localStorage.setItem(LS_KEY, JSON.stringify(db)); } catch (e) { /* ignore */ }
    }
  };

  async function apiCall(action, payload) {
    if (DEMO) {
      const db = demoStore.read();
      const now = new Date().toISOString();
      if (action === "state") return db;
      if (action === "setStatus") {
        const k = key(payload.unitId, payload.team, payload.metric);
        db.statuses[k] = { s: payload.s, note: payload.note || "", by: payload.by || "", t: now };
      } else if (action === "setManpower") {
        db.manpower = db.manpower || {};
        db.manpower[payload.unitId + "|" + payload.team] = { size: payload.size, present: payload.present, by: payload.by || "", t: now };
      } else if (action === "addIncident") {
        db.incidents.push(Object.assign({ id: "i" + Date.now().toString(36), t: now, status: "open" }, payload.incident));
      } else if (action === "updateIncident") {
        const it = db.incidents.find(x => x.id === payload.id);
        if (it) Object.assign(it, payload.patch, { updated: now }, payload.patch.status ? { closedAt: payload.patch.status === "closed" ? now : "" } : {});
      } else if (action === "setConfig") {
        db.config = payload.config;
      } else if (action === "addCategory") {
        db.config = db.config || JSON.parse(JSON.stringify(DEFAULT_CONFIG));
        db.config.categories = db.config.categories || DEFAULT_CONFIG.categories.slice();
        if (!db.config.categories.includes(payload.category)) db.config.categories.push(payload.category);
      }
      demoStore.write(db);
      return db;
    }
    // text/plain כדי לא להפעיל preflight מול Apps Script. הקוד נשלח בגוף הבקשה, לא בכתובת.
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, payload, code: getEditCode(), admin: getAdminCode() })
    });
    const data = await res.json();
    if (data.error === "auth") { const e = new Error("קוד גישה שגוי"); e.auth = true; throw e; }
    if (data.error === "admin") throw new Error("צריך קוד הנהלה (בהגדרות)");
    if (data.error) throw new Error(data.error);
    return data;
  }

  let STATE = null;
  function normState(st) {
    st.config = normConfig(st.config);
    st.statuses = st.statuses || {};
    st.incidents = st.incidents || [];
    st.manpower = st.manpower || {};
    st.fetchedAt = new Date();
    return st;
  }
  async function refresh() {
    STATE = normState(await apiCall("state"));
    return STATE;
  }
  async function mutate(action, payload) {
    try {
      STATE = normState(await apiCall(action, payload));
      return true;
    } catch (e) {
      toast("השמירה נכשלה: " + e.message, true);
      return false;
    }
  }

  // שליחה עם ניסיונות חוזרים (קליטה חלשה בשטח). בזמן שליחה הרענון האוטומטי מחכה
  let PENDING = 0;
  async function send(action, payload) {
    PENDING++;
    try {
      for (let i = 0; i < 4; i++) {
        try { STATE = normState(await apiCall(action, payload)); return true; }
        catch (e) {
          if (e.auth || /קוד/.test(e.message)) { toast("השמירה נכשלה: " + e.message, true); return false; }
          await new Promise(r => setTimeout(r, 1500 * (i + 1)));
        }
      }
      toast("אין חיבור. העדכון לא נשמר", true);
      return false;
    } finally { PENDING--; }
  }

  /* ---------- עזרים ---------- */
  const key = (p, t, m) => p + "|" + t + "|" + m;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const M = () => STATE.config.metrics;
  const lbl = k => STATE.config[k] || DEFAULT_CONFIG[k];
  const stateOf = id => STATES.find(s => s.id === id) || STATES[0];
  const sevOf = id => SEVERITIES.find(s => s.id === id) || SEVERITIES[0];
  const pad = n => String(n).padStart(2, "0");
  const hhmm = d => pad(d.getHours()) + ":" + pad(d.getMinutes());
  const ddmm = d => pad(d.getDate()) + "." + pad(d.getMonth() + 1);
  const fmtT = iso => { if (!iso) return ""; const d = new Date(iso); return ddmm(d) + " " + hhmm(d); };
  const isToday = iso => { const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString(); };
  const minsAgo = iso => iso ? Math.round((Date.now() - new Date(iso).getTime()) / 60000) : Infinity;
  function ago(iso) {
    const m = minsAgo(iso);
    if (m === Infinity) return "לא עודכן";
    if (m < 1) return "עכשיו";
    if (m < 60) return "לפני " + m + " דק׳";
    const h = Math.floor(m / 60);
    if (h < 24) return "לפני " + h + " שע׳";
    return fmtT(iso);
  }
  function getAdminCode() { try { return localStorage.getItem("statusboard_admin") || ""; } catch (e) { return ""; } }
  function getEditCode() { try { return localStorage.getItem("statusboard_code") || ""; } catch (e) { return ""; } }
  function getName() { try { return localStorage.getItem("statusboard_name") || ""; } catch (e) { return ""; } }
  function setLocal(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  let toastTimer;
  function toast(msg, bad) {
    const el = $("#toast");
    el.textContent = msg;
    el.className = "show" + (bad ? " bad" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ""; }, 2600);
  }

  // כמה אנשים הוסמכו בקבוצה בנושא מסוים
  const certOf = (u, t, m) => { const v = STATE.statuses[key(u, t, m)]; return v ? (parseInt(v.s, 10) || 0) : 0; };

  function unitStats(p) {
    const per = {}, has = {};
    let last = null;
    const reported = new Set();
    const touch = v => { if (v && v.t && (!last || v.t > last)) last = v.t; };
    M().forEach(m => {
      let n = 0;
      p.teams.forEach(t => { const v = STATE.statuses[key(p.id, t, m.id)]; if (v) { n += parseInt(v.s, 10) || 0; touch(v); has[m.id] = true; reported.add(t); } });
      per[m.id] = n;
    });
    p.teams.forEach(t => { const v = mpOf(p.id, t); if (v) { touch(v); reported.add(t); } });
    return { per, has, last, mp: unitMp(p), reported: reported.size, teams: p.teams.length };
  }

  function totalStats() {
    const per = {}, has = {};
    M().forEach(m => { per[m.id] = 0; });
    STATE.config.units.forEach(p => { const s = unitStats(p); M().forEach(m => { per[m.id] += s.per[m.id]; if (s.has[m.id]) has[m.id] = true; }); });
    per._has = has;
    return per;
  }

  const mpOf = (u, t) => STATE.manpower[u + "|" + t] || null;
  function unitMp(p) {
    let present = 0, size = 0, any = false;
    p.teams.forEach(t => { const v = mpOf(p.id, t); if (v) { any = true; present += +v.present || 0; size += +v.size || 0; } });
    return { present, size, any };
  }
  function totalMp() {
    let present = 0, size = 0, any = false;
    STATE.config.units.forEach(p => { const m = unitMp(p); present += m.present; size += m.size; any = any || m.any; });
    return { present, size, any };
  }

  const unitName = id => { const p = STATE.config.units.find(x => x.id === id); return p ? p.name : id; };

  /* ---------- ניתוב ---------- */
  let timers = [];
  function clearTimers() { timers.forEach(clearInterval); timers = []; }

  let QUIET = false;
  async function route() {
    clearTimers();
    document.body.className = QUIET ? "quiet" : "";
    document.documentElement.classList.remove("tv");
    const h = location.hash.replace(/^#\/?/, "");
    const [page, arg, arg2] = h.split("/");
    try {
      await refresh();
    } catch (e) {
      if (e.auth) return renderGate();
      $("#app").innerHTML = `<main class="wrap"><h1>אין חיבור לשרת</h1><p class="muted">${esc(e.message)}</p><button class="btn" onclick="location.reload()">לנסות שוב</button></main>`;
      return;
    }
    if (page !== "tv" && page !== "settings") autoRefresh();
    if (page === "tv") return renderTV();
    if (page === "unit" && arg) return renderUnit(decodeURIComponent(arg));
    if (page === "team" && arg && arg2 != null) return renderTeam(decodeURIComponent(arg), +arg2);
    if (page === "hq") return renderHQ();
    if (page === "incidents") return renderIncidents();
    if (page === "settings") return renderSettings();
    renderHome();
  }
  window.addEventListener("hashchange", route);

  /* רענון אוטומטי לכל המסכים. לא מרנדר מחדש באמצע הקלדה, כדי לא למחוק טופס שמתמלא */
  const REFRESH_MS = (CFG.REFRESH_SECONDS || 120) * 1000;
  function busyTyping() {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
    return [...document.querySelectorAll("form textarea, form input[type=text], form input:not([type])")]
      .some(el => el.id !== "by" && el.value.trim() !== "");
  }
  function autoRefresh() {
    const h = location.hash;
    timers.push(setInterval(async () => {
      if (document.hidden || PENDING || busyTyping() || location.hash !== h) return;
      const y = window.scrollY;
      QUIET = true;
      await route();
      QUIET = false;
      window.scrollTo(0, y);
    }, REFRESH_MS));
  }
  const everyText = () => { const s = CFG.REFRESH_SECONDS || 120; return s % 60 === 0 ? (s === 60 ? "כל דקה" : `כל ${s / 60} דקות`) : `כל ${s} שניות`; };
  window.addEventListener("storage", e => { if (e.key === LS_KEY && location.hash.startsWith("#/tv")) refresh().then(drawTV); });

  /* ---------- קוד גישה ---------- */
  function renderGate() {
    $("#app").innerHTML = `
      <main class="wrap gate">
        <h1>כניסה</h1>
        <form id="gate">
          <label class="field"><span>קוד גישה</span><input id="g-code" type="password" inputmode="numeric" autocomplete="off" autofocus></label>
          <button class="btn btn-primary" type="submit">כניסה</button>
        </form>
      </main>`;
    $("#gate").addEventListener("submit", e => {
      e.preventDefault();
      setLocal("statusboard_code", $("#g-code").value.trim());
      route();
    });
  }

  /* ---------- דף בית ---------- */
  function renderHome() {
    const c = STATE.config;
    $("#app").innerHTML = `
      <main class="wrap home">
        <header class="home-head">
          ${c.org ? `<p class="eyebrow">${esc(c.org)}</p>` : ""}
          <h1>${esc(lbl("title"))}</h1>
        </header>
        <a class="tile tile-tv" href="#/hq">
          <span class="tile-title">כניסה ${esc(lbl("hqLabel"))}</span>
          <span class="tile-sub">מסך לטלוויזיה, יומן תקריות והגדרות</span>
        </a>
        <h2 class="section-h">כניסה ל${esc(lbl("teamLabel"))}: לבחור ${esc(lbl("unitLabel"))}</h2>
        <div class="tile-row">
          ${c.units.map(p => `<a class="tile tile-unit" href="#/unit/${encodeURIComponent(p.id)}">${esc(p.name)}</a>`).join("")}
        </div>
        ${DEMO ? `<p class="demo-note">מצב הדגמה: הנתונים נשמרים רק בדפדפן הזה. לחיבור כל המכשירים צריך לפרוס את השרת (הוראות ב-README).</p>` : ""}
      </main>`;
  }

  function renderHQ() {
    $("#app").innerHTML = `
      <main class="wrap home">
        <header class="page-head">
          <a class="back" href="#/">חזרה</a>
          <h1>כניסה ${esc(lbl("hqLabel"))}</h1>
        </header>
        <a class="tile tile-tv" href="#/tv">
          <span class="tile-title">מסך לטלוויזיה</span>
          <span class="tile-sub">סיכום לפי ${esc(lbl("unitLabel"))}. מתרענן לבד ${everyText()}</span>
        </a>
        <div class="tile-row hq-row">
          <a class="tile" href="#/incidents"><span class="tile-title">יומן תקריות</span><span class="tile-sub">סיכום, סינון וייצוא</span></a>
          <a class="tile" href="#/settings"><span class="tile-title">הגדרות</span><span class="tile-sub">שמות, נושאים וסוגי תקריות</span></a>
        </div>
      </main>`;
  }

  /* ---------- מסך טלוויזיה ---------- */
  /* מסך מתחלף: סיכום, דירוג, בטיחות. מתחלף כל ROTATE_SECONDS; חצים או לחיצה על שם המסך מעבירים ידנית */
  const TV_VIEWS = [{ id: "sum", name: "סיכום" }, { id: "rank", name: "דירוג" }, { id: "safety", name: "בטיחות" }];
  const ROTATE_MS = (CFG.ROTATE_SECONDS || 30) * 1000;
  let tvView = 0, tvViewAt = Date.now(), tvRotTimer = null;
  function tvGo(i) {
    tvView = (i + TV_VIEWS.length) % TV_VIEWS.length;
    tvViewAt = Date.now();
    const r = $("#tv"); if (r) r.classList.remove("first");
    drawTV();
  }
  function tvKeys(e) {
    if (!location.hash.startsWith("#/tv")) return;
    if (e.key === "ArrowLeft") { tvGo(tvView + 1); restartRotation(); }
    if (e.key === "ArrowRight") { tvGo(tvView - 1); restartRotation(); }
  }
  function restartRotation() {
    if (tvRotTimer) clearInterval(tvRotTimer);
    tvRotTimer = setInterval(() => { if (!location.hash.startsWith("#/tv")) return; tvGo(tvView + 1); }, ROTATE_MS);
    timers.push(tvRotTimer);
  }
  window.addEventListener("keydown", tvKeys);

  function renderTV() {
    document.body.className = "tv";
    document.documentElement.classList.add("tv");
    $("#app").innerHTML = `<div class="tv-root" id="tv"></div>`;
    tvViewAt = Date.now();
    $("#tv").classList.add("first");
    drawTV();
    restartRotation();
    $("#tv").addEventListener("click", e => { const b = e.target.closest("[data-view]"); if (b) { tvGo(+b.dataset.view); restartRotation(); } });
    timers.push(setInterval(() => { const el = $("#tv-clock"); if (el) el.textContent = hhmm(new Date()); }, 1000 * 10));
    timers.push(setInterval(async () => {
      try { await refresh(); drawTV(true); } catch (e) { const el = $("#tv-sync"); if (el) el.classList.add("bad"); }
    }, REFRESH_MS));
  }

  function bar(done, doing, total) {
    const pd = total ? (done / total) * 100 : 0;
    const pg = total ? (doing / total) * 100 : 0;
    return `<span class="bar"><span class="bar-done" style="inline-size:${pd}%"></span><span class="bar-doing" style="inline-size:${pg}%"></span></span>`;
  }

  /* ספירה מ-0 למספר בכניסה למסך, והבהוב קצר למספר שהשתנה ברענון */
  const ease = t => 1 - Math.pow(1 - t, 3);
  function countUp(root) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const first = root.classList.contains("first");
    root.querySelectorAll(".kpi-num bdi, .tvu-num bdi, .rk-v bdi, .sf-kpis b").forEach(el => {
      if (!first && el.closest(".tv-head")) return;
      const node = [...el.childNodes].find(n => n.nodeType === 3 && /\d/.test(n.textContent));
      if (!node) return;
      const m = node.textContent.match(/^(\D*)(\d+)(.*)$/);
      if (!m) return;
      const to = +m[2], t0 = performance.now() + 200, dur = 900;
      const tick = now => {
        const p = Math.min(1, Math.max(0, (now - t0) / dur));
        node.textContent = m[1] + Math.round(to * ease(p)) + m[3];
        if (p < 1) requestAnimationFrame(tick);
      };
      node.textContent = m[1] + "0" + m[3];
      requestAnimationFrame(tick);
    });
  }
  function snapshot(root) { const o = {}; root.querySelectorAll("[data-k]").forEach(el => { o[el.dataset.k] = el.textContent; }); return o; }
  function flashChanged(root, before) {
    root.querySelectorAll("[data-k]").forEach(el => { if (before[el.dataset.k] != null && before[el.dataset.k] !== el.textContent) el.classList.add("bump"); });
  }

  function drawTV(quiet) {
    const root = $("#tv");
    if (!root) return;
    const before = quiet ? snapshot(root) : null;
    root.classList.toggle("quiet", !!quiet);
    const c = STATE.config;
    const now = new Date();
    const tot = totalStats();
    const mpAll = totalMp();
    const inc = STATE.incidents.slice().sort((a, b) => (b.t || "").localeCompare(a.t || ""));
    const open = inc.filter(i => i.status !== "closed");
    const today = inc.filter(i => isToday(i.t));
    const severeOpen = open.filter(i => i.severity === "severe");
    const stale = CFG.STALE_MINUTES || 90;
    const dayName = now.toLocaleDateString("he-IL", { weekday: "long" });
    const sevCounts = SEVERITIES.map(s => ({ s, n: today.filter(i => i.severity === s.id).length }));
    const maxSev = Math.max(1, ...sevCounts.map(x => x.n));
    const pct = (n, d) => d ? Math.round((n / d) * 100) : 0;

    root.innerHTML = `
      ${severeOpen.length ? `<div class="tv-alert">אירוע בטיחות חמור פתוח: ${severeOpen.map(i => esc(unitName(i.unitId)) + " · " + esc(i.category)).join(" | ")}</div>` : ""}
      <header class="tv-head">
        <div class="tv-title">
          ${c.org ? `<span class="tv-bat">${esc(c.org)}</span>` : ""}
          <span class="tv-name">${esc(lbl("title"))}</span>
        </div>
        <div class="tv-metrics" style="--n:${M().length + 1}">
          <div class="tv-kpi kpi-mp"><span class="kpi-label">נוכחים</span><span class="kpi-num" data-k="k-mp"><bdi>${mpAll.any ? mpAll.present : "–"}</bdi></span><span class="kpi-sub">${mpAll.any ? `מתוך <bdi>${mpAll.size}</bdi>` : "לא עודכן"}</span>${bar(mpAll.present, 0, mpAll.size)}</div>
          ${M().map((m, mi) => `<div class="tv-kpi" style="--i:${mi + 1}"><span class="kpi-label" title="${esc(m.name)}">${esc(m.short || m.name)}</span><span class="kpi-num" data-k="k-${esc(m.id)}"><bdi>${!tot._has[m.id] ? "–" : mpAll.size ? pct(tot[m.id], mpAll.size) + "%" : tot[m.id]}</bdi></span><span class="kpi-sub">${tot._has[m.id] ? `הוסמכו <bdi>${tot[m.id]}${mpAll.size ? "/" + mpAll.size : ""}</bdi>` : "לא עודכן"}</span>${bar(tot[m.id], 0, mpAll.size)}</div>`).join("")}
        </div>
        <div class="tv-time">
          <span id="tv-clock" class="tv-clock">${hhmm(now)}</span>
          <span class="tv-date">יום ${esc(dayName.replace("יום ", ""))} · ${ddmm(now)}</span>
          <span id="tv-sync" class="tv-sync">${DEMO ? "הדגמה · " : ""}עודכן ${hhmm(STATE.fetchedAt)}</span>
        </div>
        <nav class="tv-views" aria-label="מסכים">
          ${TV_VIEWS.map((v, i) => `<button type="button" data-view="${i}" class="${i === tvView ? "on" : ""}" ${i === tvView ? 'aria-current="true"' : ""}>${v.name}${i === tvView ? `<span class="tv-prog" style="animation-duration:${ROTATE_MS}ms;animation-delay:-${Math.min(ROTATE_MS, Date.now() - tvViewAt)}ms"></span>` : ""}</button>`).join("")}
        </nav>
      </header>
      ${TV_VIEWS[tvView].id === "rank" ? drawRank() : TV_VIEWS[tvView].id === "safety" ? drawSafety(inc, open) : `

      <section class="tv-units" style="--cols:${c.units.length}">
        ${c.units.map((p, pi) => {
          const ps = unitStats(p);
          const isStale = minsAgo(ps.last) > stale;
          const pOpen = open.filter(i => i.unitId === p.id).length;
          const size = ps.mp.size;
          return `
          <article class="tv-unit" style="--i:${pi}">
            <header class="tvu-head">
              <h2>${esc(p.name)}</h2>
              <span class="tvu-upd ${isStale ? "stale" : ""}">${isStale ? (ps.last ? "ישן · " + ago(ps.last).replace("לפני ", "") : "לא עודכן") : ago(ps.last)}</span>
            </header>
            <div class="tvu-mp"><span>נוכחים <b><bdi>${ps.mp.any ? ps.mp.present + "/" + size : "–"}</bdi></b></span><span class="tvu-rep ${ps.reported < ps.teams ? "miss" : ""}"><bdi>${ps.reported}/${ps.teams}</bdi> עדכנו</span></div>
            <div class="tvu-rows">
              ${M().map(m => `
                <div class="tvu-row">
                  <span class="tvu-label">${esc(m.name)}</span>
                  <span class="tvu-num" data-k="u-${esc(p.id)}-${esc(m.id)}"><bdi>${ps.has[m.id] ? ps.per[m.id] + (size ? `<small>/${size}</small>` : "") : "–"}</bdi></span>
                  ${bar(ps.per[m.id], 0, size)}
                </div>`).join("")}
            </div>
            ${pOpen ? `<footer class="tvu-inc">${pOpen === 1 ? "תקרית פתוחה אחת" : pOpen + " תקריות פתוחות"}</footer>` : ""}
          </article>`;
        }).join("")}
      </section>

      <aside class="tv-safety">
        <div class="saf-head">
          <h2>בטיחות</h2>
          <div class="saf-kpis">
            <div><b>${today.length}</b><span>היום</span></div>
            <div><b class="${open.length ? "warn" : ""}">${open.length}</b><span>פתוחות</span></div>
            <div><b>${inc.length}</b><span>סה״כ</span></div>
          </div>
        </div>
        <div class="saf-sev">
          ${sevCounts.map(x => `<div class="sev-row sev-${x.s.id}"><span>${x.s.name}</span><span class="sev-bar"><span style="inline-size:${(x.n / maxSev) * 100}%"></span></span><b>${x.n}</b></div>`).join("")}
        </div>
        <ol class="saf-list">
          ${inc.slice(0, 3).map(i => `
            <li class="${i.status === "closed" ? "closed" : ""}">
              <span class="dot sev-${esc(i.severity)}"></span>
              <span class="saf-where">${esc(unitName(i.unitId))}</span>
              <span class="saf-what">${esc(i.category)}${i.desc ? ": " + esc(i.desc) : ""}</span>
              <span class="saf-t">${fmtT(i.t)}${i.status === "closed" ? " · נסגר" : ""}</span>
            </li>`).join("") || `<li class="empty">לא דווחו תקריות</li>`}
        </ol>
      </aside>`}`;
    if (quiet) flashChanged(root, before); else countUp(root);
  }

  /* דירוג: לכל נושא, היחידות לפי אחוז מוסמכים */
  function drawRank() {
    const pct = (n, d) => d ? Math.round((n / d) * 100) : null;
    const stale = CFG.STALE_MINUTES || 90;
    const rows = STATE.config.units.map(p => { const s = unitStats(p); return { p, s, size: s.mp.size, stale: minsAgo(s.last) > stale }; });
    const avg = r => { const v = M().filter(m => r.s.has[m.id]).map(m => pct(r.s.per[m.id], r.size)); return r.size && v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
    const flag = r => r.stale ? ` <span class="rk-stale">${r.s.last ? "ישן" : "לא עודכן"}</span>` : "";
    let ci = 0;
    const col = (title, list) => `
      <div class="rk-col" style="--i:${ci++}">
        <h2>${esc(title)}</h2>
        <ol class="rk-list">
          ${list.map((x, i) => `
            <li class="${i === 0 && x.v != null ? "top" : ""}">
              <span class="rk-pos">${x.v == null ? "–" : i + 1}</span>
              <span class="rk-name">${esc(x.name)}${x.flag || ""}</span>
              <span class="rk-v"><bdi>${x.v == null ? "–" : x.v + "%"}</bdi></span>
              ${bar(x.v || 0, 0, 100)}
              <span class="rk-sub">${x.sub}</span>
            </li>`).join("")}
        </ol>
      </div>`;
    const sortL = l => l.sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
    return `<section class="tv-panel tv-rank" style="--n:${M().length + 1}">
      ${col("ממוצע כל הנושאים", sortL(rows.map(r => ({ name: r.p.name, flag: flag(r), v: avg(r), sub: r.size ? `<bdi>${r.size}</bdi> אנשים · <bdi>${r.s.reported}/${r.s.teams}</bdi> עדכנו` : "לא עודכן" }))))}
      ${M().map(m => col(m.name, sortL(rows.map(r => ({ name: r.p.name, flag: flag(r), v: r.s.has[m.id] ? pct(r.s.per[m.id], r.size) : null, sub: r.s.has[m.id] ? `הוסמכו <bdi>${r.s.per[m.id]}${r.size ? "/" + r.size : ""}</bdi>` : "לא עודכן" }))))).join("")}
    </section>`;
  }

  /* בטיחות: 7 הימים האחרונים */
  function drawSafety(inc, open) {
    const since = Date.now() - 7 * 864e5;
    const week = inc.filter(i => i.t && new Date(i.t).getTime() >= since);
    const byCat = {};
    week.forEach(i => { byCat[i.category] = (byCat[i.category] || 0) + 1; });
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const maxCat = Math.max(1, ...cats.map(c => c[1]));
    const units = STATE.config.units.map(p => ({ p, n: week.filter(i => i.unitId === p.id).length, o: open.filter(i => i.unitId === p.id).length }));
    const maxU = Math.max(1, ...units.map(u => u.n));
    const sevN = id => week.filter(i => i.severity === id).length;
    return `<section class="tv-panel tv-saf">
      <div class="sf-kpis" style="--i:0">
        <div><b>${week.length}</b><span>תקריות ב-7 הימים האחרונים</span></div>
        <div><b class="${open.length ? "warn" : ""}">${open.length}</b><span>פתוחות עכשיו</span></div>
        ${SEVERITIES.map(s => `<div class="sev-${s.id}"><b>${sevN(s.id)}</b><span>${s.name}</span></div>`).join("")}
      </div>
      <div class="sf-box">
        <h2>לפי ${esc(lbl("unitLabel"))}</h2>
        ${units.map(u => `<div class="sf-row"><span>${esc(u.p.name)}</span><span class="sev-bar"><span style="inline-size:${(u.n / maxU) * 100}%"></span></span><b>${u.n}</b>${u.o ? `<small>${u.o === 1 ? "פתוחה אחת" : u.o + " פתוחות"}</small>` : "<small></small>"}</div>`).join("")}
      </div>
      <div class="sf-box">
        <h2>לפי סוג</h2>
        ${cats.length ? cats.slice(0, 7).map(([c, n]) => `<div class="sf-row"><span>${esc(c)}</span><span class="sev-bar"><span style="inline-size:${(n / maxCat) * 100}%"></span></span><b>${n}</b><small></small></div>`).join("") : `<p class="muted">לא דווחו תקריות השבוע</p>`}
      </div>
      <div class="sf-box sf-latest">
        <h2>אחרונות</h2>
        <ol class="saf-list">
          ${week.slice(0, 5).map(i => `
            <li class="${i.status === "closed" ? "closed" : ""}">
              <span class="dot sev-${esc(i.severity)}"></span>
              <span class="saf-where">${esc(unitName(i.unitId))}</span>
              <span class="saf-what">${esc(i.category)}${i.desc ? ": " + esc(i.desc) : ""}</span>
              <span class="saf-t">${fmtT(i.t)}${i.status === "closed" ? " · נסגר" : ""}</span>
            </li>`).join("") || `<li class="empty">לא דווחו תקריות</li>`}
        </ol>
      </div>
    </section>`;
  }

  /* ---------- בחירת קבוצה ---------- */
  function renderUnit(id) {
    const p = STATE.config.units.find(x => x.id === id);
    if (!p) { location.hash = ""; return; }
    $("#app").innerHTML = `
      <main class="wrap home">
        <header class="page-head">
          <a class="back" href="#/">חזרה</a>
          <h1>${esc(p.name)}</h1>
          <p class="muted">לבחור ${esc(lbl("teamLabel"))}</p>
        </header>
        <div class="tile-row">
          ${p.teams.map((t, idx) => { const v = mpOf(p.id, t); return `<a class="tile tile-unit" href="#/team/${encodeURIComponent(p.id)}/${idx}">${esc(t)}${v ? `<span class="tile-sub">נוכחים <bdi>${v.present}/${v.size}</bdi></span>` : ""}</a>`; }).join("")}
        </div>
      </main>`;
  }

  /* ---------- מסך קבוצה ---------- */
  function renderTeam(uid, idx) {
    const p = STATE.config.units.find(x => x.id === uid);
    const t = p && p.teams[idx];
    if (!t) { location.hash = ""; return; }
    const opts = (from, to, cur) => Array.from({ length: to - from + 1 }, (_, i) => from + i).map(n => `<option ${n === cur ? "selected" : ""}>${n}</option>`).join("");
    const meta = v => v ? `${ago(v.t)}${v.by ? " · " + esc(v.by) : ""}` : "";
    const local = {};          // ערכים שהוצגו מיד ועוד לא אושרו בשרת
    let firstDraw = true;
    const draw = () => {
      if (!firstDraw) document.body.classList.add("quiet");
      firstDraw = false;
      const mp = mpOf(p.id, t);
      const size = mp ? +mp.size : 0;
      const present = mp ? Math.min(+mp.present, size) : 0;
      const myInc = STATE.incidents.filter(i => i.unitId === p.id && i.team === t).sort((a, b) => (b.t || "").localeCompare(a.t || ""));
      $("#app").innerHTML = `
        <main class="wrap unit">
          <header class="page-head">
            <a class="back" href="#/unit/${encodeURIComponent(p.id)}">חזרה</a>
            <h1>${esc(t)}</h1>
            <p class="muted">${esc(p.name)}</p>
          </header>

          <label class="field name-field">
            <span>מי מעדכן</span>
            <input id="by" type="text" placeholder="שם ותפקיד" value="${esc(getName())}" autocomplete="name">
          </label>

          <section class="card">
            <h2>נוכחות</h2>
            <div class="mp">
              <label><span>כמה ב${esc(lbl("teamLabel"))}</span><select id="mp-size"><option value="0" ${!mp ? "selected" : ""}>–</option>${opts(1, MAX_TEAM, size)}</select></label>
              <label><span>נוכחים</span><select id="mp-present">${opts(0, size || MAX_TEAM, present)}</select></label>
              <span class="metric-t" id="mp-meta">${meta(mp)}</span>
            </div>
          </section>

          <section class="card">
            <h2>כמה הוסמכו</h2>
            ${!size ? `<p class="muted">כדאי לבחור קודם כמה ב${esc(lbl("teamLabel"))}, כדי שהמסך המרכזי יחשב אחוזים.</p>` : ""}
            <div class="cert-list">
              ${M().map(m => {
                const v = STATE.statuses[key(p.id, t, m.id)];
                const n = local[m.id] != null ? local[m.id] : certOf(p.id, t, m.id);
                return `
                <div class="cert">
                  <div class="cert-name"><span class="metric-name">${esc(m.name)}</span><span class="metric-t" data-meta="${m.id}">${meta(v)}</span></div>
                  <div class="cert-ctl">
                    <button type="button" class="step" data-m="${m.id}" data-d="-1" aria-label="פחות">−</button>
                    <select class="cert-sel" data-m="${m.id}">${opts(0, size || MAX_TEAM, Math.min(n, size || MAX_TEAM))}</select>
                    <button type="button" class="step" data-m="${m.id}" data-d="1" aria-label="יותר">+</button>
                    ${size ? `<span class="muted">מתוך <bdi>${size}</bdi></span>` : ""}
                  </div>
                </div>`;
              }).join("")}
            </div>
          </section>

          <section class="card incident-form">
            <h2>דיווח תקרית בטיחות</h2>
            <form id="inc-form">
              <div class="form-grid">
                <label class="field"><span>סוג</span>
                  <select name="category" required><option value="" selected disabled>לבחור סוג</option>${STATE.config.categories.map(c => `<option>${esc(c)}</option>`).join("")}<option value="__new">+ סוג חדש</option></select></label>
                <label class="field"><span>חומרה</span>
                  <select name="severity" required><option value="" selected disabled>לבחור חומרה</option>${SEVERITIES.map(s => `<option value="${s.id}">${s.name}</option>`).join("")}</select></label>
              </div>
              <label class="field new-cat" hidden><span>סוג האירוע החדש</span><input name="newCategory" type="text" placeholder="למשל: עקיצה, החלקה"></label>
              <label class="field"><span>מה קרה</span><textarea name="desc" rows="3" required placeholder="תיאור קצר: מה, איפה, מי היה מעורב"></textarea></label>
              <details class="more">
                <summary>פרטים נוספים (לא חובה)</summary>
                <label class="field"><span>מתי, אם לא עכשיו</span><input name="when" type="datetime-local"></label>
                <label class="field"><span>מה נעשה</span><textarea name="actions" rows="2" placeholder="טיפול מיידי, פינוי, דיווח לגורמים"></textarea></label>
                <label class="field"><span>לקח</span><textarea name="lesson" rows="2" placeholder="מה משנים כדי שזה לא יחזור"></textarea></label>
              </details>
              <button class="btn btn-primary" type="submit">לשלוח דיווח</button>
            </form>
          </section>

          <section class="card">
            <h2>תקריות</h2>
            ${incidentList(myInc, true)}
          </section>
        </main>`;

      const needBy = () => {
        const by = $("#by").value.trim();
        if (!by) { toast("למלא קודם מי מעדכן", true); $("#by").focus(); return ""; }
        setLocal("statusboard_name", by);
        return by;
      };
      $("#by").addEventListener("change", e => setLocal("statusboard_name", e.target.value.trim()));

      const sizeSel = $("#mp-size"), presSel = $("#mp-present");
      const mpMeta = $("#mp-meta");
      const saveMp = async () => {
        const by = needBy(); if (!by) return;
        const sz = +sizeSel.value;
        if (!sz) { toast("לבחור כמה ב" + lbl("teamLabel"), true); return; }
        const sizeChanged = sz !== size;
        mpMeta.textContent = "שומר…"; mpMeta.className = "metric-t saving";
        const ok = await send("setManpower", { unitId: p.id, team: t, size: sz, present: Math.min(+presSel.value, sz), by });
        if (!ok) { mpMeta.textContent = "לא נשמר. לנסות שוב"; mpMeta.className = "metric-t failed"; return; }
        if (sizeChanged) { draw(); toast("נשמר"); return; }   // משנה את טווח הבחירה, אז מציירים מחדש
        mpMeta.textContent = "נשמר · עכשיו"; mpMeta.className = "metric-t saved";
      };
      sizeSel.addEventListener("change", () => {
        const sz = +sizeSel.value;
        if (sz && (!mp || +presSel.value > sz)) presSel.value = String(sz);
        saveMp();
      });
      presSel.addEventListener("change", saveMp);

      // עדכון מיידי במסך, שליחה אחרי שהלחיצות נרגעות (400ms), וניסיון חוזר כשאין קליטה
      const timers = {};
      const cur = mid => local[mid] != null ? local[mid] : certOf(p.id, t, mid);
      const setCert = (mid, n) => {
        const by = needBy(); if (!by) return;
        const max = size || MAX_TEAM;
        n = Math.max(0, Math.min(max, n));
        local[mid] = n;
        $(`.cert-sel[data-m="${mid}"]`).value = String(n);
        const mm = $(`[data-meta="${mid}"]`);
        mm.textContent = "שומר…"; mm.className = "metric-t saving";
        clearTimeout(timers[mid]);
        timers[mid] = setTimeout(async () => {
          const sent = local[mid];
          const ok = await send("setStatus", { unitId: p.id, team: t, metric: mid, s: sent, by });
          if (!ok) { mm.textContent = "לא נשמר. לנסות שוב"; mm.className = "metric-t failed"; return; }
          if (local[mid] === sent) { delete local[mid]; mm.textContent = "נשמר · עכשיו"; mm.className = "metric-t saved"; }
        }, 400);
      };
      $$(".cert-sel").forEach(sel => sel.addEventListener("change", () => setCert(sel.dataset.m, +sel.value)));
      $$(".step").forEach(b => b.addEventListener("click", () => setCert(b.dataset.m, cur(b.dataset.m) + +b.dataset.d)));

      const catSel = $("#inc-form [name=category]"), newCat = $("#inc-form .new-cat");
      catSel.addEventListener("change", () => { newCat.hidden = catSel.value !== "__new"; if (!newCat.hidden) $("input", newCat).focus(); });
      $("#inc-form").addEventListener("submit", async e => {
        e.preventDefault();
        const by = needBy(); if (!by) return;
        const f = new FormData(e.target);
        const when = f.get("when");
        let category = f.get("category");
        if (!category) { toast("לבחור סוג אירוע", true); return; }
        if (!f.get("severity")) { toast("לבחור חומרה", true); return; }
        if (category === "__new") {
          category = (f.get("newCategory") || "").trim();
          if (!category) { toast("לכתוב את סוג האירוע", true); return; }
          if (!STATE.config.categories.includes(category)) {
            if (!(await mutate("addCategory", { category }))) return;
          }
        }
        const incident = {
          unitId: p.id, team: t, category, severity: f.get("severity"),
          desc: f.get("desc").trim(), actions: f.get("actions").trim(), lesson: f.get("lesson").trim(), reporter: by
        };
        if (when) incident.t = new Date(when).toISOString();
        const ok = await mutate("addIncident", { incident });
        if (ok) { toast("הדיווח נשלח"); draw(); }
      });
      bindIncidentActions(draw);
    };
    draw();
  }

  function incidentList(list, withActions, showTeam = true) {
    if (!list.length) return `<p class="muted">אין תקריות.</p>`;
    return `<ul class="inc-list">${list.map(i => `
      <li class="inc ${i.status === "closed" ? "closed" : ""}">
        <div class="inc-top">
          <span class="sev-tag sev-${esc(i.severity)}">${sevOf(i.severity).name}</span>
          <b>${esc(i.category)}</b>
          <span class="muted">${esc(unitName(i.unitId))}${showTeam && i.team ? " · " + esc(i.team) : ""} · ${fmtT(i.t)}</span>
          <span class="inc-status">${i.status === "closed" ? "נסגר" : "פתוח"}</span>
        </div>
        ${i.desc ? `<p>${esc(i.desc)}</p>` : ""}
        ${i.actions ? `<p class="muted"><b>טיפול:</b> ${esc(i.actions)}</p>` : ""}
        ${i.lesson ? `<p class="muted"><b>לקח:</b> ${esc(i.lesson)}</p>` : ""}
        ${i.reporter ? `<p class="muted small">דיווח: ${esc(i.reporter)}</p>` : ""}
        ${withActions ? `<button class="btn btn-small" data-toggle="${esc(i.id)}">${i.status === "closed" ? "לפתוח מחדש" : "לסגור תקרית"}</button>` : ""}
      </li>`).join("")}</ul>`;
  }
  function bindIncidentActions(redraw) {
    $$("[data-toggle]").forEach(b => b.addEventListener("click", async () => {
      const it = STATE.incidents.find(x => x.id === b.dataset.toggle);
      if (!it) return;
      const ok = await mutate("updateIncident", { id: it.id, patch: { status: it.status === "closed" ? "open" : "closed" } });
      if (ok) redraw();
    }));
  }

  /* ---------- יומן תקריות ---------- */
  function renderIncidents() {
    let filter = { unit: "", sev: "", status: "" };
    const draw = () => {
      const list = STATE.incidents
        .filter(i => (!filter.unit || i.unitId === filter.unit) && (!filter.sev || i.severity === filter.sev) && (!filter.status || (i.status === "closed" ? "closed" : "open") === filter.status))
        .sort((a, b) => (b.t || "").localeCompare(a.t || ""));
      const byCat = {};
      STATE.incidents.forEach(i => { byCat[i.category] = (byCat[i.category] || 0) + 1; });
      $("#app").innerHTML = `
        <main class="wrap">
          <header class="page-head">
            <a class="back" href="#/hq">חזרה</a>
            <h1>יומן תקריות בטיחות</h1>
            <p class="muted">${STATE.incidents.length} תקריות בסך הכול</p>
          </header>
          <section class="card summary">
            <h2>סיכום</h2>
            <table class="sum-table">
              <thead><tr><th></th>${SEVERITIES.map(s => `<th>${s.name}</th>`).join("")}<th>סה״כ</th><th>פתוחות</th></tr></thead>
              <tbody>${STATE.config.units.map(p => {
                const pi = STATE.incidents.filter(i => i.unitId === p.id);
                return `<tr><th>${esc(p.name)}</th>${SEVERITIES.map(s => `<td>${pi.filter(i => i.severity === s.id).length || ""}</td>`).join("")}<td><b>${pi.length}</b></td><td>${pi.filter(i => i.status !== "closed").length || ""}</td></tr>`;
              }).join("")}</tbody>
            </table>
            ${Object.keys(byCat).length ? `<p class="muted">לפי סוג: ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, n]) => esc(c) + " " + n).join(" · ")}</p>` : ""}
          </section>
          <div class="filters">
            <select id="f-unit"><option value="">הכול</option>${STATE.config.units.map(p => `<option value="${esc(p.id)}" ${filter.unit === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
            <select id="f-sev"><option value="">כל החומרות</option>${SEVERITIES.map(s => `<option value="${s.id}" ${filter.sev === s.id ? "selected" : ""}>${s.name}</option>`).join("")}</select>
            <select id="f-status"><option value="">פתוחות וסגורות</option><option value="open" ${filter.status === "open" ? "selected" : ""}>פתוחות</option><option value="closed" ${filter.status === "closed" ? "selected" : ""}>סגורות</option></select>
            <button class="btn" id="csv">ייצוא ל-Excel</button>
          </div>
          ${incidentList(list, true, false)}
        </main>`;
      $("#f-unit").onchange = e => { filter.unit = e.target.value; draw(); };
      $("#f-sev").onchange = e => { filter.sev = e.target.value; draw(); };
      $("#f-status").onchange = e => { filter.status = e.target.value; draw(); };
      $("#csv").onclick = () => exportCSV(list);
      bindIncidentActions(draw);
    };
    draw();
  }

  function exportCSV(list) {
    const rows = [["תאריך", lbl("unitLabel"), lbl("teamLabel"), "סוג", "חומרה", "תיאור", "טיפול", "לקח", "מדווח", "סטטוס"]];
    list.forEach(i => rows.push([fmtT(i.t), unitName(i.unitId), i.team, i.category, sevOf(i.severity).name, i.desc, i.actions, i.lesson, i.reporter, i.status === "closed" ? "נסגר" : "פתוח"]));
    const csv = "﻿" + rows.map(r => r.map(c => '"' + String(c || "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "incidents_" + ddmm(new Date()).replace(".", "-") + ".csv";
    a.click();
  }

  /* ---------- הגדרות ---------- */
  function renderSettings() {
    const c = JSON.parse(JSON.stringify(STATE.config));
    $("#app").innerHTML = `
      <main class="wrap">
        <header class="page-head">
          <a class="back" href="#/hq">חזרה</a>
          <h1>הגדרות</h1>
        </header>
        <section class="card">
          <h2>שמות ותצוגה</h2>
          <div class="form-grid">
            <label class="field"><span>כותרת המסך</span><input id="s-title" value="${esc(c.title)}"></label>
            <label class="field"><span>שם הארגון (לא חובה)</span><input id="s-org" value="${esc(c.org)}"></label>
            <label class="field"><span>כינוי ליחידה</span><input id="s-ul" value="${esc(c.unitLabel)}"></label>
            <label class="field"><span>כינוי לקבוצה</span><input id="s-tl" value="${esc(c.teamLabel)}"></label>
            <label class="field"><span>שם הכניסה הראשית</span><input id="s-hq" value="${esc(c.hqLabel)}"></label>
          </div>
          <label class="field"><span>נושאים למעקב: שורה לכל נושא, ואם רוצים קיצור למסך: שם | קיצור</span>
            <textarea id="s-metrics" rows="3">${esc(c.metrics.map(m => m.name + (m.short && m.short !== m.name ? " | " + m.short : "")).join("\n"))}</textarea></label>
          <label class="field"><span>סוגי תקריות, מופרדים בפסיקים</span>
            <input id="s-cats" value="${esc(c.categories.join(", "))}"></label>
          <label class="field"><span>יחידות וקבוצות: שורה לכל יחידה, שם היחידה, נקודתיים, ואז הקבוצות מופרדות בפסיקים</span>
            <textarea id="s-units" rows="6">${esc(c.units.map(p => p.name + ": " + p.teams.join(", ")).join("\n"))}</textarea></label>
          <button class="btn btn-primary" id="s-save">לשמור</button>
        </section>
        <section class="card">
          <h2>קוד גישה</h2>
          <p class="muted">אם הוגדר קוד בשרת, מזינים אותו פעם אחת בכל מכשיר.</p>
          <label class="field"><span>קוד</span><input id="s-code" type="password" value="${esc(getEditCode())}" autocomplete="off"></label>
          <button class="btn" id="s-code-save">לשמור במכשיר הזה</button>
        </section>
        <section class="card">
          <h2>קוד הנהלה</h2>
          <p class="muted">אם הוגדר בשרת קוד הנהלה, צריך אותו כדי לשמור את ההגדרות במסך הזה. מפק״צים לא צריכים אותו.</p>
          <label class="field"><span>קוד הנהלה</span><input id="s-admin" type="password" value="${esc(getAdminCode())}" autocomplete="off"></label>
          <button class="btn" id="s-admin-save">לשמור במכשיר הזה</button>
        </section>
        <section class="card">
          <h2>חיבור</h2>
          <p class="muted">${DEMO ? "מצב הדגמה. הנתונים נשמרים רק בדפדפן הזה." : "מחובר לשרת Apps Script."}</p>
          ${DEMO ? `<button class="btn" id="s-reset">לאפס נתוני הדגמה</button>` : ""}
        </section>
      </main>`;
    $("#s-save").onclick = async () => {
      const letters = "abcdefghijklmnopqrstuvwxyz";
      const units = $("#s-units").value.split("\n").map(l => l.trim()).filter(Boolean).map((l, idx) => {
        const cut = l.search(/[:：]/);
        const name = (cut < 0 ? l : l.slice(0, cut)).trim();
        const rest = cut < 0 ? "" : l.slice(cut + 1);
        const old = c.units.find(p => p.name === name) || c.units[idx];
        return { id: old ? old.id : (letters[idx] || "u" + idx), name, teams: rest.split(",").map(t => t.trim()).filter(Boolean) };
      }).filter(p => p.name && p.teams.length);
      const metrics = $("#s-metrics").value.split("\n").map(l => l.trim()).filter(Boolean).map((l, idx) => {
        const [name, short] = l.split("|").map(x => x.trim());
        return { id: "m" + (idx + 1), name, short: short || name };
      });
      const categories = $("#s-cats").value.split(",").map(x => x.trim()).filter(Boolean);
      if (!units.length) { toast("לא זוהו יחידות", true); return; }
      if (!metrics.length) { toast("צריך לפחות נושא אחד", true); return; }
      const config = {
        title: $("#s-title").value.trim() || DEFAULT_CONFIG.title,
        org: $("#s-org").value.trim(),
        unitLabel: $("#s-ul").value.trim() || DEFAULT_CONFIG.unitLabel,
        teamLabel: $("#s-tl").value.trim() || DEFAULT_CONFIG.teamLabel,
        hqLabel: $("#s-hq").value.trim() || DEFAULT_CONFIG.hqLabel,
        metrics, categories, units
      };
      const ok = await mutate("setConfig", { config });
      if (ok) toast("נשמר");
    };
    $("#s-admin-save").onclick = () => { setLocal("statusboard_admin", $("#s-admin").value); toast("נשמר במכשיר"); };
    $("#s-code-save").onclick = () => { setLocal("statusboard_code", $("#s-code").value); toast("נשמר במכשיר"); };
    const r = $("#s-reset");
    if (r) r.onclick = () => { if (confirm("למחוק את כל נתוני ההדגמה בדפדפן הזה?")) { localStorage.removeItem(LS_KEY); route(); toast("אופס"); } };
  }

  route();
})();
