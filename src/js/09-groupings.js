const GroupingsTool = {
  subTab: 'create', // 'create' | 'saved'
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
      UI.toast('Add at least 2 active members in Section Roster first', false);
      return;
    }

    const numGroups = this.mode === 'group_count'
      ? Math.max(1, Math.min(activeMembers.length, Number(this.targetVal) || 2))
      : Math.max(1, Math.ceil(activeMembers.length / Math.max(1, Number(this.targetVal) || 3)));
    const maxCap = Math.ceil(activeMembers.length / numGroups);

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
    const savedRuns = Store.scoped('groupingRuns');
    const canPublish = RBAC.can('groupings', this.courseId);

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnGrpBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Groupings Randomizer</strong>
        <span class="badge">${canPublish ? 'Official' : 'Draft'}</span>
      </div>
      <div class="sub-body">
        <div class="seg-bar cols-2" style="margin-bottom:12px">
          <button class="seg-btn ${this.subTab === 'create' ? 'active' : ''}" data-grtab="create" type="button">Generator</button>
          <button class="seg-btn ${this.subTab === 'saved' ? 'active' : ''}" data-grtab="saved" type="button">Saved Runs (${savedRuns.length})</button>
        </div>

        ${this.subTab === 'create' ? `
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
                      ${isLead ? '<span class="badge teal">Leader</span>' : ''}
                    </div>
                    <button class="muted-xs" data-move-mem="${gi}|${mid}" type="button">Move</button>
                  </div>`;
                }).join('')}
              </div>
            `).join('')}

            <button class="btn-primary" id="btnPublishGroups" style="width:100%;margin-top:6px" type="button">
              ${canPublish ? 'Save & Publish Groupings' : 'Save Draft Groupings'}
            </button>
          ` : `<div class="card muted">${activeRoster.length} eligible active members ready. Configure constraints above and tap Generate Groups.</div>`}
        ` : `
          ${savedRuns.length ? savedRuns.map(run => `
            <div class="card" style="padding:12px;margin-bottom:10px">
              <div class="row-between">
                <strong style="font-size:13.5px" class="truncate">${escHtml(run.title)}</strong>
                <span class="badge teal">${(run.groups || []).length} groups</span>
              </div>
              <div class="muted-xs" style="margin:3px 0 8px">Seed ${run.seed} · ${DateUtil.formatShort((run.createdAt || '').slice(0, 10))}</div>
              ${(run.groups || []).map(g => `
                <div style="padding:5px 0;border-top:1px solid var(--border);font-size:12.5px">
                  <strong>${escHtml(g.name)}:</strong> ${(g.memberIds || []).map(id => escHtml(byId[id]?.name || id)).join(', ')}
                </div>
              `).join('')}
              <div class="row-gap" style="margin-top:9px">
                <button class="btn-ghost btn-sm" data-copy-run="${run.id}" type="button">${iconSvg('copy', 12)} Copy List</button>
                <button class="btn-danger btn-sm" data-del-run="${run.id}" type="button">${iconSvg('trash', 12)}</button>
              </div>
            </div>
          `).join('') : '<div class="card muted">No saved grouping runs yet.</div>'}
        `}
      </div>
    `, () => this.render());

    el.querySelector('#btnGrpBack').onclick = () => UI.closeSubView();
    el.querySelectorAll('[data-grtab]').forEach(b => { b.onclick = () => { this.subTab = b.dataset.grtab; this.render(); }; });

    if (this.subTab === 'create') {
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
    } else {
      el.querySelectorAll('[data-copy-run]').forEach(b => {
        b.onclick = () => {
          const run = savedRuns.find(r => r.id === b.dataset.copyRun);
          if (!run) return;
          const txt = `${run.title}\n` + (run.groups || []).map(g => `${g.name}: ${(g.memberIds || []).map(id => byId[id]?.name || id).join(', ')}`).join('\n');
          navigator.clipboard?.writeText(txt).catch(() => {});
          UI.toast('Copied grouping list', false);
        };
      });
      el.querySelectorAll('[data-del-run]').forEach(b => {
        b.onclick = () => {
          Store.mutate('Deleted grouping run', 'groupings', (st) => {
            st.groupingRuns = st.groupingRuns.filter(r => r.id !== b.dataset.delRun);
          });
          this.render();
        };
      });
    }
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

    Store.mutate(isOfficial ? `Saved ${this.draftGroups.length} official groups` : 'Saved draft groupings', 'groupings', (st) => {
      st.groupingRuns.unshift({
        id: runId, semesterId: st.activeSemesterId, courseId: this.courseId, taskId: this.taskId || null,
        title, seed: this.seed, mode: this.mode, targetValue: this.targetVal,
        groups: this.draftGroups, status: isOfficial ? 'published' : 'draft',
        createdAt: new Date().toISOString()
      });
    });
    this.draftGroups = null;
    this.subTab = 'saved';
    this.render();
  }
};

Modules.openGroupings = (cid, tid) => GroupingsTool.open(cid, tid);
