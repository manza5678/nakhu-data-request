/**
 * Nakhu Hospital Data Request Portal v4.4 - Google Apps Script Backend
 * Storage: Google Sheets (Requests + AuditLog + StaffDirectory + hidden StaffAuth)
 * Auth: Mandatory HOSxP Login (Two-Layer Peppered PBKDF2-HMAC-SHA256 + Signed 12h Session Token)
 * Admin: Zero-PIN HOSxP Role-Based Admin (built-in HOSxP user hash for 'manza' + optional ScriptProperties admins)
 * Notification: OpenBot Signed Webhook (HMAC-SHA256)
 * Privacy & Security:
 *   - ZERO plaintext passwords, ZERO raw HOSxP MD5 (passweb), ZERO plaintext loginnames stored in Sheets.
 *   - AUTH_PEPPER & SESSION_SECRET are auto-generated 256-bit secrets stored ONLY in ScriptProperties.
 *   - Brute-force protection: 5 failed attempts per account -> 15-minute lockout in CacheService.
 *   - Formula-injection protection on all Google Sheets writes (safeSheetVal_ / unescapeSheetVal_).
 *   - All data endpoints (list, track, create, staff_directory) strictly enforce valid HOSxP session token.
 */

const CONFIG = {
  NOTICE_VERSION: '1.0',
  SPREADSHEET_ID: '1pQ9gWkGBxoxsGPJo_FWIntEsQ-iOgeXpTlwTOBzbH64',
  WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbzK8beNlcjUoHArvvrO38ZEYKk0PkG6PP19k4qolqnD4pyZmgQO6pcDTbJazQYDjX7Mdw/exec',
  REQUESTS_SHEET: 'Requests',
  AUDIT_SHEET: 'AuditLog',
  STAFF_SHEET: 'StaffDirectory',
  AUTH_SHEET: 'StaffAuth',
  DEFAULT_WEBHOOK_URL: 'https://signal.openbot.run/v1/webhooks/91850758-3a6f-4cd4-90da-323f737143ed',
  WEBHOOK_EVENT_TYPE: 'data_request_created',
  WEBHOOK_APPROVED_EVENT_TYPE: 'data_request_approved',
  TIMEZONE: 'Asia/Bangkok',
  ALLOWED_STATUSES: ['pending', 'approved', 'need_info', 'completed', 'rejected'],
  // SHA-256("nakhu-v4-u:<hosxp_username_lower>") of built-in HOSxP Admin accounts (includes 'manza')
  ADMIN_USER_HASHES: [
    '8e2bdf801647bc5bb1219815ec9b77d3add8118808b8da2fd31f1979c4acfc1d'
  ],
  PBKDF2_STAGE1_ITER: 5000,
  PBKDF2_STAGE2_ITER: 1000,
  SESSION_TTL_SEC: 43200, // 12 hours (covers one full hospital shift)
  MAX_LOGIN_FAILS: 5,
  LOCKOUT_SEC: 900 // 15 minutes
};

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
}

// Columns 1-49 retain their original order. Column 50 is the internal submitter reference.
const REQUEST_HEADERS = [
  'request_id',
  'created_at',
  'updated_at',
  'status',
  'status_note',
  'decided_by',
  'requester_name',
  'requester_position',
  'department',
  'phone',
  'email',
  'report_title',
  'purpose',
  'deadline',
  'file_format',
  'output_mode',
  'date_preset',
  'date_start',
  'date_end',
  'service_points',
  'counting_unit',
  'area_scope',
  'area_detail',
  'icd_mode',
  'icd_codes',
  'icd_match_type',
  'age_filter',
  'vital_status_filter',
  'dimensions_or_columns',
  'extra_conditions',
  'approver_name',
  'approver_position',
  'pdpa_acknowledged',
  'webhook_status',
  // v2.0 appended columns (35-49)
  'delivery_channel',
  'delivery_contact',
  'usage_scope',
  'report_frequency',
  'urgency_reason',
  'reference_link',
  'compare_baseline',
  'report_category',
  'category_details',
  'ipd_date_basis',
  'shift_filter',
  'icd_exclude',
  'sex_filter',
  'pttype_filter',
  'pdpa_approval_ref',
  'submitter_ref' // Internal only. Never sent in responses or webhooks.
];

const AUDIT_HEADERS = [
  'timestamp',
  'request_id',
  'action',
  'old_status',
  'new_status',
  'actor',
  'note'
];

const STAFF_HEADERS = [
  'full_name',
  'position',
  'department',
  'phone',
  'delivery_channel',
  'delivery_contact',
  'active',
  'updated_at'
];

const AUTH_HEADERS = [
  'login_key',
  'salt',
  'pw_hash',
  'pw_hash_alt',
  'full_name',
  'position',
  'department',
  'active',
  'synced_at'
];

/* ==================== MENU & SETUP ==================== */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ระบบขอข้อมูล รพ.นาคู')
    .addItem('1. ตั้งค่า / อัปเดตโครงสร้างชีต (Setup Sheets v4.1)', 'setupSheets')
    .addSeparator()
    .addItem('2. ตั้งค่า OpenBot Webhook Secret', 'promptWebhookSecret')
    .addItem('3. เพิ่มบัญชี HOSxP Admin เพิ่มเติม (ค่าเริ่มต้น: manza)', 'promptExtraAdminUsers')
    .addItem('4. ซิงก์บัญชีล็อกอิน HOSxP จากไฟล์ (StaffAuth)', 'showAuthImportDialog')
    .addItem('5. บังคับออกจากระบบทุกเครื่อง (Revoke Sessions)', 'revokeAllSessionsFromMenu')
    .addSeparator()
    .addItem('6. ทดสอบส่ง Webhook เข้า OpenBot', 'testWebhookFromMenu')
    .addItem('7. ตรวจสถานะการตั้งค่าระบบ', 'showSystemStatus')
    .addToUi();
}

function setupSheets() {
  const ss = getSpreadsheet_();
  const reqSheet = getOrCreateSheet_(ss, CONFIG.REQUESTS_SHEET, REQUEST_HEADERS);
  const auditSheet = getOrCreateSheet_(ss, CONFIG.AUDIT_SHEET, AUDIT_HEADERS);
  const staffSheet = getOrCreateSheet_(ss, CONFIG.STAFF_SHEET, STAFF_HEADERS);
  const authSheet = getOrCreateSheet_(ss, CONFIG.AUTH_SHEET, AUTH_HEADERS);

  // Format Requests sheet
  reqSheet.setFrozenRows(1);
  reqSheet.setFrozenColumns(4);
  const headerRange = reqSheet.getRange(1, 1, 1, REQUEST_HEADERS.length);
  headerRange.setBackground('#2f3e9e').setFontColor('#ffffff').setFontWeight('bold').setWrap(true);
  reqSheet.setRowHeight(1, 34);

  const widths = {
    1: 135, 2: 155, 3: 155, 4: 120, 5: 220, 6: 130,
    7: 170, 8: 160, 9: 210, 10: 120, 11: 190, 12: 260,
    13: 220, 14: 115, 15: 130, 16: 135, 17: 120, 18: 110,
    19: 110, 20: 170, 21: 160, 22: 210, 23: 160, 24: 150,
    25: 160, 26: 140, 27: 140, 28: 140, 29: 240, 30: 250,
    31: 160, 32: 160, 33: 110, 34: 150,
    35: 140, 36: 180, 37: 175, 38: 140, 39: 200, 40: 200,
    41: 170, 42: 130, 43: 260, 44: 170, 45: 160, 46: 150,
    47: 115, 48: 165, 49: 200, 50: 165
  };
  Object.keys(widths).forEach(function (col) {
    reqSheet.setColumnWidth(Number(col), widths[col]);
  });

  // Conditional formatting for status column (D)
  const statusRange = reqSheet.getRange('D2:D2000');
  const rules = [
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('pending').setBackground('#fef3c7').setFontColor('#92400e').setRanges([statusRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('approved').setBackground('#dbeafe').setFontColor('#1e40af').setRanges([statusRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('need_info').setBackground('#ffedd5').setFontColor('#9a3412').setRanges([statusRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('completed').setBackground('#d1fae5').setFontColor('#065f46').setRanges([statusRange]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('rejected').setBackground('#fee2e2').setFontColor('#991b1b').setRanges([statusRange]).build()
  ];
  reqSheet.setConditionalFormatRules(rules);

  // Format AuditLog sheet
  auditSheet.setFrozenRows(1);
  auditSheet.getRange(1, 1, 1, AUDIT_HEADERS.length)
    .setBackground('#1f2a6d').setFontColor('#ffffff').setFontWeight('bold');
  auditSheet.setRowHeight(1, 30);
  auditSheet.setColumnWidth(1, 165);
  auditSheet.setColumnWidth(2, 135);
  auditSheet.setColumnWidth(3, 130);
  auditSheet.setColumnWidth(4, 110);
  auditSheet.setColumnWidth(5, 110);
  auditSheet.setColumnWidth(6, 175);
  auditSheet.setColumnWidth(7, 320);

  // Format StaffDirectory sheet
  staffSheet.setFrozenRows(1);
  staffSheet.getRange(1, 1, 1, STAFF_HEADERS.length)
    .setBackground('#0f766e').setFontColor('#ffffff').setFontWeight('bold');
  staffSheet.setRowHeight(1, 30);
  staffSheet.setColumnWidth(1, 210);
  staffSheet.setColumnWidth(2, 185);
  staffSheet.setColumnWidth(3, 240);
  staffSheet.setColumnWidth(4, 130);
  staffSheet.setColumnWidth(5, 145);
  staffSheet.setColumnWidth(6, 195);
  staffSheet.setColumnWidth(7, 70);
  staffSheet.setColumnWidth(8, 165);
  staffSheet.getRange('D2:D2000').setNumberFormat('@');
  staffSheet.getRange('F2:F2000').setNumberFormat('@');

  // Format StaffAuth sheet (double-hashed credentials only; hidden by default to prevent accidental edits)
  authSheet.setFrozenRows(1);
  authSheet.getRange(1, 1, 1, AUTH_HEADERS.length)
    .setBackground('#4c1d95').setFontColor('#ffffff').setFontWeight('bold');
  authSheet.setRowHeight(1, 30);
  authSheet.setColumnWidth(1, 180);
  authSheet.setColumnWidth(2, 140);
  authSheet.setColumnWidth(3, 180);
  authSheet.setColumnWidth(4, 140);
  authSheet.setColumnWidth(5, 210);
  authSheet.setColumnWidth(6, 180);
  authSheet.setColumnWidth(7, 230);
  authSheet.setColumnWidth(8, 65);
  authSheet.setColumnWidth(9, 165);
  authSheet.getRange('A2:D2000').setNumberFormat('@');
  try {
    if (!authSheet.isSheetHidden()) {
      authSheet.hideSheet();
    }
  } catch (e) {}

  // Ensure server-side cryptographic secrets exist in ScriptProperties (never stored in Sheets)
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('OPENBOT_WEBHOOK_URL')) {
    props.setProperty('OPENBOT_WEBHOOK_URL', CONFIG.DEFAULT_WEBHOOK_URL);
  }
  ensureAuthSecrets_();

  try {
    const triggers = ScriptApp.getProjectTriggers();
    const hasOpen = triggers.some(function (t) { return t.getHandlerFunction() === 'onOpen'; });
    if (!hasOpen) {
      ScriptApp.newTrigger('onOpen').forSpreadsheet(ss).onOpen().create();
    }
  } catch (e) {}

  ss.getSheets().forEach(function (sh) {
    const name = sh.getName();
    if ((name === 'Sheet1' || name === 'ชีต1') && sh.getLastRow() === 0 && ss.getSheets().length > 2) {
      ss.deleteSheet(sh);
    }
  });

  try {
    SpreadsheetApp.getUi().alert('อัปเดตโครงสร้างชีต v4.1 (Requests, AuditLog, StaffDirectory และ StaffAuth แบบเข้ารหัส 2 ชั้น + HOSxP Admin) พร้อมสร้างคีย์ลับใน ScriptProperties เรียบร้อยแล้วครับ');
  } catch (e) {}
  return {
    ok: true,
    version: '4.1.0',
    columns: REQUEST_HEADERS.length,
    staff_columns: STAFF_HEADERS.length,
    auth_columns: AUTH_HEADERS.length,
    secrets_ready: true
  };
}

function ensureAuthSecrets_() {
  const props = PropertiesService.getScriptProperties();
  let pepper = (props.getProperty('AUTH_PEPPER') || '').trim();
  if (!pepper || pepper.length < 32) {
    pepper = generateRandomHex256_();
    props.setProperty('AUTH_PEPPER', pepper);
  }
  let sessSecret = (props.getProperty('SESSION_SECRET') || '').trim();
  if (!sessSecret || sessSecret.length < 32) {
    sessSecret = generateRandomHex256_();
    props.setProperty('SESSION_SECRET', sessSecret);
  }
  return { pepper: pepper, sessionSecret: sessSecret };
}

function generateRandomHex256_() {
  const seed = [
    Utilities.getUuid(),
    Utilities.getUuid(),
    String(Date.now()),
    String(Math.random()),
    String(Math.random())
  ].join('|');
  return sha256Hex_(seed);
}

function getOrCreateSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  ensureHeaders_(sheet, headers);
  return sheet;
}

function ensureHeaders_(sheet, headers) {
  const maxCols = sheet.getMaxColumns();
  if (headers.length > maxCols) sheet.insertColumnsAfter(maxCols, headers.length - maxCols);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setBackground('#2f3e9e').setFontColor('#ffffff').setFontWeight('bold').setWrap(true);
    return;
  }
  const currentCols = sheet.getLastColumn();
  if (headers === REQUEST_HEADERS && currentCols >= headers.length &&
      sheet.getRange(1, headers.length).getValues()[0][0] !== 'submitter_ref') {
    throw new Error('กรุณาให้ฝ่ายสารสนเทศตรวจหัวคอลัมน์ผู้ยื่นคำขอในชีตก่อนบันทึก');
  }
  if (currentCols < headers.length) {
    const missingCount = headers.length - currentCols;
    const missingHeaders = headers.slice(currentCols);
    const rng = sheet.getRange(1, currentCols + 1, 1, missingCount);
    rng.setValues([missingHeaders]);
    rng.setBackground('#2f3e9e').setFontColor('#ffffff').setFontWeight('bold').setWrap(true);
  }
}

function promptWebhookSecret() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(
    'ตั้งค่า OpenBot Webhook Secret',
    'วาง Signing Secret ที่คัดลอกมาจากหน้าตั้งค่า Routines ของ OpenBot (เก็บปลอดภัยใน Script Properties ไม่แสดงในชีต):',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const secret = (res.getResponseText() || '').trim();
  if (!secret) {
    ui.alert('ยังไม่ได้กรอก Secret จึงไม่ได้เปลี่ยนแปลงค่าเดิม');
    return;
  }
  const props = PropertiesService.getScriptProperties();
  props.setProperty('OPENBOT_WEBHOOK_SECRET', secret);
  if (!props.getProperty('OPENBOT_WEBHOOK_URL')) {
    props.setProperty('OPENBOT_WEBHOOK_URL', CONFIG.DEFAULT_WEBHOOK_URL);
  }
  ui.alert('บันทึก OpenBot Webhook Secret เรียบร้อยแล้วครับ');
}

function promptExtraAdminUsers() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(
    'จัดการบัญชีผู้ดูแลระบบ (HOSxP Admin)',
    'บัญชี HOSxP "manza" เป็นผู้ดูแลระบบหลักอยู่แล้วโดยอัตโนมัติ (ไม่ต้องใช้ PIN)\nหากต้องการเพิ่ม Username HOSxP อื่นเป็น Admin ร่วม ให้พิมพ์คั่นด้วยเครื่องหมายจุลภาค (เช่น user2, user3) หรือเว้นว่างเพื่อใช้เฉพาะ manza:',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const raw = (res.getResponseText() || '').trim();
  const props = PropertiesService.getScriptProperties();
  if (!raw) {
    props.deleteProperty('EXTRA_ADMIN_U_HASHES');
    ui.alert('ตั้งค่าให้ใช้เฉพาะบัญชี HOSxP Admin หลัก (manza) เรียบร้อยแล้วครับ');
    return;
  }
  const hashes = raw.split(',')
    .map(function (s) { return s.trim().toLowerCase(); })
    .filter(function (s) { return s && s !== 'manza'; })
    .map(function (u) { return sha256Hex_('nakhu-v4-u:' + u); });
  props.setProperty('EXTRA_ADMIN_U_HASHES', hashes.join(','));
  ui.alert('บันทึกบัญชี HOSxP Admin เพิ่มเติมอีก ' + hashes.length + ' บัญชี (เก็บรูปแบบแฮช SHA-256) เรียบร้อยแล้วครับ');
}

function getAllAdminUserHashes_() {
  const list = (CONFIG.ADMIN_USER_HASHES || []).slice();
  const extraRaw = (PropertiesService.getScriptProperties().getProperty('EXTRA_ADMIN_U_HASHES') || '').trim();
  if (extraRaw) {
    extraRaw.split(',').forEach(function (h) {
      const clean = h.trim().toLowerCase();
      if (clean.length === 64 && list.indexOf(clean) === -1) {
        list.push(clean);
      }
    });
  }
  return list;
}

function isAdminLoginKeyPrefix_(lkPrefix) {
  const prefix = String(lkPrefix || '').trim().toLowerCase();
  if (prefix.length < 24) return false;
  const pepper = (PropertiesService.getScriptProperties().getProperty('AUTH_PEPPER') || '').trim();
  if (!pepper) return false;
  const hashes = getAllAdminUserHashes_();
  for (var i = 0; i < hashes.length; i++) {
    const expected = hmacSha256Hex_('lk:' + hashes[i], pepper).slice(0, 24);
    if (constantTimeEqual_(prefix, expected)) {
      return true;
    }
  }
  return false;
}

function showAuthImportDialog() {
  // Use a single-use 5-minute server token posted to our own Web App (/exec)
  // so the dialog works reliably even in multi-account Google Chrome profiles (/u/2/).
  const dialogToken = generateRandomHex256_();
  CacheService.getScriptCache().put('dialog_sync_' + dialogToken, '1', 300);
  const webAppUrl = CONFIG.WEB_APP_URL || ScriptApp.getService().getUrl() || '';
  const html = HtmlService.createHtmlOutput(
    '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{font-family:sans-serif;padding:16px;color:#11153a;line-height:1.5;}' +
    'h3{margin:0 0 8px;color:#2f3e9e;}p{font-size:13px;color:#4b547a;margin:0 0 12px;}' +
    'input[type=file]{display:block;width:100%;padding:10px;border:1.5px dashed #c8cfe8;border-radius:10px;margin-bottom:12px;}' +
    'button{background:#2f3e9e;color:#fff;border:0;padding:10px 18px;border-radius:10px;font-weight:700;cursor:pointer;}' +
    'button:disabled{opacity:.55;cursor:not-allowed;}' +
    '#msg{margin-top:12px;font-size:13px;padding:10px;border-radius:8px;display:none;}' +
    '.ok{background:#d1fae5;color:#065f46;display:block!important;}' +
    '.err{background:#fee2e2;color:#991b1b;display:block!important;}' +
    '</style></head><body>' +
    '<h3>ซิงก์บัญชีล็อกอิน HOSxP (StaffAuth v4)</h3>' +
    '<p>เลือกไฟล์ Stage-1 JSON ที่สร้างจากสคริปต์ <code>sync_hosxp_auth.py</code> (ไม่มีรหัสผ่านหรือ MD5 ดิบ) ระบบจะเข้ารหัสชั้นที่ 2 ด้วย AUTH_PEPPER ใน ScriptProperties อัตโนมัติ</p>' +
    '<input type="file" id="authFile" accept=".json,application/json">' +
    '<button id="btnGo" onclick="doImport()">เริ่มซิงก์บัญชี HOSxP</button>' +
    '<div id="msg"></div>' +
    '<script>' +
    'var API_URL=' + JSON.stringify(webAppUrl) + ';' +
    'var D_TOKEN=' + JSON.stringify(dialogToken) + ';' +
    'function doImport(){' +
    '  var inp=document.getElementById("authFile");var btn=document.getElementById("btnGo");var msg=document.getElementById("msg");' +
    '  if(!inp.files||!inp.files[0]){msg.className="err";msg.textContent="กรุณาเลือกไฟล์ JSON ก่อนครับ";return;}' +
    '  btn.disabled=true;btn.textContent="กำลังเข้ารหัสชั้นที่ 2 และบันทึก...";msg.className="";msg.style.display="none";' +
    '  var reader=new FileReader();' +
    '  reader.onload=function(){' +
    '    try{' +
    '      var parsed=JSON.parse(reader.result||"{}");' +
    '      fetch(API_URL,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({action:"sync_auth_dialog",dialog_token:D_TOKEN,accounts:parsed.accounts||[],staff_directory:parsed.staff_directory||[]}),redirect:"follow"})' +
    '      .then(function(resp){return resp.json();})' +
    '      .then(function(r){' +
    '        btn.disabled=false;btn.textContent="เริ่มซิงก์บัญชี HOSxP";' +
    '        if(r&&r.ok){msg.className="ok";msg.textContent="สำเร็จ: ซิงก์บัญชี HOSxP "+r.auth_count+" บัญชี (อัปเดตสมุดรายชื่อ "+r.staff_total+" คน) เรียบร้อยแล้ว";}' +
    '        else{msg.className="err";msg.textContent="ผิดพลาด: "+(r&&r.error||"ไม่ทราบสาเหตุ");}' +
    '      }).catch(function(e){' +
    '        btn.disabled=false;btn.textContent="เริ่มซิงก์บัญชี HOSxP";' +
    '        msg.className="err";msg.textContent="ผิดพลาด: "+(e&&e.message||e);' +
    '      });' +
    '    }catch(ex){' +
    '      btn.disabled=false;btn.textContent="เริ่มซิงก์บัญชี HOSxP";' +
    '      msg.className="err";msg.textContent="ไฟล์ JSON ไม่ถูกต้อง: "+(ex&&ex.message||ex);' +
    '    }' +
    '  };' +
    '  reader.readAsText(inp.files[0],"UTF-8");' +
    '}' +
    '</script></body></html>'
  ).setWidth(460).setHeight(290);
  SpreadsheetApp.getUi().showModalDialog(html, 'ซิงก์บัญชีล็อกอิน HOSxP (เข้ารหัส 2 ชั้น)');
}

function importStage1AuthJson(jsonText) {
  try {
    const parsed = JSON.parse(String(jsonText || '{}'));
    const accounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
    const staffItems = Array.isArray(parsed.staff_directory) ? parsed.staff_directory : null;
    return applyStage1AuthSync_(accounts, staffItems, 'sheet-dialog');
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

function revokeAllSessionsFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.alert(
    'บังคับออกจากระบบทุกเครื่อง',
    'ต้องการยกเลิกเซสชันการล็อกอินที่เปิดค้างอยู่ทุกเครื่องทันทีหรือไม่? (เจ้าหน้าที่ทุกคนจะต้องกรอก Username/Password HOSxP ใหม่)',
    ui.ButtonSet.YES_NO
  );
  if (res !== ui.Button.YES) return;
  const nowSec = Math.floor(Date.now() / 1000);
  PropertiesService.getScriptProperties().setProperty('SESSION_REVOKED_BEFORE', String(nowSec));
  ui.alert('ยกเลิกเซสชันเดิมทุกเครื่องเรียบร้อยแล้วครับ');
}

function showSystemStatus() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('OPENBOT_WEBHOOK_URL') || CONFIG.DEFAULT_WEBHOOK_URL;
  const hasSecret = Boolean((props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim());
  const hasPin = Boolean((props.getProperty('ADMIN_PIN_HASH') || '').trim());
  const hasPepper = Boolean((props.getProperty('AUTH_PEPPER') || '').trim());
  const ss = getSpreadsheet_();
  const reqSheet = ss.getSheetByName(CONFIG.REQUESTS_SHEET);
  const staffSheet = ss.getSheetByName(CONFIG.STAFF_SHEET);
  const authSheet = ss.getSheetByName(CONFIG.AUTH_SHEET);
  const count = reqSheet ? Math.max(0, reqSheet.getLastRow() - 1) : 0;
  const staffCount = staffSheet ? Math.max(0, staffSheet.getLastRow() - 1) : 0;
  const authCount = authSheet ? Math.max(0, authSheet.getLastRow() - 1) : 0;

  ui.alert(
    'สถานะระบบขอข้อมูล รพ.นาคู (v4.1 - HOSxP Login + Built-in HOSxP Admin)\n\n' +
    '• จำนวนคำขอในระบบ: ' + count + ' รายการ\n' +
    '• บัญชีล็อกอิน HOSxP (StaffAuth): ' + authCount + ' บัญชี (เข้ารหัส 2 ชั้น)\n' +
    '• ผู้ดูแลระบบ HOSxP (ไม่ต้องใช้ PIN): manza (รวมทั้งหมด ' + getAllAdminUserHashes_().length + ' บัญชี Admin)\n' +
    '• คีย์ลับ AUTH_PEPPER & SESSION_SECRET: ' + (hasPepper ? 'พร้อมใช้งาน (เก็บใน ScriptProperties)' : 'ยังไม่สร้าง (กดเมนูข้อ 1)') + '\n' +
    '• สมุดรายชื่อเจ้าหน้าที่ (StaffDirectory): ' + staffCount + ' รายชื่อ\n' +
    '• Webhook URL: ' + url + '\n' +
    '• Webhook Secret: ' + (hasSecret ? 'ตั้งค่าแล้ว (พร้อมส่งแจ้งเตือน)' : 'ยังไม่ตั้งค่า (กดเมนูข้อ 2)') +
    (hasPin ? '\n• สำรอง Admin PIN เดิม: ตั้งค่าไว้แล้ว' : '')
  );
}

function buildTestWebhookRecord_() {
  return {
    request_id: 'TEST-' + Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyyMMdd-HHmmss'),
    created_at: formatThaiIso_(new Date()),
    status: 'pending',
    requester_name: 'ทดสอบระบบเชื่อมต่อ (Test Ping)',
    requester_position: 'เจ้าหน้าที่สารสนเทศ',
    department: 'กลุ่มงานประกันสุขภาพ ยุทธศาสตร์ และสารสนเทศทางการแพทย์',
    phone: '-',
    email: '-',
    delivery_channel: 'ส่งทาง LINE',
    delivery_contact: '-',
    report_title: '[TEST] ทดสอบการแจ้งเตือนจากระบบเว็บขอข้อมูล รพ.นาคู (v4.3)',
    purpose: 'ทดสอบการส่ง Webhook ที่ลงนาม HMAC-SHA256 เข้า OpenBot',
    usage_scope: 'ใช้ภายในโรงพยาบาลนาคู',
    report_frequency: 'ขอครั้งเดียว (One-time)',
    deadline: Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd'),
    urgency_reason: '',
    file_format: 'Microsoft Excel (.xlsx)',
    reference_link: '',
    compare_baseline: 'ไม่ได้เทียบกับระบบอื่น',
    report_category: 'disease_stats',
    category_details: '',
    output_mode: 'summary_only',
    date_preset: 'ทดสอบ',
    date_start: '',
    date_end: '',
    service_points: 'ทดสอบระบบ',
    ipd_date_basis: '',
    shift_filter: 'ทุกช่วงเวลา (24 ชม.)',
    counting_unit: 'ทดสอบระบบ',
    area_scope: 'ทดสอบระบบ',
    area_detail: '',
    icd_mode: 'ALL',
    icd_codes: 'ALL',
    icd_match_type: '',
    icd_exclude: '',
    sex_filter: 'ทุกเพศ',
    age_filter: 'ทุกช่วงอายุ',
    pttype_filter: 'ทุกสิทธิการรักษา',
    vital_status_filter: 'ทั้งหมด',
    dimensions_or_columns: '',
    extra_conditions: 'ข้อความทดสอบการเชื่อมต่อ ไม่ต้องดึงข้อมูลจาก HOSxP',
    approver_name: '-',
    approver_position: '-',
    pdpa_approval_ref: '',
    pdpa_acknowledged: 'true'
  };
}

function testWebhookFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = sendOpenBotWebhook_(buildTestWebhookRecord_());
  ui.alert('ผลการทดสอบส่ง Webhook:\n' + result);
}

/* ==================== HTTP ENDPOINTS ==================== */

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = (params.action || 'ping').trim();

    if (action === 'ping') {
      const props = PropertiesService.getScriptProperties();
      const ss = getSpreadsheet_();
      const authSheet = ss.getSheetByName(CONFIG.AUTH_SHEET);
      const authCount = authSheet ? Math.max(0, authSheet.getLastRow() - 1) : 0;
      const hasPepper = Boolean((props.getProperty('AUTH_PEPPER') || '').trim());
      return jsonOut_({
        ok: true,
        service: 'nakhu-data-request',
        version: '4.4.0',
        notice_version: CONFIG.NOTICE_VERSION,
        auth_mode: 'hosxp_login',
        auth_required: true,
        auth_configured: Boolean(hasPepper && authCount > 0 && (props.getProperty('SESSION_SECRET') || '').trim()),
        hosxp_admin_enabled: true,
        webhook_configured: Boolean((props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim()),
        webhook_triggers: [CONFIG.WEBHOOK_EVENT_TYPE, CONFIG.WEBHOOK_APPROVED_EVENT_TYPE],
        admin_pin_configured: Boolean((props.getProperty('ADMIN_PIN_HASH') || '').trim()),
        server_time: formatThaiIso_(new Date())
      });
    }

    // v4.0: Never allow unauthenticated GET reads of requests or tracking (and never put session tokens in URLs)
    if (action === 'list' || action === 'track') {
      return jsonOut_({
        ok: false,
        auth_required: true,
        error: 'ระบบจำกัดสิทธิ์เฉพาะเจ้าหน้าที่ รพ.นาคู กรุณาเข้าสู่ระบบด้วยบัญชี HOSxP ผ่านหน้าเว็บ'
      });
    }

    return jsonOut_({ ok: false, error: 'Unknown GET action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = String(body.action || 'create').trim();

    // Authentication endpoints
    if (action === 'hosxp_login') {
      return jsonOut_(handleHosxpLogin_(body));
    }
    if (action === 'session_check') {
      return jsonOut_(handleSessionCheck_(body));
    }

    // Authenticated staff endpoints (require valid HOSxP session token)
    if (action === 'create') {
      return jsonOut_(handleCreateRequest_(body));
    }
    if (action === 'list') {
      return jsonOut_(handleAuthenticatedList_(body));
    }
    if (action === 'track') {
      return jsonOut_(handleAuthenticatedTrack_(body));
    }
    if (action === 'staff_directory') {
      return jsonOut_(handleStaffDirectory_(body));
    }

    // Admin / Automation endpoints (HMAC-SHA256 or Admin PIN)
    if (action === 'sync_auth') {
      return jsonOut_(handleSyncAuth_(body));
    }
    if (action === 'sync_auth_dialog') {
      return jsonOut_(handleSyncAuthDialog_(body));
    }
    if (action === 'sync_staff') {
      return jsonOut_(handleSyncStaff_(body));
    }
    if (action === 'admin_verify') {
      return jsonOut_(handleAdminVerify_(body));
    }
    if (action === 'admin_list') {
      const authRes = verifyAdminAuth_(body, 'admin_list', '', '');
      if (!authRes.ok) return jsonOut_(authRes);
      const all = readAllRequests_('', true).slice().reverse();
      const props = PropertiesService.getScriptProperties();
      return jsonOut_({
        ok: true,
        auth_via: authRes.via,
        webhook_configured: Boolean((props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim()),
        stats: computeStats_(all),
        items: all
      });
    }
    if (action === 'admin_get') {
      const id = String(body.request_id || '').trim().toUpperCase();
      const authRes = verifyAdminAuth_(body, 'admin_get', id, '');
      if (!authRes.ok) return jsonOut_(authRes);
      const all = readAllRequests_('', true);
      const found = all.find(function (r) { return String(r.request_id || '').toUpperCase() === id; });
      if (!found) return jsonOut_({ ok: false, error: 'ไม่พบรหัสคำขอ ' + id });
      return jsonOut_({
        ok: true,
        item: found,
        history: readAuditForRequest_(found.request_id)
      });
    }
    if (action === 'update_status') {
      return jsonOut_(handleUpdateStatus_(body));
    }
    if (action === 'retry_webhook') {
      return jsonOut_(handleRetryWebhook_(body));
    }
    if (action === 'save_webhook_secret') {
      return jsonOut_(handleSaveWebhookSecret_(body));
    }
    if (action === 'test_webhook') {
      return jsonOut_(handleTestWebhook_(body));
    }

    return jsonOut_({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/* ==================== HOSxP LOGIN & SESSION HANDLERS ==================== */

function noticeError_(body) {
  if (body.notice_version === CONFIG.NOTICE_VERSION && body.notice_acknowledged === true) return null;
  return { ok: false, auth_required: true, error: 'กรุณาโหลดหน้าเว็บใหม่และกดรับทราบข้อควรทราบฉบับปัจจุบัน' };
}

function submitterRef_(lk) {
  if (!lk) throw new Error('กรุณาเข้าสู่ระบบใหม่');
  return 'user-' + sha256Hex_('request-owner:' + lk).slice(0, 32);
}

// Keep login acknowledgements separate from patient-data request declarations.
// Never log a password, session token or the contents of the login request.
function recordNotice_(user, event) {
  const audit = getOrCreateSheet_(getSpreadsheet_(), CONFIG.AUDIT_SHEET, AUDIT_HEADERS);
  audit.appendRow([formatThaiIso_(new Date()), '', 'notice_ack', '', '',
    safeSheetVal_(user.name), 'v' + CONFIG.NOTICE_VERSION + ' ' + event + ' ' + submitterRef_(user.lk)]);
}

function staffChoices_(items) {
  return items.map(function (s) {
    return { full_name: s.full_name, position: s.position, department: s.department };
  });
}

function handleHosxpLogin_(body) {
  const noticeError = noticeError_(body);
  if (noticeError) return noticeError;
  const rawUser = String(body.username || '').trim();
  const rawPass = body.password === null || body.password === undefined ? '' : String(body.password);

  if (!rawUser || !rawPass) {
    return { ok: false, error: 'กรุณากรอกชื่อผู้ใช้ (Username) และรหัสผ่าน (Password) ของ HOSxP ให้ครบถ้วน' };
  }
  if (rawUser.length > 100 || rawPass.length > 200) {
    return { ok: false, error: 'ข้อมูลเข้าสู่ระบบไม่ถูกต้อง' };
  }

  const props = PropertiesService.getScriptProperties();
  const pepper = (props.getProperty('AUTH_PEPPER') || '').trim();
  const sessionSecret = (props.getProperty('SESSION_SECRET') || '').trim();
  const ss = getSpreadsheet_();
  const authSheet = ss.getSheetByName(CONFIG.AUTH_SHEET);
  if (!pepper || !sessionSecret || !authSheet || authSheet.getLastRow() < 2) {
    return {
      ok: false,
      auth_configured: false,
      error: 'ระบบล็อกอิน HOSxP ยังไม่ได้ซิงก์บัญชีเข้าสู่หลังบ้าน กรุณาติดต่อฝ่ายสารสนเทศ'
    };
  }

  const u = rawUser.toLowerCase();
  const uHash = sha256Hex_('nakhu-v4-u:' + u);
  const loginKey = hmacSha256Hex_('lk:' + uHash, pepper);

  // Per-account brute-force protection via CacheService
  const cache = CacheService.getScriptCache();
  const lockKey = 'auth_lock_' + loginKey.slice(0, 24);
  const failKey = 'auth_fail_' + loginKey.slice(0, 24);
  const lockedUntil = Number(cache.get(lockKey) || '0');
  const nowSec = Math.floor(Date.now() / 1000);
  if (lockedUntil && lockedUntil > nowSec) {
    const minsLeft = Math.max(1, Math.ceil((lockedUntil - nowSec) / 60));
    return {
      ok: false,
      locked: true,
      error: 'บัญชีนี้กรอกรหัสผิดเกินกำหนด ถูกล็อกชั่วคราว กรุณาลองใหม่ในอีกประมาณ ' + minsLeft + ' นาที'
    };
  }

  const authRow = findAuthByLoginKey_(authSheet, loginKey);
  // Always compute stage-1 PBKDF2 even if username is not found (reduces timing side-channel)
  const md5Hex = md5Hex_(rawPass);
  const v1 = pbkdf2HmacSha256Hex_('nakhu-v4-p:' + u + ':' + md5Hex, 'nakhu-v4-s:' + u, CONFIG.PBKDF2_STAGE1_ITER);

  let verified = false;
  if (authRow && authRow.active === 'Y' && authRow.salt && authRow.pw_hash) {
    const cand = pbkdf2HmacSha256Hex_(pepper + ':' + uHash + ':' + v1, authRow.salt, CONFIG.PBKDF2_STAGE2_ITER);
    if (constantTimeEqual_(cand, authRow.pw_hash)) {
      verified = true;
    } else if (authRow.pw_hash_alt && constantTimeEqual_(cand, authRow.pw_hash_alt)) {
      verified = true;
    }
  }

  if (!verified) {
    const fails = (parseInt(cache.get(failKey) || '0', 10) || 0) + 1;
    cache.put(failKey, String(fails), CONFIG.LOCKOUT_SEC);
    if (fails >= CONFIG.MAX_LOGIN_FAILS) {
      cache.put(lockKey, String(nowSec + CONFIG.LOCKOUT_SEC), CONFIG.LOCKOUT_SEC);
      return {
        ok: false,
        locked: true,
        error: 'กรอกชื่อผู้ใช้หรือรหัสผ่านผิดครบ ' + CONFIG.MAX_LOGIN_FAILS + ' ครั้ง ระบบล็อกชั่วคราว 15 นาทีเพื่อความปลอดภัย'
      };
    }
    return {
      ok: false,
      error: 'ชื่อผู้ใช้หรือรหัสผ่าน HOSxP ไม่ถูกต้อง (เหลือสิทธิ์ลองอีก ' + (CONFIG.MAX_LOGIN_FAILS - fails) + ' ครั้ง)'
    };
  }

  // Successful login -> reset fail counters and issue signed session token
  try {
    cache.remove(failKey);
    cache.remove(lockKey);
  } catch (e) {}

  const staffItems = readStaffDirectory_();
  const lkPrefix = loginKey.slice(0, 24);
  const isAdmin = isAdminLoginKeyPrefix_(lkPrefix);
  const userProfile = buildUserProfile_(authRow, staffItems, isAdmin, lkPrefix);
  const expSec = nowSec + CONFIG.SESSION_TTL_SEC;
  const sessionToken = issueSessionToken_({
    lk: lkPrefix,
    name: userProfile.full_name,
    pos: userProfile.position,
    dept: userProfile.department,
    adm: isAdmin,
    notice: CONFIG.NOTICE_VERSION,
    iat: nowSec,
    exp: expSec
  }, sessionSecret);

  recordNotice_({ name: userProfile.full_name, lk: lkPrefix }, 'login');
  return {
    ok: true,
    notice_version: CONFIG.NOTICE_VERSION,
    session_token: sessionToken,
    expires_at: formatThaiIso_(new Date(expSec * 1000)),
    expires_in_sec: CONFIG.SESSION_TTL_SEC,
    user: userProfile,
    staff_directory: staffChoices_(staffItems)
  };
}

function handleSessionCheck_(body) {
  const noticeError = noticeError_(body);
  if (noticeError) return noticeError;
  const sess = verifySessionToken_(body.session_token, true);
  if (!sess.ok) return sess;
  const staffItems = readStaffDirectory_();
  const isAdmin = isAdminLoginKeyPrefix_(String((sess.user && sess.user.lk) || ''));
  const userProfile = buildUserProfile_({
    full_name: sess.user.name,
    position: sess.user.pos,
    department: sess.user.dept
  }, staffItems, isAdmin, sess.user.lk);
  recordNotice_(sess.user, 'resume');
  return {
    ok: true,
    notice_version: CONFIG.NOTICE_VERSION,
    user: userProfile,
    expires_at: formatThaiIso_(new Date(sess.user.exp * 1000)),
    expires_in_sec: Math.max(0, sess.user.exp - Math.floor(Date.now() / 1000)),
    staff_directory: staffChoices_(staffItems)
  };
}

function findAuthByLoginKey_(authSheet, loginKey) {
  const lastRow = authSheet.getLastRow();
  if (lastRow < 2) return null;
  const values = authSheet.getRange(2, 1, lastRow - 1, AUTH_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    if (constantTimeEqual_(String(values[i][0] || '').trim(), loginKey)) {
      return {
        login_key: String(values[i][0] || '').trim(),
        salt: String(values[i][1] || '').trim(),
        pw_hash: String(values[i][2] || '').trim(),
        pw_hash_alt: String(values[i][3] || '').trim(),
        full_name: cleanStr_(values[i][4]),
        position: cleanStr_(values[i][5]),
        department: cleanStr_(values[i][6]),
        active: cleanStr_(values[i][7] || 'Y').toUpperCase(),
        synced_at: formatCellDate_(values[i][8])
      };
    }
  }
  return null;
}

function isLoginKeyPrefixActive_(lkPrefix) {
  const ss = getSpreadsheet_();
  const authSheet = ss.getSheetByName(CONFIG.AUTH_SHEET);
  if (!authSheet || authSheet.getLastRow() < 2) return false;
  const values = authSheet.getRange(2, 1, authSheet.getLastRow() - 1, AUTH_HEADERS.length).getValues();
  for (var i = 0; i < values.length; i++) {
    const key = String(values[i][0] || '').trim();
    const active = cleanStr_(values[i][7] || 'Y').toUpperCase();
    if (key.slice(0, 24) === lkPrefix && active === 'Y') {
      return true;
    }
  }
  return false;
}

function buildUserProfile_(base, staffItems, isAdmin, lk) {
  const name = cleanStr_(base.full_name);
  const key = name.toLowerCase();
  let matched = null;
  if (Array.isArray(staffItems)) {
    for (var i = 0; i < staffItems.length; i++) {
      if (String(staffItems[i].full_name || '').toLowerCase() === key) {
        matched = staffItems[i];
        break;
      }
    }
  }
  // A matching display name is insufficient to disclose a phone or delivery address.
  const recent = readAllRequests_(submitterRef_(lk)).reverse().find(function (r) {
    return r.is_mine && key && cleanStr_(r.requester_name).toLowerCase() === key;
  });
  return {
    full_name: name,
    position: cleanStr_(base.position || (matched && matched.position)),
    department: cleanStr_(base.department || (matched && matched.department)),
    phone: cleanStr_(recent && recent.phone),
    delivery_channel: cleanStr_(recent && recent.delivery_channel),
    delivery_contact: cleanStr_(recent && recent.delivery_contact),
    is_admin: Boolean(isAdmin)
  };
}

function issueSessionToken_(payload, sessionSecret) {
  const payloadStr = JSON.stringify(payload);
  const payloadB64 = Utilities.base64EncodeWebSafe(Utilities.newBlob(payloadStr, 'text/plain', 'p').getBytes()).replace(/=+$/, '');
  const sig = hmacSha256Hex_('v4.' + payloadB64, sessionSecret);
  return 'v4.' + payloadB64 + '.' + sig;
}

function verifySessionToken_(token, checkActiveInSheet) {
  const raw = String(token || '').trim();
  if (!raw) {
    return { ok: false, auth_required: true, error: 'กรุณาเข้าสู่ระบบด้วยบัญชี HOSxP ก่อนใช้งาน' };
  }
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== 'v4') {
    return { ok: false, auth_required: true, error: 'เซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบ HOSxP ใหม่' };
  }
  const props = PropertiesService.getScriptProperties();
  const sessionSecret = (props.getProperty('SESSION_SECRET') || '').trim();
  if (!sessionSecret) {
    return { ok: false, auth_required: true, error: 'ระบบล็อกอินยังไม่พร้อมใช้งาน' };
  }
  const expectedSig = hmacSha256Hex_('v4.' + parts[1], sessionSecret);
  if (!constantTimeEqual_(parts[2].toLowerCase(), expectedSig)) {
    return { ok: false, auth_required: true, error: 'ลายเซ็นเซสชันไม่ถูกต้อง กรุณาเข้าสู่ระบบ HOSxP ใหม่' };
  }
  try {
    let b64 = parts[1];
    while (b64.length % 4 !== 0) b64 += '=';
    const jsonBytes = Utilities.base64DecodeWebSafe(b64);
    const payload = JSON.parse(Utilities.newBlob(jsonBytes).getDataAsString('UTF-8'));
    if (!payload.lk || payload.notice !== CONFIG.NOTICE_VERSION) {
      return { ok: false, auth_required: true, error: 'ข้อควรทราบมีการปรับปรุง กรุณาเข้าสู่ระบบใหม่' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || nowSec >= Number(payload.exp)) {
      return { ok: false, auth_required: true, error: 'เซสชันหมดอายุแล้ว กรุณาเข้าสู่ระบบ HOSxP ใหม่อีกครั้ง' };
    }
    const revokedBefore = Number(props.getProperty('SESSION_REVOKED_BEFORE') || '0');
    if (revokedBefore && Number(payload.iat || 0) < revokedBefore) {
      return { ok: false, auth_required: true, error: 'เซสชันถูกยกเลิกโดยผู้ดูแลระบบ กรุณาเข้าสู่ระบบ HOSxP ใหม่' };
    }
    if (checkActiveInSheet && !isLoginKeyPrefixActive_(String(payload.lk || ''))) {
      return { ok: false, auth_required: true, error: 'บัญชี HOSxP นี้ถูกปิดใช้งานหรือถอดออกจากระบบแล้ว' };
    }
    return { ok: true, user: payload };
  } catch (e) {
    return { ok: false, auth_required: true, error: 'ไม่สามารถอ่านข้อมูลเซสชันได้ กรุณาเข้าสู่ระบบใหม่' };
  }
}

/* ==================== AUTH SYNC HANDLER ==================== */

function handleSyncAuth_(body) {
  const authRes = verifyAdminAuth_(body, 'sync_auth', '', '');
  if (!authRes.ok) return authRes;
  const accounts = Array.isArray(body.accounts) ? body.accounts : [];
  const staffItems = Array.isArray(body.staff_directory) ? body.staff_directory : null;
  return applyStage1AuthSync_(accounts, staffItems, authRes.via);
}

function handleSyncAuthDialog_(body) {
  const token = cleanStr_(body.dialog_token, 128);
  if (!token || token.length < 32) {
    return { ok: false, error: 'โทเคนการซิงก์ไม่ถูกต้อง กรุณาปิดและเปิดหน้าต่างซิงก์ใหม่จากเมนู Google Sheets' };
  }
  const cache = CacheService.getScriptCache();
  const key = 'dialog_sync_' + token;
  if (cache.get(key) !== '1') {
    return { ok: false, error: 'โทเคนการซิงก์หมดอายุหรือถูกใช้ไปแล้ว กรุณาเปิดเมนูซิงก์ใหม่อีกครั้ง' };
  }
  cache.remove(key); // strictly single-use
  const accounts = Array.isArray(body.accounts) ? body.accounts : [];
  const staffItems = Array.isArray(body.staff_directory) ? body.staff_directory : null;
  return applyStage1AuthSync_(accounts, staffItems, 'sheet-dialog');
}

function applyStage1AuthSync_(accounts, staffItems, sourceLabel) {
  if (!accounts || !accounts.length) {
    return { ok: false, error: 'ไม่พบรายการบัญชี HOSxP สำหรับซิงก์' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const secrets = ensureAuthSecrets_();
    const pepper = secrets.pepper;
    const ss = getSpreadsheet_();
    const authSheet = getOrCreateSheet_(ss, CONFIG.AUTH_SHEET, AUTH_HEADERS);
    const nowStr = formatThaiIso_(new Date());

    const rows = [];
    const seenKeys = {};
    for (var i = 0; i < accounts.length; i++) {
      const a = accounts[i] || {};
      const uHash = cleanStr_(a.u_hash, 128).toLowerCase();
      const v1 = cleanStr_(a.v1, 128).toLowerCase();
      const v1Alt = cleanStr_(a.v1_alt, 128).toLowerCase();
      if (!uHash || !v1) continue;

      const loginKey = hmacSha256Hex_('lk:' + uHash, pepper);
      if (seenKeys[loginKey]) continue;
      seenKeys[loginKey] = true;

      const salt2 = sha256Hex_(Utilities.getUuid() + '|' + i + '|' + nowStr).slice(0, 32);
      const pwHash = pbkdf2HmacSha256Hex_(pepper + ':' + uHash + ':' + v1, salt2, CONFIG.PBKDF2_STAGE2_ITER);
      const pwHashAlt = v1Alt
        ? pbkdf2HmacSha256Hex_(pepper + ':' + uHash + ':' + v1Alt, salt2, CONFIG.PBKDF2_STAGE2_ITER)
        : '';

      rows.push([
        loginKey,
        salt2,
        pwHash,
        pwHashAlt,
        cleanStr_(a.full_name, 160),
        cleanStr_(a.position, 160),
        cleanStr_(a.department, 200),
        cleanStr_(a.active || 'Y', 2).toUpperCase() === 'N' ? 'N' : 'Y',
        nowStr
      ]);
    }

    if (!rows.length) {
      return { ok: false, error: 'ไม่มีบัญชีที่ถูกต้องในข้อมูลซิงก์' };
    }

    // Replace StaffAuth rows atomically so disabled HOSxP accounts are immediately removed
    const oldLastRow = authSheet.getLastRow();
    if (oldLastRow >= 2) {
      authSheet.getRange(2, 1, oldLastRow - 1, AUTH_HEADERS.length).clearContent();
    }
    authSheet.getRange(2, 1, rows.length, AUTH_HEADERS.length).setValues(rows);
    authSheet.getRange(2, 1, rows.length, 4).setNumberFormat('@');
    try {
      if (!authSheet.isSheetHidden()) authSheet.hideSheet();
    } catch (e) {}

    let staffTotal = 0;
    if (staffItems && staffItems.length) {
      const sRes = syncStaffDirectoryInternal_(ss, staffItems, nowStr);
      staffTotal = sRes.total;
    } else {
      const staffSheet = ss.getSheetByName(CONFIG.STAFF_SHEET);
      staffTotal = staffSheet ? Math.max(0, staffSheet.getLastRow() - 1) : 0;
    }

    return {
      ok: true,
      source: sourceLabel || 'sync',
      auth_count: rows.length,
      staff_total: staffTotal,
      synced_at: nowStr
    };
  } finally {
    lock.releaseLock();
  }
}

/* ==================== AUTHENTICATED REQUEST & TRACKING HANDLERS ==================== */

function handleAuthenticatedList_(body) {
  const sess = verifySessionToken_(body.session_token, true);
  if (!sess.ok) return sess;

  const all = readAllRequests_(submitterRef_(sess.user.lk), isAdminLoginKeyPrefix_(sess.user.lk));
  const statusFilter = cleanStr_(body.status);
  const deptFilter = cleanStr_(body.dept);
  const q = cleanStr_(body.q).toLowerCase();
  const limit = Math.min(Math.max(parseInt(body.limit || '150', 10) || 150, 1), 500);

  const stats = computeStats_(all);
  let items = all.slice().reverse();
  if (statusFilter && statusFilter !== 'all') {
    items = items.filter(function (r) { return r.status === statusFilter; });
  }
  if (deptFilter && deptFilter !== 'all') {
    items = items.filter(function (r) { return r.department === deptFilter; });
  }
  if (q) {
    items = items.filter(function (r) {
      return (
        String(r.request_id || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.report_title || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.department || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.requester_name || '').toLowerCase().indexOf(q) !== -1 ||
        String(r.report_category || '').toLowerCase().indexOf(q) !== -1
      );
    });
  }

  return {
    ok: true,
    stats: stats,
    total_matched: items.length,
    items: items.slice(0, limit).map(function (r) { return sanitizePublic_(r); })
  };
}

function handleAuthenticatedTrack_(body) {
  const sess = verifySessionToken_(body.session_token, true);
  if (!sess.ok) return sess;

  const id = cleanStr_(body.id || body.request_id, 60).toUpperCase();
  if (!id) return { ok: false, error: 'กรุณาระบุรหัสคำขอ (id)' };
  const all = readAllRequests_(submitterRef_(sess.user.lk), isAdminLoginKeyPrefix_(sess.user.lk));
  const found = all.find(function (r) { return String(r.request_id || '').toUpperCase() === id; });
  if (!found) return { ok: false, error: 'ไม่พบคำขอในบัญชีนี้ กรุณาตรวจรหัสหรือติดต่อฝ่ายสารสนเทศ' };
  const logs = readAuditForRequest_(found.request_id);
  return {
    ok: true,
    item: sanitizePublic_(found),
    history: logs
  };
}

function handleCreateRequest_(body) {
  // Honeypot spam guard
  if (body.website && String(body.website).trim() !== '') {
    return { ok: false, error: 'Invalid submission' };
  }

  // Strictly enforce valid HOSxP login session
  const sess = verifySessionToken_(body.session_token, true);
  if (!sess.ok) return sess;

  const required = [
    ['requester_name', 'ชื่อ-สกุลผู้ขอ'],
    ['requester_position', 'ตำแหน่งผู้ขอ'],
    ['department', 'หน่วยงาน/กลุ่มงาน'],
    ['phone', 'เบอร์โทรศัพท์ติดต่อ'],
    ['report_title', 'ชื่อรายงาน/หัวข้อเรื่อง'],
    ['purpose', 'วัตถุประสงค์'],
    ['delivery_channel', 'ช่องทางรับไฟล์'],
    ['deadline', 'กำหนดส่ง'],
    ['output_mode', 'ประเภทข้อมูลที่ต้องการ'],
    ['date_start', 'วันที่เริ่มต้น'],
    ['date_end', 'วันที่สิ้นสุด']
  ];

  for (var i = 0; i < required.length; i++) {
    var key = required[i][0];
    var label = required[i][1];
    if (!cleanStr_(body[key])) {
      return { ok: false, error: 'กรุณากรอก ' + label };
    }
  }

  if (![body.date_start, body.date_end, body.deadline].every(function (s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  })) return { ok: false, error: 'กรุณาตรวจสอบวันที่ให้ถูกต้อง' };
  if (cleanStr_(body.date_end) < cleanStr_(body.date_start)) {
    return { ok: false, error: 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น' };
  }
  const todayBkk = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
  if (cleanStr_(body.deadline) < todayBkk) {
    return { ok: false, error: 'กำหนดส่งต้องไม่เป็นวันที่ผ่านมาแล้ว กรุณาเลือกวันนี้หรือวันถัดไป' };
  }

  if ((Date.parse(body.deadline) - Date.parse(todayBkk)) <= 2 * 86400000 && !cleanStr_(body.urgency_reason)) {
    return { ok: false, error: 'กรุณาระบุเหตุผลที่ต้องการด่วน' };
  }
  const channel = cleanStr_(body.delivery_channel);
  if (['ส่งทาง LINE', 'ส่งทางอีเมล', 'โฟลเดอร์แชร์ รพ.', 'รับไฟล์ด้วยตนเอง'].indexOf(channel) < 0 ||
      (channel !== 'รับไฟล์ด้วยตนเอง' && !cleanStr_(body.delivery_contact)) ||
      (channel === 'ส่งทางอีเมล' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanStr_(body.delivery_contact)))) {
    return { ok: false, error: 'กรุณาตรวจสอบช่องทางและปลายทางรับไฟล์' };
  }
  if (!Array.isArray(body.service_points) || !listToText_(body.service_points)) {
    return { ok: false, error: 'กรุณาเลือกจุดบริการอย่างน้อยหนึ่งแห่ง' };
  }
  if (!cleanStr_(body.icd_mode) || !cleanStr_(body.icd_codes)) {
    return { ok: false, error: 'กรุณาระบุรหัสโรคหรือเลือกทุกโรค' };
  }
  const outputMode = cleanStr_(body.output_mode);
  if (outputMode !== 'individual_list' && outputMode !== 'summary_only') {
    return { ok: false, error: 'กรุณาเลือกประเภทข้อมูลที่ต้องการ' };
  }
  if (outputMode === 'individual_list') {
    if (!Array.isArray(body.dimensions_or_columns) || !listToText_(body.dimensions_or_columns)) {
      return { ok: false, error: 'เลือกอย่างน้อย 1 คอลัมน์ที่จำเป็น' };
    }
    const approval = cleanStr_(body.pdpa_approval_ref);
    const status = approval.split(' (เลขที่: ')[0];
    const validStatus = ['หัวหน้าหน่วยงานรับทราบและเห็นชอบแล้ว', 'มีบันทึกข้อความอนุมัติแล้ว',
      'อยู่ระหว่างขออนุมัติ / ขอให้ฝ่ายสารสนเทศพิจารณา'].indexOf(status) >= 0;
    const suffix = approval.slice(status.length);
    if (!validStatus || approval.length > 240 || ((suffix || status === 'มีบันทึกข้อความอนุมัติแล้ว') &&
        !/^ \(เลขที่: \S.*\)$/.test(suffix))) {
      return { ok: false, error: 'โปรดระบุสถานะการอนุมัติและเลขที่บันทึกกรณีมีบันทึกข้อความอนุมัติ' };
    }
    if (!cleanStr_(body.approver_name) || !cleanStr_(body.approver_position)) {
      return { ok: false, error: 'คำขอข้อมูลรายบุคคลต้องระบุชื่อและตำแหน่งหัวหน้าหน่วยงาน/ผู้อนุมัติ' };
    }
    if (body.pdpa_acknowledged !== true) {
      return { ok: false, error: 'กรุณายืนยันข้อตกลงคุ้มครองข้อมูลส่วนบุคคล (PDPA)' };
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getSpreadsheet_();
    const reqSheet = getOrCreateSheet_(ss, CONFIG.REQUESTS_SHEET, REQUEST_HEADERS);
    const auditSheet = getOrCreateSheet_(ss, CONFIG.AUDIT_SHEET, AUDIT_HEADERS);

    const now = new Date();
    const nowStr = formatThaiIso_(now);
    const requestId = generateNextRequestId_(reqSheet, now);

    const record = {
      request_id: requestId,
      created_at: nowStr,
      updated_at: nowStr,
      status: 'pending',
      status_note: 'รับคำขอเข้าสู่ระบบแล้ว รอฝ่ายสารสนเทศพิจารณาอนุมัติ',
      decided_by: '',
      requester_name: cleanStr_(body.requester_name, 160),
      requester_position: cleanStr_(body.requester_position, 160),
      department: cleanStr_(body.department, 200),
      phone: cleanStr_(body.phone, 60),
      email: cleanStr_(body.email, 200),
      report_title: cleanStr_(body.report_title, 300),
      purpose: cleanStr_(body.purpose, 1000),
      deadline: cleanStr_(body.deadline, 30),
      file_format: cleanStr_(body.file_format || 'Microsoft Excel (.xlsx)', 80),
      output_mode: outputMode,
      date_preset: cleanStr_(body.date_preset, 80),
      date_start: cleanStr_(body.date_start, 30),
      date_end: cleanStr_(body.date_end, 30),
      service_points: listToText_(body.service_points, 350),
      counting_unit: cleanStr_(body.counting_unit, 160),
      area_scope: cleanStr_(body.area_scope, 200),
      area_detail: cleanStr_(body.area_detail, 300),
      icd_mode: cleanStr_(body.icd_mode, 120),
      icd_codes: cleanStr_(body.icd_codes || 'ALL', 400),
      icd_match_type: cleanStr_(body.icd_match_type, 120),
      age_filter: cleanStr_(body.age_filter || 'ทุกช่วงอายุ', 140),
      vital_status_filter: cleanStr_(body.vital_status_filter || 'ทั้งหมด', 100),
      dimensions_or_columns: listToText_(body.dimensions_or_columns, 700),
      extra_conditions: cleanStr_(body.extra_conditions, 2000),
      approver_name: cleanStr_(body.approver_name, 160),
      approver_position: cleanStr_(body.approver_position, 160),
      pdpa_acknowledged: outputMode === 'individual_list' ? 'true' : 'false',
      webhook_status: 'pending',
      // v2.0 fields
      delivery_channel: cleanStr_(body.delivery_channel, 80),
      delivery_contact: cleanStr_(body.delivery_contact, 220),
      usage_scope: cleanStr_(body.usage_scope, 160),
      report_frequency: cleanStr_(body.report_frequency || 'ขอครั้งเดียว (One-time)', 80),
      urgency_reason: cleanStr_(body.urgency_reason, 400),
      reference_link: cleanStr_(body.reference_link, 400),
      compare_baseline: cleanStr_(body.compare_baseline, 160),
      report_category: cleanStr_(body.report_category || 'disease_stats', 60),
      category_details: cleanStr_(body.category_details, 600),
      ipd_date_basis: cleanStr_(body.ipd_date_basis, 120),
      shift_filter: cleanStr_(body.shift_filter || 'ทุกช่วงเวลา (24 ชม.)', 140),
      icd_exclude: cleanStr_(body.icd_exclude, 300),
      sex_filter: cleanStr_(body.sex_filter || 'ทุกเพศ', 60),
      pttype_filter: cleanStr_(body.pttype_filter || 'ทุกสิทธิการรักษา', 140),
      pdpa_approval_ref: outputMode === 'individual_list' ? cleanStr_(body.pdpa_approval_ref, 240) : ''
    };

    const owner = submitterRef_(sess.user.lk);
    const row = REQUEST_HEADERS.map(function (h) { return h === 'submitter_ref' ? owner : safeSheetVal_(record[h]); });
    reqSheet.appendRow(row);
    const rowIdx = reqSheet.getLastRow();

    const phoneCol = REQUEST_HEADERS.indexOf('phone') + 1;
    reqSheet.getRange(rowIdx, phoneCol).setNumberFormat('@').setValue(safeSheetVal_(record.phone));
    const contactCol = REQUEST_HEADERS.indexOf('delivery_contact') + 1;
    if (record.delivery_contact) {
      reqSheet.getRange(rowIdx, contactCol).setNumberFormat('@').setValue(safeSheetVal_(record.delivery_contact));
    }

    const authActor = cleanStr_(sess.user && sess.user.name) || record.requester_name;
    const auditNote = authActor.toLowerCase() === record.requester_name.toLowerCase()
      ? 'ยื่นคำขอใหม่ผ่านหน้าเว็บ (ยืนยันตัวตน HOSxP)'
      : 'ยื่นคำขอแทนโดย ' + authActor + ' (ยืนยันตัวตน HOSxP)';

    auditSheet.appendRow([
      nowStr,
      requestId,
      'create',
      '',
      'pending',
      safeSheetVal_(authActor),
      safeSheetVal_(auditNote)
    ]);

    // Send signed webhook to OpenBot (include authenticated submitter)
    const webhookRecord = Object.assign({}, record, { submitted_by_hosxp_user: authActor });
    const webhookStatus = sendOpenBotWebhook_(webhookRecord);
    record.webhook_status = webhookStatus;
    const whCol = REQUEST_HEADERS.indexOf('webhook_status') + 1;
    reqSheet.getRange(rowIdx, whCol).setValue(webhookStatus);

    return {
      ok: true,
      request_id: requestId,
      status: record.status,
      webhook_status: webhookStatus,
      item: sanitizePublic_(Object.assign({}, record, { is_mine: true }))
    };
  } finally {
    lock.releaseLock();
  }
}

function handleStaffDirectory_(body) {
  const sess = verifySessionToken_(body.session_token, true);
  const okAdmin = !sess.ok && (body.admin_pin || body.auth) && verifyAdminAuth_(body, 'staff_directory', '', '').ok;
  if (!sess.ok && !okAdmin) {
    return { ok: false, auth_required: true, error: 'กรุณาเข้าสู่ระบบด้วยบัญชี HOSxP ก่อนค้นหารายชื่อเจ้าหน้าที่' };
  }
  const items = readStaffDirectory_();
  return {
    ok: true,
    count: items.length,
    items: staffChoices_(items)
  };
}

function handleSyncStaff_(body) {
  const authRes = verifyAdminAuth_(body, 'sync_staff', '', '');
  if (!authRes.ok) return authRes;
  const incoming = Array.isArray(body.items) ? body.items : [];
  if (!incoming.length) return { ok: false, error: 'ไม่พบรายการเจ้าหน้าที่สำหรับซิงก์' };

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getSpreadsheet_();
    const res = syncStaffDirectoryInternal_(ss, incoming, formatThaiIso_(new Date()));
    return Object.assign({ ok: true }, res);
  } finally {
    lock.releaseLock();
  }
}

function syncStaffDirectoryInternal_(ss, incoming, nowStr) {
  const sheet = getOrCreateSheet_(ss, CONFIG.STAFF_SHEET, STAFF_HEADERS);
  const existingMap = {};
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, STAFF_HEADERS.length).getValues();
    for (var i = 0; i < rows.length; i++) {
      const name = cleanStr_(rows[i][0]);
      if (!name) continue;
      existingMap[name.toLowerCase()] = {
        rowIdx: i + 2,
        phone: cleanStr_(rows[i][3]),
        delivery_channel: cleanStr_(rows[i][4]),
        delivery_contact: cleanStr_(rows[i][5])
      };
    }
  }

  let added = 0;
  let updated = 0;
  const toAppend = [];

  for (var j = 0; j < incoming.length; j++) {
    const it = incoming[j] || {};
    const fullName = cleanStr_(it.full_name, 160);
    if (!fullName) continue;
    const pos = cleanStr_(it.position, 160);
    const dept = cleanStr_(it.department, 200);
    const key = fullName.toLowerCase();
    if (existingMap[key]) {
      const ex = existingMap[key];
      sheet.getRange(ex.rowIdx, 2, 1, 2).setValues([[pos || '', dept || '']]);
      sheet.getRange(ex.rowIdx, 7, 1, 2).setValues([['Y', nowStr]]);
      updated++;
    } else {
      toAppend.push([
        fullName,
        pos,
        dept,
        cleanStr_(it.phone, 60),
        cleanStr_(it.delivery_channel, 80),
        cleanStr_(it.delivery_contact, 220),
        'Y',
        nowStr
      ]);
      added++;
    }
  }

  if (toAppend.length) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, toAppend.length, STAFF_HEADERS.length).setValues(toAppend);
    sheet.getRange(startRow, 4, toAppend.length, 1).setNumberFormat('@');
    sheet.getRange(startRow, 6, toAppend.length, 1).setNumberFormat('@');
  }

  return { added: added, updated: updated, total: Math.max(0, sheet.getLastRow() - 1) };
}

function readStaffDirectory_() {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.STAFF_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, STAFF_HEADERS.length).getValues();
  const list = [];
  for (var i = 0; i < values.length; i++) {
    const fullName = cleanStr_(unescapeSheetVal_(values[i][0]));
    const active = cleanStr_(values[i][6] || 'Y').toUpperCase();
    if (!fullName || active === 'N') continue;
    list.push({
      full_name: fullName,
      position: cleanStr_(unescapeSheetVal_(values[i][1])),
      department: cleanStr_(unescapeSheetVal_(values[i][2])),
      phone: cleanStr_(unescapeSheetVal_(values[i][3])),
      delivery_channel: cleanStr_(unescapeSheetVal_(values[i][4])),
      delivery_contact: cleanStr_(unescapeSheetVal_(values[i][5]))
    });
  }
  return list;
}

/* ==================== ADMIN HANDLERS ==================== */

function handleAdminVerify_(body) {
  const auth = verifyAdminAuth_(body, 'admin_verify', '', '');
  if (auth.ok) {
    return {
      ok: true,
      via: auth.via,
      actor_name: auth.actor_name || '',
      pin_configured: true
    };
  }
  const props = PropertiesService.getScriptProperties();
  const hasPin = Boolean((props.getProperty('ADMIN_PIN_HASH') || '').trim());
  if (!hasPin && !body.session_token) {
    return {
      ok: false,
      pin_configured: false,
      error: 'กรุณาเข้าสู่ระบบด้วยบัญชี HOSxP ของผู้ดูแลระบบ (manza)'
    };
  }
  return {
    ok: false,
    pin_configured: hasPin,
    error: auth.error || 'ไม่มีสิทธิ์ผู้ดูแลระบบ'
  };
}

function handleUpdateStatus_(body) {
  const requestId = cleanStr_(body.request_id, 60).toUpperCase();
  const newStatus = cleanStr_(body.status, 30);
  const note = cleanStr_(body.status_note, 1000);

  if (!requestId) return { ok: false, error: 'กรุณาระบุ request_id' };
  if (CONFIG.ALLOWED_STATUSES.indexOf(newStatus) === -1) {
    return { ok: false, error: 'สถานะไม่ถูกต้อง: ' + newStatus };
  }

  const authRes = verifyAdminAuth_(body, 'update_status', requestId, newStatus);
  if (!authRes.ok) return authRes;
  const decidedBy = cleanStr_(body.decided_by || authRes.actor_name || 'ฝ่ายสารสนเทศ', 120);

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getSpreadsheet_();
    const reqSheet = getOrCreateSheet_(ss, CONFIG.REQUESTS_SHEET, REQUEST_HEADERS);
    const auditSheet = getOrCreateSheet_(ss, CONFIG.AUDIT_SHEET, AUDIT_HEADERS);

    const lastRow = reqSheet.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'ไม่พบคำขอในระบบ' };

    const colCount = Math.min(reqSheet.getLastColumn(), REQUEST_HEADERS.length);
    const values = reqSheet.getRange(2, 1, lastRow - 1, colCount).getValues();
    let targetRowIdx = -1;
    let currentObj = null;

    for (var i = 0; i < values.length; i++) {
      if (String(values[i][0] || '').trim().toUpperCase() === requestId) {
        targetRowIdx = i + 2;
        currentObj = rowToObject_(values[i]);
        break;
      }
    }

    if (targetRowIdx === -1) {
      return { ok: false, error: 'ไม่พบรหัสคำขอ ' + requestId };
    }

    const oldStatus = currentObj.status;
    const nowStr = formatThaiIso_(new Date());

    reqSheet.getRange(targetRowIdx, REQUEST_HEADERS.indexOf('updated_at') + 1).setValue(nowStr);
    reqSheet.getRange(targetRowIdx, REQUEST_HEADERS.indexOf('status') + 1).setValue(newStatus);
    reqSheet.getRange(targetRowIdx, REQUEST_HEADERS.indexOf('status_note') + 1).setValue(safeSheetVal_(note));
    reqSheet.getRange(targetRowIdx, REQUEST_HEADERS.indexOf('decided_by') + 1).setValue(safeSheetVal_(decidedBy));

    auditSheet.appendRow([
      nowStr,
      requestId,
      'update_status',
      oldStatus,
      newStatus,
      safeSheetVal_((authRes.actor_name || decidedBy) + ' (' + authRes.via + ')'),
      safeSheetVal_(note)
    ]);

    currentObj.updated_at = nowStr;
    currentObj.status = newStatus;
    currentObj.status_note = note;
    currentObj.decided_by = decidedBy;

    // v4.2: Notify OpenBot when admin marks request as "กำลังจัดทำ" (approved) on web (skip openbot-hmac to avoid loops)
    let webhookStatus = currentObj.webhook_status || '';
    if (newStatus === 'approved' && oldStatus !== 'approved' && authRes.via !== 'openbot-hmac') {
      const approvedPayload = Object.assign({}, currentObj, {
        previous_status: oldStatus,
        approved_via: authRes.via
      });
      webhookStatus = sendOpenBotWebhook_(approvedPayload, CONFIG.WEBHOOK_APPROVED_EVENT_TYPE);
      currentObj.webhook_status = webhookStatus;
      reqSheet.getRange(targetRowIdx, REQUEST_HEADERS.indexOf('webhook_status') + 1).setValue(webhookStatus);
    }

    return {
      ok: true,
      request_id: requestId,
      old_status: oldStatus,
      new_status: newStatus,
      webhook_attempted: newStatus === 'approved' && oldStatus !== 'approved' && authRes.via !== 'openbot-hmac',
      webhook_status: webhookStatus,
      item: sanitizePublic_(currentObj)
    };
  } finally {
    lock.releaseLock();
  }
}

function handleRetryWebhook_(body) {
  const requestId = cleanStr_(body.request_id, 60).toUpperCase();
  if (!requestId) return { ok: false, error: 'กรุณาระบุ request_id' };
  const authRes = verifyAdminAuth_(body, 'retry_webhook', requestId, '');
  if (!authRes.ok) return authRes;

  const ss = getSpreadsheet_();
  const reqSheet = getOrCreateSheet_(ss, CONFIG.REQUESTS_SHEET, REQUEST_HEADERS);
  const lastRow = reqSheet.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'ไม่พบคำขอในระบบ' };

  const colCount = Math.min(reqSheet.getLastColumn(), REQUEST_HEADERS.length);
  const values = reqSheet.getRange(2, 1, lastRow - 1, colCount).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] || '').trim().toUpperCase() === requestId) {
      const obj = rowToObject_(values[i]);
      const retryEventType = obj.status === 'approved'
        ? CONFIG.WEBHOOK_APPROVED_EVENT_TYPE
        : CONFIG.WEBHOOK_EVENT_TYPE;
      const status = sendOpenBotWebhook_(obj, retryEventType);
      reqSheet.getRange(i + 2, REQUEST_HEADERS.indexOf('webhook_status') + 1).setValue(status);
      return { ok: true, request_id: requestId, event_type: retryEventType, webhook_status: status };
    }
  }
  return { ok: false, error: 'ไม่พบรหัสคำขอ ' + requestId };
}

function handleSaveWebhookSecret_(body) {
  const authRes = verifyAdminAuth_(body, 'save_webhook_secret', '', '');
  if (!authRes.ok) return authRes;

  const secret = cleanStr_(body.webhook_secret, 512);
  if (!secret || secret.length < 16) {
    return { ok: false, error: 'รหัส Signing Secret สั้นเกินไปหรือไม่ถูกต้อง กรุณาคัดลอกให้ครบจากหน้า Routines ของ OpenBot' };
  }

  const props = PropertiesService.getScriptProperties();
  props.setProperty('OPENBOT_WEBHOOK_SECRET', secret);
  if (!props.getProperty('OPENBOT_WEBHOOK_URL')) {
    props.setProperty('OPENBOT_WEBHOOK_URL', CONFIG.DEFAULT_WEBHOOK_URL);
  }

  try {
    const ss = getSpreadsheet_();
    const auditSheet = getOrCreateSheet_(ss, CONFIG.AUDIT_SHEET, AUDIT_HEADERS);
    const actor = cleanStr_(authRes.actor_name || 'ผู้ดูแลระบบ', 120);
    auditSheet.appendRow([
      formatThaiIso_(new Date()),
      'SYSTEM',
      'save_webhook_secret',
      '',
      'configured',
      safeSheetVal_(actor + ' (' + authRes.via + ')'),
      'ตั้งค่า OpenBot Webhook Signing Secret ผ่านหน้าจัดการคำขอ'
    ]);
  } catch (e) {}

  let testResult = '';
  let testOk = false;
  if (body.run_test !== false) {
    testResult = sendOpenBotWebhook_(buildTestWebhookRecord_());
    testOk = String(testResult).indexOf('sent:') === 0;
  }

  return {
    ok: true,
    webhook_configured: true,
    test_result: testResult,
    test_ok: testOk
  };
}

function handleTestWebhook_(body) {
  const authRes = verifyAdminAuth_(body, 'test_webhook', '', '');
  if (!authRes.ok) return authRes;

  const props = PropertiesService.getScriptProperties();
  const hasSecret = Boolean((props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim());
  if (!hasSecret) {
    return {
      ok: false,
      webhook_configured: false,
      error: 'ยังไม่ได้บันทึกรหัส Signing Secret กรุณาวางรหัสก่อนทดสอบ'
    };
  }

  const testResult = sendOpenBotWebhook_(buildTestWebhookRecord_());
  const testOk = String(testResult).indexOf('sent:') === 0;
  return {
    ok: true,
    webhook_configured: true,
    test_result: testResult,
    test_ok: testOk
  };
}

/* ==================== ADMIN SECURITY & WEBHOOK ==================== */

function verifyAdminAuth_(body, action, requestId, status) {
  const props = PropertiesService.getScriptProperties();

  // Mode 0 (Primary): Authenticated HOSxP Admin Session (e.g. 'manza' - zero extra PIN needed)
  if (body.session_token) {
    const sess = verifySessionToken_(body.session_token, true);
    if (sess.ok && isAdminLoginKeyPrefix_(String((sess.user && sess.user.lk) || ''))) {
      return {
        ok: true,
        via: 'hosxp-admin',
        actor_name: cleanStr_(sess.user && sess.user.name) || 'ผู้ดูแลระบบ'
      };
    }
    if (!body.auth && !body.admin_pin) {
      return sess.ok
        ? { ok: false, error: 'บัญชี HOSxP นี้ไม่มีสิทธิ์ผู้ดูแลระบบ (เฉพาะผู้ดูแลระบบเท่านั้น)' }
        : sess;
    }
  }

  // Mode 1: HMAC-SHA256 signed request (used by OpenBot SQL agent / sync_hosxp_auth.py)
  if (body.auth && typeof body.auth === 'object') {
    const secret = (props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim();
    if (!secret) {
      return { ok: false, error: 'OPENBOT_WEBHOOK_SECRET ยังไม่ได้ตั้งค่าใน Google Sheets' };
    }
    const ts = Number(body.auth.ts || 0);
    const nonce = String(body.auth.nonce || '').trim();
    const sig = String(body.auth.sig || '').trim().toLowerCase();
    const nowSec = Math.floor(Date.now() / 1000);

    if (!ts || Math.abs(nowSec - ts) > 300) {
      return { ok: false, error: 'Timestamp หมดอายุ (เกิน 5 นาที)' };
    }
    if (!nonce || nonce.length < 8) {
      return { ok: false, error: 'Nonce ไม่ถูกต้อง' };
    }

    const cache = CacheService.getScriptCache();
    const nonceKey = 'hmac_nonce_' + nonce;
    if (cache.get(nonceKey)) {
      return { ok: false, error: 'Replay detected (nonce ซ้ำ)' };
    }

    const signBase = [String(ts), nonce, action, requestId || '', status || ''].join('.');
    const expected = hmacSha256Hex_(signBase, secret);
    if (!constantTimeEqual_(sig, expected)) {
      return { ok: false, error: 'ลายเซ็น HMAC ไม่ถูกต้อง' };
    }
    cache.put(nonceKey, '1', 600);
    return { ok: true, via: 'openbot-hmac' };
  }

  // Mode 2: Web Admin PIN (SHA-256 hash stored in ScriptProperties)
  const pin = String(body.admin_pin || '').trim();
  const storedHash = (props.getProperty('ADMIN_PIN_HASH') || '').trim();
  if (pin && storedHash) {
    const candidateHash = sha256Hex_('nakhu-pin-v1:' + pin);
    if (constantTimeEqual_(candidateHash, storedHash)) {
      return { ok: true, via: 'web-admin-pin' };
    }
    return { ok: false, error: 'รหัส Admin PIN ไม่ถูกต้อง' };
  }

  return { ok: false, error: 'ไม่มีสิทธิ์ดำเนินการ (ต้องยืนยันตัวตนผู้ดูแล)' };
}

function sendOpenBotWebhook_(record, eventType) {
  const props = PropertiesService.getScriptProperties();
  const url = (props.getProperty('OPENBOT_WEBHOOK_URL') || CONFIG.DEFAULT_WEBHOOK_URL).trim();
  const secret = (props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim();

  if (!url) return 'not_configured_url';
  if (!secret) return 'not_configured_secret';

  try {
    const ts = String(Math.floor(Date.now() / 1000));
    const deliveryId = 'nakhu-' + String(record.request_id || 'req').replace(/[^A-Za-z0-9._:-]/g, '') + '-' + ts + '-' + Math.floor(Math.random() * 10000);
    const typeStr = cleanStr_(eventType, 80) || CONFIG.WEBHOOK_EVENT_TYPE;

    const payloadObj = {
      type: typeStr,
      occurredAt: new Date().toISOString(),
      data: record
    };

    const rawBody = toAsciiJson_(payloadObj);
    const signInput = ts + '.' + deliveryId + '.' + rawBody;
    const signature = 'sha256=' + hmacSha256Hex_(signInput, secret);

    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: rawBody,
      headers: {
        'x-openbot-timestamp': ts,
        'x-openbot-delivery-id': deliveryId,
        'x-openbot-signature': signature
      },
      muteHttpExceptions: true
    });

    const code = response.getResponseCode();
    if (code === 202 || code === 200) {
      return 'sent:' + code;
    }
    const respText = String(response.getContentText() || '').slice(0, 120);
    return 'http_' + code + (respText ? ':' + respText : '');
  } catch (err) {
    return 'error:' + String(err && err.message ? err.message : err).slice(0, 120);
  }
}

/* ==================== PURE-JS PBKDF2-HMAC-SHA256 (FAST V8, RFC 2898) ==================== */

const SHA256_K_ = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function utf8ToUint8_(str) {
  const s = String(str);
  const out = [];
  for (var i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(++i);
      const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(out);
}

function sha256CompressBlock_(state, block, offset, w) {
  let a = state[0], b = state[1], c = state[2], d = state[3];
  let e = state[4], f = state[5], g = state[6], h = state[7];
  for (var i = 0; i < 16; i++) {
    const j = offset + (i << 2);
    w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
  }
  for (var i = 16; i < 64; i++) {
    const w15 = w[i - 15];
    const w2 = w[i - 2];
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }
  for (var i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + SHA256_K_[i] + w[i]) >>> 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) >>> 0;
    h = g; g = f; f = e; e = (d + t1) >>> 0;
    d = c; c = b; b = a; a = (t1 + t2) >>> 0;
  }
  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

function sha256Raw_(bytes) {
  const len = bytes.length;
  const totalLen = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(totalLen);
  buf.set(bytes, 0);
  buf[len] = 0x80;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  buf[totalLen - 8] = (bitLenHi >>> 24) & 0xff;
  buf[totalLen - 7] = (bitLenHi >>> 16) & 0xff;
  buf[totalLen - 6] = (bitLenHi >>> 8) & 0xff;
  buf[totalLen - 5] = bitLenHi & 0xff;
  buf[totalLen - 4] = (bitLenLo >>> 24) & 0xff;
  buf[totalLen - 3] = (bitLenLo >>> 16) & 0xff;
  buf[totalLen - 2] = (bitLenLo >>> 8) & 0xff;
  buf[totalLen - 1] = bitLenLo & 0xff;

  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const w = new Uint32Array(64);
  for (var off = 0; off < totalLen; off += 64) {
    sha256CompressBlock_(state, buf, off, w);
  }
  const out = new Uint8Array(32);
  for (var i = 0; i < 8; i++) {
    out[i * 4] = (state[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (state[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (state[i] >>> 8) & 0xff;
    out[i * 4 + 3] = state[i] & 0xff;
  }
  return out;
}

function pbkdf2HmacSha256Hex_(passwordStr, saltStr, iterations) {
  let keyBytes = utf8ToUint8_(passwordStr);
  if (keyBytes.length > 64) {
    keyBytes = sha256Raw_(keyBytes);
  }
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (var i = 0; i < 64; i++) {
    const kb = i < keyBytes.length ? keyBytes[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }

  // Precompute SHA-256 midstate after compressing ipad & opad blocks (2x faster!)
  const w = new Uint32Array(64);
  const iBase = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  sha256CompressBlock_(iBase, ipad, 0, w);

  const oBase = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  sha256CompressBlock_(oBase, opad, 0, w);

  const st = new Uint32Array(8);
  const blk32 = new Uint8Array(64); // Reusable block for 32-byte digest + padding (total msg = 64 + 32 = 96 bytes = 768 bits)
  blk32[32] = 0x80;
  blk32[62] = 0x03; // 768 = 0x0300
  blk32[63] = 0x00;

  function hmac32(msg32, out32) {
    st.set(iBase);
    blk32.set(msg32, 0);
    sha256CompressBlock_(st, blk32, 0, w);
    for (var k = 0; k < 8; k++) {
      blk32[k * 4] = (st[k] >>> 24) & 0xff;
      blk32[k * 4 + 1] = (st[k] >>> 16) & 0xff;
      blk32[k * 4 + 2] = (st[k] >>> 8) & 0xff;
      blk32[k * 4 + 3] = st[k] & 0xff;
    }
    st.set(oBase);
    sha256CompressBlock_(st, blk32, 0, w);
    for (var k = 0; k < 8; k++) {
      out32[k * 4] = (st[k] >>> 24) & 0xff;
      out32[k * 4 + 1] = (st[k] >>> 16) & 0xff;
      out32[k * 4 + 2] = (st[k] >>> 8) & 0xff;
      out32[k * 4 + 3] = st[k] & 0xff;
    }
  }

  // U1 = HMAC(key, salt || INT(1))
  const saltBytes = utf8ToUint8_(saltStr);
  const innerInit = new Uint8Array(64 + saltBytes.length + 4);
  innerInit.set(ipad, 0);
  innerInit.set(saltBytes, 64);
  innerInit[64 + saltBytes.length + 3] = 1;
  const innerHash = sha256Raw_(innerInit);

  const u = new Uint8Array(32);
  st.set(oBase);
  blk32.set(innerHash, 0);
  sha256CompressBlock_(st, blk32, 0, w);
  for (var k = 0; k < 8; k++) {
    u[k * 4] = (st[k] >>> 24) & 0xff;
    u[k * 4 + 1] = (st[k] >>> 16) & 0xff;
    u[k * 4 + 2] = (st[k] >>> 8) & 0xff;
    u[k * 4 + 3] = st[k] & 0xff;
  }

  const dk = new Uint8Array(u);
  const nextU = new Uint8Array(32);
  for (var iter = 1; iter < iterations; iter++) {
    hmac32(u, nextU);
    for (var b = 0; b < 32; b++) {
      u[b] = nextU[b];
      dk[b] ^= nextU[b];
    }
  }

  let hex = '';
  for (var x = 0; x < 32; x++) {
    hex += (dk[x] < 16 ? '0' : '') + dk[x].toString(16);
  }
  return hex;
}

/* ==================== HELPERS ==================== */

function generateNextRequestId_(sheet, now) {
  const bkk = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const parts = bkk.split('-');
  const yr = parseInt(parts[0], 10);
  const mo = parseInt(parts[1], 10);
  const fyBe = (mo >= 10 ? yr + 1 : yr) + 543;
  const prefix = 'REQ-' + String(fyBe).slice(-2) + '-';

  let maxNum = 0;
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      const val = String(ids[i][0] || '').trim();
      if (val.indexOf(prefix) === 0) {
        const n = parseInt(val.slice(prefix.length), 10);
        if (!isNaN(n) && n > maxNum) maxNum = n;
      }
    }
  }
  return prefix + String(maxNum + 1).padStart(4, '0');
}

// An admin read requires an explicit flag following successful role verification.
// Pre-upgrade rows have no reliable owner. They stay available to admins only.
function readAllRequests_(viewerRef, admin) {
  if (!viewerRef && admin !== true) return [];
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.REQUESTS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const colCount = Math.min(sheet.getLastColumn(), REQUEST_HEADERS.length);
  const ownerCol = REQUEST_HEADERS.indexOf('submitter_ref');
  const hasOwner = viewerRef && colCount > ownerCol &&
    sheet.getRange(1, ownerCol + 1).getValues()[0][0] === 'submitter_ref';
  if (viewerRef && !admin && !hasOwner) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, colCount).getValues();
  const list = [];
  for (var i = 0; i < values.length; i++) {
    if (!String(values[i][0] || '').trim()) continue;
    const mine = Boolean(hasOwner && values[i][ownerCol] === viewerRef);
    if (viewerRef && !admin && !mine) continue;
    const request = rowToObject_(values[i]);
    if (viewerRef) request.is_mine = mine;
    list.push(request);
  }
  return list;
}

function readAuditForRequest_(requestId) {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.AUDIT_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, AUDIT_HEADERS.length).getValues();
  const logs = [];
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][1] || '').trim().toUpperCase() === String(requestId).toUpperCase()) {
      const rawAction = String(values[i][2] || '');
      const rawActor = unescapeSheetVal_(values[i][5]);
      const cleanActor = rawAction === 'create'
        ? maskName_(rawActor)
        : rawActor.replace(/\s*\((openbot-hmac|web-admin-pin|hosxp-admin)\)\s*$/i, '');
      logs.push({
        timestamp: formatCellDate_(values[i][0]),
        action: rawAction,
        old_status: String(values[i][3] || ''),
        new_status: String(values[i][4] || ''),
        actor: cleanActor,
        note: unescapeSheetVal_(values[i][6])
      });
    }
  }
  return logs;
}

function rowToObject_(row) {
  const obj = {};
  for (var i = 0; i < REQUEST_HEADERS.length; i++) {
    const key = REQUEST_HEADERS[i];
    if (key === 'submitter_ref') continue;
    const val = i < row.length ? row[i] : '';
    if (key === 'created_at' || key === 'updated_at') {
      obj[key] = formatCellDate_(val);
    } else if (key === 'deadline' || key === 'date_start' || key === 'date_end') {
      obj[key] = formatCellYmd_(val);
    } else {
      obj[key] = unescapeSheetVal_(val);
    }
  }
  return obj;
}

function sanitizePublic_(r) {
  return {
    request_id: r.request_id,
    created_at: r.created_at,
    updated_at: r.updated_at,
    status: r.status,
    status_note: r.status_note,
    decided_by: r.decided_by,
    requester_display: maskName_(r.requester_name),
    is_mine: r.is_mine === true,
    department: r.department,
    report_title: r.report_title,
    report_category: r.report_category,
    category_details: r.category_details,
    report_frequency: r.report_frequency,
    usage_scope: r.usage_scope,
    compare_baseline: r.compare_baseline,
    deadline: r.deadline,
    file_format: r.file_format,
    output_mode: r.output_mode,
    dimensions_or_columns: r.dimensions_or_columns,
    date_preset: r.date_preset,
    date_start: r.date_start,
    date_end: r.date_end,
    ipd_date_basis: r.ipd_date_basis,
    service_points: r.service_points,
    shift_filter: r.shift_filter,
    counting_unit: r.counting_unit,
    area_scope: r.area_scope,
    area_detail: r.area_detail,
    icd_mode: r.icd_mode,
    icd_codes: r.icd_codes,
    icd_match_type: r.icd_match_type,
    icd_exclude: r.icd_exclude,
    sex_filter: r.sex_filter,
    age_filter: r.age_filter,
    pttype_filter: r.pttype_filter,
    vital_status_filter: r.vital_status_filter
  };
}

function computeStats_(list) {
  const s = { total: list.length, pending: 0, approved: 0, need_info: 0, completed: 0, rejected: 0 };
  for (var i = 0; i < list.length; i++) {
    const st = list[i].status;
    if (s.hasOwnProperty(st)) s[st]++;
  }
  return s;
}

function maskName_(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return '-';
  const parts = clean.split(/\s+/);
  if (parts.length <= 1) return clean;
  const last = parts[parts.length - 1];
  return parts.slice(0, parts.length - 1).join(' ') + ' ' + last.charAt(0) + '.';
}

function safeSheetVal_(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/^[=+\-@]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function unescapeSheetVal_(val) {
  if (val === null || val === undefined) return '';
  return String(val).replace(/^'([=+\-@])/, '$1');
}

function cleanStr_(val, maxLen) {
  let s = val === null || val === undefined ? '' : String(val).trim();
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  return s;
}

function listToText_(val, maxLen) {
  if (Array.isArray(val)) {
    return cleanStr_(val.map(function (v) { return String(v || '').trim(); }).filter(Boolean).join(', '), maxLen);
  }
  return cleanStr_(val, maxLen);
}

function formatThaiIso_(dateObj) {
  return Utilities.formatDate(dateObj, CONFIG.TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss'+07:00'");
}

function formatCellDate_(val) {
  if (val instanceof Date) return formatThaiIso_(val);
  return val === null || val === undefined ? '' : String(val);
}

function formatCellYmd_(val) {
  if (val instanceof Date) return Utilities.formatDate(val, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  return val === null || val === undefined ? '' : String(val);
}

function toAsciiJson_(obj) {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, function (ch) {
    return '\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
  });
}

function hmacSha256Hex_(inputStr, secretStr) {
  const sigBytes = Utilities.computeHmacSha256Signature(inputStr, secretStr, Utilities.Charset.UTF_8);
  return bytesToHex_(sigBytes);
}

function sha256Hex_(inputStr) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, inputStr, Utilities.Charset.UTF_8);
  return bytesToHex_(digest);
}

function md5Hex_(inputStr) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, inputStr, Utilities.Charset.UTF_8);
  return bytesToHex_(digest);
}

function bytesToHex_(bytes) {
  return bytes.map(function (b) {
    return ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2);
  }).join('');
}

function constantTimeEqual_(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (var i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
