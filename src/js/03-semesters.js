const DateUtil = {
  addDays(isoDate, delta) {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  },
  dow(isoDate) {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  },
  shortDay(isoDate) {
    return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][this.dow(isoDate)];
  },
  formatShort(isoDate) {
    if (!isoDate) return '';
    const [, m, d] = isoDate.split('-').map(Number);
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${months[(m || 1) - 1]} ${d || 1}`;
  },
  toMinutes(hhmm) {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  },
  format12h(hhmm) {
    if (!hhmm) return '';
    const [hRaw, mRaw] = String(hhmm).split(':').map(Number);
    const ampm = hRaw >= 12 ? 'PM' : 'AM';
    return `${hRaw % 12 || 12}:${String(mRaw || 0).padStart(2, '0')} ${ampm}`;
  }
};

const AcademicMath = {
  computeTaskUrgency(task) {
    if (!task || task.completed) return -9999;
    const typeW = ACTIVITY_WEIGHTS[task.activityType] || 2.5;
    let urgency = 0;
    if (task.dueAt) {
      const dueMs = new Date(task.dueAt).getTime();
      if (Number.isFinite(dueMs)) {
        const hrs = (dueMs - Date.now()) / 3600000;
        if (hrs < 0) urgency = 140 + Math.min(60, Math.abs(hrs));
        else if (hrs <= 24) urgency = 100 - hrs * 1.2;
        else if (hrs <= 72) urgency = 70 - (hrs - 24) * 0.6;
        else if (hrs <= 168) urgency = 40 - (hrs - 72) * 0.25;
        else urgency = Math.max(2, 16 - hrs / 48);
      }
    }
    const subBoost = Array.isArray(task.subtasks) && task.subtasks.length ? 8 : 0;
    return (typeW * 18) + urgency + subBoost;
  },

  pctToPhGrade(pct) {
    if (pct == null || Number.isNaN(pct)) return null;
    if (pct >= 97) return 1.00;
    if (pct >= 94) return 1.25;
    if (pct >= 91) return 1.50;
    if (pct >= 88) return 1.75;
    if (pct >= 85) return 2.00;
    if (pct >= 82) return 2.25;
    if (pct >= 79) return 2.50;
    if (pct >= 76) return 2.75;
    if (pct >= 75) return 3.00;
    return 5.00;
  },

  phGradeToMinPct(grade) {
    const map = { '1.00': 97, '1.25': 94, '1.50': 91, '1.75': 88, '2.00': 85, '2.25': 82, '2.50': 79, '2.75': 76, '3.00': 75 };
    return map[Number(grade).toFixed(2)] || 75;
  },

  computeCourseStanding(course, whatIfOverrides = null) {
    const cfg = course?.grading;
    if (!cfg || !Array.isArray(cfg.criteria) || !cfg.criteria.length) return null;
    const base = Number(cfg.base || 0);
    let earnedWeighted = 0;
    let coveredWeight = 0;
    let totalWeight = 0;
    let remainingWeight = 0;

    for (const c of cfg.criteria) {
      const w = Number(c.weightPct) || 0;
      totalWeight += w;
      const scores = Array.isArray(c.scores) ? c.scores : [];
      const sumMax = scores.reduce((a, s) => a + (Number(s.max) || 0), 0);
      if (sumMax > 0) {
        const sumEarned = scores.reduce((a, s) => a + (Number(s.earned) || 0), 0);
        const ratio = Math.max(0, Math.min(1, sumEarned / sumMax));
        const transmuted = base + (100 - base) * ratio;
        earnedWeighted += transmuted * w;
        coveredWeight += w;
      } else if (whatIfOverrides && whatIfOverrides[c.id] != null) {
        earnedWeighted += Number(whatIfOverrides[c.id]) * w;
        coveredWeight += w;
      } else {
        remainingWeight += w;
      }
    }
    if (coveredWeight <= 0) return { pct: null, phGrade: null, coveredWeight: 0, remainingWeight, totalWeight, earnedWeighted: 0 };
    const pct = Math.round((earnedWeighted / coveredWeight) * 10) / 10;
    return { pct, phGrade: this.pctToPhGrade(pct), coveredWeight, remainingWeight, totalWeight, earnedWeighted };
  },

  computeSemesterGwa(semId) {
    const courses = (Store.state.courses || []).filter(c => c.semesterId === semId);
    let totalUnits = 0, weightedGrades = 0, lowestCourse = null;
    for (const c of courses) {
      const st = this.computeCourseStanding(c);
      if (!st || st.phGrade == null) continue;
      const units = Number(c.units) || 3;
      weightedGrades += st.phGrade * units;
      totalUnits += units;
      if (!lowestCourse || st.pct < lowestCourse.pct) lowestCourse = { course: c, pct: st.pct, phGrade: st.phGrade };
    }
    return {
      gwa: totalUnits > 0 ? (weightedGrades / totalUnits).toFixed(2) : null,
      courseCount: courses.length,
      totalUnits: courses.reduce((a, c) => a + (Number(c.units) || 0), 0),
      lowestCourse
    };
  }
};

const SemesterManager = {
  archivedOpen: true,
  open() { UI.setDrawer(false); this.render(); },

  countsFor(semId) {
    const st = Store.state;
    return {
      courses: st.courses.filter(x => x.semesterId === semId).length,
      sessions: st.sessions.filter(x => x.semesterId === semId).length,
      tasks: st.tasks.filter(x => x.semesterId === semId).length,
      attendance: st.attendance.filter(x => x.semesterId === semId).length
    };
  },

  render() {
    const actives = Store.state.semesters.filter(s => s.status === 'active');
    const archived = Store.state.semesters.filter(s => s.status === 'archived');

    const renderRow = (sem, isArch) => {
      const isCur = sem.id === Store.state.activeSemesterId;
      const stats = AcademicMath.computeSemesterGwa(sem.id);
      const dateStr = (sem.startDate || sem.endDate)
        ? `${DateUtil.formatShort(sem.startDate) || '?'} – ${DateUtil.formatShort(sem.endDate) || '?'}`
        : 'No dates set';
      return `<div class="card" style="padding:12px">
        <div class="row-between">
          <div style="min-width:0">
            <div class="row-gap">
              <strong class="truncate">${escHtml(sem.name)}</strong>
              ${isCur ? '<span class="badge emerald">Active</span>' : ''}
            </div>
            <div class="muted-xs" style="margin-top:2px">${escHtml(dateStr)} · ${stats.courseCount} courses · ${stats.totalUnits}u</div>
          </div>
          ${stats.gwa ? `<span class="badge emerald">GWA ${stats.gwa}</span>` : '<span class="badge">No Grades</span>'}
        </div>
        <div class="row-gap" style="margin-top:10px;flex-wrap:wrap">
          ${!isCur ? `<button class="btn-ghost btn-sm" data-sem-act="select" data-id="${sem.id}" type="button">${isArch ? 'Preview Read-Only' : 'Set Active'}</button>` : ''}
          ${!isArch ? `<button class="btn-ghost btn-sm" data-sem-act="edit" data-id="${sem.id}" type="button">${iconSvg('edit', 13)} Edit</button>` : ''}
          ${!isArch
            ? `<button class="btn-ghost btn-sm" data-sem-act="archive" data-id="${sem.id}" type="button">${iconSvg('archive', 13)} Archive</button>`
            : `<button class="btn-ghost btn-sm" data-sem-act="restore" data-id="${sem.id}" type="button">Restore</button>`}
          <button class="btn-danger btn-sm" data-sem-act="delete" data-id="${sem.id}" type="button" aria-label="Delete">${iconSvg('trash', 13)}</button>
        </div>
      </div>`;
    };

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnSemBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Manage Semesters</strong>
        <button class="btn-primary btn-sm" id="btnNewSem" type="button">${iconSvg('plus', 14)} New</button>
      </div>
      <div class="sub-body">
        <div class="section-head" style="margin-top:0"><span class="section-title">Active Semesters (${actives.length})</span></div>
        ${actives.length ? actives.map(s => renderRow(s, false)).join('') : '<div class="card muted">No active semesters. Create one or restore an archived term.</div>'}

        <button class="section-head" id="btnToggleArch" type="button" style="width:100%">
          <span class="section-title">Archived Semesters (${archived.length})</span>
          <span class="muted-xs">${this.archivedOpen ? 'Hide' : 'Show'}</span>
        </button>
        ${this.archivedOpen ? (archived.length ? archived.map(s => renderRow(s, true)).join('') : '<div class="card muted">No archived semesters yet.</div>') : ''}
      </div>
    `, () => this.render());

    el.querySelector('#btnSemBack').onclick = () => UI.closeSubView();
    el.querySelector('#btnNewSem').onclick = () => this.openForm(null);
    el.querySelector('#btnToggleArch').onclick = () => { this.archivedOpen = !this.archivedOpen; this.render(); };
    el.querySelectorAll('[data-sem-act]').forEach(btn => {
      btn.onclick = () => this.handleAction(btn.dataset.semAct, btn.dataset.id);
    });
  },

  handleAction(act, id) {
    const sem = Store.state.semesters.find(s => s.id === id);
    if (!sem) return;
    if (act === 'select') {
      Store.state.activeSemesterId = id;
      Store.invalidateAll(); Store.persist();
      UI.renderActiveTab(); UI.closeSubView();
      UI.toast(`Switched to ${sem.name}`, false);
    } else if (act === 'edit') {
      this.openForm(sem);
    } else if (act === 'archive') {
      Store.mutate(`Archived ${sem.name}`, 'semester', (st) => {
        const t = st.semesters.find(s => s.id === id);
        t.status = 'archived'; t.archivedAt = new Date().toISOString();
        if (st.activeSemesterId === id) {
          const next = st.semesters.find(s => s.status === 'active');
          if (next) st.activeSemesterId = next.id;
        }
      });
      this.render();
    } else if (act === 'restore') {
      Store.mutate(`Restored ${sem.name}`, 'semester', (st) => {
        const t = st.semesters.find(s => s.id === id);
        t.status = 'active'; t.archivedAt = null;
      });
      this.render();
    } else if (act === 'delete') {
      if (Store.state.semesters.length <= 1) return UI.toast('Keep at least one semester', false);
      const c = this.countsFor(id);
      const body = UI.openSheet('Delete Semester?', `
        <p class="muted" style="margin-top:0">Permanently delete <strong>${escHtml(sem.name)}</strong>?</p>
        <div class="card" style="background:var(--elev);padding:11px;margin-bottom:14px">
          <div style="font-size:12.5px;font-weight:600;margin-bottom:4px">Impact Breakdown</div>
          <div class="muted">Deletes <strong>${c.courses}</strong> courses, <strong>${c.sessions}</strong> class slots, <strong>${c.tasks}</strong> tasks, and <strong>${c.attendance}</strong> attendance logs.</div>
        </div>
        <div class="grid-2">
          <button class="btn-ghost" id="btnCancelDelSem" type="button">Cancel</button>
          <button class="btn-danger" id="btnConfirmDelSem" type="button">Delete Permanently</button>
        </div>
      `);
      body.querySelector('#btnCancelDelSem').onclick = () => UI.closeSheet();
      body.querySelector('#btnConfirmDelSem').onclick = () => {
        Store.mutate(`Deleted ${sem.name}`, 'semester', (st) => {
          st.semesters = st.semesters.filter(s => s.id !== id);
          ['courses','sessions','sessionOverrides','tasks','attendance','auditLogs','suggestions','groupingRuns','chatRooms']
            .forEach(k => { st[k] = (st[k] || []).filter(x => x.semesterId !== id); });
          delete st.pinnedNotes[id];
          if (st.activeSemesterId === id) {
            st.activeSemesterId = (st.semesters.find(s => s.status === 'active') || st.semesters[0]).id;
          }
        });
        UI.closeSheet(); this.render();
      };
    }
  },

  openForm(existing) {
    const isEdit = Boolean(existing);
    const curSem = Store.activeSemester();
    let startDate = existing?.startDate || '';
    let endDate = existing?.endDate || '';
    const body = UI.openSheet(isEdit ? 'Edit Semester' : 'New Semester', `
      <div class="field"><label>Semester Name</label><input class="input" id="semName" value="${escHtml(existing?.name || '')}" placeholder="e.g., 2nd Sem 2026-27" /></div>
      <div class="grid-2">
        <div class="field">
          <label>Start Date</label>
          <button class="picker-trigger" id="semStartBtn" type="button">
            <span id="semStartLbl">${startDate ? DateUtil.formatShort(startDate) : 'Select date'}</span>${iconSvg('calendar', 14)}
          </button>
        </div>
        <div class="field">
          <label>End Date</label>
          <button class="picker-trigger" id="semEndBtn" type="button">
            <span id="semEndLbl">${endDate ? DateUtil.formatShort(endDate) : 'Select date'}</span>${iconSvg('calendar', 14)}
          </button>
        </div>
      </div>
      ${!isEdit ? `<label class="row-gap" style="margin:4px 0 14px;font-size:12.5px;color:var(--text-2);cursor:pointer"><input type="checkbox" id="semClone" /><span>Clone courses & schedule from ${escHtml(curSem?.name || 'current term')}</span></label>` : ''}
      <button class="btn-primary" id="btnSaveSem" style="width:100%" type="button">${isEdit ? 'Save Changes' : 'Create Semester'}</button>
    `);
    body.querySelector('#semStartBtn').onclick = () => {
      UI.openDatePicker(startDate, (iso) => {
        startDate = iso;
        body.querySelector('#semStartLbl').textContent = iso ? DateUtil.formatShort(iso) : 'Select date';
      }, { title: 'Semester Start Date', allowClear: true });
    };
    body.querySelector('#semEndBtn').onclick = () => {
      UI.openDatePicker(endDate, (iso) => {
        endDate = iso;
        body.querySelector('#semEndLbl').textContent = iso ? DateUtil.formatShort(iso) : 'Select date';
      }, { title: 'Semester End Date', allowClear: true });
    };
    body.querySelector('#btnSaveSem').onclick = () => {
      const name = body.querySelector('#semName').value.trim();
      if (!name) return UI.toast('Enter a semester name', false);
      const clone = !isEdit && body.querySelector('#semClone')?.checked;
      Store.mutate(isEdit ? `Updated ${name}` : `Created ${name}`, 'semester', (st) => {
        if (isEdit) {
          const t = st.semesters.find(s => s.id === existing.id);
          if (t) { t.name = name; t.startDate = startDate; t.endDate = endDate; }
        } else {
          const newId = uid('sem');
          const fromId = st.activeSemesterId;
          st.semesters.unshift({ id: newId, name, startDate, endDate, status: 'active', archivedAt: null });
          if (clone) {
            const idMap = {};
            st.courses.filter(c => c.semesterId === fromId).forEach(c => {
              const cid = uid('crs'); idMap[c.id] = cid;
              st.courses.push({
                ...JSON.parse(JSON.stringify(c)), id: cid, semesterId: newId,
                grading: c.grading ? { ...c.grading, criteria: (c.grading.criteria || []).map(cr => ({ ...cr, scores: [] })) } : undefined
              });
            });
            st.sessions.filter(s => s.semesterId === fromId).forEach(s => {
              if (idMap[s.courseId]) st.sessions.push({ ...s, id: uid('ses'), semesterId: newId, courseId: idMap[s.courseId] });
            });
          }
          st.activeSemesterId = newId;
        }
      });
      UI.closeSheet(); this.render();
    };
  }
};

Modules.onOpenSemesterManager = () => SemesterManager.open();
