const RBAC = {
  role() { return Store.state.section?.activeRole || 'student'; },
  currentRoleLabel() { return (ROLES.find(r => r.id === this.role()) || ROLES[4]).label; },
  currentActorName() {
    const me = Store.state.roster.find(m => m.id === Store.state.section.currentUserId);
    return me ? me.name : 'You';
  },
  can(action, courseId = null, room = null) {
    const r = this.role();
    if (action === 'manageSection') return r === 'section_admin';
    if (action === 'assignRoles') return r === 'section_admin' || r === 'professor';
    if (action === 'editCourse' || action === 'groupings' || action === 'approveSuggestion') {
      if (r === 'section_admin' || r === 'professor') return true;
      if (r === 'subject_beadle') return !courseId || courseId === Store.state.section.beadleCourseId;
      return false;
    }
    if (action === 'manageSubtasks') {
      if (r === 'section_admin') return true;
      if (r === 'subject_beadle') return !courseId || courseId === Store.state.section.beadleCourseId;
      if (r === 'group_leader') return !room || room.leaderId === Store.state.section.currentUserId || true;
      return false;
    }
    return false;
  }
};

const SectionHub = {
  subTab: 'roster', // 'roster' | 'queue' | 'audit'

  open() {
    UI.setDrawer(false);
    this.render();
  },

  render() {
    const sec = Store.state.section;
    const courses = Store.scoped('courses');
    const pendingSug = Store.scoped('suggestions').filter(s => s.status === 'pending');
    const audits = Store.scoped('auditLogs');

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnSecBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Section & RBAC Hub</strong>
        <button class="btn-ghost btn-sm" id="btnJoinCode" type="button">Join Code</button>
      </div>
      <div class="sub-body" id="secHubBody">
        ${sec.joined ? `
          <div class="hero-card" style="padding:14px">
            <div class="hero-card-bg-art"></div>
            <div style="position:relative;z-index:1">
              <div class="row-between">
                <div>
                  <strong style="font-size:16px">${escHtml(sec.name)}</strong>
                  <div class="muted-xs">${Store.state.roster.filter(r => r.status !== 'dropped').length} active members · Role: ${escHtml(RBAC.currentRoleLabel())}</div>
                </div>
                <button class="badge emerald" id="btnCopyJoin" type="button">${iconSvg('copy', 11)} ${escHtml(sec.joinCode)}</button>
              </div>
              ${(sec.crossSubjectCodes || []).length ? `
                <div class="row-gap" style="margin-top:10px;flex-wrap:wrap">
                  <span class="muted-xs">Irregular Subjects:</span>
                  ${sec.crossSubjectCodes.map(x => `<span class="badge cyan">${escHtml(x.code)} (${escHtml(x.fromSection)})</span>`).join('')}
                </div>
              ` : ''}
              <div class="row-gap" style="margin-top:10px">
                <button class="btn-ghost btn-sm" id="btnAddIrreg" type="button">${iconSvg('plus', 12)} Subject Code</button>
                <button class="btn-danger btn-sm" id="btnLeaveSec" type="button">Leave Section</button>
              </div>
            </div>
          </div>

          <div class="seg-bar" style="margin-bottom:12px">
            <button class="seg-btn ${this.subTab === 'roster' ? 'active' : ''}" data-stab="roster" type="button">Roster (${Store.state.roster.length})</button>
            <button class="seg-btn ${this.subTab === 'queue' ? 'active' : ''}" data-stab="queue" type="button">Fixes (${pendingSug.length})</button>
            <button class="seg-btn ${this.subTab === 'audit' ? 'active' : ''}" data-stab="audit" type="button">Audit (${audits.length})</button>
          </div>

          ${this.subTab === 'roster' ? this.renderRosterHtml(courses)
            : this.subTab === 'queue' ? this.renderSuggestionsHtml(pendingSug)
            : this.renderAuditHtml(audits)}
        ` : `
          <div class="card">
            <strong style="font-size:15px">Solo Workspace Active</strong>
            <p class="muted" style="margin:6px 0 12px">Cenisco works standalone by default. Join a Home Section or link a standalone Subject Code (for irregular loads) to sync shared schedules, tasks, and groupings.</p>
            <button class="btn-primary" id="btnJoinEmpty" style="width:100%" type="button">Join Section or Subject Code</button>
          </div>
        `}
      </div>
    `, () => this.render());

    el.querySelector('#btnSecBack').onclick = () => UI.closeSubView();
    el.querySelector('#btnJoinCode').onclick = () => this.openJoinCodeSheet();
    const je = el.querySelector('#btnJoinEmpty');
    if (je) je.onclick = () => this.openJoinCodeSheet();

    if (sec.joined) {
      el.querySelector('#btnCopyJoin').onclick = () => {
        navigator.clipboard?.writeText(sec.joinCode).catch(() => {});
        UI.toast(`Copied ${sec.joinCode}`, false);
      };
      el.querySelector('#btnAddIrreg').onclick = () => this.openJoinCodeSheet('subject');
      el.querySelector('#btnLeaveSec').onclick = () => this.openDetachGuard();
      el.querySelectorAll('[data-stab]').forEach(b => { b.onclick = () => { this.subTab = b.dataset.stab; this.render(); }; });

      el.querySelectorAll('[data-roster-id]').forEach(b => {
        b.onclick = () => this.openMemberSheet(b.dataset.rosterId);
      });
      el.querySelectorAll('[data-sug-ok]').forEach(b => {
        b.onclick = () => this.resolveSuggestion(b.dataset.sugOk, true);
      });
      el.querySelectorAll('[data-sug-no]').forEach(b => {
        b.onclick = () => this.resolveSuggestion(b.dataset.sugNo, false);
      });
    }
  },

  renderRosterHtml(courses) {
    const cMap = Object.fromEntries(courses.map(c => [c.id, c.code]));
    return Store.state.roster.map(m => {
      const roleLbl = (ROLES.find(r => r.id === m.role) || ROLES[4]).label;
      const scopeTxt = m.role === 'subject_beadle' && m.beadleCourseId ? ` · ${cMap[m.beadleCourseId] || 'Course'}` : '';
      return `<button class="card" data-roster-id="${m.id}" type="button" style="width:100%;text-align:left;padding:11px;margin-bottom:8px;opacity:${m.status === 'dropped' ? 0.5 : 1}">
        <div class="row-between">
          <div style="min-width:0">
            <strong class="truncate">${escHtml(m.name)}</strong>
            ${m.status === 'dropped' ? '<span class="badge red" style="margin-left:6px">Dropped</span>' : ''}
          </div>
          <span class="badge ${m.role === 'professor' ? 'amber' : m.role === 'section_admin' ? 'emerald' : ''}">${escHtml(roleLbl + scopeTxt)}</span>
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
            <button class="btn-primary btn-sm" data-sug-ok="${s.id}" type="button">Approve & Apply</button>
          </div>
        ` : '<div class="muted-xs" style="margin-top:6px">Awaiting officer approval</div>'}
      </div>`;
    }).join('') : '<div class="card muted">No pending deadline or schedule suggestions.</div>';
  },

  renderAuditHtml(audits) {
    return audits.length ? audits.map(a => `
      <div class="card" style="padding:11px;margin-bottom:8px">
        <div class="row-between">
          <strong class="truncate" style="font-size:13px">${escHtml(a.title)}</strong>
          <span class="badge">${escHtml(a.actorRole)}</span>
        </div>
        <div class="muted" style="margin-top:4px">${escHtml(a.field)}: <span class="strike">${escHtml(a.before)}</span> → <strong style="color:var(--emerald-text)">${escHtml(a.after)}</strong></div>
        <div class="muted-xs" style="margin-top:2px">${escHtml(a.actorName)} · ${escHtml(a.reason || '')}</div>
      </div>
    `).join('') : '<div class="card muted">No shared deadline or schedule edits logged yet.</div>';
  },

  resolveSuggestion(sugId, approve) {
    const sug = Store.state.suggestions.find(s => s.id === sugId);
    if (!sug) return;
    Store.mutate(approve ? `Approved fix for ${sug.title}` : 'Dismissed suggestion', 'section', (st) => {
      const target = st.suggestions.find(s => s.id === sugId);
      if (!target) return;
      target.status = approve ? 'approved' : 'dismissed';
      if (approve && target.entityType === 'task') {
        const t = st.tasks.find(x => x.id === target.entityId);
        if (t && target.proposedField === 'dueAt') {
          const prev = t.dueAt ? DateUtil.formatShort(t.dueAt.slice(0, 10)) : 'None';
          t.dueAt = target.proposedValue;
          st.auditLogs.unshift({
            id: uid('aud'), semesterId: st.activeSemesterId, courseId: t.courseId,
            entityType: 'task', entityId: t.id, title: t.title, field: 'dueAt',
            before: prev, after: DateUtil.formatShort(target.proposedValue.slice(0, 10)),
            actorName: RBAC.currentActorName(), actorRole: RBAC.currentRoleLabel(),
            reason: `Approved suggestion from ${target.suggestedBy}: ${target.reason}`,
            timestamp: new Date().toISOString()
          });
        }
      }
    });
    this.render();
  },

  openMemberSheet(memberId) {
    const m = Store.state.roster.find(x => x.id === memberId);
    if (!m) return;
    const canAssign = RBAC.can('assignRoles');
    const courses = Store.scoped('courses');
    let role = m.role;
    let beadleCourseId = m.beadleCourseId || (courses[0]?.id || null);
    let status = m.status || 'active';
    let skills = new Set(m.skills || []);

    const body = UI.openSheet(m.name, `
      <div class="field">
        <label>Assigned Role</label>
        <button class="cselect-trigger" id="msRole" type="button" ${canAssign ? '' : 'disabled'}>
          <span id="msRoleLbl">${(ROLES.find(r => r.id === role) || ROLES[4]).label}</span>${iconSvg('chevronDown', 14)}
        </button>
      </div>
      <div class="field" id="msBeadleWrap" ${role === 'subject_beadle' ? '' : 'hidden'}>
        <label>Beadle Assigned Course</label>
        <button class="cselect-trigger" id="msCourse" type="button"><span id="msCourseLbl">${escHtml(courses.find(c => c.id === beadleCourseId)?.code || 'Select Course')}</span>${iconSvg('chevronDown', 14)}</button>
      </div>
      <div class="field">
        <label>Skill / Role Tags (Used by Groupings Randomizer)</label>
        <div class="row-gap" style="flex-wrap:wrap">
          ${SKILL_TAGS.map(t => `<button class="chip ${skills.has(t) ? 'active' : ''}" data-sk="${t}" type="button">${t}</button>`).join('')}
        </div>
      </div>
      <div class="switch-row">
        <div><strong style="font-size:13px">Active Enrollment</strong><div class="muted-xs">Dropped students are excluded from groupings</div></div>
        <button class="toggle ${status === 'active' ? 'on' : ''}" id="msActiveTog" type="button"></button>
      </div>
      <button class="btn-primary" id="btnSaveMem" style="width:100%;margin-top:12px" type="button">Save Member</button>
    `);

    if (canAssign) {
      body.querySelector('#msRole').onclick = (e) => {
        UI.openPopover(e.currentTarget, ROLES.map(r => ({ id: r.id, label: r.label, active: r.id === role })), (p) => {
          role = p.id; body.querySelector('#msRoleLbl').textContent = p.label;
          body.querySelector('#msBeadleWrap').hidden = role !== 'subject_beadle';
        });
      };
      body.querySelector('#msCourse').onclick = (e) => {
        UI.openPopover(e.currentTarget, courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === beadleCourseId })), (p) => {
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
    body.querySelector('#btnSaveMem').onclick = () => {
      Store.mutate(`Updated ${m.name}`, 'section', (st) => {
        const t = st.roster.find(x => x.id === memberId);
        if (t) Object.assign(t, { role, beadleCourseId: role === 'subject_beadle' ? beadleCourseId : null, status, skills: Array.from(skills) });
      });
      UI.closeSheet(); this.render();
    };
  },

  openJoinCodeSheet(defaultMode = 'section') {
    let mode = defaultMode;
    const body = UI.openSheet('Dual-Code Enrollment', `
      <div class="seg-bar cols-2" style="margin-bottom:12px">
        <button class="seg-btn ${mode === 'section' ? 'active' : ''}" data-jm="section" type="button">Home Section</button>
        <button class="seg-btn ${mode === 'subject' ? 'active' : ''}" data-jm="subject" type="button">Subject Code</button>
      </div>
      <div class="field"><label id="jcLbl">${mode === 'section' ? 'Section Join Code' : 'Standalone Subject Code (Irregular Load)'}</label>
        <input class="input" id="jcInput" placeholder="${mode === 'section' ? 'e.g., CEN-22A-84K' : 'e.g., SUB-OS201-M9'}" />
      </div>
      <div class="field"><label>${mode === 'section' ? 'Section Name' : 'Origin Section Label'}</label>
        <input class="input" id="jcName" placeholder="${mode === 'section' ? 'e.g., BSIT 2-2' : 'e.g., BSIT 2-4'}" />
      </div>
      <button class="btn-primary" id="btnJoinApply" style="width:100%" type="button">Connect Code</button>
    `);
    body.querySelectorAll('[data-jm]').forEach(b => {
      b.onclick = () => {
        mode = b.dataset.jm;
        body.querySelectorAll('[data-jm]').forEach(x => x.classList.toggle('active', x.dataset.jm === mode));
        body.querySelector('#jcLbl').textContent = mode === 'section' ? 'Section Join Code' : 'Standalone Subject Code (Irregular Load)';
      };
    });
    body.querySelector('#btnJoinApply').onclick = () => {
      const code = body.querySelector('#jcInput').value.trim().toUpperCase();
      const name = body.querySelector('#jcName').value.trim() || 'Linked Section';
      if (!code) return UI.toast('Enter a join code', false);
      Store.mutate(mode === 'section' ? `Joined ${name}` : `Enrolled subject ${code}`, 'section', (st) => {
        if (mode === 'section') {
          st.section.joined = true; st.section.name = name; st.section.joinCode = code;
          st.section.inboundEmail = `sec-${name.toLowerCase().replace(/[^a-z0-9]/g, '')}@in.cenisco.app`;
          if (!st.roster.length) st.roster.push({ id: st.section.currentUserId, name: 'You', role: st.section.activeRole, status: 'active', skills: ['Leader'] });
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
      UI.closeSheet(); this.render();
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
        st.courses.forEach(c => { if (c.scope === 'section') c.scope = 'personal'; });
        st.tasks.forEach(t => { if (t.scope === 'section') t.scope = 'personal'; });
      });
      UI.closeSheet(); this.render();
    };
    body.querySelector('#btnWipeSynced').onclick = () => {
      Store.mutate('Left section & removed synced items', 'section', (st) => {
        st.section.joined = false;
        st.courses = st.courses.filter(c => c.scope !== 'section');
        st.tasks = st.tasks.filter(t => t.scope !== 'section');
      });
      UI.closeSheet(); this.render();
    };
  },

  openAuditForEntity(entityType, entityId) {
    const list = Store.scoped('auditLogs').filter(a => a.entityType === entityType && a.entityId === entityId);
    UI.openSheet('Change Audit Trail', this.renderAuditHtml(list));
  },

  openSuggestCorrection(entityType, entityId, courseId, title) {
    const body = UI.openSheet('Suggest Correction', `
      <div style="font-weight:700;margin-bottom:10px">${escHtml(title)}</div>
      <div class="field"><label>Proposed Due Date / Schedule Fix</label><input class="input" id="sugVal" type="datetime-local" /></div>
      <div class="field"><label>Reason / Proof</label><textarea class="textarea" id="sugReason" rows="3" placeholder="e.g., Prof announced extension in class GC..."></textarea></div>
      <button class="btn-primary" id="btnSendSug" style="width:100%" type="button">Submit to Officers</button>
    `);
    body.querySelector('#btnSendSug').onclick = () => {
      const raw = body.querySelector('#sugVal').value;
      const reason = body.querySelector('#sugReason').value.trim();
      if (!raw) return UI.toast('Pick a proposed date/time', false);
      Store.mutate('Submitted correction suggestion', 'section', (st) => {
        st.suggestions.unshift({
          id: uid('sug'), semesterId: st.activeSemesterId, courseId, entityType, entityId, title,
          proposedField: 'dueAt', proposedValue: `${raw}:00+08:00`,
          reason: reason || 'Classmate correction', suggestedBy: RBAC.currentActorName(),
          status: 'pending', createdAt: new Date().toISOString()
        });
      });
      UI.closeSheet();
    };
  }
};

Modules.openSectionHub = () => SectionHub.open();
Modules.openAuditForEntity = (t, id) => SectionHub.openAuditForEntity(t, id);
Modules.openSuggestCorrection = (t, id, cid, title) => SectionHub.openSuggestCorrection(t, id, cid, title);
