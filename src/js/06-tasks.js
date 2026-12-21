const TasksView = {
  filterStatus: 'pending', // 'pending' | 'done' | 'all'
  filterCourse: 'all',
  sortBy: 'priority', // 'priority' | 'due'
  query: '',

  render(pane) {
    const courses = Store.scoped('courses');
    const courseById = Object.fromEntries(courses.map(c => [c.id, c]));
    const rooms = Store.scoped('chatRooms');
    const audits = Store.scoped('auditLogs');
    let tasks = Store.scoped('tasks');

    if (this.filterStatus === 'pending') tasks = tasks.filter(t => !t.completed);
    else if (this.filterStatus === 'done') tasks = tasks.filter(t => t.completed);

    if (this.filterCourse !== 'all') tasks = tasks.filter(t => t.courseId === this.filterCourse);
    if (this.query.trim()) {
      const q = this.query.trim().toLowerCase();
      tasks = tasks.filter(t =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.activityType || '').toLowerCase().includes(q) ||
        (courseById[t.courseId]?.code || '').toLowerCase().includes(q)
      );
    }

    tasks = [...tasks].sort((a, b) => {
      if (this.sortBy === 'due') {
        const da = a.dueAt ? new Date(a.dueAt).getTime() : 9e15;
        const db = b.dueAt ? new Date(b.dueAt).getTime() : 9e15;
        return da - db;
      }
      return AcademicMath.computeTaskUrgency(b) - AcademicMath.computeTaskUrgency(a);
    });

    const curCourseLbl = this.filterCourse === 'all' ? 'All Courses' : (courseById[this.filterCourse]?.code || 'Course');

    pane.innerHTML = `
      <div class="row-gap" style="margin-bottom:8px">
        <input class="input" id="taskSearch" value="${escHtml(this.query)}" placeholder="Search tasks, tags, courses..." style="min-height:38px" />
        ${!Store.isReadOnly() ? `<button class="btn-primary btn-sm" id="btnNewTaskTop" type="button" style="min-height:38px">${iconSvg('plus', 15)} Task</button>` : ''}
      </div>

      <div class="row-gap" style="margin-bottom:10px">
        <button class="cselect-trigger" id="btnTaskCourseFilter" type="button" style="min-height:34px;padding:4px 10px;font-size:12px">
          <span class="truncate">${escHtml(curCourseLbl)}</span>${iconSvg('chevronDown', 14)}
        </button>
        <button class="cselect-trigger" id="btnTaskSort" type="button" style="min-height:34px;padding:4px 10px;font-size:12px;max-width:130px">
          <span>${this.sortBy === 'priority' ? 'Priority' : 'Due Date'}</span>${iconSvg('chevronDown', 14)}
        </button>
      </div>

      <div class="chip-row" data-hscroll="1">
        ${[['pending','Pending'],['done','Completed'],['all','All']].map(([id, lbl]) => `
          <button class="chip ${this.filterStatus === id ? 'active' : ''}" data-tstat="${id}" type="button">${lbl}</button>
        `).join('')}
      </div>

      ${tasks.length ? tasks.map(t => {
        const c = courseById[t.courseId];
        const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
        const doneSubs = subs.filter(s => s.done).length;
        const hasIm = Boolean(t.imTitle || t.imUrl || t.imNotes);
        const boundRoom = rooms.find(r => r.taskId === t.id);
        const auditCount = audits.filter(a => a.entityType === 'task' && a.entityId === t.id).length;
        const canEdit = typeof RBAC === 'undefined' || t.scope !== 'section' || RBAC.can('editCourse', t.courseId);

        return `<div class="card" style="padding:12px;margin-bottom:9px">
          <div class="row-gap" style="align-items:flex-start">
            <button class="chk-btn ${t.completed ? 'done' : ''}" data-tchk="${t.id}" type="button" aria-label="Toggle complete">${t.completed ? iconSvg('check', 13) : ''}</button>
            <div style="flex:1;min-width:0">
              <div class="row-between">
                <button class="truncate ${t.completed ? 'strike' : ''}" data-tedit="${t.id}" type="button" style="font-weight:700;font-size:13.5px;text-align:left">${escHtml(t.title)}</button>
                ${t.lockedByProf ? `<span class="ic" style="color:var(--amber)" title="Locked by Professor">${iconSvg('lock', 13)}</span>` : ''}
              </div>
              <div class="row-gap" style="margin-top:5px;flex-wrap:wrap">
                ${c ? `<span class="row-gap muted-xs"><span class="dot" style="background:${escHtml(c.accentColor)}"></span>${escHtml(c.code)}</span>` : '<span class="muted-xs">General</span>'}
                <span class="badge">${escHtml(t.activityType || 'Assignment')}</span>
                ${t.source && t.source !== 'manual' ? `<span class="badge purple">${escHtml(t.source.toUpperCase())}</span>` : ''}
                ${t.dueAt ? `<span class="muted-xs">Due ${DateUtil.formatShort(t.dueAt.slice(0, 10))}</span>` : ''}
              </div>

              ${subs.length > 0 ? `
                <div class="prog-track"><div class="prog-fill" style="width:${Math.round((doneSubs / subs.length) * 100)}%"></div></div>
                <div class="muted-xs" style="margin-top:3px">${doneSubs}/${subs.length} subtasks done</div>
              ` : ''}

              <div class="row-gap" style="margin-top:8px;flex-wrap:wrap">
                ${hasIm ? `<button class="badge cyan" data-tim="${t.id}" type="button">${iconSvg('file', 11)} IM</button>` : ''}
                ${boundRoom ? `<button class="badge emerald" data-tchat="${boundRoom.id}" type="button">${iconSvg('chat', 11)} Group Chat</button>` : ''}
                ${auditCount > 0 ? `<button class="badge amber" data-taudit="${t.id}" type="button">${iconSvg('history', 11)} Updated (${auditCount})</button>` : ''}
                ${!canEdit && t.scope === 'section'
                  ? `<button class="badge" data-tsuggest="${t.id}" type="button">${iconSvg('alert', 11)} Suggest Fix</button>`
                  : `<button class="badge" data-tedit="${t.id}" type="button">${iconSvg('edit', 11)} Edit</button>`}
                ${t.activityType === 'Project' && !boundRoom && RBAC.can('groupings', t.courseId)
                  ? `<button class="badge" data-tgroup="${t.id}" type="button">${iconSvg('shuffle', 11)} Groupings</button>` : ''}
              </div>
            </div>
          </div>
        </div>`;
      }).join('') : `<div class="card muted">No ${this.filterStatus === 'all' ? '' : this.filterStatus + ' '}tasks found for this semester.</div>`}
    `;

    const searchInp = pane.querySelector('#taskSearch');
    searchInp.oninput = (e) => { this.query = e.target.value; this.render(pane); };
    const newBtn = pane.querySelector('#btnNewTaskTop');
    if (newBtn) newBtn.onclick = () => this.openForm(null);

    pane.querySelector('#btnTaskCourseFilter').onclick = (e) => {
      const items = [{ id: 'all', label: 'All Courses', active: this.filterCourse === 'all' }]
        .concat(courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: this.filterCourse === c.id })));
      UI.openPopover(e.currentTarget, items, (p) => { this.filterCourse = p.id; this.render(pane); });
    };
    pane.querySelector('#btnTaskSort').onclick = (e) => {
      UI.openPopover(e.currentTarget, [
        { id: 'priority', label: 'Priority (Auto)', active: this.sortBy === 'priority' },
        { id: 'due', label: 'Due Date', active: this.sortBy === 'due' }
      ], (p) => { this.sortBy = p.id; this.render(pane); });
    };
    pane.querySelectorAll('[data-tstat]').forEach(b => { b.onclick = () => { this.filterStatus = b.dataset.tstat; this.render(pane); }; });
    pane.querySelectorAll('[data-tchk]').forEach(b => {
      b.onclick = () => {
        const tid = b.dataset.tchk;
        Store.mutate('Updated task status', 'tasks', (st) => {
          const t = st.tasks.find(x => x.id === tid); if (t) t.completed = !t.completed;
        });
      };
    });
    pane.querySelectorAll('[data-tim]').forEach(b => { b.onclick = () => this.openQuickImViewer(b.dataset.tim); });
    pane.querySelectorAll('[data-tchat]').forEach(b => { b.onclick = () => Modules.openChatRoom && Modules.openChatRoom(b.dataset.tchat); });
    pane.querySelectorAll('[data-taudit]').forEach(b => { b.onclick = () => Modules.openAuditForEntity && Modules.openAuditForEntity('task', b.dataset.taudit); });
    pane.querySelectorAll('[data-tgroup]').forEach(b => {
      b.onclick = () => {
        const t = Store.state.tasks.find(x => x.id === b.dataset.tgroup);
        if (t && Modules.openGroupings) Modules.openGroupings(t.courseId, t.id);
      };
    });
    pane.querySelectorAll('[data-tsuggest]').forEach(b => {
      b.onclick = () => {
        const t = Store.state.tasks.find(x => x.id === b.dataset.tsuggest);
        if (t && Modules.openSuggestCorrection) Modules.openSuggestCorrection('task', t.id, t.courseId, t.title);
      };
    });
    pane.querySelectorAll('[data-tedit]').forEach(b => {
      b.onclick = () => {
        const t = Store.state.tasks.find(x => x.id === b.dataset.tedit);
        if (!t) return;
        const canEdit = typeof RBAC === 'undefined' || t.scope !== 'section' || RBAC.can('editCourse', t.courseId);
        if (!canEdit) return Modules.openSuggestCorrection && Modules.openSuggestCorrection('task', t.id, t.courseId, t.title);
        this.openForm(t);
      };
    });
  },

  openQuickImViewer(taskId) {
    const t = Store.state.tasks.find(x => x.id === taskId);
    if (!t) return;
    UI.openSheet('Instructional Material', `
      <div style="font-weight:700;font-size:14.5px">${escHtml(t.imTitle || t.title)}</div>
      <div class="muted-xs" style="margin-top:2px">Attached to ${escHtml(t.title)}</div>
      ${t.imNotes ? `<div class="card" style="margin-top:10px;background:var(--elev);white-space:pre-wrap;font-size:13px">${escHtml(t.imNotes)}</div>` : ''}
      ${t.imUrl ? `<a class="btn-primary" style="width:100%;margin-top:10px" href="${escHtml(t.imUrl)}" target="_blank" rel="noopener">${iconSvg('external', 15)} Open Attached Material</a>` : ''}
    `);
  },

  // Zero visible priority weight indicator & zero manual progress slider
  openForm(existing) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    const isEdit = Boolean(existing);
    const courses = Store.scoped('courses');
    let courseId = existing?.courseId || (courses[0]?.id || '');
    let actType = existing?.activityType || 'Assignment';
    let scope = existing?.scope || (Store.state.section.joined && RBAC.can('editCourse', courseId) ? 'section' : 'personal');
    let subtasks = Array.isArray(existing?.subtasks) ? JSON.parse(JSON.stringify(existing.subtasks)) : [];
    const dueVal = existing?.dueAt ? existing.dueAt.slice(0, 16) : '';

    const el = UI.openEntryModal(`
      <div class="sub-header">
        <button class="icon-btn" id="btnCloseTaskForm" type="button" aria-label="Close">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">${isEdit ? 'Edit Task' : 'New Task'}</strong>
        ${isEdit ? `<button class="icon-btn" id="btnDelTask" type="button" aria-label="Delete" style="color:var(--red)">${iconSvg('trash', 16)}</button>` : '<div style="width:36px"></div>'}
      </div>
      <div class="sub-body">
        <div class="field"><label>Title</label><input class="input" id="tfTitle" value="${escHtml(existing?.title || '')}" placeholder="e.g., Lab 3 Binary Search Trees" /></div>

        <div class="grid-2">
          <div class="field">
            <label>Course</label>
            <button class="cselect-trigger" id="tfCourse" type="button"><span class="truncate" id="tfCourseLbl">${escHtml(courses.find(c => c.id === courseId)?.code || 'General')}</span>${iconSvg('chevronDown', 15)}</button>
          </div>
          <div class="field">
            <label>Activity Type</label>
            <button class="cselect-trigger" id="tfType" type="button"><span id="tfTypeLbl">${escHtml(actType)}</span>${iconSvg('chevronDown', 15)}</button>
          </div>
        </div>

        <div class="grid-2">
          <div class="field"><label>Due Date & Time</label><input class="input" id="tfDue" type="datetime-local" value="${escHtml(dueVal)}" /></div>
          <div class="field">
            <label>Visibility Scope</label>
            <button class="cselect-trigger" id="tfScope" type="button"><span id="tfScopeLbl">${scope === 'section' ? 'Shared Section' : 'Personal'}</span>${iconSvg('chevronDown', 15)}</button>
          </div>
        </div>

        ${isEdit && existing.scope === 'section' ? `
          <div class="field"><label>Reason for Edit (Logged to Audit Trail)</label><input class="input" id="tfReason" placeholder="e.g., Prof extended deadline" /></div>
        ` : ''}

        <div class="section-head" style="margin-top:8px"><span class="section-title">Subtasks (Drives Progress Bar)</span></div>
        <div class="card" style="padding:11px">
          <div class="input-wrap" style="margin-bottom:8px">
            <input class="input" id="tfSubInput" placeholder="Add milestone step..." style="min-height:38px" />
            <button class="icon-btn" id="btnAddSub" type="button" aria-label="Add subtask">${iconSvg('plus', 16)}</button>
          </div>
          <div id="tfSubList"></div>
        </div>

        <div class="section-head"><span class="section-title">Instructional Material (Quick IM)</span></div>
        <div class="card" style="padding:11px">
          <div class="field"><label>IM / Rubric Title</label><input class="input" id="tfImTitle" value="${escHtml(existing?.imTitle || '')}" placeholder="e.g., Lab 3 Instructions PDF" /></div>
          <div class="field"><label>Link / URL</label><input class="input" id="tfImUrl" value="${escHtml(existing?.imUrl || '')}" placeholder="https://..." /></div>
          <div class="field" style="margin-bottom:0"><label>Instructions / Notes</label><textarea class="textarea" id="tfImNotes" rows="3" placeholder="Key rubric notes or submission guidelines...">${escHtml(existing?.imNotes || '')}</textarea></div>
        </div>
      </div>
      <div class="entry-footer">
        <button class="btn-primary" id="btnSaveTask" style="width:100%" type="button">${isEdit ? 'Save Changes' : 'Create Task'}</button>
      </div>
    `);

    const renderSubs = () => {
      const box = el.querySelector('#tfSubList');
      if (!subtasks.length) {
        box.innerHTML = '<div class="muted-xs">No subtasks added — progress bar stays hidden.</div>';
        return;
      }
      box.innerHTML = subtasks.map((s, idx) => `
        <div class="row-between" style="padding:6px 0;border-top:1px solid var(--border)">
          <label class="row-gap" style="flex:1;cursor:pointer">
            <input type="checkbox" data-sub-chk="${idx}" ${s.done ? 'checked' : ''} />
            <span class="truncate ${s.done ? 'strike' : ''}" style="font-size:12.5px">${escHtml(s.title)}</span>
          </label>
          <button class="icon-btn" data-sub-del="${idx}" type="button" style="width:28px;height:28px">${iconSvg('close', 13)}</button>
        </div>
      `).join('');
      box.querySelectorAll('[data-sub-chk]').forEach(c => { c.onchange = () => { subtasks[Number(c.dataset.subChk)].done = c.checked; renderSubs(); }; });
      box.querySelectorAll('[data-sub-del]').forEach(b => { b.onclick = () => { subtasks.splice(Number(b.dataset.subDel), 1); renderSubs(); }; });
    };
    renderSubs();

    el.querySelector('#btnCloseTaskForm').onclick = () => UI.closeEntryModal();
    el.querySelector('#btnAddSub').onclick = () => {
      const inp = el.querySelector('#tfSubInput');
      const v = inp.value.trim(); if (!v) return;
      subtasks.push({ id: uid('st'), title: v, done: false });
      inp.value = ''; renderSubs();
    };
    el.querySelector('#tfCourse').onclick = (e) => {
      const items = [{ id: '', label: 'General', active: !courseId }].concat(courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === courseId })));
      UI.openPopover(e.currentTarget, items, (p) => { courseId = p.id; el.querySelector('#tfCourseLbl').textContent = p.label; });
    };
    el.querySelector('#tfType').onclick = (e) => {
      UI.openPopover(e.currentTarget, ACTIVITY_TYPES.map(t => ({ id: t, label: t, active: t === actType })), (p) => {
        actType = p.id; el.querySelector('#tfTypeLbl').textContent = p.label;
      });
    };
    el.querySelector('#tfScope').onclick = (e) => {
      const canSec = Store.state.section.joined && RBAC.can('editCourse', courseId);
      const opts = [{ id: 'personal', label: 'Personal', active: scope === 'personal' }];
      if (canSec) opts.push({ id: 'section', label: 'Shared Section', active: scope === 'section' });
      UI.openPopover(e.currentTarget, opts, (p) => { scope = p.id; el.querySelector('#tfScopeLbl').textContent = p.label; });
    };

    const delBtn = el.querySelector('#btnDelTask');
    if (delBtn) {
      delBtn.onclick = () => {
        Store.mutate(`Deleted ${existing.title}`, 'tasks', (st) => { st.tasks = st.tasks.filter(x => x.id !== existing.id); });
        UI.closeEntryModal();
      };
    }

    el.querySelector('#btnSaveTask').onclick = () => {
      const title = el.querySelector('#tfTitle').value.trim();
      if (!title) return UI.toast('Enter a task title', false);
      const rawDue = el.querySelector('#tfDue').value;
      const dueAt = rawDue ? `${rawDue}:00+08:00` : '';
      const imTitle = el.querySelector('#tfImTitle').value.trim();
      const imUrl = el.querySelector('#tfImUrl').value.trim();
      const imNotes = el.querySelector('#tfImNotes').value.trim();
      const reason = el.querySelector('#tfReason')?.value.trim() || '';

      const commit = () => {
        Store.mutate(isEdit ? `Updated ${title}` : `Added ${title}`, 'tasks', (st) => {
          if (isEdit) {
            const t = st.tasks.find(x => x.id === existing.id);
            if (!t) return;
            if (t.scope === 'section' && t.dueAt !== dueAt) {
              st.auditLogs.unshift({
                id: uid('aud'), semesterId: st.activeSemesterId, courseId: t.courseId,
                entityType: 'task', entityId: t.id, title, field: 'dueAt',
                before: t.dueAt ? DateUtil.formatShort(t.dueAt.slice(0, 10)) : 'None',
                after: dueAt ? DateUtil.formatShort(dueAt.slice(0, 10)) : 'None',
                actorName: RBAC.currentActorName(), actorRole: RBAC.currentRoleLabel(),
                reason: reason || 'Updated deadline', timestamp: new Date().toISOString()
              });
            }
            Object.assign(t, { title, courseId, activityType: actType, scope, dueAt, imTitle, imUrl, imNotes, subtasks });
          } else {
            st.tasks.push({
              id: uid('tsk'), semesterId: st.activeSemesterId, courseId, scope, title,
              activityType: actType, dueAt, completed: false,
              source: scope === 'section' ? 'section' : 'manual',
              lockedByProf: Store.state.section.activeRole === 'professor' && scope === 'section',
              imTitle, imUrl, imNotes, subtasks
            });
          }
        });
        UI.closeEntryModal();
      };

      if (isEdit && existing.lockedByProf && Store.state.section.activeRole !== 'professor') {
        const body = UI.openSheet('Professor-Locked Task', `
          <p class="muted" style="margin-top:0">This task was locked by a verified professor. Overriding it will flag your change in the Section Audit Log.</p>
          <div class="grid-2">
            <button class="btn-ghost" id="btnCancelLock" type="button">Cancel</button>
            <button class="btn-danger" id="btnOverrideLock" type="button">Override & Log</button>
          </div>
        `);
        body.querySelector('#btnCancelLock').onclick = () => UI.closeSheet();
        body.querySelector('#btnOverrideLock').onclick = () => { UI.closeSheet(); commit(); };
      } else {
        commit();
      }
    };
  }
};

Modules.tabs[2] = (pane) => TasksView.render(pane);
Modules.openTaskForm = (t) => TasksView.openForm(t);
Modules.openQuickImViewer = (id) => TasksView.openQuickImViewer(id);
