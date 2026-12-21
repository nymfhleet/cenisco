const GroupingsTool = {
  seed: 482913,
  courseId: '',
  taskId: '',
  mode: 'group_count', // 'group_count' | 'max_members'
  targetVal: 3,
  balanceTags: new Set(['Leader']),
  excludedIds: new Set(),
  lockPairs: [],
  separatePairs: [],
  avoidPast: true,
  allowProfOversight: true,
  draftGroups: null,
  conflicts: [],

  seededRng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  },

  open(courseId = '', taskId = '') {
    UI.setDrawer(false);
    const courses = Store.scoped('courses');
    this.courseId = courseId || this.courseId || (courses[0]?.id || '');
    this.taskId = taskId || '';
    this.draftGroups = null;
    this.conflicts = [];
    this.render();
  },

  solve() {
    const activeMembers = Store.state.roster.filter(m =>
      m.status !== 'dropped' && m.role !== 'professor' && !this.excludedIds.has(m.id)
    );
    if (activeMembers.length < 2) {
      UI.toast('Need at least 2 active members in roster', false);
      return;
    }

    const numGroups = this.mode === 'group_count'
      ? Math.max(1, Math.min(activeMembers.length, Number(this.targetVal) || 2))
      : Math.max(1, Math.ceil(activeMembers.length / Math.max(1, Number(this.targetVal) || 3)));
    const maxCap = Math.ceil(activeMembers.length / numGroups);

    // Build locked atomic clusters
    const adj = new Map();
    activeMembers.forEach(m => adj.set(m.id, new Set()));
    this.lockPairs.forEach(([a, b]) => {
      if (adj.has(a) && adj.has(b)) { adj.get(a).add(b); adj.get(b).add(a); }
    });
    const visited = new Set();
    const clusters = [];
    const byId = Object.fromEntries(activeMembers.map(m => [m.id, m]));
    for (const m of activeMembers) {
      if (visited.has(m.id)) continue;
      const comp = [];
      const stack = [m.id]; visited.add(m.id);
      while (stack.length) {
        const cur = stack.pop(); comp.push(byId[cur]);
        adj.get(cur).forEach(nx => { if (!visited.has(nx)) { visited.add(nx); stack.push(nx); } });
      }
      if (comp.length > maxCap) {
        UI.toast(`Locked cluster (${comp.length}) exceeds group cap (${maxCap})`, false);
        return;
      }
      clusters.push(comp);
    }

    // Past teammate pairs lookup
    const pastPairs = new Set();
    if (this.avoidPast) {
      Store.scoped('groupingRuns').forEach(run => {
        (run.groups || []).forEach(g => {
          const ids = g.memberIds || [];
          for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
              pastPairs.add([ids[i], ids[j]].sort().join('|'));
            }
          }
        });
      });
    }

    const sepSet = new Set(this.separatePairs.map(([a, b]) => [a, b].sort().join('|')));
    const rng = this.seededRng(this.seed);

    // Stratify: clusters with balanced tags first, shuffled deterministically
    clusters.sort((a, b) => {
      const ta = a.reduce((acc, m) => acc + (m.skills || []).filter(s => this.balanceTags.has(s)).length, 0);
      const tb = b.reduce((acc, m) => acc + (m.skills || []).filter(s => this.balanceTags.has(s)).length, 0);
      if (tb !== ta) return tb - ta;
      return rng() - 0.5;
    });

    const groups = Array.from({ length: numGroups }, (_, i) => ({
      groupId: uid('grp'), name: `Group ${i + 1}`, members: []
    }));

    const scoreGroup = (grp, cluster) => {
      if (grp.members.length + cluster.length > maxCap) return 1e9;
      let pen = grp.members.length * 10;
      const existingIds = grp.members.map(x => x.id);
      for (const m of cluster) {
        for (const eid of existingIds) {
          const key = [m.id, eid].sort().join('|');
          if (sepSet.has(key)) pen += 5000;
          if (pastPairs.has(key)) pen += 40;
        }
        (m.skills || []).forEach(sk => {
          if (this.balanceTags.has(sk)) {
            const countInGrp = grp.members.filter(x => (x.skills || []).includes(sk)).length;
            pen += countInGrp * 80;
          }
        });
      }
      return pen + rng() * 0.01;
    };

    for (const cl of clusters) {
      let bestG = groups[0], bestS = Infinity;
      for (const g of groups) {
        const s = scoreGroup(g, cl);
        if (s < bestS) { bestS = s; bestG = g; }
      }
      bestG.members.push(...cl);
    }

    // Conflict audit
    const conflicts = [];
    let sepViol = 0, pastViol = 0;
    groups.forEach(g => {
      for (let i = 0; i < g.members.length; i++) {
        for (let j = i + 1; j < g.members.length; j++) {
          const key = [g.members[i].id, g.members[j].id].sort().join('|');
          if (sepSet.has(key)) sepViol++;
          if (pastPairs.has(key)) pastViol++;
        }
      }
    });
    if (sepViol > 0) conflicts.push(`${sepViol} separate-pair conflict unavoidable`);
    if (pastViol > 0) conflicts.push(`${pastViol} repeat teammate pair unavoidable`);

    this.conflicts = conflicts;
    this.draftGroups = groups.map(g => {
      const lead = g.members.find(m => (m.skills || []).includes('Leader')) || g.members[0] || null;
      return { groupId: g.groupId, name: g.name, leaderId: lead?.id || null, memberIds: g.members.map(m => m.id) };
    });
    this.render();
  },

  render() {
    const courses = Store.scoped('courses');
    const tasks = Store.scoped('tasks').filter(t => !this.courseId || t.courseId === this.courseId);
    const activeRoster = Store.state.roster.filter(m => m.status !== 'dropped' && m.role !== 'professor');
    const byId = Object.fromEntries(Store.state.roster.map(m => [m.id, m]));
    const canPublish = RBAC.can('groupings', this.courseId);

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnGrpBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Groupings Randomizer</strong>
        <span class="badge">${canPublish ? 'Official' : 'Draft'}</span>
      </div>
      <div class="sub-body">
        <div class="card" style="padding:12px">
          <div class="grid-2">
            <div class="field"><label>Course</label><button class="cselect-trigger" id="grCourse" type="button"><span class="truncate">${escHtml(courses.find(c => c.id === this.courseId)?.code || 'Any')}</span>${iconSvg('chevronDown', 14)}</button></div>
            <div class="field"><label>Linked Activity</label><button class="cselect-trigger" id="grTask" type="button"><span class="truncate">${escHtml(tasks.find(t => t.id === this.taskId)?.title || 'Optional')}</span>${iconSvg('chevronDown', 14)}</button></div>
          </div>

          <div class="grid-2">
            <div class="field"><label>Sizing Mode</label><button class="cselect-trigger" id="grMode" type="button"><span>${this.mode === 'group_count' ? '# of Groups' : 'Max Members'}</span>${iconSvg('chevronDown', 14)}</button></div>
            <div class="field"><label>${this.mode === 'group_count' ? 'Groups' : 'Max / Group'}</label><input class="input" id="grVal" type="number" min="1" max="20" value="${this.targetVal}" /></div>
          </div>

          <div class="field">
            <label>Balance Skill Tags Evenly</label>
            <div class="row-gap" style="flex-wrap:wrap">
              ${SKILL_TAGS.map(sk => `<button class="chip ${this.balanceTags.has(sk) ? 'active' : ''}" data-btag="${sk}" type="button">${sk}</button>`).join('')}
            </div>
          </div>

          <div class="switch-row">
            <div><strong style="font-size:12.5px">Avoid Past Teammates</strong><div class="muted-xs">Penalizes pairs from previous runs</div></div>
            <button class="toggle ${this.avoidPast ? 'on' : ''}" id="togAvoidPast" type="button"></button>
          </div>
          <div class="switch-row">
            <div><strong style="font-size:12.5px">Allow Prof Read-Only Oversight</strong><div class="muted-xs">Prof views milestone % only, never chat</div></div>
            <button class="toggle ${this.allowProfOversight ? 'on' : ''}" id="togProfOver" type="button"></button>
          </div>

          <div class="row-gap" style="margin-top:10px">
            <button class="btn-ghost btn-sm" id="btnConstraints" type="button">Pairs (${this.lockPairs.length + this.separatePairs.length})</button>
            <button class="btn-ghost btn-sm" id="btnExclude" type="button">Exclude (${this.excludedIds.size})</button>
            <button class="btn-primary btn-sm" id="btnRunShuffle" style="flex:1" type="button">${iconSvg('shuffle', 14)} ${this.draftGroups ? 'Re-Shuffle' : 'Generate Groups'}</button>
          </div>
        </div>

        ${this.conflicts.length ? `<div class="card" style="padding:10px 12px;border-color:rgba(245,158,11,0.4);color:var(--amber);font-size:12px">${this.conflicts.map(c => escHtml(c)).join(' · ')}</div>` : ''}

        ${this.draftGroups ? `
          <div class="row-between" style="margin:10px 2px 8px">
            <span class="section-title">Preview (${this.draftGroups.length} groups · seed ${this.seed})</span>
            <button class="muted-xs" id="btnCopySummary" type="button">Copy Text</button>
          </div>
          ${this.draftGroups.map((g, gi) => `
            <div class="card" style="padding:11px;margin-bottom:8px">
              <div class="row-between" style="margin-bottom:6px">
                <strong>${escHtml(g.name)}</strong>
                <span class="muted-xs">${g.memberIds.length} members</span>
              </div>
              ${g.memberIds.map(mid => {
                const m = byId[mid]; if (!m) return '';
                const isLead = mid === g.leaderId;
                return `<div class="row-between" style="padding:5px 0;border-top:1px solid var(--border)">
                  <div class="row-gap">
                    <span style="font-size:13px">${escHtml(m.name)}</span>
                    ${isLead ? '<span class="badge emerald">Leader</span>' : ''}
                  </div>
                  <button class="muted-xs" data-move-mem="${gi}|${mid}" type="button">Move</button>
                </div>`;
              }).join('')}
            </div>
          `).join('')}

          <button class="btn-primary" id="btnPublishGroups" style="width:100%;margin-top:6px" type="button">
            ${canPublish ? 'Publish & Create Group Chats' : 'Save Informal Draft Groups'}
          </button>
        ` : `<div class="card muted">${activeRoster.length} eligible active members ready. Configure constraints above and tap Generate Groups.</div>`}
      </div>
    `, () => this.render());

    el.querySelector('#btnGrpBack').onclick = () => UI.closeSubView();
    el.querySelector('#grCourse').onclick = (e) => UI.openPopover(e.currentTarget, courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === this.courseId })), (p) => { this.courseId = p.id; this.taskId = ''; this.render(); });
    el.querySelector('#grTask').onclick = (e) => {
      const items = [{ id: '', label: 'None / Standalone', active: !this.taskId }].concat(tasks.map(t => ({ id: t.id, label: t.title, active: t.id === this.taskId })));
      UI.openPopover(e.currentTarget, items, (p) => { this.taskId = p.id; this.render(); });
    };
    el.querySelector('#grMode').onclick = (e) => UI.openPopover(e.currentTarget, [
      { id: 'group_count', label: 'Exact # of Groups', active: this.mode === 'group_count' },
      { id: 'max_members', label: 'Max Members / Group', active: this.mode === 'max_members' }
    ], (p) => { this.mode = p.id; this.render(); });
    el.querySelector('#grVal').onchange = (e) => { this.targetVal = Math.max(1, Number(e.target.value) || 2); };
    el.querySelectorAll('[data-btag]').forEach(b => {
      b.onclick = () => { if (this.balanceTags.has(b.dataset.btag)) this.balanceTags.delete(b.dataset.btag); else this.balanceTags.add(b.dataset.btag); this.render(); };
    });
    el.querySelector('#togAvoidPast').onclick = () => { this.avoidPast = !this.avoidPast; this.render(); };
    el.querySelector('#togProfOver').onclick = () => { this.allowProfOversight = !this.allowProfOversight; this.render(); };
    el.querySelector('#btnRunShuffle').onclick = () => { this.seed = Math.floor(Math.random() * 900000) + 100000; this.solve(); };
    el.querySelector('#btnExclude').onclick = () => this.openExcludeSheet(activeRoster);
    el.querySelector('#btnConstraints').onclick = () => this.openPairsSheet(activeRoster);

    const cp = el.querySelector('#btnCopySummary');
    if (cp) cp.onclick = () => {
      const txt = this.draftGroups.map(g => `${g.name}: ${g.memberIds.map(id => byId[id]?.name || id).join(', ')}`).join('\n');
      navigator.clipboard?.writeText(txt).catch(() => {});
      UI.toast('Copied groupings summary', false);
    };

    el.querySelectorAll('[data-move-mem]').forEach(b => {
      b.onclick = (e) => {
        const [fromIdx, mid] = b.dataset.moveMem.split('|');
        const fi = Number(fromIdx);
        UI.openPopover(e.currentTarget, this.draftGroups.map((g, i) => ({ id: i, label: `Move to ${g.name}`, active: i === fi })), (p) => {
          if (p.id === fi) return;
          this.draftGroups[fi].memberIds = this.draftGroups[fi].memberIds.filter(x => x !== mid);
          this.draftGroups[p.id].memberIds.push(mid);
          if (this.draftGroups[fi].leaderId === mid) this.draftGroups[fi].leaderId = this.draftGroups[fi].memberIds[0] || null;
          this.render();
        });
      };
    });

    const pub = el.querySelector('#btnPublishGroups');
    if (pub) pub.onclick = () => this.publish(canPublish);
  },

  openExcludeSheet(roster) {
    const body = UI.openSheet('Exclude Absent Students', roster.map(m => `
      <label class="switch-row" style="cursor:pointer">
        <span>${escHtml(m.name)}</span>
        <input type="checkbox" data-ex="${m.id}" ${this.excludedIds.has(m.id) ? 'checked' : ''} />
      </label>
    `).join('') + '<button class="btn-primary" id="btnDoneEx" style="width:100%;margin-top:12px" type="button">Apply</button>');
    body.querySelectorAll('[data-ex]').forEach(c => { c.onchange = () => { if (c.checked) this.excludedIds.add(c.dataset.ex); else this.excludedIds.delete(c.dataset.ex); }; });
    body.querySelector('#btnDoneEx').onclick = () => { UI.closeSheet(); this.render(); };
  },

  openPairsSheet(roster) {
    if (roster.length < 2) return UI.toast('Need at least 2 members', false);
    let a = roster[0].id, b = roster[1].id;
    const byId = Object.fromEntries(roster.map(m => [m.id, m.name]));
    const body = UI.openSheet('Lock / Separate Pairs', `
      <div class="grid-2">
        <div class="field"><label>Member A</label><button class="cselect-trigger" id="paBtn" type="button"><span class="truncate" id="paLbl">${escHtml(byId[a])}</span>${iconSvg('chevronDown', 13)}</button></div>
        <div class="field"><label>Member B</label><button class="cselect-trigger" id="pbBtn" type="button"><span class="truncate" id="pbLbl">${escHtml(byId[b])}</span>${iconSvg('chevronDown', 13)}</button></div>
      </div>
      <div class="grid-2" style="margin-bottom:12px">
        <button class="btn-primary btn-sm" id="btnAddLock" type="button">Keep Together</button>
        <button class="btn-danger btn-sm" id="btnAddSep" type="button">Keep Separate</button>
      </div>
      <div class="muted-xs" style="margin-bottom:6px">Active Rules:</div>
      ${this.lockPairs.map(([x, y], i) => `<div class="row-between" style="padding:5px 0"><span>Lock: ${escHtml(byId[x])} + ${escHtml(byId[y])}</span><button class="muted-xs" data-rl="${i}" type="button">Remove</button></div>`).join('')}
      ${this.separatePairs.map(([x, y], i) => `<div class="row-between" style="padding:5px 0"><span>Separate: ${escHtml(byId[x])} / ${escHtml(byId[y])}</span><button class="muted-xs" data-rs="${i}" type="button">Remove</button></div>`).join('')}
    `);
    body.querySelector('#paBtn').onclick = (e) => UI.openPopover(e.currentTarget, roster.map(m => ({ id: m.id, label: m.name, active: m.id === a })), (p) => { a = p.id; body.querySelector('#paLbl').textContent = p.label; });
    body.querySelector('#pbBtn').onclick = (e) => UI.openPopover(e.currentTarget, roster.map(m => ({ id: m.id, label: m.name, active: m.id === b })), (p) => { b = p.id; body.querySelector('#pbLbl').textContent = p.label; });
    body.querySelector('#btnAddLock').onclick = () => { if (a !== b) { this.lockPairs.push([a, b]); this.openPairsSheet(roster); this.render(); } };
    body.querySelector('#btnAddSep').onclick = () => { if (a !== b) { this.separatePairs.push([a, b]); this.openPairsSheet(roster); this.render(); } };
    body.querySelectorAll('[data-rl]').forEach(btn => { btn.onclick = () => { this.lockPairs.splice(Number(btn.dataset.rl), 1); this.openPairsSheet(roster); this.render(); }; });
    body.querySelectorAll('[data-rs]').forEach(btn => { btn.onclick = () => { this.separatePairs.splice(Number(btn.dataset.rs), 1); this.openPairsSheet(roster); this.render(); }; });
  },

  publish(isOfficial) {
    const task = Store.state.tasks.find(t => t.id === this.taskId);
    const course = Store.state.courses.find(c => c.id === this.courseId);
    const runId = uid('grun');
    const title = task ? `${task.title} Groupings` : `${course?.code || 'Section'} Groupings`;

    Store.mutate(isOfficial ? `Published ${this.draftGroups.length} group chats` : 'Saved draft groupings', 'groupings', (st) => {
      st.groupingRuns.unshift({
        id: runId, semesterId: st.activeSemesterId, courseId: this.courseId, taskId: this.taskId || null,
        title, seed: this.seed, mode: this.mode, targetValue: this.targetVal,
        allowProfOversight: this.allowProfOversight, groups: this.draftGroups,
        status: isOfficial ? 'published' : 'draft', createdAt: new Date().toISOString()
      });
      if (isOfficial) {
        this.draftGroups.forEach(g => {
          const roomId = uid('room');
          st.chatRooms.unshift({
            id: roomId, semesterId: st.activeSemesterId, courseId: this.courseId,
            type: 'group_activity', taskId: this.taskId || null, groupingRunId: runId,
            name: `${course?.code || 'Activity'} · ${g.name}`, memberIds: g.memberIds,
            leaderId: g.leaderId, profOversight: this.allowProfOversight, unreadCount: 0
          });
          st.chatMessages.push({
            id: uid('msg'), roomId, kind: 'system', senderId: null,
            text: `${g.name} spawned (${g.memberIds.length} members).`, createdAt: new Date().toISOString()
          });
        });
      }
    });
    if (isOfficial) ChatHub.open();
    else UI.closeSubView();
  }
};

const ChatHub = {
  drawerExpanded: true,

  open() {
    UI.setDrawer(false);
    const rooms = Store.scoped('chatRooms');
    const tasks = Store.scoped('tasks');
    const courses = Store.scoped('courses');
    const cMap = Object.fromEntries(courses.map(c => [c.id, c]));
    const isProf = RBAC.role() === 'professor';

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnChatBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Group Chats & Channels</strong>
        <button class="btn-ghost btn-sm" id="btnOpenGrpFromChat" type="button">${iconSvg('shuffle', 13)} Groups</button>
      </div>
      <div class="sub-body">
        ${isProf ? '<div class="card" style="padding:10px 12px;border-color:rgba(245,158,11,0.35);color:var(--amber);font-size:12px">Professor Oversight Mode: Group activity rooms display milestone progress read-only without exposing casual student messages.</div>' : ''}
        ${rooms.length ? rooms.map(r => {
          const c = cMap[r.courseId];
          const t = r.taskId ? tasks.find(x => x.id === r.taskId) : null;
          const subs = Array.isArray(t?.subtasks) ? t.subtasks : [];
          const done = subs.filter(s => s.done).length;
          return `<button class="card" data-room-id="${r.id}" type="button" style="width:100%;text-align:left;padding:12px;margin-bottom:9px">
            <div class="row-between">
              <div class="row-gap">
                <span class="dot" style="background:${escHtml(c?.accentColor || 'var(--emerald)')}"></span>
                <strong class="truncate" style="font-size:13.5px">${escHtml(r.name)}</strong>
              </div>
              ${r.unreadCount > 0 ? `<span class="badge emerald">${r.unreadCount}</span>` : `<span class="badge">${r.type === 'course_channel' ? 'Channel' : 'Group'}</span>`}
            </div>
            <div class="muted-xs" style="margin-top:4px">${t ? escHtml(t.title) : `${r.memberIds.length} members`}</div>
            ${subs.length > 0 ? `
              <div class="prog-track"><div class="prog-fill" style="width:${Math.round((done / subs.length) * 100)}%"></div></div>
              <div class="muted-xs" style="margin-top:3px">${done}/${subs.length} subtasks done</div>
            ` : ''}
          </button>`;
        }).join('') : '<div class="card muted">No chat rooms yet. Publish a Groupings run to spawn activity-bound group chats.</div>'}
      </div>
    `, () => this.open());

    el.querySelector('#btnChatBack').onclick = () => UI.closeSubView();
    el.querySelector('#btnOpenGrpFromChat').onclick = () => GroupingsTool.open();
    el.querySelectorAll('[data-room-id]').forEach(b => { b.onclick = () => this.openRoom(b.dataset.roomId); });
  },

  openRoom(roomId) {
    const r = Store.state.chatRooms.find(x => x.id === roomId);
    if (!r) return;
    r.unreadCount = 0; Store.persist();

    const task = r.taskId ? Store.state.tasks.find(t => t.id === r.taskId) : null;
    const msgs = Store.state.chatMessages.filter(m => m.roomId === roomId);
    const byId = Object.fromEntries(Store.state.roster.map(m => [m.id, m]));
    const meId = Store.state.section.currentUserId;
    const isProfOversight = RBAC.role() === 'professor' && r.type === 'group_activity';
    const canManageSubs = RBAC.can('manageSubtasks', r.courseId, r);
    const subs = Array.isArray(task?.subtasks) ? task.subtasks : [];
    const done = subs.filter(s => s.done).length;
    const hasIm = Boolean(task && (task.imTitle || task.imUrl || task.imNotes));

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnRoomBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <div style="flex:1;min-width:0">
          <strong class="truncate" style="display:block;font-size:14px">${escHtml(r.name)}</strong>
          <span class="muted-xs">${r.memberIds.length} members</span>
        </div>
        ${hasIm ? `<button class="badge cyan" id="btnRoomIm" type="button">${iconSvg('file', 11)} IM</button>` : ''}
      </div>

      ${task ? `
        <div class="chat-pinned">
          <button class="row-between" id="btnTogPinned" type="button" style="width:100%">
            <div style="min-width:0;text-align:left">
              <strong class="truncate" style="display:block;font-size:12.5px">${escHtml(task.title)}</strong>
              <span class="muted-xs">${subs.length > 0 ? `${done}/${subs.length} subtasks done` : 'No subtasks yet'} ${task.dueAt ? `· Due ${DateUtil.formatShort(task.dueAt.slice(0, 10))}` : ''}</span>
            </div>
            <span class="ic">${iconSvg(this.drawerExpanded ? 'chevronDown' : 'chevronRight', 15)}</span>
          </button>
          ${subs.length > 0 ? `<div class="prog-track"><div class="prog-fill" style="width:${Math.round((done / subs.length) * 100)}%"></div></div>` : ''}
          ${this.drawerExpanded ? `
            <div style="margin-top:8px">
              ${subs.map((s, idx) => `
                <div class="row-between" style="padding:5px 0;border-top:1px solid var(--border)">
                  <button class="row-gap" data-rsub="${idx}" type="button" style="flex:1;text-align:left">
                    <span class="chk-btn ${s.done ? 'done' : ''}" style="width:18px;height:18px">${s.done ? iconSvg('check', 11) : ''}</span>
                    <span class="truncate ${s.done ? 'strike' : ''}" style="font-size:12px">${escHtml(s.title)}</span>
                  </button>
                  ${s.assigneeId && byId[s.assigneeId] ? `<span class="badge">${escHtml(byId[s.assigneeId].name.split(' ')[0])}</span>` : ''}
                </div>
              `).join('')}
              ${canManageSubs && !isProfOversight ? `
                <div class="input-wrap" style="margin-top:7px">
                  <input class="input" id="roomSubInp" placeholder="Add shared subtask..." style="min-height:34px;font-size:12px" />
                  <button class="btn-primary btn-sm" id="btnRoomAddSub" type="button">Add</button>
                </div>
              ` : ''}
            </div>
          ` : ''}
        </div>
      ` : ''}

      ${isProfOversight ? `
        <div class="sub-body">
          <div class="card">
            <strong>Professor Read-Only Oversight</strong>
            <p class="muted" style="margin:6px 0 0">You can monitor this group's live milestone completion above. Student chat messages remain private to group members.</p>
          </div>
        </div>
      ` : `
        <div class="chat-stream" id="chatStream">
          ${msgs.map(m => {
            if (m.kind === 'system') return `<div class="msg-sys">${escHtml(m.text)}</div>`;
            const sender = byId[m.senderId] || { name: 'Member', role: 'student' };
            const isMe = m.senderId === meId;
            return `<div class="msg-bubble ${isMe ? 'me' : ''}">
              <div class="row-between" style="margin-bottom:3px;gap:12px">
                <span class="muted-xs" style="font-weight:700;color:var(--text-2)">${escHtml(sender.name)}</span>
                ${task && canManageSubs ? `<button class="muted-xs" data-msg-sub="${m.id}" type="button" style="color:var(--emerald-text)">+ Subtask</button>` : ''}
              </div>
              <div style="font-size:13px;white-space:pre-wrap">${escHtml(m.text)}</div>
            </div>`;
          }).join('')}
        </div>
        <div class="chat-composer">
          <input class="input" id="chatInput" placeholder="Message ${escHtml(r.name)}..." style="min-height:40px" />
          <button class="btn-primary" id="btnSendMsg" type="button" style="min-height:40px;padding:0 12px" aria-label="Send">${iconSvg('send', 16)}</button>
        </div>
      `}
    `, () => this.openRoom(roomId));

    el.querySelector('#btnRoomBack').onclick = () => this.open();
    const imBtn = el.querySelector('#btnRoomIm');
    if (imBtn && task) imBtn.onclick = () => Modules.openQuickImViewer && Modules.openQuickImViewer(task.id);

    const tog = el.querySelector('#btnTogPinned');
    if (tog) tog.onclick = () => { this.drawerExpanded = !this.drawerExpanded; this.openRoom(roomId); };

    if (task && !isProfOversight) {
      el.querySelectorAll('[data-rsub]').forEach(b => {
        b.onclick = () => {
          const idx = Number(b.dataset.rsub);
          Store.mutate('Toggled group subtask', 'chat', (st) => {
            const t = st.tasks.find(x => x.id === task.id);
            if (!t || !t.subtasks[idx]) return;
            t.subtasks[idx].done = !t.subtasks[idx].done;
            const dCount = t.subtasks.filter(x => x.done).length;
            st.chatMessages.push({
              id: uid('msg'), roomId, kind: 'system', senderId: null,
              text: `${RBAC.currentActorName().split(' ')[0]} ${t.subtasks[idx].done ? 'completed' : 'reopened'} ${t.subtasks[idx].title} · ${dCount}/${t.subtasks.length}`,
              createdAt: new Date().toISOString()
            });
          });
          this.openRoom(roomId);
        };
      });

      const addSubBtn = el.querySelector('#btnRoomAddSub');
      if (addSubBtn) addSubBtn.onclick = () => {
        const title = el.querySelector('#roomSubInp').value.trim();
        if (!title) return;
        Store.mutate('Added group subtask', 'chat', (st) => {
          const t = st.tasks.find(x => x.id === task.id);
          if (t) { if (!Array.isArray(t.subtasks)) t.subtasks = []; t.subtasks.push({ id: uid('st'), title, assigneeId: meId, done: false }); }
        });
        this.openRoom(roomId);
      };

      el.querySelectorAll('[data-msg-sub]').forEach(b => {
        b.onclick = () => {
          const m = Store.state.chatMessages.find(x => x.id === b.dataset.msgSub);
          if (!m) return;
          Store.mutate('Converted message to subtask', 'chat', (st) => {
            const t = st.tasks.find(x => x.id === task.id);
            if (t) {
              if (!Array.isArray(t.subtasks)) t.subtasks = [];
              t.subtasks.push({ id: uid('st'), title: m.text.slice(0, 64), assigneeId: m.senderId, done: false });
            }
          });
          this.openRoom(roomId);
        };
      });
    }

    const sendBtn = el.querySelector('#btnSendMsg');
    if (sendBtn) {
      const doSend = () => {
        const inp = el.querySelector('#chatInput');
        const text = inp.value.trim(); if (!text) return;
        Store.mutate('Sent message', 'chat', (st) => {
          st.chatMessages.push({ id: uid('msg'), roomId, kind: 'text', senderId: meId, text, createdAt: new Date().toISOString(), pendingSync: !navigator.onLine });
        });
        this.openRoom(roomId);
      };
      sendBtn.onclick = doSend;
      el.querySelector('#chatInput').onkeydown = (e) => { if (e.key === 'Enter') doSend(); };
      const stream = el.querySelector('#chatStream');
      if (stream) stream.scrollTop = stream.scrollHeight;
    }
  }
};

Modules.openGroupings = (cid, tid) => GroupingsTool.open(cid, tid);
Modules.openChatHub = () => ChatHub.open();
Modules.openChatRoom = (id) => ChatHub.openRoom(id);
