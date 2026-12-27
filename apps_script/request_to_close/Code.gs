/**
 * request_to_close (12/26, decisions 174-175): the territory pages POST visit requests here.
 * Each request: logged to the "Requests" sheet, then Close: find the lead by phone (then email);
 * none found = create a new lead; two or more = never guessed, alert only. Never overwrites a name.
 * Adds a note and a call task (confirm the time a few days before). Spam trap: field "hp" must be empty.
 * Deploy: Extensions-free standalone script → Deploy → Web app → Execute as me, Anyone. Paste the /exec URL
 * into book-kniferx app.js CONFIG.requestUrl. Script property CLOSE_API_KEY = the Close API key (John sets it).
 * Set PAUSED = yes to stop writing to Close (requests still land in the sheet).
 */
var CONFIG = {
  closeBase: 'https://api.close.com/api/v1',
  sheetName: 'Requests',
  alertEmail: 'jake@kniferx.co',
  maxPerDay: 5
};

function doPost(e) {
  var r = {};
  try { r = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out('bad_json'); }
  if (r.hp) return out('ok');                                   // bot
  if (!r.date || !r.name || String(r.phone || '').replace(/\D/g, '').length < 10) return out('missing');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet();
    var count = countForDate(sh, r.date);
    var full = count >= CONFIG.maxPerDay;
    sh.appendRow([new Date(), "'" + r.date, r.area, r.times, r.name, r.phone, r.email, r.address, r.zip, r.brands, r.count,
                  r.referral, r.ownerHome, r.option, full ? 'OVER CAP: call to move' : '', '']);
    if (props().getProperty('PAUSED') === 'yes') return out('ok');
    var res = toClose(r, full);
    sh.getRange(sh.getLastRow(), 16).setValue(res);
    if (full || res.indexOf('ambiguous') === 0 || res.indexOf('error') === 0)
      MailApp.sendEmail(CONFIG.alertEmail, 'Visit request needs a look (' + r.date + ')',
        'Row ' + sh.getLastRow() + ' of the Requests sheet: ' + (full ? 'that date already has ' + count + ' requests. ' : '') + res);
  } finally { lock.releaseLock(); }
  return out('ok');
}

function toClose(r, full) {
  try {
    var found = findLead(r);
    var leadId;
    if (found.status === 'ambiguous') return 'ambiguous: ' + found.ids.join(',');
    if (found.status === 'found') leadId = found.ids[0];
    else leadId = createLead(r);
    var note = 'Visit request from the booking page [request:' + r.date + ']\n' +
      'Date: ' + r.date + ' (' + r.area + ')\nTimes that work: ' + r.times + '\nOwner + main user home: ' + r.ownerHome +
      '\nAddress: ' + (r.address || '') + ' ' + (r.zip || '') + '\nKnives: ' + (r.brands || '') + (r.count ? ' (' + r.count + ')' : '') +
      '\nWho sent them: ' + (r.referral || '(none)') + '\nOption: ' + (r.option || '') + (full ? '\nOVER THE 5-A-DAY CAP: call to move them.' : '');
    closeRequest('POST', '/activity/note/', { lead_id: leadId, note: note });
    var me = closeRequest('GET', '/me/').id;
    var due = new Date(r.date + 'T12:00:00'); due.setDate(due.getDate() - 3);
    closeRequest('POST', '/task/', { lead_id: leadId, assigned_to: me, date: Utilities.formatDate(due, 'America/Chicago', 'yyyy-MM-dd'),
      text: 'Confirm visit time for ' + r.date + ' (' + r.times + ')' + (r.referral ? '; referred by ' + r.referral : '') });
    return (found.status === 'found' ? 'existing lead ' : 'new lead ') + leadId;
  } catch (err) { return 'error: ' + err.message; }
}

function countForDate(sh, date) {
  var vals = sh.getRange(1, 2, Math.max(sh.getLastRow(), 1), 1).getValues(), n = 0;
  for (var i = 0; i < vals.length; i++) {
    var v = vals[i][0];
    if (v instanceof Date) v = Utilities.formatDate(v, 'America/Chicago', 'yyyy-MM-dd');
    if (String(v) === date) n++;
  }
  return n;
}
function sheet() {
  var id = props().getProperty('SHEET_ID'), ss;
  if (id) ss = SpreadsheetApp.openById(id);
  else { ss = SpreadsheetApp.create('KnifeRX visit requests'); props().setProperty('SHEET_ID', ss.getId()); }
  var sh = ss.getSheetByName(CONFIG.sheetName);
  if (!sh) { sh = ss.insertSheet(CONFIG.sheetName); sh.appendRow(['Received', 'Date', 'Area', 'Times', 'Name', 'Phone', 'Email', 'Address', 'ZIP', 'Brands', 'Count', 'Who sent them', 'Owner home', 'Option', 'Cap', 'Close']); }
  return sh;
}
function out(s) { return ContentService.createTextOutput(s); }
function props() { return PropertiesService.getScriptProperties(); }

function closeRequest(method, path, body) {
  var key = props().getProperty('CLOSE_API_KEY');
  if (!key) throw new Error('missing_close_api_key');
  var o = { method: method.toLowerCase(), contentType: 'application/json', muteHttpExceptions: true,
            headers: { Authorization: 'Basic ' + Utilities.base64Encode(key + ':') } };
  if (body) o.payload = JSON.stringify(body);
  for (var a = 0; a < 3; a++) {
    var resp = UrlFetchApp.fetch(CONFIG.closeBase + path, o), c = resp.getResponseCode();
    if (c >= 200 && c < 300) { var t = resp.getContentText(); return t ? JSON.parse(t) : {}; }
    if (c === 429 || c >= 500) { Utilities.sleep(2000 * (a + 1)); continue; }
    throw new Error('close_http_' + c);
  }
  throw new Error('close_retry_exhausted');
}
function searchLeads(field, value) {
  var resp = closeRequest('POST', '/data/search/', { limit: 10, query: { type: 'and', queries: [
    { type: 'object_type', object_type: 'lead' },
    { type: 'field_condition', field: { type: 'regular_field', object_type: 'lead', field_name: field },
      condition: { type: 'text', mode: 'phrase', value: value } }] } });
  return (resp.data || []).map(function (d) { return d.id; }).filter(Boolean);
}
function findLead(f) {
  var p = normalizePhone(f.phone);
  if (p) { var a = searchLeads('contacts.phone', p); if (a.length === 1) return { status: 'found', ids: a }; if (a.length > 1) return { status: 'ambiguous', ids: a }; }
  var em = String(f.email || '').trim().toLowerCase();
  if (em) { var b = searchLeads('contacts.emails.email', em); if (b.length === 1) return { status: 'found', ids: b }; if (b.length > 1) return { status: 'ambiguous', ids: b }; }
  return { status: 'none', ids: [] };
}
function createLead(f) {
  var p = normalizePhone(f.phone);
  var lead = { name: f.name, description: 'Created by a booking-page visit request',
    contacts: [{ name: f.name, phones: p ? [{ phone: p, type: 'mobile' }] : [], emails: f.email ? [{ email: f.email, type: 'office' }] : [] }] };
  if (f.address || f.zip) lead.addresses = [{ address_1: f.address || '', zipcode: f.zip || '', country: 'US', label: 'home' }];
  return closeRequest('POST', '/lead/', lead).id;
}
function normalizePhone(raw) {
  var s = String(raw == null ? '' : raw);
  var digits = s.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return '+1' + digits;
  if (digits.length === 11 && digits.charAt(0) === '1') return '+' + digits;
  if (s.replace(/^\s+/, '').charAt(0) === '+' && digits.length >= 10) return '+' + digits;
  return '+' + digits;
}

/* ------------------------------------------------------------- note + task -- */

