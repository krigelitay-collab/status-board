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
    metrics: [
      { id: "m1", name: "משימה א׳", short: "משימה א׳" },
      { id: "m2", name: "משימה ב׳", short: "משימה ב׳" },
      { id: "m3", name: "משימה ג׳", short: "משימה ג׳" }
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
        if (it) Object.assign(it, payload.patch, { updated: now });
      } else if (action === "setConfig") {
        db.config = payload.config;
      }
      demoStore.write(db);
      return db;
    }
    // text/plain כדי לא להפעיל preflight מול Apps Script. הקוד נשלח בגוף הבקשה, לא בכתובת.
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, payload, code: getEditCode() })
    });
    const data = await res.json();
    if (data.error === "auth") { const e = new Error("קוד גישה שגוי"); e.auth = true; throw e; }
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

  function unitStats(p) {
    const st = STATE.statuses;
    const per = {};
    let last = null;
    M().forEach(m => {
      let done = 0, doing = 0, total = 0;
      p.teams.forEach(t => {
        const v = st[key(p.id, t, m.id)];
        const s = v ? v.s : "todo";
        if (v && (!last || v.t > last)) last = v.t;
        if (s === "skip") return;
        total++;
        if (s === "done") done++;
        if (s === "doing") doing++;
      });
      per[m.id] = { done, doing, total };
    });
    return { per, last };
  }

  function totalStats() {
    const per = {};
    M().forEach(m => { per[m.id] = { done: 0, doing: 0, total: 0 }; });
    STATE.config.units.forEach(p => {
      const s = unitStats(p).per;
      M().forEach(m => {
        per[m.id].done += s[m.id].done;
        per[m.id].doing += s[m.id].doing;
        per[m.id].total += s[m.id].total;
      });
    });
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

  async function route() {
    clearTimers();
    document.body.className = "";
    const h = location.hash.replace(/^#\/?/, "");
    const [page, arg] = h.split("/");
    try {
      await refresh();
    } catch (e) {
      if (e.auth) return renderGate();
      $("#app").innerHTML = `<main class="wrap"><h1>אין חיבור לשרת</h1><p class="muted">${esc(e.message)}</p><button class="btn" onclick="location.reload()">לנסות שוב</button></main>`;
      return;
    }
    if (page === "tv") return renderTV();
    if (page === "unit" && arg) return renderUnit(decodeURIComponent(arg));
    if (page === "incidents") return renderIncidents();
    if (page === "settings") return renderSettings();
    renderHome();
  }
  window.addEventListener("hashchange", route);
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
        <a class="tile tile-tv" href="#/tv">
          <span class="tile-title">מסך מרכזי</span>
          <span class="tile-sub">לטלוויזיה. מתרענן לבד כל ${CFG.REFRESH_SECONDS || 20} שניות</span>
        </a>
        <h2 class="section-h">עדכון מהשטח</h2>
        <div class="tile-row">
          ${c.units.map(p => `<a class="tile tile-unit" href="#/unit/${encodeURIComponent(p.id)}">${esc(p.name)}</a>`).join("")}
        </div>
        <nav class="home-links">
          <a href="#/incidents">יומן תקריות בטיחות</a>
          <a href="#/settings">הגדרות</a>
        </nav>
        ${DEMO ? `<p class="demo-note">מצב הדגמה: הנתונים נשמרים רק בדפדפן הזה. לחיבור כל המכשירים צריך לפרוס את השרת (הוראות ב-README).</p>` : ""}
      </main>`;
  }

  /* ---------- מסך טלוויזיה ---------- */
  function renderTV() {
    document.body.className = "tv";
    $("#app").innerHTML = `<div class="tv-root" id="tv"></div>`;
    drawTV();
    timers.push(setInterval(() => { const el = $("#tv-clock"); if (el) el.textContent = hhmm(new Date()); }, 1000 * 10));
    timers.push(setInterval(async () => {
      try { await refresh(); drawTV(); } catch (e) { const el = $("#tv-sync"); if (el) el.classList.add("bad"); }
    }, (CFG.REFRESH_SECONDS || 20) * 1000));
  }

  function shortTeam(t) {
    const p = lbl("teamLabel");
    return t.indexOf(p) === 0 ? t.slice(p.length).trim() || t : t;
  }

  function bar(done, doing, total) {
    const pd = total ? (done / total) * 100 : 0;
    const pg = total ? (doing / total) * 100 : 0;
    return `<span class="bar"><span class="bar-done" style="inline-size:${pd}%"></span><span class="bar-doing" style="inline-size:${pg}%"></span></span>`;
  }

  function drawTV() {
    const root = $("#tv");
    if (!root) return;
    const c = STATE.config;
    const now = new Date();
    const tot = totalStats();
    const inc = STATE.incidents.slice().sort((a, b) => (b.t || "").localeCompare(a.t || ""));
    const open = inc.filter(i => i.status !== "closed");
    const today = inc.filter(i => isToday(i.t));
    const severeOpen = open.filter(i => i.severity === "severe");
    const stale = CFG.STALE_MINUTES || 90;
    const dayName = now.toLocaleDateString("he-IL", { weekday: "long" });

    const sevCounts = SEVERITIES.map(s => ({ s, n: today.filter(i => i.severity === s.id).length }));
    const maxSev = Math.max(1, ...sevCounts.map(x => x.n));

    root.innerHTML = `
      ${severeOpen.length ? `<div class="tv-alert">אירוע בטיחות חמור פתוח: ${severeOpen.map(i => esc(unitName(i.unitId)) + (i.team ? " · " + esc(i.team) : "") + " · " + esc(i.category)).join(" | ")}</div>` : ""}
      <header class="tv-head">
        <div class="tv-title">
          ${c.org ? `<span class="tv-bat">${esc(c.org)}</span>` : ""}
          <span class="tv-name">${esc(lbl("title"))}</span>
        </div>
        <div class="tv-metrics" style="--n:${M().length + 1}">
          ${M().map(m => {
            const b = tot[m.id];
            const pct = b.total ? Math.round((b.done / b.total) * 100) : 0;
            return `<div class="tv-kpi"><span class="kpi-label">${esc(m.name)}</span><span class="kpi-num"><bdi>${pct}%</bdi></span><span class="kpi-sub"><bdi>${b.done}/${b.total}</bdi></span>${bar(b.done, b.doing, b.total)}</div>`;
          }).join("")}
          ${(() => { const mp = totalMp(); return `<div class="tv-kpi kpi-mp"><span class="kpi-label">נוכחים</span><span class="kpi-num"><bdi>${mp.any ? mp.present : "–"}</bdi></span><span class="kpi-sub">${mp.any ? `מתוך <bdi>${mp.size}</bdi>` : "לא עודכן"}</span>${bar(mp.present, 0, mp.size)}</div>`; })()}
        </div>
        <div class="tv-time">
          <span id="tv-clock" class="tv-clock">${hhmm(now)}</span>
          <span class="tv-date">יום ${esc(dayName.replace("יום ", ""))} · ${ddmm(now)}</span>
          <span id="tv-sync" class="tv-sync">${DEMO ? "הדגמה · " : ""}עודכן ${hhmm(STATE.fetchedAt)}</span>
        </div>
      </header>

      <section class="tv-units" style="--cols:${c.units.length}">
        ${c.units.map(p => {
          const ps = unitStats(p);
          const isStale = minsAgo(ps.last) > stale;
          const pOpen = open.filter(i => i.unitId === p.id).length;
          return `
          <article class="tv-unit">
            <header class="tvu-head">
              <h2>${esc(p.name)}</h2>
              <span class="tvu-upd ${isStale ? "stale" : ""}">${ago(ps.last)}</span>
            </header>
            ${(() => { const mp = unitMp(p); return `<div class="tvu-mp">נוכחים <b><bdi>${mp.any ? mp.present + "/" + mp.size : "–"}</bdi></b></div>`; })()}
            <div class="tvu-sum" style="--n:${M().length}">
              ${M().map(m => { const s = ps.per[m.id]; return `<div class="tvu-sum-cell"><span>${esc(m.short)}</span><b><bdi>${s.done}/${s.total}</bdi></b>${bar(s.done, s.doing, s.total)}</div>`; }).join("")}
            </div>
            <table class="tvu-grid">
              <thead><tr><th>${esc(lbl("teamLabel"))}</th>${M().map(m => `<th>${esc(m.short)}</th>`).join("")}</tr></thead>
              <tbody>
                ${p.teams.map(t => `<tr><th>${esc(shortTeam(t))}${(() => { const v = mpOf(p.id, t); return v ? `<small><bdi>${v.present}/${v.size}</bdi></small>` : ""; })()}</th>${M().map(m => {
                  const v = STATE.statuses[key(p.id, t, m.id)];
                  const s = stateOf(v ? v.s : "todo");
                  return `<td><span class="pill ${s.cls}">${s.name}</span></td>`;
                }).join("")}</tr>`).join("")}
              </tbody>
            </table>
            ${pOpen ? `<footer class="tvu-inc">${pOpen} תקריות פתוחות</footer>` : ""}
          </article>`;
        }).join("")}
      </section>

      <aside class="tv-safety">
        <div class="saf-head">
          <h2>בטיחות</h2>
          <div class="saf-kpis">
            <div><b>${today.length}</b><span>היום</span></div>
            <div><b class="${open.length ? "warn" : ""}">${open.length}</b><span>פתוחות</span></div>
            <div><b>${inc.length}</b><span>מתחילת המחזור</span></div>
          </div>
        </div>
        <div class="saf-sev">
          ${sevCounts.map(x => `<div class="sev-row sev-${x.s.id}"><span>${x.s.name}</span><span class="sev-bar"><span style="inline-size:${(x.n / maxSev) * 100}%"></span></span><b>${x.n}</b></div>`).join("")}
        </div>
        <ol class="saf-list">
          ${inc.slice(0, 3).map(i => `
            <li class="${i.status === "closed" ? "closed" : ""}">
              <span class="dot sev-${esc(i.severity)}"></span>
              <span class="saf-where">${esc(unitName(i.unitId))}${i.team ? " · " + esc(i.team) : ""}</span>
              <span class="saf-what">${esc(i.category)}${i.desc ? ": " + esc(i.desc) : ""}</span>
              <span class="saf-t">${fmtT(i.t)}${i.status === "closed" ? " · נסגר" : ""}</span>
            </li>`).join("") || `<li class="empty">לא דווחו תקריות</li>`}
        </ol>
      </aside>`;
  }

  /* ---------- עדכון מהשטח ---------- */
  function renderUnit(id) {
    const p = STATE.config.units.find(x => x.id === id);
    if (!p) { location.hash = ""; return; }
    const draw = () => {
      const ps = unitStats(p);
      const myInc = STATE.incidents.filter(i => i.unitId === p.id).sort((a, b) => (b.t || "").localeCompare(a.t || ""));
      $("#app").innerHTML = `
        <main class="wrap unit">
          <header class="page-head">
            <a class="back" href="#/">חזרה</a>
            <h1>${esc(p.name)}</h1>
            <p class="muted">עדכון אחרון: ${ago(ps.last)}</p>
          </header>

          <label class="field name-field">
            <span>מי מעדכן</span>
            <input id="by" type="text" placeholder="שם ותפקיד" value="${esc(getName())}" autocomplete="name">
          </label>

          <section class="teams">
            ${p.teams.map(t => `
              <article class="team-card">
                <h2>${esc(t)}</h2>
                ${(() => {
                  const v = mpOf(p.id, t);
                  const size = v ? +v.size : 0, present = v ? Math.min(+v.present, size) : 0;
                  const opts = (from, to, cur) => Array.from({ length: to - from + 1 }, (_, i) => from + i).map(n => `<option ${n === cur ? "selected" : ""}>${n}</option>`).join("");
                  return `
                  <div class="mp" data-team="${esc(t)}">
                    <label><span>בקבוצה</span><select class="mp-size"><option value="0" ${!v ? "selected" : ""}>–</option>${opts(1, MAX_TEAM, size)}</select></label>
                    <label><span>נוכחים</span><select class="mp-present">${opts(0, size || MAX_TEAM, present)}</select></label>
                    ${v ? `<span class="metric-t">${ago(v.t)}${v.by ? " · " + esc(v.by) : ""}</span>` : ""}
                  </div>`;
                })()}
                ${M().map(m => {
                  const v = STATE.statuses[key(p.id, t, m.id)];
                  const cur = v ? v.s : "todo";
                  return `
                  <div class="metric">
                    <div class="metric-top"><span class="metric-name">${esc(m.name)}</span>${v ? `<span class="metric-t">${ago(v.t)}${v.by ? " · " + esc(v.by) : ""}</span>` : ""}</div>
                    <div class="seg" role="radiogroup" aria-label="${esc(t)} ${esc(m.name)}">
                      ${STATES.map(s => `<button type="button" role="radio" aria-checked="${s.id === cur}" class="seg-btn ${s.cls} ${s.id === cur ? "on" : ""}" data-team="${esc(t)}" data-metric="${m.id}" data-s="${s.id}">${s.name}</button>`).join("")}
                    </div>
                  </div>`;
                }).join("")}
              </article>`).join("")}
          </section>

          <section class="card incident-form">
            <h2>דיווח תקרית בטיחות</h2>
            <form id="inc-form">
              <div class="form-grid">
                <label class="field"><span>${esc(lbl("teamLabel"))}</span>
                  <select name="team"><option value="">כולם</option>${p.teams.map(t => `<option>${esc(t)}</option>`).join("")}</select></label>
                <label class="field"><span>סוג</span>
                  <select name="category" required>${STATE.config.categories.map(c => `<option>${esc(c)}</option>`).join("")}<option value="__new">+ סוג חדש</option></select></label>
                <label class="field"><span>חומרה</span>
                  <select name="severity" required>${SEVERITIES.map(s => `<option value="${s.id}">${s.name}</option>`).join("")}</select></label>
                <label class="field"><span>מתי</span>
                  <input name="when" type="datetime-local"></label>
              </div>
              <label class="field new-cat" hidden><span>סוג האירוע החדש</span><input name="newCategory" type="text" placeholder="למשל: עקיצה, החלקה"></label>
              <label class="field"><span>מה קרה</span><textarea name="desc" rows="3" required placeholder="תיאור קצר: מה, איפה, מי היה מעורב"></textarea></label>
              <label class="field"><span>מה נעשה</span><textarea name="actions" rows="2" placeholder="טיפול מיידי, פינוי, דיווח לגורמים"></textarea></label>
              <label class="field"><span>לקח</span><textarea name="lesson" rows="2" placeholder="מה משנים כדי שזה לא יחזור"></textarea></label>
              <button class="btn btn-primary" type="submit">לשלוח דיווח</button>
            </form>
          </section>

          <section class="card">
            <h2>תקריות</h2>
            ${incidentList(myInc, true)}
          </section>
        </main>`;

      $("#by").addEventListener("change", e => setLocal("statusboard_name", e.target.value.trim()));
      $$(".seg-btn").forEach(b => b.addEventListener("click", async () => {
        const by = $("#by").value.trim();
        if (!by) { toast("למלא קודם מי מעדכן", true); $("#by").focus(); return; }
        setLocal("statusboard_name", by);
        const group = b.parentElement;
        $$(".seg-btn", group).forEach(x => { x.classList.remove("on"); x.setAttribute("aria-checked", "false"); });
        b.classList.add("on"); b.setAttribute("aria-checked", "true");
        const ok = await mutate("setStatus", { unitId: p.id, team: b.dataset.team, metric: b.dataset.metric, s: b.dataset.s, by });
        if (ok) { toast("נשמר"); draw(); }
      }));
      $$(".mp").forEach(box => {
        const sizeSel = $(".mp-size", box), presSel = $(".mp-present", box);
        const save = async () => {
          const by = $("#by").value.trim();
          if (!by) { toast("למלא קודם מי מעדכן", true); $("#by").focus(); return; }
          setLocal("statusboard_name", by);
          const size = +sizeSel.value;
          if (!size) { toast("לבחור קודם כמה בקבוצה", true); return; }
          const present = Math.min(+presSel.value, size);
          const ok = await mutate("setManpower", { unitId: p.id, team: box.dataset.team, size, present, by });
          if (ok) { toast("נשמר"); draw(); }
        };
        sizeSel.addEventListener("change", () => {
          const size = +sizeSel.value;
          if (size && (!mpOf(p.id, box.dataset.team) || +presSel.value > size)) presSel.value = String(size);
          save();
        });
        presSel.addEventListener("change", save);
      });
      const catSel = $("#inc-form [name=category]"), newCat = $("#inc-form .new-cat");
      catSel.addEventListener("change", () => { newCat.hidden = catSel.value !== "__new"; if (!newCat.hidden) $("input", newCat).focus(); });
      $("#inc-form").addEventListener("submit", async e => {
        e.preventDefault();
        const by = $("#by").value.trim();
        if (!by) { toast("למלא קודם מי מעדכן", true); $("#by").focus(); return; }
        const f = new FormData(e.target);
        const when = f.get("when");
        let category = f.get("category");
        if (category === "__new") {
          category = (f.get("newCategory") || "").trim();
          if (!category) { toast("לכתוב את סוג האירוע", true); return; }
          if (!STATE.config.categories.includes(category)) {
            const cfg = Object.assign({}, STATE.config, { categories: STATE.config.categories.concat(category) });
            if (!(await mutate("setConfig", { config: cfg }))) return;
          }
        }
        const incident = {
          unitId: p.id, team: f.get("team"), category, severity: f.get("severity"),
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

  function incidentList(list, withActions) {
    if (!list.length) return `<p class="muted">אין תקריות.</p>`;
    return `<ul class="inc-list">${list.map(i => `
      <li class="inc ${i.status === "closed" ? "closed" : ""}">
        <div class="inc-top">
          <span class="sev-tag sev-${esc(i.severity)}">${sevOf(i.severity).name}</span>
          <b>${esc(i.category)}</b>
          <span class="muted">${esc(unitName(i.unitId))}${i.team ? " · " + esc(i.team) : ""} · ${fmtT(i.t)}</span>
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
            <a class="back" href="#/">חזרה</a>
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
          ${incidentList(list, true)}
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
          <a class="back" href="#/">חזרה</a>
          <h1>הגדרות</h1>
        </header>
        <section class="card">
          <h2>שמות ותצוגה</h2>
          <div class="form-grid">
            <label class="field"><span>כותרת המסך</span><input id="s-title" value="${esc(c.title)}"></label>
            <label class="field"><span>שם הארגון (לא חובה)</span><input id="s-org" value="${esc(c.org)}"></label>
            <label class="field"><span>כינוי ליחידה</span><input id="s-ul" value="${esc(c.unitLabel)}"></label>
            <label class="field"><span>כינוי לקבוצה</span><input id="s-tl" value="${esc(c.teamLabel)}"></label>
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
        metrics, categories, units
      };
      const ok = await mutate("setConfig", { config });
      if (ok) toast("נשמר");
    };
    $("#s-code-save").onclick = () => { setLocal("statusboard_code", $("#s-code").value); toast("נשמר במכשיר"); };
    const r = $("#s-reset");
    if (r) r.onclick = () => { if (confirm("למחוק את כל נתוני ההדגמה בדפדפן הזה?")) { localStorage.removeItem(LS_KEY); route(); toast("אופס"); } };
  }

  route();
})();
