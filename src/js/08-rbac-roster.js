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
    if (action === 'editCourse' || action === 'groupings' || action === 'approveSuggestion') {
      if (r === 'section_admin' || r === 'professor') return true;
      if (r === 'subject_beadle') return !courseId || courseId === Store.state.section.beadleCourseId;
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

  generateCode(prefix, label) {
    const clean = String(label || 'SEC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'SEC';
    const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
    return `${prefix}-${clean}-${rand}`;
  },

  render() {
    const sec = Store.state.section;
    const courses = Store.scoped('courses');
    const pendingSug = Store.scoped('suggestions').filter(s => s.status === 'pending');
    const audits = Store.scoped('auditLogs');
    const canAssign = RBAC.can('assignRoles');

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnSecBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Section & Roster</strong>
        ${sec.joined
          ? `<button class="btn-ghost btn-sm" id="btnJoinCode" type="button">+ Code</button>`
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
                  <div class="muted-xs">${sec.program ? `${escHtml(sec.program)} · ` : ''}${Store.state.roster.filter(r => r.status !== 'dropped').length} active members · ${escHtml(RBAC.currentRoleLabel())}</div>
                </div>
                <button class="badge teal" id="btnCopyJoin" type="button">${iconSvg('copy', 11)} ${escHtml(sec.joinCode)}</button>
              </div>
              ${(sec.crossSubjectCodes || []).length ? `
                <div class="row-gap" style="margin-top:10px;flex-wrap:wrap">
                  <span class="muted-xs">Irregular Subjects:</span>
                  ${sec.crossSubjectCodes.map(x => `<span class="badge cyan">${escHtml(x.code)} (${escHtml(x.fromSection)})</span>`).join('')}
                </div>
              ` : ''}
              <div class="row-gap" style="margin-top:11px;flex-wrap:wrap">
                <button class="btn-primary btn-sm" id="btnCopyInvite" type="button">${iconSvg('copy', 12)} Share Invite</button>
                <button class="btn-ghost btn-sm" id="btnAddIrreg" type="button">${iconSvg('plus', 12)} Subject Code</button>
                <button class="btn-danger btn-sm" id="btnLeaveSec" type="button">Leave</button>
              </div>
            </div>
          </div>

          <div class="seg-bar" style="margin-bottom:12px">
            <button class="seg-btn ${this.subTab === 'roster' ? 'active' : ''}" data-stab="roster" type="button">Roster (${Store.state.roster.length})</button>
            <button class="seg-btn ${this.subTab === 'queue' ? 'active' : ''}" data-stab="queue" type="button">Fixes (${pendingSug.length})</button>
            <button class="seg-btn ${this.subTab === 'audit' ? 'active' : ''}" data-stab="audit" type="button">Audit (${audits.length})</button>
          </div>

          ${this.subTab === 'roster' ? `
            ${canAssign ? `
              <div class="row-between" style="margin-bottom:10px">
                <span class="muted-xs">Tap any member to change role or tags</span>
                <button class="btn-primary btn-sm" id="btnAddMember" type="button">${iconSvg('userPlus', 13)} Add / Appoint</button>
              </div>
            ` : ''}
            ${this.renderRosterHtml(courses)}
          ` : this.subTab === 'queue' ? this.renderSuggestionsHtml(pendingSug)
            : this.renderAuditHtml(audits)}
        ` : `
          <div class="welcome-teal-card">
            <div class="hero-card-bg-art"></div>
            <div style="position:relative;z-index:1">
              <strong style="font-size:16px;display:block;margin-bottom:4px">Host or Join a Section</strong>
              <div class="welcome-teal-body">Anyone can create and host a section (you become Section Admin and can appoint Professors, Subject Beadles, and Group Leaders) or join an existing section with a code.</div>
              <div class="grid-2">
                <button class="welcome-btn-solid" id="btnHostEmpty" type="button">${iconSvg('plus', 14)} Create Section</button>
                <button class="welcome-btn-glass" id="btnJoinEmpty" type="button">${iconSvg('users', 14)} Join Code</button>
              </div>
            </div>
          </div>

          <div class="card" style="padding:13px">
            <strong style="font-size:13.5px;display:block;margin-bottom:6px">5-Tier Role Permissions</strong>
            <div class="muted" style="line-height:1.55">
              <strong>Section Admin:</strong> Creates section, appoints Professors &amp; Beadles, manages shared schedules &amp; tasks.<br/>
              <strong>Professor:</strong> Appointed by Admin; can lock official deadlines &amp; manage assigned courses.<br/>
              <strong>Subject Beadle:</strong> Manages tasks &amp; schedules for their assigned course only.<br/>
              <strong>Group Leader / Student:</strong> Tracks personal grades privately &amp; submits deadline suggestions.
            </div>
          </div>
        `}
      </div>
    `, () => this.render());

    el.querySelector('#btnSecBack').onclick = () => UI.closeSubView();
    const ht = el.querySelector('#btnHostTop');
    if (ht) ht.onclick = () => this.openCreateSectionSheet();
    const he = el.querySelector('#btnHostEmpty');
    if (he) he.onclick = () => this.openCreateSectionSheet();
    const jc = el.querySelector('#btnJoinCode');
    if (jc) jc.onclick = () => this.openJoinCodeSheet();
    const je = el.querySelector('#btnJoinEmpty');
    if (je) je.onclick = () => this.openJoinCodeSheet();

    if (sec.joined) {
      el.querySelector('#btnCopyJoin').onclick = () => {
        navigator.clipboard?.writeText(sec.joinCode).catch(() => {});
        UI.toast(`Copied ${sec.joinCode}`, false);
      };
      el.querySelector('#btnCopyInvite').onclick = () => {
        const msg = `Join ${sec.name} on Cenisco!\nSection Code: ${sec.joinCode}` +
          (sec.inboundEmail ? `\nForward Prof Emails: ${sec.inboundEmail}` : '');
        navigator.clipboard?.writeText(msg).catch(() => {});
        UI.toast('Copied section invite message', false);
      };
      el.querySelector('#btnAddIrreg').onclick = () => this.openJoinCodeSheet('subject');
      el.querySelector('#btnLeaveSec').onclick = () => this.openDetachGuard();
      el.querySelectorAll('[data-stab]').forEach(b => { b.onclick = () => { this.subTab = b.dataset.stab; this.render(); }; });

      const addMem = el.querySelector('#btnAddMember');
      if (addMem) addMem.onclick = () => this.openAddMemberSheet();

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

  openCreateSectionSheet() {
    const body = UI.openSheet('Create & Host Section', `
      <div class="field"><label>Section Name</label><input class="input" id="csName" placeholder="e.g., BSIT 2-2" /></div>
      <div class="field"><label>Program / School (Optional)</label><input class="input" id="csProg" placeholder="e.g., PUP Sta. Mesa · CCIS" /></div>
      <div class="field"><label>Your Display Name (Section Admin)</label><input class="input" id="csHost" placeholder="e.g., Van Bajao" /></div>
      <div class="muted-xs" style="margin-bottom:12px">You will be registered as <strong>Section Admin</strong> with a unique join code. You can appoint Professors, Subject Beadles, and Group Leaders immediately after.</div>
      <button class="btn-primary" id="btnCreateSec" style="width:100%" type="button">Create &amp; Host Section</button>
    `);
    body.querySelector('#btnCreateSec').onclick = () => {
      const name = body.querySelector('#csName').value.trim();
      const prog = body.querySelector('#csProg').value.trim();
      const host = body.querySelector('#csHost').value.trim() || 'Section Admin';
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
        st.roster = [{
          id: 'mem_me', name: host, role: 'section_admin',
          beadleCourseId: null, status: 'active', skills: ['Leader']
        }];
      });
      UI.closeSheet(); this.render();
    };
  },

  openAddMemberSheet() {
    const courses = Store.scoped('courses');
    let role = 'student';
    let beadleCourseId = courses[0]?.id || null;
    const body = UI.openSheet('Add Member / Appoint Role', `
      <div class="field"><label>Full Name</label><input class="input" id="amName" placeholder="e.g., Prof. R. Santos or Kurt Mendoza" /></div>
      <div class="field"><label>Email (Optional)</label><input class="input" id="amEmail" type="email" placeholder="name@school.edu.ph" /></div>
      <div class="field">
        <label>Appoint Role</label>
        <button class="cselect-trigger" id="amRole" type="button">
          <span id="amRoleLbl">Student</span>${iconSvg('chevronDown', 14)}
        </button>
      </div>
      <div class="field" id="amCourseWrap" hidden>
        <label>Assigned Course</label>
        <button class="cselect-trigger" id="amCourse" type="button">
          <span id="amCourseLbl">${escHtml(courses[0]?.code || 'Select Course')}</span>${iconSvg('chevronDown', 14)}
        </button>
      </div>
      <button class="btn-primary" id="btnSaveAddMem" style="width:100%" type="button">Add to Section Roster</button>
    `);
    body.querySelector('#amRole').onclick = (e) => {
      UI.openPopover(e.currentTarget, ROLES.map(r => ({ id: r.id, label: r.label, active: r.id === role })), (p) => {
        role = p.id;
        body.querySelector('#amRoleLbl').textContent = p.label;
        body.querySelector('#amCourseWrap').hidden = !(role === 'subject_beadle' || role === 'professor') || !courses.length;
      });
    };
    body.querySelector('#amCourse').onclick = (e) => {
      UI.openPopover(e.currentTarget, courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === beadleCourseId })), (p) => {
        beadleCourseId = p.id;
        body.querySelector('#amCourseLbl').textContent = p.label;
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
      UI.closeSheet(); this.render();
    };
  },

  renderRosterHtml(courses) {
    const cMap = Object.fromEntries(courses.map(c => [c.id, c.code]));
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
    }).join('') || '<div class="card muted">No roster entries yet. Tap Add / Appoint above to add classmates or professors.</div>';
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

  renderAuditHtml(audits) {
    return audits.length ? audits.map(a => `
      <div class="card" style="padding:11px;margin-bottom:8px">
        <div class="row-between">
          <strong class="truncate" style="font-size:13px">${escHtml(a.title)}</strong>
          <span class="badge">${escHtml(a.actorRole)}</span>
        </div>
        <div class="muted" style="margin-top:4px">${escHtml(a.field)}: <span class="strike">${escHtml(a.before)}</span> → <strong style="color:var(--teal-text)">${escHtml(a.after)}</strong></div>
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
    const isSelf = memberId === Store.state.section.currentUserId;

    const body = UI.openSheet(m.name, `
      <div class="field">
        <label>Appointed Role</label>
        <button class="cselect-trigger" id="msRole" type="button" ${canAssign ? '' : 'disabled'}>
          <span id="msRoleLbl">${(ROLES.find(r => r.id === role) || ROLES[4]).label}</span>${iconSvg('chevronDown', 14)}
        </button>
      </div>
      <div class="field" id="msBeadleWrap" ${(role === 'subject_beadle' || role === 'professor') && courses.length ? '' : 'hidden'}>
        <label>Assigned Course</label>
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
      <div class="${canAssign && !isSelf ? 'grid-2' : ''}" style="margin-top:12px">
        ${canAssign && !isSelf ? `<button class="btn-danger" id="btnDelMem" type="button">Remove</button>` : ''}
        <button class="btn-primary" id="btnSaveMem" style="width:100%" type="button">Save Member</button>
      </div>
    `);

    if (canAssign) {
      body.querySelector('#msRole').onclick = (e) => {
        UI.openPopover(e.currentTarget, ROLES.map(r => ({ id: r.id, label: r.label, active: r.id === role })), (p) => {
          role = p.id; body.querySelector('#msRoleLbl').textContent = p.label;
          body.querySelector('#msBeadleWrap').hidden = !((role === 'subject_beadle' || role === 'professor') && courses.length);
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
    const delBtn = body.querySelector('#btnDelMem');
    if (delBtn) {
      delBtn.onclick = () => {
        Store.mutate(`Removed ${m.name} from roster`, 'section', (st) => {
          st.roster = st.roster.filter(x => x.id !== memberId);
        });
        UI.closeSheet(); this.render();
      };
    }
    body.querySelector('#btnSaveMem').onclick = () => {
      Store.mutate(`Updated ${m.name}`, 'section', (st) => {
        const t = st.roster.find(x => x.id === memberId);
        if (t) Object.assign(t, {
          role, beadleCourseId: (role === 'subject_beadle' || role === 'professor') ? beadleCourseId : null,
          status, skills: Array.from(skills)
        });
        if (isSelf) st.section.activeRole = role;
      });
      UI.closeSheet(); this.render();
    };
  },

  openJoinCodeSheet(defaultMode = 'section') {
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
