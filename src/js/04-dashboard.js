const Dashboard = {
  selectedOffset: 0,
  stripExpanded: false,
  pinExpanded: true,
  welcomeDismissed: false,
  arrangeMode: false,

  moveSection(key, dir) {
    const order = [...(AppMeta.dashboardOrder || ['hero', 'schedule', 'tasks', 'projects', 'pulse', 'pinned'])];
    const idx = order.indexOf(key);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    AppMeta.dashboardOrder = order;
    saveMeta();
    const pane = document.getElementById('paneDashboard');
    if (pane) this.render(pane);
  },

  render(pane) {
    const pht = getPhtParts();
    const todayIso = pht.isoDate;
    const nowMin = DateUtil.toMinutes(pht.hhmm);
    const semId = Store.state.activeSemesterId;

    const courses = Store.scoped('courses');
    const courseById = Object.fromEntries(courses.map(c => [c.id, c]));
    const tasks = Store.scoped('tasks');
    const todayClasses = ScheduleEngine.getDaySchedule(todayIso, semId);
    const activeToday = todayClasses.filter(s => s.status !== 'cancelled' && (!s.blockType || s.blockType === 'class'));
    const heroClass = activeToday.find(s => DateUtil.toMinutes(s.endTime) > nowMin) || null;

    let heroStatus = 'No more classes today';
    if (heroClass) {
      const startM = DateUtil.toMinutes(heroClass.startTime);
      if (nowMin >= startM) heroStatus = 'Happening Now';
      else {
        const diff = startM - nowMin;
        heroStatus = diff < 60 ? `Starts in ${diff}m` : `Starts in ${Math.floor(diff / 60)}h ${diff % 60}m`;
      }
    }

    const dueToday = tasks.filter(t => !t.completed && t.dueAt && t.dueAt.slice(0, 10) === todayIso).length;
    const gwaInfo = AcademicMath.computeSemesterGwa(semId);
    const pendingTasks = tasks.filter(t => !t.completed);
    const rankedTasks = [...pendingTasks]
      .sort((a, b) => AcademicMath.computeTaskUrgency(b) - AcademicMath.computeTaskUrgency(a))
      .slice(0, 4);

    const allSubs = tasks.flatMap(t => Array.isArray(t.subtasks) ? t.subtasks : []);
    const subPct = allSubs.length ? Math.round((allSubs.filter(s => s.done).length / allSubs.length) * 100) : null;

    const stripIso = DateUtil.addDays(todayIso, this.selectedOffset);
    const stripClasses = ScheduleEngine.getDaySchedule(stripIso, semId);
    const days7 = Array.from({ length: 7 }, (_, i) => DateUtil.addDays(todayIso, i - 1));
    const activeProjects = pendingTasks.filter(t => Array.isArray(t.subtasks) && t.subtasks.length > 0);

    const attendance = Store.scoped('attendance');
    let worstAbs = null;
    courses.forEach(c => {
      const absCount = attendance.filter(a => a.courseId === c.id && a.status === 'absent').length;
      const cap = Number(c.maxAbsences) || 3;
      if (!worstAbs || (absCount / cap) > (worstAbs.abs / worstAbs.cap)) worstAbs = { code: c.code, abs: absCount, cap };
    });
    const unreviewedIm = tasks.filter(t => !t.completed && (t.imTitle || t.imUrl || t.imNotes)).length;
    const pinText = Store.state.pinnedNotes[semId] || '';
    const hasAnyInput = courses.length > 0 || tasks.length > 0 || Store.scoped('sessions').length > 0 || Store.state.section.joined || Boolean(pinText);
    const isFreshPersonal = !hasAnyInput && !this.welcomeDismissed;
    const heroCourse = heroClass ? courseById[heroClass.courseId] : null;

    const sec = Store.state.section;
    const dismissedAnns = new Set(sec.dismissedAnnouncementIds || []);
    const visibleAnnouncements = sec.joined && sec.syncEnabled
      ? (Store.state.sectionMaster?.announcements || []).filter(a => a.semesterId === semId && !dismissedAnns.has(a.id)).slice(0, 2)
      : [];
    const showRecentSyncCard = sec.joined && sec.syncEnabled && Number(sec.recentSyncChangeCount || 0) > 0 && !sec.recentChangesDismissed;

    // Build modular sections for customizable Dashboard ordering
    const sectionMeta = {
      hero: 'Today Overview',
      schedule: 'Schedule Strip',
      tasks: 'Tasks',
      projects: 'Active Projects',
      pulse: 'Academic Pulse',
      pinned: 'Pinned Notice'
    };

    const sectionHtmlMap = {
      hero: `
        <div class="hero-card">
          <div class="hero-card-bg-art"></div>
          <div style="position:relative;z-index:1">
            <div class="row-between">
              <span class="badge ${heroStatus === 'Happening Now' ? 'teal' : ''}">${iconSvg('clock', 12)} ${escHtml(heroStatus)}</span>
              <span class="muted-xs">${DateUtil.shortDay(todayIso)}, ${DateUtil.formatShort(todayIso)}</span>
            </div>
            ${heroClass ? `
              <div style="margin-top:10px">
                <div class="row-gap">
                  <span class="dot" style="background:${escHtml(heroCourse?.accentColor || 'var(--teal-bright)')}"></span>
                  <strong style="font-size:16px" class="truncate">${escHtml(heroCourse?.code || 'Class')} · ${escHtml(heroCourse?.title || '')}</strong>
                </div>
                <div class="muted" style="margin-top:3px">
                  ${DateUtil.format12h(heroClass.startTime)} – ${DateUtil.format12h(heroClass.endTime)}${heroClass.locationOrUrl ? ` · ${escHtml(heroClass.locationOrUrl)}` : ` · ${escHtml(heroClass.modality)}`}
                  ${heroClass.status === 'rescheduled' ? ' <span class="badge amber">Rescheduled</span>' : ''}
                </div>
                <div class="row-gap" style="margin-top:10px">
                  ${heroClass.modality === 'online' && heroClass.locationOrUrl
                    ? `<a class="btn-primary btn-sm" href="${escHtml(heroClass.locationOrUrl)}" target="_blank" rel="noopener">${iconSvg('video', 13)} Join Link</a>` : ''}
                  <button class="btn-ghost btn-sm" id="btnHeroAttend" type="button">Log Attendance</button>
                </div>
              </div>
            ` : `
              <div style="margin-top:10px">
                <strong style="font-size:16px">Clear Schedule Ahead</strong>
                <div class="muted" style="margin-top:2px">${pendingTasks.length ? `${pendingTasks.length} pending activities in your queue.` : 'Tap + on the bottom right to add courses, classes, or tasks.'}</div>
              </div>
            `}
            <div class="hero-stats">
              <div><div class="hero-stat-val">${dueToday}</div><div class="hero-stat-lbl">Due Today</div></div>
              <div><div class="hero-stat-val" style="color:var(--teal-text)">${gwaInfo.gwa || '—'}</div><div class="hero-stat-lbl">Term GWA</div></div>
              <div><div class="hero-stat-val">${subPct !== null ? `${subPct}%` : pendingTasks.length}</div><div class="hero-stat-lbl">${subPct !== null ? 'Milestones' : 'Pending'}</div></div>
            </div>
          </div>
        </div>
      `,
      schedule: `
        <div class="section-head">
          <span class="section-title">Schedule · ${stripIso === todayIso ? 'Today' : `${DateUtil.shortDay(stripIso)} ${DateUtil.formatShort(stripIso)}`}</span>
          <button class="muted-xs" id="btnToggle7Day" type="button">${this.stripExpanded ? 'Hide 7 Days' : '7-Day Strip'}</button>
        </div>
        ${this.stripExpanded ? `
          <div class="h-scroll" data-hscroll="1" style="margin-bottom:8px">
            ${days7.map((d, idx) => {
              const off = idx - 1;
              return `<button class="day-pill ${off === this.selectedOffset ? 'active' : ''}" data-day-off="${off}" type="button">
                <span class="dow">${DateUtil.shortDay(d)}</span><span class="dom">${Number(d.slice(8))}</span>
              </button>`;
            }).join('')}
          </div>
        ` : ''}
        ${stripClasses.length ? `
          <div class="h-scroll" data-hscroll="1" style="margin-bottom:4px">
            ${stripClasses.map(s => {
              const bType = s.blockType || 'class';
              const c = bType === 'class' ? courseById[s.courseId] : null;
              const isCan = s.status === 'cancelled';
              const dotCol = bType === 'meal' ? '#f59e0b' : bType === 'free' ? '#71717a' : (c?.accentColor || 'var(--teal-bright)');
              const lbl = bType === 'meal' ? (s.customLabel || 'Meal Break') : bType === 'free' ? (s.customLabel || 'Free Time') : (c?.code || 'Class');
              return `<button class="mini-class-card ${isCan ? 'is-cancelled' : ''}" data-open-occ="${s.sessionId}|${stripIso}|${s.originalDate || stripIso}" type="button">
                <div class="row-between">
                  <span class="row-gap" style="min-width:0"><span class="dot" style="background:${escHtml(dotCol)}"></span><strong style="font-size:12.5px" class="truncate">${escHtml(lbl)}</strong></span>
                  ${s.status === 'rescheduled' ? '<span class="badge amber">Moved</span>' : isCan ? '<span class="badge red">Cancelled</span>' : ''}
                </div>
                <div class="muted-xs ${isCan ? 'strike' : ''}" style="margin-top:5px">${DateUtil.format12h(s.startTime)} – ${DateUtil.format12h(s.endTime)}</div>
                <div class="muted-xs truncate" style="margin-top:2px">${escHtml(s.locationOrUrl || (bType === 'meal' ? 'Meal' : bType === 'free' ? 'Break' : s.modality))}</div>
              </button>`;
            }).join('')}
          </div>
        ` : `<div class="card muted" style="padding:11px 13px">No classes on ${DateUtil.formatShort(stripIso)}.</div>`}
      `,
      tasks: `
        <div class="section-head">
          <span class="section-title">Tasks</span>
          <button class="muted-xs" id="btnDashAllTasks" type="button">View All (${pendingTasks.length})</button>
        </div>
        <div class="card" style="padding:10px 13px">
          ${rankedTasks.length ? rankedTasks.map(t => {
            const c = courseById[t.courseId];
            const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
            const doneSubs = subs.filter(x => x.done).length;
            const hasIm = Boolean(t.imTitle || t.imUrl || t.imNotes);
            return `<div class="task-row">
              <button class="chk-btn ${t.completed ? 'done' : ''}" data-dash-chk="${t.id}" type="button" aria-label="Toggle task">${t.completed ? iconSvg('check', 13) : ''}</button>
              <div style="flex:1;min-width:0">
                <div class="row-between">
                  <button class="truncate" data-dash-edit="${t.id}" type="button" style="font-weight:700;font-size:13px;text-align:left">${escHtml(t.title)}</button>
                  ${hasIm ? `<button class="badge cyan" data-dash-im="${t.id}" type="button">${iconSvg('file', 11)} IM</button>` : ''}
                </div>
                <div class="row-gap" style="margin-top:4px;flex-wrap:wrap">
                  ${c ? `<span class="row-gap muted-xs"><span class="dot" style="background:${escHtml(c.accentColor)}"></span>${escHtml(c.code)}</span>` : ''}
                  <span class="badge">${escHtml(t.activityType || 'Task')}</span>
                  ${t.dueAt ? `<span class="muted-xs">Due ${DateUtil.formatShort(t.dueAt.slice(0, 10))}</span>` : ''}
                </div>
                ${subs.length > 0 ? `
                  <div class="prog-track"><div class="prog-fill" style="width:${Math.round((doneSubs / subs.length) * 100)}%"></div></div>
                  <div class="muted-xs" style="margin-top:3px">${doneSubs}/${subs.length} subtasks done</div>
                ` : ''}
              </div>
            </div>`;
          }).join('') : '<div class="muted" style="padding:4px 0">All clear. Tap + to add an activity.</div>'}
        </div>
      `,
      projects: activeProjects.length ? `
        <div class="section-head"><span class="section-title">Active Projects</span></div>
        <div class="h-scroll" data-hscroll="1" style="margin-bottom:8px">
          ${activeProjects.map(p => {
            const subs = Array.isArray(p.subtasks) ? p.subtasks : [];
            const done = subs.filter(s => s.done).length;
            const nextStep = subs.find(s => !s.done);
            return `<button class="proj-card" data-proj-id="${p.id}" type="button">
              <div class="row-between">
                <strong class="truncate" style="font-size:13px">${escHtml(p.title)}</strong>
                <span class="badge teal">${Math.round((done / subs.length) * 100)}%</span>
              </div>
              <div class="muted-xs truncate" style="margin-top:4px">${nextStep ? `Next: ${escHtml(nextStep.title)}` : 'Ready for review'}</div>
              <div class="prog-track"><div class="prog-fill" style="width:${Math.round((done / subs.length) * 100)}%"></div></div>
              <div class="muted-xs" style="margin-top:4px">${done}/${subs.length} completed</div>
            </button>`;
          }).join('')}
        </div>
      ` : (this.arrangeMode ? '<div class="card muted" style="padding:10px 12px">Active Projects (shows automatically when tasks have subtasks)</div>' : ''),
      pulse: `
        <div class="section-head"><span class="section-title">Academic Pulse</span></div>
        <div class="bento-2">
          <button class="bento-card" id="btnPulseGrades" type="button">
            <div class="muted-xs">Grade Watch</div>
            <div style="font-size:20px;font-weight:700;margin-top:4px;color:var(--teal-text)">${gwaInfo.gwa || '—'}</div>
            <div class="muted-xs truncate" style="margin-top:4px">${gwaInfo.lowestCourse ? `Watch: ${escHtml(gwaInfo.lowestCourse.course.code)} (${gwaInfo.lowestCourse.pct}%)` : 'Add scores in Courses'}</div>
          </button>
          <button class="bento-card" id="btnPulseAttend" type="button">
            <div class="muted-xs">IMs &amp; Attendance</div>
            <div style="font-size:20px;font-weight:700;margin-top:4px">${unreviewedIm} <span class="muted-xs" style="font-weight:500">IMs</span></div>
            <div class="muted-xs truncate" style="margin-top:4px;color:${worstAbs && worstAbs.abs >= worstAbs.cap ? 'var(--red)' : 'var(--text-2)'}">
              ${worstAbs ? `${escHtml(worstAbs.code)}: ${worstAbs.abs}/${worstAbs.cap} abs` : 'No absences logged'}
            </div>
          </button>
        </div>
      `,
      pinned: `
        <div class="card" style="padding:11px 13px">
          <div class="row-between">
            <button class="row-gap" id="btnTogglePin" type="button" style="flex:1;text-align:left">
              <span class="ic" style="color:var(--text-2)">${iconSvg('pin', 15)}</span>
              <strong style="font-size:12.5px">Pinned Notice</strong>
            </button>
            <button class="muted-xs" id="btnEditPin" type="button">Edit</button>
          </div>
          ${this.pinExpanded ? `<div class="muted" style="margin-top:8px;white-space:pre-wrap">${pinText ? escHtml(pinText) : 'No pinned notice for this semester.'}</div>` : ''}
        </div>
      `
    };

    const order = AppMeta.dashboardOrder || ['hero', 'schedule', 'tasks', 'projects', 'pulse', 'pinned'];
    const orderedSectionsHtml = order.map((key, idx) => {
      const content = sectionHtmlMap[key] || '';
      if (!content) return '';
      if (!this.arrangeMode) return content;
      return `
        <div class="dash-sec-move-bar">
          <strong style="font-size:12px;color:var(--teal-text)">${idx + 1}. ${escHtml(sectionMeta[key] || key)}</strong>
          <div class="row-gap" style="gap:5px">
            <button class="move-btn" data-mv-up="${key}" type="button" ${idx === 0 ? 'disabled' : ''} aria-label="Move ${escHtml(sectionMeta[key])} up">${iconSvg('arrowUp', 15)}</button>
            <button class="move-btn" data-mv-dn="${key}" type="button" ${idx === order.length - 1 ? 'disabled' : ''} aria-label="Move ${escHtml(sectionMeta[key])} down">${iconSvg('arrowDown', 15)}</button>
          </div>
        </div>
        ${content}
      `;
    }).join('');

    pane.innerHTML = `
      ${AppMeta.dummyMode ? `
        <div class="dummy-mode-bar" style="margin:0 0 10px">
          <span>Dummy Mode · ${escHtml(RBAC.currentActorName())} (${escHtml(RBAC.currentRoleLabel())})</span>
          <button class="link-btn" id="btnDashDummySettings" type="button" style="background:rgba(168,85,247,0.2);border-color:rgba(168,85,247,0.4)">Switch / Exit</button>
        </div>
      ` : ''}

      ${visibleAnnouncements.map(ann => `
        <div class="announce-banner">
          <div class="row-between" style="align-items:flex-start;margin-bottom:5px">
            <div class="row-gap">
              <span class="badge teal">${iconSvg('bell', 11)} Announcement</span>
              <span class="muted-xs">${escHtml(ann.authorName)} · ${DateUtil.formatShort(ann.dateIso)}</span>
            </div>
            <button class="announce-close" data-dismiss-ann="${ann.id}" type="button" aria-label="Dismiss announcement">${iconSvg('close', 14)}</button>
          </div>
          <strong style="display:block;font-size:14px;margin-bottom:3px">${escHtml(ann.title)}</strong>
          ${ann.body ? `<div class="muted" style="color:var(--text-2);white-space:pre-wrap">${escHtml(ann.body)}</div>` : ''}
        </div>
      `).join('')}

      ${showRecentSyncCard ? `
        <div class="update-mini-card">
          <div class="row-gap" style="flex:1;min-width:0">
            <span class="ic" style="color:var(--teal-text)">${iconSvg('sync', 15)}</span>
            <div style="min-width:0">
              <strong style="display:block;font-size:12.5px" class="truncate">${sec.recentSyncChangeCount} recent section update${sec.recentSyncChangeCount === 1 ? '' : 's'}</strong>
              <span class="muted-xs">Synced from ${escHtml(sec.name)}</span>
            </div>
          </div>
          <div class="row-gap" style="flex-shrink:0">
            <button class="btn-primary btn-sm" id="btnViewRecentSec" type="button" style="min-height:28px;padding:0 9px;font-size:11px">View Changes</button>
            <button class="icon-btn" id="btnDismissRecentSec" type="button" style="width:28px;height:28px" aria-label="Dismiss update notice">${iconSvg('close', 13)}</button>
          </div>
        </div>
      ` : ''}

      ${isFreshPersonal ? `
        <div class="welcome-teal-card">
          <div class="hero-card-bg-art"></div>
          <div style="position:relative;z-index:1">
            <div class="row-between" style="align-items:flex-start;margin-bottom:9px">
              <div class="row-gap">
                <img src="${BRAND_ICON_URI}" width="38" height="38" alt="Cenisco" style="border-radius:10px;box-shadow:0 4px 12px rgba(0,0,0,0.22)" />
                <div>
                  <strong style="font-size:16px;color:#fff;display:block">Welcome to Cenisco</strong>
                  <div class="welcome-teal-sub">Centralized Iskolar · Offline-first academic hub</div>
                </div>
              </div>
              <button class="welcome-close-btn" id="btnDismissWelcome" type="button" aria-label="Dismiss welcome card">${iconSvg('close', 15)}</button>
            </div>
            <div class="welcome-teal-body">Start by adding your courses and weekly classes, or host/join your section to keep your semester organized.</div>
            <div class="grid-2">
              <button class="welcome-btn-solid" id="btnOnbCourse" type="button">${iconSvg('plus', 14)} Add Course</button>
              <button class="welcome-btn-glass" id="btnOnbSection" type="button">${iconSvg('users', 14)} Section Hub</button>
            </div>
          </div>
        </div>
      ` : ''}

      <div class="dash-arrange-bar">
        <span class="muted-xs">${this.arrangeMode ? 'Use ↑ and ↓ arrows to reorder sections' : 'Dashboard'}</span>
        <button class="${this.arrangeMode ? 'btn-primary' : 'btn-ghost'} btn-sm" id="btnToggleArrange" type="button" style="min-height:28px;padding:0 10px;font-size:11.5px">
          ${this.arrangeMode ? `${iconSvg('check', 12)} Done` : `${iconSvg('arrowUp', 12)} Arrange`}
        </button>
      </div>

      ${orderedSectionsHtml}
    `;

    pane.querySelector('#btnToggleArrange').onclick = () => { this.arrangeMode = !this.arrangeMode; this.render(pane); };
    pane.querySelectorAll('[data-mv-up]').forEach(b => { b.onclick = () => this.moveSection(b.dataset.mvUp, -1); });
    pane.querySelectorAll('[data-mv-dn]').forEach(b => { b.onclick = () => this.moveSection(b.dataset.mvDn, 1); });

    const dummyBtn = pane.querySelector('#btnDashDummySettings');
    if (dummyBtn) dummyBtn.onclick = () => Modules.openSettingsHub && Modules.openSettingsHub();

    pane.querySelectorAll('[data-dismiss-ann]').forEach(b => {
      b.onclick = () => {
        const aid = b.dataset.dismissAnn;
        if (!Store.state.section.dismissedAnnouncementIds.includes(aid)) {
          Store.state.section.dismissedAnnouncementIds.push(aid);
          Store.invalidateAll(); Store.persist(); this.render(pane);
        }
      };
    });

    const viewRec = pane.querySelector('#btnViewRecentSec');
    if (viewRec) viewRec.onclick = () => {
      Store.state.section.recentChangesDismissed = true;
      Store.persist();
      Modules.openSectionHistory && Modules.openSectionHistory();
    };
    const disRec = pane.querySelector('#btnDismissRecentSec');
    if (disRec) disRec.onclick = () => {
      Store.state.section.recentChangesDismissed = true;
      Store.invalidateAll(); Store.persist(); this.render(pane);
    };

    const disW = pane.querySelector('#btnDismissWelcome');
    if (disW) disW.onclick = () => { this.welcomeDismissed = true; this.render(pane); };
    const onbC = pane.querySelector('#btnOnbCourse');
    if (onbC) onbC.onclick = () => Modules.openCourseForm && Modules.openCourseForm(null);
    const onbS = pane.querySelector('#btnOnbSection');
    if (onbS) onbS.onclick = () => Modules.openClassSectionHub && Modules.openClassSectionHub();

    const btnAttend = pane.querySelector('#btnHeroAttend');
    if (btnAttend && heroClass) btnAttend.onclick = () => ScheduleView.openSessionActionSheet(heroClass.sessionId, todayIso, heroClass.originalDate || todayIso);
    const tog7 = pane.querySelector('#btnToggle7Day');
    if (tog7) tog7.onclick = () => { this.stripExpanded = !this.stripExpanded; this.render(pane); };
    pane.querySelectorAll('[data-day-off]').forEach(b => { b.onclick = () => { this.selectedOffset = Number(b.dataset.dayOff); this.render(pane); }; });
    pane.querySelectorAll('[data-open-occ]').forEach(b => {
      b.onclick = () => { const [sid, iso, orig] = b.dataset.openOcc.split('|'); ScheduleView.openSessionActionSheet(sid, iso, orig); };
    });
    const allT = pane.querySelector('#btnDashAllTasks');
    if (allT) allT.onclick = () => UI.switchTab(2);
    const pGr = pane.querySelector('#btnPulseGrades');
    if (pGr) pGr.onclick = () => Modules.openPerformanceView ? Modules.openPerformanceView() : UI.switchTab(3);
    const pAt = pane.querySelector('#btnPulseAttend');
    if (pAt) pAt.onclick = () => UI.switchTab(1);
    pane.querySelectorAll('[data-dash-chk]').forEach(b => {
      b.onclick = () => {
        const tid = b.dataset.dashChk;
        Store.mutate('Updated task status', 'tasks', (st) => {
          const t = st.tasks.find(x => x.id === tid); if (t) t.completed = !t.completed;
        });
      };
    });
    pane.querySelectorAll('[data-dash-edit]').forEach(b => {
      b.onclick = () => {
        const t = Store.state.tasks.find(x => x.id === b.dataset.dashEdit);
        if (t && Modules.openTaskForm) Modules.openTaskForm(t);
      };
    });
    pane.querySelectorAll('[data-dash-im]').forEach(b => {
      b.onclick = () => Modules.openQuickImViewer && Modules.openQuickImViewer(b.dataset.dashIm);
    });
    pane.querySelectorAll('[data-proj-id]').forEach(b => {
      b.onclick = () => {
        const t = Store.state.tasks.find(x => x.id === b.dataset.projId);
        if (t && Modules.openTaskForm) Modules.openTaskForm(t);
      };
    });
    const tPin = pane.querySelector('#btnTogglePin');
    if (tPin) tPin.onclick = () => { this.pinExpanded = !this.pinExpanded; this.render(pane); };
    const ePin = pane.querySelector('#btnEditPin');
    if (ePin) ePin.onclick = () => this.openEditPinSheet(semId, pinText);
  },

  openEditPinSheet(semId, currentText) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    const body = UI.openSheet('Edit Pinned Notice', `
      <div class="field"><label>Notice / Reminder</label><textarea class="textarea" id="pinInput" rows="4" placeholder="Room transfers, consultation hours, reminders...">${escHtml(currentText)}</textarea></div>
      <button class="btn-primary" id="btnSavePin" style="width:100%" type="button">Save Pinned Notice</button>
    `);
    body.querySelector('#btnSavePin').onclick = () => {
      const val = body.querySelector('#pinInput').value.trim();
      Store.mutate('Updated pinned notice', 'dashboard', (st) => { st.pinnedNotes[semId] = val; });
      UI.closeSheet();
    };
  }
};

Modules.tabs[0] = (pane) => Dashboard.render(pane);
