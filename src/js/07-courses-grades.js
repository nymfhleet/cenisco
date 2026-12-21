const CoursesView = {
  whatIfMap: {}, // ephemeral { [courseId]: { [critId]: pct } }

  render(pane) {
    const semId = Store.state.activeSemesterId;
    const courses = Store.scoped('courses');
    const attendance = Store.scoped('attendance');
    const gwaInfo = AcademicMath.computeSemesterGwa(semId);

    pane.innerHTML = `
      <div class="hero-card" style="padding:14px">
        <div class="hero-card-bg-art"></div>
        <div class="row-between" style="position:relative;z-index:1">
          <div>
            <div class="muted-xs">Running Term GWA</div>
            <div style="font-size:24px;font-weight:800;color:var(--emerald-text)">${gwaInfo.gwa || '—'}</div>
            <div class="muted-xs">${courses.length} course${courses.length === 1 ? '' : 's'} · ${gwaInfo.totalUnits} total units</div>
          </div>
          ${!Store.isReadOnly() ? `<button class="btn-primary btn-sm" id="btnAddCourse" type="button">${iconSvg('plus', 14)} Course</button>` : ''}
        </div>
      </div>

      ${courses.length ? courses.map(c => {
        const st = AcademicMath.computeCourseStanding(c);
        const abs = attendance.filter(a => a.courseId === c.id && a.status === 'absent').length;
        const cap = Number(c.maxAbsences) || 3;
        const imCount = Array.isArray(c.materials) ? c.materials.length : 0;
        const critSum = (c.grading?.criteria || []).reduce((a, x) => a + (Number(x.weightPct) || 0), 0);

        return `<button class="card" data-open-course="${c.id}" type="button" style="width:100%;text-align:left;padding:13px">
          <div class="row-between" style="align-items:flex-start">
            <div style="min-width:0">
              <div class="row-gap">
                <span class="dot" style="background:${escHtml(c.accentColor)}"></span>
                <strong style="font-size:13.5px">${escHtml(c.code)}</strong>
                <span class="muted-xs">${c.units || 3}u</span>
                ${c.scope === 'section' ? '<span class="badge emerald">Shared</span>' : ''}
              </div>
              <div style="font-weight:600;margin-top:3px" class="truncate">${escHtml(c.title)}</div>
              <div class="muted-xs" style="margin-top:2px">${escHtml(c.professor || 'Professor TBA')}</div>
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div style="font-size:16px;font-weight:800;color:var(--emerald-text)">${st && st.phGrade != null ? st.phGrade.toFixed(2) : '—'}</div>
              <div class="muted-xs">${st && st.pct != null ? `${st.pct}%` : 'No scores'}</div>
            </div>
          </div>
          <div class="row-gap" style="margin-top:9px;flex-wrap:wrap">
            <span class="badge ${critSum === 100 ? '' : 'amber'}">${(c.grading?.criteria || []).length} criteria (${critSum}%)</span>
            <span class="badge cyan">${imCount} IMs</span>
            <span class="badge ${abs >= cap ? 'red' : ''}">${abs}/${cap} abs</span>
          </div>
        </button>`;
      }).join('') : '<div class="card muted">No courses in this semester yet. Tap + Course to add subjects and build your custom grading criteria.</div>'}
    `;

    const addBtn = pane.querySelector('#btnAddCourse');
    if (addBtn) addBtn.onclick = () => this.openCourseForm(null);
    pane.querySelectorAll('[data-open-course]').forEach(b => {
      b.onclick = () => this.openCourseDetail(b.dataset.openCourse, 'grades');
    });
  },

  openCourseForm(existing) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    const isEdit = Boolean(existing);
    let accent = existing?.accentColor || COURSE_COLORS[Store.scoped('courses').length % COURSE_COLORS.length];

    const body = UI.openSheet(isEdit ? 'Edit Course' : 'Add Course', `
      <div class="grid-2">
        <div class="field"><label>Course Code</label><input class="input" id="cfCode" value="${escHtml(existing?.code || '')}" placeholder="e.g., COMP 201" /></div>
        <div class="field"><label>Units</label><input class="input" id="cfUnits" type="number" step="0.5" value="${escHtml(existing?.units ?? 3)}" /></div>
      </div>
      <div class="field"><label>Course Title</label><input class="input" id="cfTitle" value="${escHtml(existing?.title || '')}" placeholder="e.g., Data Structures" /></div>
      <div class="grid-2">
        <div class="field"><label>Professor</label><input class="input" id="cfProf" value="${escHtml(existing?.professor || '')}" placeholder="Prof. Name" /></div>
        <div class="field"><label>Max Absences</label><input class="input" id="cfAbs" type="number" value="${escHtml(existing?.maxAbsences ?? 3)}" /></div>
      </div>
      <div class="field">
        <label>Accent Color</label>
        <div class="row-gap">
          ${COURSE_COLORS.map(col => `<button type="button" data-ccol="${col}" style="width:28px;height:28px;border-radius:50%;background:${col};border:2.5px solid ${col === accent ? '#fff' : 'transparent'}"></button>`).join('')}
        </div>
      </div>
      <button class="btn-primary" id="btnSaveCourse" style="width:100%" type="button">${isEdit ? 'Save Course' : 'Add Course'}</button>
    `);

    body.querySelectorAll('[data-ccol]').forEach(b => {
      b.onclick = () => {
        accent = b.dataset.ccol;
        body.querySelectorAll('[data-ccol]').forEach(x => x.style.borderColor = x.dataset.ccol === accent ? '#fff' : 'transparent');
      };
    });
    body.querySelector('#btnSaveCourse').onclick = () => {
      const code = body.querySelector('#cfCode').value.trim();
      const title = body.querySelector('#cfTitle').value.trim();
      if (!code || !title) return UI.toast('Enter code and title', false);
      const units = Number(body.querySelector('#cfUnits').value) || 3;
      const professor = body.querySelector('#cfProf').value.trim();
      const maxAbsences = Number(body.querySelector('#cfAbs').value) || 3;

      Store.mutate(isEdit ? `Updated ${code}` : `Added ${code}`, 'courses', (st) => {
        if (isEdit) {
          const c = st.courses.find(x => x.id === existing.id);
          if (c) Object.assign(c, { code, title, units, professor, maxAbsences, accentColor: accent });
        } else {
          st.courses.push({
            id: uid('crs'), semesterId: st.activeSemesterId, scope: 'personal',
            code, title, units, professor, maxAbsences, accentColor: accent,
            subjectJoinCode: `SUB-${code.replace(/\s+/g, '').toUpperCase().slice(0, 8)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
            grading: { base: 0, targetGrade: 1.50, criteria: [] },
            materials: []
          });
        }
      });
      UI.closeSheet();
    };
  },

  openCourseDetail(courseId, activeTab = 'grades') {
    const c = Store.state.courses.find(x => x.id === courseId);
    if (!c) return;
    if (!c.grading) c.grading = { base: 0, targetGrade: 1.50, criteria: [] };
    if (!this.whatIfMap[courseId]) this.whatIfMap[courseId] = {};

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnCrsBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <div style="min-width:0;text-align:center;flex:1">
          <strong class="truncate" style="display:block;font-size:14.5px">${escHtml(c.code)}</strong>
          <span class="muted-xs truncate" style="display:block">${escHtml(c.title)}</span>
        </div>
        <button class="icon-btn" id="btnCrsEdit" type="button" aria-label="Edit course">${iconSvg('edit', 15)}</button>
      </div>
      <div class="sub-body" id="crsDetailBody"></div>
    `, () => this.openCourseDetail(courseId, activeTab));

    el.querySelector('#btnCrsBack').onclick = () => UI.closeSubView();
    el.querySelector('#btnCrsEdit').onclick = () => this.openCourseForm(c);
    this.renderCourseDetailBody(el.querySelector('#crsDetailBody'), courseId, activeTab);
  },

  renderCourseDetailBody(body, courseId, activeTab) {
    const c = Store.state.courses.find(x => x.id === courseId);
    if (!c) return;
    const criteria = c.grading.criteria || [];
    const totalWeight = criteria.reduce((a, x) => a + (Number(x.weightPct) || 0), 0);
    const whatIf = this.whatIfMap[courseId] || {};
    const actualSt = AcademicMath.computeCourseStanding(c, null);
    const simSt = AcademicMath.computeCourseStanding(c, whatIf);
    const targetGrade = Number(c.grading.targetGrade || 1.50);
    const targetPct = AcademicMath.phGradeToMinPct(targetGrade);

    // Compute exact required % on remaining unscored criteria
    let goalHtml = '';
    if (!criteria.length) {
      goalHtml = '<div class="muted-xs">Add your professor\'s grading criteria % below to unlock Goal Simulation.</div>';
    } else if (totalWeight !== 100) {
      goalHtml = `<div class="muted-xs" style="color:var(--amber)">Criteria weights total ${totalWeight}%. Balance to 100% for accurate goal math.</div>`;
    } else if (actualSt && actualSt.remainingWeight > 0) {
      const reqPct = ((targetPct * 100) - actualSt.earnedWeighted) / actualSt.remainingWeight;
      const reqRound = Math.round(reqPct * 10) / 10;
      const statusBadge = reqRound <= 85 ? ['emerald', 'Achievable'] : reqRound <= 100 ? ['amber', 'Stretch Goal'] : ['red', 'Unreachable'];
      goalHtml = `
        <div class="row-between">
          <div>
            <div class="muted-xs">Needed on remaining ${actualSt.remainingWeight}%</div>
            <div style="font-size:18px;font-weight:800;margin-top:2px">${reqRound <= 0 ? 'Already Secured' : `${reqRound}% avg`}</div>
          </div>
          <span class="badge ${statusBadge[0]}">${statusBadge[1]}</span>
        </div>`;
    } else if (actualSt && actualSt.pct != null) {
      const met = actualSt.pct >= targetPct;
      goalHtml = `<div class="row-between"><span class="muted">All 100% criteria scored</span><span class="badge ${met ? 'emerald' : 'red'}">${met ? 'Goal Met' : 'Below Goal'}</span></div>`;
    }

    body.innerHTML = `
      <div class="seg-bar cols-2" style="margin-bottom:12px">
        <button class="seg-btn ${activeTab === 'grades' ? 'active' : ''}" data-ctab="grades" type="button">Grades & Goal</button>
        <button class="seg-btn ${activeTab === 'materials' ? 'active' : ''}" data-ctab="materials" type="button">Materials (${(c.materials || []).length})</button>
      </div>

      ${activeTab === 'grades' ? `
        <div class="hero-card" style="padding:14px">
          <div class="hero-card-bg-art"></div>
          <div style="position:relative;z-index:1">
            <div class="row-between">
              <div>
                <div class="muted-xs">Current Standing ${Object.keys(whatIf).length ? '(With What-If)' : ''}</div>
                <div style="font-size:26px;font-weight:800;color:var(--emerald-text)">${simSt && simSt.phGrade != null ? simSt.phGrade.toFixed(2) : '—'}</div>
                <div class="muted-xs">${simSt && simSt.pct != null ? `${simSt.pct}% · Base-${c.grading.base || 0}` : 'Log scores below'}</div>
              </div>
              <div style="text-align:right">
                <div class="muted-xs" style="margin-bottom:4px">Target Goal</div>
                <button class="cselect-trigger" id="btnTargetGoal" type="button" style="min-height:34px;padding:4px 10px;font-size:12.5px">
                  <span>${targetGrade.toFixed(2)} (${targetPct}%)</span>${iconSvg('chevronDown', 13)}
                </button>
              </div>
            </div>
            <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">${goalHtml}</div>
          </div>
        </div>

        <div class="row-between" style="margin-bottom:8px">
          <div class="row-gap">
            <span class="section-title">Custom Criteria</span>
            <span class="badge ${totalWeight === 100 ? 'emerald' : 'amber'}">Total: ${totalWeight}%</span>
          </div>
          <div class="row-gap">
            <button class="btn-ghost btn-sm" id="btnBasePick" type="button">Base-${c.grading.base || 0}</button>
            ${totalWeight !== 100 && criteria.length ? `<button class="btn-ghost btn-sm" id="btnAutoBal" type="button">Auto-Balance</button>` : ''}
            <button class="btn-primary btn-sm" id="btnAddCrit" type="button">${iconSvg('plus', 13)} Criterion</button>
          </div>
        </div>

        ${criteria.length ? criteria.map(cr => {
          const scores = cr.scores || [];
          const sMax = scores.reduce((a, s) => a + (Number(s.max) || 0), 0);
          const sEarn = scores.reduce((a, s) => a + (Number(s.earned) || 0), 0);
          const base = Number(c.grading.base || 0);
          const pct = sMax > 0 ? Math.round((base + (100 - base) * Math.min(1, sEarn / sMax)) * 10) / 10 : null;
          const wiVal = whatIf[cr.id];

          return `<div class="card" style="padding:12px;margin-bottom:9px">
            <div class="row-between">
              <div class="row-gap">
                <strong>${escHtml(cr.name)}</strong>
                <span class="badge">${cr.weightPct}%</span>
              </div>
              <div class="row-gap">
                <span style="font-weight:700;color:var(--emerald-text)">${pct != null ? `${pct}%` : (wiVal != null ? `~${wiVal}%` : '—')}</span>
                <button class="icon-btn" data-edit-crit="${cr.id}" type="button" style="width:28px;height:28px" aria-label="Edit criterion">${iconSvg('edit', 13)}</button>
              </div>
            </div>

            ${scores.length ? scores.map(sc => `
              <div class="row-between" style="padding:6px 0;border-top:1px solid var(--border);margin-top:6px">
                <span class="muted" style="color:var(--text)">${escHtml(sc.label)}</span>
                <div class="row-gap">
                  <span style="font-variant-numeric:tabular-nums;font-weight:600">${sc.earned} / ${sc.max}</span>
                  <button class="icon-btn" data-del-score="${cr.id}|${sc.id}" type="button" style="width:26px;height:26px" aria-label="Remove score">${iconSvg('close', 12)}</button>
                </div>
              </div>
            `).join('') : `
              <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border)">
                <div class="row-between muted-xs" style="margin-bottom:4px">
                  <span>What-If Simulator (${cr.name})</span>
                  <span>${wiVal != null ? `${wiVal}%` : 'Unset'}</span>
                </div>
                <input type="range" min="50" max="100" step="1" value="${wiVal != null ? wiVal : 85}" data-wi="${cr.id}" />
              </div>
            `}

            <div class="row-between" style="margin-top:8px">
              <button class="btn-ghost btn-sm" data-add-score="${cr.id}" type="button">${iconSvg('plus', 12)} Log Score</button>
              ${wiVal != null && !scores.length ? `<button class="muted-xs" data-clear-wi="${cr.id}" type="button">Reset What-If</button>` : ''}
            </div>
          </div>`;
        }).join('') : '<div class="card muted">No grading criteria yet. Tap + Criterion to input your professor\'s exact percentages (e.g., Quizzes 25%, Labs 35%, Exams 40%).</div>'}
      ` : `
        <div class="row-between" style="margin-bottom:10px">
          <span class="section-title">Course Materials Vault</span>
          <button class="btn-primary btn-sm" id="btnAddMat" type="button">${iconSvg('plus', 13)} Material</button>
        </div>
        ${(c.materials || []).length ? c.materials.map(m => `
          <div class="card" style="padding:12px;margin-bottom:9px">
            <div class="row-between">
              <strong class="truncate" style="font-size:13.5px">${escHtml(m.title)}</strong>
              <button class="badge ${m.status === 'Mastered' ? 'emerald' : m.status === 'Reviewing' ? 'amber' : 'cyan'}" data-mat-stat="${m.id}" type="button">${escHtml(m.status || 'Unread')}</button>
            </div>
            ${m.notes ? `<div class="muted" style="margin-top:5px">${escHtml(m.notes)}</div>` : ''}
            <div class="row-between" style="margin-top:9px">
              ${m.url ? `<a class="btn-ghost btn-sm" href="${escHtml(m.url)}" target="_blank" rel="noopener">${iconSvg('external', 12)} Open Link</a>` : '<span></span>'}
              <button class="btn-danger btn-sm" data-del-mat="${m.id}" type="button">${iconSvg('trash', 12)}</button>
            </div>
          </div>
        `).join('') : '<div class="card muted">No materials saved for this course yet.</div>'}
      `}
    `;

    body.querySelectorAll('[data-ctab]').forEach(b => {
      b.onclick = () => { UI.activeSubRefresh = () => this.openCourseDetail(courseId, b.dataset.ctab); this.renderCourseDetailBody(body, courseId, b.dataset.ctab); };
    });

    if (activeTab === 'grades') {
      body.querySelector('#btnTargetGoal').onclick = (e) => {
        const grades = [1.00, 1.25, 1.50, 1.75, 2.00, 2.25, 2.50, 2.75, 3.00];
        UI.openPopover(e.currentTarget, grades.map(g => ({
          id: g, label: `${g.toFixed(2)} (${AcademicMath.phGradeToMinPct(g)}%)`, active: g === targetGrade
        })), (p) => {
          Store.mutate(`Set ${c.code} target goal to ${p.id.toFixed(2)}`, 'courses', (st) => {
            const target = st.courses.find(x => x.id === courseId);
            if (target) target.grading.targetGrade = p.id;
          });
          this.renderCourseDetailBody(body, courseId, 'grades');
        });
      };

      body.querySelector('#btnBasePick').onclick = (e) => {
        UI.openPopover(e.currentTarget, [0, 50, 60].map(b => ({ id: b, label: `Base-${b} Transmutation`, active: (c.grading.base || 0) === b })), (p) => {
          Store.mutate(`Set ${c.code} to Base-${p.id}`, 'courses', (st) => {
            const target = st.courses.find(x => x.id === courseId);
            if (target) target.grading.base = p.id;
          });
          this.renderCourseDetailBody(body, courseId, 'grades');
        });
      };

      const autoBal = body.querySelector('#btnAutoBal');
      if (autoBal) {
        autoBal.onclick = () => {
          Store.mutate(`Auto-balanced ${c.code} criteria to 100%`, 'courses', (st) => {
            const target = st.courses.find(x => x.id === courseId);
            const crs = target?.grading?.criteria || [];
            if (!crs.length) return;
            const sum = crs.reduce((a, x) => a + (Number(x.weightPct) || 0), 0);
            if (sum <= 0) {
              const each = Math.floor(100 / crs.length);
              crs.forEach((x, i) => { x.weightPct = i === 0 ? 100 - each * (crs.length - 1) : each; });
            } else {
              let running = 0;
              crs.forEach((x, i) => {
                if (i === crs.length - 1) x.weightPct = Math.max(0, 100 - running);
                else { x.weightPct = Math.round(((Number(x.weightPct) || 0) / sum) * 100); running += x.weightPct; }
              });
            }
          });
          this.renderCourseDetailBody(body, courseId, 'grades');
        };
      }

      body.querySelector('#btnAddCrit').onclick = () => this.openCriterionSheet(courseId, null, () => this.renderCourseDetailBody(body, courseId, 'grades'));
      body.querySelectorAll('[data-edit-crit]').forEach(b => {
        b.onclick = () => {
          const cr = criteria.find(x => x.id === b.dataset.editCrit);
          this.openCriterionSheet(courseId, cr, () => this.renderCourseDetailBody(body, courseId, 'grades'));
        };
      });
      body.querySelectorAll('[data-add-score]').forEach(b => {
        b.onclick = () => this.openScoreSheet(courseId, b.dataset.addScore, () => this.renderCourseDetailBody(body, courseId, 'grades'));
      });
      body.querySelectorAll('[data-del-score]').forEach(b => {
        b.onclick = () => {
          const [cid, sid] = b.dataset.delScore.split('|');
          Store.mutate('Removed score entry', 'courses', (st) => {
            const cr = st.courses.find(x => x.id === courseId)?.grading?.criteria?.find(x => x.id === cid);
            if (cr) cr.scores = (cr.scores || []).filter(s => s.id !== sid);
          });
          this.renderCourseDetailBody(body, courseId, 'grades');
        };
      });
      body.querySelectorAll('[data-wi]').forEach(sl => {
        sl.oninput = (e) => {
          this.whatIfMap[courseId][sl.dataset.wi] = Number(e.target.value);
          this.renderCourseDetailBody(body, courseId, 'grades');
        };
      });
      body.querySelectorAll('[data-clear-wi]').forEach(b => {
        b.onclick = () => {
          delete this.whatIfMap[courseId][b.dataset.clearWi];
          this.renderCourseDetailBody(body, courseId, 'grades');
        };
      });
    } else {
      body.querySelector('#btnAddMat').onclick = () => this.openMaterialSheet(courseId, () => this.renderCourseDetailBody(body, courseId, 'materials'));
      body.querySelectorAll('[data-mat-stat]').forEach(b => {
        b.onclick = () => {
          const order = ['Unread', 'Reviewing', 'Mastered'];
          Store.mutate('Updated material status', 'courses', (st) => {
            const m = st.courses.find(x => x.id === courseId)?.materials?.find(x => x.id === b.dataset.matStat);
            if (m) m.status = order[(order.indexOf(m.status || 'Unread') + 1) % order.length];
          });
          this.renderCourseDetailBody(body, courseId, 'materials');
        };
      });
      body.querySelectorAll('[data-del-mat]').forEach(b => {
        b.onclick = () => {
          Store.mutate('Removed material', 'courses', (st) => {
            const target = st.courses.find(x => x.id === courseId);
            if (target) target.materials = (target.materials || []).filter(m => m.id !== b.dataset.delMat);
          });
          this.renderCourseDetailBody(body, courseId, 'materials');
        };
      });
    }
  },

  openCriterionSheet(courseId, existing, onDone) {
    const isEdit = Boolean(existing);
    const body = UI.openSheet(isEdit ? 'Edit Grading Criterion' : 'Add Grading Criterion', `
      <div class="field"><label>Criterion Name</label><input class="input" id="crName" value="${escHtml(existing?.name || '')}" placeholder="e.g., Quizzes, Labs, Attendance, Exams" /></div>
      <div class="field">
        <label>Percentage Weight (%)</label>
        <div class="input-wrap"><input class="input" id="crWeight" type="number" step="0.5" data-calc="1" value="${escHtml(existing?.weightPct ?? 20)}" /></div>
      </div>
      <div class="${isEdit ? 'grid-2' : ''}">
        ${isEdit ? `<button class="btn-danger" id="btnDelCrit" type="button">Delete</button>` : ''}
        <button class="btn-primary" id="btnSaveCrit" style="width:100%" type="button">${isEdit ? 'Save' : 'Add Criterion'}</button>
      </div>
    `);
    const del = body.querySelector('#btnDelCrit');
    if (del) {
      del.onclick = () => {
        Store.mutate(`Removed ${existing.name}`, 'courses', (st) => {
          const target = st.courses.find(x => x.id === courseId);
          if (target) target.grading.criteria = target.grading.criteria.filter(x => x.id !== existing.id);
        });
        UI.closeSheet(); onDone();
      };
    }
    body.querySelector('#btnSaveCrit').onclick = () => {
      const name = body.querySelector('#crName').value.trim();
      const weightPct = Number(body.querySelector('#crWeight').value);
      if (!name || !Number.isFinite(weightPct) || weightPct <= 0) return UI.toast('Enter valid name and % weight', false);
      Store.mutate(isEdit ? `Updated ${name}` : `Added ${name} (${weightPct}%)`, 'courses', (st) => {
        const target = st.courses.find(x => x.id === courseId);
        if (!target) return;
        if (isEdit) {
          const cr = target.grading.criteria.find(x => x.id === existing.id);
          if (cr) { cr.name = name; cr.weightPct = weightPct; }
        } else {
          target.grading.criteria.push({ id: uid('cr'), name, weightPct, scores: [] });
        }
      });
      UI.closeSheet(); onDone();
    };
  },

  openScoreSheet(courseId, critId, onDone) {
    const body = UI.openSheet('Log Score', `
      <div class="field"><label>Activity Label</label><input class="input" id="scLabel" placeholder="e.g., Quiz 3 or Lab 4" /></div>
      <div class="grid-2">
        <div class="field"><label>Earned</label><div class="input-wrap"><input class="input" id="scEarned" type="number" step="0.5" data-calc="1" placeholder="45" /></div></div>
        <div class="field"><label>Max Points</label><div class="input-wrap"><input class="input" id="scMax" type="number" step="0.5" data-calc="1" placeholder="50" /></div></div>
      </div>
      <button class="btn-primary" id="btnSaveScore" style="width:100%" type="button">Save Score</button>
    `);
    body.querySelector('#btnSaveScore').onclick = () => {
      const label = body.querySelector('#scLabel').value.trim() || 'Assessment';
      const earned = Number(body.querySelector('#scEarned').value);
      const max = Number(body.querySelector('#scMax').value);
      if (!Number.isFinite(earned) || !Number.isFinite(max) || max <= 0) return UI.toast('Enter valid earned & max score', false);
      Store.mutate(`Logged ${label}: ${earned}/${max}`, 'courses', (st) => {
        const cr = st.courses.find(x => x.id === courseId)?.grading?.criteria?.find(x => x.id === critId);
        if (cr) { if (!Array.isArray(cr.scores)) cr.scores = []; cr.scores.push({ id: uid('sc'), label, earned, max }); }
      });
      UI.closeSheet(); onDone();
    };
  },

  openMaterialSheet(courseId, onDone) {
    const body = UI.openSheet('Add Course Material', `
      <div class="field"><label>Material Title</label><input class="input" id="matTitle" placeholder="e.g., Week 10 Lecture Deck" /></div>
      <div class="field"><label>Link / URL</label><input class="input" id="matUrl" placeholder="https://..." /></div>
      <div class="field"><label>Notes</label><textarea class="textarea" id="matNotes" rows="3" placeholder="Summary or study pointers..."></textarea></div>
      <button class="btn-primary" id="btnSaveMat" style="width:100%" type="button">Save Material</button>
    `);
    body.querySelector('#btnSaveMat').onclick = () => {
      const title = body.querySelector('#matTitle').value.trim();
      if (!title) return UI.toast('Enter a title', false);
      Store.mutate(`Added material: ${title}`, 'courses', (st) => {
        const target = st.courses.find(x => x.id === courseId);
        if (target) {
          if (!Array.isArray(target.materials)) target.materials = [];
          target.materials.unshift({
            id: uid('im'), title, url: body.querySelector('#matUrl').value.trim(),
            notes: body.querySelector('#matNotes').value.trim(), status: 'Unread'
          });
        }
      });
      UI.closeSheet(); onDone();
    };
  }
};

Modules.tabs[3] = (pane) => CoursesView.render(pane);
Modules.openCourseForm = (c) => CoursesView.openCourseForm(c);
Modules.openCourseDetail = (id) => CoursesView.openCourseDetail(id);
