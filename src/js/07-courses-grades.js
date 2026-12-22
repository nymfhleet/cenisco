const CoursesView = {
  whatIfMap: {},

  render(pane) {
    const semId = Store.state.activeSemesterId;
    const courses = Store.scoped('courses');
    const attendance = Store.scoped('attendance');
    const gwaInfo = AcademicMath.computeSemesterGwa(semId);

    pane.innerHTML = `
      <div class="hero-card" style="padding:14px">
        <div class="hero-card-bg-art"></div>
        <div style="position:relative;z-index:1">
          <div class="row-between">
            <div>
              <div class="muted-xs">Running Term GWA</div>
              <div style="font-size:24px;font-weight:800;color:var(--teal-text)">${gwaInfo.gwa || '—'}</div>
              <div class="muted-xs">${courses.length} course${courses.length === 1 ? '' : 's'} · ${gwaInfo.totalUnits} total units</div>
            </div>
            ${!Store.isReadOnly() ? `<button class="btn-primary btn-sm" id="btnAddCourse" type="button">${iconSvg('plus', 14)} Course</button>` : ''}
          </div>
          <div class="row-gap" style="margin-top:11px">
            <button class="btn-ghost btn-sm" id="btnOpenPerf" style="flex:1" type="button">${iconSvg('chart', 14)} Performance &amp; Grades Summary</button>
            ${!Store.isReadOnly() && courses.length ? `<button class="btn-ghost btn-sm" id="btnQuickGradeTop" type="button">${iconSvg('plus', 13)} Score</button>` : ''}
          </div>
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
                ${c.masterId ? `<span class="badge ${c.localLocked ? 'amber' : 'teal'}">${c.localLocked ? 'Local Override' : 'Section'}</span>` : ''}
              </div>
              <div style="font-weight:600;margin-top:3px" class="truncate">${escHtml(c.title)}</div>
              <div class="muted-xs" style="margin-top:2px">${escHtml(c.professor || 'Professor TBA')}</div>
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div style="font-size:16px;font-weight:800;color:var(--teal-text)">${st && st.phGrade != null ? st.phGrade.toFixed(2) : '—'}</div>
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
    pane.querySelector('#btnOpenPerf').onclick = () => this.openPerformanceView();
    const qg = pane.querySelector('#btnQuickGradeTop');
    if (qg) qg.onclick = () => this.openQuickGrade();
    pane.querySelectorAll('[data-open-course]').forEach(b => {
      b.onclick = () => this.openCourseDetail(b.dataset.openCourse, 'grades');
    });
  },

  // Dedicated Performance & Grades Summary Dashboard with Offline SVG Charts
  openPerformanceView() {
    UI.setDrawer(false);
    const semId = Store.state.activeSemesterId;
    const sem = Store.activeSemester();
    const courses = Store.scoped('courses');
    const attendance = Store.scoped('attendance');
    const gwaInfo = AcademicMath.computeSemesterGwa(semId);

    const rows = courses.map(c => {
      const st = AcademicMath.computeCourseStanding(c);
      const base = Number(c.grading?.base || 0);
      const criteria = c.grading?.criteria || [];
      let strongest = null, weakest = null;
      const scoreTimeline = [];

      criteria.forEach(cr => {
        const scs = cr.scores || [];
        const sMax = scs.reduce((a, s) => a + (Number(s.max) || 0), 0);
        const sEarn = scs.reduce((a, s) => a + (Number(s.earned) || 0), 0);
        if (sMax > 0) {
          const pct = Math.round((base + (100 - base) * Math.min(1, sEarn / sMax)) * 10) / 10;
          if (!strongest || pct > strongest.pct) strongest = { name: cr.name, pct };
          if (!weakest || pct < weakest.pct) weakest = { name: cr.name, pct };
        }
        scs.forEach(s => {
          if (Number(s.max) > 0) {
            const pct = Math.round((base + (100 - base) * Math.min(1, Number(s.earned) / Number(s.max))) * 10) / 10;
            scoreTimeline.push({ code: c.code, color: c.accentColor, label: s.label, pct, date: s.date || '' });
          }
        });
      });

      const targetGrade = Number(c.grading?.targetGrade || 1.50);
      const targetPct = AcademicMath.phGradeToMinPct(targetGrade);
      let goalStatus = 'No Criteria';
      let goalTone = '';
      if (st && st.totalWeight === 100) {
        if (st.remainingWeight > 0) {
          const req = ((targetPct * 100) - st.earnedWeighted) / st.remainingWeight;
          if (req <= 85) { goalStatus = 'On Track'; goalTone = 'teal'; }
          else if (req <= 100) { goalStatus = `Need ${Math.round(req)}%`; goalTone = 'amber'; }
          else { goalStatus = 'Unreachable'; goalTone = 'red'; }
        } else if (st.pct != null) {
          goalStatus = st.pct >= targetPct ? 'Goal Met' : 'Below Goal';
          goalTone = st.pct >= targetPct ? 'teal' : 'red';
        }
      }

      const abs = attendance.filter(a => a.courseId === c.id && a.status === 'absent').length;
      const cap = Number(c.maxAbsences) || 3;
      return { course: c, st, strongest, weakest, targetGrade, targetPct, goalStatus, goalTone, abs, cap, scoreTimeline };
    });

    const scoredRows = rows.filter(r => r.st && r.st.pct != null);
    const totalUnitsScored = scoredRows.reduce((a, r) => a + (Number(r.course.units) || 3), 0);
    const weightedPct = totalUnitsScored > 0
      ? (scoredRows.reduce((a, r) => a + r.st.pct * (Number(r.course.units) || 3), 0) / totalUnitsScored).toFixed(1)
      : null;

    let standingLabel = 'No Grades Yet', standingTone = '';
    if (gwaInfo.gwa) {
      const g = Number(gwaInfo.gwa);
      if (g <= 1.50) { standingLabel = "President's Lister Track"; standingTone = 'teal'; }
      else if (g <= 1.75) { standingLabel = "Dean's Lister Track"; standingTone = 'cyan'; }
      else if (g <= 2.50) { standingLabel = 'Good Standing'; standingTone = 'teal'; }
      else { standingLabel = 'Needs Attention'; standingTone = 'amber'; }
    }

    const bestCourse = scoredRows.length ? [...scoredRows].sort((a, b) => b.st.pct - a.st.pct)[0] : null;
    const watchCourse = scoredRows.length ? [...scoredRows].sort((a, b) => a.st.pct - b.st.pct)[0] : null;

    // 1. Course Percentage Bar Chart SVG
    const barW = Math.max(320, rows.length * 64 + 36);
    const barH = 165;
    const chartTop = 18, chartBot = 132, plotH = chartBot - chartTop;
    const yForPct = (p) => chartBot - (Math.max(0, Math.min(100, p)) / 100) * plotH;
    const y75 = yForPct(75);
    const y90 = yForPct(90);

    const barSvg = rows.length ? `
      <svg width="${barW}" height="${barH}" viewBox="0 0 ${barW} ${barH}" xmlns="http://www.w3.org/2000/svg">
        <line x1="28" y1="${y90.toFixed(1)}" x2="${barW - 8}" y2="${y90.toFixed(1)}" stroke="#2dd4bf" stroke-opacity="0.28" stroke-dasharray="3 3" stroke-width="1"/>
        <text x="2" y="${(y90 + 3).toFixed(1)}" fill="#71717a" font-size="9">90%</text>
        <line x1="28" y1="${y75.toFixed(1)}" x2="${barW - 8}" y2="${y75.toFixed(1)}" stroke="#f59e0b" stroke-opacity="0.45" stroke-dasharray="3 3" stroke-width="1"/>
        <text x="2" y="${(y75 + 3).toFixed(1)}" fill="#f59e0b" font-size="9">75%</text>
        <line x1="28" y1="${chartBot}" x2="${barW - 8}" y2="${chartBot}" stroke="#363636" stroke-width="1"/>
        ${rows.map((r, i) => {
          const pct = r.st?.pct || 0;
          const x = 40 + i * 62;
          const h = Math.max(pct > 0 ? 6 : 2, (pct / 100) * plotH);
          const y = chartBot - h;
          const col = r.course.accentColor || '#14b8a6';
          return `
            <rect x="${x}" y="${y.toFixed(1)}" width="34" height="${h.toFixed(1)}" rx="6" fill="${escHtml(col)}" fill-opacity="${pct > 0 ? '0.9' : '0.25'}"/>
            <text x="${x + 17}" y="${(y - 5).toFixed(1)}" text-anchor="middle" fill="#f4f4f5" font-size="10" font-weight="700">${pct > 0 ? `${Math.round(pct)}%` : '—'}</text>
            <text x="${x + 17}" y="${chartBot + 15}" text-anchor="middle" fill="#a1a1aa" font-size="9.5" font-weight="600">${escHtml(r.course.code.slice(0, 9))}</text>
            <text x="${x + 17}" y="${chartBot + 27}" text-anchor="middle" fill="#71717a" font-size="9">${r.st?.phGrade != null ? r.st.phGrade.toFixed(2) : ''}</text>
          `;
        }).join('')}
      </svg>
    ` : '<div class="muted">Enroll courses and log scores to render the comparison chart.</div>';

    // 2. Recent Assessments Score Trend Line SVG
    const allScores = rows.flatMap(r => r.scoreTimeline).sort((a, b) => (a.date || '').localeCompare(b.date || '')).slice(-10);
    let trendSvg = '<div class="muted">Log at least 2 assessment scores to plot your score trend.</div>';
    if (allScores.length >= 2) {
      const tw = 340, th = 140, tTop = 18, tBot = 112, tLeft = 30, tRight = 326;
      const stepX = (tRight - tLeft) / Math.max(1, allScores.length - 1);
      const pts = allScores.map((s, i) => {
        const x = tLeft + i * stepX;
        const y = tBot - (Math.max(40, Math.min(100, s.pct)) - 40) / 60 * (tBot - tTop);
        return { x, y, s };
      });
      const poly = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const area = `${tLeft},${tBot} ${poly} ${pts[pts.length - 1].x.toFixed(1)},${tBot}`;
      trendSvg = `
        <svg width="${tw}" height="${th}" viewBox="0 0 ${tw} ${th}" xmlns="http://www.w3.org/2000/svg">
          <line x1="${tLeft}" y1="${tTop}" x2="${tRight}" y2="${tTop}" stroke="#262626" stroke-width="1"/>
          <text x="2" y="${tTop + 3}" fill="#71717a" font-size="9">100</text>
          <line x1="${tLeft}" y1="${(tTop + tBot) / 2}" x2="${tRight}" y2="${(tTop + tBot) / 2}" stroke="#262626" stroke-dasharray="3 3" stroke-width="1"/>
          <text x="6" y="${(tTop + tBot) / 2 + 3}" fill="#71717a" font-size="9">70</text>
          <line x1="${tLeft}" y1="${tBot}" x2="${tRight}" y2="${tBot}" stroke="#363636" stroke-width="1"/>
          <polygon points="${area}" fill="#14b8a6" fill-opacity="0.14"/>
          <polyline points="${poly}" fill="none" stroke="#14b8a6" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
          ${pts.map(p => `
            <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="${escHtml(p.s.color || '#14b8a6')}" stroke="#090909" stroke-width="1.5"/>
            <text x="${p.x.toFixed(1)}" y="${(p.y - 7).toFixed(1)}" text-anchor="middle" fill="#f4f4f5" font-size="8.5">${Math.round(p.s.pct)}</text>
            <text x="${p.x.toFixed(1)}" y="${tBot + 14}" text-anchor="middle" fill="#71717a" font-size="8">${escHtml(p.s.code.slice(0, 6))}</text>
          `).join('')}
        </svg>
      `;
    }

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnPerfBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <div style="text-align:center;flex:1;min-width:0">
          <strong style="display:block;font-size:15px">Performance &amp; Grades</strong>
          <span class="muted-xs">${escHtml(sem?.name || '')}</span>
        </div>
        <button class="btn-primary btn-sm" id="btnPerfAddGrade" type="button">${iconSvg('plus', 13)} Score</button>
      </div>
      <div class="sub-body">
        <div class="hero-card" style="padding:15px">
          <div class="hero-card-bg-art"></div>
          <div style="position:relative;z-index:1">
            <div class="row-between">
              <div>
                <div class="muted-xs">Weighted Term GWA</div>
                <div style="font-size:28px;font-weight:800;color:var(--teal-text)">${gwaInfo.gwa || '—'}</div>
              </div>
              <span class="badge ${standingTone}">${iconSvg('award', 12)} ${escHtml(standingLabel)}</span>
            </div>
            <div class="hero-stats">
              <div><div class="hero-stat-val">${weightedPct ? `${weightedPct}%` : '—'}</div><div class="hero-stat-lbl">Weighted Avg</div></div>
              <div><div class="hero-stat-val">${gwaInfo.totalUnits}</div><div class="hero-stat-lbl">Total Units</div></div>
              <div><div class="hero-stat-val">${scoredRows.length}/${courses.length}</div><div class="hero-stat-lbl">Graded Courses</div></div>
            </div>
          </div>
        </div>

        ${bestCourse || watchCourse ? `
          <div class="bento-2">
            <div class="bento-card">
              <div class="muted-xs">Strongest Course</div>
              <strong style="display:block;font-size:14px;margin-top:4px;color:var(--teal-text)">${bestCourse ? escHtml(bestCourse.course.code) : '—'}</strong>
              <div class="muted-xs">${bestCourse ? `${bestCourse.st.phGrade.toFixed(2)} · ${bestCourse.st.pct}%` : 'No scores'}</div>
            </div>
            <div class="bento-card">
              <div class="muted-xs">Needs Most Focus</div>
              <strong style="display:block;font-size:14px;margin-top:4px;color:var(--amber)">${watchCourse ? escHtml(watchCourse.course.code) : '—'}</strong>
              <div class="muted-xs">${watchCourse ? `${watchCourse.st.phGrade.toFixed(2)} · ${watchCourse.st.pct}%` : 'No scores'}</div>
            </div>
          </div>
        ` : ''}

        <div class="chart-card">
          <div class="row-between" style="margin-bottom:8px">
            <strong style="font-size:13.5px">Course Standing Comparison (%)</strong>
            <span class="muted-xs">75% Pass · 90% Target</span>
          </div>
          <div class="chart-svg-wrap" data-hscroll="1">${barSvg}</div>
        </div>

        <div class="chart-card">
          <div class="row-between" style="margin-bottom:8px">
            <strong style="font-size:13.5px">Recent Assessment Trend</strong>
            <span class="muted-xs">Last ${allScores.length} scores</span>
          </div>
          <div class="chart-svg-wrap" data-hscroll="1">${trendSvg}</div>
        </div>

        <div class="section-head"><span class="section-title">Per-Course Breakdown (${rows.length})</span></div>
        ${rows.length ? rows.map(r => {
          const cov = r.st ? Math.min(100, Math.round(r.st.coveredWeight)) : 0;
          return `<button class="card" data-perf-crs="${r.course.id}" type="button" style="width:100%;text-align:left;padding:12px;margin-bottom:9px">
            <div class="row-between">
              <div class="row-gap" style="min-width:0">
                <span class="dot" style="background:${escHtml(r.course.accentColor)}"></span>
                <strong class="truncate" style="font-size:13.5px">${escHtml(r.course.code)} · ${escHtml(r.course.title)}</strong>
              </div>
              <span style="font-weight:800;color:var(--teal-text);flex-shrink:0">${r.st?.phGrade != null ? r.st.phGrade.toFixed(2) : '—'}</span>
            </div>
            <div class="row-gap" style="margin-top:6px;flex-wrap:wrap">
              <span class="badge">${r.st?.pct != null ? `${r.st.pct}%` : 'Unscored'}</span>
              <span class="badge ${r.goalTone}">Target ${r.targetGrade.toFixed(2)}: ${escHtml(r.goalStatus)}</span>
              <span class="badge ${r.abs >= r.cap ? 'red' : ''}">${r.abs}/${r.cap} abs</span>
            </div>
            <div class="prog-track" style="margin-top:8px"><div class="prog-fill" style="width:${cov}%;background:${escHtml(r.course.accentColor)}"></div></div>
            <div class="row-between muted-xs" style="margin-top:4px">
              <span>${cov}% of grading weight logged</span>
              <span>${r.weakest ? `Weakest: ${escHtml(r.weakest.name)} (${r.weakest.pct}%)` : ''}</span>
            </div>
          </button>`;
        }).join('') : '<div class="card muted">No courses yet. Add courses to view performance analytics.</div>'}
      </div>
    `, () => this.openPerformanceView(), 'perf_view');

    el.querySelector('#btnPerfBack').onclick = () => UI.closeSubView();
    el.querySelector('#btnPerfAddGrade').onclick = () => this.openQuickGrade(() => this.openPerformanceView());
    el.querySelectorAll('[data-perf-crs]').forEach(b => {
      b.onclick = () => this.openCourseDetail(b.dataset.perfCrs, 'grades');
    });
  },

  // Fast Global Grade Input Sheet (for Sidebar "Input Score" shortcut & Quick Add)
  openQuickGrade(onDone = null, defaultCourseId = null) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    UI.setDrawer(false);
    const courses = Store.scoped('courses');
    if (!courses.length) {
      UI.toast('Add a course first before logging grades', false);
      return this.openCourseForm(null);
    }

    let courseId = (defaultCourseId && courses.some(x => x.id === defaultCourseId)) ? defaultCourseId : courses[0].id;
    const initCourse = courses.find(x => x.id === courseId) || courses[0];
    let critId = (initCourse.grading?.criteria || [])[0]?.id || '';

    const draw = () => {
      const c = courses.find(x => x.id === courseId) || courses[0];
      const crits = c.grading?.criteria || [];
      if (!crits.some(x => x.id === critId)) critId = crits[0]?.id || '';
      const curCrit = crits.find(x => x.id === critId);

      const body = UI.openSheet('Input Score', `
        <div class="field">
          <label>Course</label>
          <button class="cselect-trigger" id="qgCourse" type="button">
            <span class="truncate">${escHtml(`${c.code} · ${c.title}`)}</span>${iconSvg('chevronDown', 14)}
          </button>
        </div>
        ${crits.length ? `
          <div class="field">
            <label>Grading Criterion</label>
            <button class="cselect-trigger" id="qgCrit" type="button">
              <span class="truncate">${escHtml(curCrit ? `${curCrit.name} (${curCrit.weightPct}%)` : 'Select Criterion')}</span>${iconSvg('chevronDown', 14)}
            </button>
          </div>
          <div class="field"><label>Assessment Label</label><input class="input" id="qgLabel" placeholder="e.g., Quiz 3, Lab 4, Midterm" /></div>
          <div class="grid-2">
            <div class="field"><label>Earned</label><div class="input-wrap"><input class="input" id="qgEarned" type="number" step="0.5" data-calc="1" placeholder="45" /></div></div>
            <div class="field"><label>Max Points</label><div class="input-wrap"><input class="input" id="qgMax" type="number" step="0.5" data-calc="1" placeholder="50" /></div></div>
          </div>
          <button class="btn-primary" id="btnSaveQg" style="width:100%" type="button">Save Score</button>
        ` : `
          <div class="card muted" style="padding:12px">
            <strong>${escHtml(c.code)}</strong> has no grading criteria set yet.
            <button class="btn-primary btn-sm" id="btnQgAddCrit" style="width:100%;margin-top:10px" type="button">Set Up Criteria for ${escHtml(c.code)}</button>
          </div>
        `}
      `, 'quick_grade');

      body.querySelector('#qgCourse').onclick = (e) => {
        UI.openPopover(e.currentTarget, courses.map(x => ({ id: x.id, label: `${x.code} · ${x.title}`, active: x.id === courseId })), (p) => {
          courseId = p.id; draw();
        });
      };

      const addCritBtn = body.querySelector('#btnQgAddCrit');
      if (addCritBtn) addCritBtn.onclick = () => { UI.closeSheet(); this.openCourseDetail(c.id, 'grades'); };

      const critBtn = body.querySelector('#qgCrit');
      if (critBtn) {
        critBtn.onclick = (e) => {
          UI.openPopover(e.currentTarget, crits.map(x => ({ id: x.id, label: `${x.name} (${x.weightPct}%)`, active: x.id === critId })), (p) => {
            critId = p.id; draw();
          });
        };
      }

      const saveBtn = body.querySelector('#btnSaveQg');
      if (saveBtn) {
        saveBtn.onclick = () => {
          const label = body.querySelector('#qgLabel').value.trim() || 'Assessment';
          const earned = Number(body.querySelector('#qgEarned').value);
          const max = Number(body.querySelector('#qgMax').value);
          if (!Number.isFinite(earned) || !Number.isFinite(max) || max <= 0) return UI.toast('Enter valid earned & max score', false);
          Store.mutate(`Logged ${c.code} ${label}: ${earned}/${max}`, 'courses', (st) => {
            const cr = st.courses.find(x => x.id === courseId)?.grading?.criteria?.find(x => x.id === critId);
            if (cr) {
              if (!Array.isArray(cr.scores)) cr.scores = [];
              cr.scores.push({ id: uid('sc'), label, earned, max, date: getPhtParts().isoDate });
            }
          });
          UI.closeSheet();
          if (typeof onDone === 'function') onDone();
        };
      }
    };
    draw();
  },

  openCourseForm(existing) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    const isEdit = Boolean(existing);
    let accent = existing?.accentColor || COURSE_COLORS[Store.scoped('courses').length % COURSE_COLORS.length];

    const body = UI.openSheet(isEdit ? 'Edit Course' : 'Add Course', `
      ${isEdit && existing.masterId ? `
        <div class="card" style="padding:9px 11px;margin-bottom:10px;background:var(--elev);font-size:12px">
          ${existing.localLocked ? 'Unsynced &amp; Locked locally — section sync will not overwrite this course.' : 'Synced from Section — editing will lock this course locally without affecting classmates.'}
        </div>
      ` : ''}
      <div class="grid-2">
        <div class="field"><label>Course Code</label><input class="input" id="cfCode" value="${escHtml(existing?.code || '')}" placeholder="e.g., COMP 006" /></div>
        <div class="field"><label>Units</label><input class="input" id="cfUnits" type="number" step="0.5" value="${escHtml(existing?.units ?? 3)}" /></div>
      </div>
      <div class="field"><label>Course Title</label><input class="input" id="cfTitle" value="${escHtml(existing?.title || '')}" placeholder="e.g., Data Structures & Algorithms" /></div>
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
      <div class="${isEdit ? 'grid-2' : ''}">
        ${isEdit ? `<button class="btn-danger" id="btnDelCourse" type="button">Delete</button>` : ''}
        <button class="btn-primary" id="btnSaveCourse" style="width:100%" type="button">${isEdit ? 'Save Course' : 'Add Course'}</button>
      </div>
    `);

    body.querySelectorAll('[data-ccol]').forEach(b => {
      b.onclick = () => {
        accent = b.dataset.ccol;
        body.querySelectorAll('[data-ccol]').forEach(x => x.style.borderColor = x.dataset.ccol === accent ? '#fff' : 'transparent');
      };
    });

    const delBtn = body.querySelector('#btnDelCourse');
    if (delBtn) {
      delBtn.onclick = () => {
        Store.mutate(existing.masterId ? `Removed ${existing.code} locally (locked)` : `Deleted ${existing.code}`, 'courses', (st) => {
          if (existing.masterId && !st.section.deletedMasterIds.courses.includes(existing.masterId)) {
            st.section.deletedMasterIds.courses.push(existing.masterId);
          }
          st.courses = st.courses.filter(x => x.id !== existing.id);
          st.sessions = st.sessions.filter(s => s.courseId !== existing.id);
        });
        UI.closeSheet(); UI.closeSubView();
      };
    }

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
          if (c) {
            Object.assign(c, { code, title, units, professor, maxAbsences, accentColor: accent });
            if (c.masterId) c.localLocked = true;
          }
        } else {
          st.courses.push({
            id: uid('crs'), semesterId: st.activeSemesterId, scope: 'personal', localLocked: false,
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
    `, () => this.openCourseDetail(courseId, activeTab), `crs_${courseId}`);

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

    let goalHtml = '';
    if (!criteria.length) {
      goalHtml = '<div class="muted-xs">Add your professor\'s grading criteria % below to unlock Goal Simulation.</div>';
    } else if (totalWeight !== 100) {
      goalHtml = `<div class="muted-xs" style="color:var(--amber)">Criteria weights total ${totalWeight}%. Balance to 100% for accurate goal math.</div>`;
    } else if (actualSt && actualSt.remainingWeight > 0) {
      const reqPct = ((targetPct * 100) - actualSt.earnedWeighted) / actualSt.remainingWeight;
      const reqRound = Math.round(reqPct * 10) / 10;
      const statusBadge = reqRound <= 85 ? ['teal', 'Achievable'] : reqRound <= 100 ? ['amber', 'Stretch Goal'] : ['red', 'Unreachable'];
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
      goalHtml = `<div class="row-between"><span class="muted">All 100% criteria scored</span><span class="badge ${met ? 'teal' : 'red'}">${met ? 'Goal Met' : 'Below Goal'}</span></div>`;
    }

    body.innerHTML = `
      ${c.masterId && c.localLocked ? `
        <div class="card row-between" style="padding:9px 12px;margin-bottom:10px;border-color:rgba(245,158,11,0.35)">
          <span class="muted-xs">Course details locked locally (grades are always private)</span>
          <button class="btn-ghost btn-sm" id="btnResyncCrs" type="button" style="min-height:26px;font-size:11px">Re-Sync</button>
        </div>
      ` : ''}

      ${!Store.isReadOnly() ? `
        <div class="grid-2" style="margin-bottom:10px">
          <button class="btn-primary btn-sm" id="btnCrsQuickTask" type="button" style="min-height:38px;border-radius:11px">${iconSvg('plus', 14)} New Task</button>
          <button class="btn-ghost btn-sm" id="btnCrsQuickScore" type="button" style="min-height:38px;border-radius:11px">${iconSvg('award', 14)} Input Score</button>
        </div>
      ` : ''}

      <div class="seg-bar cols-2" style="margin-bottom:12px">
        <button class="seg-btn ${activeTab === 'grades' ? 'active' : ''}" data-ctab="grades" type="button">Grades &amp; Goal</button>
        <button class="seg-btn ${activeTab === 'materials' ? 'active' : ''}" data-ctab="materials" type="button">Materials (${(c.materials || []).length})</button>
      </div>

      ${activeTab === 'grades' ? `
        <div class="hero-card" style="padding:14px">
          <div class="hero-card-bg-art"></div>
          <div style="position:relative;z-index:1">
            <div class="row-between">
              <div>
                <div class="muted-xs">Current Standing ${Object.keys(whatIf).length ? '(With What-If)' : ''}</div>
                <div style="font-size:26px;font-weight:800;color:var(--teal-text)">${simSt && simSt.phGrade != null ? simSt.phGrade.toFixed(2) : '—'}</div>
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

        <div class="row-between" style="margin-bottom:8px;flex-wrap:wrap;gap:6px">
          <div class="row-gap" style="gap:6px">
            <span class="section-title">Criteria</span>
            <span class="badge ${totalWeight === 100 ? 'teal' : 'amber'}">${totalWeight}%</span>
          </div>
          <div class="row-gap" style="gap:6px;flex-wrap:wrap">
            <button class="btn-ghost btn-sm" id="btnBasePick" type="button" style="min-height:30px;padding:0 9px;font-size:11px">Base-${c.grading.base || 0}</button>
            ${totalWeight !== 100 && criteria.length ? `<button class="btn-ghost btn-sm" id="btnAutoBal" type="button" style="min-height:30px;padding:0 9px;font-size:11px">Balance</button>` : ''}
            <button class="btn-primary btn-sm" id="btnAddCrit" type="button" style="min-height:30px;padding:0 9px;font-size:11px">${iconSvg('plus', 12)} Criterion</button>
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
                <span style="font-weight:700;color:var(--teal-text)">${pct != null ? `${pct}%` : (wiVal != null ? `~${wiVal}%` : '—')}</span>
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
                  <span>What-If Simulator (${escHtml(cr.name)})</span>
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
        }).join('') : '<div class="card muted">No grading criteria yet. Tap + Criterion to input your professor\'s exact percentages.</div>'}
      ` : `
        <div class="row-between" style="margin-bottom:10px">
          <span class="section-title">Course Materials Vault</span>
          <button class="btn-primary btn-sm" id="btnAddMat" type="button">${iconSvg('plus', 13)} Material</button>
        </div>
        ${(c.materials || []).length ? c.materials.map(m => `
          <div class="card" style="padding:12px;margin-bottom:9px">
            <div class="row-between">
              <strong class="truncate" style="font-size:13.5px">${escHtml(m.title)}</strong>
              <button class="badge ${m.status === 'Mastered' ? 'teal' : m.status === 'Reviewing' ? 'amber' : 'cyan'}" data-mat-stat="${m.id}" type="button">${escHtml(m.status || 'Unread')}</button>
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

    const qTask = body.querySelector('#btnCrsQuickTask');
    if (qTask) qTask.onclick = () => Modules.openTaskForm && Modules.openTaskForm(null, courseId);
    const qScore = body.querySelector('#btnCrsQuickScore');
    if (qScore) qScore.onclick = () => this.openQuickGrade(() => this.renderCourseDetailBody(body, courseId, activeTab), courseId);

    const rsc = body.querySelector('#btnResyncCrs');
    if (rsc) rsc.onclick = () => {
      if (typeof SectionSync !== 'undefined') SectionSync.resyncSingleItem('courses', c.id);
      this.openCourseDetail(courseId, activeTab);
    };

    body.querySelectorAll('[data-ctab]').forEach(b => {
      b.onclick = () => {
        UI.activeSubRefresh = () => this.openCourseDetail(courseId, b.dataset.ctab);
        this.renderCourseDetailBody(body, courseId, b.dataset.ctab);
      };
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
        if (cr) {
          if (!Array.isArray(cr.scores)) cr.scores = [];
          cr.scores.push({ id: uid('sc'), label, earned, max, date: getPhtParts().isoDate });
        }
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
Modules.openPerformanceView = () => CoursesView.openPerformanceView();
Modules.openQuickGrade = (cb, cid = null) => CoursesView.openQuickGrade(cb, cid);
