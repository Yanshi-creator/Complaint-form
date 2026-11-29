/**
 * RAMA ELECTRONICS: AUTO-ASSIGN + ASSIGN FROM THE ADMIN APP
 * ---------------------------------------------------------
 * 1. Every minute it fills the technician for new OPEN complaints, picking the best person by:
 *      - Same customer (same phone) complained before  -> the technician who went last time
 *      - Same pincode / same area                        -> whoever usually covers it (last 30 days count double)
 *      - Same brand                                      -> a small bonus for whoever usually fixes that brand
 *      - Workload                                        -> busy technicians get fewer new jobs, and nobody gets
 *                                                           more than AA_MAX_OPEN open jobs if someone else is free
 *      - Nobody has covered that area yet                -> the least busy technician (or blank, see AA_FILL_NEW_AREAS)
 *    Technicians marked "away today" in the admin app get no new jobs, and jobs this script gave them
 *    that haven't been started move to someone else.
 * 2. Lets the admin app assign, reassign, run auto-assign and mark people away (the buttons in admin.html).
 * 3. Keeps the team: technician logins, passwords, who is active, and the quick-note buttons.
 *    Admin manages all of it from "Manage team" in admin.html. The first time it runs it starts with
 *    the logins you already use (santosh, rakesh, ajay and admin, same passwords).
 *
 * It never changes a technician that a person typed into the sheet or picked in the admin app,
 * except when the admin reassigns it. Every cell it fills gets a note saying why.
 *
 * This is its OWN project. It doesn't touch your existing complaint script.
 * SETUP (one time, about 5 minutes):
 *   1. Open your complaints Google Sheet. Copy its ID from the address bar: the long part between /d/ and /edit.
 *   2. Go to script.google.com -> New project. Name it "Rama auto-assign". Delete what's there, paste this whole file.
 *   3. Paste the sheet ID into AA_SHEET_ID below. Save.
 *   4. At the top, pick "setupAutoAssign" and click Run. Allow the permissions. The log shows which columns it found.
 *   5. Deploy -> New deployment -> type "Web app". Execute as: Me. Who has access: Anyone. Deploy.
 *      Copy the Web app URL and send it to Claude (or paste it into admin.html as ASSIGN_URL).
 *   If you had installed an older "auto-assign" file inside the sheet's own script, delete that file
 *   (or run removeAutoAssign there) so the two don't both run.
 *
 * To switch auto-assign off: pick "removeAutoAssign" and click Run.
 */

var AA_SHEET_ID = 'PASTE_YOUR_SHEET_ID_HERE';
var AA_KEY = 'rama-7Kq2-assign';                 // must match ASSIGN_KEY in admin.html
// Starting team, used only the very first time. After that, change it from "Manage team" in the admin app.
var AA_DEFAULT_TEAM = {
  admins: [{ id: 'admin', pass: 'admin123', name: 'Admin' }],
  techs: [
    { id: 'santosh', pass: '1234', name: 'SANTOSH', active: true },
    { id: 'rakesh', pass: '1234', name: 'RAKESH', active: true },
    { id: 'ajay', pass: '1234', name: 'AJAY', active: true },
  ],
  faults: ['Not working', 'No sound', 'No bass', 'Woofer not working', 'Wire problem', 'Switch problem', 'Swing problem'],
  outcomes: ['Repaired on site', 'Part required', 'Customer not available', 'Taken to workshop', 'Installed', 'Under warranty', 'Customer refused'],
};
var AA_MAX_OPEN = 8;            // try not to give anyone more open jobs than this
var AA_FILL_NEW_AREAS = true;   // new area nobody has covered: give it to the least busy technician
var AA_MOVE_AWAY_JOBS = true;   // move unstarted auto-assigned jobs off someone who is away today

// Header names it looks for (matching ignores capitals, spaces and symbols).
var AA_HEADERS = {
  tech:    ['tech', 'technician', 'assigned', 'assignedto', 'techname'],
  area:    ['area', 'location', 'arealocation'],
  phone:   ['phone', 'phonenumber', 'mobile', 'contact', 'mobilenumber'],
  status:  ['status'],
  date:    ['date', 'timestamp', 'time', 'createdat'],
  id:      ['complaintno', 'complaintnumber', 'complaintid', 'rmano', 'rmanumber', 'rma', 'ticketno', 'id'],
  pincode: ['pincode', 'pin', 'zip', 'zipcode', 'postalcode'],
  brand:   ['brand', 'company', 'make'],
  remarks: ['remarks', 'remark', 'technotes', 'notes'],
};

/* ---------------- setup ---------------- */
function setupAutoAssign() {
  removeAutoAssign();
  ScriptApp.newTrigger('autoAssignNow').timeBased().everyMinutes(1).create();
  var found = aaFindSheet_();
  if (!found) { Logger.log('Could not find a sheet with Tech and Area columns. Check AA_SHEET_ID and the header names.'); return; }
  Logger.log('Using sheet "' + found.sheet.getName() + '". Columns found: ' + JSON.stringify(Object.keys(found.col).filter(function (k) { return found.col[k] >= 0; })));
  Logger.log('Auto-assign is on. Assigned ' + autoAssignNow() + ' waiting complaint(s) just now.');
}

function removeAutoAssign() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'autoAssignNow') ScriptApp.deleteTrigger(t);
  });
}

/* ---------------- admin app API ---------------- */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.key !== AA_KEY) return aaJson_({ ok: false, error: 'Not allowed' });
  try {
    // Open to anyone with the app: logging in and the public team list (no passwords).
    if (p.action === 'login') return aaJson_(aaLogin_(p.user, p.pass));
    if (p.action === 'team') return aaJson_(aaPublicTeam_());
    // Everything else needs the admin's ID and password.
    if (!aaIsAdmin_(p.user, p.pass)) return aaJson_({ ok: false, error: 'Admin login needed' });
    if (p.action === 'assign') return aaJson_(aaAssign_(p.complaintNo, p.tech));
    if (p.action === 'autoassign') return aaJson_({ ok: true, assigned: autoAssignNow() });
    if (p.action === 'away') return aaJson_(aaSetAway_(p.tech, p.away === '1'));
    if (p.action === 'status') return aaJson_({ ok: true, away: aaAwayToday_(), techs: aaActiveTechs_() });
    if (p.action === 'teamFull') return aaJson_({ ok: true, team: aaTeam_() });
    if (p.action === 'saveTech') return aaJson_(aaSaveTech_(p));
    if (p.action === 'saveAdminPass') return aaJson_(aaSaveAdminPass_(p.user, p.newPass));
    if (p.action === 'saveNotes') return aaJson_(aaSaveNotes_(p.faults, p.outcomes));
    return aaJson_({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return aaJson_({ ok: false, error: String(err) });
  }
}

function aaJson_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function aaAssign_(complaintNo, tech) {
  var t = String(tech || '').trim().toUpperCase();
  if (t && aaAllTechs_().indexOf(t) < 0) return { ok: false, error: 'Unknown technician' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var found = aaFindSheet_();
    if (!found || found.col.id < 0) return { ok: false, error: 'Could not find the complaint number column' };
    var sheet = found.sheet, col = found.col;
    var ids = sheet.getRange(2, col.id + 1, Math.max(1, sheet.getLastRow() - 1), 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).trim() === String(complaintNo).trim()) {
        var cell = sheet.getRange(i + 2, col.tech + 1);
        cell.setValue(t);
        cell.setNote(t ? 'Assigned in admin app ' + aaNow_() : '');
        return { ok: true, tech: t };
      }
    }
    return { ok: false, error: 'Complaint not found' };
  } finally { lock.releaseLock(); }
}

// Who is away is kept per day, so it resets by itself tomorrow.
function aaAwayToday_() {
  var raw = PropertiesService.getScriptProperties().getProperty('away') || '{}';
  var data = JSON.parse(raw);
  return data.date === aaToday_() ? data.techs : [];
}
function aaSetAway_(tech, away) {
  var t = String(tech || '').trim().toUpperCase();
  if (aaAllTechs_().indexOf(t) < 0) return { ok: false, error: 'Unknown technician' };
  var list = aaAwayToday_().filter(function (x) { return x !== t; });
  if (away) list.push(t);
  PropertiesService.getScriptProperties().setProperty('away', JSON.stringify({ date: aaToday_(), techs: list }));
  if (away) autoAssignNow();
  return { ok: true, away: list };
}

/* ---------------- team ---------------- */
function aaTeam_() {
  var raw = PropertiesService.getScriptProperties().getProperty('team');
  if (raw) return JSON.parse(raw);
  aaSaveTeam_(AA_DEFAULT_TEAM);
  return JSON.parse(JSON.stringify(AA_DEFAULT_TEAM));
}
function aaSaveTeam_(team) { PropertiesService.getScriptProperties().setProperty('team', JSON.stringify(team)); }
// A technician's name is what the sheet's Tech column uses, e.g. SANTOSH.
function aaAllTechs_() { return aaTeam_().techs.map(function (t) { return t.name; }); }
function aaActiveTechs_() { return aaTeam_().techs.filter(function (t) { return t.active !== false; }).map(function (t) { return t.name; }); }
function aaIsAdmin_(user, pass) {
  var u = String(user || '').trim().toLowerCase();
  return aaTeam_().admins.some(function (a) { return a.id === u && a.pass === String(pass || ''); });
}
function aaLogin_(user, pass) {
  var u = String(user || '').trim().toLowerCase(), pw = String(pass || ''), team = aaTeam_();
  var a = team.admins.filter(function (x) { return x.id === u && x.pass === pw; })[0];
  if (a) return { ok: true, role: 'admin', id: a.id, name: 'ALL' };
  var t = team.techs.filter(function (x) { return x.id === u && x.pass === pw; })[0];
  if (!t) return { ok: false, error: 'Incorrect ID or password.' };
  if (t.active === false) return { ok: false, error: 'This login has been switched off. Ask the admin.' };
  return { ok: true, role: 'tech', id: t.id, name: t.name };
}
function aaPublicTeam_() {
  var team = aaTeam_();
  return { ok: true, techs: team.techs.map(function (t) { return { id: t.id, name: t.name, active: t.active !== false }; }), faults: team.faults, outcomes: team.outcomes };
}
// Add a technician, or change one's password / switch them on or off.
// Names can't change, because past complaints in the sheet use the name.
function aaSaveTech_(p) {
  var id = String(p.id || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,20}$/.test(id)) return { ok: false, error: 'User ID: 2 to 20 letters or numbers, no spaces.' };
  var team = aaTeam_();
  if (team.admins.some(function (a) { return a.id === id; })) return { ok: false, error: 'That user ID is taken.' };
  var t = team.techs.filter(function (x) { return x.id === id; })[0];
  if (!t) {
    var name = String(p.name || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (!name) return { ok: false, error: 'Enter the technician\'s name.' };
    if (team.techs.some(function (x) { return x.name === name; })) return { ok: false, error: 'A technician with that name already exists.' };
    if (String(p.techPass || '').length < 4) return { ok: false, error: 'Password: at least 4 characters.' };
    team.techs.push({ id: id, pass: String(p.techPass), name: name, active: true });
  } else {
    if (p.techPass) { if (String(p.techPass).length < 4) return { ok: false, error: 'Password: at least 4 characters.' }; t.pass = String(p.techPass); }
    if (p.active === '0' || p.active === '1') t.active = p.active === '1';
  }
  aaSaveTeam_(team);
  return { ok: true, team: team };
}
function aaSaveAdminPass_(user, newPass) {
  if (String(newPass || '').length < 6) return { ok: false, error: 'Admin password: at least 6 characters.' };
  var team = aaTeam_(), u = String(user || '').trim().toLowerCase();
  team.admins.forEach(function (a) { if (a.id === u) a.pass = String(newPass); });
  aaSaveTeam_(team);
  return { ok: true };
}
// Quick-note buttons, sent as "a|b|c".
function aaSaveNotes_(faults, outcomes) {
  var clean = function (v) { return String(v || '').split('|').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 30); };
  var team = aaTeam_();
  if (faults != null) team.faults = clean(faults);
  if (outcomes != null) team.outcomes = clean(outcomes);
  aaSaveTeam_(team);
  return { ok: true, faults: team.faults, outcomes: team.outcomes };
}

/* ---------------- auto-assign ---------------- */
/** Assigns every open complaint with an empty technician. Returns how many it filled or moved. */
function autoAssignNow() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 0;
  try {
    var found = aaFindSheet_();
    if (!found) return 0;
    var sheet = found.sheet, col = found.col;
    var last = sheet.getLastRow();
    if (last < 2) return 0;
    var range = sheet.getRange(2, 1, last - 1, sheet.getLastColumn());
    var data = range.getValues();
    var notes = sheet.getRange(2, col.tech + 1, last - 1, 1).getNotes();
    var now = Date.now();
    var away = aaAwayToday_();
    var techs = aaActiveTechs_().filter(function (t) { return away.indexOf(t) < 0; });
    if (!techs.length) return 0;

    var isOpen = function (r) { return col.status < 0 || String(r[col.status]).trim().toLowerCase() === 'open'; };
    var techOf = function (r) { return String(r[col.tech] || '').trim().toUpperCase(); };

    // History and current workload.
    var byPhone = {}, byArea = {}, byPin = {}, byBrand = {}, load = {};
    var everyone = aaAllTechs_();
    everyone.forEach(function (t) { load[t] = 0; });
    data.forEach(function (r) {
      var tech = techOf(r);
      if (!tech || everyone.indexOf(tech) < 0) return;
      if (isOpen(r)) load[tech]++;
      var when = col.date >= 0 ? new Date(r[col.date]).getTime() : 0;
      var w = when && (now - when) < 30 * 86400000 ? 2 : 1;
      var ph = aaDigits_(col.phone >= 0 ? r[col.phone] : '');
      if (ph && (!byPhone[ph] || when > byPhone[ph].when)) byPhone[ph] = { tech: tech, when: when };
      aaAdd_(byArea, aaKey_(r[col.area]), tech, w);
      if (col.pincode >= 0) aaAdd_(byPin, aaDigits_(r[col.pincode]).slice(-6), tech, w);
      if (col.brand >= 0) aaAdd_(byBrand, aaKey_(r[col.brand]), tech, 1);
    });

    var pick = function (r) {
      var ph = aaDigits_(col.phone >= 0 ? r[col.phone] : '');
      if (ph && byPhone[ph] && techs.indexOf(byPhone[ph].tech) >= 0 && load[byPhone[ph].tech] < AA_MAX_OPEN) {
        return { tech: byPhone[ph].tech, why: 'same customer as before' };
      }
      var pin = col.pincode >= 0 ? aaDigits_(r[col.pincode]).slice(-6) : '';
      var area = aaKey_(r[col.area]), brand = col.brand >= 0 ? aaKey_(r[col.brand]) : '';
      var best = null;
      techs.forEach(function (t) {
        var a = (byArea[area] || {})[t] || 0, p = pin ? (byPin[pin] || {})[t] || 0 : 0, b = brand ? (byBrand[brand] || {})[t] || 0 : 0;
        var know = a * 3 + p * 2 + Math.min(b, 5) * 0.5;
        var score = know - load[t] * 1.5 - (load[t] >= AA_MAX_OPEN ? 100 : 0);
        if (!best || score > best.score) best = { tech: t, score: score, know: know, a: a, p: p };
      });
      if (!best) return null;
      if (best.know > 0) {
        var why = best.a ? 'usually covers ' + String(r[col.area]).trim() : best.p ? 'usually covers pincode ' + pin : 'often fixes ' + String(r[col.brand]).trim();
        if (load[best.tech] <= 1) why += ', and has few open jobs';
        return { tech: best.tech, why: why };
      }
      if (!AA_FILL_NEW_AREAS) return null;
      var free = techs.slice().sort(function (x, y) { return load[x] - load[y]; })[0];
      return { tech: free, why: 'new area, least busy technician (' + load[free] + ' open jobs)' };
    };

    var changed = 0;
    data.forEach(function (r, i) {
      if (!isOpen(r)) return;
      var current = techOf(r);
      var mine = /^Auto-assigned/.test(notes[i][0] || '');
      var started = col.remarks >= 0 && String(r[col.remarks] || '').trim();
      var moveOff = AA_MOVE_AWAY_JOBS && current && mine && !started && away.indexOf(current) >= 0;
      if (current && !moveOff) return;
      if (moveOff) load[current]--;
      var choice = pick(r);
      if (!choice) return;
      var cell = sheet.getRange(i + 2, col.tech + 1);
      cell.setValue(choice.tech);
      cell.setNote('Auto-assigned ' + aaNow_() + ': ' + (moveOff ? current + ' is away today, so moved. ' : '') + choice.why);
      load[choice.tech]++;
      r[col.tech] = choice.tech;
      changed++;
    });
    return changed;
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- helpers ---------------- */
function aaFindSheet_() {
  var ss = AA_SHEET_ID && AA_SHEET_ID.indexOf('PASTE') < 0 ? SpreadsheetApp.openById(AA_SHEET_ID) : SpreadsheetApp.getActive();
  if (!ss) return null;
  var sheets = ss.getSheets();
  for (var s = 0; s < sheets.length; s++) {
    var sh = sheets[s];
    if (sh.getLastColumn() < 2) continue;
    var heads = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).toLowerCase().replace(/[^a-z]/g, ''); });
    var col = {};
    Object.keys(AA_HEADERS).forEach(function (k) {
      col[k] = -1;
      for (var j = 0; j < AA_HEADERS[k].length && col[k] < 0; j++) col[k] = heads.indexOf(AA_HEADERS[k][j]);
    });
    if (col.tech >= 0 && col.area >= 0) return { sheet: sh, col: col };
  }
  return null;
}
function aaAdd_(map, key, tech, w) { if (!key) return; map[key] = map[key] || {}; map[key][tech] = (map[key][tech] || 0) + w; }
function aaKey_(v) { return String(v || '').trim().toUpperCase().replace(/\s+/g, ' '); }
function aaDigits_(v) { return String(v || '').replace(/\D/g, '').slice(-10); }
function aaNow_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd MMM HH:mm'); }
function aaToday_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
