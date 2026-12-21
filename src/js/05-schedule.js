const ScheduleEngine = {
  getDaySchedule(isoDate, semId = Store.state.activeSemesterId) {
    const dow = DateUtil.dow(isoDate);
    const sessions = (Store.state.sessions || []).filter(s => s.semesterId === semId);
    const overrides = (Store.state.sessionOverrides || []).filter(o => o.semesterId === semId);
    const results = [];

    for (const s of sessions) {
      if (Number(s.dayOfWeek) !== dow) continue;
      const ov = overrides.find(o => o.sessionId === s.id && o.originalDate === isoDate);
      if (ov && ov.overrideType === 'rescheduled' && ov.newDate && ov.newDate !== isoDate) continue;
      if (ov && ov.overrideType === 'cancelled') {
        results.push({ ...s, sessionId: s.id, date: isoDate, status: 'cancelled', reason: ov.reason || '', overrideId: ov.id, originalDate: isoDate });
      } else if (ov && ov.overrideType === 'rescheduled') {
        results.push({
          ...s, sessionId: s.id, date: isoDate, status: 'rescheduled',
          startTime: ov.newStartTime || s.startTime, endTime: ov.newEndTime || s.endTime,
          modality: ov.newModality || s.modality, locationOrUrl: ov.newLocationOrUrl || s.locationOrUrl,
          reason: ov.reason || '', overrideId: ov.id, originalDate: ov.originalDate
        });
      } else {
        results.push({ ...s, sessionId: s.id, date: isoDate, status: 'regular', originalDate: isoDate });
      }
    }

    for (const ov of overrides) {
      if (ov.overrideType !== 'rescheduled' || ov.newDate !== isoDate || ov.originalDate === isoDate) continue;
      const base = sessions.find(s => s.id === ov.sessionId);
      if (!base) continue;
      results.push({
        ...base, sessionId: base.id, date: isoDate, status: 'rescheduled',
        startTime: ov.newStartTime || base.startTime, endTime: ov.newEndTime || base.endTime,
        modality: ov.newModality || base.modality, locationOrUrl: ov.newLocationOrUrl || base.locationOrUrl,
        reason: ov.reason || '', overrideId: ov.id, originalDate: ov.originalDate
      });
    }

    return results.sort((a, b) => DateUtil.toMinutes(a.startTime) - DateUtil.toMinutes(b.startTime));
  }
};

const ScheduleView = {
  mode: 'day',
  selectedIso: null,
  calYear: null,
  calMonth: null,

  ensureDate() {
    const today = getPhtParts().isoDate;
    if (!this.selectedIso) this.selectedIso = today;
    if (this.calYear === null) {
      this.calYear = Number(this.selectedIso.slice(0, 4));
      this.calMonth = Number(this.selectedIso.slice(5, 7)) - 1;
    }
  },

  render(pane) {
    this.ensureDate();
    const semId = Store.state.activeSemesterId;
    const courseById = Object.fromEntries(Store.scoped('courses').map(c => [c.id, c]));

    pane.innerHTML = `
      <div class="row-between" style="margin-bottom:10px">
        <div class="seg-bar" style="flex:1">
          <button class="seg-btn ${this.mode === 'day' ? 'active' : ''}" data-smode="day" type="button">Day</button>
          <button class="seg-btn ${this.mode === 'week' ? 'active' : ''}" data-smode="week" type="button">Week</button>
          <button class="seg-btn ${this.mode === 'month' ? 'active' : ''}" data-smode="month" type="button">Month</button>
        </div>
        ${!Store.isReadOnly() ? `<button class="btn-primary btn-sm" id="btnAddSession" type="button" style="min-height:38px;border-radius:11px">${iconSvg('plus', 14)} Class</button>` : ''}
      </div>
      <div id="schedBody"></div>
    `;

    pane.querySelectorAll('[data-smode]').forEach(b => { b.onclick = () => { this.mode = b.dataset.smode; this.render(pane); }; });
    const addBtn = pane.querySelector('#btnAddSession');
    if (addBtn) addBtn.onclick = () => this.openSessionForm(null);

    const body = pane.querySelector('#schedBody');
    if (this.mode === 'day') this.renderDay(body, courseById, semId);
    else if (this.mode === 'week') this.renderWeek(body, courseById, semId);
    else this.renderMonth(body, courseById, semId);
  },

  renderSessionCard(occ, courseById) {
    const c = courseById[occ.courseId];
    const isCan = occ.status === 'cancelled';
    const att = Store.scoped('attendance').find(a => a.courseId === occ.courseId && a.sessionDate === occ.date);
    return `<button class="sched-card ${isCan ? 'is-cancelled' : ''}" data-occ="${occ.sessionId}|${occ.date}|${occ.originalDate || occ.date}" type="button">
      <div class="sched-bar" style="background:${escHtml(c?.accentColor || 'var(--emerald)')}"></div>
      <div style="flex:1;min-width:0">
        <div class="row-between">
          <strong class="truncate ${isCan ? 'strike' : ''}">${escHtml(c?.code || 'Class')} · ${escHtml(c?.title || '')}</strong>
          ${occ.status === 'rescheduled' ? '<span class="badge amber">Rescheduled</span>'
            : isCan ? '<span class="badge red">Cancelled</span>'
            : `<span class="badge">${occ.modality === 'online' ? 'Online' : 'Onsite'}</span>`}
        </div>
        <div class="muted-xs ${isCan ? 'strike' : ''}" style="margin-top:4px">
          ${DateUtil.format12h(occ.startTime)} – ${DateUtil.format12h(occ.endTime)} · ${escHtml(occ.locationOrUrl || 'TBA')}
        </div>
        ${occ.reason ? `<div class="muted-xs" style="margin-top:3px;color:var(--amber)">${escHtml(occ.reason)}</div>` : ''}
        ${att ? `<div style="margin-top:5px"><span class="badge ${att.status === 'absent' ? 'red' : 'emerald'}">${escHtml(att.status)}</span></div>` : ''}
      </div>
    </button>`;
  },

  renderDay(el, courseById, semId) {
    const list = ScheduleEngine.getDaySchedule(this.selectedIso, semId);
    el.innerHTML = `
      <div class="card row-between" style="padding:8px 10px;margin-bottom:10px">
        <button class="icon-btn" id="btnPrevDay" type="button" aria-label="Previous day">${iconSvg('chevronLeft', 16)}</button>
        <div style="text-align:center">
          <strong style="font-size:13.5px">${DateUtil.shortDay(this.selectedIso)}, ${DateUtil.formatShort(this.selectedIso)}</strong>
          <div class="muted-xs">${list.length} session${list.length === 1 ? '' : 's'}</div>
        </div>
        <button class="icon-btn" id="btnNextDay" type="button" aria-label="Next day">${iconSvg('chevronRight', 16)}</button>
      </div>
      ${list.length ? list.map(o => this.renderSessionCard(o, courseById)).join('') : '<div class="card muted">No classes scheduled for this day.</div>'}
    `;
    el.querySelector('#btnPrevDay').onclick = () => { this.selectedIso = DateUtil.addDays(this.selectedIso, -1); UI.renderTab(1); };
    el.querySelector('#btnNextDay').onclick = () => { this.selectedIso = DateUtil.addDays(this.selectedIso, 1); UI.renderTab(1); };
    this.bindOccClicks(el);
  },

  renderWeek(el, courseById, semId) {
    const dow = DateUtil.dow(this.selectedIso);
    const weekStart = DateUtil.addDays(this.selectedIso, dow === 0 ? -6 : 1 - dow);
    const days = Array.from({ length: 7 }, (_, i) => DateUtil.addDays(weekStart, i));
    el.innerHTML = days.map(iso => {
      const occs = ScheduleEngine.getDaySchedule(iso, semId);
      if (!occs.length) return '';
      return `<div class="section-head"><span class="section-title">${DateUtil.shortDay(iso)} · ${DateUtil.formatShort(iso)}</span></div>` +
        occs.map(o => this.renderSessionCard(o, courseById)).join('');
    }).join('') || '<div class="card muted">No weekly classes configured yet. Tap + Class to add your timetable.</div>';
    this.bindOccClicks(el);
  },

  renderMonth(el, courseById, semId) {
    const today = getPhtParts().isoDate;
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const firstDow = new Date(Date.UTC(this.calYear, this.calMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(this.calYear, this.calMonth + 1, 0)).getUTCDate();
    const tasks = Store.scoped('tasks');

    const cells = [];
    const startCell = DateUtil.addDays(`${this.calYear}-${String(this.calMonth + 1).padStart(2, '0')}-01`, -firstDow);
    const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
    for (let i = 0; i < totalCells; i++) {
      const iso = DateUtil.addDays(startCell, i);
      const inMonth = Number(iso.slice(5, 7)) - 1 === this.calMonth;
      const hasClass = ScheduleEngine.getDaySchedule(iso, semId).some(s => s.status !== 'cancelled');
      const hasTask = tasks.some(t => !t.completed && t.dueAt && t.dueAt.slice(0, 10) === iso);
      cells.push(`<button class="cal-cell ${inMonth ? '' : 'out'} ${iso === today ? 'today' : ''} ${iso === this.selectedIso ? 'selected' : ''}" data-cal-iso="${iso}" type="button">
        <span>${Number(iso.slice(8))}</span>
        <span class="cal-dots">
          ${hasClass ? '<span class="cal-dot" style="background:var(--emerald)"></span>' : ''}
          ${hasTask ? '<span class="cal-dot" style="background:var(--orange)"></span>' : ''}
        </span>
      </button>`);
    }

    const dayClasses = ScheduleEngine.getDaySchedule(this.selectedIso, semId);
    const dayTasks = tasks.filter(t => t.dueAt && t.dueAt.slice(0, 10) === this.selectedIso);

    el.innerHTML = `
      <div class="card" style="padding:10px">
        <div class="row-between" style="margin-bottom:8px">
          <button class="icon-btn" id="btnPrevMo" type="button" aria-label="Previous month">${iconSvg('chevronLeft', 16)}</button>
          <strong style="font-size:14px">${months[this.calMonth]} ${this.calYear}</strong>
          <button class="icon-btn" id="btnNextMo" type="button" aria-label="Next month">${iconSvg('chevronRight', 16)}</button>
        </div>
        <div class="cal-grid">
          ${['Su','Mo','Tu','We','Th','Fr','Sa'].map(d => `<div class="cal-dow">${d}</div>`).join('')}
          ${cells.join('')}
        </div>
        <div class="row-gap muted-xs" style="justify-content:center;margin-top:8px">
          <span class="row-gap"><span class="cal-dot" style="background:var(--emerald)"></span>Classes</span>
          <span class="row-gap"><span class="cal-dot" style="background:var(--orange)"></span>Deadlines</span>
        </div>
      </div>

      <div class="section-head"><span class="section-title">Agenda · ${DateUtil.shortDay(this.selectedIso)}, ${DateUtil.formatShort(this.selectedIso)}</span></div>
      ${dayClasses.map(o => this.renderSessionCard(o, courseById)).join('')}
      ${dayTasks.map(t => {
        const c = courseById[t.courseId];
        return `<div class="card row-between" style="padding:10px 12px;margin-bottom:8px">
          <div style="min-width:0"><strong class="truncate" style="font-size:13px">${escHtml(t.title)}</strong><div class="muted-xs">${escHtml(c?.code || 'General')} · ${escHtml(t.activityType || 'Task')}</div></div>
          <span class="badge ${t.completed ? 'emerald' : 'amber'}">${t.completed ? 'Done' : 'Due'}</span>
        </div>`;
      }).join('')}
      ${(!dayClasses.length && !dayTasks.length) ? '<div class="card muted">No classes or deadlines on this date.</div>' : ''}
    `;

    el.querySelector('#btnPrevMo').onclick = () => { if (this.calMonth === 0) { this.calMonth = 11; this.calYear--; } else this.calMonth--; UI.renderTab(1); };
    el.querySelector('#btnNextMo').onclick = () => { if (this.calMonth === 11) { this.calMonth = 0; this.calYear++; } else this.calMonth++; UI.renderTab(1); };
    el.querySelectorAll('[data-cal-iso]').forEach(b => { b.onclick = () => { this.selectedIso = b.dataset.calIso; UI.renderTab(1); }; });
    this.bindOccClicks(el);
  },

  bindOccClicks(el) {
    el.querySelectorAll('[data-occ]').forEach(b => {
      b.onclick = () => {
        const [sid, dateIso, origIso] = b.dataset.occ.split('|');
        this.openSessionActionSheet(sid, dateIso, origIso);
      };
    });
  },

  openSessionActionSheet(sessionId, dateIso, originalDateIso = dateIso) {
    const ses = Store.state.sessions.find(s => s.id === sessionId);
    if (!ses) return;
    const course = Store.state.courses.find(c => c.id === ses.courseId);
    const ov = Store.state.sessionOverrides.find(o => o.sessionId === sessionId && o.originalDate === originalDateIso);
    const att = Store.state.attendance.find(a => a.courseId === ses.courseId && a.sessionDate === dateIso);
    const canManage = typeof RBAC === 'undefined' || course?.scope !== 'section' || RBAC.can('editCourse', ses.courseId);

    const body = UI.openSheet(`${course?.code || 'Class'} · ${DateUtil.formatShort(dateIso)}`, `
      <div class="muted" style="margin-bottom:12px">
        ${DateUtil.format12h(ov?.newStartTime || ses.startTime)} – ${DateUtil.format12h(ov?.newEndTime || ses.endTime)} · ${escHtml(ov?.newLocationOrUrl || ses.locationOrUrl || ses.modality)}
      </div>
      <div class="field">
        <label>Attendance (${DateUtil.formatShort(dateIso)})</label>
        <div class="grid-2">
          ${['present','late','excused','absent'].map(st => `<button class="btn-ghost btn-sm" data-att="${st}" type="button" style="${att?.status === st ? 'border-color:var(--emerald);color:var(--emerald-text)' : ''}">${st.toUpperCase()}</button>`).join('')}
        </div>
      </div>
      ${canManage ? `
        <div class="field" style="margin-top:12px">
          <label>Single-Day Override (Keeps Recurring Slot Intact)</label>
          <div class="grid-2">
            <button class="btn-ghost" id="btnTempResched" type="button">${iconSvg('repeat', 14)} Reschedule</button>
            <button class="btn-danger" id="btnMarkCancel" type="button">${iconSvg('slash', 14)} Cancel Class</button>
          </div>
          ${ov ? `<button class="btn-ghost" id="btnRevertOv" style="width:100%;margin-top:8px" type="button">Revert to Regular Schedule</button>` : ''}
        </div>
        <div class="grid-2" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
          <button class="btn-ghost" id="btnEditRecur" type="button">${iconSvg('edit', 14)} Edit Recurring</button>
          <button class="btn-danger" id="btnDelRecur" type="button">${iconSvg('trash', 14)} Delete Slot</button>
        </div>
      ` : `
        <button class="btn-ghost" id="btnSuggestSched" style="width:100%;margin-top:10px" type="button">${iconSvg('alert', 14)} Suggest Schedule Correction</button>
      `}
    `);

    body.querySelectorAll('[data-att]').forEach(b => {
      b.onclick = () => {
        const status = b.dataset.att;
        Store.mutate(`Logged ${status} for ${course?.code || 'class'}`, 'schedule', (st) => {
          st.attendance = st.attendance.filter(a => !(a.courseId === ses.courseId && a.sessionDate === dateIso));
          st.attendance.push({ id: uid('att'), semesterId: st.activeSemesterId, courseId: ses.courseId, sessionDate: dateIso, status });
        });
        UI.closeSheet();
      };
    });

    if (canManage) {
      body.querySelector('#btnTempResched').onclick = () => this.openRescheduleSheet(ses, originalDateIso, ov);
      body.querySelector('#btnMarkCancel').onclick = () => {
        Store.mutate(`Cancelled ${course?.code || 'class'} on ${DateUtil.formatShort(originalDateIso)}`, 'schedule', (st) => {
          st.sessionOverrides = st.sessionOverrides.filter(o => !(o.sessionId === ses.id && o.originalDate === originalDateIso));
          st.sessionOverrides.push({ id: uid('ov'), semesterId: st.activeSemesterId, sessionId: ses.id, originalDate: originalDateIso, overrideType: 'cancelled', reason: 'Class cancelled' });
        });
        UI.closeSheet();
      };
      const rev = body.querySelector('#btnRevertOv');
      if (rev) rev.onclick = () => {
        Store.mutate('Reverted schedule override', 'schedule', (st) => { st.sessionOverrides = st.sessionOverrides.filter(o => o.id !== ov.id); });
        UI.closeSheet();
      };
      body.querySelector('#btnEditRecur').onclick = () => this.openSessionForm(ses);
      body.querySelector('#btnDelRecur').onclick = () => {
        Store.mutate('Deleted recurring class slot', 'schedule', (st) => {
          st.sessions = st.sessions.filter(s => s.id !== ses.id);
          st.sessionOverrides = st.sessionOverrides.filter(o => o.sessionId !== ses.id);
        });
        UI.closeSheet();
      };
    } else {
      body.querySelector('#btnSuggestSched').onclick = () => {
        if (Modules.openSuggestCorrection) Modules.openSuggestCorrection('session', ses.id, ses.courseId, `${course?.code || 'Class'} (${DateUtil.formatShort(dateIso)})`);
      };
    }
  },

  openRescheduleSheet(ses, originalDateIso, existingOv) {
    let mod = existingOv?.newModality || ses.modality || 'onsite';
    const body = UI.openSheet('Temporary Reschedule', `
      <div class="field"><label>New Date</label><input class="input" id="ovDate" type="date" value="${escHtml(existingOv?.newDate || originalDateIso)}" /></div>
      <div class="grid-2">
        <div class="field"><label>Start</label><input class="input" id="ovStart" type="time" value="${escHtml(existingOv?.newStartTime || ses.startTime)}" /></div>
        <div class="field"><label>End</label><input class="input" id="ovEnd" type="time" value="${escHtml(existingOv?.newEndTime || ses.endTime)}" /></div>
      </div>
      <div class="field"><label>Modality</label><button class="cselect-trigger" id="ovModBtn" type="button"><span id="ovModLbl">${mod === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 15)}</button></div>
      <div class="field"><label>Room or Online Link</label><input class="input" id="ovLoc" value="${escHtml(existingOv?.newLocationOrUrl || ses.locationOrUrl || '')}" /></div>
      <div class="field"><label>Reason (Optional)</label><input class="input" id="ovReason" value="${escHtml(existingOv?.reason || '')}" placeholder="e.g., Prof moved to Google Meet" /></div>
      <button class="btn-primary" id="btnSaveOv" style="width:100%" type="button">Save Temporary Reschedule</button>
    `);
    body.querySelector('#ovModBtn').onclick = (e) => {
      UI.openPopover(e.currentTarget, [{ id: 'onsite', label: 'Onsite', active: mod === 'onsite' }, { id: 'online', label: 'Online', active: mod === 'online' }], (p) => {
        mod = p.id; body.querySelector('#ovModLbl').textContent = p.label;
      });
    };
    body.querySelector('#btnSaveOv').onclick = () => {
      const newDate = body.querySelector('#ovDate').value || originalDateIso;
      Store.mutate(`Rescheduled class to ${DateUtil.formatShort(newDate)}`, 'schedule', (st) => {
        st.sessionOverrides = st.sessionOverrides.filter(o => !(o.sessionId === ses.id && o.originalDate === originalDateIso));
        st.sessionOverrides.push({
          id: uid('ov'), semesterId: st.activeSemesterId, sessionId: ses.id, originalDate: originalDateIso,
          overrideType: 'rescheduled', newDate, newStartTime: body.querySelector('#ovStart').value,
          newEndTime: body.querySelector('#ovEnd').value, newModality: mod,
          newLocationOrUrl: body.querySelector('#ovLoc').value.trim(), reason: body.querySelector('#ovReason').value.trim()
        });
      });
      UI.closeSheet();
    };
  },

  openSessionForm(existing) {
    const courses = Store.scoped('courses');
    if (!courses.length) return UI.toast('Add a course first in Courses tab', false);
    const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    let courseId = existing?.courseId || courses[0].id;
    let dow = existing ? Number(existing.dayOfWeek) : 1;
    let mod = existing?.modality || 'onsite';

    const body = UI.openSheet(existing ? 'Edit Recurring Class' : 'Add Class Session', `
      <div class="field"><label>Course</label><button class="cselect-trigger" id="sfCourse" type="button"><span id="sfCourseLbl">${escHtml(courses.find(c => c.id === courseId)?.code || '')}</span>${iconSvg('chevronDown', 15)}</button></div>
      <div class="grid-2">
        <div class="field"><label>Day</label><button class="cselect-trigger" id="sfDow" type="button"><span id="sfDowLbl">${days[dow]}</span>${iconSvg('chevronDown', 15)}</button></div>
        <div class="field"><label>Modality</label><button class="cselect-trigger" id="sfMod" type="button"><span id="sfModLbl">${mod === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 15)}</button></div>
      </div>
      <div class="grid-2">
        <div class="field"><label>Start Time</label><input class="input" id="sfStart" type="time" value="${escHtml(existing?.startTime || '09:00')}" /></div>
        <div class="field"><label>End Time</label><input class="input" id="sfEnd" type="time" value="${escHtml(existing?.endTime || '10:30')}" /></div>
      </div>
      <div class="field"><label>Room or Online Link</label><input class="input" id="sfLoc" value="${escHtml(existing?.locationOrUrl || '')}" placeholder="e.g., Room 304 or https://meet.google.com/..." /></div>
      <button class="btn-primary" id="btnSaveSes" style="width:100%" type="button">${existing ? 'Save Changes' : 'Add to Timetable'}</button>
    `);
    body.querySelector('#sfCourse').onclick = (e) => UI.openPopover(e.currentTarget, courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === courseId })), (p) => { courseId = p.id; body.querySelector('#sfCourseLbl').textContent = p.label; });
    body.querySelector('#sfDow').onclick = (e) => UI.openPopover(e.currentTarget, days.map((d, i) => ({ id: i, label: d, active: i === dow })), (p) => { dow = p.id; body.querySelector('#sfDowLbl').textContent = p.label; });
    body.querySelector('#sfMod').onclick = (e) => UI.openPopover(e.currentTarget, [{ id: 'onsite', label: 'Onsite', active: mod === 'onsite' }, { id: 'online', label: 'Online', active: mod === 'online' }], (p) => { mod = p.id; body.querySelector('#sfModLbl').textContent = p.label; });
    body.querySelector('#btnSaveSes').onclick = () => {
      const startTime = body.querySelector('#sfStart').value || '09:00';
      const endTime = body.querySelector('#sfEnd').value || '10:30';
      const locationOrUrl = body.querySelector('#sfLoc').value.trim();
      Store.mutate(existing ? 'Updated class session' : 'Added class session', 'schedule', (st) => {
        if (existing) {
          const t = st.sessions.find(s => s.id === existing.id);
          if (t) Object.assign(t, { courseId, dayOfWeek: dow, startTime, endTime, modality: mod, locationOrUrl });
        } else {
          st.sessions.push({ id: uid('ses'), semesterId: st.activeSemesterId, courseId, dayOfWeek: dow, startTime, endTime, modality: mod, locationOrUrl });
        }
      });
      UI.closeSheet();
    };
  }
};

Modules.tabs[1] = (pane) => ScheduleView.render(pane);
Modules.openAddSession = () => ScheduleView.openSessionForm(null);
