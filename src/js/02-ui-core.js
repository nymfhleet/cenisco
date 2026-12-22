const Modules = {
  tabs: [null, null, null, null],
  drawerRenderer: null,
  onQuickAdd: null,
  onOpenSemesterManager: null,
  openAddSession: null,
  openImportSchedule: null,
  openTaskForm: null,
  openQuickImViewer: null,
  openCourseForm: null,
  openCourseDetail: null,
  openPerformanceView: null,
  openQuickGrade: null,
  openClassSectionHub: null,
  openSectionEnvironment: null,
  openSectionHub: null,
  openSectionHistory: null,
  openChangeHistory: null,
  openAuditForEntity: null,
  openSuggestCorrection: null,
  openGroupings: null,
  openSyncHub: null,
  openSmartPaste: null,
  openFocusTimer: null,
  openSettingsHub: null
};

const UI = {
  activeTab: 0,
  drawerOpen: false,
  drawerRenderedRev: -1,
  activePopover: null,
  activePopoverAnchor: null,
  subOpen: false,
  activeSubRefresh: null,
  activeSubKey: null,
  subStack: [],
  entryOpen: false,
  sheetOpen: false,
  activeSheetKey: null,
  calcOpen: false,
  calcTarget: null,
  pickerOpen: false,
  calcExpr: '',
  toastTimer: null,

  init() {
    this.applyTheme(AppMeta.theme, false);
    document.documentElement.classList.toggle('no-anim', Boolean(AppMeta.noAnim));
    this.hydrateStaticIcons();
    this.bindNavigation();
    this.bindArchiveRestore();
    this.bindOverlayDismiss();
    this.bindUndoToastSwipe();
    this.bindBackStack();
    this.bindAutoCalcObserver();
    this.renderChrome();
    this.switchTab(0, true);
    this.syncNativeSplash();
  },

  hydrateStaticIcons() {
    document.querySelectorAll('[data-icon]').forEach(el => {
      el.innerHTML = iconSvg(el.dataset.icon, 16);
    });
    document.getElementById('btnFab').innerHTML = iconSvg('plus', 24);
    document.getElementById('btnCloseSheet').innerHTML = iconSvg('close', 18);
    this.updateDockIcons();
  },

  updateDockIcons() {
    const map = ['home', 'calendar', 'tasks', 'courses'];
    document.querySelectorAll('.dock-btn').forEach((btn, idx) => {
      const isAct = idx === this.activeTab;
      btn.classList.toggle('active', isAct);
      btn.innerHTML = iconSvg(map[idx], 22, isAct);
    });
  },

  applyTheme(theme, animateLock = true) {
    if (animateLock) document.documentElement.classList.add('theme-switching');
    AppMeta.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    const bgHex = theme === 'dark' ? '#090909' : '#f7f7f8';
    const meta = document.getElementById('metaThemeColor');
    if (meta) meta.setAttribute('content', bgHex);
    const sb = window.Capacitor?.Plugins?.StatusBar;
    if (sb) {
      sb.setOverlaysWebView({ overlay: true }).catch(() => {});
      sb.setBackgroundColor({ color: bgHex }).catch(() => {});
      sb.setStyle({ style: theme === 'dark' ? 'DARK' : 'LIGHT' }).catch(() => {});
    }
    saveMeta();
    if (animateLock) requestAnimationFrame(() => document.documentElement.classList.remove('theme-switching'));
  },

  syncNativeSplash() {
    const sp = window.Capacitor?.Plugins?.SplashScreen;
    if (sp) setTimeout(() => sp.hide().catch(() => {}), 120);
  },

  syncDrawer(force = false) {
    if (!Modules.drawerRenderer) return;
    if (!force && this.drawerRenderedRev === Store.rev) return;
    Modules.drawerRenderer(document.getElementById('drawerContent'));
    this.drawerRenderedRev = Store.rev;
  },

  renderChrome() {
    const sem = Store.activeSemester();
    document.getElementById('termLabel').textContent = sem ? sem.name : 'Term';
    document.getElementById('archiveBanner').hidden = !Store.isReadOnly();
    const dot = document.getElementById('topSecDot');
    if (dot) {
      const sec = Store.state.section;
      const pendingFixes = Store.scoped('suggestions').filter(s => s.status === 'pending').length;
      const hasUpdates = Number(sec?.recentSyncChangeCount || 0) > 0 && !sec?.recentChangesDismissed;
      dot.hidden = !sec?.joined;
      dot.classList.toggle('warn', Boolean(pendingFixes > 0 || hasUpdates));
    }
    this.syncDrawer(false);
  },

  switchTab(index, forceRender = false) {
    const next = Math.max(0, Math.min(3, index));
    this.closePopover();
    this.activeTab = next;
    const track = document.getElementById('tabTrack');
    track.classList.remove('dragging');
    track.style.transform = `translate3d(-${next * 25}%, 0, 0)`;
    this.updateDockIcons();
    if (forceRender || Store.dirtyTabs.has(next)) this.renderTab(next);
  },

  renderTab(idx) {
    const ids = ['paneDashboard', 'paneSchedule', 'paneTasks', 'paneCourses'];
    const pane = document.getElementById(ids[idx]);
    if (!pane) return;
    if (typeof Modules.tabs[idx] === 'function') Modules.tabs[idx](pane);
    Store.dirtyTabs.delete(idx);
  },

  renderActiveTab() {
    this.renderChrome();
    this.renderTab(this.activeTab);
  },

  clearDrawerDragStyles() {
    const drawer = document.getElementById('drawer');
    const stage = document.getElementById('appStage');
    const scrim = document.getElementById('drawerScrim');
    [drawer, stage, scrim].forEach(el => {
      el.classList.remove('drawer-dragging');
      el.style.transform = '';
      el.style.opacity = '';
    });
  },

  setDrawer(open) {
    this.closePopover();
    this.clearDrawerDragStyles();
    this.drawerOpen = open;
    if (open) this.syncDrawer(false);
    document.getElementById('drawer').classList.toggle('open', open);
    document.getElementById('appStage').classList.toggle('drawer-open', open);
    document.getElementById('drawerScrim').classList.toggle('open', open);
  },

  openPopover(anchorEl, items, onSelect) {
    if (this.activePopover && this.activePopoverAnchor === anchorEl) {
      this.closePopover();
      return;
    }
    this.closePopover();
    const layer = document.getElementById('popoverLayer');
    const shellRect = document.getElementById('appStage').getBoundingClientRect();
    const rect = anchorEl ? anchorEl.getBoundingClientRect() : null;

    layer.classList.add('open');
    const menu = document.createElement('div');
    menu.className = 'cselect-menu';
    menu.innerHTML = items.map((it, i) => {
      if (it.sep) return '<div class="cselect-sep"></div>';
      return `<button class="cselect-opt ${it.active ? 'active' : ''}" data-idx="${i}" type="button">` +
        `<span class="truncate">${escHtml(it.label)}</span>` +
        `${it.active ? iconSvg('check', 15) : ''}</button>`;
    }).join('');
    layer.appendChild(menu);

    const mRect = menu.getBoundingClientRect();
    const pad = 12;
    let top, left;
    if (rect) {
      const spaceBelow = shellRect.bottom - rect.bottom - pad;
      const spaceAbove = rect.top - shellRect.top - pad;
      if (spaceBelow >= mRect.height + 6) {
        top = rect.bottom - shellRect.top + 6;
      } else if (spaceAbove >= mRect.height + 6) {
        top = rect.top - shellRect.top - mRect.height - 6;
      } else {
        top = Math.max(pad, Math.min(shellRect.height - mRect.height - pad, (shellRect.height - mRect.height) / 2));
      }
      left = Math.min(shellRect.width - mRect.width - pad, Math.max(pad, rect.left - shellRect.left));
    } else {
      top = Math.max(pad, (shellRect.height - mRect.height) / 2);
      left = Math.max(pad, (shellRect.width - mRect.width) / 2);
    }
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;

    menu.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.target.closest('.cselect-opt');
      if (!btn) return;
      const item = items[Number(btn.dataset.idx)];
      this.closePopover();
      if (item && onSelect) onSelect(item);
    });
    this.activePopover = menu;
    this.activePopoverAnchor = anchorEl;
  },

  closePopover() {
    const layer = document.getElementById('popoverLayer');
    if (layer) layer.classList.remove('open');
    if (this.activePopover) {
      this.activePopover.remove();
      this.activePopover = null;
    }
    this.activePopoverAnchor = null;
  },

  closePicker() {
    const ov = document.getElementById('pickerOverlay');
    if (ov) ov.classList.remove('open');
    this.pickerOpen = false;
  },

  // In-App Floating Calendar Date Picker (never clips, never stutters, tap outside closes)
  openDatePicker(currentIso, onSelect, opts = {}) {
    this.closePopover();
    const today = getPhtParts().isoDate;
    let selIso = (currentIso && /^\d{4}-\d{2}-\d{2}$/.test(currentIso)) ? currentIso : today;
    let calY = Number(selIso.slice(0, 4));
    let calM = Number(selIso.slice(5, 7)) - 1;
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const win = document.getElementById('pickerWindow');
    const ov = document.getElementById('pickerOverlay');

    const draw = () => {
      const firstDow = new Date(Date.UTC(calY, calM, 1)).getUTCDay();
      const daysInMo = new Date(Date.UTC(calY, calM + 1, 0)).getUTCDate();
      const startIso = DateUtil.addDays(`${calY}-${String(calM + 1).padStart(2, '0')}-01`, -firstDow);
      const totalCells = Math.ceil((firstDow + daysInMo) / 7) * 7;
      const cells = [];
      for (let i = 0; i < totalCells; i++) {
        const iso = DateUtil.addDays(startIso, i);
        const inMo = Number(iso.slice(5, 7)) - 1 === calM;
        cells.push(`<button class="cal-cell ${inMo ? '' : 'out'} ${iso === today ? 'today' : ''} ${iso === selIso ? 'selected' : ''}" data-dp-iso="${iso}" type="button" style="min-height:38px"><span>${Number(iso.slice(8))}</span></button>`);
      }

      win.innerHTML = `
        <div class="picker-head">
          <strong style="font-size:14.5px">${escHtml(opts.title || 'Select Date')}</strong>
          <button class="icon-btn" id="dpClose" type="button" style="width:30px;height:30px" aria-label="Close">${iconSvg('close', 15)}</button>
        </div>
        <div class="picker-body">
          <div class="row-between" style="margin-bottom:8px">
            <button class="icon-btn" id="dpPrev" type="button" style="width:32px;height:32px" aria-label="Previous month">${iconSvg('chevronLeft', 15)}</button>
            <strong style="font-size:14px">${months[calM]} ${calY}</strong>
            <button class="icon-btn" id="dpNext" type="button" style="width:32px;height:32px" aria-label="Next month">${iconSvg('chevronRight', 15)}</button>
          </div>
          <div class="cal-grid">
            ${['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => `<div class="cal-dow">${d}</div>`).join('')}
            ${cells.join('')}
          </div>
        </div>
        <div class="picker-foot">
          <div class="row-gap">
            <button class="btn-ghost btn-sm" id="dpToday" type="button">Today</button>
            ${opts.allowClear ? '<button class="btn-ghost btn-sm" id="dpClear" type="button">Clear</button>' : ''}
          </div>
          <button class="btn-primary btn-sm" id="dpApply" type="button">Apply</button>
        </div>
      `;

      win.querySelector('#dpClose').onclick = () => this.closePicker();
      win.querySelector('#dpPrev').onclick = () => { if (calM === 0) { calM = 11; calY--; } else calM--; draw(); };
      win.querySelector('#dpNext').onclick = () => { if (calM === 11) { calM = 0; calY++; } else calM++; draw(); };
      win.querySelector('#dpToday').onclick = () => { selIso = today; calY = Number(today.slice(0, 4)); calM = Number(today.slice(5, 7)) - 1; draw(); };
      const clr = win.querySelector('#dpClear');
      if (clr) clr.onclick = () => { this.closePicker(); onSelect && onSelect(''); };
      win.querySelectorAll('[data-dp-iso]').forEach(b => {
        b.onclick = () => {
          selIso = b.dataset.dpIso;
          this.closePicker();
          onSelect && onSelect(selIso);
        };
      });
      win.querySelector('#dpApply').onclick = () => { this.closePicker(); onSelect && onSelect(selIso); };
    };

    draw();
    ov.classList.add('open');
    this.pickerOpen = true;
  },

  // In-App Floating Time Picker (12h Hours + Minutes + AM/PM + Presets)
  openTimePicker(currentHHMM, onSelect, opts = {}) {
    this.closePopover();
    const parseInitial = (str) => {
      const m = String(str || '').match(/^(\d{1,2}):(\d{2})$/);
      if (!m) return { h12: 9, min: 0, ap: 'AM' };
      const h24 = Number(m[1]), min = Number(m[2]);
      return { h12: h24 % 12 || 12, min, ap: h24 >= 12 ? 'PM' : 'AM' };
    };
    const init = parseInitial(currentHHMM || opts.defaultTime || '09:00');
    let h12 = init.h12, min = init.min, ap = init.ap;

    const to24 = () => {
      let h = h12 % 12;
      if (ap === 'PM') h += 12;
      return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    };

    const win = document.getElementById('pickerWindow');
    const ov = document.getElementById('pickerOverlay');
    const minChoices = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 59];

    const draw = () => {
      win.innerHTML = `
        <div class="picker-head">
          <strong style="font-size:14.5px">${escHtml(opts.title || 'Select Time')}</strong>
          <button class="icon-btn" id="tpClose" type="button" style="width:30px;height:30px" aria-label="Close">${iconSvg('close', 15)}</button>
        </div>
        <div class="picker-body">
          <div class="time-readout">
            <span class="time-readout-val">${String(h12).padStart(2, '0')}:${String(min).padStart(2, '0')}</span>
            <div class="ampm-pill">
              <button class="ampm-btn ${ap === 'AM' ? 'active' : ''}" data-tp-ap="AM" type="button">AM</button>
              <button class="ampm-btn ${ap === 'PM' ? 'active' : ''}" data-tp-ap="PM" type="button">PM</button>
            </div>
          </div>

          <div class="muted-xs" style="font-weight:700;margin-bottom:5px">HOUR</div>
          <div class="time-grid-6" style="margin-bottom:12px">
            ${[1,2,3,4,5,6,7,8,9,10,11,12].map(h => `<button class="time-chip ${h === h12 ? 'active' : ''}" data-tp-h="${h}" type="button">${h}</button>`).join('')}
          </div>

          <div class="row-between" style="margin-bottom:5px">
            <span class="muted-xs" style="font-weight:700">MINUTE</span>
            <div class="row-gap">
              <button class="btn-ghost btn-sm" id="tpMinDec" type="button" style="min-height:24px;padding:0 8px">-1m</button>
              <button class="btn-ghost btn-sm" id="tpMinInc" type="button" style="min-height:24px;padding:0 8px">+1m</button>
            </div>
          </div>
          <div class="time-grid-6" style="margin-bottom:10px">
            ${minChoices.map(m => `<button class="time-chip ${m === min ? 'active' : ''}" data-tp-m="${m}" type="button">${String(m).padStart(2, '0')}</button>`).join('')}
          </div>

          <div class="chip-row" style="margin-bottom:0">
            ${[['07:30','7:30 AM'],['10:30','10:30 AM'],['13:30','1:30 PM'],['16:30','4:30 PM'],['23:59','11:59 PM']].map(([val, lbl]) => `
              <button class="chip" data-tp-pre="${val}" type="button">${lbl}</button>
            `).join('')}
          </div>
        </div>
        <div class="picker-foot">
          <button class="btn-ghost btn-sm" id="tpCancel" type="button">Cancel</button>
          <button class="btn-primary btn-sm" id="tpApply" type="button">Set ${DateUtil.format12h(to24())}</button>
        </div>
      `;

      win.querySelector('#tpClose').onclick = () => this.closePicker();
      win.querySelector('#tpCancel').onclick = () => this.closePicker();
      win.querySelectorAll('[data-tp-ap]').forEach(b => { b.onclick = () => { ap = b.dataset.tpAp; draw(); }; });
      win.querySelectorAll('[data-tp-h]').forEach(b => { b.onclick = () => { h12 = Number(b.dataset.tpH); draw(); }; });
      win.querySelectorAll('[data-tp-m]').forEach(b => { b.onclick = () => { min = Number(b.dataset.tpM); draw(); }; });
      win.querySelector('#tpMinDec').onclick = () => { min = (min + 59) % 60; draw(); };
      win.querySelector('#tpMinInc').onclick = () => { min = (min + 1) % 60; draw(); };
      win.querySelectorAll('[data-tp-pre]').forEach(b => {
        b.onclick = () => {
          const p = parseInitial(b.dataset.tpPre);
          h12 = p.h12; min = p.min; ap = p.ap; draw();
        };
      });
      win.querySelector('#tpApply').onclick = () => { this.closePicker(); onSelect && onSelect(to24()); };
    };

    draw();
    ov.classList.add('open');
    this.pickerOpen = true;
  },

  // In-App Unified Date & Time Picker (Defaults Time to 23:59 / 11:59 PM for Tasks)
  openDateTimePicker(currentIsoDt, onSelect, opts = {}) {
    this.closePopover();
    const today = getPhtParts().isoDate;
    const defTime = opts.defaultTime || '23:59';
    const hasVal = Boolean(currentIsoDt && currentIsoDt.length >= 10);
    let selDate = hasVal ? currentIsoDt.slice(0, 10) : today;
    const rawTime = (currentIsoDt && currentIsoDt.length >= 16) ? currentIsoDt.slice(11, 16) : defTime;
    const tmParts = rawTime.split(':').map(Number);
    let h24Init = Number.isFinite(tmParts[0]) ? tmParts[0] : 23;
    let min = Number.isFinite(tmParts[1]) ? tmParts[1] : 59;
    let h12 = h24Init % 12 || 12;
    let ap = h24Init >= 12 ? 'PM' : 'AM';
    let calY = Number(selDate.slice(0, 4));
    let calM = Number(selDate.slice(5, 7)) - 1;
    let tab = 'date';

    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const minChoices = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 59];
    const to24 = () => {
      let h = h12 % 12;
      if (ap === 'PM') h += 12;
      return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    };

    const win = document.getElementById('pickerWindow');
    const ov = document.getElementById('pickerOverlay');

    const draw = () => {
      const hhmm = to24();
      let bodyHtml = '';
      if (tab === 'date') {
        const firstDow = new Date(Date.UTC(calY, calM, 1)).getUTCDay();
        const daysInMo = new Date(Date.UTC(calY, calM + 1, 0)).getUTCDate();
        const startIso = DateUtil.addDays(`${calY}-${String(calM + 1).padStart(2, '0')}-01`, -firstDow);
        const totalCells = Math.ceil((firstDow + daysInMo) / 7) * 7;
        const cells = [];
        for (let i = 0; i < totalCells; i++) {
          const iso = DateUtil.addDays(startIso, i);
          const inMo = Number(iso.slice(5, 7)) - 1 === calM;
          cells.push(`<button class="cal-cell ${inMo ? '' : 'out'} ${iso === today ? 'today' : ''} ${iso === selDate ? 'selected' : ''}" data-dt-iso="${iso}" type="button" style="min-height:36px"><span>${Number(iso.slice(8))}</span></button>`);
        }
        bodyHtml = `
          <div class="row-between" style="margin-bottom:8px">
            <button class="icon-btn" id="dtPrev" type="button" style="width:32px;height:32px">${iconSvg('chevronLeft', 15)}</button>
            <strong style="font-size:14px">${months[calM]} ${calY}</strong>
            <button class="icon-btn" id="dtNext" type="button" style="width:32px;height:32px">${iconSvg('chevronRight', 15)}</button>
          </div>
          <div class="cal-grid">
            ${['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => `<div class="cal-dow">${d}</div>`).join('')}
            ${cells.join('')}
          </div>
        `;
      } else {
        bodyHtml = `
          <div class="time-readout">
            <span class="time-readout-val">${String(h12).padStart(2, '0')}:${String(min).padStart(2, '0')}</span>
            <div class="ampm-pill">
              <button class="ampm-btn ${ap === 'AM' ? 'active' : ''}" data-dt-ap="AM" type="button">AM</button>
              <button class="ampm-btn ${ap === 'PM' ? 'active' : ''}" data-dt-ap="PM" type="button">PM</button>
            </div>
          </div>
          <div class="muted-xs" style="font-weight:700;margin-bottom:5px">HOUR</div>
          <div class="time-grid-6" style="margin-bottom:10px">
            ${[1,2,3,4,5,6,7,8,9,10,11,12].map(h => `<button class="time-chip ${h === h12 ? 'active' : ''}" data-dt-h="${h}" type="button">${h}</button>`).join('')}
          </div>
          <div class="row-between" style="margin-bottom:5px">
            <span class="muted-xs" style="font-weight:700">MINUTE</span>
            <div class="row-gap">
              <button class="btn-ghost btn-sm" id="dtMinDec" type="button" style="min-height:24px;padding:0 8px">-1m</button>
              <button class="btn-ghost btn-sm" id="dtMinInc" type="button" style="min-height:24px;padding:0 8px">+1m</button>
            </div>
          </div>
          <div class="time-grid-6" style="margin-bottom:10px">
            ${minChoices.map(m => `<button class="time-chip ${m === min ? 'active' : ''}" data-dt-m="${m}" type="button">${String(m).padStart(2, '0')}</button>`).join('')}
          </div>
          <div class="chip-row" style="margin-bottom:0">
            ${[['23:59','11:59 PM'],['18:00','6:00 PM'],['12:00','12:00 PM'],['08:00','8:00 AM']].map(([val, lbl]) => `
              <button class="chip" data-dt-pre="${val}" type="button">${lbl}</button>
            `).join('')}
          </div>
        `;
      }

      win.innerHTML = `
        <div class="picker-head">
          <strong style="font-size:14.5px">${escHtml(opts.title || 'Due Date & Time')}</strong>
          <button class="icon-btn" id="dtClose" type="button" style="width:30px;height:30px" aria-label="Close">${iconSvg('close', 15)}</button>
        </div>
        <div class="picker-body">
          <div class="seg-bar cols-2" style="margin-bottom:10px">
            <button class="seg-btn ${tab === 'date' ? 'active' : ''}" data-dttab="date" type="button">${DateUtil.formatShort(selDate)}</button>
            <button class="seg-btn ${tab === 'time' ? 'active' : ''}" data-dttab="time" type="button">${DateUtil.format12h(hhmm)}</button>
          </div>
          ${bodyHtml}
        </div>
        <div class="picker-foot">
          <button class="btn-ghost btn-sm" id="dtClear" type="button">No Due Date</button>
          <button class="btn-primary btn-sm" id="dtApply" type="button">Set Due Date</button>
        </div>
      `;

      win.querySelector('#dtClose').onclick = () => this.closePicker();
      win.querySelectorAll('[data-dttab]').forEach(b => { b.onclick = () => { tab = b.dataset.dttab; draw(); }; });
      win.querySelector('#dtClear').onclick = () => { this.closePicker(); onSelect && onSelect(''); };
      win.querySelector('#dtApply').onclick = () => {
        this.closePicker();
        onSelect && onSelect(`${selDate}T${to24()}:00+08:00`);
      };

      if (tab === 'date') {
        win.querySelector('#dtPrev').onclick = () => { if (calM === 0) { calM = 11; calY--; } else calM--; draw(); };
        win.querySelector('#dtNext').onclick = () => { if (calM === 11) { calM = 0; calY++; } else calM++; draw(); };
        win.querySelectorAll('[data-dt-iso]').forEach(b => {
          b.onclick = () => { selDate = b.dataset.dtIso; draw(); };
        });
      } else {
        win.querySelectorAll('[data-dt-ap]').forEach(b => { b.onclick = () => { ap = b.dataset.dtAp; draw(); }; });
        win.querySelectorAll('[data-dt-h]').forEach(b => { b.onclick = () => { h12 = Number(b.dataset.dtH); draw(); }; });
        win.querySelectorAll('[data-dt-m]').forEach(b => { b.onclick = () => { min = Number(b.dataset.dtM); draw(); }; });
        win.querySelector('#dtMinDec').onclick = () => { min = (min + 59) % 60; draw(); };
        win.querySelector('#dtMinInc').onclick = () => { min = (min + 1) % 60; draw(); };
        win.querySelectorAll('[data-dt-pre]').forEach(b => {
          b.onclick = () => {
            const [ph, pm] = b.dataset.dtPre.split(':').map(Number);
            h12 = ph % 12 || 12; ap = ph >= 12 ? 'PM' : 'AM'; min = pm; draw();
          };
        });
      }
    };

    draw();
    ov.classList.add('open');
    this.pickerOpen = true;
  },

  openSheet(title, html, sheetKey = null) {
    this.closePopover();
    const body = document.getElementById('sheetBody');
    const prevScroll = (this.sheetOpen && sheetKey && this.activeSheetKey === sheetKey) ? body.scrollTop : 0;
    document.getElementById('sheetTitle').textContent = title;
    body.innerHTML = html;
    document.getElementById('sheetOverlay').classList.add('open');
    this.sheetOpen = true;
    this.activeSheetKey = sheetKey;
    if (prevScroll > 0) body.scrollTop = prevScroll;
    return body;
  },
  closeSheet() {
    this.closePopover();
    document.getElementById('sheetOverlay').classList.remove('open');
    this.sheetOpen = false;
    this.activeSheetKey = null;
  },

  openSubView(html, refreshFn = null, viewKey = null, navMode = 'auto') {
    this.closePopover();
    const el = document.getElementById('subView');
    const oldBody = el.querySelector('.sub-body');
    const sameView = Boolean(this.subOpen && viewKey && this.activeSubKey === viewKey);
    const prevScroll = (sameView && oldBody) ? oldBody.scrollTop : 0;

    // Push current view onto subStack when navigating deeper to a different sub-view
    if (this.subOpen && !sameView && navMode !== 'replace' && navMode !== 'pop' && this.activeSubRefresh) {
      const curScroll = oldBody ? oldBody.scrollTop : 0;
      this.subStack.push({ key: this.activeSubKey, refresh: this.activeSubRefresh, scroll: curScroll });
      if (this.subStack.length > 8) this.subStack.shift();
    } else if (!this.subOpen) {
      this.subStack = [];
    }

    const animateClass = (!sameView && this.subOpen)
      ? (navMode === 'pop' ? 'sub-content-anim pop' : 'sub-content-anim')
      : '';
    el.innerHTML = animateClass ? `<div class="${animateClass}">${html}</div>` : html;
    el.classList.add('open');
    this.subOpen = true;
    this.activeSubRefresh = refreshFn;
    this.activeSubKey = viewKey;

    const targetScroll = navMode === 'pop' ? (this._pendingPopScroll || 0) : prevScroll;
    this._pendingPopScroll = 0;
    if (targetScroll > 0) {
      const newBody = el.querySelector('.sub-body');
      if (newBody) newBody.scrollTop = targetScroll;
    }
    return el;
  },
  closeSubView(forceCloseAll = false) {
    this.closePopover();
    if (!forceCloseAll && this.subStack.length > 0) {
      const prev = this.subStack.pop();
      this._pendingPopScroll = prev.scroll || 0;
      if (typeof prev.refresh === 'function') {
        prev.refresh('pop');
        return;
      }
    }
    this.subStack = [];
    document.getElementById('subView').classList.remove('open');
    this.subOpen = false;
    this.activeSubRefresh = null;
    this.activeSubKey = null;
  },

  openEntryModal(html) {
    this.closePopover();
    const el = document.getElementById('entryModal');
    el.innerHTML = html; el.classList.add('open'); this.entryOpen = true; return el;
  },
  closeEntryModal() {
    this.closePopover();
    document.getElementById('entryModal').classList.remove('open'); this.entryOpen = false;
  },

  openCalc(inputEl) {
    this.calcTarget = inputEl;
    this.calcExpr = String(inputEl.value || '').replace(/[^0-9.+\-*/()]/g, '');
    const keys = ['7','8','9','/','4','5','6','*','1','2','3','-','C','0','.','+'];
    const sheet = document.getElementById('calcSheet');
    sheet.innerHTML =
      `<div class="calc-display" id="calcDisp">${escHtml(this.calcExpr || '0')}</div>` +
      `<div class="calc-grid">` +
      keys.map(k => `<button class="calc-key ${'+-*/C'.includes(k) ? 'op' : ''}" data-k="${k}" type="button">${k}</button>`).join('') +
      `<button class="calc-key" data-k="BS" type="button">Del</button>` +
      `<button class="calc-key" data-k="CLOSE" type="button">Close</button>` +
      `<button class="calc-key eq" style="grid-column:span 2" data-k="APPLY" type="button">Apply</button></div>`;
    sheet.onclick = (e) => {
      const b = e.target.closest('.calc-key'); if (!b) return;
      const k = b.dataset.k;
      if (k === 'CLOSE') return this.closeCalc();
      if (k === 'C') this.calcExpr = '';
      else if (k === 'BS') this.calcExpr = this.calcExpr.slice(0, -1);
      else if (k === 'APPLY') {
        try {
          const safe = this.calcExpr.replace(/[^0-9.+\-*/()]/g, '');
          const res = safe ? Function(`"use strict";return (${safe})`)() : 0;
          if (Number.isFinite(res) && this.calcTarget) {
            this.calcTarget.value = String(Math.round(res * 100) / 100);
            this.calcTarget.dispatchEvent(new Event('input', { bubbles: true }));
          }
        } catch {}
        return this.closeCalc();
      } else this.calcExpr += k;
      document.getElementById('calcDisp').textContent = this.calcExpr || '0';
    };
    document.getElementById('calcOverlay').classList.add('open');
    this.calcOpen = true;
  },
  closeCalc() {
    document.getElementById('calcOverlay').classList.remove('open');
    this.calcOpen = false;
  },

  bindAutoCalcObserver() {
    const attach = (root) => {
      root.querySelectorAll('input[data-calc]:not([data-calc-bound])').forEach(inp => {
        inp.setAttribute('data-calc-bound', '1');
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'icon-btn'; btn.setAttribute('aria-label', 'Open calculator');
        btn.innerHTML = iconSvg('calc', 16);
        btn.onclick = () => this.openCalc(inp);
        inp.insertAdjacentElement('afterend', btn);
      });
    };
    new MutationObserver(() => attach(document.body)).observe(document.body, { childList: true, subtree: true });
  },

  toast(msg, showUndo = false) {
    const el = document.getElementById('undoToast');
    document.getElementById('undoMsg').textContent = msg;
    document.getElementById('btnUndo').hidden = !showUndo;
    el.style.transition = '';
    el.style.opacity = '1';
    el.style.transform = 'translate3d(0,0,0)';
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.hideToast(), 4500);
  },
  hideToast() {
    clearTimeout(this.toastTimer);
    const el = document.getElementById('undoToast');
    el.hidden = true;
    el.style.transform = 'translate3d(0,0,0)';
    el.style.opacity = '1';
  },

  bindUndoToastSwipe() {
    const el = document.getElementById('undoToast');
    const undoBtn = document.getElementById('btnUndo');
    undoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      Store.undoLast();
    });

    let sx = 0, sy = 0, startT = 0, active = false, dragged = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('#btnUndo')) return;
      sx = e.clientX; sy = e.clientY; startT = Date.now();
      active = true; dragged = false;
      el.style.transition = 'none';
      if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch {} }
    });
    el.addEventListener('pointermove', (e) => {
      if (!active) return;
      const dx = e.clientX - sx, dy = Math.min(0, e.clientY - sy);
      if (!dragged && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) dragged = true;
      if (dragged) {
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        el.style.opacity = String(Math.max(0.25, 1 - (Math.abs(dx) + Math.abs(dy)) / 200));
      }
    });
    const finish = (e) => {
      if (!active) return;
      active = false;
      el.style.transition = 'transform 0.18s ease, opacity 0.18s ease';
      const dx = e.clientX - sx, dy = e.clientY - sy;
      const dt = Math.max(1, Date.now() - startT);
      const vx = Math.abs(dx) / dt;
      if (dragged && (Math.abs(dx) > 60 || dy < -28 || vx > 0.55)) {
        this.hideToast();
      } else {
        el.style.transform = 'translate3d(0,0,0)';
        el.style.opacity = '1';
      }
    };
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
  },

  bindNavigation() {
    document.getElementById('btnMenu').onclick = () => this.setDrawer(!this.drawerOpen);
    const secBtn = document.getElementById('btnTopSection');
    if (secBtn) secBtn.onclick = () => Modules.openClassSectionHub && Modules.openClassSectionHub();
    document.getElementById('drawerScrim').onclick = () => this.setDrawer(false);
    document.getElementById('btnFab').onclick = () => Modules.onQuickAdd && Modules.onQuickAdd();

    const tip = document.getElementById('peekTooltip');
    document.querySelectorAll('.dock-btn').forEach(btn => {
      let holdTimer = null;
      btn.addEventListener('pointerdown', () => {
        holdTimer = setTimeout(() => { tip.textContent = btn.dataset.label; tip.hidden = false; }, 260);
      });
      const clear = () => { clearTimeout(holdTimer); tip.hidden = true; };
      btn.addEventListener('pointerup', clear);
      btn.addEventListener('pointercancel', clear);
      btn.addEventListener('click', () => this.switchTab(Number(btn.dataset.tab)));
    });

    document.getElementById('btnTermPicker').onclick = (e) => {
      const actives = Store.state.semesters.filter(s => s.status === 'active');
      const items = actives.map(s => ({ id: s.id, label: s.name, active: s.id === Store.state.activeSemesterId }));
      items.push({ sep: true }, { id: '__manage__', label: 'Manage & Archive...' });
      this.openPopover(e.currentTarget, items, (picked) => {
        if (picked.id === '__manage__') return Modules.onOpenSemesterManager && Modules.onOpenSemesterManager();
        Store.state.activeSemesterId = picked.id;
        Store.invalidateAll(); Store.persist(); this.renderActiveTab();
      });
    };

    // Unified 1:1 Finger-Tracking Gesture Engine:
    // - Left-edge swipe (sx <= 40px) slides sidebar smoothly from ANY tab
    // - On Dashboard (tab 0), swiping right from ANYWHERE slides sidebar smoothly
    // - When sidebar is open, swiping left anywhere slides sidebar smoothly closed
    // - Otherwise, horizontal swipes live-peek between tabs
    const shell = document.getElementById('viewportShell');
    const drawer = document.getElementById('drawer');
    const stage = document.getElementById('appStage');
    const scrim = document.getElementById('drawerScrim');
    const vp = document.getElementById('tabViewport');
    const track = document.getElementById('tabTrack');

    let sx = 0, sy = 0, startT = 0, mode = null, startedInHScroll = false, lastProgress = 0;
    let cachedDrawerW = 310, cachedVpW = 390, rafId = 0, pendingDx = 0;

    const flushFrame = () => {
      rafId = 0;
      if (mode === 'drawer-open' || mode === 'drawer-close') {
        const raw = mode === 'drawer-open' ? (pendingDx / cachedDrawerW) : (1 + (pendingDx / cachedDrawerW));
        const clamped = Math.max(0, Math.min(1, raw));
        lastProgress = clamped;
        stage.style.transform = `translate3d(${(clamped * cachedDrawerW).toFixed(1)}px, 0, 0)`;
        drawer.style.transform = `translate3d(${(-18 * (1 - clamped)).toFixed(2)}%, 0, 0)`;
        scrim.style.opacity = clamped.toFixed(3);
      } else if (mode === 'tab') {
        const base = -(this.activeTab * cachedVpW);
        const maxDrag = this.activeTab === 3 && pendingDx < 0 ? pendingDx * 0.25 : pendingDx;
        track.style.transform = `translate3d(${(base + maxDrag).toFixed(1)}px, 0, 0)`;
      }
    };

    const scheduleFrame = (dx) => {
      pendingDx = dx;
      if (!rafId) rafId = requestAnimationFrame(flushFrame);
    };

    shell.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      if (this.sheetOpen || this.entryOpen || this.subOpen || this.calcOpen || this.pickerOpen || this.activePopover) { mode = 'blocked'; return; }
      if (e.target.closest('#undoToast') || e.target.closest('input[type="range"]')) { mode = 'blocked'; return; }
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      startT = Date.now();
      mode = null;
      lastProgress = this.drawerOpen ? 1 : 0;
      cachedDrawerW = drawer.offsetWidth || 310;
      cachedVpW = vp.clientWidth || 390;
      startedInHScroll = Boolean(e.target.closest('[data-hscroll]'));
    }, { passive: true });

    shell.addEventListener('touchmove', (e) => {
      if (mode === 'blocked' || mode === 'v' || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - sx;
      const dy = e.touches[0].clientY - sy;

      if (!mode) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dy) > Math.abs(dx) * 1.15) { mode = 'v'; return; }

        if (this.drawerOpen) {
          if (dx < 0) {
            mode = 'drawer-close';
            [drawer, stage, scrim].forEach(el => el.classList.add('drawer-dragging'));
          } else {
            mode = 'v'; return;
          }
        } else {
          const fromLeftEdge = sx <= 40;
          const fromDashboardRight = this.activeTab === 0 && dx > 0 && !startedInHScroll;
          if ((fromLeftEdge && dx > 0) || fromDashboardRight) {
            mode = 'drawer-open';
            this.syncDrawer(false);
            [drawer, stage, scrim].forEach(el => el.classList.add('drawer-dragging'));
          } else if (!startedInHScroll && e.target.closest('#tabViewport')) {
            mode = 'tab';
            track.classList.add('dragging');
          } else {
            mode = 'v'; return;
          }
        }
      }

      if (mode === 'tab' && this.activeTab === 0 && dx > 0) {
        track.classList.remove('dragging');
        track.style.transform = 'translate3d(0%, 0, 0)';
        mode = 'drawer-open';
        this.syncDrawer(false);
        [drawer, stage, scrim].forEach(el => el.classList.add('drawer-dragging'));
      }
      scheduleFrame(dx);
    }, { passive: true });

    const endTouch = (e) => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (!mode || mode === 'v' || mode === 'blocked') { mode = null; return; }
      const endX = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : sx;
      const dx = endX - sx;
      const dt = Math.max(1, Date.now() - startT);
      const vx = dx / dt;

      if (mode === 'drawer-open') {
        const finalProg = Math.max(0, Math.min(1, dx / cachedDrawerW));
        this.setDrawer(finalProg > 0.28 || vx > 0.35);
      } else if (mode === 'drawer-close') {
        const finalProg = Math.max(0, Math.min(1, 1 + (dx / cachedDrawerW)));
        this.setDrawer(finalProg > 0.72 && vx > -0.35);
      } else if (mode === 'tab') {
        if ((dx < -55 || vx < -0.45) && this.activeTab < 3) this.switchTab(this.activeTab + 1);
        else if ((dx > 55 || vx > 0.45) && this.activeTab > 0) this.switchTab(this.activeTab - 1);
        else this.switchTab(this.activeTab);
      }
      mode = null;
    };

    shell.addEventListener('touchend', endTouch, { passive: true });
    shell.addEventListener('touchcancel', endTouch, { passive: true });
  },

  bindArchiveRestore() {
    document.getElementById('btnRestoreArchived').onclick = () => {
      const sem = Store.activeSemester();
      if (!sem) return;
      Store.mutate(`Restored ${sem.name}`, 'semester', (st) => {
        const target = st.semesters.find(s => s.id === sem.id);
        if (target) { target.status = 'active'; target.archivedAt = null; }
      });
    };
  },

  bindOverlayDismiss() {
    document.getElementById('btnCloseSheet').onclick = () => this.closeSheet();
    document.getElementById('sheetOverlay').addEventListener('click', (e) => {
      if (e.target.id === 'sheetOverlay') this.closeSheet();
    });
    document.getElementById('calcOverlay').addEventListener('click', (e) => {
      if (e.target.id === 'calcOverlay') this.closeCalc();
    });
    document.getElementById('pickerOverlay').addEventListener('click', (e) => {
      if (e.target.id === 'pickerOverlay') this.closePicker();
    });
    document.getElementById('popoverLayer').addEventListener('click', (e) => {
      if (e.target.id === 'popoverLayer') this.closePopover();
    });
    document.addEventListener('scroll', (e) => {
      if (this.activePopover && e.target && !this.activePopover.contains(e.target)) {
        this.closePopover();
      }
    }, true);
  },

  handleBack() {
    if (this.pickerOpen) { this.closePicker(); return true; }
    if (this.calcOpen) { this.closeCalc(); return true; }
    if (this.activePopover) { this.closePopover(); return true; }
    if (this.sheetOpen) { this.closeSheet(); return true; }
    if (this.entryOpen) { this.closeEntryModal(); return true; }
    if (this.subOpen) { this.closeSubView(); return true; }
    if (this.drawerOpen) { this.setDrawer(false); return true; }
    if (this.activeTab !== 0) { this.switchTab(0); return true; }
    return false;
  },

  bindBackStack() {
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.handleBack(); });
    if (window.Capacitor?.Plugins?.App) {
      window.Capacitor.Plugins.App.addListener('backButton', () => {
        if (!this.handleBack()) window.Capacitor.Plugins.App.exitApp();
      });
    }
  }
};
