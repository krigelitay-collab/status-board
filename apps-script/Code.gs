/**
 * לוח מצב: שרת Apps Script על גיליון Google.
 * לשונית "סטטוסים", "תקריות" ו"הגדרות" נוצרות לבד בהרצה הראשונה.
 * קוד גישה (מומלץ): Script Properties → ACCESS_CODE. כשמוגדר, צריך אותו גם לצפייה וגם לעדכון.
 */

const SHEET_STATUS = "סטטוסים";
const SHEET_INC = "תקריות";
const SHEET_CFG = "הגדרות";
const SHEET_MP = "נוכחות";
const INC_COLS = ["id", "t", "unitId", "team", "category", "severity", "desc", "actions", "lesson", "reporter", "status", "updated", "closedAt"];
const HIST_COLS = ["t", "unitId", "team", "metric", "s", "by"];

function doGet(e) {
  if (accessCode_()) return json_({ error: "auth" });
  return json_(readState_());
}

function adminCode_() {
  return PropertiesService.getScriptProperties().getProperty("ADMIN_CODE") || "";
}

function accessCode_() {
  return PropertiesService.getScriptProperties().getProperty("ACCESS_CODE") || "";
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ error: "בקשה לא תקינה" }); }

  const code = accessCode_();
  // הגדרה ראשונה: כשעדיין אין קוד, הבקשה הראשונה עם init קובעת אותו
  if (!code && body.action === "init" && body.code) {
    PropertiesService.getScriptProperties().setProperty("ACCESS_CODE", String(body.code));
    return json_({ ok: true });
  }
  if (code && String(body.code || "") !== code) return json_({ error: "auth" });
  // קוד הנהלה (לא חובה): כשמוגדר ב-ADMIN_CODE, נדרש לשמירת הגדרות
  const admin = adminCode_();
  if (!admin && body.action === "initAdmin" && body.admin) {
    PropertiesService.getScriptProperties().setProperty("ADMIN_CODE", String(body.admin));
    return json_({ ok: true });
  }
  if (admin && body.action === "setConfig" && String(body.admin || "") !== admin) return json_({ error: "admin" });
  if (body.action === "state") return json_(readState_());

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const p = body.payload || {};
    const now = new Date().toISOString();
    if (body.action === "setStatus") setStatus_(p, now);
    else if (body.action === "setManpower") setManpower_(p, now);
    else if (body.action === "addIncident") addIncident_(p.incident || {}, now);
    else if (body.action === "updateIncident") updateIncident_(p.id, p.patch || {}, now);
    else if (body.action === "setConfig") setConfig_(p.config);
    else if (body.action === "addCategory") addCategory_(p.category);
    else return json_({ error: "פעולה לא מוכרת" });
  } finally {
    lock.releaseLock();
  }
  return json_(readState_());
}

/* ---------- קריאה ---------- */
function readState_() {
  const statuses = {};
  sheet_(SHEET_STATUS, ["key", "s", "note", "by", "t"]).getDataRange().getValues().slice(1).forEach(r => {
    if (r[0]) statuses[r[0]] = { s: r[1], note: r[2], by: r[3], t: r[4] instanceof Date ? r[4].toISOString() : r[4] };
  });
  const incidents = sheet_(SHEET_INC, INC_COLS).getDataRange().getValues().slice(1)
    .filter(r => r[0])
    .map(r => { const o = {}; INC_COLS.forEach((c, i) => { o[c] = r[i] instanceof Date ? r[i].toISOString() : r[i]; }); return o; });
  const cfgCell = sheet_(SHEET_CFG, ["config"]).getRange(2, 1).getValue();
  let config = null;
  try { config = cfgCell ? JSON.parse(cfgCell) : null; } catch (err) { config = null; }
  const manpower = {};
  sheet_(SHEET_MP, ["key", "size", "present", "by", "t"]).getDataRange().getValues().slice(1).forEach(r => {
    if (r[0]) manpower[r[0]] = { size: Number(r[1]) || 0, present: Number(r[2]) || 0, by: r[3], t: r[4] instanceof Date ? r[4].toISOString() : r[4] };
  });
  return { config, statuses, incidents, manpower };
}

/* ---------- כתיבה ---------- */
function setStatus_(p, now) {
  const sh = sheet_(SHEET_STATUS, ["key", "s", "note", "by", "t"]);
  const k = [p.unitId, p.team, p.metric].join("|");
  const keys = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => r[0]);
  const row = [k, p.s, p.note || "", p.by || "", now];
  const idx = keys.indexOf(k);
  if (idx > 0) sh.getRange(idx + 1, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  log_(p, now);
}

function setManpower_(p, now) {
  const sh = sheet_(SHEET_MP, ["key", "size", "present", "by", "t"]);
  const k = [p.unitId, p.team].join("|");
  const size = Math.max(0, Math.min(15, Number(p.size) || 0));
  const present = Math.max(0, Math.min(size, Number(p.present) || 0));
  const keys = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => r[0]);
  const row = [k, size, present, p.by || "", now];
  const idx = keys.indexOf(k);
  if (idx > 0) sh.getRange(idx + 1, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  log_({ unitId: p.unitId, team: p.team, metric: "נוכחות", s: present + "/" + size, by: p.by }, now);
}

function addCategory_(category) {
  category = String(category || "").trim();
  if (!category) return;
  const cell = sheet_(SHEET_CFG, ["config"]).getRange(2, 1);
  let config = null;
  try { config = JSON.parse(cell.getValue()); } catch (err) { return; }
  if (!config) return;
  config.categories = config.categories || [];
  if (config.categories.indexOf(category) < 0) { config.categories.push(category); cell.setValue(JSON.stringify(config)); }
}

function addIncident_(inc, now) {
  const sh = sheet_(SHEET_INC, INC_COLS);
  inc.id = "i" + Date.now().toString(36);
  inc.t = inc.t || now;
  inc.status = "open";
  inc.updated = now;
  sh.appendRow(INC_COLS.map(c => inc[c] == null ? "" : String(inc[c])));
}

function updateIncident_(id, patch, now) {
  const sh = sheet_(SHEET_INC, INC_COLS);
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => r[0]);
  const idx = ids.indexOf(id);
  if (idx < 1) return;
  patch.updated = now;
  if (patch.status === "closed") patch.closedAt = now;
  else if (patch.status === "open") patch.closedAt = "";
  Object.keys(patch).forEach(k => {
    const col = INC_COLS.indexOf(k);
    if (col > 0) sh.getRange(idx + 1, col + 1).setValue(String(patch[k]));
  });
}

function setConfig_(config) {
  if (!config || !config.units) return;
  sheet_(SHEET_CFG, ["config"]).getRange(2, 1).setValue(JSON.stringify(config));
}

/** היסטוריה: כל שינוי סטטוס נרשם, כדי שאפשר יהיה לשחזר מי עדכן מה ומתי */
function log_(p, now) {
  sheet_("היסטוריה", HIST_COLS).appendRow([now, p.unitId, p.team, p.metric, p.s, p.by || ""]);
}

/* ---------- עזרים ---------- */
function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.setRightToLeft(true);
  } else if (sh.getLastColumn() < headers.length) {
    // עמודה חדשה שנוספה לקוד (למשל closedAt): משלימים את הכותרת
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** להרצה פעם אחת מהעורך: מאשר הרשאות ויוצר את הלשוניות */
function authorize() {
  readState_();
}
