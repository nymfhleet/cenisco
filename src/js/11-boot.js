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
    `);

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

const SettingsHub = {
  open() {
    UI.setDrawer(false);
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
            <div><strong style="font-size:13px">Dark Mode</strong><div class="muted-xs">Neutral charcoal theme</div></div>
            <button class="toggle ${AppMeta.theme === 'dark' ? 'on' : ''}" id="setThemeTog" type="button"></button>
          </div>
          <div class="switch-row">
            <div><strong style="font-size:13px">Remove Animations</strong><div class="muted-xs">Instant transitions for low-end devices</div></div>
            <button class="toggle ${AppMeta.noAnim ? 'on' : ''}" id="setNoAnimTog" type="button"></button>
          </div>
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

        <div class="section-head"><span class="section-title">Change History (${Store.state.changeHistory.length})</span></div>
        ${Store.state.changeHistory.slice(0, 12).map((h, i) => `
          <div class="card row-between" style="padding:10px 12px;margin-bottom:7px">
            <div style="min-width:0">
              <div class="truncate" style="font-size:12.5px;font-weight:600">${escHtml(h.summary)}</div>
              <div class="muted-xs">${escHtml(h.date)} · ${escHtml(h.section)}</div>
            </div>
            <button class="btn-ghost btn-sm" data-rev-idx="${i}" type="button">Revert</button>
          </div>
        `).join('') || '<div class="card muted">No recent changes logged.</div>'}
      </div>
    `, () => this.open());

    el.querySelector('#btnSetBack').onclick = () => UI.closeSubView();
    el.querySelector('#setThemeTog').onclick = () => { UI.applyTheme(AppMeta.theme === 'dark' ? 'light' : 'dark'); this.open(); };
    el.querySelector('#setNoAnimTog').onclick = () => {
      AppMeta.noAnim = !AppMeta.noAnim; saveMeta();
      document.documentElement.classList.toggle('no-anim', AppMeta.noAnim);
      this.open();
    };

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
        if (!latest || cmp(latest, APP_VERSION) <= 0) {
          statusEl.textContent = `Up to date (v${APP_VERSION}).`;
          return;
        }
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
          const saved = await fsPlugin.writeFile({
            path: `Cenisco/${fileName}`,
            data: json,
            directory: 'DOCUMENTS',
            encoding: 'utf8',
            recursive: true
          });
          UI.toast(`Saved to Documents/Cenisco/${fileName}`, false);
          if (sharePlugin && saved?.uri) {
            sharePlugin.share({ title: 'Cenisco Backup', url: saved.uri }).catch(() => {});
          }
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

    el.querySelectorAll('[data-rev-idx]').forEach(b => {
      b.onclick = () => {
        const entry = Store.state.changeHistory[Number(b.dataset.revIdx)];
        if (entry?.snapshot) { Store.revertToSnapshot(entry.snapshot, entry.summary); }
      };
    });
  }
};

// Push-Slide Sidebar Drawer — Sized & Structured to Match Reference Screenshot
let drawerPrefsOpen = false;
Modules.drawerRenderer = (container) => {
  const sem = Store.activeSemester();
  const gwa = AcademicMath.computeSemesterGwa(Store.state.activeSemesterId);
  const pendingCount = Store.scoped('tasks').filter(t => !t.completed).length;
  const pendingFixes = Store.scoped('suggestions').filter(s => s.status === 'pending').length;
  const courses = Store.scoped('courses');

  container.innerHTML = `
    <div class="drawer-title">Quick Access</div>

    <button class="drawer-summary-card" id="drTopCard" type="button">
      <div class="hero-card-bg-art"></div>
      <div style="position:relative;z-index:1">
        <div class="row-between">
          <span class="drawer-summary-kicker">${escHtml(sem?.name || 'CURRENT TERM')}</span>
          <span class="ic" style="color:var(--text-3)">${iconSvg('chevronRight', 16)}</span>
        </div>
        <div class="drawer-summary-val">${gwa.gwa ? `GWA ${gwa.gwa}` : `${pendingCount} Pending`}</div>
        <div class="drawer-summary-sub">${escHtml(Store.state.section.joined ? `${Store.state.section.name} · ${courses.length} Courses` : `${courses.length} Courses · ${gwa.totalUnits} Units`)}</div>
      </div>
    </button>

    <div class="drawer-subhead">Your shortcuts</div>
    <div class="drawer-shortcuts">
      <button class="drawer-tile" id="drFocus" type="button">
        <span class="ic" style="color:var(--teal-text)">${iconSvg('timer', 22)}</span>
        <span>Focus</span>
      </button>
      <button class="drawer-tile" id="drImport" type="button">
        <span class="ic" style="color:var(--orange)">${iconSvg('camera', 22)}</span>
        <span>Import</span>
      </button>
      <button class="drawer-tile" id="drPaste" type="button">
        <span class="ic" style="color:var(--cyan)">${iconSvg('paste', 22)}</span>
        <span>Smart Paste</span>
      </button>
    </div>

    <button class="drawer-row" id="drSection" type="button">
      <span class="row-gap">${iconSvg('users', 20)}<span>Section &amp; Roster</span></span>
      ${pendingFixes ? `<span class="badge amber">${pendingFixes}</span>` : `<span class="badge">${Store.state.section.joined ? escHtml(Store.state.section.name) : 'Host'}</span>`}
    </button>
    <button class="drawer-row" id="drGroups" type="button">
      <span class="row-gap">${iconSvg('shuffle', 20)}<span>Groupings</span></span>
      <span class="badge">${Store.scoped('groupingRuns').length}</span>
    </button>

    <div class="drawer-section-label">COURSES (${courses.length})</div>
    ${courses.length ? courses.map(c => {
      const st = AcademicMath.computeCourseStanding(c);
      return `<button class="drawer-row" data-dr-crs="${c.id}" type="button" style="padding:11px 10px">
        <span class="row-gap" style="min-width:0">
          <span class="dot" style="width:10px;height:10px;background:${escHtml(c.accentColor)}"></span>
          <span class="truncate" style="font-size:15.5px">${escHtml(c.code)}</span>
        </span>
        <span class="muted" style="font-size:13.5px;font-weight:700;color:var(--text)">${st && st.phGrade != null ? st.phGrade.toFixed(2) : '—'}</span>
      </button>`;
    }).join('') : '<div class="muted" style="padding:6px 10px;font-size:13.5px">No courses enrolled yet</div>'}

    <div class="drawer-divider"></div>

    <button class="drawer-row" id="drSync" type="button">
      <span class="row-gap">${iconSvg('sync', 20)}<span>External Sync (.ics)</span></span>
      ${iconSvg('chevronRight', 16)}
    </button>
    <button class="drawer-row" id="drSemesters" type="button">
      <span class="row-gap">${iconSvg('archive', 20)}<span>Manage Semesters</span></span>
      ${iconSvg('chevronRight', 16)}
    </button>
    <button class="drawer-row" id="drPrefToggle" type="button">
      <span class="row-gap">${iconSvg('sliders', 20)}<span>Settings &amp; tools</span></span>
      ${iconSvg(drawerPrefsOpen ? 'chevronDown' : 'chevronRight', 16)}
    </button>
    ${drawerPrefsOpen ? `
      <div class="drawer-indent">
        <button class="drawer-row" id="drTheme" type="button">
          <span>Theme</span>
          <span class="badge">${AppMeta.theme}</span>
        </button>
        <button class="drawer-row" id="drSettings" type="button">
          <span>Settings, Updates &amp; Backup</span>
          ${iconSvg('chevronRight', 15)}
        </button>
      </div>
    ` : ''}
  `;

  container.querySelector('#drTopCard').onclick = () => { UI.setDrawer(false); UI.switchTab(0); };
  container.querySelector('#drFocus').onclick = () => FocusTimer.open();
  container.querySelector('#drImport').onclick = () => ScheduleImporter.open();
  container.querySelector('#drPaste').onclick = () => SyncHub.open('paste');
  container.querySelector('#drGroups').onclick = () => GroupingsTool.open();
  container.querySelector('#drSection').onclick = () => SectionHub.open();
  container.querySelector('#drSync').onclick = () => SyncHub.open('hub');
  container.querySelector('#drSemesters').onclick = () => SemesterManager.open();
  container.querySelectorAll('[data-dr-crs]').forEach(b => {
    b.onclick = () => { UI.setDrawer(false); CoursesView.openCourseDetail(b.dataset.drCrs); };
  });
  container.querySelector('#drPrefToggle').onclick = () => { drawerPrefsOpen = !drawerPrefsOpen; Modules.drawerRenderer(container); };
  const drTheme = container.querySelector('#drTheme');
  if (drTheme) drTheme.onclick = () => {
    UI.applyTheme(AppMeta.theme === 'dark' ? 'light' : 'dark');
    Modules.drawerRenderer(container);
  };
  const drSet = container.querySelector('#drSettings');
  if (drSet) drSet.onclick = () => SettingsHub.open();
};

Modules.onQuickAdd = () => {
  if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
  const body = UI.openSheet('Quick Add', `
    <div class="qa-grid">
      <button class="qa-tile" id="qaTask" type="button">
        <span class="qa-icon" style="background:var(--teal-soft);color:var(--teal-text)">${iconSvg('tasks', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">New Task</strong><span class="muted-xs">Activity or project</span></div>
      </button>
      <button class="qa-tile" id="qaPaste" type="button">
        <span class="qa-icon" style="background:rgba(6,182,212,0.16);color:var(--cyan)">${iconSvg('paste', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">Smart Paste</strong><span class="muted-xs">Single or multi-task</span></div>
      </button>
      <button class="qa-tile" id="qaImport" type="button">
        <span class="qa-icon" style="background:rgba(249,115,22,0.16);color:var(--orange)">${iconSvg('camera', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">Import Schedule</strong><span class="muted-xs">Photo, file, or text</span></div>
      </button>
      <button class="qa-tile" id="qaCourse" type="button">
        <span class="qa-icon" style="background:rgba(168,85,247,0.16);color:var(--purple)">${iconSvg('courses', 20)}</span>
        <div><strong style="display:block;font-size:13.5px">New Course</strong><span class="muted-xs">Subject &amp; criteria %</span></div>
      </button>
    </div>
    <button class="btn-ghost" id="qaClass" style="width:100%;margin-top:10px" type="button">${iconSvg('calendar', 15)} Add Single Class Session</button>
  `);
  body.querySelector('#qaTask').onclick = () => { UI.closeSheet(); TasksView.openForm(null); };
  body.querySelector('#qaPaste').onclick = () => { UI.closeSheet(); SyncHub.open('paste'); };
  body.querySelector('#qaImport').onclick = () => { UI.closeSheet(); ScheduleImporter.open(); };
  body.querySelector('#qaCourse').onclick = () => { UI.closeSheet(); CoursesView.openCourseForm(null); };
  body.querySelector('#qaClass').onclick = () => { UI.closeSheet(); ScheduleView.openSessionForm(null); };
};

Modules.openFocusTimer = () => FocusTimer.open();
Modules.openSettingsHub = () => SettingsHub.open();

let lastPhtDay = getPhtParts().isoDate;
function checkPhtRollover() {
  const nowDay = getPhtParts().isoDate;
  if (nowDay !== lastPhtDay) {
    lastPhtDay = nowDay;
    Store.invalidateAll();
    UI.renderActiveTab();
  }
}

window.addEventListener('focus', checkPhtRollover);
window.addEventListener('pageshow', checkPhtRollover);
setInterval(checkPhtRollover, 60000);

Store.load();
UI.init();
