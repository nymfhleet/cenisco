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
  entryOpen: false,
  sheetOpen: false,
  activeSheetKey: null,
  calcOpen: false,
  calcTarget: null,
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
    const rect = anchorEl.getBoundingClientRect();

    const menu = document.createElement('div');
    menu.className = 'cselect-menu';
    menu.innerHTML = items.map((it, i) => {
      if (it.sep) return '<div class="cselect-sep"></div>';
      return `<button class="cselect-opt ${it.active ? 'active' : ''}" data-idx="${i}" type="button">` +
        `<span>${escHtml(it.label)}</span>` +
        `${it.active ? iconSvg('check', 15) : ''}</button>`;
    }).join('');
    layer.appendChild(menu);

    const mRect = menu.getBoundingClientRect();
    const spaceBelow = shellRect.bottom - rect.bottom;
    const top = spaceBelow < mRect.height + 16
      ? Math.max(12, rect.top - shellRect.top - mRect.height - 6)
      : (rect.bottom - shellRect.top + 6);
    const left = Math.min(shellRect.width - mRect.width - 12, Math.max(12, rect.left - shellRect.left));
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;

    menu.addEventListener('click', (e) => {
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
    if (this.activePopover) {
      this.activePopover.remove();
      this.activePopover = null;
    }
    this.activePopoverAnchor = null;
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

  openSubView(html, refreshFn = null, viewKey = null) {
    this.closePopover();
    const el = document.getElementById('subView');
    const oldBody = el.querySelector('.sub-body');
    const prevScroll = (this.subOpen && viewKey && this.activeSubKey === viewKey && oldBody) ? oldBody.scrollTop : 0;
    el.innerHTML = html;
    el.classList.add('open');
    this.subOpen = true;
    this.activeSubRefresh = refreshFn;
    this.activeSubKey = viewKey;
    if (prevScroll > 0) {
      const newBody = el.querySelector('.sub-body');
      if (newBody) newBody.scrollTop = prevScroll;
    }
    return el;
  },
  closeSubView() {
    this.closePopover();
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
      if (this.sheetOpen || this.entryOpen || this.subOpen || this.calcOpen) { mode = 'blocked'; return; }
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
    document.addEventListener('pointerdown', (e) => {
      if (!this.activePopover) return;
      if (e.target.closest('.cselect-menu')) return;
      if (this.activePopoverAnchor && this.activePopoverAnchor.contains(e.target)) return;
      this.closePopover();
    });
    document.addEventListener('scroll', (e) => {
      if (this.activePopover && e.target && !this.activePopover.contains(e.target)) {
        this.closePopover();
      }
    }, true);
  },

  handleBack() {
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
