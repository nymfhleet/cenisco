const FocusTimer = {
  seconds: 25 * 60,
  running: false,
  interval: null,
  boundTaskId: '',

  open() {
    UI.setDrawer(false);
    this.render();
  },

  fmt(s) {
    const m = Math.floor(s / 60), r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  },

  render() {
    const pending = Store.scoped('tasks').filter(t => !t.completed);
    const bound = pending.find(t => t.id === this.boundTaskId);
    const body = UI.openSheet('Focus Timer', `
      <div class="field">
        <label>Linked Activity</label>
        <button class="cselect-trigger" id="ftTask" type="button"><span class="truncate">${escHtml(bound ? bound.title : 'General Study Session')}</span>${iconSvg('chevronDown', 14)}</button>
      </div>
      <div style="text-align:center;padding:18px 0">
        <div id="ftClock" style="font-size:46px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:0.02em">${this.fmt(this.seconds)}</div>
        <div class="row-gap" style="justify-content:center;margin-top:10px">
          ${[15, 25, 45, 60].map(m => `<button class="chip ${this.seconds === m * 60 ? 'active' : ''}" data-ftmin="${m}" type="button">${m}m</button>`).join('')}
        </div>
      </div>
      <div class="grid-2">
        <button class="btn-primary" id="ftToggle" type="button">${this.running ? 'Pause' : 'Start Focus'}</button>
        <button class="btn-ghost" id="ftReset" type="button">Reset</button>
      </div>
    `, 'focus_timer');

    body.querySelector('#ftTask').onclick = (e) => {
      const items = [{ id: '', label: 'General Study Session', active: !this.boundTaskId }]
        .concat(pending.map(t => ({ id: t.id, label: t.title, active: t.id === this.boundTaskId })));
      UI.openPopover(e.currentTarget, items, (p) => { this.boundTaskId = p.id; this.render(); });
    };
    body.querySelectorAll('[data-ftmin]').forEach(b => {
      b.onclick = () => { this.stop(); this.seconds = Number(b.dataset.ftmin) * 60; this.render(); };
    });
    body.querySelector('#ftToggle').onclick = () => {
      if (this.running) this.stop();
      else {
        this.running = true;
        this.interval = setInterval(() => {
          if (this.seconds > 0) this.seconds--;
          else { this.stop(); UI.toast('Focus session complete!', false); }
          const clk = document.getElementById('ftClock');
          if (clk) clk.textContent = this.fmt(this.seconds);
        }, 1000);
      }
      this.render();
    };
    body.querySelector('#ftReset').onclick = () => { this.stop(); this.seconds = 25 * 60; this.render(); };
  },

  stop() {
    this.running = false;
    if (this.interval) { clearInterval(this.interval); this.interval = null; }
  }
};

// Dedicated Change History Sub-View (separated cleanly from Settings & Backup)
const ChangeHistoryView = {
  filterSection: 'all',

  open(navMode = 'auto') {
    UI.setDrawer(false);
    const list = Store.state.changeHistory || [];
    const sections = ['all', 'courses', 'schedule', 'tasks', 'section', 'semester', 'sync'];
    const filtered = this.filterSection === 'all' ? list : list.filter(h => h.section === this.filterSection);
    const grouped = {};
    filtered.forEach((h) => {
      const d = h.date || getPhtParts().isoDate;
      if (!grouped[d]) grouped[d] = [];
      grouped[d].push(h);
    });
    const dates = Object.keys(grouped).sort((a, b) => b.localeCompare(a));

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnChBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Change History</strong>
        <span class="badge">${filtered.length}</span>
      </div>
      <div class="sub-body">
        <div class="chip-row" data-hscroll="1">
          ${sections.map(s => `<button class="chip ${this.filterSection === s ? 'active' : ''}" data-chf="${s}" type="button">${s === 'all' ? 'All' : s.charAt(0).toUpperCase() + s.slice(1)}</button>`).join('')}
        </div>
        ${dates.length ? dates.map(d => `
          <div class="section-head"><span class="section-title">${DateUtil.shortDay(d)}, ${DateUtil.formatShort(d)} (${d})</span></div>
          ${grouped[d].map(h => `
            <div class="card row-between" style="padding:10px 12px;margin-bottom:7px">
              <div style="min-width:0">
                <div class="truncate" style="font-size:13px;font-weight:600">${escHtml(h.summary)}</div>
                <div class="muted-xs">${escHtml(h.section)} · ${h.at ? h.at.slice(11, 16) : ''}</div>
              </div>
              <button class="btn-ghost btn-sm" data-ch-rev="${h.id}" type="button">Revert</button>
            </div>
          `).join('')}
        `).join('') : '<div class="card muted">No recorded changes for this filter yet.</div>'}
      </div>
    `, (m) => this.open(m || 'replace'), 'change_history', navMode);

    el.querySelector('#btnChBack').onclick = () => UI.closeSubView();
    el.querySelectorAll('[data-chf]').forEach(b => { b.onclick = () => { this.filterSection = b.dataset.chf; this.open(); }; });
    el.querySelectorAll('[data-ch-rev]').forEach(b => {
      b.onclick = () => {
        const entry = (Store.state.changeHistory || []).find(h => h.id === b.dataset.chRev);
        if (entry?.snapshot) Store.revertToSnapshot(entry.snapshot, entry.summary);
      };
    });
  }
};

const SettingsHub = {
  open(navMode = 'auto') {
    UI.setDrawer(false);
    const sec = Store.state.section;
    const syncHrs = Number(sec.syncIntervalHours ?? 6);
    const dummyAccounts = [
      { id: 'mem_admin', name: 'Van Bajao', role: 'section_admin', beadleCourseId: null, desc: 'Section Admin · Full control' },
      { id: 'mem_prof', name: 'Prof. John Dustin Santos', role: 'professor', beadleCourseId: 'mc_comp007', desc: 'Professor · Locks official tasks' },
      { id: 'mem_beadle', name: 'Kurt Mendoza', role: 'subject_beadle', beadleCourseId: 'mc_comp006', desc: 'Subject Beadle · COMP 006' },
      { id: 'mem_student', name: 'Sophia Villanueva', role: 'student', beadleCourseId: null, desc: 'Synced Student · Tests local locks' }
    ];

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnSetBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Settings &amp; Backup</strong>
        <span class="muted-xs">v${escHtml(APP_VERSION)}</span>
      </div>
      <div class="sub-body">
        <div class="hero-card" style="padding:14px">
          <div class="hero-card-bg-art"></div>
          <div class="row-gap" style="position:relative;z-index:1">
            <img src="${BRAND_ICON_URI}" width="44" height="44" alt="Cenisco" style="border-radius:12px" />
            <div>
              <strong style="font-size:16px">${APP_NAME}</strong>
              <div class="muted-xs">Centralized Iskolar · Build ${APP_VERSION} (${APP_VERSION_CODE})</div>
              <div class="muted-xs">Android Mobile App · 100% Offline-First</div>
            </div>
          </div>
        </div>

        <div class="card" style="padding:6px 13px">
          <div class="switch-row">
            <div class="row-gap">
              <span class="ic" style="color:var(--teal-text)">${iconSvg(AppMeta.theme === 'dark' ? 'moon' : 'sun', 18)}</span>
              <div><strong style="font-size:13px">${AppMeta.theme === 'dark' ? 'Dark Mode' : 'Light Mode'}</strong><div class="muted-xs">Switch appearance theme</div></div>
            </div>
            <button class="toggle ${AppMeta.theme === 'dark' ? 'on' : ''}" id="setThemeTog" type="button"></button>
          </div>
          <div class="switch-row">
            <div><strong style="font-size:13px">Remove Animations</strong><div class="muted-xs">Instant transitions for low-end devices</div></div>
            <button class="toggle ${AppMeta.noAnim ? 'on' : ''}" id="setNoAnimTog" type="button"></button>
          </div>
          <div class="switch-row">
            <div><strong style="font-size:13px">Section Auto-Sync Cycle</strong><div class="muted-xs">Bypassed instantly on announcements</div></div>
            <button class="cselect-trigger" id="setSyncCycle" type="button" style="width:auto;min-height:34px;padding:4px 10px;font-size:12px">
              <span>${SectionSync.formatCycleLabel(syncHrs)}</span>${iconSvg('chevronDown', 13)}
            </button>
          </div>
        </div>

        <div class="section-head"><span class="section-title">History</span></div>
        <div class="card" style="padding:12px">
          <div class="row-between">
            <div>
              <strong style="font-size:13.5px">Change History</strong>
              <div class="muted-xs">${(Store.state.changeHistory || []).length} recorded local changes · Revert anytime</div>
            </div>
            <button class="btn-ghost btn-sm" id="btnOpenHistory" type="button">${iconSvg('history', 14)} Open</button>
          </div>
        </div>

        <div class="section-head"><span class="section-title">Experiment · Dummy Account Records</span></div>
        <div class="card" style="padding:13px;${AppMeta.dummyMode ? 'border-color:rgba(168,85,247,0.45)' : ''}">
          ${AppMeta.dummyMode ? `
            <div class="row-between" style="margin-bottom:8px">
              <strong style="font-size:13.5px;color:var(--purple)">Dummy Sandbox Active</strong>
              <span class="badge purple">Real Data Backed Up</span>
            </div>
            <div class="muted-xs" style="margin-bottom:10px">Switch between dummy accounts below to test role permissions, announcements, local override locking, and grade graphs:</div>
            ${dummyAccounts.map(acc => {
              const isCur = Store.state.section.currentUserId === acc.id;
              return `<button class="card row-between" data-dummy-acc="${acc.id}" type="button" style="width:100%;text-align:left;padding:9px 11px;margin-bottom:6px;background:var(--elev);${isCur ? 'border-color:var(--teal-bright)' : ''}">
                <div style="min-width:0">
                  <strong style="font-size:12.5px" class="truncate">${escHtml(acc.name)}</strong>
                  <div class="muted-xs">${escHtml(acc.desc)}</div>
                </div>
                ${isCur ? '<span class="badge teal">Active</span>' : '<span class="muted-xs">Switch</span>'}
              </button>`;
            }).join('')}
            <div class="grid-2" style="margin-top:8px">
              <button class="btn-ghost btn-sm" id="btnResetDummy" type="button">Reset Dummy</button>
              <button class="btn-danger btn-sm" id="btnExitDummy" type="button">Exit &amp; Restore Real</button>
            </div>
          ` : `
            <div class="muted" style="margin-bottom:10px">Load a populated sample BSIT 2-2 workspace with multi-role dummy accounts to experiment safely. Your real personal data is automatically backed up and restored on exit.</div>
            <button class="btn-primary btn-sm" id="btnEnterDummy" style="width:100%" type="button">${iconSvg('flask', 14)} Load Dummy Account Records</button>
          `}
        </div>

        <div class="section-head"><span class="section-title">App Updates (Android OTA)</span></div>
        <div class="card" style="padding:13px">
          <div class="row-between" style="margin-bottom:6px">
            <strong style="font-size:13px">GitHub Releases</strong>
            <span class="badge teal">${escHtml(DEFAULT_OTA_REPO)}</span>
          </div>
          <div id="otaStatus" class="muted-xs" style="margin-bottom:10px">Installed: v${escHtml(APP_VERSION)} (${APP_VERSION_CODE})</div>
          <div id="otaProgWrap" hidden style="margin-bottom:10px"><div class="prog-track"><div class="prog-fill" id="otaProgFill" style="width:0%"></div></div></div>
          <button class="btn-primary btn-sm" id="btnCheckOta" style="width:100%" type="button">${iconSvg('sync', 14)} Check for Update</button>
        </div>

        <div class="section-head"><span class="section-title">Portable JSON Backup</span></div>
        <div class="card" style="padding:12px">
          <div class="grid-2">
            <button class="btn-ghost btn-sm" id="btnExpJson" type="button">${iconSvg('download', 14)} Export JSON</button>
            <button class="btn-ghost btn-sm" id="btnImpJson" type="button">${iconSvg('upload', 14)} Import JSON</button>
          </div>
        </div>

        <div class="section-head"><span class="section-title">Danger Zone · Data Reset</span></div>
        <div class="card" style="padding:12px;border-color:rgba(239,68,68,0.32)">
          <div class="muted" style="margin-bottom:10px">Wipe the current semester or delete and reset all saved app data back to a clean slate.</div>
          <button class="btn-danger btn-sm" id="btnResetData" style="width:100%" type="button">${iconSvg('trash', 14)} Delete &amp; Reset Current Data</button>
        </div>
      </div>
    `, (m) => this.open(m || 'replace'), 'settings_hub', navMode);

    el.querySelector('#btnSetBack').onclick = () => UI.closeSubView();
    el.querySelector('#setThemeTog').onclick = () => { UI.applyTheme(AppMeta.theme === 'dark' ? 'light' : 'dark'); this.open(); };
    el.querySelector('#setNoAnimTog').onclick = () => {
      AppMeta.noAnim = !AppMeta.noAnim; saveMeta();
      document.documentElement.classList.toggle('no-anim', AppMeta.noAnim);
      this.open();
    };
    el.querySelector('#setSyncCycle').onclick = (e) => {
      const opts = [
        { id: 1, label: 'Every 1 hour' }, { id: 3, label: 'Every 3 hours' },
        { id: 6, label: 'Every 6 hours (Default)' }, { id: 12, label: 'Every 12 hours' },
        { id: 24, label: 'Every 24 hours' }, { id: 0, label: 'Manual Only' }
      ].map(o => ({ ...o, active: o.id === syncHrs }));
      UI.openPopover(e.currentTarget, opts, (p) => {
        Store.mutate(`Section sync cycle set to ${SectionSync.formatCycleLabel(p.id)}`, 'section', (st) => {
          st.section.syncIntervalHours = p.id;
        });
        this.open();
      });
    };

    el.querySelector('#btnOpenHistory').onclick = () => ChangeHistoryView.open();

    const enterDum = el.querySelector('#btnEnterDummy');
    if (enterDum) enterDum.onclick = () => {
      Store.enterDummyMode();
      this.open();
      UI.toast('Loaded Dummy Account Records (real data safely backed up)', false);
    };
    const rstDum = el.querySelector('#btnResetDummy');
    if (rstDum) rstDum.onclick = () => { Store.resetDummyMode(); this.open(); UI.toast('Reset dummy records', false); };
    const exitDum = el.querySelector('#btnExitDummy');
    if (exitDum) exitDum.onclick = () => { Store.exitDummyMode(); this.open(); UI.toast('Restored your real data', false); };

    el.querySelectorAll('[data-dummy-acc]').forEach(b => {
      b.onclick = () => {
        const acc = dummyAccounts.find(a => a.id === b.dataset.dummyAcc);
        if (!acc) return;
        Store.state.section.currentUserId = acc.id;
        Store.state.section.activeRole = acc.role;
        Store.state.section.beadleCourseId = acc.beadleCourseId;
        Store.invalidateAll(); Store.persist();
        UI.renderActiveTab();
        this.open();
        UI.toast(`Switched dummy account: ${acc.name}`, false);
      };
    });

    el.querySelector('#btnCheckOta').onclick = async () => {
      const repo = DEFAULT_OTA_REPO;
      const statusEl = el.querySelector('#otaStatus');
      const updater = window.Capacitor?.Plugins?.CeniscoUpdater;
      if (!updater) { statusEl.textContent = 'OTA installer runs inside the installed Android APK.'; return; }
      statusEl.textContent = `Checking ${repo}...`;
      try {
        const res = await updater.checkForUpdate({ repo, token: '' });
        const latest = String(res.version || '').trim();
        const cmp = (a, b) => {
          const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
          for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
          return 0;
        };
        if (!latest || cmp(latest, APP_VERSION) <= 0) { statusEl.textContent = `Up to date (v${APP_VERSION}).`; return; }
        if (!res.apkUrl) { statusEl.textContent = `Found v${latest}, but no APK asset attached.`; return; }
        statusEl.textContent = `Downloading v${latest}...`;
        const pWrap = el.querySelector('#otaProgWrap');
        const pFill = el.querySelector('#otaProgFill');
        pWrap.hidden = false;
        updater.addListener('downloadProgress', (ev) => {
          const pct = Math.max(0, Math.min(100, Number(ev.progress || 0)));
          pFill.style.width = `${pct}%`;
          statusEl.textContent = `Downloading v${latest} (${pct}%)...`;
        });
        const inst = await updater.downloadAndInstall({ apkUrl: res.apkUrl, fileName: `cenisco-v${latest}.apk`, token: '' });
        statusEl.textContent = inst.status === 'permission_required'
          ? 'Allow "Install unknown apps" in Android Settings — installer will auto-resume.'
          : `Launching Android installer for v${latest}...`;
      } catch (err) {
        statusEl.textContent = err?.message || 'Update check failed.';
      }
    };

    el.querySelector('#btnExpJson').onclick = async () => {
      const json = Store.exportBackupJson();
      const fileName = `cenisco-backup-${getPhtParts().isoDate}.json`;
      const fsPlugin = window.Capacitor?.Plugins?.Filesystem;
      const sharePlugin = window.Capacitor?.Plugins?.Share;
      if (fsPlugin) {
        try {
          const saved = await fsPlugin.writeFile({ path: `Cenisco/${fileName}`, data: json, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true });
          UI.toast(`Saved to Documents/Cenisco/${fileName}`, false);
          if (sharePlugin && saved?.uri) sharePlugin.share({ title: 'Cenisco Backup', url: saved.uri }).catch(() => {});
          return;
        } catch {}
      }
      navigator.clipboard?.writeText(json).catch(() => {});
      UI.toast('Copied JSON backup to clipboard', false);
    };

    el.querySelector('#btnImpJson').onclick = () => {
      const body = UI.openSheet('Import Backup JSON', `
        <p class="muted" style="margin-top:0">Paste your Cenisco backup JSON below. This will overwrite your local data after schema validation.</p>
        <textarea class="textarea" id="impArea" rows="6" placeholder='{"app":"cenisco",...}'></textarea>
        <button class="btn-danger" id="btnApplyImp" style="width:100%;margin-top:10px" type="button">Validate &amp; Overwrite Data</button>
      `);
      body.querySelector('#btnApplyImp').onclick = () => {
        try {
          Store.importBackupJson(body.querySelector('#impArea').value);
          UI.closeSheet(); this.open(); UI.toast('Backup restored successfully', false);
        } catch (err) { UI.toast(err.message || 'Invalid JSON', false); }
      };
    };

    el.querySelector('#btnResetData').onclick = () => {
      const semName = Store.activeSemester()?.name || 'Current Term';
      const body = UI.openSheet('Delete & Reset Data?', `
        <p class="muted" style="margin-top:0">Choose what you want to delete. Tip: export a JSON backup first if you want a copy.</p>
        <div class="field">
          <button class="btn-ghost" id="btnClearCurSem" style="width:100%" type="button">${iconSvg('trash', 14)} Clear "${escHtml(semName)}" Only</button>
        </div>
        <button class="btn-danger" id="btnFactoryReset" style="width:100%" type="button">${iconSvg('alert', 14)} Delete &amp; Reset All App Data</button>
      `);
      body.querySelector('#btnClearCurSem').onclick = () => {
        Store.clearCurrentSemesterData();
        UI.closeSheet(); this.open();
      };
      body.querySelector('#btnFactoryReset').onclick = () => {
        Store.resetAllData();
        UI.closeSheet(); UI.closeSubView(true);
        UI.switchTab(0, true);
        UI.toast('All data deleted and reset', false);
      };
    };
  }
};

// Push-Slide Sidebar Drawer — Shortcuts (New Task / New Schedule / Input Score) + Expandable Sections (Chevrons ONLY on expandable groups)
const drawerGroups = {
  views: true,
  tools: false,
  section: true,
  courses: true,
  settings: false
};

Modules.drawerRenderer = (container) => {
  const sem = Store.activeSemester();
  const gwa = AcademicMath.computeSemesterGwa(Store.state.activeSemesterId);
  const pendingCount = Store.scoped('tasks').filter(t => !t.completed).length;
  const pendingFixes = Store.scoped('suggestions').filter(s => s.status === 'pending').length;
  const courses = Store.scoped('courses');
  const sec = Store.state.section;

  container.innerHTML = `
    <div class="drawer-title">Quick Access</div>

    <button class="drawer-summary-card" id="drTopCard" type="button">
      <div class="hero-card-bg-art"></div>
      <div style="position:relative;z-index:1">
        <div class="drawer-summary-kicker">${escHtml(sem?.name || 'CURRENT TERM')}</div>
        <div class="drawer-summary-val">${gwa.gwa ? `GWA ${gwa.gwa}` : `${pendingCount} Pending`}</div>
        <div class="drawer-summary-sub">${escHtml(sec.joined ? `${sec.name} · ${courses.length} Courses` : `${courses.length} Courses · ${gwa.totalUnits} Units`)}</div>
      </div>
    </button>

    <div class="drawer-subhead">Your shortcuts</div>
    <div class="drawer-shortcuts">
      <button class="drawer-tile" id="drNewTask" type="button">
        <span class="ic" style="color:var(--teal-text)">${iconSvg('tasks', 22)}</span>
        <span>New Task</span>
      </button>
      <button class="drawer-tile" id="drNewSched" type="button">
        <span class="ic" style="color:var(--orange)">${iconSvg('calendarPlus', 22)}</span>
        <span>New Schedule</span>
      </button>
      <button class="drawer-tile" id="drNewGrade" type="button">
        <span class="ic" style="color:var(--cyan)">${iconSvg('award', 22)}</span>
        <span>Input Score</span>
      </button>
    </div>

    <button class="drawer-group-btn" data-dg="views" type="button">
      <span class="row-gap">${iconSvg('layers', 20)}<span>Tabs &amp; Views</span></span>
      ${iconSvg(drawerGroups.views ? 'chevronDown' : 'chevronRight', 16)}
    </button>
    ${drawerGroups.views ? `
      <div class="drawer-indent">
        <button class="drawer-row" data-dr-tab="0" type="button"><span class="row-gap">${iconSvg('home', 18)}<span>Dashboard</span></span></button>
        <button class="drawer-row" data-dr-tab="1" type="button"><span class="row-gap">${iconSvg('calendar', 18)}<span>Schedule</span></span></button>
        <button class="drawer-row" data-dr-tab="2" type="button"><span class="row-gap">${iconSvg('list', 18)}<span>Tasks</span></span><span class="badge">${pendingCount}</span></button>
        <button class="drawer-row" data-dr-tab="3" type="button"><span class="row-gap">${iconSvg('courses', 18)}<span>Courses</span></span><span class="badge">${courses.length}</span></button>
        <button class="drawer-row" id="drPerf" type="button"><span class="row-gap">${iconSvg('chart', 18)}<span>Performance &amp; Grades</span></span></button>
      </div>
    ` : ''}

    <button class="drawer-group-btn" data-dg="section" type="button">
      <span class="row-gap">${iconSvg('users', 20)}<span>Section</span></span>
      <span class="row-gap">
        ${pendingFixes ? `<span class="badge amber">${pendingFixes}</span>` : (sec.joined ? `<span class="badge teal">${escHtml(sec.name)}</span>` : '')}
        ${iconSvg(drawerGroups.section ? 'chevronDown' : 'chevronRight', 16)}
      </span>
    </button>
    ${drawerGroups.section ? `
      <div class="drawer-indent">
        <button class="drawer-row" id="drClassSec" type="button"><span class="row-gap">${iconSvg('campus', 18)}<span>Class Sections</span></span></button>
        <button class="drawer-row" id="drSecEnv" type="button"><span class="row-gap">${iconSvg('globe', 18)}<span>Section Environment</span></span></button>
        <button class="drawer-row" id="drSection" type="button"><span class="row-gap">${iconSvg('userCheck', 18)}<span>Section &amp; Roster</span></span></button>
        <button class="drawer-row" id="drSecHist" type="button"><span class="row-gap">${iconSvg('scroll', 18)}<span>Section History</span></span></button>
        <button class="drawer-row" id="drGroups" type="button"><span class="row-gap">${iconSvg('shuffle', 18)}<span>Groupings</span></span><span class="badge">${Store.scoped('groupingRuns').length}</span></button>
      </div>
    ` : ''}

    <button class="drawer-group-btn" data-dg="tools" type="button">
      <span class="row-gap">${iconSvg('wrench', 20)}<span>Academic Tools</span></span>
      ${iconSvg(drawerGroups.tools ? 'chevronDown' : 'chevronRight', 16)}
    </button>
    ${drawerGroups.tools ? `
      <div class="drawer-indent">
        <button class="drawer-row" id="drFocus" type="button"><span class="row-gap">${iconSvg('timer', 18)}<span>Focus Timer</span></span></button>
        <button class="drawer-row" id="drPaste" type="button"><span class="row-gap">${iconSvg('paste', 18)}<span>Smart Paste</span></span></button>
        <button class="drawer-row" id="drImport" type="button"><span class="row-gap">${iconSvg('camera', 18)}<span>Import Schedule</span></span></button>
        <button class="drawer-row" id="drSync" type="button"><span class="row-gap">${iconSvg('sync', 18)}<span>External Sync (.ics)</span></span></button>
        <button class="drawer-row" id="drSemesters" type="button"><span class="row-gap">${iconSvg('archive', 18)}<span>Manage Semesters</span></span></button>
      </div>
    ` : ''}

    <button class="drawer-group-btn" data-dg="courses" type="button">
      <span class="row-gap">${iconSvg('bookOpen', 20)}<span>Courses (${courses.length})</span></span>
      ${iconSvg(drawerGroups.courses ? 'chevronDown' : 'chevronRight', 16)}
    </button>
    ${drawerGroups.courses ? `
      <div class="drawer-indent">
        ${courses.length ? courses.map(c => {
          const st = AcademicMath.computeCourseStanding(c);
          return `<button class="drawer-row" data-dr-crs="${c.id}" type="button">
            <span class="row-gap" style="min-width:0">
              <span class="dot" style="width:10px;height:10px;background:${escHtml(c.accentColor)}"></span>
              <span class="truncate">${escHtml(c.code)}</span>
            </span>
            <span class="muted" style="font-size:13.5px;font-weight:700;color:var(--text)">${st && st.phGrade != null ? st.phGrade.toFixed(2) : '—'}</span>
          </button>`;
        }).join('') : '<div class="muted" style="padding:8px 10px;font-size:13.5px">No courses enrolled yet</div>'}
      </div>
    ` : ''}

    <div class="drawer-divider"></div>

    <button class="drawer-group-btn" data-dg="settings" type="button">
      <span class="row-gap">${iconSvg('sliders', 20)}<span>Settings &amp; tools</span></span>
      ${iconSvg(drawerGroups.settings ? 'chevronDown' : 'chevronRight', 16)}
    </button>
    ${drawerGroups.settings ? `
      <div class="drawer-indent">
        <button class="drawer-row" id="drTheme" type="button"><span class="row-gap">${iconSvg(AppMeta.theme === 'dark' ? 'moon' : 'sun', 18)}<span>${AppMeta.theme === 'dark' ? 'Dark Mode' : 'Light Mode'}</span></span><span class="badge">${AppMeta.theme === 'dark' ? 'Dark' : 'Light'}</span></button>
        <button class="drawer-row" id="drChHist" type="button"><span class="row-gap">${iconSvg('history', 18)}<span>Change History</span></span></button>
        <button class="drawer-row" id="drSettings" type="button"><span class="row-gap">${iconSvg('settings', 18)}<span>Settings, Sync &amp; Backup</span></span></button>
      </div>
    ` : ''}
  `;

  container.querySelector('#drTopCard').onclick = () => { UI.setDrawer(false); UI.closeSubView(true); UI.switchTab(0); };
  container.querySelector('#drNewTask').onclick = () => { UI.setDrawer(false); TasksView.openForm(null); };
  container.querySelector('#drNewSched').onclick = () => { UI.setDrawer(false); ScheduleView.openSessionForm(null); };
  container.querySelector('#drNewGrade').onclick = () => { UI.setDrawer(false); CoursesView.openQuickGrade(); };

  container.querySelectorAll('[data-dg]').forEach(b => {
    b.onclick = () => { drawerGroups[b.dataset.dg] = !drawerGroups[b.dataset.dg]; UI.syncDrawer(true); };
  });
  container.querySelectorAll('[data-dr-tab]').forEach(b => {
    b.onclick = () => { UI.setDrawer(false); UI.closeSubView(true); UI.switchTab(Number(b.dataset.drTab)); };
  });
  const bind = (id, fn) => { const x = container.querySelector(id); if (x) x.onclick = fn; };
  bind('#drPerf', () => { UI.closeSubView(true); CoursesView.openPerformanceView(); });
  bind('#drClassSec', () => { UI.closeSubView(true); ClassSectionHub.open(); });
  bind('#drSecEnv', () => { UI.closeSubView(true); SectionEnvView.open(); });
  bind('#drSection', () => { UI.closeSubView(true); SectionHub.open(); });
  bind('#drSecHist', () => { UI.closeSubView(true); SectionHub.openSectionHistory(); });
  bind('#drGroups', () => { UI.closeSubView(true); GroupingsTool.open(); });
  bind('#drFocus', () => FocusTimer.open());
  bind('#drPaste', () => { UI.closeSubView(true); SyncHub.open('paste'); });
  bind('#drImport', () => { UI.closeSubView(true); ScheduleImporter.open(); });
  bind('#drSync', () => { UI.closeSubView(true); SyncHub.open('hub'); });
  bind('#drSemesters', () => { UI.closeSubView(true); SemesterManager.open(); });
  bind('#drChHist', () => { UI.closeSubView(true); ChangeHistoryView.open(); });
  bind('#drTheme', () => { UI.applyTheme(AppMeta.theme === 'dark' ? 'light' : 'dark'); UI.syncDrawer(true); });
  bind('#drSettings', () => { UI.closeSubView(true); SettingsHub.open(); });
  container.querySelectorAll('[data-dr-crs]').forEach(b => {
    b.onclick = () => { UI.setDrawer(false); UI.closeSubView(true); CoursesView.openCourseDetail(b.dataset.drCrs); };
  });
};

// Manual-First Quick Add ('+') Sheet
Modules.onQuickAdd = () => {
  if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
  const body = UI.openSheet('Quick Add', `
    <div class="qa-grid">
      <button class="qa-tile" id="qaTask" type="button">
        <span class="qa-icon" style="background:var(--teal-soft);color:var(--teal-text)">${iconSvg('tasks', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">New Task</strong><span class="muted-xs">Activity or deadline</span></div>
      </button>
      <button class="qa-tile" id="qaClass" type="button">
        <span class="qa-icon" style="background:rgba(249,115,22,0.16);color:var(--orange)">${iconSvg('calendar', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">New Schedule</strong><span class="muted-xs">Multi-day time slots</span></div>
      </button>
      <button class="qa-tile" id="qaCourse" type="button">
        <span class="qa-icon" style="background:rgba(168,85,247,0.16);color:var(--purple)">${iconSvg('courses', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">New Course</strong><span class="muted-xs">Subject &amp; criteria %</span></div>
      </button>
      <button class="qa-tile" id="qaGrade" type="button">
        <span class="qa-icon" style="background:rgba(6,182,212,0.16);color:var(--cyan)">${iconSvg('award', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">Input Score</strong><span class="muted-xs">Log a score fast</span></div>
      </button>
    </div>
    <button class="btn-ghost" id="qaPaste" style="width:100%;margin-top:10px" type="button">${iconSvg('paste', 15)} Smart Paste Multiple Tasks</button>
  `);
  body.querySelector('#qaTask').onclick = () => { UI.closeSheet(); TasksView.openForm(null); };
  body.querySelector('#qaClass').onclick = () => { UI.closeSheet(); ScheduleView.openSessionForm(null); };
  body.querySelector('#qaCourse').onclick = () => { UI.closeSheet(); CoursesView.openCourseForm(null); };
  body.querySelector('#qaGrade').onclick = () => { UI.closeSheet(); CoursesView.openQuickGrade(); };
  body.querySelector('#qaPaste').onclick = () => { UI.closeSheet(); SyncHub.open('paste'); };
};

Modules.openFocusTimer = () => FocusTimer.open();
Modules.openSettingsHub = () => SettingsHub.open();
Modules.openChangeHistory = () => ChangeHistoryView.open();

let lastPhtDay = getPhtParts().isoDate;
function checkBackgroundLoops() {
  const nowDay = getPhtParts().isoDate;
  if (nowDay !== lastPhtDay) {
    lastPhtDay = nowDay;
    Store.invalidateAll();
    UI.renderActiveTab();
  }
  if (typeof SectionSync !== 'undefined' && SectionSync.isDue()) {
    SectionSync.syncNow({ force: false, silent: true });
  }
}

window.addEventListener('focus', checkBackgroundLoops);
window.addEventListener('pageshow', checkBackgroundLoops);
setInterval(checkBackgroundLoops, 60000);

Store.load();
UI.init();
setTimeout(() => {
  if (typeof SectionSync !== 'undefined' && SectionSync.isDue()) {
    SectionSync.syncNow({ force: false, silent: true });
  }
}, 400);
