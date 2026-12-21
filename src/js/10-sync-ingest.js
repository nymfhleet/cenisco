const IcsParser = {
  parse(rawText) {
    const unfolded = String(rawText || '').replace(/\r?\n[ \t]/g, '');
    const lines = unfolded.split(/\r?\n/);
    const items = [];
    let cur = null;

    for (const line of lines) {
      if (line === 'BEGIN:VEVENT' || line === 'BEGIN:VTODO') { cur = { uid: '', summary: '', dt: '', desc: '', url: '' }; continue; }
      if ((line === 'END:VEVENT' || line === 'END:VTODO') && cur) {
        if (cur.summary) items.push(cur);
        cur = null; continue;
      }
      if (!cur) continue;
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const key = line.slice(0, idx).split(';')[0].toUpperCase();
      const val = line.slice(idx + 1).trim();
      if (key === 'UID') cur.uid = val;
      else if (key === 'SUMMARY') cur.summary = val.replace(/\\,/g, ',').replace(/\\n/g, ' ');
      else if (key === 'DUE' || key === 'DTSTART') cur.dt = this.toPhtIso(val);
      else if (key === 'DESCRIPTION') cur.desc = val.replace(/\\n/g, '\n').replace(/\\,/g, ',');
      else if (key === 'URL') cur.url = val;
    }
    return items;
  },

  toPhtIso(raw) {
    const m = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
    if (!m) return '';
    const [, y, mo, d, hh = '23', mm = '59', ss = '00', isZ] = m;
    if (isZ) {
      const utcMs = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss));
      const pht = new Date(utcMs + 8 * 3600 * 1000);
      return `${pht.toISOString().slice(0, 19)}+08:00`;
    }
    return `${y}-${mo}-${d}T${hh}:${mm}:${ss}+08:00`;
  }
};

const SmartPasteEngine = {
  extract(text) {
    const raw = String(text || '').trim();
    const lower = raw.toLowerCase();
    let actType = 'Assignment';
    if (/\b(exam|midterm|finals)\b/.test(lower)) actType = 'Exam';
    else if (/\b(quiz|short test)\b/.test(lower)) actType = 'Quiz';
    else if (/\b(lab|laboratory|coding|packet tracer)\b/.test(lower)) actType = 'Lab';
    else if (/\b(project|capstone|presentation)\b/.test(lower)) actType = 'Project';
    else if (/\b(paper|essay|reaction|review)\b/.test(lower)) actType = 'Paper';

    const urlMatch = raw.match(/https?:\/\/[^\s)]+/i);
    const courses = Store.scoped('courses');
    let courseId = '';
    for (const c of courses) {
      if (lower.includes(c.code.toLowerCase()) || lower.includes(c.code.replace(/\s+/g, '').toLowerCase())) {
        courseId = c.id; break;
      }
    }

    const today = getPhtParts().isoDate;
    let dueIso = '';
    const isoMatch = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (isoMatch) dueIso = `${isoMatch[1]}T23:59:00+08:00`;
    else if (/\btomorrow\b/.test(lower)) dueIso = `${DateUtil.addDays(today, 1)}T23:59:00+08:00`;
    else if (/\btoday\b/.test(lower)) dueIso = `${today}T23:59:00+08:00`;
    else {
      const days = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
      for (let i = 0; i < 7; i++) {
        if (lower.includes(days[i])) {
          const delta = (i - DateUtil.dow(today) + 7) % 7 || 7;
          dueIso = `${DateUtil.addDays(today, delta)}T23:59:00+08:00`;
          break;
        }
      }
    }

    const firstLine = raw.split(/\r?\n/)[0].replace(/^(reminder|announcement|update|notice)\s*[:\-]\s*/i, '').trim();
    return {
      title: firstLine.slice(0, 72) || 'Parsed Activity',
      courseId, activityType: actType, dueAt: dueIso,
      imUrl: urlMatch ? urlMatch[0] : '', imNotes: raw
    };
  }
};

const SyncHub = {
  tab: 'hub',
  parsedPreview: [],

  open(defaultTab = 'hub') {
    UI.setDrawer(false);
    this.tab = defaultTab;
    this.render();
  },

  render() {
    const sync = Store.state.sync;
    const conflicts = sync.conflicts || [];
    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnSyncBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Sync & Ingestion</strong>
        ${conflicts.length ? `<button class="badge red" id="btnOpenConf" type="button">${conflicts.length} Conflict</button>` : '<span class="badge emerald">Offline Ready</span>'}
      </div>
      <div class="sub-body" id="syncBody">
        <div class="seg-bar" style="margin-bottom:12px">
          <button class="seg-btn ${this.tab === 'hub' ? 'active' : ''}" data-sytab="hub" type="button">Feeds</button>
          <button class="seg-btn ${this.tab === 'ics' ? 'active' : ''}" data-sytab="ics" type="button">.ics Import</button>
          <button class="seg-btn ${this.tab === 'paste' ? 'active' : ''}" data-sytab="paste" type="button">Smart Paste</button>
        </div>
        <div id="syncTabContent"></div>
      </div>
    `, () => this.render());

    el.querySelector('#btnSyncBack').onclick = () => UI.closeSubView();
    const cf = el.querySelector('#btnOpenConf');
    if (cf) cf.onclick = () => this.openConflictSheet();
    el.querySelectorAll('[data-sytab]').forEach(b => { b.onclick = () => { this.tab = b.dataset.sytab; this.render(); }; });

    const box = el.querySelector('#syncTabContent');
    if (this.tab === 'hub') this.renderHub(box);
    else if (this.tab === 'ics') this.renderIcs(box);
    else this.renderPaste(box);
  },

  renderHub(box) {
    const sync = Store.state.sync;
    const sec = Store.state.section;
    const subs = sync.icsSubscriptions || [];

    box.innerHTML = `
      <div class="card" style="padding:13px">
        <div class="row-between" style="margin-bottom:8px">
          <strong>Saved .ics Calendar Feeds</strong>
          <button class="btn-primary btn-sm" id="btnAddFeed" type="button">${iconSvg('plus', 13)} Feed URL</button>
        </div>
        ${subs.length ? subs.map(s => `
          <div class="row-between" style="padding:8px 0;border-top:1px solid var(--border)">
            <div style="min-width:0">
              <strong class="truncate" style="display:block;font-size:13px">${escHtml(s.name)}</strong>
              <div class="muted-xs truncate">${escHtml(s.url)}</div>
            </div>
            <button class="icon-btn" data-del-feed="${s.id}" type="button" style="width:28px;height:28px;color:var(--red)" aria-label="Remove feed">${iconSvg('trash', 13)}</button>
          </div>
        `).join('') : '<div class="muted">Save your Moodle, Canvas, Blackboard, or Google Calendar .ics URL here.</div>'}
      </div>

      ${sec.joined && sec.inboundEmail ? `
        <div class="card" style="padding:13px">
          <div class="row-between">
            <strong>Section Inbound Email</strong>
            <button class="badge emerald" id="btnCopyInb" type="button">${iconSvg('copy', 11)} Copy</button>
          </div>
          <div class="muted-xs" style="margin-top:4px;font-family:monospace">${escHtml(sec.inboundEmail)}</div>
          <div class="muted" style="margin-top:6px">Forward professor announcement emails to this address to queue them for your section.</div>
        </div>
      ` : ''}

      <div class="card" style="padding:6px 13px">
        <div class="switch-row">
          <div><strong style="font-size:13px">Lite / Commute Mode</strong><div class="muted-xs">Text metadata only on mobile data</div></div>
          <button class="toggle ${sync.liteCommuteMode ? 'on' : ''}" id="togLite" type="button"></button>
        </div>
      </div>
    `;

    box.querySelector('#btnAddFeed').onclick = () => {
      const body = UI.openSheet('Save .ics Feed URL', `
        <div class="field"><label>Feed Label</label><input class="input" id="fdName" placeholder="e.g., Moodle Calendar" /></div>
        <div class="field"><label>iCal (.ics) Subscription URL</label><input class="input" id="fdUrl" placeholder="https://..." /></div>
        <button class="btn-primary" id="btnSaveFeed" style="width:100%" type="button">Save Feed</button>
      `);
      body.querySelector('#btnSaveFeed').onclick = () => {
        const name = body.querySelector('#fdName').value.trim();
        const url = body.querySelector('#fdUrl').value.trim();
        if (!name || !url) return UI.toast('Enter label and .ics URL', false);
        Store.mutate(`Saved feed: ${name}`, 'sync', (st) => {
          st.sync.icsSubscriptions.push({ id: uid('ics'), name, url, lastSynced: null });
        });
        UI.closeSheet(); this.render();
      };
    };

    box.querySelectorAll('[data-del-feed]').forEach(b => {
      b.onclick = () => {
        Store.mutate('Removed calendar feed', 'sync', (st) => {
          st.sync.icsSubscriptions = st.sync.icsSubscriptions.filter(x => x.id !== b.dataset.delFeed);
        });
        this.render();
      };
    });

    const cp = box.querySelector('#btnCopyInb');
    if (cp) cp.onclick = () => {
      navigator.clipboard?.writeText(sec.inboundEmail).catch(() => {});
      UI.toast('Copied inbound forwarding email', false);
    };
    box.querySelector('#togLite').onclick = () => {
      Store.state.sync.liteCommuteMode = !Store.state.sync.liteCommuteMode;
      Store.persist(); this.render();
    };
  },

  renderIcs(box) {
    box.innerHTML = `
      <div class="card" style="padding:12px">
        <div class="row-between" style="margin-bottom:8px">
          <strong>Import .ics File or Text</strong>
          <label class="btn-ghost btn-sm" style="cursor:pointer">
            ${iconSvg('upload', 13)} Choose .ics
            <input type="file" id="icsFile" accept=".ics,text/calendar" hidden />
          </label>
        </div>
        <div class="muted-xs" style="margin-bottom:8px">Upload an exported .ics calendar file from Moodle, Canvas, Blackboard, or Google Calendar, or paste raw iCalendar text below.</div>
        <textarea class="textarea" id="icsRaw" rows="5" placeholder="BEGIN:VCALENDAR..."></textarea>
        <button class="btn-primary" id="btnParseIcs" style="width:100%;margin-top:8px" type="button">Parse .ics Feed</button>
      </div>
      <div id="icsPreview"></div>
    `;

    const renderPrev = () => {
      const pv = box.querySelector('#icsPreview');
      if (!this.parsedPreview.length) { pv.innerHTML = ''; return; }
      pv.innerHTML = `<div class="section-head"><span class="section-title">Parsed Items (${this.parsedPreview.length})</span></div>` +
        this.parsedPreview.map((it, i) => `
          <div class="card" style="padding:11px;margin-bottom:8px">
            <strong style="font-size:13px">${escHtml(it.summary)}</strong>
            <div class="muted-xs" style="margin-top:3px">Due PHT: ${it.dt ? DateUtil.formatShort(it.dt.slice(0, 10)) : 'Unset'}</div>
            <button class="btn-primary btn-sm" data-imp-ics="${i}" style="margin-top:8px" type="button">Import to Tasks</button>
          </div>
        `).join('');
      pv.querySelectorAll('[data-imp-ics]').forEach(b => {
        b.onclick = () => {
          const it = this.parsedPreview[Number(b.dataset.impIcs)];
          const cid = Store.scoped('courses')[0]?.id || '';
          const dup = it.uid && Store.scoped('tasks').find(t => t.externalUid === it.uid);
          if (dup) {
            Store.state.sync.conflicts.push({ id: uid('cnf'), existingTaskId: dup.id, title: dup.title, existingDue: dup.dueAt, incomingDue: it.dt, source: 'ics' });
            Store.persist();
            UI.toast('Duplicate UID detected — resolve conflict', false);
            return this.openConflictSheet();
          }
          Store.mutate(`Imported ${it.summary}`, 'sync', (st) => {
            st.tasks.push({
              id: uid('tsk'), semesterId: st.activeSemesterId, courseId: cid, scope: 'personal',
              title: it.summary, activityType: /exam/i.test(it.summary) ? 'Exam' : /quiz/i.test(it.summary) ? 'Quiz' : 'Assignment',
              dueAt: it.dt, completed: false, source: 'ics', externalUid: it.uid || uid('ics'),
              imTitle: it.url ? 'LMS Link' : '', imUrl: it.url || '', imNotes: it.desc || '', subtasks: []
            });
          });
          this.parsedPreview.splice(Number(b.dataset.impIcs), 1);
          renderPrev();
        };
      });
    };

    box.querySelector('#icsFile').onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        box.querySelector('#icsRaw').value = String(reader.result || '');
        this.parsedPreview = IcsParser.parse(box.querySelector('#icsRaw').value);
        if (!this.parsedPreview.length) UI.toast('No VEVENT or VTODO entries found', false);
        renderPrev();
      };
      reader.readAsText(file);
    };

    box.querySelector('#btnParseIcs').onclick = () => {
      this.parsedPreview = IcsParser.parse(box.querySelector('#icsRaw').value);
      if (!this.parsedPreview.length) UI.toast('No VEVENT or VTODO entries found', false);
      renderPrev();
    };
  },

  renderPaste(box) {
    box.innerHTML = `
      <div class="card" style="padding:12px">
        <strong style="display:block;margin-bottom:8px">Smart Paste-to-Parse</strong>
        <textarea class="textarea" id="spInput" rows="4" placeholder="Paste any forwarded Messenger, Viber, or professor notice here..."></textarea>
        <button class="btn-primary" id="btnRunPaste" style="width:100%;margin-top:8px" type="button">${iconSvg('paste', 14)} Extract Activity</button>
      </div>
      <div id="spResult"></div>
    `;
    box.querySelector('#btnRunPaste').onclick = () => {
      const txt = box.querySelector('#spInput').value.trim();
      if (!txt) return UI.toast('Paste a notice first', false);
      const ext = SmartPasteEngine.extract(txt);
      const courses = Store.scoped('courses');
      let courseId = ext.courseId || (courses[0]?.id || '');
      let actType = ext.activityType;

      const res = box.querySelector('#spResult');
      res.innerHTML = `
        <div class="card" style="padding:12px">
          <div class="field"><label>Extracted Title</label><input class="input" id="spTitle" value="${escHtml(ext.title)}" /></div>
          <div class="grid-2">
            <div class="field"><label>Course</label><button class="cselect-trigger" id="spCourse" type="button"><span class="truncate" id="spCourseLbl">${escHtml(courses.find(c => c.id === courseId)?.code || 'General')}</span>${iconSvg('chevronDown', 14)}</button></div>
            <div class="field"><label>Activity Type</label><button class="cselect-trigger" id="spType" type="button"><span id="spTypeLbl">${escHtml(actType)}</span>${iconSvg('chevronDown', 14)}</button></div>
          </div>
          <div class="field"><label>Due Date & Time</label><input class="input" id="spDue" type="datetime-local" value="${escHtml(ext.dueAt ? ext.dueAt.slice(0, 16) : '')}" /></div>
          <div class="field"><label>Extracted Link / IM</label><input class="input" id="spUrl" value="${escHtml(ext.imUrl)}" /></div>
          <button class="btn-primary" id="btnCommitPaste" style="width:100%" type="button">Add to Tasks</button>
        </div>
      `;
      res.querySelector('#spCourse').onclick = (e) => UI.openPopover(e.currentTarget, [{ id: '', label: 'General', active: !courseId }].concat(courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === courseId }))), (p) => { courseId = p.id; res.querySelector('#spCourseLbl').textContent = p.label; });
      res.querySelector('#spType').onclick = (e) => UI.openPopover(e.currentTarget, ACTIVITY_TYPES.map(t => ({ id: t, label: t, active: t === actType })), (p) => { actType = p.id; res.querySelector('#spTypeLbl').textContent = p.label; });
      res.querySelector('#btnCommitPaste').onclick = () => {
        const title = res.querySelector('#spTitle').value.trim();
        if (!title) return;
        const dueRaw = res.querySelector('#spDue').value;
        Store.mutate(`Parsed & added: ${title}`, 'sync', (st) => {
          st.tasks.push({
            id: uid('tsk'), semesterId: st.activeSemesterId, courseId, scope: 'personal',
            title, activityType: actType, dueAt: dueRaw ? `${dueRaw}:00+08:00` : '',
            completed: false, source: 'paste', imTitle: res.querySelector('#spUrl').value ? 'Parsed Link' : 'Parsed Notice',
            imUrl: res.querySelector('#spUrl').value.trim(), imNotes: ext.imNotes, subtasks: []
          });
        });
        res.innerHTML = ''; box.querySelector('#spInput').value = '';
      };
    };
  },

  openConflictSheet() {
    const conflicts = Store.state.sync.conflicts || [];
    if (!conflicts.length) return UI.toast('No unresolved conflicts', false);
    const c = conflicts[0];
    const body = UI.openSheet('Resolve Sync Conflict', `
      <strong style="font-size:14px">${escHtml(c.title)}</strong>
      <div class="muted-xs" style="margin:3px 0 12px">Source: ${escHtml(c.source.toUpperCase())}</div>
      <div class="grid-2" style="margin-bottom:14px">
        <div class="card" style="padding:10px;margin:0;background:var(--elev)">
          <div class="muted-xs">Existing Local</div>
          <strong style="font-size:13px">${c.existingDue ? DateUtil.formatShort(c.existingDue.slice(0, 10)) : 'None'}</strong>
        </div>
        <div class="card" style="padding:10px;margin:0;border-color:var(--emerald)">
          <div class="muted-xs">Incoming Feed</div>
          <strong style="font-size:13px;color:var(--emerald-text)">${c.incomingDue ? DateUtil.formatShort(c.incomingDue.slice(0, 10)) : 'None'}</strong>
        </div>
      </div>
      <div class="field"><button class="btn-primary" id="cfUpdate" style="width:100%" type="button">Update with Incoming Deadline</button></div>
      <div class="grid-2">
        <button class="btn-ghost" id="cfKeep" type="button">Keep Existing</button>
        <button class="btn-ghost" id="cfBoth" type="button">Keep Both</button>
      </div>
    `);
    const finish = (fn, msg) => {
      Store.mutate(msg, 'sync', (st) => {
        fn(st);
        st.sync.conflicts = st.sync.conflicts.filter(x => x.id !== c.id);
      });
      UI.closeSheet(); this.render();
    };
    body.querySelector('#cfUpdate').onclick = () => finish((st) => {
      const t = st.tasks.find(x => x.id === c.existingTaskId); if (t) t.dueAt = c.incomingDue;
    }, 'Updated deadline from feed');
    body.querySelector('#cfKeep').onclick = () => finish(() => {}, 'Kept existing local deadline');
    body.querySelector('#cfBoth').onclick = () => finish((st) => {
      const orig = st.tasks.find(x => x.id === c.existingTaskId);
      if (orig) st.tasks.push({ ...JSON.parse(JSON.stringify(orig)), id: uid('tsk'), externalUid: uid('dup'), dueAt: c.incomingDue, title: `${orig.title} (Feed Copy)` });
    }, 'Kept both task versions');
  }
};

Modules.openSyncHub = (tab) => SyncHub.open(tab);
Modules.openSmartPaste = () => SyncHub.open('paste');
