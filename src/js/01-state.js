const STORAGE_KEY_META = `${APP_SLUG}_meta_v1`;
const STORAGE_KEY_STATE = `${APP_SLUG}_ws_personal_v1`;
const STORAGE_KEY_REAL_BAK = `${APP_SLUG}_real_backup_before_dummy_v1`;
const STORAGE_KEY_PREMIG = (ver) => `${APP_SLUG}_backup_personal_v${ver}`;

const StorageAdapter = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, val) { try { localStorage.setItem(key, val); return true; } catch { return false; } },
  remove(key) { try { localStorage.removeItem(key); } catch {} }
};

function createBlankSectionMaster() {
  return {
    courses: [],
    sessions: [],
    tasks: [],
    announcements: [],
    history: [],
    updatedAt: null
  };
}

function createBlankWorkspace() {
  const semId = 'sem_default';
  return {
    schemaVersion: SCHEMA_VERSION,
    activeSemesterId: semId,
    semesters: [{
      id: semId, name: '1st Sem 2026-27',
      startDate: '', endDate: '', status: 'active', archivedAt: null
    }],
    courses: [],
    sessions: [],
    sessionOverrides: [],
    tasks: [],
    attendance: [],
    pinnedNotes: {},
    section: {
      joined: false, name: '', program: '', joinCode: '', inboundEmail: '',
      crossSubjectCodes: [], activeRole: 'section_admin', beadleCourseId: null, currentUserId: 'mem_me',
      syncEnabled: true,
      syncIntervalHours: 6,
      lastSectionSyncAt: null,
      lastSeenMasterUpdatedAt: null,
      recentSyncChangeCount: 0,
      recentChangesDismissed: false,
      dismissedAnnouncementIds: [],
      deletedMasterIds: { courses: [], sessions: [], tasks: [] }
    },
    sectionMaster: createBlankSectionMaster(),
    roster: [],
    auditLogs: [],
    suggestions: [],
    groupingRuns: [],
    sync: {
      icsSubscriptions: [], classroomConnected: false,
      liteCommuteMode: false, profMode: false, lastSyncAt: null, conflicts: []
    },
    changeHistory: [],
    pendingSyncQueue: []
  };
}

function createDummyWorkspace() {
  const today = getPhtParts().isoDate;
  const addD = (n) => {
    const [y, m, d] = today.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  };
  const base = createBlankWorkspace();
  const semId = 'sem_dummy_26_1';
  base.semesters = [
    { id: semId, name: '1st Sem 2026-27', startDate: '2026-08-17', endDate: '2026-12-23', status: 'active', archivedAt: null },
    { id: 'sem_dummy_25_2', name: '2nd Sem 2025-26', startDate: '2026-01-19', endDate: '2026-05-30', status: 'archived', archivedAt: '2026-06-05T00:00:00+08:00' }
  ];
  base.activeSemesterId = semId;

  base.section = Object.assign(base.section, {
    joined: true, name: 'BSIT 2-2', program: 'PUP Sta. Mesa · CCIS',
    joinCode: 'CEN-BSIT2-22K', inboundEmail: 'sec-bsit22@in.cenisco.app',
    activeRole: 'section_admin', beadleCourseId: 'mc_comp006', currentUserId: 'mem_admin',
    syncEnabled: true, syncIntervalHours: 6,
    lastSectionSyncAt: new Date(Date.now() - 3600000).toISOString(),
    lastSeenMasterUpdatedAt: new Date(Date.now() - 1800000).toISOString(),
    recentSyncChangeCount: 2, recentChangesDismissed: false,
    dismissedAnnouncementIds: [],
    deletedMasterIds: { courses: [], sessions: [], tasks: [] }
  });

  base.roster = [
    { id: 'mem_admin', name: 'Van Bajao', email: 'van@pup.edu.ph', role: 'section_admin', beadleCourseId: null, status: 'active', skills: ['Leader', 'Frontend'] },
    { id: 'mem_prof', name: 'Prof. John Dustin Santos', email: 'jdsantos@pup.edu.ph', role: 'professor', beadleCourseId: 'mc_comp007', status: 'active', skills: [] },
    { id: 'mem_beadle', name: 'Kurt Mendoza', email: 'kurt@pup.edu.ph', role: 'subject_beadle', beadleCourseId: 'mc_comp006', status: 'active', skills: ['Backend', 'Research'] },
    { id: 'mem_student', name: 'Sophia Villanueva', email: 'sophia@pup.edu.ph', role: 'student', beadleCourseId: null, status: 'active', skills: ['Writer', 'Presenter'] },
    { id: 'mem_s2', name: 'Yllaissa Ramos', email: 'ylla@pup.edu.ph', role: 'group_leader', beadleCourseId: null, status: 'active', skills: ['Leader', 'Presenter'] },
    { id: 'mem_s3', name: 'Lei Tolentino', email: 'lei@pup.edu.ph', role: 'student', beadleCourseId: null, status: 'active', skills: ['Backend'] }
  ];

  // Master Section Environment (BSIT 2-2 realistic load)
  base.sectionMaster = {
    updatedAt: new Date(Date.now() - 1800000).toISOString(),
    courses: [
      { id: 'mc_comp006', semesterId: semId, code: 'COMP 006', title: 'Data Structures and Algorithms', units: 3, professor: 'Prof. R. Santos', accentColor: '#14b8a6', maxAbsences: 3 },
      { id: 'mc_comp007', semesterId: semId, code: 'COMP 007', title: 'Operating Systems', units: 3, professor: 'SANTOS, JOHN DUSTIN', accentColor: '#a855f7', maxAbsences: 3 },
      { id: 'mc_comp008', semesterId: semId, code: 'COMP 008', title: 'Data Communications and Networking', units: 3, professor: 'AGUILA, FERMIN', accentColor: '#06b6d4', maxAbsences: 3 },
      { id: 'mc_inte201', semesterId: semId, code: 'INTE 201', title: 'Programming 3 (Structured Programming)', units: 3, professor: 'NAYRE, RACHEL', accentColor: '#f97316', maxAbsences: 3 },
      { id: 'mc_math018', semesterId: semId, code: 'MATH 018', title: 'Linear Algebra with Simulation Software', units: 3, professor: 'Prof. E. Cruz', accentColor: '#f59e0b', maxAbsences: 3 }
    ],
    sessions: [
      { id: 'ms_1', semesterId: semId, masterCourseId: 'mc_comp006', dayOfWeek: 2, startTime: '10:30', endTime: '12:30', modality: 'onsite', locationOrUrl: 'Room E-402' },
      { id: 'ms_2', semesterId: semId, masterCourseId: 'mc_comp006', dayOfWeek: 5, startTime: '10:30', endTime: '13:30', modality: 'onsite', locationOrUrl: 'Lab 204' },
      { id: 'ms_3', semesterId: semId, masterCourseId: 'mc_comp007', dayOfWeek: 5, startTime: '07:30', endTime: '09:00', modality: 'online', locationOrUrl: 'https://meet.google.com/cen-os' },
      { id: 'ms_4', semesterId: semId, masterCourseId: 'mc_comp007', dayOfWeek: 6, startTime: '10:30', endTime: '12:30', modality: 'onsite', locationOrUrl: 'Room S-301' },
      { id: 'ms_5', semesterId: semId, masterCourseId: 'mc_comp008', dayOfWeek: 1, startTime: '13:30', endTime: '15:30', modality: 'onsite', locationOrUrl: 'Cisco Lab' },
      { id: 'ms_6', semesterId: semId, masterCourseId: 'mc_comp008', dayOfWeek: 4, startTime: '13:30', endTime: '16:30', modality: 'onsite', locationOrUrl: 'Cisco Lab' },
      { id: 'ms_7', semesterId: semId, masterCourseId: 'mc_inte201', dayOfWeek: 1, startTime: '17:00', endTime: '19:00', modality: 'online', locationOrUrl: '' },
      { id: 'ms_8', semesterId: semId, masterCourseId: 'mc_inte201', dayOfWeek: 4, startTime: '16:30', endTime: '19:30', modality: 'onsite', locationOrUrl: 'Lab 101' },
      { id: 'ms_9', semesterId: semId, masterCourseId: 'mc_math018', dayOfWeek: 6, startTime: '07:30', endTime: '10:30', modality: 'onsite', locationOrUrl: '' }
    ],
    tasks: [
      { id: 'mt_1', semesterId: semId, masterCourseId: 'mc_comp006', title: 'Lab 4: Binary Search Tree Deletion', activityType: 'Lab', dueAt: `${addD(2)}T23:59:00+08:00`, imTitle: 'BST Spec PDF', imUrl: 'https://example.edu/bst', imNotes: 'Submit C source code and traversal logs.', lockedByProf: false },
      { id: 'mt_2', semesterId: semId, masterCourseId: 'mc_comp007', title: 'CPU Scheduling & Memory Exam', activityType: 'Exam', dueAt: `${addD(4)}T10:30:00+08:00`, imTitle: 'Exam Coverage', imUrl: '', imNotes: 'Covers SJF, Round Robin, Buddy System, and Disk Scheduling.', lockedByProf: true },
      { id: 'mt_3', semesterId: semId, masterCourseId: 'mc_comp008', title: 'Packet Tracer VLSM Subnetting', activityType: 'Assignment', dueAt: `${addD(1)}T18:00:00+08:00`, imTitle: '', imUrl: '', imNotes: 'Upload .pkt file before 6 PM.', lockedByProf: false }
    ],
    announcements: [
      {
        id: 'ann_1', semesterId: semId,
        title: 'COMP 007 Lab Moved to Online Meet This Friday',
        body: 'Prof. Santos announced that Friday 7:30 AM session will be synchronous via Google Meet. Lab 4 deadline stays Sunday 11:59 PM.',
        authorName: 'Van Bajao', authorRole: 'Section Admin',
        dateIso: today, createdAt: new Date(Date.now() - 1800000).toISOString()
      }
    ],
    history: [
      { id: 'sh_1', semesterId: semId, kind: 'announcement', title: 'COMP 007 Lab Moved to Online Meet This Friday', summary: 'Broadcasted announcement & triggered auto-sync.', actorName: 'Van Bajao', actorRole: 'Section Admin', dateIso: today, timestamp: new Date(Date.now() - 1800000).toISOString() },
      { id: 'sh_2', semesterId: semId, kind: 'task', title: 'Lab 4: Binary Search Tree Deletion', summary: 'Updated deadline to ' + DateUtil.formatShort(addD(2)), actorName: 'Kurt Mendoza', actorRole: 'Subject Beadle', dateIso: today, timestamp: new Date(Date.now() - 5400000).toISOString() },
      { id: 'sh_3', semesterId: semId, kind: 'schedule', title: 'COMP 008 · Mon/Thu Slots', summary: 'Assigned Cisco Lab room for Monday & Thursday blocks.', actorName: 'Van Bajao', actorRole: 'Section Admin', dateIso: addD(-1), timestamp: new Date(Date.now() - 86400000).toISOString() },
      { id: 'sh_4', semesterId: semId, kind: 'task', title: 'CPU Scheduling & Memory Exam', summary: 'Posted official exam schedule & coverage.', actorName: 'Prof. John Dustin Santos', actorRole: 'Professor', dateIso: addD(-2), timestamp: new Date(Date.now() - 172800000).toISOString() }
    ]
  };

  // Synced personal copies + rich private grades & attendance for testing Graphs & Override Locking
  base.courses = [
    {
      id: 'crs_comp006', masterId: 'mc_comp006', semesterId: semId, scope: 'section', localLocked: false,
      code: 'COMP 006', title: 'Data Structures and Algorithms', units: 3, professor: 'Prof. R. Santos',
      accentColor: '#14b8a6', maxAbsences: 3,
      grading: {
        base: 0, targetGrade: 1.25,
        criteria: [
          { id: 'cr_1', name: 'Quizzes', weightPct: 25, scores: [{ id: 'sc_1', label: 'Quiz 1 Arrays', earned: 28, max: 30, date: addD(-18) }, { id: 'sc_2', label: 'Quiz 2 Trees', earned: 27, max: 30, date: addD(-7) }] },
          { id: 'cr_2', name: 'Lab Activities', weightPct: 35, scores: [{ id: 'sc_3', label: 'Lab 1 Lists', earned: 49, max: 50, date: addD(-14) }, { id: 'sc_4', label: 'Lab 2 Stacks', earned: 47, max: 50, date: addD(-5) }] },
          { id: 'cr_3', name: 'Midterm Exam', weightPct: 20, scores: [{ id: 'sc_5', label: 'Midterm', earned: 91, max: 100, date: addD(-10) }] },
          { id: 'cr_4', name: 'Final Project', weightPct: 20, scores: [] }
        ]
      },
      materials: [{ id: 'im_1', title: 'BST Traversal Deck', url: 'https://example.edu/bst', status: 'Reviewing', notes: 'Check delete() 2-child case.' }]
    },
    {
      id: 'crs_comp007', masterId: 'mc_comp007', semesterId: semId, scope: 'section', localLocked: false,
      code: 'COMP 007', title: 'Operating Systems', units: 3, professor: 'SANTOS, JOHN DUSTIN',
      accentColor: '#a855f7', maxAbsences: 3,
      grading: {
        base: 50, targetGrade: 1.50,
        criteria: [
          { id: 'cr_o1', name: 'Attendance', weightPct: 10, scores: [{ id: 'sc_o1', label: 'Midterm Period', earned: 10, max: 10, date: addD(-12) }] },
          { id: 'cr_o2', name: 'Problem Sets', weightPct: 40, scores: [{ id: 'sc_o2', label: 'Memory Alloc', earned: 42, max: 50, date: addD(-6) }] },
          { id: 'cr_o3', name: 'Major Exams', weightPct: 50, scores: [{ id: 'sc_o3', label: 'Midterm Exam', earned: 78, max: 100, date: addD(-9) }] }
        ]
      },
      materials: []
    },
    {
      id: 'crs_comp008', masterId: 'mc_comp008', semesterId: semId, scope: 'section', localLocked: false,
      code: 'COMP 008', title: 'Data Communications and Networking', units: 3, professor: 'AGUILA, FERMIN',
      accentColor: '#06b6d4', maxAbsences: 3,
      grading: {
        base: 0, targetGrade: 1.50,
        criteria: [
          { id: 'cr_n1', name: 'Packet Tracer Labs', weightPct: 50, scores: [{ id: 'sc_n1', label: 'Lab 1 LAN', earned: 46, max: 50, date: addD(-11) }, { id: 'sc_n2', label: 'Lab 2 VLAN', earned: 44, max: 50, date: addD(-3) }] },
          { id: 'cr_n2', name: 'Quizzes & Exams', weightPct: 50, scores: [{ id: 'sc_n3', label: 'Midterm', earned: 84, max: 100, date: addD(-8) }] }
        ]
      },
      materials: []
    },
    {
      id: 'crs_inte201', masterId: 'mc_inte201', semesterId: semId, scope: 'section', localLocked: false,
      code: 'INTE 201', title: 'Programming 3 (Structured Programming)', units: 3, professor: 'NAYRE, RACHEL',
      accentColor: '#f97316', maxAbsences: 3,
      grading: {
        base: 0, targetGrade: 1.25,
        criteria: [
          { id: 'cr_i1', name: 'COBOL Exercises', weightPct: 60, scores: [{ id: 'sc_i1', label: 'MP 1 Payroll', earned: 96, max: 100, date: addD(-4) }] },
          { id: 'cr_i2', name: 'Finals', weightPct: 40, scores: [] }
        ]
      },
      materials: []
    },
    {
      id: 'crs_math018', masterId: 'mc_math018', semesterId: semId, scope: 'section', localLocked: false,
      code: 'MATH 018', title: 'Linear Algebra with Simulation Software', units: 3, professor: 'Prof. E. Cruz',
      accentColor: '#f59e0b', maxAbsences: 3,
      grading: {
        base: 60, targetGrade: 1.50,
        criteria: [
          { id: 'cr_m1', name: 'Problem Sets', weightPct: 30, scores: [{ id: 'sc_m1', label: 'PS 1 Matrices', earned: 44, max: 50, date: addD(-13) }] },
          { id: 'cr_m2', name: 'Long Exams', weightPct: 70, scores: [{ id: 'sc_m2', label: 'Exam 1', earned: 36, max: 50, date: addD(-2) }] }
        ]
      },
      materials: []
    }
  ];

  const cByMaster = Object.fromEntries(base.courses.map(c => [c.masterId, c.id]));
  base.sessions = base.sectionMaster.sessions.map(ms => ({
    id: uid('ses'), masterId: ms.id, semesterId: semId, courseId: cByMaster[ms.masterCourseId],
    dayOfWeek: ms.dayOfWeek, startTime: ms.startTime, endTime: ms.endTime,
    modality: ms.modality, locationOrUrl: ms.locationOrUrl, scope: 'section', localLocked: false
  }));

  base.tasks = base.sectionMaster.tasks.map((mt, i) => ({
    id: uid('tsk'), masterId: mt.id, semesterId: semId, courseId: cByMaster[mt.masterCourseId],
    scope: 'section', localLocked: false, title: mt.title, activityType: mt.activityType,
    dueAt: mt.dueAt, completed: false, source: 'section', lockedByProf: mt.lockedByProf,
    imTitle: mt.imTitle, imUrl: mt.imUrl, imNotes: mt.imNotes,
    // Student's private subtasks (section master has none)
    subtasks: i === 0 ? [
      { id: 'st_p1', title: 'Write delete() helper locally', done: true },
      { id: 'st_p2', title: 'Run edge-case tests', done: false }
    ] : []
  }));

  base.attendance = [
    { id: 'att_1', semesterId: semId, courseId: 'crs_comp006', sessionDate: addD(-7), status: 'present' },
    { id: 'att_2', semesterId: semId, courseId: 'crs_comp007', sessionDate: addD(-5), status: 'absent' },
    { id: 'att_3', semesterId: semId, courseId: 'crs_math018', sessionDate: addD(-6), status: 'absent' },
    { id: 'att_4', semesterId: semId, courseId: 'crs_math018', sessionDate: addD(-13), status: 'absent' }
  ];

  return base;
}

const AppMeta = (() => {
  try {
    const raw = StorageAdapter.get(STORAGE_KEY_META);
    const parsed = raw ? JSON.parse(raw) : {};
    const defOrder = ['hero', 'schedule', 'tasks', 'projects', 'pulse', 'pinned'];
    const rawOrd = Array.isArray(parsed.dashboardOrder) ? parsed.dashboardOrder.filter(k => defOrder.includes(k)) : [];
    const mergedOrd = [...rawOrd, ...defOrder.filter(k => !rawOrd.includes(k))];
    return {
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      noAnim: Boolean(parsed.noAnim),
      dummyMode: Boolean(parsed.dummyMode),
      dashboardOrder: mergedOrd,
      otaRepo: DEFAULT_OTA_REPO
    };
  } catch {
    return { theme: 'dark', noAnim: false, dummyMode: false, dashboardOrder: ['hero', 'schedule', 'tasks', 'projects', 'pulse', 'pinned'], otaRepo: DEFAULT_OTA_REPO };
  }
})();

function saveMeta() {
  StorageAdapter.set(STORAGE_KEY_META, JSON.stringify(AppMeta));
}

function migrateState(rawState) {
  const prevVer = Number(rawState.schemaVersion || 0);
  if (prevVer > 0 && prevVer < SCHEMA_VERSION) {
    StorageAdapter.set(STORAGE_KEY_PREMIG(prevVer), JSON.stringify(rawState));
  }
  const fresh = createBlankWorkspace();
  const merged = Object.assign(fresh, rawState);
  merged.section = Object.assign(fresh.section, rawState.section || {});
  if (!merged.section.deletedMasterIds) merged.section.deletedMasterIds = { courses: [], sessions: [], tasks: [] };
  if (!Array.isArray(merged.section.dismissedAnnouncementIds)) merged.section.dismissedAnnouncementIds = [];
  if (merged.section.syncIntervalHours == null) merged.section.syncIntervalHours = 6;
  if (merged.section.syncEnabled == null) merged.section.syncEnabled = true;

  merged.sectionMaster = Object.assign(createBlankSectionMaster(), rawState.sectionMaster || {});
  merged.sync = Object.assign(fresh.sync, rawState.sync || {});
  merged.schemaVersion = SCHEMA_VERSION;

  if (!Array.isArray(merged.semesters) || !merged.semesters.length) merged.semesters = fresh.semesters;
  const fallbackSem = merged.semesters.find(s => s.status === 'active')?.id || merged.semesters[0].id;
  if (!merged.semesters.some(s => s.id === merged.activeSemesterId)) merged.activeSemesterId = fallbackSem;

  ['courses','sessions','sessionOverrides','tasks','attendance','auditLogs','suggestions','groupingRuns'].forEach(key => {
    if (!Array.isArray(merged[key])) merged[key] = [];
    merged[key].forEach(item => { if (item && !item.semesterId) item.semesterId = fallbackSem; });
  });
  ['courses','sessions','tasks','announcements','history'].forEach(key => {
    if (!Array.isArray(merged.sectionMaster[key])) merged.sectionMaster[key] = [];
  });
  // Scrub any legacy nested changeHistory snapshots that caused exponential storage growth
  if (Array.isArray(merged.changeHistory)) {
    merged.changeHistory = merged.changeHistory.slice(0, 40).map(entry => {
      if (!entry || typeof entry.snapshot !== 'string') return entry;
      if (entry.snapshot.length > 180000 || entry.snapshot.includes('"changeHistory":[')) {
        try {
          const parsedSnap = JSON.parse(entry.snapshot);
          delete parsedSnap.changeHistory;
          return { ...entry, snapshot: JSON.stringify(parsedSnap) };
        } catch {
          return { ...entry, snapshot: '' };
        }
      }
      return entry;
    }).filter(e => e && e.snapshot);
  }
  return merged;
}

const Store = {
  state: null,
  rev: 0,
  dirtyTabs: new Set([0, 1, 2, 3]),
  memo: new Map(),
  undoStack: [],

  load() {
    saveMeta();
    const raw = StorageAdapter.get(STORAGE_KEY_STATE);
    if (raw) {
      try { this.state = migrateState(JSON.parse(raw)); }
      catch { this.state = createBlankWorkspace(); }
    } else {
      this.state = createBlankWorkspace();
      this.persist();
    }
    this.undoStack = [];
    this.invalidateAll();
  },

  persist() {
    StorageAdapter.set(STORAGE_KEY_STATE, JSON.stringify(this.state));
  },

  invalidateAll() {
    this.rev++;
    this.memo.clear();
    this.dirtyTabs = new Set([0, 1, 2, 3]);
  },

  memoize(key, fn) {
    const k = `${this.rev}|${key}`;
    if (this.memo.has(k)) return this.memo.get(k);
    const val = fn();
    this.memo.set(k, val);
    return val;
  },

  activeSemester() {
    return this.state.semesters.find(s => s.id === this.state.activeSemesterId) || this.state.semesters[0];
  },

  isReadOnly() {
    const sem = this.activeSemester();
    return Boolean(sem && sem.status === 'archived');
  },

  scoped(collectionKey) {
    const semId = this.state.activeSemesterId;
    return this.memoize(`scoped:${collectionKey}:${semId}`, () =>
      (this.state[collectionKey] || []).filter(item => item.semesterId === semId)
    );
  },

  makeSnapshot() {
    const { changeHistory, ...slim } = this.state;
    return JSON.stringify(slim);
  },

  mutate(summary, section, fn, opts = {}) {
    if (this.isReadOnly() && section !== 'semester') {
      UI.toast('Archived term is read-only', false);
      return false;
    }
    const snapshot = this.makeSnapshot();
    this.undoStack.push({ summary, section, snapshot, ts: Date.now() });
    if (this.undoStack.length > 18) this.undoStack.shift();

    fn(this.state);
    if (!opts.silentHistory) {
      if (!Array.isArray(this.state.changeHistory)) this.state.changeHistory = [];
      this.state.changeHistory.unshift({
        id: uid('chg'), summary, section, date: getPhtParts().isoDate,
        at: new Date().toISOString(), snapshot
      });
      if (this.state.changeHistory.length > 40) this.state.changeHistory.length = 40;
    }

    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
    if (!opts.silentToast) UI.toast(summary, true);
    return true;
  },

  undoLast() {
    const entry = this.undoStack.pop();
    if (!entry || !entry.snapshot) { UI.hideToast(); return; }
    const keepHistory = (this.state.changeHistory || []).slice(1);
    const restored = migrateState(JSON.parse(entry.snapshot));
    restored.changeHistory = keepHistory;
    this.state = restored;
    this.invalidateAll();
    this.persist();
    UI.hideToast();
    UI.renderActiveTab();
    if (UI.subOpen && typeof UI.activeSubRefresh === 'function') UI.activeSubRefresh();
    UI.toast(`Undid: ${entry.summary}`, false);
  },

  revertToSnapshot(snapshotJson, label) {
    if (!snapshotJson) return;
    const keepHistory = this.state.changeHistory || [];
    const restored = migrateState(JSON.parse(snapshotJson));
    restored.changeHistory = keepHistory;
    this.state = restored;
    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
    if (UI.subOpen && typeof UI.activeSubRefresh === 'function') UI.activeSubRefresh();
    UI.toast(`Reverted: ${label}`, false);
  },

  clearCurrentSemesterData() {
    const semId = this.state.activeSemesterId;
    const semName = this.activeSemester()?.name || 'current term';
    this.mutate(`Cleared all data in ${semName}`, 'semester', (st) => {
      st.courses = st.courses.filter(x => x.semesterId !== semId);
      st.sessions = st.sessions.filter(x => x.semesterId !== semId);
      st.sessionOverrides = st.sessionOverrides.filter(x => x.semesterId !== semId);
      st.tasks = st.tasks.filter(x => x.semesterId !== semId);
      st.attendance = st.attendance.filter(x => x.semesterId !== semId);
      st.groupingRuns = st.groupingRuns.filter(x => x.semesterId !== semId);
      delete st.pinnedNotes[semId];
    });
  },

  resetAllData() {
    if (AppMeta.dummyMode) {
      AppMeta.dummyMode = false;
      StorageAdapter.remove(STORAGE_KEY_REAL_BAK);
    }
    AppMeta.dashboardOrder = ['hero', 'schedule', 'tasks', 'projects', 'pulse', 'pinned'];
    saveMeta();
    this.state = createBlankWorkspace();
    this.undoStack = [];
    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
  },

  enterDummyMode() {
    if (!AppMeta.dummyMode) {
      StorageAdapter.set(STORAGE_KEY_REAL_BAK, JSON.stringify(this.state));
      AppMeta.dummyMode = true;
      saveMeta();
    }
    this.state = createDummyWorkspace();
    this.undoStack = [];
    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
  },

  resetDummyMode() {
    if (!AppMeta.dummyMode) return this.enterDummyMode();
    this.state = createDummyWorkspace();
    this.undoStack = [];
    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
  },

  exitDummyMode() {
    const realRaw = StorageAdapter.get(STORAGE_KEY_REAL_BAK);
    AppMeta.dummyMode = false;
    saveMeta();
    if (realRaw) {
      try { this.state = migrateState(JSON.parse(realRaw)); }
      catch { this.state = createBlankWorkspace(); }
      StorageAdapter.remove(STORAGE_KEY_REAL_BAK);
    } else {
      this.state = createBlankWorkspace();
    }
    this.undoStack = [];
    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
  },

  exportBackupJson() {
    return JSON.stringify({
      app: APP_SLUG, version: APP_VERSION, schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(), data: this.state
    }, null, 2);
  },

  importBackupJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    const payload = parsed && parsed.data ? parsed.data : parsed;
    if (!payload || !Array.isArray(payload.semesters)) throw new Error('Invalid Cenisco backup schema.');
    this.state = migrateState(payload);
    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
  }
};
