/* Nakhu Hospital Data Request Portal v4.1 - Mandatory HOSxP Login + Zero-PIN HOSxP Admin + Searchable Lookups */
(function () {
  'use strict';

  const API_URL = (window.NAKHU_CONFIG && window.NAKHU_CONFIG.API_URL || '').trim();
  const STATUS_META = {
    pending: { label: 'รอพิจารณาอนุมัติ', cls: 'status-pending' },
    approved: { label: 'อนุมัติแล้ว / กำลังจัดทำ', cls: 'status-approved' },
    need_info: { label: 'ขอข้อมูลเพิ่มเติม', cls: 'status-need_info' },
    completed: { label: 'เสร็จเรียบร้อย', cls: 'status-completed' },
    rejected: { label: 'ไม่อนุมัติ', cls: 'status-rejected' }
  };

  const CATEGORY_META = {
    disease_stats: { label: 'สถิติตามโรค', icon: '🩺' },
    ranking: { label: 'จัดอันดับ Top N', icon: '🏆' },
    refer_out: { label: 'ส่งต่อ Refer-Out', icon: '🚑' },
    kpi_time: { label: 'ตัวชี้วัด / เวลา', icon: '⏱️' },
    clinical_other: { label: 'แล็บ / ยา / อื่นๆ', icon: '🧪' }
  };

  const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const RECENT_KEY = 'nakhu_recent_request_ids_v1';
  const THEME_KEY = 'nakhu_theme_v1';
  const RECENT_PHONES_KEY = 'nakhu_recent_phones_v4';
  const SESSION_KEY = 'nakhu_hosxp_session_v4';

  let cachedPublicItems = [];
  let cachedAdminItems = [];
  let currentAdminPin = sessionStorage.getItem('nakhu_admin_pin') || '';
  let backendAdminPinConfigured = false;
  let filterMineOnly = false;
  let currentSessionToken = '';
  let currentUser = null;
  let pendingTrackId = '';
  let staffDirectory = [];
  let lookupsData = null;
  let lookupsLoaded = false;
  let activeAdminReqId = '';
  let lastReceiptId = '';
  let dynamicDatePresets = {};

  const cb = {};

  const $ = (id) => document.getElementById(id);

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatThaiDate(ymd) {
    if (!ymd) return '-';
    const m = String(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(ymd);
    const y = parseInt(m[1], 10) + 543;
    const mo = parseInt(m[2], 10) - 1;
    const d = parseInt(m[3], 10);
    return `${d} ${THAI_MONTHS[mo] || ''} ${y}`;
  }

  function formatThaiDateTime(iso) {
    if (!iso) return '-';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return formatThaiDate(iso);
    return `${formatThaiDate(m[1] + '-' + m[2] + '-' + m[3])} ${m[4]}:${m[5]} น.`;
  }

  function statusBadgeHtml(status) {
    const meta = STATUS_META[status] || { label: status || '-', cls: 'status-pending' };
    return `<span class="status-badge ${meta.cls}">${escapeHtml(meta.label)}</span>`;
  }

  function modeBadgeHtml(mode) {
    if (mode === 'individual_list') {
      return '<span class="mode-badge mode-individual">รายบุคคล (PDPA)</span>';
    }
    return '<span class="mode-badge mode-summary">เฉพาะยอดสรุป</span>';
  }

  function categoryLabel(cat) {
    const meta = CATEGORY_META[cat];
    return meta ? `${meta.icon} ${meta.label}` : (cat || 'สถิติตามโรค');
  }

  function categoryBadgeHtml(cat) {
    if (!cat) return '';
    return `<span class="cat-badge">${escapeHtml(categoryLabel(cat))}</span>`;
  }

  function toYmd(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function daysUntil(ymd) {
    if (!ymd) return 999;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(ymd + 'T00:00:00');
    return Math.round((target - today) / 86400000);
  }

  /* ==================== THEME & TABS ==================== */
  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    const theme = saved || 'light';
    document.documentElement.setAttribute('data-theme', theme);
    $('theme-toggle').textContent = theme === 'dark' ? '☀️' : '🌙';
    $('theme-toggle').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem(THEME_KEY, next);
      $('theme-toggle').textContent = next === 'dark' ? '☀️' : '🌙';
    });
  }

  function isCurrentUserAdmin() {
    return Boolean((currentUser && currentUser.is_admin) || currentAdminPin);
  }

  window.switchTab = function switchTab(tab) {
    if (!currentSessionToken) return;
    if (tab === 'admin' && $('tab-btn-admin').classList.contains('hidden')) {
      tab = 'request';
    }
    ['request', 'track', 'admin'].forEach((t) => {
      $('view-' + t).classList.toggle('active', t === tab);
      $('tab-btn-' + t).classList.toggle('active', t === tab);
    });
    if (tab === 'track') {
      loadPublicRequests();
    } else if (tab === 'admin' && isCurrentUserAdmin()) {
      loadAdminRequests();
    }
  };

  /* ==================== API CALLS ==================== */
  async function apiGet(params) {
    if (!API_URL) throw new Error('ยังไม่ได้ตั้งค่า API_URL ใน config.js');
    const qs = new URLSearchParams(params).toString();
    const url = API_URL + (API_URL.includes('?') ? '&' : '?') + qs;
    const res = await fetch(url, { method: 'GET', redirect: 'follow' });
    if (!res.ok) throw new Error('เซิร์ฟเวอร์ตอบกลับสถานะ ' + res.status);
    return res.json();
  }

  async function apiPost(payload) {
    if (!API_URL) throw new Error('ยังไม่ได้ตั้งค่า API_URL ใน config.js');
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    });
    if (!res.ok) throw new Error('เซิร์ฟเวอร์ตอบกลับสถานะ ' + res.status);
    return res.json();
  }

  async function checkBackendStatus() {
    const dot = $('api-dot');
    const text = $('api-status-text');
    const lDot = $('login-api-dot');
    const lText = $('login-api-text');
    if (!API_URL) {
      $('api-missing-alert').classList.remove('hidden');
      if (dot) dot.className = 'conn-dot warn';
      if (text) text.textContent = 'รอเชื่อม URL หลังบ้าน';
      if (lDot) lDot.className = 'conn-dot warn';
      if (lText) lText.textContent = 'ยังไม่ได้เชื่อม URL หลังบ้าน';
      return;
    }
    try {
      const data = await apiGet({ action: 'ping' });
      if (data && data.ok) {
        backendAdminPinConfigured = Boolean(data.admin_pin_configured);
        if (dot) dot.className = 'conn-dot online';
        if (text) {
          text.textContent = data.webhook_configured
            ? 'ระบบออนไลน์ พร้อมแจ้งเตือนทันที'
            : 'ระบบออนไลน์ (พร้อมรับคำขอ)';
        }
        if (lDot) lDot.className = data.auth_configured ? 'conn-dot online' : 'conn-dot warn';
        if (lText) {
          lText.textContent = data.auth_configured
            ? 'ระบบล็อกอิน HOSxP พร้อมใช้งาน'
            : 'กำลังรอฝ่ายสารสนเทศซิงก์บัญชี HOSxP';
        }
      } else {
        if (dot) dot.className = 'conn-dot warn';
        if (text) text.textContent = 'เชื่อมต่อไม่สมบูรณ์';
        if (lDot) lDot.className = 'conn-dot warn';
        if (lText) lText.textContent = 'เชื่อมต่อหลังบ้านไม่สมบูรณ์';
      }
    } catch (e) {
      if (dot) dot.className = 'conn-dot warn';
      if (text) text.textContent = 'ไม่สามารถเช็กสถานะหลังบ้าน';
      if (lDot) lDot.className = 'conn-dot warn';
      if (lText) lText.textContent = 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ล็อกอิน';
    }
  }

  /* ==================== FORM INTERACTIONS ==================== */
  function getCheckedValues(name) {
    return Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map((el) => el.value);
  }

  function getRadioValue(name) {
    const el = document.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : '';
  }

  function setRadioValue(name, val) {
    const el = document.querySelector(`input[name="${name}"][value="${val}"]`);
    if (el) el.checked = true;
  }

  function getDepartmentValue() {
    return cb.dept ? cb.dept.getValue() : $('f-dept').value.trim();
  }

  /* ==================== HOSxP LOOKUPS & SEARCHABLE COMBOBOXES ==================== */
  function normalizeIcdTag(raw) {
    return String(raw || '').trim().replace(/\./g, '').toUpperCase();
  }

  function initComboboxes() {
    if (typeof window.NakhuCombobox !== 'function') return;

    cb.name = new window.NakhuCombobox($('f-name'), {
      mode: 'single',
      footerHint: 'เลือกชื่อจากสมุดรายชื่อเจ้าหน้าที่ รพ.นาคู เพื่อเติมตำแหน่ง หน่วยงาน และเบอร์โทรอัตโนมัติ',
      onSelect: (it) => applyStaffMemberToRequester(it.raw, false),
      onChange: () => updateLiveSummary()
    });

    cb.position = new window.NakhuCombobox($('f-position'), {
      mode: 'single',
      footerHint: 'พิมพ์ค้นหาจากตำแหน่งงานใน HOSxP หรือพิมพ์ระบุเองได้',
      onChange: () => updateLiveSummary()
    });

    cb.dept = new window.NakhuCombobox($('f-dept'), {
      mode: 'single',
      footerHint: 'รวม 18 กลุ่มงาน รพ.นาคู และแผนก/จุดบริการจาก HOSxP (พิมพ์เองได้)',
      onChange: () => updateLiveSummary()
    });

    cb.phone = new window.NakhuCombobox($('f-phone'), {
      mode: 'single',
      footerHint: 'ระบบจำเบอร์ที่เคยใช้บนเครื่องนี้ไว้ให้เลือกซ้ำได้ทันที',
      onChange: () => updateLiveSummary()
    });

    cb.referHosp = new window.NakhuCombobox($('f-refer-hosp'), {
      mode: 'single',
      footerHint: 'เรียงตามความถี่การส่งต่อจริงของ รพ.นาคู ใน 3 ปีล่าสุด (พิมพ์ชื่อ รพ. อื่นเองได้)',
      onChange: () => updateLiveSummary()
    });

    cb.clinDetail = new window.NakhuCombobox($('f-clin-detail'), {
      mode: 'multi',
      footerHint: 'คลิกเลือกได้หลายรายการ หรือพิมพ์เกณฑ์เองเช่น FBS > 300 แล้วกด Enter',
      onChange: () => updateLiveSummary()
    });

    cb.clinicDetail = new window.NakhuCombobox($('f-clinic-detail'), {
      mode: 'multi',
      footerHint: 'เลือกได้หลายคลินิกหรือหอผู้ป่วย หรือพิมพ์ระบุเองแล้วกด Enter',
      onChange: () => updateLiveSummary()
    });

    cb.areaDetail = new window.NakhuCombobox($('f-area-detail'), {
      mode: 'multi',
      footerHint: 'เลือกได้หลายตำบล/หมู่บ้าน หรือพิมพ์พื้นที่อื่นแล้วกด Enter',
      onChange: () => updateLiveSummary()
    });

    cb.icdCodes = new window.NakhuCombobox($('f-icd-codes'), {
      mode: 'multi',
      preserveOrder: true,
      normalizeTag: normalizeIcdTag,
      footerHint: 'ค้นได้ทั้งรหัส (J449) ชื่อไทย (หืด/เบาหวาน) ชื่ออังกฤษ (COPD) หรือพิมพ์ช่วง E10-E14 แล้วกด Enter',
      onChange: () => { updateIcdState(); updateLiveSummary(); }
    });

    cb.icdExclude = new window.NakhuCombobox($('f-icd-exclude'), {
      mode: 'multi',
      preserveOrder: true,
      normalizeTag: normalizeIcdTag,
      footerHint: 'เลือกโรคที่ต้องการตัดออก หรือพิมพ์ช่วงเช่น Z00-Z99 แล้วกด Enter',
      onChange: () => updateLiveSummary()
    });

    cb.pttype = new window.NakhuCombobox($('f-pttype'), {
      mode: 'single',
      footerHint: 'เลือกกลุ่มสิทธิหลัก หรือค้นหาจาก 66 สิทธิการรักษาใช้งานจริงใน HOSxP',
      onChange: () => updateLiveSummary()
    });

    cb.approverName = new window.NakhuCombobox($('f-approver-name'), {
      mode: 'single',
      footerHint: 'พิมพ์ค้นหาชื่อหัวหน้าจากสมุดรายชื่อ รพ.นาคู เพื่อเติมตำแหน่งผู้อนุมัติอัตโนมัติ',
      onSelect: (it) => {
        if (it && it.raw && it.raw.position && cb.approverPos) {
          cb.approverPos.setValue(it.raw.position);
        }
      },
      onChange: () => updateLiveSummary()
    });

    cb.approverPos = new window.NakhuCombobox($('f-approver-pos'), {
      mode: 'single',
      footerHint: 'เลือกตำแหน่งจากฐาน HOSxP หรือพิมพ์เองได้',
      onChange: () => updateLiveSummary()
    });
  }

  function applyStaffMemberToRequester(st, silent) {
    if (!st) return;
    if (cb.name) cb.name.setValue(st.full_name || '', true);
    if (cb.position) cb.position.setValue(st.position || '', true);
    if (cb.dept) cb.dept.setValue(st.department || '', true);

    const isSelf = Boolean(
      currentUser &&
      currentUser.full_name &&
      st.full_name &&
      st.full_name.trim().toLowerCase() === currentUser.full_name.trim().toLowerCase()
    );
    const nameHint = $('name-hint');
    if (nameHint) {
      nameHint.className = 'hint ok';
      nameHint.textContent = isSelf
        ? `✓ เติมชื่อบัญชี HOSxP ของคุณอัตโนมัติแล้ว (พิมพ์ค้นหาหรือกด ▾ จาก ${staffDirectory.length} รายชื่อหากยื่นขอแทนเพื่อนร่วมงาน)`
        : `✓ กำลังยื่นคำขอแทน: ${st.full_name} (กดปุ่ม "ใช้ข้อมูลของฉัน" ด้านบนหากต้องการสลับกลับเป็นชื่อคุณ)`;
    }

    // Prevent data-pollution bug: never leave a previous person's phone or delivery contact when switching staff
    const phoneHint = $('phone-hint');
    if (st.phone) {
      if (cb.phone) cb.phone.setValue(st.phone, true);
      else $('f-phone').value = st.phone;
      if (phoneHint) {
        phoneHint.className = 'hint ok';
        phoneHint.textContent = '✓ เติมเบอร์โทรจากสมุดรายชื่อ รพ.นาคู ให้อัตโนมัติแล้ว';
      }
    } else {
      if (cb.phone) cb.phone.clear(true);
      else $('f-phone').value = '';
      if (phoneHint) {
        phoneHint.className = 'hint';
        phoneHint.textContent = 'ยังไม่มีเบอร์ของรายชื่อนี้ในระบบ — กรอกครั้งนี้ระบบจะจำไว้เติมให้อัตโนมัติในรอบถัดไป';
      }
    }

    if (st.delivery_channel) {
      setRadioValue('delivery_channel', st.delivery_channel);
      updateDeliveryChannelState();
      $('f-delivery-contact').value = st.delivery_contact || '';
    } else {
      setRadioValue('delivery_channel', 'ส่งทาง LINE');
      updateDeliveryChannelState();
      $('f-delivery-contact').value = '';
    }

    updateLiveSummary();
    if (!silent) toast('เติมข้อมูลของ ' + st.full_name + ' เรียบร้อย');
  }

  function updateClinicalComboboxItems() {
    if (!cb.clinDetail || !lookupsData) return;
    const focus = $('f-clin-focus').value || '';
    const labItems = (lookupsData.labs || []).map(([code, name, unit]) => ({
      value: name,
      label: name,
      code: 'LAB-' + code,
      sub: unit ? `หน่วย: ${unit}` : 'รายการตรวจทางห้องปฏิบัติการ (HOSxP)',
      badge: 'Lab',
      search: `${code} ${name} ${unit}`
    }));
    const drugItems = (lookupsData.drugs || []).map(([icode, name, strength, units]) => {
      const fullLabel = strength ? `${name} (${strength})` : name;
      return {
        value: fullLabel,
        label: name,
        code: icode,
        sub: [strength, units].filter(Boolean).join(' • ') || 'รายการยาที่ใช้งาน (HOSxP)',
        badge: 'ยา',
        search: `${icode} ${name} ${strength} ${units}`
      };
    });

    const hintEl = $('clin-detail-hint');
    if (focus.includes('Lab')) {
      cb.clinDetail.setItems(labItems);
      cb.clinDetail.setPlaceholder('พิมพ์ค้นหาชื่อแล็บ (เช่น HbA1c, FBS, DTX, Cr) หรือกด ▾ เลือกหลายรายการ');
      if (hintEl) hintEl.textContent = `ค้นหาจากรายการแล็บใน HOSxP (${labItems.length.toLocaleString('th-TH')} รายการ) และพิมพ์เกณฑ์ค่าเช่น FBS > 300 เพิ่มเองได้`;
    } else if (focus.includes('รายการยา')) {
      cb.clinDetail.setItems(drugItems);
      cb.clinDetail.setPlaceholder('พิมพ์ค้นหาชื่อยา (เช่น Metformin, Insulin, Salbutamol) หรือกด ▾ เลือกหลายรายการ');
      if (hintEl) hintEl.textContent = `ค้นหาจากรายการยาที่ใช้งานใน HOSxP (${drugItems.length.toLocaleString('th-TH')} รายการ) และพิมพ์เงื่อนไขเพิ่มเองได้`;
    } else {
      cb.clinDetail.setItems(labItems.concat(drugItems));
      cb.clinDetail.setPlaceholder('พิมพ์ค้นหาชื่อแล็บ/ยา หรือพิมพ์ชื่อหัตถการ/เกณฑ์ที่ต้องการแล้วกด Enter');
      if (hintEl) hintEl.textContent = 'ค้นหารวมทั้งรายการแล็บและยาใน HOSxP หรือพิมพ์ชื่อหัตถการ/คัดกรอง/เกณฑ์ที่ต้องการเองได้';
    }
  }

  async function loadHosxpLookups() {
    if (lookupsLoaded) return;
    const badge = $('lookup-status-badge');
    try {
      const res = await fetch('data/lookups.json', { cache: 'default' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      lookupsData = data;
      lookupsLoaded = true;

      if (cb.position) {
        cb.position.setItems((data.positions || []).map((p) => ({
          value: p,
          label: p,
          badge: 'HOSxP'
        })));
      }
      if (cb.approverPos) {
        cb.approverPos.setItems((data.positions || []).map((p) => ({
          value: p,
          label: p,
          badge: 'HOSxP'
        })));
      }
      if (cb.dept) {
        cb.dept.setItems((data.departments || []).map((d) => ({
          value: d.name,
          label: d.name,
          code: d.type === 'แผนก HOSxP' ? d.code : '',
          badge: d.type
        })));
      }
      if (cb.clinicDetail) {
        cb.clinicDetail.setItems((data.clinics_wards || []).map((c) => ({
          value: `${c.type}: ${c.name}`,
          label: c.name,
          code: c.code,
          badge: c.type
        })));
      }
      if (cb.areaDetail) {
        cb.areaDetail.setItems((data.areas || []).map((a) => ({
          value: a.name,
          label: a.name,
          badge: a.type
        })));
      }
      if (cb.referHosp) {
        const referPresets = [
          { value: 'ทุกโรงพยาบาลปลายทาง', label: 'ทุกโรงพยาบาลปลายทาง', badge: 'ค่าเริ่มต้น', sub: 'ไม่จำกัดโรงพยาบาลปลายทาง' },
          { value: 'ส่งต่อออกนอกเขตสุขภาพที่ 7', label: 'ส่งต่อออกนอกเขตสุขภาพที่ 7', badge: 'ตัวเลือกด่วน', sub: 'เคสส่งต่อนอกเขต 7 ทั้งหมด' }
        ];
        const hospItems = (data.refer_hospitals || []).map((h) => ({
          value: `${h.name} (${h.code})`,
          label: h.name,
          code: h.code,
          sub: `${h.province ? 'จ.' + h.province + ' • ' : ''}ส่งต่อ ${Number(h.count || 0).toLocaleString('th-TH')} ครั้งใน 3 ปี`,
          badge: 'รพ.ปลายทาง',
          search: `${h.code} ${h.name} ${h.province}`
        }));
        cb.referHosp.setItems(referPresets.concat(hospItems));
      }
      if (cb.pttype) {
        const ptPresets = [
          { value: 'ทุกสิทธิการรักษา', label: 'ทุกสิทธิการรักษา', badge: 'ค่าเริ่มต้น', sub: 'รวมผู้ป่วยทุกสิทธิทั้งหมด' },
          { value: 'เฉพาะสิทธิบัตรทอง (UC)', label: 'เฉพาะสิทธิบัตรทอง (UC)', badge: 'กลุ่มหลัก', search: 'uc บัตรทอง สปสช 30 บาท' },
          { value: 'เฉพาะสิทธิข้าราชการ / อปท.', label: 'เฉพาะสิทธิข้าราชการ / อปท.', badge: 'กลุ่มหลัก', search: 'ข้าราชการ เบิกจ่ายตรง อปท of' },
          { value: 'เฉพาะสิทธิประกันสังคม', label: 'เฉพาะสิทธิประกันสังคม', badge: 'กลุ่มหลัก', search: 'ประกันสังคม sss a7' },
          { value: 'เฉพาะชำระเงินเอง / ต่างด้าว', label: 'เฉพาะชำระเงินเอง / ต่างด้าว', badge: 'กลุ่มหลัก', search: 'ชำระเงินเอง เงินสด ต่างด้าว a1' }
        ];
        const ptItems = (data.pttypes || []).map((p) => ({
          value: `${p.code} - ${p.name}`,
          label: p.name,
          code: p.code,
          badge: p.pcode || 'สิทธิ',
          search: `${p.code} ${p.name} ${p.pcode}`
        }));
        cb.pttype.setItems(ptPresets.concat(ptItems));
      }
      if (cb.icdCodes || cb.icdExclude) {
        const ICD_ALIAS_RULES = [
          [/^E1[0-4]/, 'DM diabetes เบาหวาน'],
          [/^I1[0-5]/, 'HT HTN hypertension ความดัน ความดันโลหิตสูง'],
          [/^J44/, 'COPD ปอดอุดกั้น ปอดอุดกั้นเรื้อรัง'],
          [/^J45/, 'Asthma หืด หอบหืด'],
          [/^N18/, 'CKD ไตเรื้อรัง โรคไต ไตวายเรื้อรัง'],
          [/^E78/, 'DLP dyslipidemia ไขมัน ไขมันในเลือดสูง'],
          [/^I2[0-5]/, 'ACS MI STEMI NSTEMI IHD หัวใจขาดเลือด กล้ามเนื้อหัวใจตาย'],
          [/^I6[0-9]/, 'CVA Stroke หลอดเลือดสมอง อัมพฤกษ์ อัมพาต'],
          [/^J0[0-6]/, 'URI หวัด ไข้หวัด ทางเดินหายใจส่วนบน'],
          [/^J1[2-8]/, 'CAP Pneumonia ปอดอักเสบ ปอดบวม'],
          [/^A1[5-9]/, 'TB tuberculosis วัณโรค'],
          [/^A09/, 'AGE diarrhea ท้องเสีย อุจจาระร่วง'],
          [/^(A90|A91|A97)/, 'DHF Dengue ไข้เลือดออก'],
          [/^N390/, 'UTI ติดเชื้อทางเดินปัสสาวะ'],
          [/^A4[01]/, 'Sepsis ติดเชื้อในกระแสเลือด'],
          [/^C[0-9]{2}/, 'CA cancer มะเร็ง']
        ];
        const icdItems = (data.icd10 || []).map(([code, en, th]) => {
          let alias = '';
          for (let i = 0; i < ICD_ALIAS_RULES.length; i++) {
            if (ICD_ALIAS_RULES[i][0].test(code)) alias += ' ' + ICD_ALIAS_RULES[i][1];
          }
          return {
            value: code,
            label: th || en || code,
            code: code,
            sub: th && en ? en : '',
            search: `${code} ${en} ${th}${alias}`
          };
        });
        if (cb.icdCodes) cb.icdCodes.setItems(icdItems);
        if (cb.icdExclude) cb.icdExclude.setItems(icdItems);
      }

      updateClinicalComboboxItems();
      if (badge) {
        const icdN = (data.icd10 || []).length.toLocaleString('th-TH');
        badge.textContent = `ค้นหา HOSxP พร้อมใช้ (${icdN} โรค + แล็บ/ยา/สิทธิ/คลินิก)`;
      }
    } catch (e) {
      if (badge) {
        badge.className = 'pill-badge gold';
        badge.textContent = 'โหลดฐานค้นหาไม่สำเร็จ (พิมพ์กรอกเองได้ตามปกติ)';
      }
    }
  }

  /* ==================== MANDATORY HOSxP LOGIN & SESSION ==================== */
  function setStaffDirectoryItems(items) {
    staffDirectory = items || [];
    const mapped = staffDirectory.map((s) => ({
      value: s.full_name,
      label: s.full_name,
      sub: [s.position, s.department, s.phone ? '📞 ' + s.phone : ''].filter(Boolean).join(' • '),
      badge: 'บุคลากร รพ.',
      search: `${s.full_name} ${s.position} ${s.department} ${s.phone}`,
      raw: s
    }));
    if (cb.name) {
      cb.name.setItems(mapped);
      cb.name.setFooterHint('เลือกชื่อจากสมุดรายชื่อ รพ.นาคู เพื่อเติมตำแหน่ง หน่วยงาน และเบอร์โทรอัตโนมัติ');
    }
    if (cb.approverName) {
      cb.approverName.setItems(mapped);
      cb.approverName.setFooterHint('เลือกชื่อหัวหน้าจากสมุดรายชื่อ รพ.นาคู เพื่อเติมตำแหน่งผู้อนุมัติอัตโนมัติ');
    }
  }

  function readStoredSessionToken() {
    try {
      const sRaw = sessionStorage.getItem(SESSION_KEY);
      if (sRaw) {
        const obj = JSON.parse(sRaw);
        if (obj && obj.token && (!obj.expMs || Date.now() < obj.expMs)) return obj.token;
        sessionStorage.removeItem(SESSION_KEY);
      }
      const lRaw = localStorage.getItem(SESSION_KEY);
      if (lRaw) {
        const obj = JSON.parse(lRaw);
        if (obj && obj.token && (!obj.expMs || Date.now() < obj.expMs)) return obj.token;
        localStorage.removeItem(SESSION_KEY);
      }
    } catch (e) {}
    return '';
  }

  function saveStoredSessionToken(token, remember, expiresInSec) {
    const record = JSON.stringify({
      token,
      expMs: Date.now() + (Number(expiresInSec || 43200) * 1000)
    });
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    try {
      if (remember) localStorage.setItem(SESSION_KEY, record);
      else sessionStorage.setItem(SESSION_KEY, record);
    } catch (e) {}
  }

  function clearStoredSessionToken() {
    currentSessionToken = '';
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem('nakhu_staff_passcode_v1');
    } catch (e) {}
  }

  function enterAuthenticatedApp(user, staffItems) {
    currentUser = user || null;
    setStaffDirectoryItems(staffItems || []);

    $('auth-gate').classList.add('hidden');
    $('auth-checking-box').classList.add('hidden');
    $('app-shell').classList.remove('hidden');
    $('main-nav-tabs').classList.remove('hidden');
    $('user-menu').classList.remove('hidden');

    const isHosxpAdmin = Boolean(user && user.is_admin);
    const displayName = (user && user.full_name) || 'เจ้าหน้าที่ รพ.นาคู';
    const metaSub = [user && user.position, user && user.department].filter(Boolean).join(' • ');
    $('top-user-name').textContent = (isHosxpAdmin ? '👑 ' : '👤 ') + displayName + (isHosxpAdmin ? ' (Admin)' : '');
    $('top-user-name').title = (isHosxpAdmin ? '[ผู้ดูแลระบบ] ' : '') + (metaSub || displayName);
    $('logged-in-title').textContent = 'เข้าสู่ระบบในนาม: ' + displayName + (isHosxpAdmin ? ' • ผู้ดูแลระบบ' : '');
    $('logged-in-sub').textContent =
      (metaSub ? metaSub + ' • ' : '') +
      `ปลดล็อกสมุดรายชื่อ รพ.นาคู แล้ว (${staffDirectory.length.toLocaleString('th-TH')} รายชื่อ)`;
    $('name-hint').className = 'hint ok';
    $('name-hint').textContent =
      `✓ เติมชื่อบัญชี HOSxP ของคุณอัตโนมัติแล้ว (พิมพ์ค้นหาหรือกด ▾ จาก ${staffDirectory.length} รายชื่อหากยื่นขอแทนเพื่อนร่วมงาน)`;

    // Configure Admin access: HOSxP Admin ('manza') gets instant zero-PIN access; regular staff don't see Admin tab
    const urlWantsAdmin = new URLSearchParams(location.search).get('admin') === '1';
    const showAdminTab = isHosxpAdmin || Boolean(currentAdminPin) || (urlWantsAdmin && backendAdminPinConfigured);
    $('tab-btn-admin').classList.toggle('hidden', !showAdminTab);

    if (isHosxpAdmin) {
      $('admin-lock-card').classList.add('hidden');
      $('admin-panel').classList.remove('hidden');
      $('btn-admin-lock').classList.add('hidden');
      $('admin-auth-badge').textContent = '👑 สิทธิ์ผู้ดูแล HOSxP (' + displayName + ')';
      $('am-by').value = displayName + ' (ฝ่ายสารสนเทศ รพ.นาคู)';
      loadAdminRequests(true);
    } else if (currentAdminPin) {
      $('admin-lock-card').classList.add('hidden');
      $('admin-panel').classList.remove('hidden');
      $('btn-admin-lock').classList.remove('hidden');
      $('admin-auth-badge').textContent = '🔐 ปลดล็อกด้วย Admin PIN';
    } else {
      $('admin-panel').classList.add('hidden');
      $('admin-lock-card').classList.remove('hidden');
      $('admin-pending-pill').classList.add('hidden');
    }

    loadHosxpLookups();
    renderRecentPhones();
    if (currentUser) {
      applyStaffMemberToRequester(currentUser, true);
    }

    if (pendingTrackId) {
      const targetId = pendingTrackId;
      pendingTrackId = '';
      switchTab('track');
      setTimeout(() => openTrackModalById(targetId), 350);
    }
  }

  function exitToLoginGate(errorMsg) {
    clearStoredSessionToken();
    currentUser = null;
    staffDirectory = [];
    cachedPublicItems = [];
    cachedAdminItems = [];
    currentAdminPin = '';
    sessionStorage.removeItem('nakhu_admin_pin');

    $('admin-panel').classList.add('hidden');
    $('admin-lock-card').classList.remove('hidden');
    $('tab-btn-admin').classList.add('hidden');
    $('admin-pending-pill').classList.add('hidden');
    ['request', 'track', 'admin'].forEach((t) => {
      $('view-' + t).classList.toggle('active', t === 'request');
      $('tab-btn-' + t).classList.toggle('active', t === 'request');
    });
    $('app-shell').classList.add('hidden');
    $('main-nav-tabs').classList.add('hidden');
    $('user-menu').classList.add('hidden');
    $('auth-checking-box').classList.add('hidden');
    $('login-form').classList.remove('hidden');
    $('auth-gate').classList.remove('hidden');
    $('login-password').value = '';

    const errEl = $('login-error');
    if (errorMsg) {
      errEl.textContent = '⚠️ ' + errorMsg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
    setTimeout(() => { try { $('login-username').focus(); } catch (e) {} }, 60);
  }

  function handleAuthRequired(res) {
    if (res && res.auth_required) {
      exitToLoginGate(res.error || 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบด้วยบัญชี HOSxP ใหม่อีกครั้ง');
      return true;
    }
    return false;
  }

  async function handleLoginSubmit(ev) {
    ev.preventDefault();
    const errEl = $('login-error');
    errEl.classList.add('hidden');
    const username = $('login-username').value.trim();
    const password = $('login-password').value;
    const remember = $('login-remember').checked;

    if (!username || !password) {
      errEl.textContent = '⚠️ กรุณากรอกชื่อผู้ใช้ (Username) และรหัสผ่าน (Password) ของ HOSxP ให้ครบถ้วน';
      errEl.classList.remove('hidden');
      return;
    }

    const btn = $('btn-login-submit');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบบัญชี HOSxP...';
    try {
      const res = await apiPost({ action: 'hosxp_login', username, password });
      if (!res || !res.ok || !res.session_token) {
        throw new Error((res && res.error) || 'ชื่อผู้ใช้หรือรหัสผ่าน HOSxP ไม่ถูกต้อง');
      }
      currentSessionToken = res.session_token;
      saveStoredSessionToken(res.session_token, remember, res.expires_in_sec);
      $('login-password').value = '';
      enterAuthenticatedApp(res.user, res.staff_directory);
      toast('ยินดีต้อนรับ ' + ((res.user && res.user.full_name) || username));
    } catch (e) {
      errEl.textContent = '⚠️ ' + (e.message || e);
      errEl.classList.remove('hidden');
      $('login-password').select();
    } finally {
      btn.disabled = false;
      btn.textContent = 'เข้าสู่ระบบด้วยบัญชี HOSxP';
    }
  }

  async function restoreExistingSession() {
    const stored = readStoredSessionToken();
    if (!stored) {
      exitToLoginGate('');
      return;
    }
    $('auth-checking-box').classList.remove('hidden');
    $('login-form').classList.add('hidden');
    try {
      const res = await apiPost({ action: 'session_check', session_token: stored });
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'เซสชันหมดอายุ');
      }
      currentSessionToken = stored;
      enterAuthenticatedApp(res.user, res.staff_directory);
    } catch (e) {
      exitToLoginGate('');
    }
  }

  /* ==================== DEVICE RECENT PHONES MEMORY ==================== */
  function loadRecentPhones() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_PHONES_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function saveRecentPhone(phone) {
    if (!phone) return;
    try {
      const prev = loadRecentPhones();
      const next = [phone, ...prev.filter((x) => x !== phone)].slice(0, 6);
      localStorage.setItem(RECENT_PHONES_KEY, JSON.stringify(next));
      renderRecentPhones();
    } catch (e) {}
  }

  function renderRecentPhones() {
    if (!cb.phone) return;
    const phones = loadRecentPhones();
    if (currentUser && currentUser.phone && !phones.includes(currentUser.phone)) {
      phones.unshift(currentUser.phone);
    }
    cb.phone.setItems(phones.map((p) => ({
      value: p,
      label: p,
      badge: currentUser && p === currentUser.phone ? 'เบอร์ในสมุด รพ.' : 'เบอร์ที่เคยใช้'
    })));
  }

  function getActiveDatePresetLabel() {
    const active = document.querySelector('#date-preset-chips .chip-btn.active');
    return active ? active.textContent.trim() : 'กำหนดเอง';
  }

  function updateDeliveryChannelState() {
    const ch = getRadioValue('delivery_channel');
    const label = $('delivery-contact-label');
    const input = $('f-delivery-contact');
    const hint = $('delivery-contact-hint');
    const wrap = $('delivery-contact-wrap');
    const req = $('delivery-contact-req');

    wrap.classList.remove('hidden');
    if (ch === 'ส่งทางอีเมล') {
      label.innerHTML = 'อีเมลสำหรับรับไฟล์รายงาน <span class="req" id="delivery-contact-req">*</span>';
      input.type = 'email';
      input.placeholder = 'เช่น name@gmail.com';
      hint.textContent = 'ระบบจะตรวจสอบรูปแบบอีเมลให้ถูกต้องก่อนส่งคำขอ';
    } else if (ch === 'ส่งทาง LINE') {
      label.innerHTML = 'ชื่อ LINE / กลุ่ม LINE หรือเบอร์ที่แอด LINE ได้ <span class="req" id="delivery-contact-req">*</span>';
      input.type = 'text';
      input.placeholder = 'เช่น ไลน์กลุ่มงานปฐมภูมิ หรือใช้เบอร์เดียวกับด้านบน';
      hint.textContent = 'หากใช้เบอร์โทรด้านบนในการแอด LINE สามารถพิมพ์ว่า "เบอร์เดียวกัน" ได้ครับ';
    } else if (ch === 'โฟลเดอร์แชร์ รพ.') {
      label.innerHTML = 'ชื่อโฟลเดอร์แชร์หรือแผนกปลายทาง <span class="req" id="delivery-contact-req">*</span>';
      input.type = 'text';
      input.placeholder = 'เช่น \\\\server\\share\\HA หรือโฟลเดอร์กลางกลุ่มงาน';
      hint.textContent = 'ระบุตำแหน่งโฟลเดอร์เครือข่ายภายใน รพ. ที่ต้องการให้วางไฟล์';
    } else {
      label.innerHTML = 'หมายเหตุการรับไฟล์ด้วยตนเอง <span class="opt-tag">(ไม่บังคับ)</span>';
      input.type = 'text';
      input.placeholder = 'เช่น จะถือแฟลชไดรฟ์ไปรับที่ห้องสารสนเทศหลังสถานะขึ้นเสร็จแล้ว';
      hint.textContent = 'เมื่อหน้าติดตามขึ้นสถานะ "เสร็จเรียบร้อย" สามารถติดต่อรับไฟล์ที่ฝ่ายสารสนเทศได้เลย';
      if (req) req.classList.add('hidden');
    }
  }

  function initDynamicDatePresets() {
    const now = new Date();
    const curYr = now.getFullYear();
    const curMo = now.getMonth() + 1; // 1..12
    const curFyCeEnd = curMo >= 10 ? curYr + 1 : curYr; // e.g. Dec 2026 -> FY ends Sep 2027 (BE 2570)
    const curFyBe = curFyCeEnd + 543;
    const prev1Be = curFyBe - 1;
    const prev2Be = curFyBe - 2;
    const prev3Be = curFyBe - 3;
    const prev4Be = curFyBe - 4;
    const short = (be) => String(be).slice(-2);

    const presets = [
      {
        key: 'fy_cur_ytd',
        label: `ปีงบ ${curFyBe} ถึงวันนี้ (ต.ค.${short(curFyBe - 1)}–ปัจจุบัน)`,
        start: `${curFyCeEnd - 1}-10-01`,
        end: toYmd(now)
      },
      {
        key: 'fy_prev1',
        label: `ปีงบ ${prev1Be} เต็มปี (ต.ค.${short(prev1Be - 1)}–ก.ย.${short(prev1Be)})`,
        start: `${curFyCeEnd - 2}-10-01`,
        end: `${curFyCeEnd - 1}-09-30`
      },
      {
        key: 'fy_prev2',
        label: `ปีงบ ${prev2Be} (ต.ค.${short(prev2Be - 1)}–ก.ย.${short(prev2Be)})`,
        start: `${curFyCeEnd - 3}-10-01`,
        end: `${curFyCeEnd - 2}-09-30`
      },
      {
        key: 'fy_3y',
        label: `ย้อนหลัง 3 ปีงบ (${short(prev3Be)}–${short(prev1Be)})`,
        start: `${curFyCeEnd - 4}-10-01`,
        end: `${curFyCeEnd - 1}-09-30`
      },
      {
        key: 'fy_4y',
        label: `ย้อนหลัง 4 ปีงบ (${short(prev4Be)}–${short(prev1Be)})`,
        start: `${curFyCeEnd - 5}-10-01`,
        end: `${curFyCeEnd - 1}-09-30`
      },
      {
        key: 'this_month',
        label: 'เดือนนี้',
        start: toYmd(new Date(curYr, now.getMonth(), 1)),
        end: toYmd(now)
      },
      {
        key: 'custom',
        label: 'กำหนดวันที่เอง',
        start: '',
        end: ''
      }
    ];

    dynamicDatePresets = {};
    presets.forEach((p) => { dynamicDatePresets[p.key] = p; });
    const wrap = $('date-preset-chips');
    if (wrap) {
      wrap.innerHTML = presets.map((p) =>
        `<button type="button" class="chip-btn${p.key === 'fy_prev1' ? ' active' : ''}" data-preset="${p.key}">${escapeHtml(p.label)}</button>`
      ).join('');
      wrap.querySelectorAll('.chip-btn').forEach((btn) => {
        btn.addEventListener('click', () => setDatePreset(btn.dataset.preset));
      });
    }
  }

  function setDatePreset(preset) {
    const p = dynamicDatePresets[preset];
    if (p && p.start && p.end) {
      $('f-date-start').value = p.start;
      $('f-date-end').value = p.end;
    }
    document.querySelectorAll('#date-preset-chips .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === preset);
    });
    updateDateRangeLabel();
    updateLiveSummary();
  }

  function updateDateRangeLabel() {
    const s = $('f-date-start').value;
    const e = $('f-date-end').value;
    const el = $('date-range-thai');
    if (!s || !e) {
      el.textContent = '';
      return;
    }
    const d1 = new Date(s + 'T00:00:00');
    const d2 = new Date(e + 'T00:00:00');
    const days = Math.round((d2 - d1) / 86400000) + 1;
    if (days <= 0) {
      el.className = 'hint warn';
      el.textContent = '⚠️ วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น';
    } else {
      el.className = 'hint ok';
      el.textContent = `ช่วงข้อมูล: ${formatThaiDate(s)} ถึง ${formatThaiDate(e)} (${days.toLocaleString('th-TH')} วัน)`;
    }
  }

  function setDeadlineOffset(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    $('f-deadline').value = toYmd(d);
    updateDeadlineLabel();
    updateLiveSummary();
  }

  function updateDeadlineLabel() {
    const val = $('f-deadline').value;
    const diff = daysUntil(val);
    const label = $('deadline-thai');
    const urgWrap = $('urgency-wrap');
    if (!val) {
      label.textContent = '';
      urgWrap.classList.add('hidden');
      return;
    }
    if (diff < 0) {
      label.className = 'hint warn';
      label.textContent = `⚠️ กำหนดส่ง (${formatThaiDate(val)}) เป็นวันที่ผ่านมาแล้ว กรุณาตรวจสอบ`;
      urgWrap.classList.remove('hidden');
    } else if (diff <= 2) {
      label.className = 'hint warn';
      label.textContent = `⚡ กำหนดส่งด่วน: ${formatThaiDate(val)} (ภายใน ${diff === 0 ? 'วันนี้' : diff + ' วัน'})`;
      urgWrap.classList.remove('hidden');
    } else {
      label.className = 'hint ok';
      label.textContent = `กำหนดส่ง: ${formatThaiDate(val)} (อีก ${diff} วัน)`;
      urgWrap.classList.add('hidden');
    }
  }

  function updateCategoryState(userTriggered) {
    const cat = getRadioValue('report_category');
    $('cat-panel-ranking').classList.toggle('hidden', cat !== 'ranking');
    $('cat-panel-refer').classList.toggle('hidden', cat !== 'refer_out');
    $('cat-panel-kpi').classList.toggle('hidden', cat !== 'kpi_time');
    $('cat-panel-clinical').classList.toggle('hidden', cat !== 'clinical_other');

    if (userTriggered) {
      // Smart ICD default so non-disease reports do not force entering ICD-10
      if (cat === 'disease_stats') {
        setRadioValue('icd_mode', 'เฉพาะรหัสโรคหลัก (PDX)');
      } else {
        setRadioValue('icd_mode', 'ไม่จำกัดโรค (ALL)');
      }
      updateIcdState();
    }
  }

  function updateIpdBasisState() {
    const hasIpd = $('sp-ipd-chk').checked;
    $('ipd-basis-panel').classList.toggle('hidden', !hasIpd);
  }

  function updateIcdState() {
    const mode = getRadioValue('icd_mode');
    const isAll = mode.includes('ALL');
    $('icd-input-wrap').classList.toggle('hidden', isAll);
    $('icd-match-wrap').classList.toggle('hidden', isAll);
    if (!isAll) {
      const raw = cb.icdCodes ? cb.icdCodes.getValue() : $('f-icd-codes').value.trim();
      const helper = $('icd-helper');
      if (raw && raw.includes('.')) {
        const cleaned = raw.replace(/\./g, '').toUpperCase();
        helper.className = 'hint ok';
        helper.textContent = `ระบบ HOSxP เก็บรหัสโรคแบบไม่มีจุด -> ระบบจะตีความเป็น: ${cleaned}`;
      } else if (raw) {
        helper.className = 'hint ok';
        helper.textContent = `รหัสโรคที่เลือกปัจจุบัน: ${raw}`;
      } else {
        helper.className = 'hint';
        helper.textContent = 'ค้นหาจาก 4,602 รหัสโรคที่ใช้จริงใน รพ.นาคู เลือกได้หลายรหัสเป็นแท็ก หรือพิมพ์ช่วงรหัสเช่น E10-E14 แล้วกด Enter';
      }
    }
  }

  function updateOutputModeState() {
    const mode = getRadioValue('output_mode');
    const isInd = mode === 'individual_list';
    $('panel-summary').classList.toggle('hidden', isInd);
    $('panel-individual').classList.toggle('hidden', !isInd);

    // Approver required strictly for individual_list (PDPA), optional for summary_only
    $('req-approver-1').classList.toggle('hidden', !isInd);
    $('req-approver-2').classList.toggle('hidden', !isInd);
    $('opt-approver-1').classList.toggle('hidden', isInd);
    $('opt-approver-2').classList.toggle('hidden', isInd);
  }

  function buildCategoryDetailsText() {
    const cat = getRadioValue('report_category');
    if (cat === 'ranking') {
      return `${$('f-rank-topn').value} | ${$('f-rank-zcode').value}`;
    }
    if (cat === 'refer_out') {
      const hosp = (cb.referHosp ? cb.referHosp.getValue() : $('f-refer-hosp').value.trim()) || 'ทุกโรงพยาบาลปลายทาง';
      return `ปลายทาง: ${hosp} | เกณฑ์โรค: ${$('f-refer-dx').value} | รถส่งต่อ: ${$('f-refer-car').value}`;
    }
    if (cat === 'kpi_time') {
      const d = $('f-kpi-detail').value.trim();
      return $('f-kpi-type').value + (d ? ` (${d})` : '');
    }
    if (cat === 'clinical_other') {
      const d = cb.clinDetail ? cb.clinDetail.getValue() : $('f-clin-detail').value.trim();
      return `${$('f-clin-focus').value}` + (d ? ` | รายการ/เกณฑ์: ${d}` : '');
    }
    return '';
  }

  function getAgeFilterValue() {
    const v = $('f-age').value;
    if (v === 'ระบุช่วงอายุเอง') {
      const c = $('f-age-custom').value.trim();
      return c ? `ระบุเอง: ${c}` : 'ระบุช่วงอายุเอง';
    }
    return v;
  }

  function getPttypeFilterValue() {
    const v = cb.pttype ? cb.pttype.getValue() : $('f-pttype').value.trim();
    return v || 'ทุกสิทธิการรักษา';
  }

  function getShiftFilterValue() {
    const v = $('f-shift').value;
    if (v === 'ระบุช่วงเวลาเอง') {
      const c = $('f-shift-custom').value.trim();
      return c ? `ระบุเอง: ${c}` : 'ระบุช่วงเวลาเอง';
    }
    return v;
  }

  function getPdpaApprovalRefValue() {
    if (getRadioValue('output_mode') !== 'individual_list') return '';
    const t = $('f-pdpa-approval-type').value;
    const no = $('f-pdpa-memo-no').value.trim();
    return no ? `${t} (เลขที่: ${no})` : t;
  }

  function updateLiveSummary() {
    const mode = getRadioValue('output_mode');
    const cat = getRadioValue('report_category');
    const catDetails = buildCategoryDetailsText();
    const icdMode = getRadioValue('icd_mode');
    const icdRaw = cb.icdCodes ? cb.icdCodes.getValue() : $('f-icd-codes').value.trim();
    const icdText = icdMode.includes('ALL')
      ? 'ทุกโรค (ALL)'
      : `${(icdRaw || 'ยังไม่ระบุ')} (${icdMode})`;
    const icdExcl = cb.icdExclude ? cb.icdExclude.getValue() : $('f-icd-exclude').value.trim();
    const sp = getCheckedValues('service_points');
    const clinicVal = cb.clinicDetail ? cb.clinicDetail.getValue() : $('f-clinic-detail').value.trim();
    const clinicTxt = $('sp-clinic-chk').checked && clinicVal
      ? ` [${clinicVal}]`
      : '';
    const ipdBasis = $('sp-ipd-chk').checked ? ` • IPD: ${getRadioValue('ipd_date_basis')}` : '';
    const area = getRadioValue('area_scope');
    const areaVal = cb.areaDetail ? cb.areaDetail.getValue() : $('f-area-detail').value.trim();
    const areaExtra = $('area-custom-radio').checked && areaVal
      ? `: ${areaVal}`
      : '';
    const deliv = getRadioValue('delivery_channel') + ($('f-delivery-contact').value.trim() ? ` (${$('f-delivery-contact').value.trim()})` : '');

    const items = [
      ['ชื่อรายงาน', $('f-title').value.trim() || '(ยังไม่ระบุ)'],
      ['ประเภทงาน', categoryLabel(cat) + (catDetails ? ` — ${catDetails}` : '')],
      ['หน่วยงาน / ผู้ขอ', `${getDepartmentValue() || '-'} / ${(cb.name ? cb.name.getValue() : $('f-name').value.trim()) || '-'}`],
      ['ช่องทางรับไฟล์ & รูปแบบ', `${deliv} • ${getRadioValue('file_format')}`],
      ['การนำไปใช้ & ความถี่', `${getRadioValue('usage_scope')} • ${$('f-frequency').value}`],
      ['กำหนดส่ง', `${formatThaiDate($('f-deadline').value)}${$('f-urgency-reason').value.trim() ? ' (ด่วน: ' + $('f-urgency-reason').value.trim() + ')' : ''}`],
      ['ช่วงวันที่', `${formatThaiDate($('f-date-start').value)} – ${formatThaiDate($('f-date-end').value)}${ipdBasis}`],
      ['จุดบริการ เวร & หน่วยนับ', `${sp.join(', ') || '(ยังไม่เลือก)'}${clinicTxt} • ${getShiftFilterValue()} • ${$('f-counting').value}`],
      ['ขอบเขตพื้นที่', area + areaExtra],
      ['รหัสโรค (ICD-10)', icdText + (icdExcl ? ` | ตัดออก: ${icdExcl}` : '')],
      ['ประชากร & สิทธิ', `${$('f-sex').value} • ${getAgeFilterValue()} • ${getPttypeFilterValue()} • ${$('f-vital').value}`],
      ['ประเภทผลลัพธ์', mode === 'individual_list'
        ? `ข้อมูลรายบุคคล (PDPA): ${getCheckedValues('ind_cols').join(', ') || '-'}`
        : `เฉพาะตัวเลขสรุป: ${getCheckedValues('sum_dims').join(', ') || 'ยอดรวมภาพรวม'}`]
    ];

    $('live-summary').innerHTML = items.map(([k, v]) =>
      `<div class="summary-item"><strong>${escapeHtml(k)}</strong><span>${escapeHtml(v)}</span></div>`
    ).join('');
  }

  function collectFormPayload() {
    const mode = getRadioValue('output_mode');
    const cat = getRadioValue('report_category');
    const sp = getCheckedValues('service_points');
    const clinicVal = cb.clinicDetail ? cb.clinicDetail.getValue() : $('f-clinic-detail').value.trim();
    if ($('sp-clinic-chk').checked && clinicVal) {
      sp.push('ระบุเพิ่มเติม: ' + clinicVal);
    }
    const icdMode = getRadioValue('icd_mode');
    const rawIcd = cb.icdCodes ? cb.icdCodes.getValue() : $('f-icd-codes').value.trim();
    const normalizedIcd = icdMode.includes('ALL') ? 'ALL' : rawIcd.replace(/\./g, '').toUpperCase();
    const rawExcl = cb.icdExclude ? cb.icdExclude.getValue() : $('f-icd-exclude').value.trim();
    const normalizedExclude = rawExcl.replace(/\./g, '').toUpperCase();
    const deliveryChannel = getRadioValue('delivery_channel');
    const deliveryContact = $('f-delivery-contact').value.trim();
    const isUrgent = daysUntil($('f-deadline').value) <= 2;
    const areaVal = cb.areaDetail ? cb.areaDetail.getValue() : $('f-area-detail').value.trim();

    return {
      action: 'create',
      website: $('f-website').value,
      session_token: currentSessionToken || '',
      requester_name: cb.name ? cb.name.getValue() : $('f-name').value.trim(),
      requester_position: cb.position ? cb.position.getValue() : $('f-position').value.trim(),
      department: getDepartmentValue(),
      phone: cb.phone ? cb.phone.getValue() : $('f-phone').value.trim(),
      email: deliveryChannel === 'ส่งทางอีเมล' ? deliveryContact : (deliveryContact ? `${deliveryChannel}: ${deliveryContact}` : deliveryChannel),
      delivery_channel: deliveryChannel,
      delivery_contact: deliveryContact,
      report_title: $('f-title').value.trim(),
      purpose: $('f-purpose').value.trim(),
      usage_scope: getRadioValue('usage_scope'),
      report_frequency: $('f-frequency').value,
      deadline: $('f-deadline').value,
      urgency_reason: isUrgent ? $('f-urgency-reason').value.trim() : '',
      file_format: getRadioValue('file_format'),
      reference_link: $('f-ref-link').value.trim(),
      compare_baseline: $('f-compare').value,
      report_category: cat,
      category_details: buildCategoryDetailsText(),
      output_mode: mode,
      date_preset: getActiveDatePresetLabel(),
      date_start: $('f-date-start').value,
      date_end: $('f-date-end').value,
      service_points: sp,
      ipd_date_basis: $('sp-ipd-chk').checked ? getRadioValue('ipd_date_basis') : '',
      shift_filter: getShiftFilterValue(),
      counting_unit: $('f-counting').value,
      area_scope: getRadioValue('area_scope'),
      area_detail: $('area-custom-radio').checked ? areaVal : '',
      icd_mode: icdMode,
      icd_codes: normalizedIcd,
      icd_match_type: icdMode.includes('ALL') ? '' : $('f-icd-match').value,
      icd_exclude: normalizedExclude,
      sex_filter: $('f-sex').value,
      age_filter: getAgeFilterValue(),
      pttype_filter: getPttypeFilterValue(),
      vital_status_filter: $('f-vital').value,
      dimensions_or_columns: mode === 'individual_list'
        ? getCheckedValues('ind_cols')
        : (getCheckedValues('sum_dims').length ? getCheckedValues('sum_dims') : ['ยอดรวมภาพรวม']),
      extra_conditions: $('f-extra').value.trim(),
      approver_name: cb.approverName ? cb.approverName.getValue() : $('f-approver-name').value.trim(),
      approver_position: cb.approverPos ? cb.approverPos.getValue() : $('f-approver-pos').value.trim(),
      pdpa_approval_ref: getPdpaApprovalRefValue(),
      pdpa_acknowledged: mode === 'individual_list' ? $('f-pdpa-ack').checked : true
    };
  }

  function validatePayload(p) {
    if (!p.requester_name) return 'กรุณากรอกชื่อ-สกุลผู้ขอ';
    if (!p.requester_position) return 'กรุณากรอกตำแหน่งผู้ขอ';
    if (!p.department) return 'กรุณาเลือกหรือระบุหน่วยงาน/กลุ่มงาน';
    if (!p.phone) return 'กรุณากรอกเบอร์โทรศัพท์ติดต่อ';
    if (p.delivery_channel === 'ส่งทางอีเมล') {
      if (!p.delivery_contact) return 'กรุณากรอกอีเมลสำหรับรับไฟล์รายงาน';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.delivery_contact)) return 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';
    } else if (p.delivery_channel !== 'รับไฟล์ด้วยตนเอง' && !p.delivery_contact) {
      return 'กรุณาระบุรายละเอียดช่องทางรับไฟล์ (' + p.delivery_channel + ')';
    }
    if (!p.report_title) return 'กรุณากรอกชื่อรายงาน / หัวข้อเรื่อง';
    if (!p.purpose) return 'กรุณาระบุวัตถุประสงค์ในการนำข้อมูลไปใช้';
    if (!p.deadline) return 'กรุณาระบุกำหนดส่ง';
    if (daysUntil(p.deadline) < 0) {
      return 'กำหนดส่งต้องไม่เป็นวันที่ผ่านมาแล้ว กรุณาเลือกวันนี้หรือวันถัดไป';
    }
    if (daysUntil(p.deadline) <= 2 && !p.urgency_reason) {
      return 'กรุณาระบุเหตุผลความเร่งด่วน (กรณีขอรับรายงานภายใน 2 วัน)';
    }
    const clinVal = cb.clinDetail ? cb.clinDetail.getValue() : $('f-clin-detail').value.trim();
    if (p.report_category === 'clinical_other' && !clinVal) {
      return 'กรุณาระบุชื่อรายการแล็บ/ยา/หัตถการ หรือเกณฑ์ข้อมูลที่ต้องการ';
    }
    if (!p.date_start || !p.date_end) return 'กรุณาระบุช่วงวันที่ของข้อมูล';
    if (p.date_end < p.date_start) return 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น';
    if (!p.service_points || p.service_points.length === 0) return 'กรุณาเลือกจุดบริการอย่างน้อย 1 ข้อ';
    const clinicDetailVal = cb.clinicDetail ? cb.clinicDetail.getValue() : $('f-clinic-detail').value.trim();
    if ($('sp-clinic-chk').checked && !clinicDetailVal) {
      return 'กรุณาเลือกหรือระบุชื่อคลินิกเฉพาะ / หอผู้ป่วยที่ต้องการ';
    }
    if ($('area-custom-radio').checked && !p.area_detail) return 'กรุณาระบุตำบลหรือหมู่บ้านเฉพาะที่ต้องการ';
    if (!p.icd_mode.includes('ALL') && !p.icd_codes) return 'กรุณาระบุรหัสโรค (หรือเลือก "ไม่จำกัดโรค ALL")';
    if ($('f-age').value === 'ระบุช่วงอายุเอง' && !$('f-age-custom').value.trim()) return 'กรุณาระบุช่วงอายุที่ต้องการ';
    if ($('f-shift').value === 'ระบุช่วงเวลาเอง' && !$('f-shift-custom').value.trim()) return 'กรุณาระบุช่วงเวลา/เวรที่ต้องการ';
    if (p.output_mode === 'individual_list') {
      if (!p.dimensions_or_columns || p.dimensions_or_columns.length === 0) {
        return 'กรุณาเลือกคอลัมน์รายบุคคลที่ต้องการอย่างน้อย 1 รายการ';
      }
      if (!p.approver_name || !p.approver_position) {
        return 'คำขอข้อมูลรายบุคคล (PDPA) ต้องระบุชื่อและตำแหน่งหัวหน้าหน่วยงาน / ผู้อนุมัติ';
      }
      if (!p.pdpa_acknowledged) return 'กรุณายืนยันข้อตกลงคุ้มครองข้อมูลส่วนบุคคล (PDPA)';
    }
    return '';
  }

  function saveRecentRequestId(id) {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      const next = [id, ...list.filter((x) => x !== id)].slice(0, 8);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch (e) {}
  }

  function renderRecentChips() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      const box = $('my-recent-box');
      if (!list.length) {
        box.classList.add('hidden');
        return;
      }
      box.classList.remove('hidden');
      $('my-recent-chips').innerHTML = list.map((id) =>
        `<button type="button" class="chip-btn" data-track-id="${escapeHtml(id)}">${escapeHtml(id)}</button>`
      ).join('');
      $('my-recent-chips').querySelectorAll('.chip-btn').forEach((btn) => {
        btn.addEventListener('click', () => openTrackModalById(btn.dataset.trackId));
      });
    } catch (e) {}
  }

  function showReceipt(res, payload) {
    lastReceiptId = res.request_id;
    $('receipt-id').textContent = res.request_id;
    const whBadge = $('receipt-webhook-badge');
    if (res.webhook_status && String(res.webhook_status).startsWith('sent:')) {
      whBadge.className = 'pill-badge teal';
      whBadge.textContent = 'ส่งแจ้งเตือนขออนุญาตเข้า OpenBot แล้ว';
    } else {
      whBadge.className = 'pill-badge gold';
      whBadge.textContent = 'บันทึกในฐานข้อมูลแล้ว (รอตรวจสอบ)';
    }

    const rows = [
      ['ชื่อรายงาน', payload.report_title],
      ['ประเภทงาน', categoryLabel(payload.report_category) + (payload.category_details ? ` (${payload.category_details})` : '')],
      ['ผู้ขอ / หน่วยงาน', `${payload.requester_name} (${payload.department})`],
      ['ช่องทางรับไฟล์', `${payload.delivery_channel}${payload.delivery_contact ? ' : ' + payload.delivery_contact : ''} • ${payload.file_format}`],
      ['กำหนดส่ง & ความถี่', `${formatThaiDate(payload.deadline)} • ${payload.report_frequency}${payload.urgency_reason ? ' • ด่วน: ' + payload.urgency_reason : ''}`],
      ['ช่วงวันที่', `${formatThaiDate(payload.date_start)} – ${formatThaiDate(payload.date_end)}${payload.ipd_date_basis ? ' (' + payload.ipd_date_basis + ')' : ''}`],
      ['จุดบริการ เวร & หน่วยนับ', `${payload.service_points.join(', ')} • ${payload.shift_filter} • ${payload.counting_unit}`],
      ['ขอบเขตพื้นที่', payload.area_scope + (payload.area_detail ? ': ' + payload.area_detail : '')],
      ['เกณฑ์รหัสโรค', (payload.icd_mode.includes('ALL') ? 'ไม่จำกัดโรค (ALL)' : `${payload.icd_codes} (${payload.icd_mode})`) + (payload.icd_exclude ? ` | ตัดออก: ${payload.icd_exclude}` : '')],
      ['ประชากร & สิทธิ', `${payload.sex_filter} • ${payload.age_filter} • ${payload.pttype_filter} • ${payload.vital_status_filter}`],
      ['ประเภทผลลัพธ์', payload.output_mode === 'individual_list' ? 'ข้อมูลรายบุคคล (PDPA)' : 'เฉพาะตัวเลขสรุป'],
      ['หัวหน้าผู้อนุมัติ', payload.approver_name ? `${payload.approver_name} (${payload.approver_position || '-'})` : '- (งานยอดสรุป)']
    ];

    $('receipt-details').innerHTML = '<div class="summary-grid">' + rows.map(([k, v]) =>
      `<div class="summary-item"><strong>${escapeHtml(k)}</strong><span>${escapeHtml(v)}</span></div>`
    ).join('') + '</div>';

    $('request-form').classList.add('hidden');
    $('receipt-card').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleFormSubmit(ev) {
    ev.preventDefault();
    const errBox = $('form-error');
    errBox.classList.add('hidden');

    const payload = collectFormPayload();
    const err = validatePayload(payload);
    if (err) {
      errBox.textContent = '⚠️ ' + err;
      errBox.classList.remove('hidden');
      errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const btn = $('btn-submit');
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึกคำขอและส่งแจ้งเตือน...';
    try {
      const res = await apiPost(payload);
      if (handleAuthRequired(res)) return;
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'ไม่สามารถบันทึกคำขอได้');
      }
      saveRecentRequestId(res.request_id);
      saveRecentPhone(payload.phone);
      if (currentUser && currentUser.full_name && payload.requester_name.toLowerCase() === currentUser.full_name.toLowerCase()) {
        currentUser.phone = payload.phone;
        currentUser.delivery_channel = payload.delivery_channel;
        currentUser.delivery_contact = payload.delivery_contact;
      }
      showReceipt(res, payload);
      if (isCurrentUserAdmin()) {
        loadAdminRequests(true);
      }
      toast('บันทึกคำขอ ' + res.request_id + ' เรียบร้อย');
    } catch (e) {
      errBox.textContent = '⚠️ ส่งคำขอไม่สำเร็จ: ' + (e.message || e);
      errBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'ส่งคำขอข้อมูลและแจ้งขออนุญาต';
    }
  }

  /* ==================== AUTHENTICATED TRACKING ==================== */
  async function loadPublicRequests() {
    if (!currentSessionToken) return;
    renderRecentChips();
    const tbody = $('track-tbody');
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:26px;">กำลังดึงรายการคำขอล่าสุด...</td></tr>';
    $('track-alert').classList.add('hidden');
    try {
      const data = await apiPost({ action: 'list', session_token: currentSessionToken, limit: 200 });
      if (handleAuthRequired(data)) return;
      if (!data || !data.ok) throw new Error((data && data.error) || 'โหลดข้อมูลไม่สำเร็จ');
      cachedPublicItems = data.items || [];
      const st = data.stats || {};
      $('st-total').textContent = st.total ?? cachedPublicItems.length;
      $('st-pending').textContent = st.pending ?? 0;
      $('st-approved').textContent = (st.approved || 0) + (st.need_info || 0);
      $('st-completed').textContent = st.completed ?? 0;

      const depts = Array.from(new Set(cachedPublicItems.map((x) => x.department).filter(Boolean))).sort();
      const prevDept = $('t-dept').value;
      $('t-dept').innerHTML = '<option value="all">ทุกหน่วยงาน</option>' +
        depts.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
      if (depts.includes(prevDept)) $('t-dept').value = prevDept;

      const mineCount = cachedPublicItems.filter((x) => x.is_mine).length;
      const minePill = $('mine-count-pill');
      if (minePill) {
        minePill.textContent = String(mineCount);
        minePill.classList.toggle('hidden', mineCount === 0);
      }

      renderPublicTable();
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--st-reject-fg);padding:24px;">โหลดข้อมูลไม่สำเร็จ: ${escapeHtml(e.message || e)}</td></tr>`;
    }
  }

  function renderPublicTable() {
    const q = $('t-search').value.trim().toLowerCase();
    const st = $('t-status').value;
    const dept = $('t-dept').value;

    const filtered = cachedPublicItems.filter((r) => {
      if (filterMineOnly && !r.is_mine) return false;
      if (st !== 'all' && r.status !== st) return false;
      if (dept !== 'all' && r.department !== dept) return false;
      if (q) {
        const hay = `${r.request_id} ${r.report_title} ${r.department} ${r.requester_display} ${r.icd_codes} ${r.report_category || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const tbody = $('track-tbody');
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:28px;">ยังไม่มีรายการคำขอที่ตรงเงื่อนไข</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map((r) => `
      <tr>
        <td><span class="req-id-code">${escapeHtml(r.request_id)}</span>${r.is_mine ? '<span class="mine-badge">ของฉัน</span>' : ''}</td>
        <td style="white-space:nowrap;">${escapeHtml(formatThaiDateTime(r.created_at))}</td>
        <td>
          <div style="font-weight:600;">${escapeHtml(r.department)}</div>
          <div class="hint">${escapeHtml(r.requester_display)}</div>
        </td>
        <td>
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(r.report_title)}</div>
          <div>${categoryBadgeHtml(r.report_category)}${modeBadgeHtml(r.output_mode)}</div>
        </td>
        <td style="white-space:nowrap;">${escapeHtml(formatThaiDate(r.deadline))}</td>
        <td>
          ${statusBadgeHtml(r.status)}
          ${r.status_note ? `<div class="note-preview">${escapeHtml(r.status_note)}</div>` : ''}
        </td>
        <td>
          <button type="button" class="btn btn-secondary btn-sm" data-open-id="${escapeHtml(r.request_id)}">ดูรายละเอียด</button>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-open-id]').forEach((btn) => {
      btn.addEventListener('click', () => openTrackModalById(btn.dataset.openId));
    });
  }

  async function openTrackModalById(id) {
    if (!currentSessionToken) return;
    $('m-id').textContent = id;
    $('m-title').textContent = 'กำลังโหลดรายละเอียด...';
    $('m-body').innerHTML = '<div style="padding:18px;text-align:center;color:var(--muted);">กำลังดึงข้อมูล...</div>';
    $('detail-modal').classList.add('open');

    try {
      const data = await apiPost({ action: 'track', id, session_token: currentSessionToken });
      if (handleAuthRequired(data)) {
        $('detail-modal').classList.remove('open');
        return;
      }
      if (!data || !data.ok) throw new Error((data && data.error) || 'ไม่พบข้อมูลคำขอ');
      const r = data.item;
      const history = data.history || [];
      $('m-id').textContent = r.request_id;
      $('m-title').textContent = r.report_title;

      const infoRows = [
        ['สถานะปัจจุบัน', statusBadgeHtml(r.status) + (r.is_mine ? ' <span class="mine-badge">คำขอของคุณ</span>' : '')],
        ['ประเภทงาน & ผลลัพธ์', `${categoryBadgeHtml(r.report_category || 'disease_stats')} ${modeBadgeHtml(r.output_mode)}`],
        ['หน่วยงาน / ผู้ขอ', escapeHtml(`${r.department} (${r.requester_display})`)],
        ['วันที่ยื่น / อัปเดตล่าสุด', escapeHtml(`${formatThaiDateTime(r.created_at)} / ${formatThaiDateTime(r.updated_at)}`)],
        ['กำหนดส่ง / รูปแบบไฟล์', escapeHtml(`${formatThaiDate(r.deadline)} • ${r.file_format}${r.report_frequency ? ' • ' + r.report_frequency : ''}`)],
        ['ช่วงวันที่ข้อมูล', escapeHtml(`${formatThaiDate(r.date_start)} – ${formatThaiDate(r.date_end)}${r.ipd_date_basis ? ' (' + r.ipd_date_basis + ')' : ''}`)],
        ['จุดบริการ / เวร / หน่วยนับ', escapeHtml(`${r.service_points || '-'}${r.shift_filter ? ' • ' + r.shift_filter : ''} • ${r.counting_unit || '-'}`)],
        ['ขอบเขตพื้นที่', escapeHtml((r.area_scope || '-') + (r.area_detail ? ': ' + r.area_detail : ''))],
        ['เกณฑ์รหัสโรค', escapeHtml(`${r.icd_codes || 'ALL'} (${r.icd_mode || '-'}${r.icd_match_type ? ' • ' + r.icd_match_type : ''})${r.icd_exclude ? ' | ตัดออก: ' + r.icd_exclude : ''}`)],
        ['ประชากร & สิทธิ', escapeHtml(`${r.sex_filter || 'ทุกเพศ'} • ${r.age_filter || 'ทุกช่วงอายุ'} • ${r.pttype_filter || 'ทุกสิทธิ'}${r.vital_status_filter ? ' • ' + r.vital_status_filter : ''}`)],
        ['มิติ / คอลัมน์ที่ขอ', escapeHtml(r.dimensions_or_columns || '-')],
        ['แหล่งเทียบยอด / การใช้ต่อ', escapeHtml(`${r.compare_baseline || 'ไม่ได้เทียบกับระบบอื่น'}${r.usage_scope ? ' • ' + r.usage_scope : ''}`)],
        ['หมายเหตุจากฝ่ายสารสนเทศ', escapeHtml(r.status_note || '-') + (r.decided_by ? ` <span class="hint">(${escapeHtml(r.decided_by)})</span>` : '')]
      ];
      if (r.category_details) {
        infoRows.splice(2, 0, ['รายละเอียดหมวดงาน', escapeHtml(r.category_details)]);
      }

      const timelineHtml = history.length
        ? `<ul class="timeline">${history.map((h) => `
            <li>
              <div><strong>${escapeHtml(formatThaiDateTime(h.timestamp))}</strong> • ${statusBadgeHtml(h.new_status || 'pending')}</div>
              <div class="hint">${escapeHtml(h.note || h.action)} ${h.actor ? '(' + escapeHtml(h.actor) + ')' : ''}</div>
            </li>`).join('')}</ul>`
        : '<div class="hint">ยังไม่มีประวัติการเปลี่ยนสถานะ</div>';

      $('m-body').innerHTML = `
        <div class="summary-box">
          <div class="summary-grid">
            ${infoRows.map(([k, v]) => `<div class="summary-item"><strong>${k}</strong><div>${v}</div></div>`).join('')}
          </div>
        </div>
        <h4 style="margin:16px 0 6px;font-size:0.93rem;">ประวัติการดำเนินการ</h4>
        ${timelineHtml}
      `;
    } catch (e) {
      $('m-body').innerHTML = `<div class="alert-box danger">⚠️ ${escapeHtml(e.message || e)}</div>`;
    }
  }

  /* ==================== ADMIN PANEL ==================== */
  async function unlockAdmin() {
    const pin = $('a-pin').value.trim();
    const errEl = $('admin-lock-error');
    errEl.classList.add('hidden');
    if (!pin) {
      errEl.textContent = 'กรุณากรอก Admin PIN';
      errEl.classList.remove('hidden');
      return;
    }
    const btn = $('btn-admin-unlock');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบ...';
    try {
      const res = await apiPost({ action: 'admin_verify', admin_pin: pin });
      if (!res || !res.ok) throw new Error((res && res.error) || 'รหัส PIN ไม่ถูกต้อง');
      currentAdminPin = pin;
      sessionStorage.setItem('nakhu_admin_pin', pin);
      $('admin-lock-card').classList.add('hidden');
      $('admin-panel').classList.remove('hidden');
      loadAdminRequests();
    } catch (e) {
      errEl.textContent = '⚠️ ' + (e.message || e);
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'ปลดล็อกหน้าผู้ดูแล';
    }
  }

  async function loadAdminRequests(silentBackground) {
    if (!isCurrentUserAdmin()) return;
    const tbody = $('admin-tbody');
    if (!silentBackground) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">กำลังโหลดข้อมูลผู้ดูแล...</td></tr>';
    }
    try {
      const data = await apiPost({
        action: 'admin_list',
        session_token: currentSessionToken,
        admin_pin: currentAdminPin
      });
      if (handleAuthRequired(data)) return;
      if (!data || !data.ok) throw new Error((data && data.error) || 'ไม่สามารถโหลดข้อมูลได้');
      cachedAdminItems = data.items || [];
      const st = data.stats || {};
      const pendingCount = st.pending ?? 0;
      $('ast-total').textContent = st.total ?? cachedAdminItems.length;
      $('ast-pending').textContent = pendingCount;
      $('ast-approved').textContent = (st.approved || 0) + (st.need_info || 0);
      $('ast-completed').textContent = st.completed ?? 0;

      const pill = $('admin-pending-pill');
      if (pill) {
        pill.textContent = String(pendingCount);
        pill.classList.toggle('hidden', pendingCount === 0);
      }

      renderAdminTable();
    } catch (e) {
      if (!silentBackground) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--st-reject-fg);padding:24px;">${escapeHtml(e.message || e)}</td></tr>`;
      }
    }
  }

  function renderAdminTable() {
    const tbody = $('admin-tbody');
    if (!cachedAdminItems.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">ยังไม่มีคำขอในระบบ</td></tr>';
      return;
    }
    const q = ($('a-search') ? $('a-search').value : '').trim().toLowerCase();
    const st = $('a-status') ? $('a-status').value : 'all';

    const filtered = cachedAdminItems.filter((r) => {
      if (st !== 'all' && r.status !== st) return false;
      if (q) {
        const hay = `${r.request_id} ${r.requester_name} ${r.department} ${r.phone} ${r.report_title} ${r.icd_codes || ''} ${r.delivery_contact || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">ไม่พบคำขอที่ตรงกับตัวกรอง</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map((r) => `
      <tr>
        <td>
          <div class="req-id-code">${escapeHtml(r.request_id)}${r.urgency_reason ? '<span class="urgent-badge">ด่วน</span>' : ''}</div>
          <div class="hint">${escapeHtml(formatThaiDateTime(r.created_at))}</div>
          <div class="hint">ส่ง: ${escapeHtml(formatThaiDate(r.deadline))}</div>
        </td>
        <td>
          <div style="font-weight:600;">${escapeHtml(r.requester_name)}</div>
          <div class="hint">${escapeHtml(r.department)}</div>
          <div class="hint">📞 ${escapeHtml(r.phone)}</div>
          <div class="hint">📤 ${escapeHtml(r.delivery_channel ? (r.delivery_channel + (r.delivery_contact ? ': ' + r.delivery_contact : '')) : (r.email || '-'))}</div>
        </td>
        <td>
          <div style="font-weight:600;margin-bottom:3px;">${escapeHtml(r.report_title)}</div>
          <div>${categoryBadgeHtml(r.report_category)}${modeBadgeHtml(r.output_mode)}</div>
          <div class="hint">${escapeHtml(formatThaiDate(r.date_start))}–${escapeHtml(formatThaiDate(r.date_end))} • ICD: ${escapeHtml(r.icd_codes || 'ALL')}</div>
        </td>
        <td><span class="hint">${escapeHtml(r.webhook_status || '-')}</span></td>
        <td>
          ${statusBadgeHtml(r.status)}
          ${r.status_note ? `<div class="note-preview">${escapeHtml(r.status_note)}</div>` : ''}
        </td>
        <td>
          <button type="button" class="btn btn-primary btn-sm" data-admin-edit="${escapeHtml(r.request_id)}">ดูสเปก / อัปเดต</button>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-admin-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openAdminEditModal(btn.dataset.adminEdit));
    });
  }

  function openAdminEditModal(id) {
    const r = cachedAdminItems.find((x) => x.request_id === id);
    if (!r) return;
    activeAdminReqId = id;
    $('am-id').textContent = r.request_id;
    $('am-title').textContent = r.report_title;
    $('am-status').value = r.status || 'pending';
    $('am-note').value = r.status_note || '';
    $('am-error').classList.add('hidden');

    const specRows = [
      ['ผู้ขอ & ติดต่อ', `${r.requester_name} (${r.requester_position}) • ${r.department} • โทร ${r.phone}`],
      ['ช่องทางส่งไฟล์', `${r.delivery_channel || '-'} ${r.delivery_contact || r.email || ''} • ${r.file_format}`],
      ['วัตถุประสงค์ & การใช้ต่อ', `${r.purpose} | ${r.usage_scope || '-'} | ${r.report_frequency || '-'}`],
      ['กำหนดส่ง / ความเร่งด่วน', `${formatThaiDate(r.deadline)}${r.urgency_reason ? ' • ด่วน: ' + r.urgency_reason : ''}`],
      ['ประเภทงาน & รายละเอียด', `${categoryLabel(r.report_category)}${r.category_details ? ' — ' + r.category_details : ''}`],
      ['ช่วงวันที่ / IPD / เวร', `${formatThaiDate(r.date_start)} – ${formatThaiDate(r.date_end)}${r.ipd_date_basis ? ' • ' + r.ipd_date_basis : ''} • ${r.shift_filter || 'ทุกช่วงเวลา'}`],
      ['จุดบริการ & หน่วยนับ', `${r.service_points || '-'} • ${r.counting_unit || '-'}`],
      ['พื้นที่ / ICD / ตัดออก', `${r.area_scope}${r.area_detail ? ': ' + r.area_detail : ''} | ICD: ${r.icd_codes} (${r.icd_mode})${r.icd_exclude ? ' | ตัดออก: ' + r.icd_exclude : ''}`],
      ['ประชากร & สิทธิ', `${r.sex_filter || 'ทุกเพศ'} • ${r.age_filter || 'ทุกช่วงอายุ'} • ${r.pttype_filter || 'ทุกสิทธิ'} • ${r.vital_status_filter || '-'}`],
      ['ผลลัพธ์ / คอลัมน์', `${r.output_mode === 'individual_list' ? 'รายบุคคล (PDPA)' : 'ยอดสรุป'}: ${r.dimensions_or_columns || '-'}`],
      ['อ้างอิง / แหล่งเทียบยอด', `${r.reference_link || '-'} | เทียบยอด: ${r.compare_baseline || '-'}`],
      ['หัวหน้า / PDPA', `${r.approver_name || '-'} (${r.approver_position || '-'})${r.pdpa_approval_ref ? ' • ' + r.pdpa_approval_ref : ''}`]
    ];
    if (r.extra_conditions) {
      specRows.push(['เงื่อนไขเพิ่มเติม', r.extra_conditions]);
    }
    $('am-spec-box').innerHTML = '<div class="summary-grid">' + specRows.map(([k, v]) =>
      `<div class="summary-item"><strong>${escapeHtml(k)}</strong><span>${escapeHtml(v)}</span></div>`
    ).join('') + '</div>';

    $('admin-modal').classList.add('open');
  }

  async function saveAdminStatus() {
    const errEl = $('am-error');
    errEl.classList.add('hidden');
    const btn = $('btn-am-save');
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึก...';
    try {
      const res = await apiPost({
        action: 'update_status',
        session_token: currentSessionToken,
        admin_pin: currentAdminPin,
        request_id: activeAdminReqId,
        status: $('am-status').value,
        status_note: $('am-note').value.trim(),
        decided_by: $('am-by').value.trim() || 'ฝ่ายสารสนเทศ รพ.นาคู'
      });
      if (handleAuthRequired(res)) return;
      if (!res || !res.ok) throw new Error((res && res.error) || 'บันทึกไม่สำเร็จ');
      $('admin-modal').classList.remove('open');
      toast('อัปเดตสถานะ ' + activeAdminReqId + ' เรียบร้อย');
      loadAdminRequests();
    } catch (e) {
      errEl.textContent = '⚠️ ' + (e.message || e);
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึกสถานะ';
    }
  }

  async function retryWebhookFromAdmin() {
    const btn = $('btn-am-retry-wh');
    btn.disabled = true;
    try {
      const res = await apiPost({
        action: 'retry_webhook',
        session_token: currentSessionToken,
        admin_pin: currentAdminPin,
        request_id: activeAdminReqId
      });
      if (handleAuthRequired(res)) return;
      if (!res || !res.ok) throw new Error((res && res.error) || 'ส่งซ้ำไม่สำเร็จ');
      toast('ผลส่งแจ้งเตือน: ' + res.webhook_status);
      loadAdminRequests();
    } catch (e) {
      toast('ส่งซ้ำไม่สำเร็จ: ' + (e.message || e));
    } finally {
      btn.disabled = false;
    }
  }

  /* ==================== INIT ==================== */
  function resetAllDynamicFields() {
    $('clinic-detail-wrap').classList.add('hidden');
    $('area-detail-wrap').classList.add('hidden');
    $('f-shift-custom').classList.add('hidden');
    $('f-age-custom').classList.add('hidden');

    if (cb.name) cb.name.clear(true);
    if (cb.position) cb.position.clear(true);
    if (cb.dept) cb.dept.clear(true);
    if (cb.phone) cb.phone.clear(true);
    if (cb.referHosp) cb.referHosp.setValue('ทุกโรงพยาบาลปลายทาง', true);
    if (cb.pttype) cb.pttype.setValue('ทุกสิทธิการรักษา', true);
    if (cb.clinDetail) cb.clinDetail.clear(true);
    if (cb.clinicDetail) cb.clinicDetail.clear(true);
    if (cb.areaDetail) cb.areaDetail.clear(true);
    if (cb.icdCodes) cb.icdCodes.clear(true);
    if (cb.icdExclude) cb.icdExclude.clear(true);
    if (cb.approverName) cb.approverName.clear(true);
    if (cb.approverPos) cb.approverPos.clear(true);

    $('f-deadline').min = toYmd(new Date());
    setDatePreset('fy_prev1');
    setDeadlineOffset(3);
    updateDeliveryChannelState();
    updateCategoryState(false);
    updateClinicalComboboxItems();
    updateIpdBasisState();
    updateIcdState();
    updateOutputModeState();
    if (currentUser) {
      applyStaffMemberToRequester(currentUser, true);
    }
    updateLiveSummary();
  }

  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // HOSxP Login Gate & Logout
    $('login-form').addEventListener('submit', handleLoginSubmit);
    $('btn-toggle-pw').addEventListener('click', () => {
      const pw = $('login-password');
      const isHidden = pw.type === 'password';
      pw.type = isHidden ? 'text' : 'password';
      $('btn-toggle-pw').textContent = isHidden ? '🙈' : '👁️';
    });
    $('btn-logout').addEventListener('click', () => {
      exitToLoginGate('');
      toast('ออกจากระบบเรียบร้อยแล้ว');
    });
    $('btn-fill-my-profile').addEventListener('click', () => {
      if (currentUser) applyStaffMemberToRequester(currentUser, false);
    });

    document.querySelectorAll('input[name="delivery_channel"]').forEach((r) => {
      r.addEventListener('change', () => { updateDeliveryChannelState(); updateLiveSummary(); });
    });

    $('purpose-chips').querySelectorAll('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ta = $('f-purpose');
        const txt = btn.dataset.add;
        ta.value = ta.value.trim() ? ta.value.trim() + ' • ' + txt : txt;
        updateLiveSummary();
      });
    });

    $('deadline-chips').querySelectorAll('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => setDeadlineOffset(parseInt(btn.dataset.days, 10)));
    });
    $('f-deadline').addEventListener('change', () => { updateDeadlineLabel(); updateLiveSummary(); });

    document.querySelectorAll('input[name="report_category"]').forEach((r) => {
      r.addEventListener('change', () => { updateCategoryState(true); updateLiveSummary(); });
    });

    $('f-clin-focus').addEventListener('change', () => {
      updateClinicalComboboxItems();
      updateLiveSummary();
    });

    $('f-date-start').addEventListener('change', () => {
      document.querySelectorAll('#date-preset-chips .chip-btn').forEach((b) => b.classList.toggle('active', b.dataset.preset === 'custom'));
      updateDateRangeLabel();
      updateLiveSummary();
    });
    $('f-date-end').addEventListener('change', () => {
      document.querySelectorAll('#date-preset-chips .chip-btn').forEach((b) => b.classList.toggle('active', b.dataset.preset === 'custom'));
      updateDateRangeLabel();
      updateLiveSummary();
    });

    $('sp-quick-chips').querySelectorAll('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.sp;
        document.querySelectorAll('input[name="service_points"]').forEach((chk) => {
          if (mode === 'opd_er') {
            chk.checked = chk.value.includes('OPD') || chk.value.includes('ER');
          } else if (mode === 'all_core') {
            chk.checked = chk.value.includes('OPD') || chk.value.includes('ER') || chk.value.includes('IPD');
          }
        });
        $('clinic-detail-wrap').classList.toggle('hidden', !$('sp-clinic-chk').checked);
        updateIpdBasisState();
        updateLiveSummary();
      });
    });

    $('sp-ipd-chk').addEventListener('change', () => { updateIpdBasisState(); updateLiveSummary(); });
    $('sp-clinic-chk').addEventListener('change', () => {
      $('clinic-detail-wrap').classList.toggle('hidden', !$('sp-clinic-chk').checked);
      updateLiveSummary();
    });

    $('f-shift').addEventListener('change', () => {
      $('f-shift-custom').classList.toggle('hidden', $('f-shift').value !== 'ระบุช่วงเวลาเอง');
      updateLiveSummary();
    });
    $('f-age').addEventListener('change', () => {
      $('f-age-custom').classList.toggle('hidden', $('f-age').value !== 'ระบุช่วงอายุเอง');
      updateLiveSummary();
    });

    document.querySelectorAll('input[name="area_scope"]').forEach((r) => {
      r.addEventListener('change', () => {
        $('area-detail-wrap').classList.toggle('hidden', !$('area-custom-radio').checked);
        updateLiveSummary();
      });
    });

    document.querySelectorAll('input[name="icd_mode"]').forEach((r) => {
      r.addEventListener('change', () => { updateIcdState(); updateLiveSummary(); });
    });

    $('icd-quick-chips').querySelectorAll('[data-icd-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (cb.icdCodes) cb.icdCodes.addTag(btn.dataset.icdAdd, null, false);
      });
    });
    $('icd-excl-chips').querySelectorAll('[data-excl-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (cb.icdExclude) cb.icdExclude.addTag(btn.dataset.exclAdd, null, false);
      });
    });

    document.querySelectorAll('input[name="output_mode"]').forEach((r) => {
      r.addEventListener('change', () => { updateOutputModeState(); updateLiveSummary(); });
    });

    $('request-form').addEventListener('input', updateLiveSummary);
    $('request-form').addEventListener('change', updateLiveSummary);
    $('request-form').addEventListener('submit', handleFormSubmit);

    $('btn-reset-form').addEventListener('click', () => {
      $('request-form').reset();
      resetAllDynamicFields();
    });

    $('btn-copy-id').addEventListener('click', () => {
      navigator.clipboard.writeText(lastReceiptId).then(() => toast('คัดลอกรหัส ' + lastReceiptId + ' แล้ว'));
    });
    $('btn-copy-link').addEventListener('click', () => {
      const link = `${location.origin}${location.pathname}?track=${encodeURIComponent(lastReceiptId)}`;
      navigator.clipboard.writeText(link).then(() => toast('คัดลอกลิงก์ติดตามสถานะแล้ว'));
    });
    $('btn-go-track').addEventListener('click', () => {
      switchTab('track');
      setTimeout(() => openTrackModalById(lastReceiptId), 300);
    });
    $('btn-new-request').addEventListener('click', () => {
      $('receipt-card').classList.add('hidden');
      $('request-form').classList.remove('hidden');
      $('btn-reset-form').click();
    });

    // Tracking filters
    $('t-search').addEventListener('input', renderPublicTable);
    $('t-status').addEventListener('change', renderPublicTable);
    $('t-dept').addEventListener('change', renderPublicTable);
    $('btn-filter-mine').addEventListener('click', () => {
      filterMineOnly = !filterMineOnly;
      $('btn-filter-mine').classList.toggle('active-filter', filterMineOnly);
      renderPublicTable();
    });
    $('btn-refresh-track').addEventListener('click', loadPublicRequests);

    // Modals & Escape key support
    $('btn-close-modal').addEventListener('click', () => $('detail-modal').classList.remove('open'));
    $('detail-modal').addEventListener('click', (e) => { if (e.target === $('detail-modal')) $('detail-modal').classList.remove('open'); });
    $('btn-close-admin-modal').addEventListener('click', () => $('admin-modal').classList.remove('open'));
    $('admin-modal').addEventListener('click', (e) => { if (e.target === $('admin-modal')) $('admin-modal').classList.remove('open'); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if ($('admin-modal').classList.contains('open')) $('admin-modal').classList.remove('open');
        else if ($('detail-modal').classList.contains('open')) $('detail-modal').classList.remove('open');
      }
    });

    // Admin
    $('btn-admin-unlock').addEventListener('click', unlockAdmin);
    $('a-pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlockAdmin(); });
    $('btn-admin-refresh').addEventListener('click', () => loadAdminRequests(false));
    if ($('a-search')) $('a-search').addEventListener('input', renderAdminTable);
    if ($('a-status')) $('a-status').addEventListener('change', renderAdminTable);
    $('btn-admin-lock').addEventListener('click', () => {
      if (currentUser && currentUser.is_admin) return;
      currentAdminPin = '';
      sessionStorage.removeItem('nakhu_admin_pin');
      $('admin-panel').classList.add('hidden');
      $('admin-lock-card').classList.remove('hidden');
      $('a-pin').value = '';
    });
    $('am-note-chips').querySelectorAll('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => { $('am-note').value = btn.dataset.note; });
    });
    $('btn-am-save').addEventListener('click', saveAdminStatus);
    $('btn-am-retry-wh').addEventListener('click', retryWebhookFromAdmin);
  }

  initTheme();
  initDynamicDatePresets();
  initComboboxes();
  bindEvents();
  resetAllDynamicFields();
  checkBackendStatus();

  // Deep link support (?track=REQ-70-0001) — preserved across mandatory HOSxP login
  const params = new URLSearchParams(location.search);
  const trackId = params.get('track');
  if (trackId) {
    pendingTrackId = trackId.trim().toUpperCase();
  }

  restoreExistingSession();
})();
