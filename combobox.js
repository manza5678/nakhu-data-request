/* Nakhu Hospital Data Request Portal v5.0 - Searchable Dropdown & Multi-Tag Combobox */
(function (global) {
  'use strict';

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

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().trim();
  }

  function highlightText(text, tokens) {
    const str = String(text || '');
    if (!tokens || !tokens.length || !str) return escapeHtml(str);
    const escapedTokens = tokens
      .filter((t) => t.length > 0)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!escapedTokens.length) return escapeHtml(str);
    const re = new RegExp('(' + escapedTokens.join('|') + ')', 'ig');
    return str.split(re).map((part, idx) =>
      idx % 2 === 1 ? `<mark class="cb-mark">${escapeHtml(part)}</mark>` : escapeHtml(part)
    ).join('');
  }

  /**
   * NakhuCombobox
   * Converts a text input into a fast searchable dropdown (single or multi-tag)
   * with dropdown arrow browsing, Thai/English/code matching, keyboard navigation,
   * and full free-text fallback.
   */
  class NakhuCombobox {
    constructor(inputEl, opts) {
      this.input = inputEl;
      this.opts = Object.assign({
        mode: 'single',          // 'single' | 'multi'
        items: [],               // Array<{ value, label, code?, sub?, badge?, search?, raw? }>
        maxResults: 60,
        placeholder: inputEl.getAttribute('placeholder') || 'พิมพ์เพื่อค้นหา',
        emptyText: 'ไม่พบในรายการ ใช้ข้อความที่พิมพ์ได้เลย',
        allowFreeText: true,
        normalizeTag: null,      // optional fn(str) => cleaned string for custom tags
        tagSeparator: ',',       // comma splits pasted/typed multi tags
        onSelect: null,          // fn(item, combobox)
        onChange: null,          // fn(valueStr, combobox)
        footerHint: ''
      }, opts || {});

      this.items = [];
      this.filtered = [];
      this.tags = [];            // used in mode === 'multi': Array<{ value, display }>
      this.isOpen = false;
      this.activeIdx = -1;
      this._suppressNextFocus = false;

      this._buildDom();
      this.setItems(this.opts.items || []);
      this._bindEvents();
    }

    _buildDom() {
      const parent = this.input.parentNode;
      this.root = document.createElement('div');
      this.root.className = 'cb-root' + (this.opts.mode === 'multi' ? ' cb-multi' : ' cb-single');

      this.control = document.createElement('div');
      this.control.className = 'cb-control';

      if (this.opts.mode === 'multi') {
        // Keep original input hidden as canonical serialized value holder
        this.input.type = 'hidden';
        this.tagsWrap = document.createElement('div');
        this.tagsWrap.className = 'cb-tags-wrap';

        this.searchInput = document.createElement('input');
        this.searchInput.type = 'text';
        this.searchInput.className = 'cb-search-inline';
        this.searchInput.placeholder = this.opts.placeholder;
        this.searchInput.autocomplete = 'off';
        this.searchInput.setAttribute('role', 'combobox');
        this.searchInput.setAttribute('aria-autocomplete', 'list');
        this.searchInput.setAttribute('aria-expanded', 'false');

        this.tagsWrap.appendChild(this.searchInput);
        this.control.appendChild(this.tagsWrap);
      } else {
        this.searchInput = this.input;
        this.searchInput.classList.add('cb-input');
        this.searchInput.autocomplete = 'off';
        this.searchInput.setAttribute('role', 'combobox');
        this.searchInput.setAttribute('aria-autocomplete', 'list');
        this.searchInput.setAttribute('aria-expanded', 'false');
      }

      this.actions = document.createElement('div');
      this.actions.className = 'cb-actions';

      this.clearBtn = document.createElement('button');
      this.clearBtn.type = 'button';
      this.clearBtn.className = 'cb-btn cb-clear hidden';
      this.clearBtn.title = 'ล้างค่า';
      this.clearBtn.setAttribute('aria-label', 'ล้างค่า');
      this.clearBtn.innerHTML = icon('x');
      this.clearBtn.tabIndex = -1;

      this.toggleBtn = document.createElement('button');
      this.toggleBtn.type = 'button';
      this.toggleBtn.className = 'cb-btn cb-toggle';
      this.toggleBtn.title = 'เปิดรายการตัวเลือก';
      this.toggleBtn.setAttribute('aria-label', 'เปิดรายการตัวเลือก');
      this.toggleBtn.innerHTML = icon('chevron');
      this.toggleBtn.tabIndex = -1;

      this.actions.appendChild(this.clearBtn);
      this.actions.appendChild(this.toggleBtn);

      // Insert root right where input sits
      parent.insertBefore(this.root, this.input);
      if (this.opts.mode === 'single') {
        this.control.appendChild(this.input);
      } else {
        this.root.appendChild(this.input);
      }
      this.control.appendChild(this.actions);
      this.root.appendChild(this.control);

      this.menu = document.createElement('div');
      this.menu.className = 'cb-menu hidden';
      this.menu.setAttribute('role', 'listbox');
      this.menu.id = this.input.id + '-list';
      this.searchInput.setAttribute('aria-controls', this.menu.id);
      if (this.opts.mode === 'multi') {
        // The original input is hidden, so its label must point at the visible search box
        this.searchInput.id = this.input.id + '-search';
        const label = document.querySelector(`label[for="${this.input.id}"]`);
        if (label) label.htmlFor = this.searchInput.id;
      }
      this.input._combobox = this;
      this.root.appendChild(this.menu);

      this._syncClearVisibility();
    }

    setItems(rawItems) {
      this.items = (rawItems || []).map((it) => {
        if (typeof it === 'string') {
          return {
            value: it,
            label: it,
            code: '',
            sub: '',
            badge: '',
            _search: norm(it),
            _codeNorm: '',
            _labelNorm: norm(it),
            raw: it
          };
        }
        const value = String(it.value != null ? it.value : (it.label || ''));
        const label = String(it.label != null ? it.label : value);
        const code = String(it.code || '');
        const sub = String(it.sub || '');
        const badge = String(it.badge || '');
        const extra = String(it.search || '');
        return {
          value,
          label,
          code,
          sub,
          badge,
          _search: norm([code, label, sub, badge, extra, value].join(' ')),
          _codeNorm: norm(code).replace(/\./g, ''),
          _labelNorm: norm(label),
          raw: it.raw != null ? it.raw : it
        };
      });
      if (this.isOpen) {
        this._filterAndRender(this.searchInput.value);
      }
    }

    setPlaceholder(text) {
      this.opts.placeholder = text;
      this.searchInput.placeholder = text;
    }

    setFooterHint(text) {
      this.opts.footerHint = text || '';
      if (this.isOpen) this._renderMenu(this._lastTokens || []);
    }

    getValue() {
      if (this.opts.mode === 'single') {
        return this.input.value.trim();
      }
      // Include committed tags plus any uncommitted typed text in searchInput
      const vals = this.tags.map((t) => t.value);
      const pending = this.searchInput.value.trim();
      if (pending) {
        const cleaned = this.opts.normalizeTag ? this.opts.normalizeTag(pending) : pending;
        if (cleaned && !vals.includes(cleaned)) vals.push(cleaned);
      }
      return vals.join(', ');
    }

    setValue(val, silent) {
      if (this.opts.mode === 'single') {
        this.input.value = val == null ? '' : String(val);
        this._syncClearVisibility();
        if (!silent) this._emitChange();
        return;
      }
      this.tags = [];
      this.searchInput.value = '';
      if (val) {
        const parts = Array.isArray(val) ? val : String(val).split(',');
        parts.forEach((p) => this.addTag(p, null, true));
      }
      this._renderTags();
      this._syncHiddenMultiValue();
      this._syncClearVisibility();
      if (!silent) this._emitChange();
    }

    addTag(valueStr, displayStr, silent) {
      let val = String(valueStr || '').trim();
      if (!val) return;
      if (this.opts.normalizeTag) val = this.opts.normalizeTag(val);
      if (!val) return;
      if (this.tags.some((t) => t.value.toLowerCase() === val.toLowerCase())) {
        this.searchInput.value = '';
        return;
      }
      // Look up nice label if available
      let disp = displayStr;
      if (!disp) {
        const match = this.items.find((it) => it.value.toLowerCase() === val.toLowerCase());
        disp = match ? (match.code && match.label !== match.code ? `${match.code} • ${match.label}` : match.label) : val;
      }
      this.tags.push({ value: val, display: disp });
      this.searchInput.value = '';
      this._renderTags();
      this._syncHiddenMultiValue();
      this._syncClearVisibility();
      if (!silent) this._emitChange();
    }

    removeTag(idx) {
      if (idx < 0 || idx >= this.tags.length) return;
      this.tags.splice(idx, 1);
      this._renderTags();
      this._syncHiddenMultiValue();
      this._syncClearVisibility();
      this._emitChange();
    }

    clear(silent) {
      if (this.opts.mode === 'single') {
        this.input.value = '';
      } else {
        this.tags = [];
        this.searchInput.value = '';
        this._renderTags();
        this._syncHiddenMultiValue();
      }
      this._syncClearVisibility();
      if (!silent) this._emitChange();
    }

    // Focus without opening the menu, so an error message under the field stays visible
    focusQuietly() {
      if (document.activeElement !== this.searchInput) this._suppressNextFocus = true;
      this.searchInput.focus({ preventScroll: true });
      this._suppressNextFocus = false;
    }

    open(showAll) {
      this.isOpen = true;
      this.root.classList.add('open');
      this.menu.classList.remove('hidden');
      this.searchInput.setAttribute('aria-expanded', 'true');
      this._filterAndRender(showAll ? '' : this.searchInput.value);
    }

    close() {
      this.isOpen = false;
      this.activeIdx = -1;
      this.root.classList.remove('open');
      this.menu.classList.add('hidden');
      this.searchInput.setAttribute('aria-expanded', 'false');
      this.searchInput.removeAttribute('aria-activedescendant');
    }

    _syncHiddenMultiValue() {
      if (this.opts.mode !== 'multi') return;
      this.input.value = this.getValue();
    }

    _syncClearVisibility() {
      const hasVal = this.opts.mode === 'single'
        ? Boolean(this.input.value.trim())
        : (this.tags.length > 0 || Boolean(this.searchInput.value.trim()));
      this.clearBtn.classList.toggle('hidden', !hasVal);
    }

    _emitChange() {
      this._syncHiddenMultiValue();
      const val = this.getValue();
      this.input.dispatchEvent(new Event('input', { bubbles: true }));
      this.input.dispatchEvent(new Event('change', { bubbles: true }));
      if (typeof this.opts.onChange === 'function') {
        this.opts.onChange(val, this);
      }
    }

    _renderTags() {
      if (this.opts.mode !== 'multi') return;
      this.tagsWrap.querySelectorAll('.cb-tag').forEach((el) => el.remove());
      this.tags.forEach((tag, idx) => {
        const chip = document.createElement('span');
        chip.className = 'cb-tag';
        const shortDisp = tag.display.length > 42 ? tag.display.slice(0, 40) + '…' : tag.display;
        chip.innerHTML = `<span class="cb-tag-text" title="${escapeHtml(tag.display)}">${escapeHtml(shortDisp)}</span><button type="button" class="cb-tag-del" aria-label="ลบ ${escapeHtml(shortDisp)}">${icon('x')}</button>`;
        chip.querySelector('.cb-tag-del').addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.removeTag(idx);
        });
        this.tagsWrap.insertBefore(chip, this.searchInput);
      });
      this.searchInput.placeholder = this.tags.length ? 'เพิ่มรายการ' : this.opts.placeholder;
    }

    _filterAndRender(rawQuery) {
      const q = norm(rawQuery);
      const qNoDot = q.replace(/\./g, '');
      const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      this._lastTokens = tokens;

      if (!tokens.length) {
        this.filtered = this.items.slice(0, this.opts.maxResults);
        this.totalMatched = this.items.length;
      } else {
        const scored = [];
        for (let i = 0; i < this.items.length; i++) {
          const it = this.items[i];
          let ok = true;
          for (let t = 0; t < tokens.length; t++) {
            const tk = tokens[t];
            const tkNoDot = tk.replace(/\./g, '');
            if (!it._search.includes(tk) && !(tkNoDot && it._codeNorm.includes(tkNoDot))) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;

          // Score: exact code > code prefix > source frequency order for text matches (with mild prefix preference when preserveOrder is false)
          let score = 0;
          if (it._codeNorm && it._codeNorm === qNoDot) score = 1000;
          else if (it._codeNorm && it._codeNorm.startsWith(qNoDot)) score = 700;
          else if (this.opts.preserveOrder) score = 200;
          else if (it._labelNorm.startsWith(q)) score = 500;
          else if (it._labelNorm.includes(q)) score = 200;
          else score = 50;

          scored.push({ it, score, idx: i });
        }
        scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
        this.totalMatched = scored.length;
        this.filtered = scored.slice(0, this.opts.maxResults).map((x) => x.it);
      }

      this._customVal = '';
      const typed = this.searchInput.value.trim();
      if (this.opts.mode === 'multi' && this.opts.allowFreeText && typed) {
        const cleaned = this.opts.normalizeTag ? this.opts.normalizeTag(typed) : typed;
        const exactExists = this.filtered.some((it) => it.value.toLowerCase() === cleaned.toLowerCase());
        if (!exactExists && cleaned) {
          this._customVal = cleaned;
        }
      }

      const navCount = this.filtered.length + (this._customVal ? 1 : 0);
      this.activeIdx = navCount ? 0 : -1;
      this._renderMenu(tokens);
    }

    _renderMenu(tokens) {
      const selectedSet = this.opts.mode === 'multi'
        ? new Set(this.tags.map((t) => t.value.toLowerCase()))
        : new Set([this.input.value.trim().toLowerCase()]);

      let html = '';
      if (!this.items.length && this.opts.footerHint) {
        html = `<div class="cb-empty">${escapeHtml(this.opts.footerHint)}</div>`;
      } else if (!this.filtered.length) {
        html = `<div class="cb-empty">${escapeHtml(this.opts.emptyText)}</div>`;
        if (this._customVal) {
          const isAct = this.activeIdx === 0;
          html += `<button type="button" class="cb-option cb-add-custom${isAct ? ' active' : ''}" data-cb-idx="0" data-custom-val="${escapeHtml(this._customVal)}">
            <div class="cb-opt-main"><strong>ใช้คำที่พิมพ์:</strong> <span class="cb-code">${escapeHtml(this._customVal)}</span></div>
            <div class="cb-opt-sub">กด Enter หรือคลิกเพื่อเพิ่ม</div>
          </button>`;
        }
      } else {
        html = this.filtered.map((it, i) => {
          const isSel = selectedSet.has(it.value.toLowerCase());
          const isAct = i === this.activeIdx;
          const codeHtml = it.code ? `<span class="cb-code">${highlightText(it.code, tokens)}</span>` : '';
          const badgeHtml = it.badge ? `<span class="cb-badge">${escapeHtml(it.badge)}</span>` : '';
          const checkHtml = isSel ? `<span class="cb-check">${icon('check')}</span>` : '';
          const subHtml = it.sub ? `<div class="cb-opt-sub">${highlightText(it.sub, tokens)}</div>` : '';
          return `<div class="cb-option${isAct ? ' active' : ''}${isSel ? ' selected' : ''}" role="option" id="${this.menu.id}-${i}" aria-selected="${isSel}" data-cb-idx="${i}">
            <div class="cb-opt-row">
              <div class="cb-opt-main">${codeHtml}<span class="cb-opt-label">${highlightText(it.label, tokens)}</span></div>
              <div class="cb-opt-right">${badgeHtml}${checkHtml}</div>
            </div>
            ${subHtml}
          </div>`;
        }).join('');

        // In multi mode, if typed text is a range/prefix/custom string not exactly matched, offer keyboard-selectable "+ เพิ่มค่าที่พิมพ์เอง"
        if (this._customVal) {
          const customIdx = this.filtered.length;
          const isAct = this.activeIdx === customIdx;
          html += `<div class="cb-option cb-add-custom${isAct ? ' active' : ''}" role="option" data-cb-idx="${customIdx}" data-custom-val="${escapeHtml(this._customVal)}">
            <div class="cb-opt-main"><strong>ใช้คำที่พิมพ์:</strong> <span class="cb-code">${escapeHtml(this._customVal)}</span></div>
            <div class="cb-opt-sub">คลิกเพื่อเพิ่ม</div>
          </div>`;
        }
      }

      // Status footer
      const footParts = [];
      if (this.items.length) {
        if (this.totalMatched > this.filtered.length) {
          footParts.push(`แสดง ${this.filtered.length} จาก ${this.totalMatched.toLocaleString('th-TH')} รายการ พิมพ์เพิ่มเพื่อค้นให้แคบลง`);
        } else {
          footParts.push(`พบ ${this.totalMatched.toLocaleString('th-TH')} รายการ`);
        }
      }
      if (this.opts.footerHint) footParts.push(this.opts.footerHint);
      if (footParts.length) {
        html += `<div class="cb-footer">${escapeHtml(footParts.join(' • '))}</div>`;
      }

      this.menu.innerHTML = html;
    }

    _pickIndex(idx) {
      if (this.opts.mode === 'multi' && idx === this.filtered.length && this._customVal) {
        this.addTag(this._customVal, null, false);
        this._filterAndRender('');
        this.searchInput.focus();
        return;
      }
      const it = this.filtered[idx];
      if (!it) return;
      if (this.opts.mode === 'single') {
        this.input.value = it.value;
        this._syncClearVisibility();
        this.close();
        if (typeof this.opts.onSelect === 'function') this.opts.onSelect(it, this);
        this._emitChange();
      } else {
        const disp = it.code && it.label !== it.code ? `${it.code} • ${it.label}` : it.label;
        this.addTag(it.value, disp, false);
        if (typeof this.opts.onSelect === 'function') this.opts.onSelect(it, this);
        // Keep focus & refresh menu so user can pick multiple tags effortlessly
        this._filterAndRender('');
        this.searchInput.focus();
      }
    }

    _bindEvents() {
      this.searchInput.addEventListener('focus', () => {
        if (this._suppressNextFocus) {
          this._suppressNextFocus = false;
          return;
        }
        // In single mode, when clicking an already-filled input, show full list & select text so typing immediately replaces instead of appending
        const showAll = this.opts.mode === 'single';
        this.open(showAll);
        if (showAll && this.input.value) {
          setTimeout(() => {
            try {
              if (document.activeElement === this.searchInput && this.input.value) {
                this.searchInput.select();
              }
            } catch (e) {}
          }, 0);
        }
      });

      this.searchInput.addEventListener('input', () => {
        // In multi mode, typing comma commits the tag immediately
        if (this.opts.mode === 'multi' && this.opts.tagSeparator && this.searchInput.value.includes(this.opts.tagSeparator)) {
          const parts = this.searchInput.value.split(this.opts.tagSeparator);
          const rest = parts.pop();
          parts.forEach((p) => {
            if (p.trim()) this.addTag(p.trim(), null, false);
          });
          this.searchInput.value = rest;
        }
        this._syncClearVisibility();
        this._syncHiddenMultiValue();
        this.open(false);
        if (this.opts.mode === 'multi') {
          this.input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });

      this.searchInput.addEventListener('keydown', (e) => {
        const navCount = this.filtered.length + (this._customVal ? 1 : 0);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (!this.isOpen) { this.open(false); return; }
          if (navCount) {
            this.activeIdx = (this.activeIdx + 1) % navCount;
            this._highlightActiveOption();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (!this.isOpen) { this.open(false); return; }
          if (navCount) {
            this.activeIdx = (this.activeIdx - 1 + navCount) % navCount;
            this._highlightActiveOption();
          }
        } else if (e.key === 'Enter') {
          // Never allow Enter inside a combobox to accidentally submit the parent form
          e.preventDefault();
          if (this.isOpen && this.activeIdx >= 0 && this.activeIdx < navCount) {
            this._pickIndex(this.activeIdx);
          } else if (this.opts.mode === 'multi' && this.searchInput.value.trim()) {
            this.addTag(this.searchInput.value.trim(), null, false);
            this._filterAndRender('');
          } else if (this.opts.mode === 'single') {
            this.close();
            this._emitChange();
          }
        } else if (e.key === 'Escape') {
          if (this.isOpen) {
            e.stopPropagation();
            this.close();
          }
        } else if (e.key === 'Backspace' && this.opts.mode === 'multi' && !this.searchInput.value && this.tags.length) {
          this.removeTag(this.tags.length - 1);
        }
      });

      // Clicking control container focuses searchInput
      this.control.addEventListener('mousedown', (e) => {
        if (e.target === this.control || e.target === this.tagsWrap) {
          e.preventDefault();
          this.searchInput.focus();
        }
      });

      this.toggleBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.isOpen) {
          this.close();
        } else {
          this._suppressNextFocus = true;
          this.searchInput.focus();
          this.open(true);
        }
      });

      this.clearBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.clear(false);
        this.searchInput.focus();
        this.open(true);
      });

      this.menu.addEventListener('mousedown', (e) => {
        // Prevent input blur before click is processed
        e.preventDefault();
        const customEl = e.target.closest('[data-custom-val]');
        if (customEl) {
          this.addTag(customEl.dataset.customVal, null, false);
          this._filterAndRender('');
          this.searchInput.focus();
          return;
        }
        const optEl = e.target.closest('[data-cb-idx]');
        if (optEl) {
          this._pickIndex(parseInt(optEl.dataset.cbIdx, 10));
        }
      });

      // Close when focus leaves (Tab) or on outside click
      this.root.addEventListener('focusout', (e) => {
        if (this.isOpen && e.relatedTarget && !this.root.contains(e.relatedTarget)) this.close();
      });
      document.addEventListener('mousedown', (e) => {
        if (this.isOpen && !this.root.contains(e.target)) {
          // Commit dangling multi text only if user typed a clear code/text? Keep it in searchInput (getValue reads it too!)
          this.close();
        }
      });
    }

    _highlightActiveOption() {
      const opts = this.menu.querySelectorAll('[data-cb-idx]');
      opts.forEach((el, i) => {
        const isAct = i === this.activeIdx;
        el.classList.toggle('active', isAct);
        if (isAct) {
          el.scrollIntoView({ block: 'nearest' });
          if (el.id) this.searchInput.setAttribute('aria-activedescendant', el.id);
        }
      });
    }
  }

  global.NakhuCombobox = NakhuCombobox;
})(window);
