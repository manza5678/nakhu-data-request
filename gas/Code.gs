/**
 * Nakhu Hospital Data Request Portal v3.0 - Google Apps Script Backend
 * Storage: Google Sheets (Requests + AuditLog + StaffDirectory)
 * Notification: OpenBot Signed Webhook (HMAC-SHA256)
 * Privacy: No HOSxP patient data or loginname is ever stored here;
 *          public endpoints hide requester phone, email, delivery_contact & approver info;
 *          StaffDirectory requires Hospital Staff Passcode (SHA-256 hash in ScriptProperties).
 */

const CONFIG = {
  SPREADSHEET_ID: '1pQ9gWkGBxoxsGPJo_FWIntEsQ-iOgeXpTlwTOBzbH64',
  REQUESTS_SHEET: 'Requests',
  AUDIT_SHEET: 'AuditLog',
  STAFF_SHEET: 'StaffDirectory',
  DEFAULT_WEBHOOK_URL: 'https://signal.openbot.run/v1/webhooks/91850758-3a6f-4cd4-90da-323f737143ed',
  WEBHOOK_EVENT_TYPE: 'data_request_created',
  TIMEZONE: 'Asia/Bangkok',
  ALLOWED_STATUSES: ['pending', 'approved', 'need_info', 'completed', 'rejected']
};

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
}

// Columns 1-34 preserved for v1 backward compatibility; columns 35-49 appended for v2.0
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
  'pdpa_approval_ref'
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

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ระบบขอข้อมูล รพ.นาคู')
    .addItem('1. ตั้งค่า / อัปเดตโครงสร้างชีต (Setup Sheets v3)', 'setupSheets')
    .addSeparator()
    .addItem('2. ตั้งค่า OpenBot Webhook Secret', 'promptWebhookSecret')
    .addItem('3. ตั้งค่า Admin PIN (สำหรับหน้าเว็บผู้ดูแล)', 'promptAdminPin')
    .addItem('4. ตั้งค่ารหัสกลาง รพ. (สำหรับค้นรายชื่อเจ้าหน้าที่)', 'promptStaffPasscode')
    .addSeparator()
    .addItem('5. ทดสอบส่ง Webhook เข้า OpenBot', 'testWebhookFromMenu')
    .addItem('6. ตรวจสถานะการตั้งค่าระบบ', 'showSystemStatus')
    .addToUi();
}

function setupSheets() {
  const ss = getSpreadsheet_();
  const reqSheet = getOrCreateSheet_(ss, CONFIG.REQUESTS_SHEET, REQUEST_HEADERS);
  const auditSheet = getOrCreateSheet_(ss, CONFIG.AUDIT_SHEET, AUDIT_HEADERS);
  const staffSheet = getOrCreateSheet_(ss, CONFIG.STAFF_SHEET, STAFF_HEADERS);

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
    47: 115, 48: 165, 49: 200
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
  auditSheet.setColumnWidth(6, 150);
  auditSheet.setColumnWidth(7, 320);

  // Format StaffDirectory sheet (private backend only; phone column formatted as plain text)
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

  // Ensure default webhook URL is saved in ScriptProperties if absent
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('OPENBOT_WEBHOOK_URL')) {
    props.setProperty('OPENBOT_WEBHOOK_URL', CONFIG.DEFAULT_WEBHOOK_URL);
  }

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
    SpreadsheetApp.getUi().alert('อัปเดตโครงสร้างชีต Requests (49 คอลัมน์), AuditLog และ StaffDirectory (v3.0) เรียบร้อยแล้วครับ');
  } catch (e) {}
  return { ok: true, columns: REQUEST_HEADERS.length, staff_columns: STAFF_HEADERS.length };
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
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setBackground('#2f3e9e').setFontColor('#ffffff').setFontWeight('bold').setWrap(true);
    return;
  }
  const currentCols = sheet.getLastColumn();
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
  ui.alert('บันทึก OpenBot Webhook Secret เรียบร้อยแล้วครับ ลองกด "4. ทดสอบส่ง Webhook เข้า OpenBot" เพื่อเช็กการเชื่อมต่อได้เลย');
}

function promptAdminPin() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(
    'ตั้งค่า Admin PIN สำหรับแท็บผู้ดูแลหน้าเว็บ',
    'กรอกรหัส PIN หรือรหัสผ่านที่ต้องการใช้กดอนุมัติ/ปฏิเสธบนหน้าเว็บ (อย่างน้อย 6 ตัวอักษร ระบบเก็บเฉพาะค่าแฮช SHA-256):',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const pin = (res.getResponseText() || '').trim();
  if (pin.length < 6) {
    ui.alert('กรุณาตั้งรหัสอย่างน้อย 6 ตัวอักษรครับ');
    return;
  }
  const hash = sha256Hex_('nakhu-pin-v1:' + pin);
  PropertiesService.getScriptProperties().setProperty('ADMIN_PIN_HASH', hash);
  ui.alert('ตั้งค่า Admin PIN เรียบร้อยแล้วครับ สามารถใช้ปลดล็อกแท็บผู้ดูแลบนหน้าเว็บได้ทันที');
}

function promptStaffPasscode() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(
    'ตั้งค่ารหัสกลาง รพ. (สำหรับค้นรายชื่อเจ้าหน้าที่)',
    'กรอกรหัสกลางที่ต้องการแจกให้เจ้าหน้าที่ รพ.นาคู ใช้ปลดล็อกช่องค้นหารายชื่อบนหน้าเว็บ (อย่างน้อย 4 ตัวอักษร ระบบเก็บเฉพาะค่าแฮช SHA-256):',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const code = (res.getResponseText() || '').trim();
  if (code.length < 4) {
    ui.alert('กรุณาตั้งรหัสกลางอย่างน้อย 4 ตัวอักษรครับ');
    return;
  }
  const hash = sha256Hex_('nakhu-staff-v1:' + code);
  PropertiesService.getScriptProperties().setProperty('STAFF_PASSCODE_HASH', hash);
  ui.alert('บันทึกรหัสกลาง รพ. เรียบร้อยแล้วครับ เจ้าหน้าที่สามารถใช้รหัสนี้ปลดล็อกช่องค้นหาชื่อ-สกุลบนหน้าเว็บได้ทันที');
}

function showSystemStatus() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('OPENBOT_WEBHOOK_URL') || CONFIG.DEFAULT_WEBHOOK_URL;
  const hasSecret = Boolean((props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim());
  const hasPin = Boolean((props.getProperty('ADMIN_PIN_HASH') || '').trim());
  const hasStaffCode = Boolean((props.getProperty('STAFF_PASSCODE_HASH') || '').trim());
  const ss = getSpreadsheet_();
  const reqSheet = ss.getSheetByName(CONFIG.REQUESTS_SHEET);
  const staffSheet = ss.getSheetByName(CONFIG.STAFF_SHEET);
  const count = reqSheet ? Math.max(0, reqSheet.getLastRow() - 1) : 0;
  const staffCount = staffSheet ? Math.max(0, staffSheet.getLastRow() - 1) : 0;

  ui.alert(
    'สถานะระบบขอข้อมูล รพ.นาคู (v3.0)\n\n' +
    '• จำนวนคำขอในระบบ: ' + count + ' รายการ\n' +
    '• จำนวนรายชื่อเจ้าหน้าที่ (StaffDirectory): ' + staffCount + ' รายชื่อ\n' +
    '• รหัสกลาง รพ. (ค้นรายชื่อ): ' + (hasStaffCode ? 'ตั้งค่าแล้ว (พร้อมปลดล็อกบนเว็บ)' : 'ยังไม่ตั้งค่า (กดเมนูข้อ 4)') + '\n' +
    '• Webhook URL: ' + url + '\n' +
    '• Webhook Secret: ' + (hasSecret ? 'ตั้งค่าแล้ว (พร้อมส่งแจ้งเตือน)' : 'ยังไม่ตั้งค่า (กดเมนูข้อ 2)') + '\n' +
    '• Web Admin PIN: ' + (hasPin ? 'ตั้งค่าแล้ว' : 'ยังไม่ตั้งค่า (ไม่บังคับ หากสั่งอนุมัติผ่านแชต OpenBot อย่างเดียว)')
  );
}

function testWebhookFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const sample = {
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
    report_title: '[TEST] ทดสอบการแจ้งเตือนจากระบบเว็บขอข้อมูล รพ.นาคู (v2.0)',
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
    extra_conditions: 'ข้อความทดสอบจากเมนู Google Sheets ไม่ต้องดึงข้อมูลจาก HOSxP',
    approver_name: '-',
    approver_position: '-',
    pdpa_approval_ref: '',
    pdpa_acknowledged: 'true'
  };
  const result = sendOpenBotWebhook_(sample);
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
      const staffSheet = ss.getSheetByName(CONFIG.STAFF_SHEET);
      const staffCount = staffSheet ? Math.max(0, staffSheet.getLastRow() - 1) : 0;
      return jsonOut_({
        ok: true,
        service: 'nakhu-data-request',
        version: '3.0.0',
        webhook_configured: Boolean((props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim()),
        admin_pin_configured: Boolean((props.getProperty('ADMIN_PIN_HASH') || '').trim()),
        staff_passcode_configured: Boolean((props.getProperty('STAFF_PASSCODE_HASH') || '').trim()),
        staff_count: staffCount,
        server_time: formatThaiIso_(new Date())
      });
    }

    if (action === 'list') {
      const all = readAllRequests_();
      const statusFilter = (params.status || '').trim();
      const deptFilter = (params.dept || '').trim();
      const q = (params.q || '').trim().toLowerCase();
      const limit = Math.min(Math.max(parseInt(params.limit || '150', 10) || 150, 1), 500);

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

      return jsonOut_({
        ok: true,
        stats: stats,
        total_matched: items.length,
        items: items.slice(0, limit).map(sanitizePublic_)
      });
    }

    if (action === 'track') {
      const id = (params.id || '').trim().toUpperCase();
      if (!id) return jsonOut_({ ok: false, error: 'กรุณาระบุรหัสคำขอ (id)' });
      const all = readAllRequests_();
      const found = all.find(function (r) { return String(r.request_id || '').toUpperCase() === id; });
      if (!found) return jsonOut_({ ok: false, error: 'ไม่พบรหัสคำขอ ' + id });
      const logs = readAuditForRequest_(found.request_id);
      return jsonOut_({
        ok: true,
        item: sanitizePublic_(found),
        history: logs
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

    if (action === 'create') {
      return jsonOut_(handleCreateRequest_(body));
    }
    if (action === 'staff_directory') {
      return jsonOut_(handleStaffDirectory_(body));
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
      const all = readAllRequests_().slice().reverse();
      return jsonOut_({
        ok: true,
        auth_via: authRes.via,
        stats: computeStats_(all),
        items: all
      });
    }
    if (action === 'admin_get') {
      const id = String(body.request_id || '').trim().toUpperCase();
      const authRes = verifyAdminAuth_(body, 'admin_get', id, '');
      if (!authRes.ok) return jsonOut_(authRes);
      const all = readAllRequests_();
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

    return jsonOut_({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

/* ==================== ACTION HANDLERS ==================== */

function handleCreateRequest_(body) {
  // Honeypot spam guard
  if (body.website && String(body.website).trim() !== '') {
    return { ok: false, error: 'Invalid submission' };
  }

  const required = [
    ['requester_name', 'ชื่อ-สกุลผู้ขอ'],
    ['requester_position', 'ตำแหน่งผู้ขอ'],
    ['department', 'หน่วยงาน/กลุ่มงาน'],
    ['phone', 'เบอร์โทรศัพท์ติดต่อ'],
    ['report_title', 'ชื่อรายงาน/หัวข้อเรื่อง'],
    ['purpose', 'วัตถุประสงค์'],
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

  const outputMode = cleanStr_(body.output_mode);
  if (outputMode === 'individual_list') {
    if (!cleanStr_(body.approver_name) || !cleanStr_(body.approver_position)) {
      return { ok: false, error: 'คำขอข้อมูลรายบุคคลต้องระบุชื่อและตำแหน่งหัวหน้าหน่วยงาน/ผู้อนุมัติ' };
    }
    if (String(body.pdpa_acknowledged) !== 'true' && body.pdpa_acknowledged !== true) {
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
      pdpa_acknowledged: (body.pdpa_acknowledged === true || String(body.pdpa_acknowledged) === 'true') ? 'true' : 'false',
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
      pdpa_approval_ref: cleanStr_(body.pdpa_approval_ref, 240)
    };

    const row = REQUEST_HEADERS.map(function (h) { return record[h]; });
    reqSheet.appendRow(row);
    const rowIdx = reqSheet.getLastRow();

    // Prevent Google Sheets from mangling phone numbers as numbers
    const phoneCol = REQUEST_HEADERS.indexOf('phone') + 1;
    reqSheet.getRange(rowIdx, phoneCol).setNumberFormat('@').setValue(record.phone);
    const contactCol = REQUEST_HEADERS.indexOf('delivery_contact') + 1;
    if (record.delivery_contact) {
      reqSheet.getRange(rowIdx, contactCol).setNumberFormat('@').setValue(record.delivery_contact);
    }

    auditSheet.appendRow([
      nowStr,
      requestId,
      'create',
      '',
      'pending',
      record.requester_name,
      'ยื่นคำขอใหม่ผ่านหน้าเว็บ (v3.0)'
    ]);

    // If requester unlocked with valid Hospital Staff Passcode, auto-save/update their contact in StaffDirectory
    if (verifyStaffPasscode_(body.staff_passcode)) {
      try {
        learnStaffContact_(ss, record, nowStr);
      } catch (e) {}
    }

    // Send signed webhook to OpenBot
    const webhookStatus = sendOpenBotWebhook_(record);
    record.webhook_status = webhookStatus;
    const whCol = REQUEST_HEADERS.indexOf('webhook_status') + 1;
    reqSheet.getRange(rowIdx, whCol).setValue(webhookStatus);

    return {
      ok: true,
      request_id: requestId,
      status: record.status,
      webhook_status: webhookStatus,
      item: sanitizePublic_(record)
    };
  } finally {
    lock.releaseLock();
  }
}

function verifyStaffPasscode_(code) {
  const clean = String(code || '').trim();
  if (!clean) return false;
  const props = PropertiesService.getScriptProperties();
  const storedHash = (props.getProperty('STAFF_PASSCODE_HASH') || '').trim();
  if (!storedHash) return false;
  const candidate = sha256Hex_('nakhu-staff-v1:' + clean);
  return constantTimeEqual_(candidate, storedHash);
}

function handleStaffDirectory_(body) {
  const props = PropertiesService.getScriptProperties();
  const storedHash = (props.getProperty('STAFF_PASSCODE_HASH') || '').trim();
  if (!storedHash) {
    return {
      ok: false,
      passcode_configured: false,
      error: 'ยังไม่ได้ตั้งค่ารหัสกลาง รพ. ใน Google Sheets (ตั้งได้ที่เมนู "ระบบขอข้อมูล รพ.นาคู > 4. ตั้งค่ารหัสกลาง รพ.")'
    };
  }
  const okCode = verifyStaffPasscode_(body.staff_passcode);
  const okAdmin = !okCode && (body.admin_pin || body.auth) && verifyAdminAuth_(body, 'staff_directory', '', '').ok;
  if (!okCode && !okAdmin) {
    return { ok: false, passcode_configured: true, error: 'รหัสกลาง รพ. ไม่ถูกต้อง' };
  }
  const items = readStaffDirectory_();
  return {
    ok: true,
    count: items.length,
    items: items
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

    const nowStr = formatThaiIso_(new Date());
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
        // Preserve existing phone & delivery contact stored in Sheets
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

    return { ok: true, added: added, updated: updated, total: Math.max(0, sheet.getLastRow() - 1) };
  } finally {
    lock.releaseLock();
  }
}

function readStaffDirectory_() {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.STAFF_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, STAFF_HEADERS.length).getValues();
  const list = [];
  for (var i = 0; i < values.length; i++) {
    const fullName = cleanStr_(values[i][0]);
    const active = cleanStr_(values[i][6] || 'Y').toUpperCase();
    if (!fullName || active === 'N') continue;
    list.push({
      full_name: fullName,
      position: cleanStr_(values[i][1]),
      department: cleanStr_(values[i][2]),
      phone: cleanStr_(values[i][3]),
      delivery_channel: cleanStr_(values[i][4]),
      delivery_contact: cleanStr_(values[i][5])
    });
  }
  return list;
}

function learnStaffContact_(ss, record, nowStr) {
  const sheet = ss.getSheetByName(CONFIG.STAFF_SHEET);
  if (!sheet || !record.requester_name) return;
  const targetKey = record.requester_name.toLowerCase();
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, STAFF_HEADERS.length).getValues();
    for (var i = 0; i < values.length; i++) {
      if (cleanStr_(values[i][0]).toLowerCase() === targetKey) {
        const rowIdx = i + 2;
        if (record.requester_position && !cleanStr_(values[i][1])) {
          sheet.getRange(rowIdx, 2).setValue(record.requester_position);
        }
        if (record.department && !cleanStr_(values[i][2])) {
          sheet.getRange(rowIdx, 3).setValue(record.department);
        }
        if (record.phone) {
          sheet.getRange(rowIdx, 4).setNumberFormat('@').setValue(record.phone);
        }
        if (record.delivery_channel) {
          sheet.getRange(rowIdx, 5).setValue(record.delivery_channel);
        }
        if (record.delivery_contact) {
          sheet.getRange(rowIdx, 6).setNumberFormat('@').setValue(record.delivery_contact);
        }
        sheet.getRange(rowIdx, 8).setValue(nowStr);
        return;
      }
    }
  }
  // If valid hospital staff member was not in directory yet, append for future lookup
  sheet.appendRow([
    record.requester_name,
    record.requester_position,
    record.department,
    record.phone,
    record.delivery_channel,
    record.delivery_contact,
    'Y',
    nowStr
  ]);
  const r = sheet.getLastRow();
  sheet.getRange(r, 4).setNumberFormat('@').setValue(record.phone);
  if (record.delivery_contact) sheet.getRange(r, 6).setNumberFormat('@').setValue(record.delivery_contact);
}

function handleAdminVerify_(body) {
  const props = PropertiesService.getScriptProperties();
  const hasPin = Boolean((props.getProperty('ADMIN_PIN_HASH') || '').trim());
  if (!hasPin) {
    return {
      ok: false,
      pin_configured: false,
      error: 'ยังไม่ได้ตั้งค่า Admin PIN ใน Google Sheets (ตั้งได้ที่เมนู "ระบบขอข้อมูล รพ.นาคู > 3. ตั้งค่า Admin PIN")'
    };
  }
  const auth = verifyAdminAuth_(body, 'admin_verify', '', '');
  return {
    ok: auth.ok,
    pin_configured: true,
    error: auth.ok ? '' : 'รหัส Admin PIN ไม่ถูกต้อง'
  };
}

function handleUpdateStatus_(body) {
  const requestId = cleanStr_(body.request_id, 60).toUpperCase();
  const newStatus = cleanStr_(body.status, 30);
  const note = cleanStr_(body.status_note, 1000);
  const decidedBy = cleanStr_(body.decided_by || 'ฝ่ายสารสนเทศ', 120);

  if (!requestId) return { ok: false, error: 'กรุณาระบุ request_id' };
  if (CONFIG.ALLOWED_STATUSES.indexOf(newStatus) === -1) {
    return { ok: false, error: 'สถานะไม่ถูกต้อง: ' + newStatus };
  }

  const authRes = verifyAdminAuth_(body, 'update_status', requestId, newStatus);
  if (!authRes.ok) return authRes;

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
    reqSheet.getRange(targetRowIdx, REQUEST_HEADERS.indexOf('status_note') + 1).setValue(note);
    reqSheet.getRange(targetRowIdx, REQUEST_HEADERS.indexOf('decided_by') + 1).setValue(decidedBy);

    auditSheet.appendRow([
      nowStr,
      requestId,
      'update_status',
      oldStatus,
      newStatus,
      decidedBy + ' (' + authRes.via + ')',
      note
    ]);

    currentObj.updated_at = nowStr;
    currentObj.status = newStatus;
    currentObj.status_note = note;
    currentObj.decided_by = decidedBy;

    return {
      ok: true,
      request_id: requestId,
      old_status: oldStatus,
      new_status: newStatus,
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
      const status = sendOpenBotWebhook_(obj);
      reqSheet.getRange(i + 2, REQUEST_HEADERS.indexOf('webhook_status') + 1).setValue(status);
      return { ok: true, request_id: requestId, webhook_status: status };
    }
  }
  return { ok: false, error: 'ไม่พบรหัสคำขอ ' + requestId };
}

/* ==================== SECURITY & WEBHOOK ==================== */

function verifyAdminAuth_(body, action, requestId, status) {
  const props = PropertiesService.getScriptProperties();

  // Mode 1: HMAC-SHA256 signed request (used by OpenBot SQL agent using shared webhook secret)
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

function sendOpenBotWebhook_(record) {
  const props = PropertiesService.getScriptProperties();
  const url = (props.getProperty('OPENBOT_WEBHOOK_URL') || CONFIG.DEFAULT_WEBHOOK_URL).trim();
  const secret = (props.getProperty('OPENBOT_WEBHOOK_SECRET') || '').trim();

  if (!url) return 'not_configured_url';
  if (!secret) return 'not_configured_secret';

  try {
    const ts = String(Math.floor(Date.now() / 1000));
    const deliveryId = 'nakhu-' + String(record.request_id || 'req').replace(/[^A-Za-z0-9._:-]/g, '') + '-' + ts + '-' + Math.floor(Math.random() * 10000);

    const payloadObj = {
      type: CONFIG.WEBHOOK_EVENT_TYPE,
      occurredAt: new Date().toISOString(),
      data: record
    };

    // Pure ASCII JSON guarantees identical bytes between HMAC calculation and UrlFetchApp payload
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
  return prefix + ('0000' + (maxNum + 1)).slice(-4);
}

function readAllRequests_() {
  const ss = getSpreadsheet_();
  const sheet = ss.getSheetByName(CONFIG.REQUESTS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const colCount = Math.min(sheet.getLastColumn(), REQUEST_HEADERS.length);
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, colCount).getValues();
  const list = [];
  for (var i = 0; i < values.length; i++) {
    if (!String(values[i][0] || '').trim()) continue;
    list.push(rowToObject_(values[i]));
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
      const rawActor = String(values[i][5] || '');
      const cleanActor = rawAction === 'create'
        ? maskName_(rawActor)
        : rawActor.replace(/\s*\((openbot-hmac|web-admin-pin)\)\s*$/i, '');
      logs.push({
        timestamp: formatCellDate_(values[i][0]),
        action: rawAction,
        old_status: String(values[i][3] || ''),
        new_status: String(values[i][4] || ''),
        actor: cleanActor,
        note: String(values[i][6] || '')
      });
    }
  }
  return logs;
}

function rowToObject_(row) {
  const obj = {};
  for (var i = 0; i < REQUEST_HEADERS.length; i++) {
    const key = REQUEST_HEADERS[i];
    const val = i < row.length ? row[i] : '';
    if (key === 'created_at' || key === 'updated_at') {
      obj[key] = formatCellDate_(val);
    } else if (key === 'deadline' || key === 'date_start' || key === 'date_end') {
      obj[key] = formatCellYmd_(val);
    } else {
      obj[key] = val === null || val === undefined ? '' : String(val);
    }
  }
  return obj;
}

function sanitizePublic_(r) {
  // Never expose requester phone, email, delivery_contact, full name, approver or PDPA memo details on public endpoints
  return {
    request_id: r.request_id,
    created_at: r.created_at,
    updated_at: r.updated_at,
    status: r.status,
    status_note: r.status_note,
    decided_by: r.decided_by,
    requester_display: maskName_(r.requester_name),
    department: r.department,
    report_title: r.report_title,
    report_category: r.report_category,
    category_details: r.category_details,
    report_frequency: r.report_frequency,
    usage_scope: r.usage_scope,
    deadline: r.deadline,
    file_format: r.file_format,
    output_mode: r.output_mode,
    date_preset: r.date_preset,
    date_start: r.date_start,
    date_end: r.date_end,
    ipd_date_basis: r.ipd_date_basis,
    service_points: r.service_points,
    shift_filter: r.shift_filter,
    counting_unit: r.counting_unit,
    area_scope: r.area_scope,
    icd_mode: r.icd_mode,
    icd_codes: r.icd_codes,
    icd_exclude: r.icd_exclude,
    sex_filter: r.sex_filter,
    pttype_filter: r.pttype_filter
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
