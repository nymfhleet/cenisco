const STORAGE_KEY_META = `${APP_SLUG}_meta_v1`;
const STORAGE_KEY_STATE = `${APP_SLUG}_ws_personal_v1`;
const STORAGE_KEY_PREMIG = (ver) => `${APP_SLUG}_backup_personal_v${ver}`;

const StorageAdapter = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, val) { try { localStorage.setItem(key, val); return true; } catch { return false; } }
};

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
      joined: false, name: '', joinCode: '', inboundEmail: '',
      crossSubjectCodes: [], activeRole: 'section_admin', beadleCourseId: null, currentUserId: 'mem_me'
    },
    roster: [],
    auditLogs: [],
    suggestions: [],
    groupingRuns: [],
    chatRooms: [],
    chatMessages: [],
    sync: {
      icsSubscriptions: [], classroomConnected: false,
      liteCommuteMode: false, profMode: false, lastSyncAt: null, conflicts: []
    },
    changeHistory: [],
    pendingSyncQueue: []
  };
}

const AppMeta = (() => {
  try {
    const raw = StorageAdapter.get(STORAGE_KEY_META);
    const parsed = raw ? JSON.parse(raw) : {};
    return { theme: parsed.theme === 'light' ? 'light' : 'dark', noAnim: Boolean(parsed.noAnim), otaRepo: String(parsed.otaRepo || ''), otaToken: String(parsed.otaToken || '') };
  } catch {
    return { theme: 'dark', noAnim: false, otaRepo: '', otaToken: '' };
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
  merged.sync = Object.assign(fresh.sync, rawState.sync || {});
  merged.schemaVersion = SCHEMA_VERSION;

  if (!Array.isArray(merged.semesters) || !merged.semesters.length) merged.semesters = fresh.semesters;
  const fallbackSem = merged.semesters.find(s => s.status === 'active')?.id || merged.semesters[0].id;
  if (!merged.semesters.some(s => s.id === merged.activeSemesterId)) merged.activeSemesterId = fallbackSem;

  ['courses','sessions','sessionOverrides','tasks','attendance','auditLogs','suggestions','groupingRuns','chatRooms'].forEach(key => {
    if (!Array.isArray(merged[key])) merged[key] = [];
    merged[key].forEach(item => { if (item && !item.semesterId) item.semesterId = fallbackSem; });
  });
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

  mutate(summary, section, fn) {
    if (this.isReadOnly() && section !== 'semester') {
      UI.toast('Archived term is read-only', false);
      return false;
    }
    const snapshot = JSON.stringify(this.state);
    this.undoStack.push({ summary, section, snapshot, ts: Date.now() });
    if (this.undoStack.length > 25) this.undoStack.shift();

    fn(this.state);
    this.state.changeHistory.unshift({
      id: uid('chg'), summary, section, date: getPhtParts().isoDate,
      at: new Date().toISOString(), snapshot
    });
    if (this.state.changeHistory.length > 80) this.state.changeHistory.length = 80;

    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
    UI.toast(summary, true);
    return true;
  },

  undoLast() {
    const entry = this.undoStack.pop();
    if (!entry) {
      UI.hideToast();
      return;
    }
    this.state = migrateState(JSON.parse(entry.snapshot));
    this.invalidateAll();
    this.persist();
    UI.hideToast();
    UI.renderActiveTab();
    if (UI.subOpen && typeof UI.activeSubRefresh === 'function') {
      UI.activeSubRefresh();
    }
    UI.toast(`Undid: ${entry.summary}`, false);
  },

  revertToSnapshot(snapshotJson, label) {
    this.state = migrateState(JSON.parse(snapshotJson));
    this.invalidateAll();
    this.persist();
    UI.renderActiveTab();
    if (UI.subOpen && typeof UI.activeSubRefresh === 'function') {
      UI.activeSubRefresh();
    }
    UI.toast(`Reverted: ${label}`, false);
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
