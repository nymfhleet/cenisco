const TasksView = {
  filterStatus: 'pending',
  filterCourse: 'all',
  sortBy: 'due', // 'due' (chronological) | 'priority' (urgency within date)
  query: '',

  dayDiff(isoA, isoB) {
    const [y1, m1, d1] = isoA.split('-').map(Number);
    const [y2, m2, d2] = isoB.split('-').map(Number);
    return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  },

  render(pane) {
    const todayIso = getPhtParts().isoDate;
    const tomorrowIso = DateUtil.addDays(todayIso, 1);
    const courses = Store.scoped('courses');
    const courseById = Object.fromEntries(courses.map(c => [c.id, c]));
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

    // Group tasks by due date into one clean chronological list (Overdue -> Today -> Tomorrow -> Specific Dates -> No Due Date)
    const groupsMap = new Map();
    const pushGroup = (key, meta, item) => {
      if (!groupsMap.has(key)) groupsMap.set(key, { key, ...meta, items: [] });
      groupsMap.get(key).items.push(item);
    };

    for (const t of tasks) {
      const dateIso = (t.dueAt && t.dueAt.length >= 10) ? t.dueAt.slice(0, 10) : '';
      if (!dateIso) {
        pushGroup('__none__', { sortRank: 9e15, label: 'No Due Date', sub: '', tone: '' }, t);
      } else if (!t.completed && dateIso < todayIso) {
        const daysLate = this.dayDiff(dateIso, todayIso);
        pushGroup(`ov_${dateIso}`, {
          sortRank: -1e12 + new Date(`${dateIso}T00:00:00Z`).getTime(),
          label: `Overdue · ${DateUtil.shortDay(dateIso)}, ${DateUtil.formatShort(dateIso)}`,
          sub: `${daysLate}d overdue`,
          tone: 'overdue'
        }, t);
      } else if (dateIso === todayIso) {
        pushGroup(dateIso, {
          sortRank: new Date(`${dateIso}T00:00:00Z`).getTime(),
          label: `Today · ${DateUtil.shortDay(dateIso)}, ${DateUtil.formatShort(dateIso)}`,
          sub: 'Due today',
          tone: 'today'
        }, t);
      } else if (dateIso === tomorrowIso) {
        pushGroup(dateIso, {
          sortRank: new Date(`${dateIso}T00:00:00Z`).getTime(),
          label: `Tomorrow · ${DateUtil.shortDay(dateIso)}, ${DateUtil.formatShort(dateIso)}`,
          sub: 'In 1 day',
          tone: 'tomorrow'
        }, t);
      } else {
        const diff = this.dayDiff(todayIso, dateIso);
        pushGroup(dateIso, {
          sortRank: new Date(`${dateIso}T00:00:00Z`).getTime(),
          label: `${DateUtil.shortDay(dateIso)}, ${DateUtil.formatShort(dateIso)}`,
          sub: diff > 1 ? `In ${diff} days` : (diff < 0 ? `${Math.abs(diff)}d ago` : ''),
          tone: ''
        }, t);
      }
    }

    const sortedGroups = Array.from(groupsMap.values()).sort((a, b) => a.sortRank - b.sortRank);
    sortedGroups.forEach(g => {
      g.items.sort((a, b) => {
        if (this.sortBy === 'priority') return AcademicMath.computeTaskUrgency(b) - AcademicMath.computeTaskUrgency(a);
        const ta = a.dueAt ? a.dueAt.slice(11, 16) : '23:59';
        const tb = b.dueAt ? b.dueAt.slice(11, 16) : '23:59';
        if (ta !== tb) return ta.localeCompare(tb);
        return AcademicMath.computeTaskUrgency(b) - AcademicMath.computeTaskUrgency(a);
      });
    });

    const curCourseLbl = this.filterCourse === 'all' ? 'All Courses' : (courseById[this.filterCourse]?.code || 'Course');

    pane.innerHTML = `
      <div class="row-gap" style="margin-bottom:8px">
        <input class="input" id="taskSearch" value="${escHtml(this.query)}" placeholder="Search tasks, courses..." style="min-height:38px" />
        ${!Store.isReadOnly() ? `<button class="btn-primary btn-sm" id="btnNewTaskTop" type="button" style="min-height:38px">${iconSvg('plus', 15)} Task</button>` : ''}
      </div>

      <div class="row-gap" style="margin-bottom:10px">
        <button class="cselect-trigger" id="btnTaskCourseFilter" type="button" style="min-height:34px;padding:4px 10px;font-size:12px">
          <span class="truncate">${escHtml(curCourseLbl)}</span>${iconSvg('chevronDown', 14)}
        </button>
        <button class="cselect-trigger" id="btnTaskSort" type="button" style="min-height:34px;padding:4px 10px;font-size:12px;max-width:136px">
          <span>${this.sortBy === 'priority' ? 'Priority' : 'By Time'}</span>${iconSvg('chevronDown', 14)}
        </button>
      </div>

      <div class="chip-row" data-hscroll="1">
        ${[['pending','Pending'],['done','Completed'],['all','All']].map(([id, lbl]) => `
          <button class="chip ${this.filterStatus === id ? 'active' : ''}" data-tstat="${id}" type="button">${lbl}</button>
        `).join('')}
      </div>

      ${sortedGroups.length ? sortedGroups.map(g => `
        <div class="task-date-head">
          <span class="task-date-pill ${g.tone}">${iconSvg('calendar', 12)} ${escHtml(g.label)}</span>
          <span class="muted-xs">${g.sub ? `${escHtml(g.sub)} · ` : ''}${g.items.length}</span>
        </div>
        <div class="task-group-card">
          ${g.items.map(t => {
            const c = courseById[t.courseId];
            const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
            const doneSubs = subs.filter(s => s.done).length;
            const hasIm = Boolean(t.imTitle || t.imUrl || t.imNotes);
            const auditCount = audits.filter(a => a.entityType === 'task' && a.entityId === t.id).length;
            const timeTxt = (t.dueAt && t.dueAt.length >= 16) ? DateUtil.format12h(t.dueAt.slice(11, 16)) : '';
            const hasActions = hasIm || auditCount > 0 || (t.masterId && t.localLocked) || (t.masterId && !RBAC.can('editCourse', t.courseId)) || (t.activityType === 'Project' && RBAC.can('groupings', t.courseId));

            return `<div class="task-item-row">
              <button class="chk-btn ${t.completed ? 'done' : ''}" data-tchk="${t.id}" type="button" aria-label="Toggle complete">${t.completed ? iconSvg('check', 13) : ''}</button>
              <div style="flex:1;min-width:0">
                <button class="task-item-main" data-tedit="${t.id}" type="button" style="width:100%">
                  <div class="row-between" style="align-items:flex-start;gap:8px">
                    <strong class="truncate ${t.completed ? 'strike' : ''}" style="font-size:13.5px;color:var(--text)">${escHtml(t.title)}</strong>
                    <div class="row-gap" style="flex-shrink:0;gap:5px">
                      ${t.localLocked ? `<span class="ic" style="color:var(--amber)" title="Local Override">${iconSvg('lock', 12)}</span>` : (t.lockedByProf ? `<span class="ic" style="color:var(--amber)" title="Official Prof Task">${iconSvg('shield', 12)}</span>` : '')}
                      ${timeTxt ? `<span class="task-time-chip">${escHtml(timeTxt)}</span>` : ''}
                    </div>
                  </div>
                  <div class="task-meta-line">
                    ${c ? `<span class="row-gap" style="gap:5px"><span class="dot" style="background:${escHtml(c.accentColor)}"></span><strong style="color:var(--text-2);font-weight:600">${escHtml(c.code)}</strong></span>` : '<span>General</span>'}
                    <span>·</span>
                    <span>${escHtml(t.activityType || 'Assignment')}</span>
                    ${t.masterId ? `<span>·</span><span style="color:${t.localLocked ? 'var(--amber)' : 'var(--teal-text)'};font-weight:600">${t.localLocked ? 'Local' : 'Section'}</span>` : ''}
                  </div>
                </button>

                ${subs.length > 0 ? `
                  <div class="prog-track" style="margin-top:6px"><div class="prog-fill" style="width:${Math.round((doneSubs / subs.length) * 100)}%"></div></div>
                  <div class="muted-xs" style="margin-top:3px">${doneSubs}/${subs.length} subtasks</div>
                ` : ''}

                ${hasActions ? `
                  <div class="task-mini-actions">
                    ${hasIm ? `<button class="badge cyan" data-tim="${t.id}" type="button">${iconSvg('file', 11)} IM</button>` : ''}
                    ${auditCount > 0 ? `<button class="badge amber" data-taudit="${t.id}" type="button">${iconSvg('history', 11)} ${auditCount}</button>` : ''}
                    ${t.masterId && t.localLocked ? `<button class="badge teal" data-tresync="${t.id}" type="button">${iconSvg('sync', 11)} Re-Sync</button>` : ''}
                    ${t.masterId && !RBAC.can('editCourse', t.courseId) ? `<button class="badge" data-tsuggest="${t.id}" type="button">${iconSvg('alert', 11)} Suggest Fix</button>` : ''}
                    ${t.activityType === 'Project' && RBAC.can('groupings', t.courseId) ? `<button class="badge" data-tgroup="${t.id}" type="button">${iconSvg('shuffle', 11)} Groupings</button>` : ''}
                  </div>
                ` : ''}
              </div>
            </div>`;
          }).join('')}
        </div>
      `).join('') : `<div class="card muted">No ${this.filterStatus === 'all' ? '' : this.filterStatus + ' '}tasks found for this semester.</div>`}
    `;

    pane.querySelector('#taskSearch').oninput = (e) => { this.query = e.target.value; this.render(pane); };
    const newBtn = pane.querySelector('#btnNewTaskTop');
    if (newBtn) newBtn.onclick = () => this.openForm(null);

    pane.querySelector('#btnTaskCourseFilter').onclick = (e) => {
      const items = [{ id: 'all', label: 'All Courses', active: this.filterCourse === 'all' }]
        .concat(courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: this.filterCourse === c.id })));
      UI.openPopover(e.currentTarget, items, (p) => { this.filterCourse = p.id; this.render(pane); });
    };
    pane.querySelector('#btnTaskSort').onclick = (e) => {
      UI.openPopover(e.currentTarget, [
        { id: 'due', label: 'By Time (Default)', active: this.sortBy === 'due' },
        { id: 'priority', label: 'Priority Inside Date', active: this.sortBy === 'priority' }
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
    pane.querySelectorAll('[data-taudit]').forEach(b => { b.onclick = () => Modules.openAuditForEntity && Modules.openAuditForEntity('task', b.dataset.taudit); });
    pane.querySelectorAll('[data-tresync]').forEach(b => {
      b.onclick = () => { if (typeof SectionSync !== 'undefined') SectionSync.resyncSingleItem('tasks', b.dataset.tresync); };
    });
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
        if (t) this.openForm(t);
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

  openForm(existing, defaultCourseId = null) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    const isEdit = Boolean(existing);
    const courses = Store.scoped('courses');
    let courseId = existing?.courseId || defaultCourseId || (courses[0]?.id || '');
    let actType = existing?.activityType || 'Assignment';
    let subtasks = Array.isArray(existing?.subtasks) ? JSON.parse(JSON.stringify(existing.subtasks)) : [];
    let dueAt = isEdit ? (existing?.dueAt || '') : `${getPhtParts().isoDate}T23:59:00+08:00`;
    const fmtDue = (iso) => iso ? `${DateUtil.shortDay(iso.slice(0, 10))}, ${DateUtil.formatShort(iso.slice(0, 10))} · ${DateUtil.format12h(iso.slice(11, 16) || '23:59')}` : 'No due date (tap to set)';

    const el = UI.openEntryModal(`
      <div class="sub-header">
        <button class="icon-btn" id="btnCloseTaskForm" type="button" aria-label="Close">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">${isEdit ? 'Edit Task' : 'New Task'}</strong>
        ${isEdit ? `<button class="icon-btn" id="btnDelTask" type="button" aria-label="Delete" style="color:var(--red)">${iconSvg('trash', 16)}</button>` : '<div style="width:36px"></div>'}
      </div>
      <div class="sub-body">
        ${isEdit && existing.masterId ? `
          <div class="card" style="padding:10px 12px;border-color:${existing.localLocked ? 'rgba(245,158,11,0.4)' : 'var(--teal-border)'};font-size:12px">
            ${existing.localLocked
              ? '<strong>Unsynced &amp; Locked Locally:</strong> Your edits stay unchanged on future section sync cycles.'
              : '<strong>Synced from Section:</strong> Adding personal subtasks keeps sync active; editing title, deadline, or IM locks this task locally without affecting classmates.'}
          </div>
        ` : ''}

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

        <div class="field">
          <label>Due Date &amp; Time</label>
          <div class="input-wrap">
            <button class="picker-trigger" id="tfDueBtn" type="button" style="flex:1;min-height:42px">
              <span id="tfDueLbl">${escHtml(fmtDue(dueAt))}</span>${iconSvg('calendar', 15)}
            </button>
            <button class="icon-btn" id="tfDueClr" type="button" aria-label="Clear due date" ${dueAt ? '' : 'hidden'}>${iconSvg('close', 14)}</button>
          </div>
        </div>

        <div class="section-head" style="margin-top:8px"><span class="section-title">Personal Subtasks (Your Progress Only)</span></div>
        <div class="card" style="padding:11px">
          <div class="input-wrap" style="margin-bottom:8px">
            <input class="input" id="tfSubInput" placeholder="Add personal step..." style="min-height:38px" />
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

    const delBtn = el.querySelector('#btnDelTask');
    if (delBtn) {
      delBtn.onclick = () => {
        Store.mutate(existing.masterId ? `Removed ${existing.title} locally (locked)` : `Deleted ${existing.title}`, 'tasks', (st) => {
          if (existing.masterId && !st.section.deletedMasterIds.tasks.includes(existing.masterId)) {
            st.section.deletedMasterIds.tasks.push(existing.masterId);
          }
          st.tasks = st.tasks.filter(x => x.id !== existing.id);
        });
        UI.closeEntryModal();
      };
    }

    const syncDueUi = () => {
      el.querySelector('#tfDueLbl').textContent = fmtDue(dueAt);
      el.querySelector('#tfDueClr').hidden = !dueAt;
    };
    el.querySelector('#tfDueBtn').onclick = () => {
      UI.openDateTimePicker(dueAt, (val) => { dueAt = val || ''; syncDueUi(); }, { title: 'Task Due Date & Time', defaultTime: '23:59' });
    };
    el.querySelector('#tfDueClr').onclick = () => { dueAt = ''; syncDueUi(); };

    el.querySelector('#btnSaveTask').onclick = () => {
      const title = el.querySelector('#tfTitle').value.trim();
      if (!title) return UI.toast('Enter a task title', false);
      const imTitle = el.querySelector('#tfImTitle').value.trim();
      const imUrl = el.querySelector('#tfImUrl').value.trim();
      const imNotes = el.querySelector('#tfImNotes').value.trim();

      const coreEdited = isEdit && Boolean(existing.masterId) && (
        existing.title !== title ||
        (existing.courseId || '') !== (courseId || '') ||
        (existing.activityType || 'Assignment') !== actType ||
        (existing.dueAt || '') !== dueAt ||
        (existing.imTitle || '') !== imTitle ||
        (existing.imUrl || '') !== imUrl ||
        (existing.imNotes || '') !== imNotes
      );

      Store.mutate(
        coreEdited ? `Saved ${title} (unsynced & locked)` : (isEdit ? `Updated ${title}` : `Added ${title}`),
        'tasks',
        (st) => {
          if (isEdit) {
            const t = st.tasks.find(x => x.id === existing.id);
            if (!t) return;
            Object.assign(t, { title, courseId, activityType: actType, dueAt, imTitle, imUrl, imNotes, subtasks });
            if (coreEdited) t.localLocked = true;
          } else {
            st.tasks.push({
              id: uid('tsk'), semesterId: st.activeSemesterId, courseId, scope: 'personal',
              title, activityType: actType, dueAt, completed: false, source: 'manual',
              lockedByProf: false, localLocked: false, imTitle, imUrl, imNotes, subtasks
            });
          }
        }
      );
      UI.closeEntryModal();
    };
  }
};

Modules.tabs[2] = (pane) => TasksView.render(pane);
Modules.openTaskForm = (t, cid = null) => TasksView.openForm(t, cid);
Modules.openQuickImViewer = (id) => TasksView.openQuickImViewer(id);
