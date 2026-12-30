/* Nakhu Hospital Data Request Portal v5.4 - prominent video showcase & post-notice intro guide */
(function () {
  'use strict';

  const GUIDE_CHAPTERS = [
    { id: 'open',   t: 22.5,   time: '0:22', label: 'เข้าเว็บ' },
    { id: 'notice', t: 31.95,  time: '0:32', label: 'ข้อควรทราบก่อนใช้' },
    { id: 'login',  t: 46,     time: '0:46', label: 'ล็อกอิน' },
    { id: 'step1',  t: 69,     time: '1:09', label: 'ขั้น 1 ผู้ขอข้อมูล' },
    { id: 'step2',  t: 86.55,  time: '1:26', label: 'ขั้น 2 เรื่องที่ขอ' },
    { id: 'step3',  t: 113.25, time: '1:53', label: 'ขั้น 3 ขอบเขตข้อมูล' },
    { id: 'step4',  t: 138.35, time: '2:18', label: 'ขั้น 4 รูปแบบผลลัพธ์' },
    { id: 'step5',  t: 158.5,  time: '2:38', label: 'ขั้น 5 ตรวจสอบและส่ง' },
    { id: 'code',   t: 171.4,  time: '2:51', label: 'รับรหัสคำขอ' },
    { id: 'track',  t: 180.05, time: '3:00', label: 'ติดตามสถานะ' },
    { id: 'file',   t: 207,    time: '3:27', label: 'หลังได้ไฟล์แล้ว' },
    { id: 'recap',  t: 215.25, time: '3:35', label: 'ทบทวนทั้งหมด' }
  ];
  let guideInlinePlayer = null;
  let guideModalPlayer = null;
  let guideModalIntroMode = false;
  let guideModalIntroStarted = false;
  let pendingPostNoticeEntry = false;

  const API_URL = (window.NAKHU_CONFIG && window.NAKHU_CONFIG.API_URL || '').trim();
  const STATUS_META = {
    pending: { label: 'รอพิจารณา', cls: 'status-pending' },
    approved: { label: 'กำลังจัดทำ', cls: 'status-approved' },
    need_info: { label: 'ขอข้อมูลเพิ่ม', cls: 'status-need_info' },
    completed: { label: 'เสร็จแล้ว', cls: 'status-completed' },
    rejected: { label: 'ไม่อนุมัติ', cls: 'status-rejected' }
  };

  const CATEGORY_LABELS = {
    disease_stats: 'สถิติตามโรค',
    ranking: 'จัดอันดับโรค',
    refer_out: 'การส่งต่อผู้ป่วย',
    kpi_time: 'ตัวชี้วัดและเวลา',
    clinical_other: 'แล็บ ยา และอื่นๆ'
  };

  const STEP_TITLES = ['ผู้ขอข้อมูล', 'เรื่องที่ขอ', 'ขอบเขตข้อมูล', 'รูปแบบผลลัพธ์', 'ตรวจสอบและส่ง'];
  const LAST_STEP = STEP_TITLES.length;

  const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const THEME_KEY = 'nakhu_theme_v1';
  const SESSION_KEY = 'nakhu_hosxp_session_v4';
  const notice = document.getElementById('entry-notice');
  const noticeVersion = notice.dataset.version;
  let acknowledged = false;
  let sessionEpoch = 0;
  let expiryTimer;
  let recentIds = [];
  let trackOpenSequence = 0;
  let requesterName = '';
  let approverName = '';

  let cachedPublicItems = [];
  let cachedAdminItems = [];
  let currentAdminPin = '';
  let backendAdminPinConfigured = false;
  let backendWebhookConfigured = null;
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
  let currentTab = 'request';
  let currentStep = 1;
  let maxStep = 1;
  let receiptOpen = false;
  let trackStatus = 'all';
  let adminStatus = 'all';
  let publicStats = {};
  let adminStats = {};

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

  function icon(name) {
    return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  }

  function showAlert(el, msg) {
    el.innerHTML = icon('alert') + '<div>' + escapeHtml(msg) + '</div>';
    el.classList.remove('hidden');
  }

  function copyText(text, doneMsg) {
    const fail = () => window.prompt('คัดลอกข้อความนี้', text);
    if (!navigator.clipboard) { fail(); return; }
    navigator.clipboard.writeText(text).then(() => toast(doneMsg), fail);
  }

  /** rows: [label, plain text value] */
  function specHtml(rows, lined) {
    return `<dl class="spec${lined ? ' lined' : ''}">` + rows.map(([k, v, missing]) =>
      `<div><dt>${escapeHtml(k)}</dt><dd${missing ? ' class="missing"' : ''}>${escapeHtml(v)}</dd></div>`
    ).join('') + '</dl>';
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

  function modeTagHtml(mode) {
    return mode === 'individual_list' ? '<span class="tag warn">ข้อมูลรายบุคคล</span>' : '';
  }

  function categoryLabel(cat) {
    return CATEGORY_LABELS[cat] || cat || CATEGORY_LABELS.disease_stats;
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

  /* ==================== THEME, MODALS & NAVIGATION ==================== */
  function initTheme() {
    const buttons = document.querySelectorAll('[data-theme-toggle]');
    const apply = (theme) => {
      document.documentElement.setAttribute('data-theme', theme);
      buttons.forEach((b) => {
        b.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
        b.setAttribute('aria-label', theme === 'dark' ? 'เปลี่ยนเป็นหน้าจอสว่าง' : 'เปลี่ยนเป็นหน้าจอสีเข้ม');
        b.title = b.getAttribute('aria-label');
      });
    };
    let saved = 'light';
    try { saved = localStorage.getItem(THEME_KEY) || 'light'; } catch (e) {}
    apply(saved);
    buttons.forEach((b) => b.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
      apply(next);
    }));
  }

  let modalReturnFocus = null;

  function openModal(id) {
    const el = $(id);
    if (!el.classList.contains('open')) modalReturnFocus = document.activeElement;
    el.classList.add('open');
    const body = el.querySelector('.modal-body');
    if (body) body.scrollTop = 0;
    document.body.classList.add('modal-open');
    el.querySelector('.modal-head .icon-btn').focus();
  }

  function closeModal(id) {
    const el = $(id);
    if (!el.classList.contains('open')) return;
    el.classList.remove('open');
    if (id === 'detail-modal') trackOpenSequence++;
    if (id === 'guide-modal') {
      if (guideModalPlayer) guideModalPlayer.pause();
      guideModalIntroMode = false;
      guideModalIntroStarted = false;
    }
    document.body.classList.remove('modal-open');
    if (id === 'webhook-modal') {
      const inp = $('wh-secret-input');
      if (inp) { inp.value = ''; inp.type = 'password'; }
      const tog = $('btn-wh-toggle-secret');
      if (tog) { tog.innerHTML = icon('eye'); tog.setAttribute('aria-pressed', 'false'); tog.setAttribute('aria-label', 'แสดงรหัส'); }
    }
    if (id === 'guide-modal' && pendingPostNoticeEntry) {
      pendingPostNoticeEntry = false;
      modalReturnFocus = null;
      finishPostNoticeEntry();
      return;
    }
    if (modalReturnFocus && document.contains(modalReturnFocus)) modalReturnFocus.focus();
    modalReturnFocus = null;
  }

  function trapModalFocus(e) {
    const el = document.querySelector('.modal-backdrop.open');
    if (!el) return;
    if (e.key === 'Escape') { closeModal(el.id); return; }
    if (e.key !== 'Tab') return;
    const items = Array.from(el.querySelectorAll('button, input, select, textarea, a[href], video[controls]'))
      .filter((x) => !x.disabled && x.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function isCurrentUserAdmin() {
    return Boolean((currentUser && currentUser.is_admin) || currentAdminPin);
  }

  // Browser Back returns to the previous step or page instead of leaving the site
  function saveNav(replace) {
    const state = { tab: currentTab, step: currentStep, receipt: receiptOpen };
    const url = location.pathname + location.search + (currentTab === 'request' ? '' : '#' + currentTab);
    try { history[replace ? 'replaceState' : 'pushState'](state, '', url); } catch (e) {}
  }

  function showTab(tab) {
    if (!['request', 'track', 'guide', 'admin'].includes(tab)) tab = 'request';
    if (tab === 'admin' && $('tab-btn-admin').classList.contains('hidden')) tab = 'request';
    if (currentTab === 'guide' && tab !== 'guide' && guideInlinePlayer) guideInlinePlayer.pause();
    currentTab = tab;
    ['request', 'track', 'guide', 'admin'].forEach((t) => {
      $('view-' + t).classList.toggle('active', t === tab);
      $('tab-btn-' + t).classList.toggle('active', t === tab);
      if (t === tab) $('tab-btn-' + t).setAttribute('aria-current', 'page');
      else $('tab-btn-' + t).removeAttribute('aria-current');
    });
    if (tab === 'track') loadPublicRequests();
    else if (tab === 'guide' && guideInlinePlayer) guideInlinePlayer.prepare();
    else if (tab === 'admin' && isCurrentUserAdmin()) loadAdminRequests();
  }

  window.switchTab = function switchTab(tab) {
    if (!currentSessionToken) return;
    const changed = tab !== currentTab || (tab === 'request' && receiptOpen);
    if (tab === 'request') setReceiptOpen(false);
    showTab(tab);
    if (changed) saveNav(false);
    window.scrollTo(0, 0);
  };

  function handlePopState(ev) {
    if (!currentSessionToken) return;
    closeModal('admin-modal');
    closeModal('detail-modal');
    closeModal('webhook-modal');
    closeModal('guide-modal');
    const s = ev.state || { tab: location.hash.slice(1) || 'request', step: currentStep };
    if (s.tab === 'request') {
      setReceiptOpen(Boolean(s.receipt && lastReceiptId));
      showStep(Math.min(s.step || 1, maxStep));
    }
    showTab(s.tab);
  }

  /* ==================== STEPS ==================== */
  function renderStepper() {
    document.querySelectorAll('#step-list li').forEach((li, i) => {
      const n = i + 1;
      const btn = li.querySelector('button');
      const isDone = n !== currentStep && n < maxStep;
      li.classList.toggle('current', n === currentStep);
      li.classList.toggle('done', isDone);
      btn.disabled = n > maxStep;
      if (n === currentStep) btn.setAttribute('aria-current', 'step');
      else btn.removeAttribute('aria-current');
      li.querySelector('.step-dot').innerHTML = isDone ? icon('check') : String(n);
    });
    $('step-mobile-label').textContent = `ขั้นที่ ${currentStep} จาก ${LAST_STEP}`;
    $('step-mobile-title').textContent = STEP_TITLES[currentStep - 1];
    $('step-progress-bar').style.width = (currentStep / LAST_STEP * 100) + '%';
  }

  function showStep(n) {
    currentStep = n;
    maxStep = Math.max(maxStep, n);
    document.querySelectorAll('#request-form .step').forEach((s) => {
      s.classList.toggle('active', Number(s.dataset.step) === n);
    });
    $('btn-prev').classList.toggle('hidden', n === 1);
    $('btn-next').classList.toggle('hidden', n === LAST_STEP);
    $('btn-next').textContent = n === LAST_STEP - 1 ? 'ตรวจสอบคำขอ' : 'ถัดไป';
    $('btn-submit').classList.toggle('hidden', n !== LAST_STEP);
    $('form-error').classList.add('hidden');
    renderStepper();
    updateLiveSummary();
  }

  function goToStep(n) {
    showStep(n);
    saveNav(false);
    const stepper = document.querySelector('.stepper');
    const compact = getComputedStyle($('step-list')).display === 'none';
    const formTop = $('request-form').getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, compact ? Math.max(0, formTop - stepper.offsetHeight - 16) : 0);
    $(`step${n}-h`).focus({ preventScroll: true });
  }

  function goNext() {
    const errs = validateAll(collectFormPayload()).filter((e) => e.step === currentStep);
    showFieldErrors(errs);
    if (!errs.length) goToStep(currentStep + 1);
  }

  function removeFieldError(el) {
    const field = el.closest('.field');
    if (field) {
      field.classList.remove('invalid');
      const t = errorFocusTarget(el.dataset.for);
      if (t) { t.removeAttribute('aria-invalid'); t.removeAttribute('aria-describedby'); }
    }
    el.remove();
  }

  function clearFieldErrors() {
    document.querySelectorAll('#request-form .field-error').forEach(removeFieldError);
  }

  function errorFocusTarget(id) {
    const el = $(id);
    if (!el) return null;
    if (el._combobox) return el._combobox.searchInput;
    return el.matches('input, select, textarea') ? el : el.querySelector('input');
  }

  function showFieldErrors(errs) {
    clearFieldErrors();
    errs.forEach((e) => {
      const field = $(e.id).classList.contains('field') ? $(e.id) : $(e.id).closest('.field');
      const box = document.createElement('div');
      box.className = 'field-error';
      box.id = 'err-' + e.id;
      box.dataset.for = e.id;
      box.innerHTML = icon('alert') + '<span>' + escapeHtml(e.msg) + '</span>';
      field.appendChild(box);
      field.classList.add('invalid');
      const more = field.closest('details');
      if (more) more.open = true;
      const target = errorFocusTarget(e.id);
      if (target) {
        target.setAttribute('aria-invalid', 'true');
        target.setAttribute('aria-describedby', box.id);
      }
    });
    if (errs.length) {
      const cbx = $(errs[0].id)._combobox;
      const target = errorFocusTarget(errs[0].id);
      if (cbx) cbx.focusQuietly();
      else if (target) target.focus({ preventScroll: true });
      $('err-' + errs[0].id).closest('.field').scrollIntoView({ block: 'center' });
    }
  }

  // Remove or reword messages as soon as the user fixes the field; never add new ones while typing
  function refreshFieldErrors(payload) {
    const shown = document.querySelectorAll('#request-form .field-error');
    if (!shown.length) return;
    const errs = validateAll(payload);
    shown.forEach((el) => {
      const still = errs.find((e) => e.id === el.dataset.for);
      if (!still) removeFieldError(el);
      else el.querySelector('span').textContent = still.msg;
    });
  }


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
    if (!acknowledged) throw new Error('กรุณาอ่านข้อควรทราบก่อนเข้าใช้');
    const epoch = sessionEpoch;
    const isEntry = ['hosxp_login', 'session_check'].includes(payload.action);
    if (isEntry) {
      payload.notice_version = noticeVersion;
      payload.notice_acknowledged = true;
    }
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    });
    if (!res.ok) throw new Error('เซิร์ฟเวอร์ตอบกลับสถานะ ' + res.status);
    const result = await res.json();
    if (epoch !== sessionEpoch) throw new Error('สิ้นสุดการเข้าใช้รอบนี้แล้ว');
    if (isEntry && result.ok && result.notice_version !== noticeVersion) {
      throw new Error('ระบบกำลังปรับปรุงข้อควรทราบ กรุณาโหลดหน้าใหม่หรือติดต่อฝ่ายสารสนเทศ');
    }
    return result;
  }

  async function checkBackendStatus() {
    const set = (cls, appText, loginText) => {
      $('api-dot').className = 'conn-dot ' + cls;
      $('login-api-dot').className = 'conn-dot ' + cls;
      $('api-status-text').textContent = appText;
      $('login-api-text').textContent = loginText || appText;
    };
    if (!API_URL) {
      $('api-missing-alert').classList.remove('hidden');
      set('warn', 'ยังไม่ได้เชื่อมต่อฐานเก็บคำขอ');
      return;
    }
    try {
      const data = await apiGet({ action: 'ping' });
      if (!data || !data.ok) throw new Error('bad ping');
      backendAdminPinConfigured = Boolean(data.admin_pin_configured);
      backendWebhookConfigured = Boolean(data.webhook_configured);
      updateWebhookUi();
      if (data.notice_version !== noticeVersion) set('warn', 'ระบบกำลังปรับปรุง กรุณาโหลดหน้าเว็บใหม่');
      else if (data.auth_configured) set('online', 'ระบบพร้อมใช้งาน');
      else set('warn', 'ยังเข้าสู่ระบบไม่ได้ กรุณาแจ้งฝ่ายสารสนเทศให้ปรับบัญชี HOSxP');
    } catch (e) {
      set('warn', 'เชื่อมต่อระบบไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต');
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
    const make = (key, id, opts) => {
      cb[key] = new window.NakhuCombobox($(id), Object.assign({ mode: 'single', onChange: () => updateLiveSummary() }, opts));
    };
    const customHint = 'ไม่มีในรายการ พิมพ์เองได้';
    const multiHint = 'เลือกได้หลายรายการ หรือพิมพ์เองแล้วกด Enter';

    make('name', 'f-name', {
      footerHint: 'เลือกชื่อแล้วระบบจะเติมตำแหน่งและหน่วยงานให้',
      onSelect: (it) => applyStaffMemberToRequester(it.raw, false)
    });
    make('position', 'f-position', { footerHint: customHint });
    make('dept', 'f-dept', { footerHint: customHint });
    make('phone', 'f-phone', { footerHint: 'กรอกเบอร์สำหรับติดต่อผู้ขอ' });
    make('referHosp', 'f-refer-hosp', { footerHint: 'เรียงตามโรงพยาบาลที่ส่งต่อบ่อย' });
    make('clinDetail', 'f-clin-detail', { mode: 'multi', footerHint: multiHint });
    make('clinicDetail', 'f-clinic-detail', { mode: 'multi', footerHint: multiHint });
    make('areaDetail', 'f-area-detail', { mode: 'multi', footerHint: multiHint });
    make('icdCodes', 'f-icd-codes', {
      mode: 'multi',
      preserveOrder: true,
      normalizeTag: normalizeIcdTag,
      footerHint: 'ค้นด้วยรหัส ชื่อไทย หรือชื่ออังกฤษ พิมพ์ช่วงเช่น E10-E14 แล้วกด Enter ได้',
      onChange: () => { updateIcdState(); updateLiveSummary(); }
    });
    make('icdExclude', 'f-icd-exclude', {
      mode: 'multi',
      preserveOrder: true,
      normalizeTag: normalizeIcdTag,
      footerHint: 'พิมพ์ช่วงเช่น Z00-Z99 แล้วกด Enter ได้'
    });
    make('pttype', 'f-pttype', { footerHint: 'เลือกกลุ่มสิทธิ หรือค้นหาสิทธิย่อยใน HOSxP' });
    make('approverName', 'f-approver-name', {
      footerHint: 'เลือกชื่อแล้วระบบจะเติมตำแหน่งให้',
      onSelect: (it) => {
        approverName = it.value;
        if (cb.approverPos) cb.approverPos.setValue(it.raw.position || '', true);
      }
    });
    make('approverPos', 'f-approver-pos', { footerHint: customHint });
  }

  function isRequesterSelf(name) {
    return Boolean(currentUser && currentUser.full_name && name &&
      name.trim().toLowerCase() === currentUser.full_name.trim().toLowerCase());
  }

  function updateIdentityBanner() {
    const me = (currentUser && currentUser.full_name) || 'เจ้าหน้าที่ รพ.นาคู';
    const name = cb.name ? cb.name.getValue() : $('f-name').value.trim();
    const self = isRequesterSelf(name);
    $('btn-fill-my-profile').classList.toggle('hidden', self || !currentUser);
    if (self || !name) {
      $('logged-in-title').textContent = 'ยื่นคำขอในชื่อ ' + me;
      $('logged-in-sub').textContent = 'ระบบเติมข้อมูลจากบัญชี HOSxP ให้แล้ว แก้ไขได้หากไม่ตรง';
    } else {
      $('logged-in-title').textContent = 'ยื่นคำขอแทน ' + name;
      $('logged-in-sub').textContent = 'ผู้เข้าสู่ระบบคือ ' + me;
    }
  }

  function applyStaffMemberToRequester(st, silent) {
    if (!st) return;
    requesterName = st.full_name || '';
    if (cb.name) cb.name.setValue(st.full_name || '', true);
    if (cb.position) cb.position.setValue(st.position || '', true);
    if (cb.dept) cb.dept.setValue(st.department || '', true);

    // Never leave a previous person's phone or delivery contact when switching staff
    if (cb.phone) cb.phone.setValue(st.phone || '', true);
    else $('f-phone').value = st.phone || '';
    $('phone-hint').textContent = st.phone
      ? 'เติมจากคำขอของคุณแล้ว ตรวจสอบเบอร์ก่อนส่ง'
      : 'กรอกเบอร์ที่ติดต่อผู้ขอได้';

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
    if (!silent) toast('เติมข้อมูลของ ' + st.full_name + ' แล้ว');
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
      cb.clinDetail.setPlaceholder('พิมพ์ชื่อแล็บ เช่น HbA1c, FBS, Cr');
      hintEl.textContent = 'เลือกได้หลายรายการ หรือพิมพ์เกณฑ์เอง เช่น FBS > 300';
    } else if (focus.includes('รายการยา')) {
      cb.clinDetail.setItems(drugItems);
      cb.clinDetail.setPlaceholder('พิมพ์ชื่อยา เช่น Metformin, Insulin');
      hintEl.textContent = 'เลือกได้หลายรายการ หรือพิมพ์เงื่อนไขเอง';
    } else {
      cb.clinDetail.setItems(labItems.concat(drugItems));
      cb.clinDetail.setPlaceholder('พิมพ์สิ่งที่ต้องการ แล้วกด Enter');
      hintEl.textContent = 'พิมพ์ชื่อหัตถการ เกณฑ์คัดกรอง หรือค้นหาชื่อแล็บและยา';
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
        badge.textContent = `รายการค้นหาพร้อมใช้ (${icdN} รหัสโรค)`;
      }
    } catch (e) {
      if (badge) badge.textContent = 'โหลดรายการค้นหาไม่สำเร็จ พิมพ์กรอกเองได้';
    }
  }

  /* ==================== MANDATORY HOSxP LOGIN & SESSION ==================== */
  function setStaffDirectoryItems(items) {
    staffDirectory = items || [];
    const mapped = staffDirectory.map((s) => ({
      value: s.full_name,
      label: s.full_name,
      sub: [s.position, s.department].filter(Boolean).join(' • '),
      search: `${s.full_name} ${s.position} ${s.department}`,
      raw: { full_name: s.full_name, position: s.position, department: s.department }
    }));
    if (cb.name) cb.name.setItems(mapped);
    if (cb.approverName) cb.approverName.setItems(mapped);
    if (!mapped.length) {
      [cb.name, cb.approverName].filter(Boolean).forEach((box) => {
        box.close();
        box.filtered = [];
        box.menu.replaceChildren();
      });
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
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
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

  function setShellVisible(visible) {
    ['topbar', 'app-shell', 'main-nav-tabs', 'user-menu'].forEach((id) => $(id).classList.toggle('hidden', !visible));
    $('auth-gate').classList.toggle('hidden', visible);
    $('auth-checking-box').classList.add('hidden');
  }

  function showNotice() {
    const review = acknowledged;
    $('notice-decline').classList.toggle('hidden', review);
    $('notice-confirm').textContent = review ? 'ปิด' : 'รับทราบและเข้าใช้';
    notice.querySelector('details').open = false;
    if (!notice.open) notice.showModal();
    notice.querySelector('.notice-content').scrollTop = 0;
    $('notice-title').focus({ preventScroll: true });
  }

  function declineNotice() {
    if (notice.open) notice.close();
    if (acknowledged) return;
    clearStoredSessionToken();
    $('entry-locked').classList.remove('hidden');
    $('entry-locked').querySelector('button').focus();
  }

  function confirmNotice() {
    notice.close();
    if (acknowledged) return;
    acknowledged = true;
    $('entry-locked').classList.add('hidden');
    if (!readStoredSessionToken()) {
      $('login-form').classList.remove('hidden');
    }
    pendingPostNoticeEntry = true;
    openGuideModal('start', { fromNotice: true });
  }

  function finishPostNoticeEntry() {
    if (!acknowledged) return;
    restoreExistingSession();
  }

  function enterAuthenticatedApp(user, staffItems, expiresInSec) {
    if (!acknowledged || !currentSessionToken || !user || !(Number(expiresInSec) > 0)) {
      exitToLoginGate('กรุณาเข้าสู่ระบบใหม่');
      return;
    }
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => exitToLoginGate('หมดเวลาเข้าใช้ กรุณาเข้าสู่ระบบใหม่'), Number(expiresInSec) * 1000);
    currentUser = user || null;
    setStaffDirectoryItems(staffItems || []);
    setShellVisible(true);

    const isHosxpAdmin = Boolean(user && user.is_admin);
    $('btn-filter-mine').classList.toggle('hidden', !isHosxpAdmin);
    $('tracking-scope').textContent = isHosxpAdmin
      ? 'ผู้ดูแลดูได้ทุกคำขอ ปุ่มเฉพาะของฉันจะแสดงใบที่ยื่นด้วยบัญชีนี้หลังปรับระบบ'
      : 'ติดตามคำขอที่ยื่นด้วยบัญชีนี้ หากไม่พบใบเดิม ให้แจ้งรหัสคำขอกับฝ่ายสารสนเทศ';
    const displayName = (user && user.full_name) || 'เจ้าหน้าที่ รพ.นาคู';
    $('top-user-name').textContent = displayName;
    $('top-user-name').title = [displayName, user && user.position, user && user.department, isHosxpAdmin ? 'ผู้ดูแลระบบ' : '']
      .filter(Boolean).join(' • ');

    // HOSxP admin gets instant access; regular staff do not see the admin tab
    const urlWantsAdmin = new URLSearchParams(location.search).get('admin') === '1';
    const showAdminTab = isHosxpAdmin || Boolean(currentAdminPin) || (urlWantsAdmin && backendAdminPinConfigured);
    $('tab-btn-admin').classList.toggle('hidden', !showAdminTab);

    const unlocked = isHosxpAdmin || Boolean(currentAdminPin);
    $('admin-lock-card').classList.toggle('hidden', unlocked);
    $('admin-panel').classList.toggle('hidden', !unlocked);
    $('btn-admin-lock').classList.toggle('hidden', isHosxpAdmin || !unlocked);
    if (isHosxpAdmin) {
      $('am-by').value = displayName + ' (ฝ่ายสารสนเทศ รพ.นาคู)';
      updateWebhookUi();
      loadAdminRequests(true);
    } else if (!unlocked) {
      $('admin-pending-pill').classList.add('hidden');
    }

    loadHosxpLookups();
    if (cb.phone) cb.phone.setItems([]);
    if (currentUser) applyStaffMemberToRequester(currentUser, true);

    const hashTab = location.hash.slice(1);
    if (pendingTrackId) {
      const targetId = pendingTrackId;
      pendingTrackId = '';
      const q = new URLSearchParams(location.search);
      q.delete('track');
      const rest = q.toString();
      try { history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '')); } catch (e) {}
      showTab('track');
      openTrackModalById(targetId);
    } else {
      showTab(hashTab || 'request');
    }
    saveNav(true);
    window.scrollTo(0, 0);
  }

  function exitToLoginGate(errorMsg, keepNotice = false, preserveOtherTab = false) {
    sessionEpoch++;
    trackOpenSequence++;
    clearTimeout(expiryTimer);
    acknowledged = keepNotice;
    pendingPostNoticeEntry = false;
    guideModalIntroMode = false;
    guideModalIntroStarted = false;
    if (preserveOtherTab) currentSessionToken = '';
    else clearStoredSessionToken();
    if (notice.open) notice.close();
    closeModal('admin-modal');
    closeModal('detail-modal');
    closeModal('webhook-modal');
    closeModal('guide-modal');
    if (guideInlinePlayer) guideInlinePlayer.pause();
    currentUser = null;
    setStaffDirectoryItems([]);
    cachedPublicItems = [];
    cachedAdminItems = [];
    currentAdminPin = '';
    try { sessionStorage.removeItem('nakhu_admin_pin'); } catch (e) {}
    recentIds = [];
    lastReceiptId = activeAdminReqId = '';
    publicStats = {};
    adminStats = {};
    trackStatus = adminStatus = 'all';
    filterMineOnly = false;
    $('btn-filter-mine').setAttribute('aria-pressed', 'false');
    ['t-search', 'a-search', 'a-pin', 'am-note', 'am-by'].forEach((id) => $(id).value = '');
    ['live-summary', 'track-tbody', 'admin-tbody', 'am-spec-box', 'my-recent-chips',
      'm-title', 'm-id', 'm-body', 'am-title', 'am-id', 'receipt-details', 'receipt-id',
      'receipt-delivery-step', 'top-user-name', 't-status-tabs', 'a-status-tabs'].forEach((id) => $(id).replaceChildren());
    $('top-user-name').title = '';
    $('t-dept').innerHTML = '<option value="all">ทุกหน่วยงาน</option>';
    $('my-recent-box').classList.add('hidden');
    $('track-alert').classList.add('hidden');
    setReceiptOpen(false);
    resetRequestForm();

    $('admin-panel').classList.add('hidden');
    $('admin-lock-card').classList.remove('hidden');
    $('tab-btn-admin').classList.add('hidden');
    $('admin-pending-pill').classList.add('hidden');
    showTab('request');
    setShellVisible(false);
    $('entry-locked').classList.toggle('hidden', keepNotice);
    $('login-form').classList.toggle('hidden', !keepNotice);
    $('login-form').reset();
    $('login-username').value = $('login-password').value = '';
    $('login-password').type = 'password';
    $('btn-toggle-pw').setAttribute('aria-pressed', 'false');
    $('btn-toggle-pw').setAttribute('aria-label', 'แสดงรหัสผ่าน');
    $('btn-toggle-pw').innerHTML = icon('eye');

    const errEl = $('login-error');
    if (errorMsg) showAlert(errEl, errorMsg);
    else errEl.classList.add('hidden');
    if (keepNotice) $('login-username').focus({ preventScroll: true });
    else if (errorMsg) showNotice();
    else $('entry-locked').querySelector('button').focus({ preventScroll: true });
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
    if (!acknowledged) { showNotice(); return; }
    if ($('btn-login-submit').disabled) return;
    const errEl = $('login-error');
    errEl.classList.add('hidden');
    const username = $('login-username').value.trim();
    const password = $('login-password').value;
    const remember = $('login-remember').checked;

    if (!username || !password) {
      showAlert(errEl, !username ? 'กรุณากรอกชื่อผู้ใช้ HOSxP' : 'กรุณากรอกรหัสผ่าน HOSxP');
      $(!username ? 'login-username' : 'login-password').focus();
      return;
    }

    const btn = $('btn-login-submit');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบ';
    try {
      const res = await apiPost({ action: 'hosxp_login', username, password });
      if (!res || !res.ok || !res.session_token) {
        throw new Error((res && res.error) || 'ชื่อผู้ใช้หรือรหัสผ่าน HOSxP ไม่ถูกต้อง');
      }
      currentSessionToken = res.session_token;
      saveStoredSessionToken(res.session_token, remember, res.expires_in_sec);
      $('login-password').value = '';
      enterAuthenticatedApp(res.user, res.staff_directory, res.expires_in_sec);
      toast('ยินดีต้อนรับ ' + ((res.user && res.user.full_name) || username));
    } catch (e) {
      showAlert(errEl, e.message || e);
      $('login-password').select();
    } finally {
      btn.disabled = false;
      btn.textContent = 'เข้าสู่ระบบ';
    }
  }

  async function restoreExistingSession() {
    if (!acknowledged) return;
    const stored = readStoredSessionToken();
    if (!stored) {
      $('login-form').classList.remove('hidden');
      $('login-username').focus({ preventScroll: true });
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
      enterAuthenticatedApp(res.user, res.staff_directory, res.expires_in_sec);
    } catch (e) {
      exitToLoginGate('เปิดรอบเดิมไม่ได้ กรุณาเข้าสู่ระบบใหม่', true);
    }
  }

  function getActiveDatePresetLabel() {
    const active = document.querySelector('#date-preset-chips .chip.active');
    return active ? active.textContent.trim() : 'กำหนดเอง';
  }

  function updateDeliveryChannelState() {
    const ch = getRadioValue('delivery_channel');
    const input = $('f-delivery-contact');
    const req = ' <span class="req" id="delivery-contact-req">*</span>';
    const set = (labelHtml, type, placeholder, hint) => {
      $('delivery-contact-label').innerHTML = labelHtml;
      input.type = type;
      input.placeholder = placeholder;
      $('delivery-contact-hint').textContent = hint;
    };
    if (ch === 'ส่งทางอีเมล') {
      set('อีเมลสำหรับรับไฟล์' + req, 'email', 'เช่น name@gmail.com', '');
    } else if (ch === 'ส่งทาง LINE') {
      set('ชื่อ LINE หรือกลุ่ม LINE' + req, 'text', 'เช่น กลุ่มงานปฐมภูมิ', 'หากเบอร์โทรด้านบนใช้แอด LINE ได้ พิมพ์ว่า "เบอร์เดียวกัน"');
    } else if (ch === 'โฟลเดอร์แชร์ รพ.') {
      set('โฟลเดอร์ปลายทาง' + req, 'text', 'เช่น \\\\server\\share\\HA', 'ตำแหน่งโฟลเดอร์ในเครือข่าย รพ. ที่ต้องการให้วางไฟล์');
    } else {
      set('หมายเหตุการรับไฟล์ <span class="opt">ไม่บังคับ</span>', 'text', 'เช่น นำแฟลชไดรฟ์ไปรับเอง', 'มารับได้เมื่อสถานะขึ้นว่า "เสร็จแล้ว"');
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
        `<button type="button" class="chip" data-preset="${p.key}">${escapeHtml(p.label)}</button>`
      ).join('');
      wrap.querySelectorAll('.chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          setDatePreset(btn.dataset.preset);
          if (btn.dataset.preset === 'custom') $('f-date-start').focus();
        });
      });
    }
  }

  function markDatePreset(preset) {
    document.querySelectorAll('#date-preset-chips .chip').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === preset);
      b.setAttribute('aria-pressed', String(b.dataset.preset === preset));
    });
  }

  function setDatePreset(preset) {
    const p = dynamicDatePresets[preset];
    if (p && p.start && p.end) {
      $('f-date-start').value = p.start;
      $('f-date-end').value = p.end;
    }
    markDatePreset(preset);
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
    const days = Math.round((new Date(e + 'T00:00:00') - new Date(s + 'T00:00:00')) / 86400000) + 1;
    if (days <= 0) {
      el.className = 'hint range-hint warn';
      el.textContent = 'วันที่สิ้นสุดอยู่ก่อนวันที่เริ่มต้น กรุณาตรวจสอบ';
    } else {
      el.className = 'hint range-hint ok';
      el.textContent = `${formatThaiDate(s)} ถึง ${formatThaiDate(e)} รวม ${days.toLocaleString('th-TH')} วัน`;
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
    $('deadline-chips').querySelectorAll('.chip').forEach((b) => {
      const on = Boolean(val) && Number(b.dataset.days) === diff;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $('urgency-wrap').classList.toggle('hidden', !val || diff > 2);
    if (!val) {
      label.textContent = '';
    } else if (diff < 0) {
      label.className = 'hint warn';
      label.textContent = `${formatThaiDate(val)} เป็นวันที่ผ่านมาแล้ว กรุณาเลือกใหม่`;
    } else {
      label.className = 'hint ' + (diff <= 2 ? 'warn' : 'ok');
      label.textContent = `${formatThaiDate(val)} (${diff === 0 ? 'วันนี้' : 'อีก ' + diff + ' วัน'})`;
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
    const isAll = getRadioValue('icd_mode').includes('ALL');
    $('icd-input-wrap').classList.toggle('hidden', isAll);
    $('icd-match-wrap').classList.toggle('hidden', isAll);
    if (isAll) return;
    const raw = cb.icdCodes ? cb.icdCodes.getValue() : $('f-icd-codes').value.trim();
    $('icd-helper').textContent = raw && raw.includes('.')
      ? `HOSxP เก็บรหัสแบบไม่มีจุด ระบบจะใช้ ${raw.replace(/\./g, '').toUpperCase()}`
      : 'เลือกได้หลายรหัส หรือพิมพ์ช่วงรหัส เช่น E10-E14 แล้วกด Enter';
  }

  function updateOutputModeState() {
    const isInd = getRadioValue('output_mode') === 'individual_list';
    $('panel-summary').classList.toggle('hidden', isInd);
    $('panel-individual').classList.toggle('hidden', !isInd);
    $('pdpa-ack-wrap').classList.toggle('hidden', !isInd);
    if (!isInd) $('f-pdpa-ack').checked = false;
    updateApprovalMemo();

    // Approver required strictly for individual_list (PDPA), optional for summary_only
    $('req-approver-1').classList.toggle('hidden', !isInd);
    $('req-approver-2').classList.toggle('hidden', !isInd);
    $('opt-approver-1').classList.toggle('hidden', isInd);
    $('opt-approver-2').classList.toggle('hidden', isInd);
  }

  // Show how many optional settings are set inside each collapsed section
  function updateMoreStates() {
    const count = (list) => list.filter(Boolean).length;
    const changed = (id) => $(id).selectedIndex > 0;
    const counts = {
      'more-step2': count([changed('f-frequency'), changed('f-compare'), $('f-ref-link').value.trim()]),
      'more-step3': count([
        changed('f-shift'), changed('f-sex'), changed('f-age'), changed('f-vital'),
        getPttypeFilterValue() !== 'ทุกสิทธิการรักษา',
        cb.icdExclude ? cb.icdExclude.getValue() : $('f-icd-exclude').value.trim(),
        $('f-extra').value.trim()
      ])
    };
    Object.keys(counts).forEach((k) => {
      document.querySelector(`[data-more-state="${k}"]`).textContent = counts[k] ? `ตั้งค่าไว้ ${counts[k]} ข้อ` : 'ไม่บังคับ';
    });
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

  function updateApprovalMemo() {
    const hasMemo = $('f-pdpa-approval-type').value === 'มีบันทึกข้อความอนุมัติแล้ว';
    $('f-pdpa-memo-no').required = hasMemo;
    $('memo-requirement').textContent = hasMemo ? '* จำเป็น' : 'ระบุเมื่อมีบันทึกอนุมัติ';
    $('memo-requirement').className = hasMemo ? 'req' : 'opt';
  }

  function getPdpaApprovalRefValue() {
    if (getRadioValue('output_mode') !== 'individual_list') return '';
    const t = $('f-pdpa-approval-type').value;
    const no = $('f-pdpa-memo-no').value.trim();
    return t && no ? `${t} (เลขที่: ${no})` : t;
  }

  /** Groups a payload into the same four sections as the form steps */
  function buildReviewSections(p) {
    const isInd = p.output_mode === 'individual_list';
    const isAll = p.icd_mode.includes('ALL');
    const missing = 'ยังไม่ได้ระบุ';
    const row = (label, value, required) => [label, value || (required ? missing : '-'), required && !value];
    const deadline = p.deadline
      ? formatThaiDate(p.deadline) + (p.urgency_reason ? ` (ด่วน: ${p.urgency_reason})` : '')
      : '';
    const icd = isAll ? 'ทุกโรค' : (p.icd_codes ? `${p.icd_codes} (${p.icd_mode}, ${p.icd_match_type})` : '');

    const subject = [
      row('ชื่อรายงาน', p.report_title, true),
      row('ประเภทรายงาน', categoryLabel(p.report_category)),
      row('นำไปใช้', p.purpose, true),
      row('การเผยแพร่', p.usage_scope),
      row('กำหนดส่ง', deadline, true)
    ];
    if (p.category_details) subject.splice(2, 0, row('รายละเอียด', p.category_details));
    subject.push(row('ความถี่', p.report_frequency));
    if (p.compare_baseline && !p.compare_baseline.startsWith('ไม่ได้')) subject.push(row('เทียบยอดกับ', p.compare_baseline));
    if (p.reference_link) subject.push(row('ตัวอย่างอ้างอิง', p.reference_link));

    const scope = [
      row('ช่วงเวลา', p.date_start && p.date_end ? `${formatThaiDate(p.date_start)} ถึง ${formatThaiDate(p.date_end)}` : '', true),
      row('จุดบริการ', p.service_points.join(', '), true)
    ];
    if (p.ipd_date_basis) scope.push(row('ผู้ป่วยใน', p.ipd_date_basis));
    scope.push(
      row('พื้นที่', p.area_detail || p.area_scope),
      row('โรค', icd, true)
    );
    if (p.icd_exclude) scope.push(row('โรคที่ไม่ต้องการ', p.icd_exclude));
    scope.push(row('เวลาและประชากร', [p.shift_filter, p.sex_filter, p.age_filter, p.pttype_filter].join(', ')));
    if (!p.vital_status_filter.startsWith('ทั้งหมด')) scope.push(row('สถานะการมีชีวิต', p.vital_status_filter));
    if (p.extra_conditions) scope.push(row('เงื่อนไขอื่นๆ', p.extra_conditions));

    const output = [
      row('ผลลัพธ์', isInd ? 'รายบุคคล (มีข้อมูลส่วนบุคคล)' : 'ตัวเลขสรุป'),
      row(isInd ? 'คอลัมน์' : 'แยกตาม', p.dimensions_or_columns.join(', '), true),
      row('วิธีนับ', p.counting_unit),
      row('รูปแบบไฟล์', p.file_format)
    ];
    if (isInd || p.approver_name) {
      output.push(row('หัวหน้าผู้อนุมัติ', [p.approver_name, p.approver_position].filter(Boolean).join(', '), isInd));
    }
    if (p.pdpa_approval_ref) output.push(row('การอนุมัติ', p.pdpa_approval_ref));

    return [
      [
        row('ชื่อ-สกุล', p.requester_name, true),
        row('ตำแหน่ง', p.requester_position, true),
        row('หน่วยงาน', p.department, true),
        row('เบอร์โทรศัพท์', p.phone, true),
        row('รับไฟล์ทาง', p.delivery_channel + (p.delivery_contact ? ': ' + p.delivery_contact : ''))
      ],
      subject, scope, output
    ];
  }

  function updateLiveSummary() {
    updateIdentityBanner();
    updateMoreStates();
    const payload = collectFormPayload();
    refreshFieldErrors(payload);
    if (currentStep !== LAST_STEP) return;
    $('live-summary').innerHTML = buildReviewSections(payload).map((rows, i) => `
      <section class="review">
        <div class="review-head">
          <h3>${escapeHtml(STEP_TITLES[i])}</h3>
          <button type="button" class="link-btn" data-goto-step="${i + 1}" aria-label="แก้ไข${escapeHtml(STEP_TITLES[i])}">แก้ไข</button>
        </div>
        ${specHtml(rows)}
      </section>`).join('');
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
      pdpa_acknowledged: mode === 'individual_list' && $('f-pdpa-ack').checked
    };
  }

  /** Returns every problem as { step, id, msg }; id is the element that shows the message */
  function validateAll(p) {
    const errs = [];
    const need = (bad, step, id, msg) => { if (bad) errs.push({ step, id, msg }); };

    need(!p.requester_name, 1, 'f-name', 'กรุณากรอกชื่อ-สกุล');
    need(!p.requester_position, 1, 'f-position', 'กรุณากรอกตำแหน่ง');
    need(!p.department, 1, 'f-dept', 'กรุณาเลือกหรือพิมพ์หน่วยงาน');
    need(!p.phone, 1, 'f-phone', 'กรุณากรอกเบอร์โทรศัพท์');
    if (p.delivery_channel === 'ส่งทางอีเมล') {
      if (!p.delivery_contact) need(true, 1, 'f-delivery-contact', 'กรุณากรอกอีเมล');
      else need(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.delivery_contact), 1, 'f-delivery-contact', 'รูปแบบอีเมลไม่ถูกต้อง ตัวอย่าง name@gmail.com');
    } else {
      need(p.delivery_channel !== 'รับไฟล์ด้วยตนเอง' && !p.delivery_contact, 1, 'f-delivery-contact',
        p.delivery_channel === 'ส่งทาง LINE' ? 'กรุณากรอกชื่อ LINE หรือกลุ่ม LINE' : 'กรุณากรอกโฟลเดอร์ปลายทาง');
    }

    need(!p.report_title, 2, 'f-title', 'กรุณากรอกชื่อรายงาน');
    const clinVal = cb.clinDetail ? cb.clinDetail.getValue() : $('f-clin-detail').value.trim();
    need(p.report_category === 'clinical_other' && !clinVal, 2, 'f-clin-detail', 'กรุณาระบุแล็บ ยา หัตถการ หรือเกณฑ์ที่ต้องการ');
    need(!p.purpose, 2, 'f-purpose', 'กรุณาบอกว่าจะนำข้อมูลไปใช้ทำอะไร');
    if (!p.deadline) {
      need(true, 2, 'f-deadline', 'กรุณาเลือกวันที่ต้องการรับรายงาน');
    } else {
      const left = daysUntil(p.deadline);
      need(left < 0, 2, 'f-deadline', 'เลือกได้ตั้งแต่วันนี้เป็นต้นไป');
      need(left >= 0 && left <= 2 && !p.urgency_reason, 2, 'f-urgency-reason', 'กรุณาบอกเหตุผลที่ต้องการด่วน');
    }

    need(!p.date_start, 3, 'f-date-start', 'กรุณาเลือกวันที่เริ่มต้น');
    need(!p.date_end, 3, 'f-date-end', 'กรุณาเลือกวันที่สิ้นสุด');
    need(p.date_start && p.date_end && p.date_end < p.date_start, 3, 'f-date-end', 'วันที่สิ้นสุดต้องไม่อยู่ก่อนวันที่เริ่มต้น');
    need(!p.service_points.length, 3, 'grp-service', 'กรุณาเลือกจุดบริการอย่างน้อย 1 แห่ง');
    const clinicVal = cb.clinicDetail ? cb.clinicDetail.getValue() : $('f-clinic-detail').value.trim();
    need($('sp-clinic-chk').checked && !clinicVal, 3, 'f-clinic-detail', 'กรุณาเลือกคลินิกหรือหอผู้ป่วย');
    need($('area-custom-radio').checked && !p.area_detail, 3, 'f-area-detail', 'กรุณาเลือกตำบลหรือหมู่บ้าน');
    need(!p.icd_mode.includes('ALL') && !p.icd_codes, 3, 'f-icd-codes', 'กรุณาระบุโรค หรือเลือก "ทุกโรค"');
    need($('f-shift').value === 'ระบุช่วงเวลาเอง' && !$('f-shift-custom').value.trim(), 3, 'f-shift-custom', 'กรุณาระบุช่วงเวลา');
    need($('f-age').value === 'ระบุช่วงอายุเอง' && !$('f-age-custom').value.trim(), 3, 'f-age-custom', 'กรุณาระบุช่วงอายุ');

    if (p.output_mode === 'individual_list') {
      need(!p.dimensions_or_columns.length, 4, 'grp-cols', 'กรุณาเลือกอย่างน้อย 1 คอลัมน์');
      need(!$('f-pdpa-approval-type').value, 4, 'f-pdpa-approval-type', 'กรุณาเลือกสถานะการอนุมัติของหัวหน้าตามจริง');
      need($('f-pdpa-memo-no').required && !$('f-pdpa-memo-no').value.trim(), 4, 'f-pdpa-memo-no', 'กรุณาระบุเลขที่บันทึกข้อความที่อนุมัติ');
      need(!p.approver_name, 4, 'f-approver-name', 'ข้อมูลรายบุคคลต้องระบุชื่อผู้อนุมัติ');
      need(!p.approver_position, 4, 'f-approver-pos', 'กรุณาระบุตำแหน่งผู้อนุมัติ');
      need(!p.pdpa_acknowledged, 5, 'f-pdpa-ack', 'กรุณาทำเครื่องหมายรับรองก่อนส่งคำขอ');
    }
    return errs;
  }

  function saveRecentRequestId(id) {
    recentIds = [id, ...recentIds.filter((x) => x !== id)].slice(0, 8);
  }

  function renderRecentChips() {
    $('my-recent-box').classList.toggle('hidden', !recentIds.length);
    $('my-recent-chips').innerHTML = recentIds.map((id) =>
      `<button type="button" class="chip" data-track-id="${escapeHtml(id)}">${escapeHtml(id)}</button>`
    ).join('');
    $('my-recent-chips').querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => openTrackModalById(btn.dataset.trackId));
    });
  }

  function setReceiptOpen(open) {
    receiptOpen = open;
    $('receipt-card').classList.toggle('hidden', !open);
    $('request-layout').classList.toggle('hidden', open);
  }

  function showReceipt(res, payload) {
    lastReceiptId = res.request_id;
    $('receipt-id').textContent = res.request_id;
    $('receipt-webhook-badge').textContent = String(res.webhook_status || '').startsWith('sent:')
      ? 'แจ้งฝ่ายสารสนเทศแล้ว'
      : 'บันทึกเข้าระบบแล้ว';
    $('receipt-delivery-step').textContent = payload.output_mode === 'individual_list'
      ? 'ก่อนรับไฟล์รายบุคคล ให้ยืนยันผู้รับและช่องทางที่จำกัดสิทธิ์กับฝ่ายสารสนเทศ'
      : `เมื่อสถานะเป็น "เสร็จแล้ว" ให้รับไฟล์ตามช่องทางที่เลือกไว้ (${payload.delivery_channel}` +
        (payload.delivery_contact ? ` • ${payload.delivery_contact}` : '') + ')';
    $('receipt-details').innerHTML = specHtml([].concat(...buildReviewSections(payload)), true);

    resetRequestForm();
    setReceiptOpen(true);
    saveNav(false);
    window.scrollTo(0, 0);
    $('receipt-card').focus({ preventScroll: true });
  }

  async function handleFormSubmit(ev) {
    ev.preventDefault();
    if (!acknowledged || !currentSessionToken || receiptOpen) return;
    // Pressing Enter in a text field before the last step means "next", never "send"
    if (currentStep !== LAST_STEP) { goNext(); return; }
    const btn = $('btn-submit');
    if (btn.disabled) return;
    const errBox = $('form-error');
    errBox.classList.add('hidden');

    const payload = collectFormPayload();
    const errs = validateAll(payload);
    if (errs.length) {
      if (errs[0].step !== currentStep) goToStep(errs[0].step);
      showFieldErrors(errs.filter((e) => e.step === currentStep));
      return;
    }

    btn.disabled = true;
    btn.textContent = 'กำลังส่งคำขอ';
    try {
      const res = await apiPost(payload);
      if (handleAuthRequired(res)) return;
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'ไม่สามารถบันทึกคำขอได้');
      }
      saveRecentRequestId(res.request_id);
      if (isRequesterSelf(payload.requester_name)) {
        currentUser.phone = payload.phone;
        currentUser.delivery_channel = payload.delivery_channel;
        currentUser.delivery_contact = payload.delivery_contact;
      }
      showReceipt(res, payload);
      if (isCurrentUserAdmin()) loadAdminRequests(true);
    } catch (e) {
      showAlert(errBox, 'ยังยืนยันการส่งไม่ได้ กรุณาตรวจหน้าติดตามสถานะก่อนส่งซ้ำ (' + (e.message || e) + ')');
    } finally {
      btn.disabled = false;
      btn.textContent = 'ส่งคำขอ';
    }
  }

  /* ==================== AUTHENTICATED TRACKING ==================== */
  function renderStatusTabs(wrapId, selected, counts, onSelect) {
    const wrap = $(wrapId);
    if (!wrap.children.length) {
      const tabs = [['all', 'ทั้งหมด']].concat(Object.keys(STATUS_META).map((k) => [k, STATUS_META[k].label]));
      wrap.innerHTML = tabs.map(([k, label]) =>
        `<button type="button" class="status-tab" data-status="${k}">${label} <span class="count"></span></button>`
      ).join('');
      wrap.querySelectorAll('.status-tab').forEach((b) => b.addEventListener('click', () => onSelect(b.dataset.status)));
    }
    wrap.querySelectorAll('.status-tab').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.status === selected));
      b.querySelector('.count').textContent = Number(counts[b.dataset.status === 'all' ? 'total' : b.dataset.status] || 0).toLocaleString('th-TH');
    });
  }

  function countByStatus(items) {
    const c = { total: items.length };
    items.forEach((r) => { c[r.status] = (c[r.status] || 0) + 1; });
    return c;
  }

  function messageRow(cols, title, text, buttonHtml) {
    return `<tr><td class="empty" colspan="${cols}"><svg class="empty-art" viewBox="0 0 330 230" aria-hidden="true"><circle cx="180" cy="112" r="110" fill="var(--blue-bg)"/><use href="#art-mascot" x="66" y="4" width="226" height="217"/><use href="#art-lens" x="6" y="98" width="116" height="116"/></svg><strong>${escapeHtml(title)}</strong>${escapeHtml(text || '')}${buttonHtml ? '<div>' + buttonHtml + '</div>' : ''}</td></tr>`;
  }

  async function loadPublicRequests() {
    if (!currentSessionToken) return;
    renderRecentChips();
    const tbody = $('track-tbody');
    renderStatusTabs('t-status-tabs', trackStatus, publicStats, selectTrackStatus);
    if (!cachedPublicItems.length) tbody.innerHTML = messageRow(6, 'กำลังโหลดรายการคำขอ');
    try {
      const data = await apiPost({ action: 'list', session_token: currentSessionToken, limit: 200 });
      if (handleAuthRequired(data)) return;
      if (!data || !data.ok) throw new Error((data && data.error) || 'โหลดข้อมูลไม่สำเร็จ');
      cachedPublicItems = data.items || [];
      const limited = data.total_matched > cachedPublicItems.length;
      publicStats = limited ? countByStatus(cachedPublicItems) : Object.assign({ total: cachedPublicItems.length }, data.stats || {});
      $('track-alert').classList.toggle('hidden', !limited);
      $('track-alert').textContent = limited
        ? `แสดงและค้นหาใน ${cachedPublicItems.length} รายการล่าสุดจาก ${data.total_matched} รายการ หากต้องการดูใบเก่า ให้เปิดลิงก์ติดตามที่บันทึกไว้`
        : '';

      const depts = Array.from(new Set(cachedPublicItems.map((x) => x.department).filter(Boolean))).sort();
      const prevDept = $('t-dept').value;
      $('t-dept').innerHTML = '<option value="all">ทุกหน่วยงาน</option>' +
        depts.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
      if (depts.includes(prevDept)) $('t-dept').value = prevDept;

      const mineCount = cachedPublicItems.filter((x) => x.is_mine).length;
      $('mine-count-pill').textContent = String(mineCount);
      $('mine-count-pill').classList.toggle('hidden', mineCount === 0);

      renderPublicTable();
      return true;
    } catch (e) {
      tbody.innerHTML = messageRow(6, 'โหลดรายการไม่สำเร็จ', 'กรุณากดรีเฟรชอีกครั้ง (' + (e.message || e) + ')');
      return false;
    }
  }

  function selectTrackStatus(st) {
    trackStatus = st;
    renderPublicTable();
  }

  function clearTrackFilters() {
    trackStatus = 'all';
    filterMineOnly = false;
    $('btn-filter-mine').setAttribute('aria-pressed', 'false');
    $('t-search').value = '';
    $('t-dept').value = 'all';
    renderPublicTable();
  }

  function renderPublicTable() {
    const q = $('t-search').value.trim().toLowerCase();
    const dept = $('t-dept').value;
    const base = cachedPublicItems.filter((r) => (!filterMineOnly || r.is_mine) && (dept === 'all' || r.department === dept));
    renderStatusTabs('t-status-tabs', trackStatus, filterMineOnly || dept !== 'all' ? countByStatus(base) : publicStats, selectTrackStatus);

    const filtered = base.filter((r) => {
      if (trackStatus !== 'all' && r.status !== trackStatus) return false;
      if (!q) return true;
      return `${r.request_id} ${r.report_title} ${r.department} ${r.requester_display} ${r.icd_codes} ${categoryLabel(r.report_category)}`
        .toLowerCase().includes(q);
    });

    const tbody = $('track-tbody');
    if (!cachedPublicItems.length) {
      tbody.innerHTML = messageRow(6, 'ยังไม่มีคำขอที่แสดงได้', 'หากไม่พบใบเดิม ให้แจ้งรหัสคำขอกับฝ่ายสารสนเทศ', '<button type="button" class="btn btn-primary" data-act="new">ยื่นคำขอ</button>');
      tbody.querySelector('[data-act]').addEventListener('click', () => switchTab('request'));
      return;
    }
    if (!filtered.length) {
      tbody.innerHTML = messageRow(6, 'ไม่พบคำขอที่ตรงกับตัวกรอง', '', '<button type="button" class="btn btn-secondary" data-act="clear">ล้างตัวกรอง</button>');
      tbody.querySelector('[data-act]').addEventListener('click', clearTrackFilters);
      return;
    }

    tbody.innerHTML = filtered.map((r) => `
      <tr>
        <td>
          <div class="row-title">${escapeHtml(r.report_title)}</div>
          <div class="req-code">${escapeHtml(r.request_id)} ${r.is_mine ? '<span class="tag">ของฉัน</span>' : ''} ${modeTagHtml(r.output_mode)}</div>
        </td>
        <td data-label="ผู้ขอ"><div>${escapeHtml(r.requester_display)}<div class="hint">${escapeHtml(r.department)}</div></div></td>
        <td data-label="วันที่ยื่น"><span class="nowrap">${escapeHtml(formatThaiDate(r.created_at))}</span></td>
        <td data-label="กำหนดส่ง"><span class="nowrap">${escapeHtml(formatThaiDate(r.deadline))}</span></td>
        <td data-label="สถานะ"><div>${statusBadgeHtml(r.status)}${r.status_note ? `<div class="note-preview">${escapeHtml(r.status_note)}</div>` : ''}</div></td>
        <td><button type="button" class="btn btn-secondary btn-sm" data-open-id="${escapeHtml(r.request_id)}" aria-label="ดูรายละเอียด ${escapeHtml(r.request_id)}">ดูรายละเอียด</button></td>
      </tr>`).join('');

    tbody.querySelectorAll('[data-open-id]').forEach((btn) => {
      btn.addEventListener('click', () => openTrackModalById(btn.dataset.openId));
    });
  }

  function progressHtml(status) {
    const steps = ['ยื่นคำขอ', 'พิจารณา', 'จัดทำรายงาน', 'พร้อมรับไฟล์'];
    const at = { pending: 1, need_info: 1, rejected: 1, approved: 2, completed: 4 }[status] || 1;
    if (status === 'need_info') steps[1] = 'รอข้อมูลเพิ่ม';
    if (status === 'rejected') steps[1] = 'ไม่อนุมัติ';
    return '<ol class="progress">' + steps.map((label, i) => {
      let cls = i < at ? 'done' : (i === at ? 'now' : '');
      let dot = i < at ? icon('check') : String(i + 1);
      if (i === at && status === 'need_info') { cls = 'ask'; dot = '!'; }
      if (i === at && status === 'rejected') { cls = 'stop'; dot = icon('x'); }
      return `<li class="${cls}"${i === at ? ' aria-current="step"' : ''}><span class="step-dot">${dot}</span>${label}</li>`;
    }).join('') + '</ol>';
  }

  async function openTrackModalById(id) {
    if (!currentSessionToken || !id) return;
    const seq = ++trackOpenSequence;
    $('m-id').textContent = id;
    $('m-title').textContent = 'กำลังโหลดรายละเอียด';
    $('m-body').innerHTML = '<div class="alert info"><span class="spinner" aria-hidden="true"></span><div>กำลังโหลดข้อมูลคำขอ</div></div>';
    openModal('detail-modal');

    try {
      const data = await apiPost({ action: 'track', id, session_token: currentSessionToken });
      if (seq !== trackOpenSequence) return;
      if (handleAuthRequired(data)) return;
      if (!data || !data.ok) throw new Error((data && data.error) || 'ไม่พบข้อมูลคำขอ');
      const r = data.item;
      const history = data.history || [];
      $('m-id').textContent = r.request_id;
      $('m-title').textContent = r.report_title;

      const icdText = !r.icd_codes || r.icd_codes === 'ALL'
        ? 'ทุกโรค'
        : `${r.icd_codes} (${[r.icd_mode, r.icd_match_type].filter(Boolean).join(', ')})`;
      const rows = [
        ['ผู้ขอ', `${r.requester_display} (${r.department})${r.is_mine ? ' คำขอของคุณ' : ''}`],
        ['วันที่ยื่น', formatThaiDateTime(r.created_at)],
        ['กำหนดส่ง', formatThaiDate(r.deadline)],
        ['ประเภทรายงาน', categoryLabel(r.report_category)],
        ['รายละเอียด', r.category_details],
        ['ผลลัพธ์', r.output_mode === 'individual_list' ? 'รายบุคคล (มีข้อมูลส่วนบุคคล)' : 'ตัวเลขสรุป'],
        ['ช่วงเวลาข้อมูล', `${formatThaiDate(r.date_start)} ถึง ${formatThaiDate(r.date_end)}`],
        ['จุดบริการ', r.service_points || '-'],
        ['ผู้ป่วยใน', r.ipd_date_basis],
        ['พื้นที่', r.area_detail || r.area_scope || '-'],
        ['โรค', icdText],
        ['โรคที่ไม่ต้องการ', r.icd_exclude],
        ['เวลาและประชากร', [r.shift_filter, r.sex_filter, r.age_filter, r.pttype_filter].filter(Boolean).join(', ')],
        ['สถานะการมีชีวิต', r.vital_status_filter],
        ['แยกตาม / คอลัมน์', r.dimensions_or_columns || '-'],
        ['วิธีนับ', r.counting_unit],
        ['รูปแบบไฟล์', r.file_format],
        ['ความถี่', r.report_frequency],
        ['การเผยแพร่', r.usage_scope],
        ['เทียบยอดกับ', r.compare_baseline]
      ].filter((x) => x[1]);

      const noteHtml = r.status_note
        ? `<div class="staff-note"><strong>ข้อความจากฝ่ายสารสนเทศ</strong>${escapeHtml(r.status_note)}${r.decided_by ? `<div class="hint">${escapeHtml(r.decided_by)}</div>` : ''}</div>`
        : '';
      const timelineHtml = history.length
        ? `<ul class="timeline">${history.map((h) => `
            <li>
              <time>${escapeHtml(formatThaiDateTime(h.timestamp))}</time>${statusBadgeHtml(h.new_status || 'pending')}
              <div class="hint">${escapeHtml(h.note || h.action)}${h.actor ? ' (' + escapeHtml(h.actor) + ')' : ''}</div>
            </li>`).join('')}</ul>`
        : '<p class="muted">ยังไม่มีการเปลี่ยนสถานะ</p>';

      $('m-body').innerHTML = `
        ${progressHtml(r.status)}
        ${r.status === 'completed' ? '<div class="alert warn">เมื่อได้รับไฟล์ ให้ใช้ตามที่อนุมัติเท่านั้น ห้ามส่งต่อข้อมูลผู้ป่วยให้ผู้ไม่มีสิทธิ์</div>' : ''}
        ${noteHtml}
        ${specHtml(rows, true)}
        <h3>ประวัติการดำเนินการ</h3>
        ${timelineHtml}`;
    } catch (e) {
      if (seq !== trackOpenSequence) return;
      $('m-title').textContent = 'เปิดรายละเอียดไม่ได้';
      $('m-body').innerHTML = '<div class="alert danger"></div>';
      showAlert($('m-body').firstElementChild, e.message || e);
    }
  }

  /* ==================== ADMIN PANEL ==================== */
  async function unlockAdmin() {
    const pin = $('a-pin').value.trim();
    const errEl = $('admin-lock-error');
    errEl.classList.add('hidden');
    if (!pin) {
      showAlert(errEl, 'กรุณากรอกรหัสผู้ดูแล');
      $('a-pin').focus();
      return;
    }
    const btn = $('btn-admin-unlock');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบ';
    try {
      const res = await apiPost({ action: 'admin_verify', admin_pin: pin });
      if (!res || !res.ok) throw new Error((res && res.error) || 'รหัสผู้ดูแลไม่ถูกต้อง');
      currentAdminPin = pin;
      $('a-pin').value = '';
      $('admin-lock-card').classList.add('hidden');
      $('admin-panel').classList.remove('hidden');
      $('btn-admin-lock').classList.remove('hidden');
      loadAdminRequests();
    } catch (e) {
      showAlert(errEl, e.message || e);
    } finally {
      btn.disabled = false;
      btn.textContent = 'เข้าหน้าจัดการ';
    }
  }

  async function loadAdminRequests(silentBackground) {
    if (!isCurrentUserAdmin()) return;
    const tbody = $('admin-tbody');
    if (!silentBackground && !cachedAdminItems.length) tbody.innerHTML = messageRow(5, 'กำลังโหลดรายการคำขอ');
    try {
      const data = await apiPost({
        action: 'admin_list',
        session_token: currentSessionToken,
        admin_pin: currentAdminPin
      });
      if (handleAuthRequired(data)) return;
      if (!data || !data.ok) throw new Error((data && data.error) || 'ไม่สามารถโหลดข้อมูลได้');
      cachedAdminItems = data.items || [];
      adminStats = Object.assign({ total: cachedAdminItems.length }, data.stats || {});
      if (typeof data.webhook_configured === 'boolean') {
        backendWebhookConfigured = data.webhook_configured;
        updateWebhookUi();
      }
      const pendingCount = adminStats.pending || 0;
      $('admin-pending-pill').textContent = String(pendingCount);
      $('admin-pending-pill').classList.toggle('hidden', pendingCount === 0);
      renderAdminTable();
    } catch (e) {
      if (!silentBackground) {
        tbody.innerHTML = messageRow(5, 'โหลดรายการไม่สำเร็จ', 'กรุณากดรีเฟรชอีกครั้ง (' + (e.message || e) + ')');
      }
    }
  }

  function selectAdminStatus(st) {
    adminStatus = st;
    renderAdminTable();
  }

  function dueText(r) {
    if (!r.deadline || r.status === 'completed' || r.status === 'rejected') return '';
    const d = daysUntil(String(r.deadline).slice(0, 10));
    if (d < 0) return `<div class="hint warn">เลยกำหนด ${-d} วัน</div>`;
    return `<div class="hint${d <= 2 ? ' warn' : ''}">${d === 0 ? 'ครบกำหนดวันนี้' : 'อีก ' + d + ' วัน'}</div>`;
  }

  function renderAdminTable() {
    const tbody = $('admin-tbody');
    renderStatusTabs('a-status-tabs', adminStatus, adminStats, selectAdminStatus);
    if (!cachedAdminItems.length) {
      tbody.innerHTML = messageRow(5, 'ยังไม่มีคำขอในระบบ', 'คำขอใหม่จะแสดงที่นี่');
      return;
    }
    const q = $('a-search').value.trim().toLowerCase();
    const filtered = cachedAdminItems.filter((r) => {
      if (adminStatus !== 'all' && r.status !== adminStatus) return false;
      if (!q) return true;
      return `${r.request_id} ${r.requester_name} ${r.department} ${r.phone} ${r.report_title} ${r.icd_codes || ''} ${r.delivery_contact || ''}`
        .toLowerCase().includes(q);
    });

    if (!filtered.length) {
      tbody.innerHTML = messageRow(5, 'ไม่พบคำขอที่ตรงกับตัวกรอง', 'ลองเลือกสถานะอื่นหรือเปลี่ยนคำค้น');
      return;
    }

    tbody.innerHTML = filtered.map((r) => `
      <tr>
        <td>
          <div class="row-title">${escapeHtml(r.report_title)}</div>
          <div class="req-code">${escapeHtml(r.request_id)} ${r.urgency_reason ? '<span class="tag warn">ด่วน</span>' : ''} ${modeTagHtml(r.output_mode)}</div>
          <div class="hint">${escapeHtml(categoryLabel(r.report_category))}, ยื่น ${escapeHtml(formatThaiDateTime(r.created_at))}</div>
        </td>
        <td data-label="ผู้ขอ">
          <div>${escapeHtml(r.requester_name)}
            <div class="hint">${escapeHtml(r.department)}</div>
            <div class="hint">โทร ${escapeHtml(r.phone)}</div>
            <div class="hint">${escapeHtml(r.delivery_channel ? (r.delivery_channel + (r.delivery_contact ? ': ' + r.delivery_contact : '')) : (r.email || '-'))}</div>
          </div>
        </td>
        <td data-label="กำหนดส่ง"><div><span class="nowrap">${escapeHtml(formatThaiDate(r.deadline))}</span>${dueText(r)}</div></td>
        <td data-label="สถานะ"><div>${statusBadgeHtml(r.status)}${r.status_note ? `<div class="note-preview">${escapeHtml(r.status_note)}</div>` : ''}</div></td>
        <td><button type="button" class="btn ${r.status === 'pending' ? 'btn-primary' : 'btn-secondary'} btn-sm" data-admin-edit="${escapeHtml(r.request_id)}" aria-label="เปิดคำขอ ${escapeHtml(r.request_id)}">${r.status === 'pending' ? 'พิจารณา' : 'เปิดดู'}</button></td>
      </tr>`).join('');

    tbody.querySelectorAll('[data-admin-edit]').forEach((btn) => {
      btn.addEventListener('click', () => openAdminEditModal(btn.dataset.adminEdit));
    });
  }

  function webhookLabel(value) {
    const v = String(value || '');
    if (!v) return 'ไม่มีข้อมูล';
    if (v.startsWith('sent:')) return 'ส่งแล้ว';
    if (v.startsWith('not_configured')) return 'ยังไม่ได้ตั้งค่าการแจ้งเตือน';
    return 'ส่งไม่สำเร็จ (' + v + ')';
  }

  function openAdminEditModal(id) {
    const r = cachedAdminItems.find((x) => x.request_id === id);
    if (!r) return;
    activeAdminReqId = id;
    $('am-id').textContent = r.request_id;
    $('am-title').textContent = r.report_title;
    $('am-status').value = r.status || 'pending';
    $('am-note').value = r.status_note || '';
    $('am-privacy').classList.toggle('hidden', r.output_mode !== 'individual_list');
    $('am-error').classList.add('hidden');

    const rows = [
      ['ผู้ขอ', `${r.requester_name} (${r.requester_position})`],
      ['หน่วยงาน', r.department],
      ['เบอร์โทรศัพท์', r.phone],
      ['ส่งไฟล์ทาง', r.delivery_channel ? r.delivery_channel + (r.delivery_contact ? ': ' + r.delivery_contact : '') : (r.email || '-')],
      ['กำหนดส่ง', formatThaiDate(r.deadline) + (r.urgency_reason ? ` (ด่วน: ${r.urgency_reason})` : '')],
      ['นำไปใช้', r.purpose],
      ['การเผยแพร่', r.usage_scope],
      ['ความถี่', r.report_frequency],
      ['ประเภทรายงาน', categoryLabel(r.report_category)],
      ['รายละเอียด', r.category_details],
      ['ช่วงเวลาข้อมูล', `${formatThaiDate(r.date_start)} ถึง ${formatThaiDate(r.date_end)}`],
      ['จุดบริการ', r.service_points || '-'],
      ['ผู้ป่วยใน', r.ipd_date_basis],
      ['พื้นที่', (r.area_scope || '-') + (r.area_detail ? ': ' + r.area_detail : '')],
      ['รหัสโรค', `${r.icd_codes || 'ALL'} (${[r.icd_mode, r.icd_match_type].filter(Boolean).join(', ')})`],
      ['รหัสที่ไม่ต้องการ', r.icd_exclude],
      ['เวลาและประชากร', [r.shift_filter, r.sex_filter, r.age_filter, r.pttype_filter].filter(Boolean).join(', ')],
      ['สถานะการมีชีวิต', r.vital_status_filter],
      ['เงื่อนไขอื่นๆ', r.extra_conditions],
      ['ผลลัพธ์', r.output_mode === 'individual_list' ? 'รายบุคคล (มีข้อมูลส่วนบุคคล)' : 'ตัวเลขสรุป'],
      ['แยกตาม / คอลัมน์', r.dimensions_or_columns],
      ['วิธีนับ', r.counting_unit],
      ['รูปแบบไฟล์', r.file_format],
      ['ตัวอย่างอ้างอิง', r.reference_link],
      ['เทียบยอดกับ', r.compare_baseline],
      ['หัวหน้าผู้อนุมัติ', [r.approver_name, r.approver_position].filter(Boolean).join(', ')],
      ['การอนุมัติ', r.pdpa_approval_ref],
      ['การแจ้งเตือน', webhookLabel(r.webhook_status)]
    ].filter((x) => x[1]);
    $('am-spec-box').innerHTML = specHtml(rows, true);

    openModal('admin-modal');
  }

  async function saveAdminStatus() {
    const errEl = $('am-error');
    errEl.classList.add('hidden');
    const btn = $('btn-am-save');
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึก';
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
      closeModal('admin-modal');
      const whSt = String(res.webhook_status || '');
      if (res.webhook_attempted && whSt.startsWith('sent:')) {
        toast('บันทึกสถานะ ' + activeAdminReqId + ' และส่งแจ้งเตือน OpenBot แล้ว');
      } else if (res.webhook_attempted) {
        toast('บันทึกสถานะแล้ว แต่แจ้ง OpenBot ไม่สำเร็จ กรุณาตรวจแล้วส่งแจ้งเตือนอีกครั้ง');
      } else {
        toast('บันทึกสถานะ ' + activeAdminReqId + ' แล้ว');
      }
      loadAdminRequests();
    } catch (e) {
      showAlert(errEl, e.message || e);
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
      toast('ผลส่งแจ้งเตือน: ' + webhookLabel(res.webhook_status));
      loadAdminRequests();
    } catch (e) {
      toast('ส่งซ้ำไม่สำเร็จ: ' + (e.message || e));
    } finally {
      btn.disabled = false;
    }
  }

  function updateWebhookUi() {
    const banner = $('admin-wh-banner');
    const dot = $('wh-btn-dot');
    const lbl = $('wh-btn-label');
    const badge = $('wh-modal-status-badge');
    const testBtn = $('btn-wh-test');
    if (banner) banner.classList.toggle('hidden', backendWebhookConfigured !== false);
    if (dot) dot.className = 'conn-dot' + (backendWebhookConfigured === true ? ' online' : (backendWebhookConfigured === false ? ' warn' : ''));
    if (lbl) lbl.textContent = backendWebhookConfigured === true ? 'แจ้งเตือน OpenBot: พร้อมใช้' : (backendWebhookConfigured === false ? 'ตั้งค่าแจ้งเตือน OpenBot' : 'แจ้งเตือน OpenBot');
    if (badge) {
      if (backendWebhookConfigured === true) {
        badge.className = 'status-badge status-completed';
        badge.textContent = 'เชื่อมต่อแล้ว พร้อมใช้งาน';
      } else if (backendWebhookConfigured === false) {
        badge.className = 'status-badge status-pending';
        badge.textContent = 'ยังไม่ตั้งค่ารหัสจับคู่';
      } else {
        badge.className = 'status-badge';
        badge.textContent = 'กำลังตรวจสอบ';
      }
    }
    if (testBtn) testBtn.disabled = backendWebhookConfigured !== true;
  }

  function showWebhookModalMsg(cls, text) {
    const box = $('wh-modal-msg');
    const iconName = cls === 'success' ? 'check' : (cls === 'info' ? 'info' : 'alert');
    box.className = 'alert ' + cls;
    box.innerHTML = icon(iconName) + '<div>' + escapeHtml(text) + '</div>';
  }

  function formatWebhookTestOutcome(testResult, testOk, savedPrefix) {
    const resStr = String(testResult || '');
    if (testOk || resStr.startsWith('sent:')) {
      return {
        cls: 'success',
        text: (savedPrefix ? 'บันทึกรหัสและ' : '') + 'เชื่อมต่อสำเร็จ ส่งข้อความทดสอบเข้าแชต OpenBot แล้ว ต่อไปคำขอใหม่และคำขอที่กด "กำลังจัดทำ" จะแจ้งเตือนอัตโนมัติ'
      };
    }
    if (resStr.startsWith('http_401')) {
      return {
        cls: 'danger',
        text: (savedPrefix ? 'บันทึกรหัสแล้ว แต่' : '') + 'ยืนยันตัวตนไม่ผ่าน (401) รหัส Signing Secret ไม่ตรงกับใน OpenBot กรุณาคัดลอกใหม่แล้วลองอีกครั้ง'
      };
    }
    if (resStr.startsWith('http_503')) {
      return {
        cls: 'warn',
        text: (savedPrefix ? 'บันทึกรหัสแล้ว แต่' : '') + 'ติดต่อ OpenBot บนเครื่องไม่ได้ชั่วคราว (503) กรุณาเปิดแอป OpenBot แล้วกดทดสอบอีกครั้ง'
      };
    }
    return {
      cls: 'warn',
      text: (savedPrefix ? 'บันทึกรหัสแล้ว แต่ทดสอบไม่สำเร็จ: ' : 'ส่งทดสอบไม่สำเร็จ: ') + (resStr || 'ไม่ทราบสาเหตุ')
    };
  }

  function openWebhookModal() {
    updateWebhookUi();
    $('wh-secret-input').value = '';
    $('wh-modal-msg').className = 'alert hidden';
    openModal('webhook-modal');
    setTimeout(() => $('wh-secret-input').focus(), 60);
  }

  async function saveWebhookSecret() {
    const secret = $('wh-secret-input').value.trim();
    if (!secret || secret.length < 16) {
      showWebhookModalMsg('danger', 'กรุณาวางรหัส Signing Secret ที่คัดลอกมาจากหน้า Routines ของ OpenBot ให้ครบถ้วน');
      $('wh-secret-input').focus();
      return;
    }
    const btn = $('btn-wh-save');
    const testBtn = $('btn-wh-test');
    btn.disabled = true;
    testBtn.disabled = true;
    btn.textContent = 'กำลังบันทึกและทดสอบ...';
    showWebhookModalMsg('info', 'กำลังบันทึกรหัสลงระบบหลังบ้านและส่งข้อความทดสอบเข้า OpenBot...');
    try {
      const res = await apiPost({
        action: 'save_webhook_secret',
        session_token: currentSessionToken,
        admin_pin: currentAdminPin,
        webhook_secret: secret,
        run_test: true
      });
      if (handleAuthRequired(res)) return;
      if (!res || !res.ok) throw new Error((res && res.error) || 'บันทึกรหัสไม่สำเร็จ');
      $('wh-secret-input').value = '';
      backendWebhookConfigured = true;
      updateWebhookUi();
      const outcome = formatWebhookTestOutcome(res.test_result, res.test_ok, true);
      showWebhookModalMsg(outcome.cls, outcome.text);
      if (outcome.cls === 'success') toast('เชื่อมต่อแจ้งเตือน OpenBot สำเร็จแล้ว');
    } catch (e) {
      showWebhookModalMsg('danger', e.message || e);
    } finally {
      btn.disabled = false;
      btn.textContent = 'บันทึกและทดสอบแจ้งเตือน';
      updateWebhookUi();
    }
  }

  async function runWebhookTest() {
    const btn = $('btn-wh-test');
    btn.disabled = true;
    btn.textContent = 'กำลังทดสอบ...';
    showWebhookModalMsg('info', 'กำลังส่งข้อความทดสอบเข้าแชต OpenBot...');
    try {
      const res = await apiPost({
        action: 'test_webhook',
        session_token: currentSessionToken,
        admin_pin: currentAdminPin
      });
      if (handleAuthRequired(res)) return;
      if (!res || !res.ok) throw new Error((res && res.error) || 'ส่งทดสอบไม่สำเร็จ');
      const outcome = formatWebhookTestOutcome(res.test_result, res.test_ok, false);
      showWebhookModalMsg(outcome.cls, outcome.text);
      if (outcome.cls === 'success') toast('ส่งข้อความทดสอบเข้า OpenBot แล้ว');
    } catch (e) {
      showWebhookModalMsg('danger', e.message || e);
    } finally {
      btn.disabled = false;
      btn.textContent = 'ทดสอบส่งอีกครั้ง';
      updateWebhookUi();
    }
  }

  /* ==================== IN-PAGE VIDEO GUIDE ==================== */
  function createGuidePlayer(opts) {
    const clip = $(opts.videoId);
    const cover = $(opts.coverId);
    const say = $(opts.sayId);
    const end = $(opts.endId);
    const topicsEl = $(opts.topicsId);
    const playerBox = $(opts.playerId);
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let start = 0;
    let target = null;
    let srcReady = false;

    const playSvg = '<svg class="gt-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.600a1.500 1.500 0 012.300-1.300l12.300 8.400a1.500 1.500 0 010 2.600L8.300 21.700A1.500 1.500 0 016 20.400z"/></svg>';
    topicsEl.innerHTML = GUIDE_CHAPTERS.map((ch) =>
      `<li><button type="button" data-guide-id="${ch.id}" data-t="${ch.t}"><time>${ch.time}</time><span>${escapeHtml(ch.label)}</span>${playSvg}</button></li>`
    ).join('');
    const rows = Array.from(topicsEl.querySelectorAll('button[data-t]'));

    function ensureSrc() {
      if (srcReady) return;
      const src = clip.dataset.src;
      if (src && !clip.getAttribute('src')) clip.setAttribute('src', src);
      srcReady = true;
    }

    function ask(text, bad) {
      say.textContent = text;
      say.classList.toggle('bad', Boolean(bad));
      clip.controls = false;
      end.hidden = true;
      cover.hidden = false;
    }

    function seek() {
      if (target !== null && clip.readyState >= 1) {
        clip.currentTime = target;
        target = null;
      }
    }

    function mark() {
      let now = -1;
      const t = target === null ? clip.currentTime : target;
      rows.forEach((b, i) => { if (+b.dataset.t <= t + 0.3) now = i; });
      rows.forEach((b, i) => {
        if (i === now && !clip.ended) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      });
    }

    function play(t, fallbackLabel) {
      ensureSrc();
      if (opts.onBeforePlay) opts.onBeforePlay();
      cover.hidden = true;
      end.hidden = true;
      clip.controls = true;
      if (clip.error) clip.load();
      if (t !== undefined) {
        target = t;
        seek();
      }
      mark();
      clip.focus({ preventScroll: true });
      const p = clip.play();
      if (p && p.catch) {
        p.catch((e) => {
          if (e && e.name === 'NotAllowedError') {
            ask(fallbackLabel ? 'กดดู ' + fallbackLabel : 'กดเพื่อดูคลิป');
          }
        });
      }
    }

    function pause() {
      try { if (!clip.paused) clip.pause(); } catch (e) {}
    }

    function prepare(topicId, forceReset) {
      const ch = GUIDE_CHAPTERS.find((c) => c.id === topicId);
      start = ch ? ch.t : 0;
      if (forceReset) {
        target = null;
        pause();
        ask(ch ? 'กดดู ' + ch.label : 'กดเพื่อดูคลิป');
        mark();
      } else if (!srcReady || (clip.paused && !clip.ended && cover.hidden && clip.currentTime === 0)) {
        ask(ch ? 'กดดู ' + ch.label : 'กดเพื่อดูคลิป');
      }
    }

    function playTopic(topicId) {
      const ch = GUIDE_CHAPTERS.find((c) => c.id === topicId);
      start = ch ? ch.t : 0;
      play(start, ch ? ch.label : '');
    }

    cover.addEventListener('click', () => {
      play(clip.error && clip.currentTime ? clip.currentTime : start);
    });
    $(opts.againId).addEventListener('click', () => play(0));
    $(opts.startId).addEventListener('click', () => {
      play(0);
      if (opts.scrollOnTopic) playerBox.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    });

    rows.forEach((b) => {
      b.addEventListener('click', () => {
        play(+b.dataset.t, b.querySelector('span').textContent);
        if (opts.scrollOnTopic) playerBox.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
      });
    });

    clip.addEventListener('play', () => {
      if (opts.onBeforePlay) opts.onBeforePlay();
    });
    clip.addEventListener('loadedmetadata', seek);
    clip.addEventListener('timeupdate', mark);
    clip.addEventListener('seeked', mark);
    clip.addEventListener('ended', () => {
      if (clip.webkitDisplayingFullscreen && clip.webkitExitFullscreen) clip.webkitExitFullscreen();
      else if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
      clip.controls = false;
      end.hidden = false;
      mark();
    });
    clip.addEventListener('error', () => {
      ask('เปิดคลิปไม่ได้ เช็กสัญญาณเน็ตแล้วกดใหม่อีกครั้ง', true);
    });

    ask('กดเพื่อดูคลิป');
    return { play, playTopic, pause, prepare };
  }

  function initVideoGuides() {
    guideInlinePlayer = createGuidePlayer({
      videoId: 'guide-inline-video',
      coverId: 'guide-inline-cover',
      sayId: 'guide-inline-say',
      endId: 'guide-inline-end',
      topicsId: 'guide-inline-topics',
      playerId: 'guide-inline-player',
      againId: 'guide-inline-again',
      startId: 'guide-inline-start',
      scrollOnTopic: true,
      onBeforePlay: () => { if (guideModalPlayer) guideModalPlayer.pause(); }
    });
    guideModalPlayer = createGuidePlayer({
      videoId: 'guide-modal-video',
      coverId: 'guide-modal-cover',
      sayId: 'guide-modal-say',
      endId: 'guide-modal-end',
      topicsId: 'guide-modal-topics',
      playerId: 'guide-modal-player',
      againId: 'guide-modal-again',
      startId: 'guide-modal-start',
      scrollOnTopic: false,
      onBeforePlay: () => {
        if (guideInlinePlayer) guideInlinePlayer.pause();
        if (guideModalIntroMode && !guideModalIntroStarted) {
          guideModalIntroStarted = true;
          updateGuideModalControls();
        }
      }
    });
  }

  function updateGuideModalControls() {
    const hasSession = Boolean(readStoredSessionToken());
    const skipBtn = $('guide-modal-skip');
    const primaryBtn = $('guide-modal-primary');
    const primaryLbl = $('guide-modal-primary-label');
    const doneBtn = $('guide-modal-done');
    const sub = $('gm-sub');
    if (guideModalIntroMode) {
      sub.classList.remove('hidden');
      const goLabel = hasSession ? 'ไปใช้งานต่อ' : 'ไปหน้าเข้าสู่ระบบ';
      doneBtn.textContent = goLabel;
      if (guideModalIntroStarted) {
        skipBtn.textContent = 'ข้าม / ' + goLabel;
        skipBtn.className = 'btn btn-primary';
        primaryBtn.classList.add('hidden');
      } else {
        skipBtn.textContent = hasSession ? 'ข้าม ไปใช้งานต่อ' : 'ข้าม ไม่ดูตอนนี้';
        skipBtn.className = 'btn btn-secondary';
        primaryLbl.textContent = 'กดเล่นคลิปเลย (3:51)';
        primaryBtn.classList.remove('hidden');
      }
    } else {
      sub.classList.add('hidden');
      doneBtn.textContent = 'กลับไปหน้าเดิม';
      skipBtn.textContent = 'ปิดหน้าต่าง';
      skipBtn.className = 'btn btn-secondary';
      primaryBtn.classList.add('hidden');
    }
  }

  function openGuideModal(topicId, opts) {
    const fromNotice = Boolean(opts && opts.fromNotice);
    const ch = GUIDE_CHAPTERS.find((c) => c.id === topicId);
    guideModalIntroMode = fromNotice;
    guideModalIntroStarted = false;
    $('gm-kicker').textContent = fromNotice ? 'แนะนำก่อนใช้งาน • คลิปสอน 3:51 นาที' : 'คลิปสอนวิธีใช้งาน • 3:51 นาที';
    $('gm-title').textContent = fromNotice
      ? 'ดูคลิปขั้นตอนการขอข้อมูล'
      : (ch ? ('คลิปสอน: ' + ch.label) : 'คลิปขั้นตอนการขอข้อมูล');
    updateGuideModalControls();
    openModal('guide-modal');
    if (fromNotice) {
      if (guideModalPlayer) guideModalPlayer.prepare('start', true);
      $('guide-modal-primary').focus({ preventScroll: true });
    } else if (guideModalPlayer) {
      guideModalPlayer.playTopic(ch ? ch.id : 'start');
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

  function resetRequestForm() {
    clearFieldErrors();
    requesterName = approverName = '';
    $('request-form').reset();
    $('more-step2').open = false;
    $('more-step3').open = false;
    resetAllDynamicFields();
    maxStep = 1;
    showStep(1);
  }

  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    window.addEventListener('popstate', handlePopState);
    // Returning from browser history must not silently restore an authenticated page.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) location.reload();
    });
    window.addEventListener('storage', (event) => {
      if ((event.key === SESSION_KEY || event.key === null) && currentSessionToken &&
          readStoredSessionToken() !== currentSessionToken) {
        exitToLoginGate('การเข้าใช้เปลี่ยนไปในอีกแท็บ กรุณาเข้าสู่ระบบใหม่', false, true);
      }
    });

    // Steps
    document.querySelectorAll('#step-list button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = Number(btn.dataset.step);
        if (n !== currentStep) goToStep(n);
      });
    });
    $('btn-next').addEventListener('click', goNext);
    $('btn-prev').addEventListener('click', () => goToStep(currentStep - 1));
    $('live-summary').addEventListener('click', (e) => {
      const b = e.target.closest('[data-goto-step]');
      if (b) goToStep(Number(b.dataset.gotoStep));
    });

    // HOSxP Login Gate & Logout
    notice.addEventListener('cancel', (ev) => { ev.preventDefault(); declineNotice(); });
    $('notice-decline').addEventListener('click', declineNotice);
    $('notice-confirm').addEventListener('click', confirmNotice);
    document.querySelectorAll('[data-open-notice]').forEach((el) => el.addEventListener('click', showNotice));
    $('login-form').addEventListener('submit', handleLoginSubmit);
    $('btn-toggle-pw').addEventListener('click', () => {
      const pw = $('login-password');
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      $('btn-toggle-pw').innerHTML = icon(show ? 'eye-off' : 'eye');
      $('btn-toggle-pw').setAttribute('aria-pressed', String(show));
      $('btn-toggle-pw').setAttribute('aria-label', show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
    });
    $('btn-logout').addEventListener('click', () => {
      exitToLoginGate('');
      saveNav(true);
      toast('ออกจากระบบแล้ว');
    });
    $('btn-fill-my-profile').addEventListener('click', () => {
      if (currentUser) applyStaffMemberToRequester(currentUser, false);
    });
    // Free typing and the clear button bypass the directory's onSelect handler.
    $('f-name').addEventListener('input', () => {
      const next = $('f-name').value.trim();
      if (next === requesterName) return;
      requesterName = next;
      ['position', 'dept', 'phone'].forEach((key) => {
        if (cb[key]) cb[key].clear(true);
        else $('f-' + key).value = '';
      });
      $('f-delivery-contact').value = '';
      $('phone-hint').textContent = 'กรอกเบอร์ที่ติดต่อผู้ขอได้';
    });
    $('f-approver-name').addEventListener('input', () => {
      const next = $('f-approver-name').value.trim();
      if (next !== approverName) {
        if (cb.approverPos) cb.approverPos.clear(true);
        else $('f-approver-pos').value = '';
      }
      approverName = next;
    });

    document.querySelectorAll('input[name="delivery_channel"]').forEach((r) => {
      r.addEventListener('change', () => {
        $('f-delivery-contact').value = '';
        updateDeliveryChannelState();
        updateLiveSummary();
      });
    });

    $('purpose-chips').querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ta = $('f-purpose');
        const txt = btn.dataset.add;
        if (ta.value.includes(txt)) return;
        ta.value = ta.value.trim() ? ta.value.trim() + ' • ' + txt : txt;
        updateLiveSummary();
      });
    });

    $('deadline-chips').querySelectorAll('.chip').forEach((btn) => {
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

    ['f-date-start', 'f-date-end'].forEach((id) => {
      $(id).addEventListener('change', () => {
        markDatePreset('custom');
        updateDateRangeLabel();
        updateLiveSummary();
      });
    });

    $('sp-quick-chips').querySelectorAll('.chip').forEach((btn) => {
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

    $('f-pdpa-approval-type').addEventListener('change', () => {
      $('f-pdpa-memo-no').value = '';
      updateApprovalMemo();
    });
    // Presets and the profile button can also change the reviewed request without an input event.
    $('request-form').addEventListener('click', (ev) => {
      if (ev.target.closest('.chip, #btn-fill-my-profile')) $('f-pdpa-ack').checked = false;
    }, true);
    $('request-form').addEventListener('input', (ev) => {
      if (ev.target.id !== 'f-pdpa-ack') $('f-pdpa-ack').checked = false;
      updateLiveSummary();
    });
    $('request-form').addEventListener('change', updateLiveSummary);
    $('request-form').addEventListener('submit', handleFormSubmit);

    $('btn-reset-form').addEventListener('click', () => {
      if (!window.confirm('ล้างข้อมูลที่กรอกไว้ทั้งหมดและเริ่มใหม่?')) return;
      resetRequestForm();
      saveNav(false);
      window.scrollTo(0, 0);
    });

    $('btn-copy-id').addEventListener('click', () => copyText(lastReceiptId, 'คัดลอกรหัส ' + lastReceiptId + ' แล้ว'));
    $('btn-copy-link').addEventListener('click', () => {
      copyText(`${location.origin}${location.pathname}?track=${encodeURIComponent(lastReceiptId)}`, 'คัดลอกลิงก์ติดตามแล้ว');
    });
    $('btn-go-track').addEventListener('click', () => {
      const id = lastReceiptId;
      switchTab('track');
      openTrackModalById(id);
    });
    $('btn-new-request').addEventListener('click', () => switchTab('request'));

    // Tracking filters
    $('t-search').addEventListener('input', renderPublicTable);
    $('t-dept').addEventListener('change', renderPublicTable);
    $('btn-filter-mine').addEventListener('click', () => {
      filterMineOnly = !filterMineOnly;
      $('btn-filter-mine').setAttribute('aria-pressed', String(filterMineOnly));
      renderPublicTable();
    });
    $('btn-refresh-track').addEventListener('click', async () => {
      if (await loadPublicRequests()) toast('อัปเดตรายการแล้ว');
    });

    // Modals
    $('btn-close-modal').addEventListener('click', () => closeModal('detail-modal'));
    $('btn-close-admin-modal').addEventListener('click', () => closeModal('admin-modal'));
    $('btn-close-webhook-modal').addEventListener('click', () => closeModal('webhook-modal'));
    $('btn-close-guide-modal').addEventListener('click', () => closeModal('guide-modal'));
    $('guide-modal-done').addEventListener('click', () => closeModal('guide-modal'));
    $('guide-modal-skip').addEventListener('click', () => closeModal('guide-modal'));
    $('guide-modal-primary').addEventListener('click', () => {
      if (guideModalPlayer) guideModalPlayer.playTopic('start');
    });
    $('btn-spotlight-fulltab').addEventListener('click', () => switchTab('guide'));
    $('guide-inline-go-request').addEventListener('click', () => switchTab('request'));
    $('guide-side-to-request').addEventListener('click', () => switchTab('request'));
    $('guide-side-to-track').addEventListener('click', () => switchTab('track'));
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-guide]');
      if (btn) openGuideModal(btn.dataset.openGuide || 'start');
    });
    ['detail-modal', 'admin-modal', 'webhook-modal', 'guide-modal'].forEach((id) => {
      $(id).addEventListener('mousedown', (e) => { if (e.target === $(id)) closeModal(id); });
    });
    document.addEventListener('keydown', trapModalFocus);

    // Admin
    $('btn-admin-unlock').addEventListener('click', unlockAdmin);
    $('a-pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlockAdmin(); });
    $('btn-admin-refresh').addEventListener('click', () => loadAdminRequests(false));
    $('btn-webhook-setup').addEventListener('click', openWebhookModal);
    $('btn-wh-banner-open').addEventListener('click', openWebhookModal);
    $('btn-wh-toggle-secret').addEventListener('click', () => {
      const inp = $('wh-secret-input');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      $('btn-wh-toggle-secret').innerHTML = icon(show ? 'eye-off' : 'eye');
      $('btn-wh-toggle-secret').setAttribute('aria-pressed', String(show));
      $('btn-wh-toggle-secret').setAttribute('aria-label', show ? 'ซ่อนรหัส' : 'แสดงรหัส');
    });
    $('wh-secret-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveWebhookSecret(); } });
    $('btn-wh-save').addEventListener('click', saveWebhookSecret);
    $('btn-wh-test').addEventListener('click', runWebhookTest);
    $('a-search').addEventListener('input', renderAdminTable);
    $('btn-admin-lock').addEventListener('click', () => {
      if (currentUser && currentUser.is_admin) return;
      currentAdminPin = '';
      try { sessionStorage.removeItem('nakhu_admin_pin'); } catch (e) {}
      $('admin-panel').classList.add('hidden');
      $('admin-lock-card').classList.remove('hidden');
      $('a-pin').value = '';
    });
    $('am-status').addEventListener('change', () => {
      const record = cachedAdminItems.find((r) => r.request_id === activeAdminReqId);
      const input = $('am-note');
      const template = Array.from($('am-note-chips').querySelectorAll('.chip')).some((b) => b.dataset.note === input.value);
      if (record && (input.value === record.status_note || template || !input.value.trim())) {
        input.value = record.status === $('am-status').value ? (record.status_note || '') : '';
      }
    });
    $('am-note-chips').querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('am-note').value = btn.dataset.note;
        $('am-status').value = btn.dataset.status;
      });
    });
    $('btn-am-save').addEventListener('click', saveAdminStatus);
    $('btn-am-retry-wh').addEventListener('click', retryWebhookFromAdmin);
  }

  // Retire the old device-wide suggestions, including on shared computers.
  try {
    localStorage.removeItem('nakhu_recent_request_ids_v1');
    localStorage.removeItem('nakhu_recent_phones_v4');
    sessionStorage.removeItem('nakhu_admin_pin');
  } catch (e) {}
  initTheme();
  initVideoGuides();
  initDynamicDatePresets();
  initComboboxes();
  bindEvents();
  resetRequestForm();
  checkBackendStatus();

  // Deep link support (?track=REQ-70-0001) — preserved across mandatory HOSxP login
  const params = new URLSearchParams(location.search);
  const trackId = params.get('track');
  if (trackId) {
    pendingTrackId = trackId.trim().toUpperCase();
  }

  // Only public readiness and static assets may load before the button is pressed.
  if (typeof notice.showModal === 'function') showNotice();
  else {
    $('entry-locked').classList.remove('hidden');
    $('entry-locked').textContent = 'เบราว์เซอร์นี้เปิดข้อควรทราบไม่ได้ กรุณาเปิดลิงก์ใน Chrome หรือ Safari รุ่นปัจจุบัน';
  }
})();
