/* Nakhu Hospital Data Request Portal - Frontend Logic */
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

  const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const RECENT_KEY = 'nakhu_recent_request_ids_v1';
  const THEME_KEY = 'nakhu_theme_v1';

  let cachedPublicItems = [];
  let cachedAdminItems = [];
  let currentAdminPin = sessionStorage.getItem('nakhu_admin_pin') || '';
  let activeAdminReqId = '';
  let lastReceiptId = '';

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

  function toYmd(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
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

  window.switchTab = function switchTab(tab) {
    ['request', 'track', 'admin'].forEach((t) => {
      $('view-' + t).classList.toggle('active', t === tab);
      $('tab-btn-' + t).classList.toggle('active', t === tab);
    });
    if (tab === 'track') {
      loadPublicRequests();
    } else if (tab === 'admin' && currentAdminPin) {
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
    if (!API_URL) {
      $('api-missing-alert').classList.remove('hidden');
      dot.className = 'conn-dot warn';
      text.textContent = 'รอเชื่อม URL หลังบ้าน';
      return;
    }
    try {
      const data = await apiGet({ action: 'ping' });
      if (data && data.ok) {
        dot.className = 'conn-dot online';
        text.textContent = data.webhook_configured
          ? 'ระบบออนไลน์ พร้อมแจ้งเตือนทันที'
          : 'ระบบออนไลน์ (พร้อมรับคำขอ)';
      } else {
        dot.className = 'conn-dot warn';
        text.textContent = 'เชื่อมต่อไม่สมบูรณ์';
      }
    } catch (e) {
      dot.className = 'conn-dot warn';
      text.textContent = 'ไม่สามารถเช็กสถานะหลังบ้าน';
    }
  }

  /* ==================== FORM INTERACTIONS ==================== */
  function setDatePreset(preset) {
    const today = new Date();
    let start = '';
    let end = '';
    if (preset === 'fy2570') {
      start = '2026-10-01';
      end = '2027-09-30';
    } else if (preset === 'fy2569') {
      start = '2025-10-01';
      end = '2026-09-30';
    } else if (preset === 'fy2568') {
      start = '2024-10-01';
      end = '2025-09-30';
    } else if (preset === 'this_month') {
      start = toYmd(new Date(today.getFullYear(), today.getMonth(), 1));
      end = toYmd(today);
    }
    if (start && end) {
      $('f-date-start').value = start;
      $('f-date-end').value = end;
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
    $('deadline-thai').textContent = val ? `กำหนดส่ง: ${formatThaiDate(val)}` : '';
  }

  function getCheckedValues(name) {
    return Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map((el) => el.value);
  }

  function getRadioValue(name) {
    const el = document.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : '';
  }

  function getDepartmentValue() {
    const v = $('f-dept').value;
    if (v === '__OTHER__') return $('f-dept-other').value.trim();
    return v;
  }

  function getActiveDatePresetLabel() {
    const active = document.querySelector('#date-preset-chips .chip-btn.active');
    return active ? active.textContent.trim() : 'กำหนดเอง';
  }

  function updateIcdState() {
    const mode = getRadioValue('icd_mode');
    const isAll = mode.includes('ALL');
    $('icd-input-wrap').classList.toggle('hidden', isAll);
    $('icd-match-wrap').classList.toggle('hidden', isAll);
    if (!isAll) {
      const raw = $('f-icd-codes').value.trim();
      const helper = $('icd-helper');
      if (raw && raw.includes('.')) {
        const cleaned = raw.replace(/\./g, '').toUpperCase();
        helper.className = 'hint ok';
        helper.textContent = `ระบบ HOSxP เก็บรหัสโรคแบบไม่มีจุด -> ระบบจะตีความเป็น: ${cleaned}`;
      } else {
        helper.className = 'hint';
        helper.textContent = 'พิมพ์คั่นด้วยเครื่องหมายจุลภาค (,) หรือระบุช่วงด้วยขีด (-) เช่น J449, J459';
      }
    }
  }

  function updateOutputModeState() {
    const mode = getRadioValue('output_mode');
    const isInd = mode === 'individual_list';
    $('panel-summary').classList.toggle('hidden', isInd);
    $('panel-individual').classList.toggle('hidden', !isInd);
  }

  function updateLiveSummary() {
    const mode = getRadioValue('output_mode');
    const icdMode = getRadioValue('icd_mode');
    const icdText = icdMode.includes('ALL')
      ? 'ทุกโรค (ALL)'
      : `${($('f-icd-codes').value.trim() || 'ยังไม่ระบุ')} (${icdMode})`;
    const sp = getCheckedValues('service_points');
    const clinicTxt = $('sp-clinic-chk').checked && $('f-clinic-detail').value.trim()
      ? ` [${$('f-clinic-detail').value.trim()}]`
      : '';
    const area = getRadioValue('area_scope');
    const areaExtra = $('area-custom-radio').checked && $('f-area-detail').value.trim()
      ? `: ${$('f-area-detail').value.trim()}`
      : '';

    const items = [
      ['ชื่อรายงาน', $('f-title').value.trim() || '(ยังไม่ระบุ)'],
      ['หน่วยงาน / ผู้ขอ', `${getDepartmentValue() || '-'} / ${$('f-name').value.trim() || '-'}`],
      ['ช่วงวันที่', `${formatThaiDate($('f-date-start').value)} – ${formatThaiDate($('f-date-end').value)}`],
      ['กำหนดส่ง & ไฟล์', `${formatThaiDate($('f-deadline').value)} • ${getRadioValue('file_format')}`],
      ['จุดบริการ & หน่วยนับ', `${sp.join(', ') || '-'}${clinicTxt} • ${getRadioValue('counting_unit')}`],
      ['ขอบเขตพื้นที่', area + areaExtra],
      ['รหัสโรค (ICD-10)', icdText],
      ['ประเภทผลลัพธ์', mode === 'individual_list'
        ? `ข้อมูลรายบุคคล (PDPA): ${getCheckedValues('ind_cols').join(', ') || '-'}`
        : `เฉพาะตัวเลขสรุป: ${getCheckedValues('sum_dims').join(', ') || 'ยอดรวม'}`]
    ];

    $('live-summary').innerHTML = items.map(([k, v]) =>
      `<div class="summary-item"><strong>${escapeHtml(k)}</strong><span>${escapeHtml(v)}</span></div>`
    ).join('');
  }

  function collectFormPayload() {
    const mode = getRadioValue('output_mode');
    const sp = getCheckedValues('service_points');
    if ($('sp-clinic-chk').checked && $('f-clinic-detail').value.trim()) {
      sp.push('คลินิก: ' + $('f-clinic-detail').value.trim());
    }
    const icdMode = getRadioValue('icd_mode');
    const rawIcd = $('f-icd-codes').value.trim();
    const normalizedIcd = icdMode.includes('ALL') ? 'ALL' : rawIcd.replace(/\./g, '').toUpperCase();

    return {
      action: 'create',
      website: $('f-website').value,
      requester_name: $('f-name').value.trim(),
      requester_position: $('f-position').value.trim(),
      department: getDepartmentValue(),
      phone: $('f-phone').value.trim(),
      email: $('f-email').value.trim(),
      report_title: $('f-title').value.trim(),
      purpose: $('f-purpose').value.trim(),
      deadline: $('f-deadline').value,
      file_format: getRadioValue('file_format'),
      output_mode: mode,
      date_preset: getActiveDatePresetLabel(),
      date_start: $('f-date-start').value,
      date_end: $('f-date-end').value,
      service_points: sp,
      counting_unit: getRadioValue('counting_unit'),
      area_scope: getRadioValue('area_scope'),
      area_detail: $('area-custom-radio').checked ? $('f-area-detail').value.trim() : '',
      icd_mode: icdMode,
      icd_codes: normalizedIcd,
      icd_match_type: icdMode.includes('ALL') ? '' : $('f-icd-match').value,
      age_filter: $('f-age').value,
      vital_status_filter: $('f-vital').value,
      dimensions_or_columns: mode === 'individual_list'
        ? getCheckedValues('ind_cols')
        : getCheckedValues('sum_dims'),
      extra_conditions: $('f-extra').value.trim(),
      approver_name: $('f-approver-name').value.trim(),
      approver_position: $('f-approver-pos').value.trim(),
      pdpa_acknowledged: mode === 'individual_list' ? $('f-pdpa-ack').checked : true
    };
  }

  function validatePayload(p) {
    if (!p.requester_name) return 'กรุณากรอกชื่อ-สกุลผู้ขอ';
    if (!p.requester_position) return 'กรุณากรอกตำแหน่งผู้ขอ';
    if (!p.department) return 'กรุณาเลือกหรือระบุหน่วยงาน/กลุ่มงาน';
    if (!p.phone) return 'กรุณากรอกเบอร์โทรศัพท์ติดต่อ';
    if (p.email && p.email.includes('@') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) {
      return 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';
    }
    if (!p.report_title) return 'กรุณากรอกชื่อรายงาน / หัวข้อเรื่อง';
    if (!p.purpose) return 'กรุณาระบุวัตถุประสงค์ในการนำข้อมูลไปใช้';
    if (!p.deadline) return 'กรุณาระบุกำหนดส่ง';
    if (!p.date_start || !p.date_end) return 'กรุณาระบุช่วงวันที่ของข้อมูล';
    if (p.date_end < p.date_start) return 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น';
    if (!p.service_points || p.service_points.length === 0) return 'กรุณาเลือกจุดบริการอย่างน้อย 1 ข้อ';
    if (!p.icd_mode.includes('ALL') && !p.icd_codes) return 'กรุณาระบุรหัสโรค (หรือเลือก "ไม่จำกัดโรค ALL")';
    if (p.output_mode === 'individual_list') {
      if (!p.dimensions_or_columns || p.dimensions_or_columns.length === 0) {
        return 'กรุณาเลือกคอลัมน์รายบุคคลที่ต้องการอย่างน้อย 1 รายการ';
      }
      if (!p.pdpa_acknowledged) return 'กรุณายืนยันข้อตกลงคุ้มครองข้อมูลส่วนบุคคล (PDPA)';
    }
    if (!p.approver_name || !p.approver_position) {
      return 'กรุณาระบุชื่อและตำแหน่งหัวหน้าหน่วยงาน / ผู้อนุมัติ';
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
      ['ผู้ขอ / หน่วยงาน', `${payload.requester_name} (${payload.department})`],
      ['กำหนดส่ง / รูปแบบไฟล์', `${formatThaiDate(payload.deadline)} • ${payload.file_format}`],
      ['ช่วงวันที่', `${formatThaiDate(payload.date_start)} – ${formatThaiDate(payload.date_end)}`],
      ['จุดบริการ & หน่วยนับ', `${payload.service_points.join(', ')} • ${payload.counting_unit}`],
      ['ขอบเขตพื้นที่', payload.area_scope + (payload.area_detail ? ': ' + payload.area_detail : '')],
      ['เกณฑ์รหัสโรค', payload.icd_mode.includes('ALL') ? 'ไม่จำกัดโรค (ALL)' : `${payload.icd_codes} (${payload.icd_mode})`],
      ['ประเภทผลลัพธ์', payload.output_mode === 'individual_list' ? 'ข้อมูลรายบุคคล (PDPA)' : 'เฉพาะตัวเลขสรุป'],
      ['หัวหน้าผู้อนุมัติ', `${payload.approver_name} (${payload.approver_position})`]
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
      if (!res || !res.ok) {
        throw new Error((res && res.error) || 'ไม่สามารถบันทึกคำขอได้');
      }
      saveRecentRequestId(res.request_id);
      showReceipt(res, payload);
      toast('บันทึกคำขอ ' + res.request_id + ' เรียบร้อย');
    } catch (e) {
      errBox.textContent = '⚠️ ส่งคำขอไม่สำเร็จ: ' + (e.message || e);
      errBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'ส่งคำขอข้อมูลและแจ้งขออนุญาต';
    }
  }

  /* ==================== PUBLIC TRACKING ==================== */
  async function loadPublicRequests() {
    renderRecentChips();
    const tbody = $('track-tbody');
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:26px;">กำลังดึงรายการคำขอล่าสุด...</td></tr>';
    $('track-alert').classList.add('hidden');
    try {
      const data = await apiGet({ action: 'list', limit: '200' });
      if (!data || !data.ok) throw new Error((data && data.error) || 'โหลดข้อมูลไม่สำเร็จ');
      cachedPublicItems = data.items || [];
      const st = data.stats || {};
      $('st-total').textContent = st.total ?? cachedPublicItems.length;
      $('st-pending').textContent = st.pending ?? 0;
      $('st-approved').textContent = (st.approved || 0) + (st.need_info || 0);
      $('st-completed').textContent = st.completed ?? 0;

      // Populate department dropdown
      const depts = Array.from(new Set(cachedPublicItems.map((x) => x.department).filter(Boolean))).sort();
      const prevDept = $('t-dept').value;
      $('t-dept').innerHTML = '<option value="all">ทุกหน่วยงาน</option>' +
        depts.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
      if (depts.includes(prevDept)) $('t-dept').value = prevDept;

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
      if (st !== 'all' && r.status !== st) return false;
      if (dept !== 'all' && r.department !== dept) return false;
      if (q) {
        const hay = `${r.request_id} ${r.report_title} ${r.department} ${r.requester_display} ${r.icd_codes}`.toLowerCase();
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
        <td><span class="req-id-code">${escapeHtml(r.request_id)}</span></td>
        <td style="white-space:nowrap;">${escapeHtml(formatThaiDateTime(r.created_at))}</td>
        <td>
          <div style="font-weight:600;">${escapeHtml(r.department)}</div>
          <div class="hint">${escapeHtml(r.requester_display)}</div>
        </td>
        <td>
          <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(r.report_title)}</div>
          ${modeBadgeHtml(r.output_mode)}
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
    $('m-id').textContent = id;
    $('m-title').textContent = 'กำลังโหลดรายละเอียด...';
    $('m-body').innerHTML = '<div style="padding:18px;text-align:center;color:var(--muted);">กำลังดึงข้อมูล...</div>';
    $('detail-modal').classList.add('open');

    try {
      const data = await apiGet({ action: 'track', id });
      if (!data || !data.ok) throw new Error((data && data.error) || 'ไม่พบข้อมูลคำขอ');
      const r = data.item;
      const history = data.history || [];
      $('m-id').textContent = r.request_id;
      $('m-title').textContent = r.report_title;

      const infoRows = [
        ['สถานะปัจจุบัน', statusBadgeHtml(r.status)],
        ['ประเภทผลลัพธ์', modeBadgeHtml(r.output_mode)],
        ['หน่วยงาน / ผู้ขอ', escapeHtml(`${r.department} (${r.requester_display})`)],
        ['วันที่ยื่น / อัปเดตล่าสุด', escapeHtml(`${formatThaiDateTime(r.created_at)} / ${formatThaiDateTime(r.updated_at)}`)],
        ['กำหนดส่ง / รูปแบบไฟล์', escapeHtml(`${formatThaiDate(r.deadline)} • ${r.file_format}`)],
        ['ช่วงวันที่ข้อมูล', escapeHtml(`${formatThaiDate(r.date_start)} – ${formatThaiDate(r.date_end)}`)],
        ['จุดบริการ / หน่วยนับ', escapeHtml(`${r.service_points || '-'} • ${r.counting_unit || '-'}`)],
        ['ขอบเขตพื้นที่', escapeHtml(r.area_scope || '-')],
        ['เกณฑ์รหัสโรค', escapeHtml(`${r.icd_codes || 'ALL'} (${r.icd_mode || '-'})`)],
        ['หมายเหตุจากฝ่ายสารสนเทศ', escapeHtml(r.status_note || '-')]
      ];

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

  async function loadAdminRequests() {
    const tbody = $('admin-tbody');
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">กำลังโหลดข้อมูลผู้ดูแล...</td></tr>';
    try {
      const data = await apiPost({ action: 'admin_list', admin_pin: currentAdminPin });
      if (!data || !data.ok) throw new Error((data && data.error) || 'ไม่สามารถโหลดข้อมูลได้');
      cachedAdminItems = data.items || [];
      if (!cachedAdminItems.length) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:24px;">ยังไม่มีคำขอในระบบ</td></tr>';
        return;
      }
      tbody.innerHTML = cachedAdminItems.map((r) => `
        <tr>
          <td>
            <div class="req-id-code">${escapeHtml(r.request_id)}</div>
            <div class="hint">${escapeHtml(formatThaiDateTime(r.created_at))}</div>
          </td>
          <td>
            <div style="font-weight:600;">${escapeHtml(r.requester_name)}</div>
            <div class="hint">${escapeHtml(r.department)}</div>
            <div class="hint">📞 ${escapeHtml(r.phone)} ${r.email ? '• ✉️ ' + escapeHtml(r.email) : ''}</div>
          </td>
          <td>
            <div style="font-weight:600;">${escapeHtml(r.report_title)}</div>
            <div class="hint">${modeBadgeHtml(r.output_mode)} • ${escapeHtml(formatThaiDate(r.date_start))}–${escapeHtml(formatThaiDate(r.date_end))} • ICD: ${escapeHtml(r.icd_codes || 'ALL')}</div>
          </td>
          <td><span class="hint">${escapeHtml(r.webhook_status || '-')}</span></td>
          <td>
            ${statusBadgeHtml(r.status)}
            ${r.status_note ? `<div class="note-preview">${escapeHtml(r.status_note)}</div>` : ''}
          </td>
          <td>
            <button type="button" class="btn btn-primary btn-sm" data-admin-edit="${escapeHtml(r.request_id)}">อัปเดตสถานะ</button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-admin-edit]').forEach((btn) => {
        btn.addEventListener('click', () => openAdminEditModal(btn.dataset.adminEdit));
      });
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--st-reject-fg);padding:24px;">${escapeHtml(e.message || e)}</td></tr>`;
    }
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
        admin_pin: currentAdminPin,
        request_id: activeAdminReqId,
        status: $('am-status').value,
        status_note: $('am-note').value.trim(),
        decided_by: $('am-by').value.trim() || 'ฝ่ายสารสนเทศ รพ.นาคู'
      });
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
        admin_pin: currentAdminPin,
        request_id: activeAdminReqId
      });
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
  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('f-dept').addEventListener('change', () => {
      $('dept-other-wrap').classList.toggle('hidden', $('f-dept').value !== '__OTHER__');
      updateLiveSummary();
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

    $('date-preset-chips').querySelectorAll('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => setDatePreset(btn.dataset.preset));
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

    $('sp-clinic-chk').addEventListener('change', () => {
      $('f-clinic-detail').classList.toggle('hidden', !$('sp-clinic-chk').checked);
      updateLiveSummary();
    });

    document.querySelectorAll('input[name="area_scope"]').forEach((r) => {
      r.addEventListener('change', () => {
        $('f-area-detail').classList.toggle('hidden', !$('area-custom-radio').checked);
        updateLiveSummary();
      });
    });

    document.querySelectorAll('input[name="icd_mode"]').forEach((r) => {
      r.addEventListener('change', () => { updateIcdState(); updateLiveSummary(); });
    });
    $('f-icd-codes').addEventListener('input', () => { updateIcdState(); updateLiveSummary(); });

    document.querySelectorAll('input[name="output_mode"]').forEach((r) => {
      r.addEventListener('change', () => { updateOutputModeState(); updateLiveSummary(); });
    });

    $('request-form').addEventListener('input', updateLiveSummary);
    $('request-form').addEventListener('change', updateLiveSummary);
    $('request-form').addEventListener('submit', handleFormSubmit);

    $('btn-reset-form').addEventListener('click', () => {
      $('request-form').reset();
      $('dept-other-wrap').classList.add('hidden');
      $('f-clinic-detail').classList.add('hidden');
      $('f-area-detail').classList.add('hidden');
      setDatePreset('fy2569');
      setDeadlineOffset(3);
      updateIcdState();
      updateOutputModeState();
      updateLiveSummary();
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
    $('btn-refresh-track').addEventListener('click', loadPublicRequests);

    // Modals
    $('btn-close-modal').addEventListener('click', () => $('detail-modal').classList.remove('open'));
    $('detail-modal').addEventListener('click', (e) => { if (e.target === $('detail-modal')) $('detail-modal').classList.remove('open'); });
    $('btn-close-admin-modal').addEventListener('click', () => $('admin-modal').classList.remove('open'));
    $('admin-modal').addEventListener('click', (e) => { if (e.target === $('admin-modal')) $('admin-modal').classList.remove('open'); });

    // Admin
    $('btn-admin-unlock').addEventListener('click', unlockAdmin);
    $('a-pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlockAdmin(); });
    $('btn-admin-refresh').addEventListener('click', loadAdminRequests);
    $('btn-admin-lock').addEventListener('click', () => {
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
  bindEvents();
  setDatePreset('fy2569');
  setDeadlineOffset(3);
  updateIcdState();
  updateOutputModeState();
  updateLiveSummary();
  checkBackendStatus();

  // Deep link support (?track=REQ-70-0001)
  const params = new URLSearchParams(location.search);
  const trackId = params.get('track');
  if (trackId) {
    switchTab('track');
    setTimeout(() => openTrackModalById(trackId.trim().toUpperCase()), 350);
  } else if (currentAdminPin) {
    $('admin-lock-card').classList.add('hidden');
    $('admin-panel').classList.remove('hidden');
  }
})();
