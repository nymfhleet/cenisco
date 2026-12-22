const RBAC = {
  role() { return Store.state.section?.activeRole || 'section_admin'; },
  currentRoleLabel() { return (ROLES.find(r => r.id === this.role()) || ROLES[4]).label; },
  currentActorName() {
    const me = Store.state.roster.find(m => m.id === Store.state.section.currentUserId);
    return me ? me.name : 'You';
  },
  can(action, courseId = null) {
    const r = this.role();
    if (action === 'manageSection') return r === 'section_admin';
    if (action === 'assignRoles') return r === 'section_admin' || r === 'professor';
    if (action === 'postAnnouncement') return r === 'section_admin' || r === 'professor' || r === 'subject_beadle';
    if (action === 'manageMasterEnv') return r === 'section_admin' || r === 'professor' || r === 'subject_beadle';
    if (action === 'editCourse' || action === 'groupings' || action === 'approveSuggestion') {
      if (r === 'section_admin' || r === 'professor') return true;
      if (r === 'subject_beadle') {
        if (!courseId) return true;
        const bc = Store.state.section.beadleCourseId;
        if (courseId === bc) return true;
        const c = Store.state.courses.find(x => x.id === courseId);
        return Boolean(c && c.masterId && c.masterId === bc);
      }
      return false;
    }
    return false;
  }
};

const SectionSync = {
  isDue() {
    const sec = Store.state.section;
    if (!sec || !sec.joined || !sec.syncEnabled) return false;
    const hrs = Number(sec.syncIntervalHours ?? 6);
    if (hrs <= 0) return false; // Manual only
    if (!sec.lastSectionSyncAt) return true;
    const elapsedMs = Date.now() - new Date(sec.lastSectionSyncAt).getTime();
    return elapsedMs >= hrs * 3600 * 1000;
  },

  formatCycleLabel(hrs) {
    const n = Number(hrs ?? 6);
    if (n <= 0) return 'Manual Only';
    return `Every ${n}h`;
  },

  // Syncs master courses, sessions, and tasks into student's local workspace without overwriting localLocked items or deleted tombstones
  syncNow(opts = {}) {
    const { force = false, silent = false, fromAnnouncement = false } = opts;
    const sec = Store.state.section;
    if (!sec || !sec.joined || !sec.syncEnabled) return 0;
    if (!force && !this.isDue()) return 0;
    if (Store.isReadOnly()) return 0;

    let changes = 0;
    const semId = Store.state.activeSemesterId;
    const master = Store.state.sectionMaster || createBlankSectionMaster();
    const delC = new Set(sec.deletedMasterIds?.courses || []);
    const delS = new Set(sec.deletedMasterIds?.sessions || []);
    const delT = new Set(sec.deletedMasterIds?.tasks || []);

    const applySync = (st) => {
      const mCourses = (master.courses || []).filter(c => c.semesterId === semId);
      const mSessions = (master.sessions || []).filter(s => s.semesterId === semId);
      const mTasks = (master.tasks || []).filter(t => t.semesterId === semId);

      // 1. Sync Courses (preserve private grading & materials, skip localLocked & deleted)
      const masterToLocalCourse = {};
      for (const mc of mCourses) {
        if (delC.has(mc.id)) continue;
        let local = st.courses.find(c => c.semesterId === semId && c.masterId === mc.id);
        if (!local) {
          local = {
            id: uid('crs'), masterId: mc.id, semesterId: semId, scope: 'section', localLocked: false,
            code: mc.code, title: mc.title, units: Number(mc.units) || 3,
            professor: mc.professor || '', accentColor: mc.accentColor || '#14b8a6',
            maxAbsences: Number(mc.maxAbsences) || 3,
            grading: { base: 0, targetGrade: 1.50, criteria: [] }, materials: []
          };
          st.courses.push(local);
          changes++;
        } else if (!local.localLocked) {
          const diff = local.code !== mc.code || local.title !== mc.title || Number(local.units) !== Number(mc.units) || (local.professor || '') !== (mc.professor || '');
          if (diff) {
            Object.assign(local, { code: mc.code, title: mc.title, units: Number(mc.units) || 3, professor: mc.professor || '', accentColor: mc.accentColor || local.accentColor });
            changes++;
          }
        }
        masterToLocalCourse[mc.id] = local.id;
      }
      // Remove unlocked synced courses that were deleted from master
      const activeMasterC = new Set(mCourses.map(c => c.id));
      const beforeC = st.courses.length;
      st.courses = st.courses.filter(c => !(c.semesterId === semId && c.masterId && !c.localLocked && !activeMasterC.has(c.masterId)));
      if (st.courses.length !== beforeC) changes++;

      // 2. Sync Sessions
      for (const ms of mSessions) {
        if (delS.has(ms.id)) continue;
        const localCid = masterToLocalCourse[ms.masterCourseId];
        if (!localCid) continue;
        let local = st.sessions.find(s => s.semesterId === semId && s.masterId === ms.id);
        if (!local) {
          st.sessions.push({
            id: uid('ses'), masterId: ms.id, semesterId: semId, courseId: localCid,
            scope: 'section', localLocked: false, dayOfWeek: Number(ms.dayOfWeek),
            startTime: ms.startTime, endTime: ms.endTime, modality: ms.modality || 'onsite',
            locationOrUrl: ms.locationOrUrl || ''
          });
          changes++;
        } else if (!local.localLocked) {
          const diff = local.courseId !== localCid || Number(local.dayOfWeek) !== Number(ms.dayOfWeek) ||
            local.startTime !== ms.startTime || local.endTime !== ms.endTime ||
            (local.modality || 'onsite') !== (ms.modality || 'onsite') ||
            (local.locationOrUrl || '') !== (ms.locationOrUrl || '');
          if (diff) {
            Object.assign(local, { courseId: localCid, dayOfWeek: Number(ms.dayOfWeek), startTime: ms.startTime, endTime: ms.endTime, modality: ms.modality || 'onsite', locationOrUrl: ms.locationOrUrl || '' });
            changes++;
          }
        }
      }
      const activeMasterS = new Set(mSessions.map(s => s.id));
      const beforeS = st.sessions.length;
      st.sessions = st.sessions.filter(s => !(s.semesterId === semId && s.masterId && !s.localLocked && !activeMasterS.has(s.masterId)));
      if (st.sessions.length !== beforeS) changes++;

      // 3. Sync Tasks (section master has NO subtasks; student's personal subtasks & completed state are preserved!)
      for (const mt of mTasks) {
        if (delT.has(mt.id)) continue;
        const localCid = masterToLocalCourse[mt.masterCourseId] || '';
        let local = st.tasks.find(t => t.semesterId === semId && t.masterId === mt.id);
        if (!local) {
          st.tasks.push({
            id: uid('tsk'), masterId: mt.id, semesterId: semId, courseId: localCid,
            scope: 'section', localLocked: false, title: mt.title,
            activityType: mt.activityType || 'Assignment', dueAt: mt.dueAt || '',
            completed: false, source: 'section', lockedByProf: Boolean(mt.lockedByProf),
            imTitle: mt.imTitle || '', imUrl: mt.imUrl || '', imNotes: mt.imNotes || '',
            subtasks: []
          });
          changes++;
        } else if (!local.localLocked) {
          const diff = local.title !== mt.title || (local.courseId || '') !== localCid ||
            (local.activityType || 'Assignment') !== (mt.activityType || 'Assignment') ||
            (local.dueAt || '') !== (mt.dueAt || '') || (local.imTitle || '') !== (mt.imTitle || '') ||
            (local.imUrl || '') !== (mt.imUrl || '') || (local.imNotes || '') !== (mt.imNotes || '');
          if (diff) {
            Object.assign(local, {
              title: mt.title, courseId: localCid, activityType: mt.activityType || 'Assignment',
              dueAt: mt.dueAt || '', imTitle: mt.imTitle || '', imUrl: mt.imUrl || '',
              imNotes: mt.imNotes || '', lockedByProf: Boolean(mt.lockedByProf)
            });
            changes++;
          }
        }
      }
      const activeMasterT = new Set(mTasks.map(t => t.id));
      const beforeT = st.tasks.length;
      st.tasks = st.tasks.filter(t => !(t.semesterId === semId && t.masterId && !t.localLocked && !activeMasterT.has(t.masterId)));
      if (st.tasks.length !== beforeT) changes++;

      st.section.lastSectionSyncAt = new Date().toISOString();
      if (changes > 0 && !fromAnnouncement) {
        st.section.recentSyncChangeCount = Number(st.section.recentSyncChangeCount || 0) + changes;
        st.section.recentChangesDismissed = false;
      }
      if (master.updatedAt) st.section.lastSeenMasterUpdatedAt = master.updatedAt;
    };

    if (silent) {
      applySync(Store.state);
      Store.invalidateAll();
      Store.persist();
      if (changes > 0) UI.renderActiveTab();
    } else {
      Store.mutate(
        fromAnnouncement ? 'Auto-synced section via announcement' : (changes > 0 ? `Synced ${changes} section update${changes === 1 ? '' : 's'}` : 'Section already up to date'),
        'section',
        applySync,
        { silentHistory: changes === 0, silentToast: fromAnnouncement }
      );
    }
    return changes;
  },

  resyncSingleItem(collection, itemId) {
    Store.mutate('Unlocked & re-synced with section', 'section', (st) => {
      const item = (st[collection] || []).find(x => x.id === itemId);
      if (item) item.localLocked = false;
    }, { silentToast: true });
    this.syncNow({ force: true, silent: false });
  },

  recordMasterHistory(st, kind, title, summary) {
    const today = getPhtParts().isoDate;
    st.sectionMaster.updatedAt = new Date().toISOString();
    st.sectionMaster.history.unshift({
      id: uid('sh'), semesterId: st.activeSemesterId, kind, title, summary,
      actorName: RBAC.currentActorName(), actorRole: RBAC.currentRoleLabel(),
      dateIso: today, timestamp: new Date().toISOString()
    });
    if (st.sectionMaster.history.length > 150) st.sectionMaster.history.length = 150;
  }
};


// 1. Class Section Hub (Top-Left Section Icon — Catered Visual Overview of the User's Class Section(s))
const ClassSectionHub = {
  open(navMode = 'auto') {
    UI.setDrawer(false);
    this.render(navMode);
  },

  render(navMode = 'auto') {
    const sec = Store.state.section;
    const semId = Store.state.activeSemesterId;
    const master = Store.state.sectionMaster || createBlankSectionMaster();
    const mCourses = (master.courses || []).filter(c => c.semesterId === semId);
    const mSessions = (master.sessions || []).filter(s => s.semesterId === semId);
    const mTasks = (master.tasks || []).filter(t => t.semesterId === semId);
    const mAnns = (master.announcements || []).filter(a => a.semesterId === semId);
    const mHist = (master.history || []).filter(h => h.semesterId === semId);
    const pendingSug = Store.scoped('suggestions').filter(s => s.status === 'pending');
    const activeMembers = Store.state.roster.filter(r => r.status !== 'dropped').length;
    const canAnnounce = RBAC.can('postAnnouncement');
    const latestAnn = mAnns[0] || null;

    const lockedCount =
      Store.scoped('courses').filter(c => c.localLocked).length +
      Store.scoped('sessions').filter(s => s.localLocked).length +
      Store.scoped('tasks').filter(t => t.localLocked).length +
      (sec.deletedMasterIds?.courses?.length || 0) +
      (sec.deletedMasterIds?.sessions?.length || 0) +
      (sec.deletedMasterIds?.tasks?.length || 0);

    const lastSyncLabel = sec.lastSectionSyncAt
      ? `Synced ${DateUtil.formatShort(sec.lastSectionSyncAt.slice(0, 10))}`
      : 'Not synced yet';

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnCSHBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Class Sections</strong>
        ${sec.joined
          ? `<button class="btn-ghost btn-sm" id="btnCSHAddCode" type="button">${iconSvg('plus', 13)} Code</button>`
          : `<button class="btn-primary btn-sm" id="btnCSHHostTop" type="button">${iconSvg('plus', 13)} Host</button>`}
      </div>
      <div class="sub-body">
        ${sec.joined ? `
          <div class="welcome-teal-card" style="padding:16px">
            <div class="hero-card-bg-art"></div>
            <div style="position:relative;z-index:1">
              <div class="row-between" style="align-items:flex-start;margin-bottom:8px">
                <div style="min-width:0">
                  <span class="badge" style="background:rgba(255,255,255,0.18);border-color:rgba(255,255,255,0.3);color:#fff;margin-bottom:5px">${iconSvg('campus', 11)} Home Section</span>
                  <strong style="font-size:20px;color:#fff;display:block" class="truncate">${escHtml(sec.name)}</strong>
                  <div class="welcome-teal-sub">${sec.program ? `${escHtml(sec.program)} · ` : ''}${activeMembers} members · ${escHtml(RBAC.currentRoleLabel())}</div>
                </div>
                <button class="welcome-btn-glass" id="btnCSHCopyCode" type="button" style="min-height:30px;padding:0 10px;font-size:11.5px">${iconSvg('copy', 11)} ${escHtml(sec.joinCode)}</button>
              </div>

              <div class="row-between" style="padding:8px 10px;border-radius:12px;background:rgba(0,0,0,0.2);margin-bottom:10px">
                <div>
                  <div style="font-size:12px;font-weight:700;color:#fff">${sec.syncEnabled ? 'Auto-Sync Active' : 'Auto-Sync Paused'}</div>
                  <div class="welcome-teal-sub" style="font-size:11px">${SectionSync.formatCycleLabel(sec.syncIntervalHours)} · ${lastSyncLabel}${lockedCount ? ` · ${lockedCount} locked` : ''}</div>
                </div>
                <button class="toggle ${sec.syncEnabled ? 'on' : ''}" id="togCSHSync" type="button"></button>
              </div>

              <div class="row-gap" style="flex-wrap:wrap">
                ${canAnnounce ? `<button class="welcome-btn-solid" id="btnCSHAnnounce" type="button" style="flex:1">${iconSvg('bell', 14)} Post Announcement</button>` : ''}
                ${sec.syncEnabled ? `<button class="welcome-btn-glass" id="btnCSHSyncNow" type="button" style="${canAnnounce ? '' : 'flex:1'}">${iconSvg('sync', 14)} Sync Now</button>` : ''}
              </div>
            </div>
          </div>

          <div class="sec-stat-grid">
            <button class="sec-stat-tile" data-csh-env="courses" type="button">
              <span class="muted-xs">Shared Courses</span>
              <strong style="font-size:20px;color:var(--teal-text)">${mCourses.length}</strong>
              <div class="row-gap" style="gap:4px;margin-top:2px">
                ${mCourses.slice(0, 6).map(c => `<span class="dot" style="background:${escHtml(c.accentColor)}"></span>`).join('') || '<span class="muted-xs">None yet</span>'}
              </div>
            </button>
            <button class="sec-stat-tile" data-csh-env="schedule" type="button">
              <span class="muted-xs">Shared Schedule</span>
              <strong style="font-size:20px;color:var(--orange)">${mSessions.length}</strong>
              <span class="muted-xs">weekly class slots</span>
            </button>
            <button class="sec-stat-tile" data-csh-env="tasks" type="button">
              <span class="muted-xs">Shared Tasks</span>
              <strong style="font-size:20px;color:var(--cyan)">${mTasks.length}</strong>
              <span class="muted-xs">section activities</span>
            </button>
            <button class="sec-stat-tile" id="btnCSHStatHist" type="button">
              <span class="muted-xs">Announcements &amp; Log</span>
              <strong style="font-size:20px;color:var(--purple)">${mHist.length}</strong>
              <span class="muted-xs">${mAnns.length} announcement${mAnns.length === 1 ? '' : 's'}</span>
            </button>
          </div>

          ${latestAnn ? `
            <div class="announce-banner" style="margin-bottom:12px">
              <div class="row-between" style="margin-bottom:4px">
                <span class="badge teal">${iconSvg('bell', 11)} Latest Announcement</span>
                <span class="muted-xs">${DateUtil.formatShort(latestAnn.dateIso)}</span>
              </div>
              <strong style="display:block;font-size:13.5px">${escHtml(latestAnn.title)}</strong>
              ${latestAnn.body ? `<div class="muted" style="margin-top:2px">${escHtml(latestAnn.body)}</div>` : ''}
            </div>
          ` : ''}

          <div class="section-head"><span class="section-title">Section Workspace</span></div>

          <button class="sec-nav-card" id="btnCSHOpenEnv" type="button">
            <div class="row-gap" style="min-width:0">
              <span class="sec-nav-ic" style="background:var(--teal-soft);color:var(--teal-text)">${iconSvg('globe', 19)}</span>
              <div style="min-width:0">
                <strong style="display:block;font-size:14px">Section Environment</strong>
                <span class="muted-xs">Manage or view shared tasks, courses &amp; schedule</span>
              </div>
            </div>
            ${iconSvg('chevronRight', 16)}
          </button>

          <button class="sec-nav-card" id="btnCSHOpenRoster" type="button">
            <div class="row-gap" style="min-width:0">
              <span class="sec-nav-ic" style="background:rgba(6,182,212,0.14);color:var(--cyan)">${iconSvg('userCheck', 19)}</span>
              <div style="min-width:0">
                <strong style="display:block;font-size:14px">Section &amp; Roster</strong>
                <span class="muted-xs">${activeMembers} members · Roles, invites &amp; ${pendingSug.length} pending fix${pendingSug.length === 1 ? '' : 'es'}</span>
              </div>
            </div>
            <div class="row-gap" style="flex-shrink:0">
              ${pendingSug.length ? `<span class="badge amber">${pendingSug.length}</span>` : ''}
              ${iconSvg('chevronRight', 16)}
            </div>
          </button>

          <button class="sec-nav-card" id="btnCSHOpenHist" type="button">
            <div class="row-gap" style="min-width:0">
              <span class="sec-nav-ic" style="background:rgba(168,85,247,0.14);color:var(--purple)">${iconSvg('scroll', 19)}</span>
              <div style="min-width:0">
                <strong style="display:block;font-size:14px">Section History</strong>
                <span class="muted-xs">Timeline &amp; calendar of announcements and changes</span>
              </div>
            </div>
            ${iconSvg('chevronRight', 16)}
          </button>

          <button class="sec-nav-card" id="btnCSHOpenGroupings" type="button">
            <div class="row-gap" style="min-width:0">
              <span class="sec-nav-ic" style="background:rgba(249,115,22,0.14);color:var(--orange)">${iconSvg('shuffle', 19)}</span>
              <div style="min-width:0">
                <strong style="display:block;font-size:14px">Groupings Randomizer</strong>
                <span class="muted-xs">${Store.scoped('groupingRuns').length} saved grouping run${Store.scoped('groupingRuns').length === 1 ? '' : 's'}</span>
              </div>
            </div>
            ${iconSvg('chevronRight', 16)}
          </button>

          ${(sec.crossSubjectCodes || []).length ? `
            <div class="section-head"><span class="section-title">Cross-Enrolled Subject Sections</span></div>
            ${sec.crossSubjectCodes.map(x => `
              <div class="card row-between" style="padding:11px 12px;margin-bottom:8px">
                <div><strong style="font-size:13px">${escHtml(x.code)}</strong><div class="muted-xs">From ${escHtml(x.fromSection)}</div></div>
                <span class="badge cyan">Irregular Load</span>
              </div>
            `).join('')}
          ` : ''}
        ` : `
          <div class="welcome-teal-card">
            <div class="hero-card-bg-art"></div>
            <div style="position:relative;z-index:1">
              <div class="row-gap" style="margin-bottom:8px">
                <span class="ic" style="color:#fff">${iconSvg('campus', 22)}</span>
                <strong style="font-size:17px;color:#fff">Your Class Sections</strong>
              </div>
              <div class="welcome-teal-body">You haven't joined or hosted a class section yet. Anyone can create a section (as Section Admin) or join with a section/subject code to sync schedules, courses, tasks, and announcements.</div>
              <div class="grid-2">
                <button class="welcome-btn-solid" id="btnCSHHostEmpty" type="button">${iconSvg('plus', 14)} Create Section</button>
                <button class="welcome-btn-glass" id="btnCSHJoinEmpty" type="button">${iconSvg('users', 14)} Join Code</button>
              </div>
            </div>
          </div>

          <div class="card" style="padding:13px">
            <strong style="font-size:13.5px;display:block;margin-bottom:6px">Class Section Benefits</strong>
            <div class="muted" style="line-height:1.55">
              • Dedicated <strong>Section Environment</strong> managed by Section Admin, Professors, &amp; Subject Beadles.<br/>
              • Auto-sync every <strong>6 hours</strong> (instant bypass when Announcements are posted).<br/>
              • Personal edits stay <strong>unsynced &amp; locked locally</strong> without changing classmates' schedules.
            </div>
          </div>
        `}
      </div>
    `, (m) => this.render(m || 'replace'), 'class_section_hub', navMode);

    el.querySelector('#btnCSHBack').onclick = () => UI.closeSubView();
    const hTop = el.querySelector('#btnCSHHostTop');
    if (hTop) hTop.onclick = () => SectionHub.openCreateSectionSheet(() => this.render('replace'));
    const hEmp = el.querySelector('#btnCSHHostEmpty');
    if (hEmp) hEmp.onclick = () => SectionHub.openCreateSectionSheet(() => this.render('replace'));
    const jEmp = el.querySelector('#btnCSHJoinEmpty');
    if (jEmp) jEmp.onclick = () => SectionHub.openJoinCodeSheet('section', () => this.render('replace'));

    if (sec.joined) {
      el.querySelector('#btnCSHAddCode').onclick = () => SectionHub.openJoinCodeSheet('subject', () => this.render('replace'));
      el.querySelector('#btnCSHCopyCode').onclick = () => { navigator.clipboard?.writeText(sec.joinCode).catch(() => {}); UI.toast(`Copied ${sec.joinCode}`, false); };
      el.querySelector('#togCSHSync').onclick = () => {
        Store.mutate(sec.syncEnabled ? 'Disabled section auto-sync' : 'Enabled section auto-sync', 'section', (st) => {
          st.section.syncEnabled = !st.section.syncEnabled;
        });
        if (Store.state.section.syncEnabled) SectionSync.syncNow({ force: true, silent: true });
        this.render('replace');
      };
      const annBtn = el.querySelector('#btnCSHAnnounce');
      if (annBtn) annBtn.onclick = () => SectionHub.openPostAnnouncementSheet(() => this.render('replace'));
      const syncBtn = el.querySelector('#btnCSHSyncNow');
      if (syncBtn) syncBtn.onclick = () => { SectionSync.syncNow({ force: true, silent: false }); this.render('replace'); };

      el.querySelectorAll('[data-csh-env]').forEach(b => {
        b.onclick = () => SectionEnvView.open(b.dataset.cshEnv);
      });
      el.querySelector('#btnCSHStatHist').onclick = () => SectionHub.openSectionHistory();
      el.querySelector('#btnCSHOpenEnv').onclick = () => SectionEnvView.open('tasks');
      el.querySelector('#btnCSHOpenRoster').onclick = () => SectionHub.open();
      el.querySelector('#btnCSHOpenHist').onclick = () => SectionHub.openSectionHistory();
      el.querySelector('#btnCSHOpenGroupings').onclick = () => Modules.openGroupings && Modules.openGroupings();
    }
  }
};

// 2. Separate Dedicated Section Environment View (accessible from Top-Left Section Hub, Section & Roster, and Sidebar)
const SectionEnvView = {
  envFilter: 'tasks', // 'tasks' | 'courses' | 'schedule'

  open(defaultTab = null, navMode = 'auto') {
    UI.setDrawer(false);
    if (defaultTab) this.envFilter = defaultTab;
    this.render(navMode);
  },

  render(navMode = 'auto') {
    const sec = Store.state.section;
    const semId = Store.state.activeSemesterId;
    const canManage = RBAC.can('manageMasterEnv');
    const canAnnounce = RBAC.can('postAnnouncement');
    const m = Store.state.sectionMaster || createBlankSectionMaster();
    const mCourses = (m.courses || []).filter(c => c.semesterId === semId);
    const mSessions = (m.sessions || []).filter(s => s.semesterId === semId);
    const mTasks = (m.tasks || []).filter(t => t.semesterId === semId);
    const cMap = Object.fromEntries(mCourses.map(c => [c.id, c]));
    const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnEnvBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <div style="text-align:center;flex:1;min-width:0">
          <strong style="display:block;font-size:14.5px">Section Environment</strong>
          <span class="muted-xs truncate" style="display:block">${escHtml(sec.joined ? `${sec.name} · ${RBAC.currentRoleLabel()}` : 'Not Joined')}</span>
        </div>
        ${sec.joined && canManage ? `<button class="btn-primary btn-sm" id="btnAddMasterItem" type="button">${iconSvg('plus', 13)} Add</button>` : '<div style="width:36px"></div>'}
      </div>
      <div class="sub-body">
        ${sec.joined ? `
          <div class="card" style="padding:12px;margin-bottom:12px">
            <div class="row-between" style="margin-bottom:8px">
              <div>
                <strong style="font-size:13px">${canManage ? 'Officer Master Controls' : 'Shared Section Feed'}</strong>
                <div class="muted-xs">${SectionSync.formatCycleLabel(sec.syncIntervalHours)} · ${sec.syncEnabled ? 'Syncing enabled' : 'Sync paused'}</div>
              </div>
              <div class="row-gap">
                ${canAnnounce ? `<button class="btn-primary btn-sm" id="btnEnvAnn" type="button" style="min-height:30px">${iconSvg('bell', 12)} Announce</button>` : ''}
                ${sec.syncEnabled ? `<button class="btn-ghost btn-sm" id="btnEnvSync" type="button" style="min-height:30px">${iconSvg('sync', 12)} Sync</button>` : ''}
              </div>
            </div>
            <div class="seg-bar">
              <button class="seg-btn ${this.envFilter === 'tasks' ? 'active' : ''}" data-ef="tasks" type="button">Tasks (${mTasks.length})</button>
              <button class="seg-btn ${this.envFilter === 'courses' ? 'active' : ''}" data-ef="courses" type="button">Courses (${mCourses.length})</button>
              <button class="seg-btn ${this.envFilter === 'schedule' ? 'active' : ''}" data-ef="schedule" type="button">Schedule (${mSessions.length})</button>
            </div>
          </div>

          ${!canManage ? '<div class="card muted" style="padding:9px 12px;margin-bottom:10px">Read-only preview of your section\'s shared environment. Edit items in your personal tabs to lock local overrides.</div>' : ''}

          ${this.envFilter === 'tasks' ? (mTasks.length ? mTasks.map(t => {
            const c = cMap[t.masterCourseId];
            const canEditThis = canManage && (RBAC.role() !== 'subject_beadle' || t.masterCourseId === Store.state.section.beadleCourseId);
            return `<div class="card" style="padding:11px;margin-bottom:8px">
              <div class="row-between">
                <strong class="truncate" style="font-size:13.5px">${escHtml(t.title)}</strong>
                ${canEditThis ? `<button class="icon-btn" data-edit-mt="${t.id}" type="button" style="width:28px;height:28px">${iconSvg('edit', 13)}</button>` : ''}
              </div>
              <div class="row-gap" style="margin-top:5px;flex-wrap:wrap">
                ${c ? `<span class="row-gap muted-xs"><span class="dot" style="background:${escHtml(c.accentColor)}"></span>${escHtml(c.code)}</span>` : '<span class="muted-xs">General</span>'}
                <span class="badge">${escHtml(t.activityType || 'Assignment')}</span>
                ${t.dueAt ? `<span class="muted-xs">Due ${DateUtil.formatShort(t.dueAt.slice(0, 10))} · ${DateUtil.format12h(t.dueAt.slice(11, 16) || '23:59')}</span>` : ''}
              </div>
              <div class="muted-xs" style="margin-top:5px">No shared progress tracker — students manage personal subtasks locally.</div>
            </div>`;
          }).join('') : '<div class="card muted">No shared section tasks published yet.</div>')

          : this.envFilter === 'courses' ? (mCourses.length ? mCourses.map(c => {
            const canEditThis = canManage && (RBAC.role() !== 'subject_beadle' || c.id === Store.state.section.beadleCourseId);
            return `<div class="card row-between" style="padding:11px;margin-bottom:8px">
              <div style="min-width:0">
                <div class="row-gap"><span class="dot" style="background:${escHtml(c.accentColor)}"></span><strong>${escHtml(c.code)}</strong><span class="muted-xs">${c.units || 3}u</span></div>
                <div class="muted truncate" style="margin-top:2px">${escHtml(c.title)}</div>
                ${c.professor ? `<div class="muted-xs">${escHtml(c.professor)}</div>` : ''}
              </div>
              ${canEditThis ? `<button class="icon-btn" data-edit-mc="${c.id}" type="button" style="width:30px;height:30px">${iconSvg('edit', 13)}</button>` : ''}
            </div>`;
          }).join('') : '<div class="card muted">No master courses added to this section yet.</div>')

          : (mSessions.length ? mSessions.map(s => {
            const c = cMap[s.masterCourseId];
            const canEditThis = canManage && (RBAC.role() !== 'subject_beadle' || s.masterCourseId === Store.state.section.beadleCourseId);
            return `<div class="card row-between" style="padding:11px;margin-bottom:8px">
              <div style="min-width:0">
                <div class="row-gap"><span class="dot" style="background:${escHtml(c?.accentColor || 'var(--teal-bright)')}"></span><strong>${escHtml(c?.code || 'Class')} · ${dayNames[s.dayOfWeek]}</strong></div>
                <div class="muted-xs" style="margin-top:3px">${DateUtil.format12h(s.startTime)} – ${DateUtil.format12h(s.endTime)}${s.locationOrUrl ? ` · ${escHtml(s.locationOrUrl)}` : ` · ${escHtml(s.modality)}`}</div>
              </div>
              ${canEditThis ? `<button class="icon-btn" data-del-ms="${s.id}" type="button" style="width:28px;height:28px;color:var(--red)">${iconSvg('trash', 13)}</button>` : ''}
            </div>`;
          }).join('') : '<div class="card muted">No master class schedule slots configured yet.</div>')}
        ` : `
          <div class="card muted" style="padding:14px">
            Join or create a section first to access the shared Section Environment.
            <button class="btn-primary btn-sm" id="btnEnvGoHub" style="width:100%;margin-top:10px" type="button">Open Class Sections</button>
          </div>
        `}
      </div>
    `, (mode) => this.render(mode || 'replace'), 'section_env', navMode);

    el.querySelector('#btnEnvBack').onclick = () => UI.closeSubView();
    const goHub = el.querySelector('#btnEnvGoHub');
    if (goHub) goHub.onclick = () => ClassSectionHub.open('replace');
    if (!sec.joined) return;

    el.querySelectorAll('[data-ef]').forEach(b => { b.onclick = () => { this.envFilter = b.dataset.ef; this.render('replace'); }; });
    const annBtn = el.querySelector('#btnEnvAnn');
    if (annBtn) annBtn.onclick = () => SectionHub.openPostAnnouncementSheet(() => this.render('replace'));
    const syncBtn = el.querySelector('#btnEnvSync');
    if (syncBtn) syncBtn.onclick = () => { SectionSync.syncNow({ force: true, silent: false }); this.render('replace'); };

    const addBtn = el.querySelector('#btnAddMasterItem');
    if (addBtn && canManage) {
      addBtn.onclick = () => {
        if (this.envFilter === 'tasks') SectionHub.openMasterTaskSheet(null, () => this.render('replace'));
        else if (this.envFilter === 'courses') SectionHub.openMasterCourseSheet(null, () => this.render('replace'));
        else SectionHub.openMasterSessionSheet(() => this.render('replace'));
      };
    }
    el.querySelectorAll('[data-edit-mt]').forEach(b => {
      b.onclick = () => {
        const t = Store.state.sectionMaster.tasks.find(x => x.id === b.dataset.editMt);
        if (t) SectionHub.openMasterTaskSheet(t, () => this.render('replace'));
      };
    });
    el.querySelectorAll('[data-edit-mc]').forEach(b => {
      b.onclick = () => {
        const c = Store.state.sectionMaster.courses.find(x => x.id === b.dataset.editMc);
        if (c) SectionHub.openMasterCourseSheet(c, () => this.render('replace'));
      };
    });
    el.querySelectorAll('[data-del-ms]').forEach(b => {
      b.onclick = () => {
        const ms = Store.state.sectionMaster.sessions.find(x => x.id === b.dataset.delMs);
        if (!ms) return;
        const mc = Store.state.sectionMaster.courses.find(c => c.id === ms.masterCourseId);
        Store.mutate('Removed slot from Section Master', 'section', (st) => {
          st.sectionMaster.sessions = st.sectionMaster.sessions.filter(x => x.id !== ms.id);
          SectionSync.recordMasterHistory(st, 'schedule', `${mc?.code || 'Class'} Schedule`, `Removed ${dayNames[ms.dayOfWeek]} ${DateUtil.format12h(ms.startTime)} slot.`);
        });
        this.render('replace');
      };
    });
  }
};

// 3. Section & Roster Interface (Roster, Role Appointment, Pending Fixes + Direct Access to Separate Section Environment)
const SectionHub = {
  subTab: 'roster', // 'roster' | 'queue'
  histView: 'list',
  histCalYear: null,
  histCalMonth: null,
  histSelectedDate: null,

  open(navMode = 'auto') {
    UI.setDrawer(false);
    this.render(navMode);
  },

  generateCode(prefix, label) {
    const clean = String(label || 'SEC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'SEC';
    const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
    return `${prefix}-${clean}-${rand}`;
  },

  render(navMode = 'auto') {
    const sec = Store.state.section;
    const semId = Store.state.activeSemesterId;
    const pendingSug = Store.scoped('suggestions').filter(s => s.status === 'pending');
    const canAssign = RBAC.can('assignRoles');
    const master = Store.state.sectionMaster || createBlankSectionMaster();
    const envCount =
      (master.courses || []).filter(c => c.semesterId === semId).length +
      (master.sessions || []).filter(s => s.semesterId === semId).length +
      (master.tasks || []).filter(t => t.semesterId === semId).length;

    const lockedCount =
      Store.scoped('courses').filter(c => c.localLocked).length +
      Store.scoped('sessions').filter(s => s.localLocked).length +
      Store.scoped('tasks').filter(t => t.localLocked).length +
      (sec.deletedMasterIds?.courses?.length || 0) +
      (sec.deletedMasterIds?.sessions?.length || 0) +
      (sec.deletedMasterIds?.tasks?.length || 0);

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnSecBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Section &amp; Roster</strong>
        ${sec.joined
          ? `<button class="btn-ghost btn-sm" id="btnSecHistory" type="button">${iconSvg('scroll', 13)} History</button>`
          : `<button class="btn-primary btn-sm" id="btnHostTop" type="button">${iconSvg('plus', 14)} Host</button>`}
      </div>
      <div class="sub-body" id="secHubBody">
        ${sec.joined ? `
          <div class="hero-card" style="padding:14px">
            <div class="hero-card-bg-art"></div>
            <div style="position:relative;z-index:1">
              <div class="row-between">
                <div style="min-width:0">
                  <strong style="font-size:16px" class="truncate">${escHtml(sec.name)}</strong>
                  <div class="muted-xs">${sec.program ? `${escHtml(sec.program)} · ` : ''}${Store.state.roster.filter(r => r.status !== 'dropped').length} active · ${escHtml(RBAC.currentRoleLabel())}</div>
                </div>
                <button class="badge teal" id="btnCopyJoin" type="button">${iconSvg('copy', 11)} ${escHtml(sec.joinCode)}</button>
              </div>

              <div class="row-gap" style="margin-top:11px;flex-wrap:wrap">
                <button class="btn-ghost btn-sm" id="btnCopyInvite" type="button">${iconSvg('copy', 12)} Share Invite</button>
                <button class="btn-ghost btn-sm" id="btnAddIrreg" type="button">${iconSvg('plus', 12)} Subject Code</button>
                <button class="btn-danger btn-sm" id="btnLeaveSec" type="button">Leave</button>
              </div>
              ${lockedCount > 0 ? `<button class="muted-xs" id="btnResetLocks" type="button" style="margin-top:8px;color:var(--teal-text);text-decoration:underline">Reset ${lockedCount} local override lock${lockedCount === 1 ? '' : 's'} &amp; re-sync all</button>` : ''}
            </div>
          </div>

          <button class="sec-nav-card" id="btnOpenSecEnvFromRoster" type="button" style="border-color:var(--teal-border)">
            <div class="row-gap" style="min-width:0">
              <span class="sec-nav-ic" style="background:var(--teal-soft);color:var(--teal-text)">${iconSvg('globe', 19)}</span>
              <div style="min-width:0">
                <strong style="display:block;font-size:14px">Section Environment</strong>
                <span class="muted-xs">${envCount} shared items · Manage courses, schedule &amp; tasks</span>
              </div>
            </div>
            ${iconSvg('chevronRight', 16)}
          </button>

          <div class="seg-bar cols-2" style="margin-bottom:12px">
            <button class="seg-btn ${this.subTab === 'roster' ? 'active' : ''}" data-stab="roster" type="button">Roster (${Store.state.roster.length})</button>
            <button class="seg-btn ${this.subTab === 'queue' ? 'active' : ''}" data-stab="queue" type="button">Fixes (${pendingSug.length})</button>
          </div>

          ${this.subTab === 'roster' ? `
            ${canAssign ? `
              <div class="row-between" style="margin-bottom:10px">
                <span class="muted-xs">Tap any member to appoint role or tags</span>
                <button class="btn-primary btn-sm" id="btnAddMember" type="button">${iconSvg('userPlus', 13)} Add / Appoint</button>
              </div>
            ` : ''}
            ${this.renderRosterHtml()}
          ` : this.renderSuggestionsHtml(pendingSug)}
        ` : `
          <div class="welcome-teal-card">
            <div class="hero-card-bg-art"></div>
            <div style="position:relative;z-index:1">
              <strong style="font-size:16px;display:block;margin-bottom:4px">Host or Join a Section</strong>
              <div class="welcome-teal-body">Anyone can create and host a section (as Section Admin) to manage shared courses, schedules, tasks, and announcements, or join an existing section with a code.</div>
              <div class="grid-2">
                <button class="welcome-btn-solid" id="btnHostEmpty" type="button">${iconSvg('plus', 14)} Create Section</button>
                <button class="welcome-btn-glass" id="btnJoinEmpty" type="button">${iconSvg('users', 14)} Join Code</button>
              </div>
            </div>
          </div>
        `}
      </div>
    `, (mode) => this.render(mode || 'replace'), 'section_hub', navMode);

    el.querySelector('#btnSecBack').onclick = () => UI.closeSubView();
    const ht = el.querySelector('#btnHostTop');
    if (ht) ht.onclick = () => this.openCreateSectionSheet();
    const he = el.querySelector('#btnHostEmpty');
    if (he) he.onclick = () => this.openCreateSectionSheet();
    const je = el.querySelector('#btnJoinEmpty');
    if (je) je.onclick = () => this.openJoinCodeSheet();

    if (sec.joined) {
      el.querySelector('#btnSecHistory').onclick = () => this.openSectionHistory();
      el.querySelector('#btnOpenSecEnvFromRoster').onclick = () => SectionEnvView.open();
      el.querySelector('#btnCopyJoin').onclick = () => { navigator.clipboard?.writeText(sec.joinCode).catch(() => {}); UI.toast(`Copied ${sec.joinCode}`, false); };
      const rstLocks = el.querySelector('#btnResetLocks');
      if (rstLocks) rstLocks.onclick = () => {
        Store.mutate('Cleared local override locks', 'section', (st) => {
          st.courses.forEach(c => { if (c.masterId) c.localLocked = false; });
          st.sessions.forEach(s => { if (s.masterId) s.localLocked = false; });
          st.tasks.forEach(t => { if (t.masterId) t.localLocked = false; });
          st.section.deletedMasterIds = { courses: [], sessions: [], tasks: [] };
        }, { silentToast: true });
        SectionSync.syncNow({ force: true, silent: false });
        this.render('replace');
      };
      el.querySelector('#btnCopyInvite').onclick = () => {
        const msg = `Join ${sec.name} on Cenisco!\nSection Code: ${sec.joinCode}`;
        navigator.clipboard?.writeText(msg).catch(() => {});
        UI.toast('Copied section invite', false);
      };
      el.querySelector('#btnAddIrreg').onclick = () => this.openJoinCodeSheet('subject');
      el.querySelector('#btnLeaveSec').onclick = () => this.openDetachGuard();
      el.querySelectorAll('[data-stab]').forEach(b => { b.onclick = () => { this.subTab = b.dataset.stab; this.render('replace'); }; });

      const addMem = el.querySelector('#btnAddMember');
      if (addMem) addMem.onclick = () => this.openAddMemberSheet();
      el.querySelectorAll('[data-roster-id]').forEach(b => { b.onclick = () => this.openMemberSheet(b.dataset.rosterId); });
      el.querySelectorAll('[data-sug-ok]').forEach(b => { b.onclick = () => this.resolveSuggestion(b.dataset.sugOk, true); });
      el.querySelectorAll('[data-sug-no]').forEach(b => { b.onclick = () => this.resolveSuggestion(b.dataset.sugNo, false); });
    }
  },

  openMasterTaskSheet(existing, onDone = null) {
    const isEdit = Boolean(existing);
    const semId = Store.state.activeSemesterId;
    const mCourses = (Store.state.sectionMaster.courses || []).filter(c => c.semesterId === semId);
    let courseId = existing?.masterCourseId || (mCourses[0]?.id || '');
    let actType = existing?.activityType || 'Assignment';
    let dueAt = isEdit ? (existing?.dueAt || '') : `${getPhtParts().isoDate}T23:59:00+08:00`;
    const fmtDue = (iso) => iso ? `${DateUtil.shortDay(iso.slice(0, 10))}, ${DateUtil.formatShort(iso.slice(0, 10))} · ${DateUtil.format12h(iso.slice(11, 16) || '23:59')}` : 'No due date (tap to set)';

    const body = UI.openSheet(isEdit ? 'Edit Section Task' : 'New Section Task', `
      <div class="muted-xs" style="margin-bottom:10px">Publishes to the Section Environment (synced students pull on the next cycle unless locked locally). No shared progress tracker is attached.</div>
      <div class="field"><label>Title</label><input class="input" id="mtTitle" value="${escHtml(existing?.title || '')}" placeholder="e.g., Lab 5 Graph Traversal" /></div>
      <div class="grid-2">
        <div class="field"><label>Section Course</label><button class="cselect-trigger" id="mtCourse" type="button"><span class="truncate" id="mtCourseLbl">${escHtml(mCourses.find(c => c.id === courseId)?.code || 'General')}</span>${iconSvg('chevronDown', 14)}</button></div>
        <div class="field"><label>Activity Type</label><button class="cselect-trigger" id="mtType" type="button"><span id="mtTypeLbl">${escHtml(actType)}</span>${iconSvg('chevronDown', 14)}</button></div>
      </div>
      <div class="field">
        <label>Due Date &amp; Time</label>
        <button class="picker-trigger" id="mtDueBtn" type="button" style="min-height:42px">
          <span id="mtDueLbl">${escHtml(fmtDue(dueAt))}</span>${iconSvg('calendar', 14)}
        </button>
      </div>
      <div class="field"><label>Instructional Material Link (Optional)</label><input class="input" id="mtUrl" value="${escHtml(existing?.imUrl || '')}" placeholder="https://..." /></div>
      <div class="field"><label>Notes / Instructions</label><textarea class="textarea" id="mtNotes" rows="3">${escHtml(existing?.imNotes || '')}</textarea></div>
      <div class="${isEdit ? 'grid-2' : ''}">
        ${isEdit ? `<button class="btn-danger" id="btnDelMt" type="button">Delete</button>` : ''}
        <button class="btn-primary" id="btnSaveMt" style="width:100%" type="button">${isEdit ? 'Update Section Task' : 'Publish to Section'}</button>
      </div>
    `);

    body.querySelector('#mtCourse').onclick = (e) => {
      const items = [{ id: '', label: 'General', active: !courseId }].concat(mCourses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === courseId })));
      UI.openPopover(e.currentTarget, items, (p) => { courseId = p.id; body.querySelector('#mtCourseLbl').textContent = p.label; });
    };
    body.querySelector('#mtType').onclick = (e) => {
      UI.openPopover(e.currentTarget, ACTIVITY_TYPES.map(t => ({ id: t, label: t, active: t === actType })), (p) => { actType = p.id; body.querySelector('#mtTypeLbl').textContent = p.label; });
    };
    body.querySelector('#mtDueBtn').onclick = () => {
      UI.openDateTimePicker(dueAt, (val) => {
        dueAt = val || '';
        body.querySelector('#mtDueLbl').textContent = fmtDue(dueAt);
      }, { title: 'Section Task Due Date', defaultTime: '23:59' });
    };
    const del = body.querySelector('#btnDelMt');
    if (del) del.onclick = () => {
      Store.mutate(`Removed section task: ${existing.title}`, 'section', (st) => {
        st.sectionMaster.tasks = st.sectionMaster.tasks.filter(x => x.id !== existing.id);
        SectionSync.recordMasterHistory(st, 'task', existing.title, 'Removed task from Section Master.');
      });
      UI.closeSheet();
      if (onDone) onDone(); else this.render('replace');
    };
    body.querySelector('#btnSaveMt').onclick = () => {
      const title = body.querySelector('#mtTitle').value.trim();
      if (!title) return UI.toast('Enter a task title', false);
      const imUrl = body.querySelector('#mtUrl').value.trim();
      const imNotes = body.querySelector('#mtNotes').value.trim();
      Store.mutate(isEdit ? `Updated section task: ${title}` : `Added section task: ${title}`, 'section', (st) => {
        if (isEdit) {
          const t = st.sectionMaster.tasks.find(x => x.id === existing.id);
          if (t) Object.assign(t, { title, masterCourseId: courseId, activityType: actType, dueAt, imUrl, imNotes, imTitle: imUrl ? 'Material Link' : (imNotes ? 'Instructions' : '') });
          SectionSync.recordMasterHistory(st, 'task', title, dueAt ? `Updated task · Due ${DateUtil.formatShort(dueAt.slice(0, 10))}` : 'Updated task details.');
        } else {
          st.sectionMaster.tasks.unshift({
            id: uid('mt'), semesterId: st.activeSemesterId, masterCourseId: courseId,
            title, activityType: actType, dueAt, lockedByProf: RBAC.role() === 'professor',
            imTitle: imUrl ? 'Material Link' : (imNotes ? 'Instructions' : ''), imUrl, imNotes
          });
          SectionSync.recordMasterHistory(st, 'task', title, dueAt ? `Published ${actType} · Due ${DateUtil.formatShort(dueAt.slice(0, 10))}` : `Published new ${actType}.`);
        }
      });
      UI.closeSheet();
      if (onDone) onDone(); else this.render('replace');
    };
  },

  openMasterCourseSheet(existing, onDone = null) {
    const isEdit = Boolean(existing);
    let accent = existing?.accentColor || COURSE_COLORS[(Store.state.sectionMaster.courses || []).length % COURSE_COLORS.length];
    const body = UI.openSheet(isEdit ? 'Edit Section Course' : 'Add Section Course', `
      <div class="grid-2">
        <div class="field"><label>Course Code</label><input class="input" id="mcCode" value="${escHtml(existing?.code || '')}" placeholder="COMP 006" /></div>
        <div class="field"><label>Units</label><input class="input" id="mcUnits" type="number" step="0.5" value="${escHtml(existing?.units ?? 3)}" /></div>
      </div>
      <div class="field"><label>Course Title</label><input class="input" id="mcTitle" value="${escHtml(existing?.title || '')}" placeholder="Data Structures" /></div>
      <div class="field"><label>Professor (Optional)</label><input class="input" id="mcProf" value="${escHtml(existing?.professor || '')}" placeholder="Prof. Name" /></div>
      <div class="field">
        <label>Accent Color</label>
        <div class="row-gap">${COURSE_COLORS.map(col => `<button type="button" data-mcol="${col}" style="width:28px;height:28px;border-radius:50%;background:${col};border:2.5px solid ${col === accent ? '#fff' : 'transparent'}"></button>`).join('')}</div>
      </div>
      <div class="${isEdit ? 'grid-2' : ''}">
        ${isEdit ? `<button class="btn-danger" id="btnDelMc" type="button">Delete</button>` : ''}
        <button class="btn-primary" id="btnSaveMc" style="width:100%" type="button">${isEdit ? 'Save Course' : 'Add to Section'}</button>
      </div>
    `);
    body.querySelectorAll('[data-mcol]').forEach(b => {
      b.onclick = () => { accent = b.dataset.mcol; body.querySelectorAll('[data-mcol]').forEach(x => x.style.borderColor = x.dataset.mcol === accent ? '#fff' : 'transparent'); };
    });
    const del = body.querySelector('#btnDelMc');
    if (del) del.onclick = () => {
      Store.mutate(`Removed ${existing.code} from Section Master`, 'section', (st) => {
        st.sectionMaster.courses = st.sectionMaster.courses.filter(x => x.id !== existing.id);
        st.sectionMaster.sessions = st.sectionMaster.sessions.filter(s => s.masterCourseId !== existing.id);
        SectionSync.recordMasterHistory(st, 'course', existing.code, 'Removed course from Section Master.');
      });
      UI.closeSheet();
      if (onDone) onDone(); else this.render('replace');
    };
    body.querySelector('#btnSaveMc').onclick = () => {
      const code = body.querySelector('#mcCode').value.trim();
      const title = body.querySelector('#mcTitle').value.trim();
      if (!code || !title) return UI.toast('Enter code and title', false);
      const units = Number(body.querySelector('#mcUnits').value) || 3;
      const professor = body.querySelector('#mcProf').value.trim();
      Store.mutate(isEdit ? `Updated section course ${code}` : `Added section course ${code}`, 'section', (st) => {
        if (isEdit) {
          const c = st.sectionMaster.courses.find(x => x.id === existing.id);
          if (c) Object.assign(c, { code, title, units, professor, accentColor: accent });
          SectionSync.recordMasterHistory(st, 'course', code, `Updated course details (${title}).`);
        } else {
          st.sectionMaster.courses.push({ id: uid('mc'), semesterId: st.activeSemesterId, code, title, units, professor, accentColor: accent, maxAbsences: 3 });
          SectionSync.recordMasterHistory(st, 'course', code, `Added ${title} (${units}u) to Section Master.`);
        }
      });
      UI.closeSheet();
      if (onDone) onDone(); else this.render('replace');
    };
  },

  openMasterSessionSheet(onDone = null) {
    const semId = Store.state.activeSemesterId;
    const mCourses = (Store.state.sectionMaster.courses || []).filter(c => c.semesterId === semId);
    if (!mCourses.length) return UI.toast('Add a Section Course first', false);
    let courseId = mCourses[0].id;
    let slots = [{ days: [1], startTime: '09:00', endTime: '10:30', modality: 'onsite', locationOrUrl: '' }];
    const dayLabels = ['Su','M','Tu','W','Th','F','Sa'];

    const draw = () => {
      const curC = mCourses.find(c => c.id === courseId) || mCourses[0];
      const body = UI.openSheet('Add Section Schedule Slots', `
        <div class="field"><label>Section Course</label><button class="cselect-trigger" id="msCrs" type="button"><span class="truncate">${escHtml(`${curC.code} · ${curC.title}`)}</span>${iconSvg('chevronDown', 14)}</button></div>
        <div class="row-between" style="margin-bottom:8px">
          <span class="section-title">Time Slots (${slots.length})</span>
          <button class="btn-ghost btn-sm" id="msAddSlot" type="button" style="color:var(--teal-text)">${iconSvg('plus', 13)} Slot</button>
        </div>
        ${slots.map((sl, si) => `
          <div class="slot-box">
            <div class="row-between" style="margin-bottom:6px">
              <div class="row-gap" style="flex-wrap:wrap;gap:4px">
                ${dayLabels.map((dl, dIdx) => `<button class="day-chip ${sl.days.includes(dIdx) ? 'active' : ''}" data-ms-day="${si}|${dIdx}" type="button">${dl}</button>`).join('')}
              </div>
              ${slots.length > 1 ? `<button class="icon-btn" data-ms-del="${si}" type="button" style="width:26px;height:26px;color:var(--red)">${iconSvg('close', 12)}</button>` : ''}
            </div>
            <div class="grid-2" style="margin-bottom:6px">
              <div>
                <label class="muted-xs">Start</label>
                <button class="picker-trigger" data-ms-tp="${si}|startTime" type="button" style="min-height:34px;margin-top:2px">
                  <span>${DateUtil.format12h(sl.startTime)}</span>${iconSvg('clock', 13)}
                </button>
              </div>
              <div>
                <label class="muted-xs">End</label>
                <button class="picker-trigger" data-ms-tp="${si}|endTime" type="button" style="min-height:34px;margin-top:2px">
                  <span>${DateUtil.format12h(sl.endTime)}</span>${iconSvg('clock', 13)}
                </button>
              </div>
            </div>
            <div class="grid-2">
              <div><label class="muted-xs">Modality</label><button class="cselect-trigger" data-ms-mod="${si}" type="button" style="min-height:34px;margin-top:2px;padding:4px 9px;font-size:12px"><span>${sl.modality === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 12)}</button></div>
              <div><label class="muted-xs">Room / Link (Optional)</label><input class="input" data-ms-f="${si}|locationOrUrl" value="${escHtml(sl.locationOrUrl)}" placeholder="Optional" style="min-height:34px;margin-top:2px" /></div>
            </div>
          </div>
        `).join('')}
        <button class="btn-primary" id="btnSaveMs" style="width:100%" type="button">Publish Schedule to Section</button>
      `, 'master_sched_form');

      body.querySelector('#msCrs').onclick = (e) => UI.openPopover(e.currentTarget, mCourses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === courseId })), (p) => { courseId = p.id; draw(); });
      body.querySelector('#msAddSlot').onclick = () => { slots.push({ days: [4], startTime: '13:30', endTime: '15:30', modality: 'onsite', locationOrUrl: '' }); draw(); };
      body.querySelectorAll('[data-ms-del]').forEach(b => { b.onclick = () => { slots.splice(Number(b.dataset.msDel), 1); draw(); }; });
      body.querySelectorAll('[data-ms-day]').forEach(b => {
        b.onclick = () => {
          const [si, d] = b.dataset.msDay.split('|').map(Number);
          const arr = slots[si].days;
          slots[si].days = arr.includes(d) ? arr.filter(x => x !== d) : [...arr, d].sort((a, b2) => a - b2);
          draw();
        };
      });
      body.querySelectorAll('[data-ms-f]').forEach(inp => {
        inp.oninput = () => { const [si, f] = inp.dataset.msF.split('|'); slots[Number(si)][f] = inp.value; };
      });
      body.querySelectorAll('[data-ms-tp]').forEach(b => {
        b.onclick = () => {
          const [si, f] = b.dataset.msTp.split('|');
          UI.openTimePicker(slots[Number(si)][f], (hhmm) => { slots[Number(si)][f] = hhmm; draw(); }, { title: f === 'startTime' ? 'Start Time' : 'End Time' });
        };
      });
      body.querySelectorAll('[data-ms-mod]').forEach(b => {
        b.onclick = (e) => {
          const si = Number(b.dataset.msMod);
          UI.openPopover(e.currentTarget, [{ id: 'onsite', label: 'Onsite', active: slots[si].modality === 'onsite' }, { id: 'online', label: 'Online', active: slots[si].modality === 'online' }], (p) => { slots[si].modality = p.id; draw(); });
        };
      });
      body.querySelector('#btnSaveMs').onclick = () => {
        const valid = slots.filter(s => s.days.length);
        if (!valid.length) return UI.toast('Select at least one day', false);
        const count = valid.reduce((a, s) => a + s.days.length, 0);
        Store.mutate(`Published ${count} schedule slot${count === 1 ? '' : 's'} to Section`, 'section', (st) => {
          for (const sl of valid) {
            for (const d of sl.days) {
              st.sectionMaster.sessions.push({
                id: uid('ms'), semesterId: st.activeSemesterId, masterCourseId: courseId,
                dayOfWeek: d, startTime: sl.startTime || '09:00', endTime: sl.endTime || '10:30',
                modality: sl.modality || 'onsite', locationOrUrl: (sl.locationOrUrl || '').trim()
              });
            }
          }
          SectionSync.recordMasterHistory(st, 'schedule', `${curC.code} Schedule`, `Added ${count} recurring class slot${count === 1 ? '' : 's'}.`);
        });
        UI.closeSheet();
        if (onDone) onDone(); else this.render('replace');
      };
    };
    draw();
  },

  openPostAnnouncementSheet(onDone = null) {
    const body = UI.openSheet('Post Section Announcement', `
      <div class="muted-xs" style="margin-bottom:10px">Broadcasting an announcement immediately refreshes synced student environments (bypassing the ${SectionSync.formatCycleLabel(Store.state.section.syncIntervalHours)} cycle) and pins it at the top of the Dashboard.</div>
      <div class="field"><label>Headline</label><input class="input" id="annTitle" placeholder="e.g., Room Transfer or Exam Schedule Update" /></div>
      <div class="field"><label>Details</label><textarea class="textarea" id="annBody" rows="4" placeholder="Write the announcement details..."></textarea></div>
      <button class="btn-primary" id="btnBroadcastAnn" style="width:100%" type="button">${iconSvg('bell', 15)} Broadcast &amp; Force Sync</button>
    `);
    body.querySelector('#btnBroadcastAnn').onclick = () => {
      const title = body.querySelector('#annTitle').value.trim();
      const text = body.querySelector('#annBody').value.trim();
      if (!title) return UI.toast('Enter an announcement headline', false);
      const today = getPhtParts().isoDate;
      Store.mutate(`Announcement posted: ${title}`, 'section', (st) => {
        const ann = {
          id: uid('ann'), semesterId: st.activeSemesterId, title, body: text,
          authorName: RBAC.currentActorName(), authorRole: RBAC.currentRoleLabel(),
          dateIso: today, createdAt: new Date().toISOString()
        };
        st.sectionMaster.announcements.unshift(ann);
        SectionSync.recordMasterHistory(st, 'announcement', title, text || 'Broadcasted announcement & triggered auto-sync.');
      }, { silentToast: true });
      SectionSync.syncNow({ force: true, silent: false, fromAnnouncement: true });
      UI.toast('Announcement broadcasted & section synced', false);
      UI.closeSheet();
      if (onDone) onDone(); else this.render('replace');
    };
  },

  openSectionHistory(navMode = 'auto') {
    UI.setDrawer(false);
    const today = getPhtParts().isoDate;
    if (this.histCalYear === null) {
      this.histCalYear = Number(today.slice(0, 4));
      this.histCalMonth = Number(today.slice(5, 7)) - 1;
    }
    const semId = Store.state.activeSemesterId;
    const allLogs = (Store.state.sectionMaster?.history || []).filter(h => h.semesterId === semId);

    const renderLogCard = (h) => {
      const badgeTone = h.kind === 'announcement' ? 'teal' : h.kind === 'schedule' ? 'amber' : h.kind === 'task' ? 'cyan' : 'purple';
      return `<div class="card" style="padding:11px 12px;margin-bottom:8px">
        <div class="row-between">
          <span class="badge ${badgeTone}">${escHtml((h.kind || 'update').toUpperCase())}</span>
          <span class="muted-xs">${escHtml(h.actorName)} · ${escHtml(h.actorRole)}</span>
        </div>
        <strong style="display:block;font-size:13.5px;margin-top:5px">${escHtml(h.title)}</strong>
        ${h.summary ? `<div class="muted" style="margin-top:3px;white-space:pre-wrap">${escHtml(h.summary)}</div>` : ''}
      </div>`;
    };

    let bodyHtml = '';
    if (this.histView === 'list') {
      const grouped = {};
      allLogs.forEach(h => {
        const d = h.dateIso || (h.timestamp || '').slice(0, 10) || today;
        if (!grouped[d]) grouped[d] = [];
        grouped[d].push(h);
      });
      const sortedDates = Object.keys(grouped).sort((a, b) => b.localeCompare(a));
      bodyHtml = sortedDates.length
        ? sortedDates.map(d => `
            <div class="section-head"><span class="section-title">${d === today ? `Today · ${DateUtil.formatShort(d)}` : `${DateUtil.shortDay(d)}, ${DateUtil.formatShort(d)} (${d})`}</span></div>
            ${grouped[d].map(renderLogCard).join('')}
          `).join('')
        : '<div class="card muted">No section changes or announcements logged yet.</div>';
    } else {
      const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
      const firstDow = new Date(Date.UTC(this.histCalYear, this.histCalMonth, 1)).getUTCDay();
      const daysInMo = new Date(Date.UTC(this.histCalYear, this.histCalMonth + 1, 0)).getUTCDate();
      const startCell = DateUtil.addDays(`${this.histCalYear}-${String(this.histCalMonth + 1).padStart(2, '0')}-01`, -firstDow);
      const totalCells = Math.ceil((firstDow + daysInMo) / 7) * 7;
      if (!this.histSelectedDate) this.histSelectedDate = today;

      const byDate = {};
      allLogs.forEach(h => {
        const d = h.dateIso || (h.timestamp || '').slice(0, 10);
        if (!byDate[d]) byDate[d] = { ann: false, chg: false };
        if (h.kind === 'announcement') byDate[d].ann = true; else byDate[d].chg = true;
      });

      const cells = [];
      for (let i = 0; i < totalCells; i++) {
        const iso = DateUtil.addDays(startCell, i);
        const inMo = Number(iso.slice(5, 7)) - 1 === this.histCalMonth;
        const marks = byDate[iso];
        cells.push(`<button class="cal-cell ${inMo ? '' : 'out'} ${iso === today ? 'today' : ''} ${iso === this.histSelectedDate ? 'selected' : ''}" data-hcal="${iso}" type="button">
          <span>${Number(iso.slice(8))}</span>
          <span class="cal-dots">
            ${marks?.ann ? '<span class="cal-dot" style="background:var(--teal-bright)"></span>' : ''}
            ${marks?.chg ? '<span class="cal-dot" style="background:var(--amber)"></span>' : ''}
          </span>
        </button>`);
      }

      const dayLogs = allLogs.filter(h => (h.dateIso || (h.timestamp || '').slice(0, 10)) === this.histSelectedDate);
      bodyHtml = `
        <div class="card" style="padding:10px;margin-bottom:10px">
          <div class="row-between" style="margin-bottom:8px">
            <button class="icon-btn" id="btnHPrevMo" type="button">${iconSvg('chevronLeft', 16)}</button>
            <strong style="font-size:14px">${months[this.histCalMonth]} ${this.histCalYear}</strong>
            <button class="icon-btn" id="btnHNextMo" type="button">${iconSvg('chevronRight', 16)}</button>
          </div>
          <div class="cal-grid">
            ${['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => `<div class="cal-dow">${d}</div>`).join('')}
            ${cells.join('')}
          </div>
          <div class="row-gap muted-xs" style="justify-content:center;margin-top:8px">
            <span class="row-gap"><span class="cal-dot" style="background:var(--teal-bright)"></span>Announcements</span>
            <span class="row-gap"><span class="cal-dot" style="background:var(--amber)"></span>Environment Changes</span>
          </div>
        </div>
        <div class="section-head"><span class="section-title">${DateUtil.shortDay(this.histSelectedDate)}, ${DateUtil.formatShort(this.histSelectedDate)} (${dayLogs.length})</span></div>
        ${dayLogs.length ? dayLogs.map(renderLogCard).join('') : '<div class="card muted">No section activity on this date.</div>'}
      `;
    }

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnSHBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Section History</strong>
        <span class="badge">${allLogs.length}</span>
      </div>
      <div class="sub-body">
        <div class="seg-bar cols-2" style="margin-bottom:12px">
          <button class="seg-btn ${this.histView === 'list' ? 'active' : ''}" data-hview="list" type="button">By Date</button>
          <button class="seg-btn ${this.histView === 'calendar' ? 'active' : ''}" data-hview="calendar" type="button">Calendar</button>
        </div>
        ${bodyHtml}
      </div>
    `, (mode) => this.openSectionHistory(mode || 'replace'), 'sec_history', navMode);

    el.querySelector('#btnSHBack').onclick = () => UI.closeSubView();
    el.querySelectorAll('[data-hview]').forEach(b => { b.onclick = () => { this.histView = b.dataset.hview; this.openSectionHistory('replace'); }; });
    const prevMo = el.querySelector('#btnHPrevMo');
    if (prevMo) prevMo.onclick = () => { if (this.histCalMonth === 0) { this.histCalMonth = 11; this.histCalYear--; } else this.histCalMonth--; this.openSectionHistory('replace'); };
    const nextMo = el.querySelector('#btnHNextMo');
    if (nextMo) nextMo.onclick = () => { if (this.histCalMonth === 11) { this.histCalMonth = 0; this.histCalYear++; } else this.histCalMonth++; this.openSectionHistory('replace'); };
    el.querySelectorAll('[data-hcal]').forEach(b => { b.onclick = () => { this.histSelectedDate = b.dataset.hcal; this.openSectionHistory('replace'); }; });
  },

  openCreateSectionSheet(onDone = null) {
    const body = UI.openSheet('Create & Host Section', `
      <div class="field"><label>Section Name</label><input class="input" id="csName" placeholder="e.g., BSIT 2-2" /></div>
      <div class="field"><label>Program / School (Optional)</label><input class="input" id="csProg" placeholder="e.g., PUP Sta. Mesa · CCIS" /></div>
      <div class="field"><label>Your Display Name (Section Admin)</label><input class="input" id="csHost" placeholder="e.g., Van Bajao" /></div>
      <label class="row-gap" style="margin:4px 0 12px;font-size:12.5px;color:var(--text-2);cursor:pointer">
        <input type="checkbox" id="csSeedMaster" checked />
        <span>Seed Section Master with my current courses &amp; schedule</span>
      </label>
      <button class="btn-primary" id="btnCreateSec" style="width:100%" type="button">Create &amp; Host Section</button>
    `);
    body.querySelector('#btnCreateSec').onclick = () => {
      const name = body.querySelector('#csName').value.trim();
      const prog = body.querySelector('#csProg').value.trim();
      const host = body.querySelector('#csHost').value.trim() || 'Section Admin';
      const seedMaster = body.querySelector('#csSeedMaster')?.checked;
      if (!name) return UI.toast('Enter a section name', false);
      const joinCode = this.generateCode('CEN', name);
      const slug = name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'section';
      Store.mutate(`Created section ${name}`, 'section', (st) => {
        st.section.joined = true;
        st.section.name = name;
        st.section.program = prog;
        st.section.joinCode = joinCode;
        st.section.inboundEmail = `sec-${slug}@in.cenisco.app`;
        st.section.activeRole = 'section_admin';
        st.section.currentUserId = 'mem_me';
        st.section.syncEnabled = true;
        st.roster = [{ id: 'mem_me', name: host, role: 'section_admin', beadleCourseId: null, status: 'active', skills: ['Leader'] }];
        st.sectionMaster = createBlankSectionMaster();
        if (seedMaster) {
          const semId = st.activeSemesterId;
          const mapC = {};
          st.courses.filter(c => c.semesterId === semId).forEach(c => {
            const mcid = uid('mc'); mapC[c.id] = mcid;
            c.masterId = mcid; c.scope = 'section'; c.localLocked = false;
            st.sectionMaster.courses.push({ id: mcid, semesterId: semId, code: c.code, title: c.title, units: c.units, professor: c.professor || '', accentColor: c.accentColor, maxAbsences: c.maxAbsences || 3 });
          });
          st.sessions.filter(s => s.semesterId === semId && (!s.blockType || s.blockType === 'class')).forEach(s => {
            if (!mapC[s.courseId]) return;
            const msid = uid('ms');
            s.masterId = msid; s.scope = 'section'; s.localLocked = false;
            st.sectionMaster.sessions.push({ id: msid, semesterId: semId, masterCourseId: mapC[s.courseId], dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, modality: s.modality, locationOrUrl: s.locationOrUrl || '' });
          });
        }
        SectionSync.recordMasterHistory(st, 'course', `Created ${name}`, `${host} hosted section ${name} (${joinCode}).`);
      });
      UI.closeSheet();
      if (onDone) onDone(); else this.render('replace');
    };
  },

  openAddMemberSheet() {
    const semId = Store.state.activeSemesterId;
    const mCourses = (Store.state.sectionMaster.courses || []).filter(c => c.semesterId === semId);
    let role = 'student';
    let beadleCourseId = mCourses[0]?.id || null;
    const body = UI.openSheet('Add Member / Appoint Role', `
      <div class="field"><label>Full Name</label><input class="input" id="amName" placeholder="e.g., Prof. R. Santos or Kurt Mendoza" /></div>
      <div class="field"><label>Email (Optional)</label><input class="input" id="amEmail" type="email" placeholder="name@school.edu.ph" /></div>
      <div class="field">
        <label>Appoint Role</label>
        <button class="cselect-trigger" id="amRole" type="button"><span id="amRoleLbl">Student</span>${iconSvg('chevronDown', 14)}</button>
      </div>
      <div class="field" id="amCourseWrap" hidden>
        <label>Assigned Section Course</label>
        <button class="cselect-trigger" id="amCourse" type="button"><span id="amCourseLbl">${escHtml(mCourses[0]?.code || 'Select Course')}</span>${iconSvg('chevronDown', 14)}</button>
      </div>
      <button class="btn-primary" id="btnSaveAddMem" style="width:100%" type="button">Add to Section Roster</button>
    `);
    body.querySelector('#amRole').onclick = (e) => {
      UI.openPopover(e.currentTarget, ROLES.map(r => ({ id: r.id, label: r.label, active: r.id === role })), (p) => {
        role = p.id;
        body.querySelector('#amRoleLbl').textContent = p.label;
        body.querySelector('#amCourseWrap').hidden = !(role === 'subject_beadle' || role === 'professor') || !mCourses.length;
      });
    };
    body.querySelector('#amCourse').onclick = (e) => {
      UI.openPopover(e.currentTarget, mCourses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === beadleCourseId })), (p) => {
        beadleCourseId = p.id; body.querySelector('#amCourseLbl').textContent = p.label;
      });
    };
    body.querySelector('#btnSaveAddMem').onclick = () => {
      const name = body.querySelector('#amName').value.trim();
      const email = body.querySelector('#amEmail').value.trim();
      if (!name) return UI.toast('Enter member name', false);
      Store.mutate(`Appointed ${name} (${(ROLES.find(r => r.id === role) || ROLES[4]).label})`, 'section', (st) => {
        st.roster.push({
          id: uid('mem'), name, email, role,
          beadleCourseId: (role === 'subject_beadle' || role === 'professor') ? beadleCourseId : null,
          status: 'active', skills: role === 'group_leader' ? ['Leader'] : []
        });
      });
      UI.closeSheet(); this.render('replace');
    };
  },

  renderRosterHtml() {
    const cMap = Object.fromEntries((Store.state.sectionMaster?.courses || []).map(c => [c.id, c.code]));
    return Store.state.roster.map(m => {
      const roleLbl = (ROLES.find(r => r.id === m.role) || ROLES[4]).label;
      const scopeTxt = (m.role === 'subject_beadle' || m.role === 'professor') && m.beadleCourseId ? ` · ${cMap[m.beadleCourseId] || 'Course'}` : '';
      return `<button class="card" data-roster-id="${m.id}" type="button" style="width:100%;text-align:left;padding:11px;margin-bottom:8px;opacity:${m.status === 'dropped' ? 0.5 : 1}">
        <div class="row-between">
          <div style="min-width:0">
            <strong class="truncate">${escHtml(m.name)}</strong>
            ${m.status === 'dropped' ? '<span class="badge red" style="margin-left:6px">Dropped</span>' : ''}
            ${m.email ? `<div class="muted-xs truncate">${escHtml(m.email)}</div>` : ''}
          </div>
          <span class="badge ${m.role === 'professor' ? 'amber' : m.role === 'section_admin' ? 'teal' : ''}">${escHtml(roleLbl + scopeTxt)}</span>
        </div>
        ${(m.skills || []).length ? `<div class="row-gap" style="margin-top:6px;flex-wrap:wrap">${m.skills.map(sk => `<span class="badge cyan">${escHtml(sk)}</span>`).join('')}</div>` : ''}
      </button>`;
    }).join('') || '<div class="card muted">No roster entries yet.</div>';
  },

  renderSuggestionsHtml(pending) {
    return pending.length ? pending.map(s => {
      const canApp = RBAC.can('approveSuggestion', s.courseId);
      return `<div class="card" style="padding:12px;margin-bottom:9px">
        <div class="row-between">
          <strong class="truncate" style="font-size:13px">${escHtml(s.title)}</strong>
          <span class="badge amber">${escHtml(s.proposedField)}</span>
        </div>
        <div class="muted" style="margin-top:4px">Proposed: <strong style="color:var(--text)">${escHtml(s.proposedValue)}</strong></div>
        <div class="muted-xs" style="margin-top:2px">By ${escHtml(s.suggestedBy)} · ${escHtml(s.reason || 'No note')}</div>
        ${canApp ? `
          <div class="grid-2" style="margin-top:10px">
            <button class="btn-ghost btn-sm" data-sug-no="${s.id}" type="button">Dismiss</button>
            <button class="btn-primary btn-sm" data-sug-ok="${s.id}" type="button">Approve &amp; Apply</button>
          </div>
        ` : '<div class="muted-xs" style="margin-top:6px">Awaiting officer approval</div>'}
      </div>`;
    }).join('') : '<div class="card muted">No pending deadline or schedule suggestions.</div>';
  },

  resolveSuggestion(sugId, approve) {
    const sug = Store.state.suggestions.find(s => s.id === sugId);
    if (!sug) return;
    Store.mutate(approve ? `Approved fix for ${sug.title}` : 'Dismissed suggestion', 'section', (st) => {
      const target = st.suggestions.find(s => s.id === sugId);
      if (!target) return;
      target.status = approve ? 'approved' : 'dismissed';
      if (approve && target.entityType === 'task') {
        const localT = st.tasks.find(x => x.id === target.entityId);
        const masterT = localT?.masterId ? st.sectionMaster.tasks.find(x => x.id === localT.masterId) : null;
        if (masterT && target.proposedField === 'dueAt') {
          masterT.dueAt = target.proposedValue;
          SectionSync.recordMasterHistory(st, 'task', masterT.title, `Approved suggestion from ${target.suggestedBy}: Due ${DateUtil.formatShort(target.proposedValue.slice(0, 10))}`);
        } else if (localT && target.proposedField === 'dueAt') {
          localT.dueAt = target.proposedValue;
        }
      }
    });
    this.render('replace');
  },

  openMemberSheet(memberId) {
    const m = Store.state.roster.find(x => x.id === memberId);
    if (!m) return;
    const canAssign = RBAC.can('assignRoles');
    const semId = Store.state.activeSemesterId;
    const mCourses = (Store.state.sectionMaster.courses || []).filter(c => c.semesterId === semId);
    let role = m.role;
    let beadleCourseId = m.beadleCourseId || (mCourses[0]?.id || null);
    let status = m.status || 'active';
    let skills = new Set(m.skills || []);
    const isSelf = memberId === Store.state.section.currentUserId;

    const body = UI.openSheet(m.name, `
      <div class="field">
        <label>Appointed Role</label>
        <button class="cselect-trigger" id="msRole" type="button" ${canAssign ? '' : 'disabled'}>
          <span id="msRoleLbl">${(ROLES.find(r => r.id === role) || ROLES[4]).label}</span>${iconSvg('chevronDown', 14)}
        </button>
      </div>
      <div class="field" id="msBeadleWrap" ${(role === 'subject_beadle' || role === 'professor') && mCourses.length ? '' : 'hidden'}>
        <label>Assigned Course</label>
        <button class="cselect-trigger" id="msCourse" type="button"><span id="msCourseLbl">${escHtml(mCourses.find(c => c.id === beadleCourseId)?.code || 'Select Course')}</span>${iconSvg('chevronDown', 14)}</button>
      </div>
      <div class="field">
        <label>Skill / Role Tags (Groupings Randomizer)</label>
        <div class="row-gap" style="flex-wrap:wrap">
          ${SKILL_TAGS.map(t => `<button class="chip ${skills.has(t) ? 'active' : ''}" data-sk="${t}" type="button">${t}</button>`).join('')}
        </div>
      </div>
      <div class="switch-row">
        <div><strong style="font-size:13px">Active Enrollment</strong><div class="muted-xs">Dropped students are excluded from groupings</div></div>
        <button class="toggle ${status === 'active' ? 'on' : ''}" id="msActiveTog" type="button"></button>
      </div>
      <div class="${canAssign && !isSelf ? 'grid-2' : ''}" style="margin-top:12px">
        ${canAssign && !isSelf ? `<button class="btn-danger" id="btnDelMem" type="button">Remove</button>` : ''}
        <button class="btn-primary" id="btnSaveMem" style="width:100%" type="button">Save Member</button>
      </div>
    `);

    if (canAssign) {
      body.querySelector('#msRole').onclick = (e) => {
        UI.openPopover(e.currentTarget, ROLES.map(r => ({ id: r.id, label: r.label, active: r.id === role })), (p) => {
          role = p.id; body.querySelector('#msRoleLbl').textContent = p.label;
          body.querySelector('#msBeadleWrap').hidden = !((role === 'subject_beadle' || role === 'professor') && mCourses.length);
        });
      };
      body.querySelector('#msCourse').onclick = (e) => {
        UI.openPopover(e.currentTarget, mCourses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === beadleCourseId })), (p) => {
          beadleCourseId = p.id; body.querySelector('#msCourseLbl').textContent = p.label;
        });
      };
    }
    body.querySelectorAll('[data-sk]').forEach(b => {
      b.onclick = () => {
        if (skills.has(b.dataset.sk)) skills.delete(b.dataset.sk); else skills.add(b.dataset.sk);
        b.classList.toggle('active', skills.has(b.dataset.sk));
      };
    });
    body.querySelector('#msActiveTog').onclick = (e) => {
      status = status === 'active' ? 'dropped' : 'active';
      e.currentTarget.classList.toggle('on', status === 'active');
    };
    const delBtn = body.querySelector('#btnDelMem');
    if (delBtn) delBtn.onclick = () => {
      Store.mutate(`Removed ${m.name} from roster`, 'section', (st) => { st.roster = st.roster.filter(x => x.id !== memberId); });
      UI.closeSheet(); this.render('replace');
    };
    body.querySelector('#btnSaveMem').onclick = () => {
      Store.mutate(`Updated ${m.name}`, 'section', (st) => {
        const t = st.roster.find(x => x.id === memberId);
        if (t) Object.assign(t, { role, beadleCourseId: (role === 'subject_beadle' || role === 'professor') ? beadleCourseId : null, status, skills: Array.from(skills) });
        if (isSelf) st.section.activeRole = role;
      });
      UI.closeSheet(); this.render('replace');
    };
  },

  openJoinCodeSheet(defaultMode = 'section', onDone = null) {
    let mode = defaultMode;
    const body = UI.openSheet('Join with Code', `
      <div class="seg-bar cols-2" style="margin-bottom:12px">
        <button class="seg-btn ${mode === 'section' ? 'active' : ''}" data-jm="section" type="button">Home Section</button>
        <button class="seg-btn ${mode === 'subject' ? 'active' : ''}" data-jm="subject" type="button">Subject Code</button>
      </div>
      <div class="field"><label id="jcLbl">${mode === 'section' ? 'Section Join Code' : 'Standalone Subject Code (Irregular Load)'}</label>
        <input class="input" id="jcInput" placeholder="${mode === 'section' ? 'e.g., CEN-BSIT2-84K' : 'e.g., SUB-OS201-M9'}" />
      </div>
      <div class="field"><label>${mode === 'section' ? 'Section Name' : 'Origin Section Label'}</label>
        <input class="input" id="jcName" placeholder="${mode === 'section' ? 'e.g., BSIT 2-2' : 'e.g., BSIT 2-4'}" />
      </div>
      <div class="field" id="jcMyNameWrap" ${mode === 'section' ? '' : 'hidden'}><label>Your Display Name</label>
        <input class="input" id="jcMyName" placeholder="e.g., Van Bajao" />
      </div>
      <button class="btn-primary" id="btnJoinApply" style="width:100%" type="button">Connect Code</button>
    `);
    body.querySelectorAll('[data-jm]').forEach(b => {
      b.onclick = () => {
        mode = b.dataset.jm;
        body.querySelectorAll('[data-jm]').forEach(x => x.classList.toggle('active', x.dataset.jm === mode));
        body.querySelector('#jcLbl').textContent = mode === 'section' ? 'Section Join Code' : 'Standalone Subject Code (Irregular Load)';
        body.querySelector('#jcMyNameWrap').hidden = mode !== 'section';
      };
    });
    body.querySelector('#btnJoinApply').onclick = () => {
      const code = body.querySelector('#jcInput').value.trim().toUpperCase();
      const name = body.querySelector('#jcName').value.trim() || 'Linked Section';
      const myName = body.querySelector('#jcMyName')?.value.trim() || 'You';
      if (!code) return UI.toast('Enter a join code', false);
      Store.mutate(mode === 'section' ? `Joined ${name}` : `Enrolled subject ${code}`, 'section', (st) => {
        if (mode === 'section') {
          st.section.joined = true; st.section.name = name; st.section.joinCode = code;
          st.section.activeRole = 'student';
          st.section.syncEnabled = true;
          st.section.inboundEmail = `sec-${name.toLowerCase().replace(/[^a-z0-9]/g, '')}@in.cenisco.app`;
          if (!st.roster.some(m => m.id === st.section.currentUserId)) {
            st.roster.push({ id: st.section.currentUserId, name: myName, role: 'student', status: 'active', skills: [] });
          }
        } else {
          const cid = uid('crs');
          st.courses.push({
            id: cid, semesterId: st.activeSemesterId, scope: 'section',
            code: code.replace(/^SUB-/, '').split('-')[0] || 'SUBJ 101', title: `Cross-Enrolled (${name})`,
            units: 3, professor: 'Shared Section Prof', accentColor: '#06b6d4', maxAbsences: 3,
            subjectJoinCode: code, grading: { base: 0, targetGrade: 1.50, criteria: [] }, materials: []
          });
          st.section.crossSubjectCodes.push({ code, courseId: cid, fromSection: name });
        }
      });
      UI.closeSheet();
      if (onDone) onDone(); else this.render('replace');
    };
  },

  openDetachGuard() {
    const body = UI.openSheet('Leave Section?', `
      <p class="muted" style="margin-top:0">Choose what happens to tasks and courses synced from <strong>${escHtml(Store.state.section.name)}</strong>:</p>
      <div class="field"><button class="btn-primary" id="btnKeepCopy" style="width:100%" type="button">Keep Synced Items as Personal Copies</button></div>
      <button class="btn-danger" id="btnWipeSynced" style="width:100%" type="button">Remove Synced Section Items</button>
    `);
    body.querySelector('#btnKeepCopy').onclick = () => {
      Store.mutate('Left section (kept personal copies)', 'section', (st) => {
        st.section.joined = false;
        st.courses.forEach(c => { if (c.scope === 'section') { c.scope = 'personal'; c.masterId = null; c.localLocked = false; } });
        st.sessions.forEach(s => { if (s.scope === 'section') { s.scope = 'personal'; s.masterId = null; s.localLocked = false; } });
        st.tasks.forEach(t => { if (t.scope === 'section') { t.scope = 'personal'; t.masterId = null; t.localLocked = false; } });
      });
      UI.closeSheet(); this.render('replace');
    };
    body.querySelector('#btnWipeSynced').onclick = () => {
      Store.mutate('Left section & removed synced items', 'section', (st) => {
        st.section.joined = false;
        st.courses = st.courses.filter(c => c.scope !== 'section');
        st.sessions = st.sessions.filter(s => s.scope !== 'section');
        st.tasks = st.tasks.filter(t => t.scope !== 'section');
      });
      UI.closeSheet(); this.render('replace');
    };
  },

  openAuditForEntity(entityType, entityId) {
    const list = Store.scoped('auditLogs').filter(a => a.entityType === entityType && a.entityId === entityId);
    UI.openSheet('Change Audit Trail', list.length ? list.map(a => `
      <div class="card" style="padding:11px;margin-bottom:8px">
        <div class="row-between"><strong class="truncate" style="font-size:13px">${escHtml(a.title)}</strong><span class="badge">${escHtml(a.actorRole)}</span></div>
        <div class="muted" style="margin-top:4px">${escHtml(a.field)}: <span class="strike">${escHtml(a.before)}</span> → <strong style="color:var(--teal-text)">${escHtml(a.after)}</strong></div>
        <div class="muted-xs" style="margin-top:2px">${escHtml(a.actorName)} · ${escHtml(a.reason || '')}</div>
      </div>
    `).join('') : '<div class="card muted">No edits logged for this item.</div>');
  },

  openSuggestCorrection(entityType, entityId, courseId, title) {
    let sugDue = `${getPhtParts().isoDate}T23:59:00+08:00`;
    const fmtDue = (iso) => iso ? `${DateUtil.shortDay(iso.slice(0, 10))}, ${DateUtil.formatShort(iso.slice(0, 10))} · ${DateUtil.format12h(iso.slice(11, 16) || '23:59')}` : 'Select date & time';
    const body = UI.openSheet('Suggest Correction', `
      <div style="font-weight:700;margin-bottom:10px">${escHtml(title)}</div>
      <div class="field">
        <label>Proposed Due Date / Schedule Fix</label>
        <button class="picker-trigger" id="sugValBtn" type="button" style="min-height:42px">
          <span id="sugValLbl">${escHtml(fmtDue(sugDue))}</span>${iconSvg('calendar', 14)}
        </button>
      </div>
      <div class="field"><label>Reason / Proof</label><textarea class="textarea" id="sugReason" rows="3" placeholder="e.g., Prof announced extension in class GC..."></textarea></div>
      <button class="btn-primary" id="btnSendSug" style="width:100%" type="button">Submit to Officers</button>
    `);
    body.querySelector('#sugValBtn').onclick = () => {
      UI.openDateTimePicker(sugDue, (val) => {
        sugDue = val || '';
        body.querySelector('#sugValLbl').textContent = fmtDue(sugDue);
      }, { title: 'Proposed Date & Time', defaultTime: '23:59' });
    };
    body.querySelector('#btnSendSug').onclick = () => {
      const reason = body.querySelector('#sugReason').value.trim();
      if (!sugDue) return UI.toast('Pick a proposed date/time', false);
      Store.mutate('Submitted correction suggestion', 'section', (st) => {
        st.suggestions.unshift({
          id: uid('sug'), semesterId: st.activeSemesterId, courseId, entityType, entityId, title,
          proposedField: 'dueAt', proposedValue: sugDue,
          reason: reason || 'Classmate correction', suggestedBy: RBAC.currentActorName(),
          status: 'pending', createdAt: new Date().toISOString()
        });
      });
      UI.closeSheet();
    };
  }
};

Modules.openClassSectionHub = () => ClassSectionHub.open();
Modules.openSectionEnvironment = (tab) => SectionEnvView.open(tab);
Modules.openSectionHub = () => SectionHub.open();
Modules.openSectionHistory = () => SectionHub.openSectionHistory();
Modules.openAuditForEntity = (t, id) => SectionHub.openAuditForEntity(t, id);
Modules.openSuggestCorrection = (t, id, cid, title) => SectionHub.openSuggestCorrection(t, id, cid, title);
