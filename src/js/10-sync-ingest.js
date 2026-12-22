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

// Intricate Multi-Task Smart Paste Parser (handles lists, course headers, rich PHT dates/times, URLs, & duplicate detection)
const SmartPasteEngine = {
  extractTime(text) {
    const lower = text.toLowerCase();
    if (/\bmidnight\b/.test(lower)) return '23:59';
    if (/\bnoon\b/.test(lower)) return '12:00';
    const m12 = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (m12) {
      let h = Number(m12[1]);
      const mm = Number(m12[2] || 0);
      const ap = m12[3].toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      if (h <= 23 && mm <= 59) return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
    const m24 = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (m24) return `${String(Number(m24[1])).padStart(2, '0')}:${m24[2]}`;
    return '23:59';
  },

  extractDateIso(text) {
    const today = getPhtParts().isoDate;
    const curYear = Number(today.slice(0, 4));
    const lower = text.toLowerCase();

    // 1. YYYY-MM-DD
    const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

    // 2. Month name + Day (e.g., Dec 25, December 25, Jan. 8, 2027)
    const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
    const monRe = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i;
    const mm = text.match(monRe);
    if (mm) {
      const mIdx = months.indexOf(mm[1].slice(0, 3).toLowerCase()) + 1;
      const day = Number(mm[2]);
      let yr = mm[3] ? Number(mm[3]) : curYear;
      if (!mm[3]) {
        const candidate = `${yr}-${String(mIdx).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (candidate < DateUtil.addDays(today, -30)) yr++;
      }
      if (mIdx >= 1 && day >= 1 && day <= 31) return `${yr}-${String(mIdx).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    // 3. MM/DD or MM/DD/YYYY
    const sl = text.match(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])(?:\/(\d{2,4}))?\b/);
    if (sl) {
      const mIdx = Number(sl[1]), day = Number(sl[2]);
      let yr = sl[3] ? (sl[3].length === 2 ? 2000 + Number(sl[3]) : Number(sl[3])) : curYear;
      return `${yr}-${String(mIdx).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    // 4. Relative words
    if (/\b(today|tonight)\b/.test(lower)) return today;
    if (/\btomorrow\b|\btmrw\b/.test(lower)) return DateUtil.addDays(today, 1);

    // 5. Day of week (next Monday / Friday / etc.)
    const days = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
    const shortDays = ['sun','mon','tue','wed','thu','fri','sat'];
    for (let i = 0; i < 7; i++) {
      const re = new RegExp(`\\b(next\\s+)?(?:${days[i]}|${shortDays[i]}(?:s|rs)?)\\b`, 'i');
      const dm = lower.match(re);
      if (dm) {
        let delta = (i - DateUtil.dow(today) + 7) % 7;
        if (delta === 0) delta = 7;
        if (dm[1] && delta < 7) delta += 7;
        return DateUtil.addDays(today, delta);
      }
    }
    return '';
  },

  detectCourse(text, fallbackCourseId = '') {
    const lower = text.toLowerCase();
    const courses = Store.scoped('courses');
    for (const c of courses) {
      const codeLo = c.code.toLowerCase();
      const compact = codeLo.replace(/\s+/g, '');
      if (lower.includes(codeLo) || lower.includes(compact)) return c.id;
      if (c.title && c.title.length > 4 && lower.includes(c.title.toLowerCase())) return c.id;
    }
    return fallbackCourseId;
  },

  detectType(text) {
    const lower = text.toLowerCase();
    if (/\b(exam|midterm|finals|prelim|long test|practical test)\b/.test(lower)) return 'Exam';
    if (/\b(project|capstone|presentation|pitch|defense|prototype)\b/.test(lower)) return 'Project';
    if (/\b(lab|laboratory|coding|packet tracer|mp\d|machine problem|hands-on)\b/.test(lower)) return 'Lab';
    if (/\b(paper|essay|reaction|review|reflection|report|case study)\b/.test(lower)) return 'Paper';
    if (/\b(quiz|short test|seatwork|sw\d|q\d)\b/.test(lower)) return 'Quiz';
    if (/\b(read|reading|chapter|module|slides)\b/.test(lower)) return 'Reading';
    return 'Assignment';
  },

  parseSingleBlock(rawBlock, inheritedCourseId = '') {
    const raw = String(rawBlock || '').trim();
    if (!raw) return null;
    const courseId = this.detectCourse(raw, inheritedCourseId);
    const activityType = this.detectType(raw);
    const dateIso = this.extractDateIso(raw);
    const timeHHMM = this.extractTime(raw);
    const dueAt = dateIso ? `${dateIso}T${timeHHMM}:00+08:00` : '';
    const urlMatch = raw.match(/https?:\/\/[^\s)<>]+/i);

    // Clean lead bullet / numbering / "Reminder:" prefix for a crisp title
    const firstLine = raw.split(/\r?\n/)[0]
      .replace(/^\s*(?:[-*•–—]|\d+[.)]|#\d+)\s*/, '')
      .replace(/^(?:reminder|announcement|update|notice|todo|task|deadline)\s*[:\-]\s*/i, '')
      .replace(/https?:\/\/[^\s)<>]+/gi, '')
      .trim();

    const title = firstLine.slice(0, 80) || 'Parsed Activity';
    const existingDup = Store.scoped('tasks').some(t =>
      !t.completed && t.title.toLowerCase() === title.toLowerCase()
    );

    return {
      id: uid('sp'),
      include: true,
      title,
      courseId,
      activityType,
      dueAt,
      imUrl: urlMatch ? urlMatch[0] : '',
      imNotes: raw,
      isDuplicate: existingDup
    };
  },

  extractMultiple(text) {
    const raw = String(text || '').trim();
    if (!raw) return [];

    const lines = raw.split(/\r?\n/);
    const chunks = [];
    let currentCourseHeader = '';
    let buffer = [];

    const flushBuffer = () => {
      if (!buffer.length) return;
      const joined = buffer.join('\n').trim();
      if (joined) chunks.push({ text: joined, inheritedCourseId: currentCourseHeader });
      buffer = [];
    };

    const isListItem = (l) => /^\s*(?:[-*•–—]|\d+[.)]|#\d+)\s+/.test(l);
    const isCourseHeaderLine = (l) => {
      const clean = l.trim();
      if (clean.length > 48 || /\d{1,2}:\d{2}/.test(clean)) return '';
      const matched = this.detectCourse(clean, '');
      if (matched && (clean.endsWith(':') || clean.split(/\s+/).length <= 5)) return matched;
      return '';
    };

    const hasExplicitBullets = lines.some(l => isListItem(l));
    const nonEmptyLines = lines.map(l => l.trim()).filter(Boolean);

    if (hasExplicitBullets) {
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) { flushBuffer(); continue; }
        const hdrCourse = isCourseHeaderLine(trimmed);
        if (hdrCourse && !isListItem(line)) {
          flushBuffer();
          currentCourseHeader = hdrCourse;
          continue;
        }
        if (isListItem(line)) {
          flushBuffer();
          buffer.push(trimmed);
        } else {
          buffer.push(trimmed);
        }
      }
      flushBuffer();
    } else if (raw.includes('\n\n')) {
      for (const para of raw.split(/\n{2,}/)) {
        const trimmed = para.trim();
        if (!trimmed) continue;
        const hdr = isCourseHeaderLine(trimmed);
        if (hdr) { currentCourseHeader = hdr; continue; }
        chunks.push({ text: trimmed, inheritedCourseId: currentCourseHeader });
      }
    } else if (nonEmptyLines.length > 1) {
      // Check if multiple lines each carry their own task/date/activity keyword
      const taskLikeCount = nonEmptyLines.filter(l =>
        this.extractDateIso(l) || /\b(quiz|lab|exam|project|paper|assignment|due|submit|deadline|homework|activity|presentation)\b/i.test(l)
      ).length;
      if (taskLikeCount >= 2) {
        for (const l of nonEmptyLines) {
          const hdr = isCourseHeaderLine(l);
          if (hdr) { currentCourseHeader = hdr; continue; }
          chunks.push({ text: l, inheritedCourseId: currentCourseHeader });
        }
      } else {
        chunks.push({ text: raw, inheritedCourseId: '' });
      }
    } else {
      chunks.push({ text: raw, inheritedCourseId: '' });
    }

    return chunks
      .map(c => this.parseSingleBlock(c.text, c.inheritedCourseId))
      .filter(Boolean);
  }
};

const SyncHub = {
  tab: 'hub', // 'hub' | 'ics' | 'paste'
  parsedPreview: [],
  pasteDrafts: [],
  pasteRaw: '',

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
        <strong style="font-size:15px">${this.tab === 'paste' ? 'Smart Paste (Multi-Task)' : 'Sync & Ingestion'}</strong>
        ${conflicts.length ? `<button class="badge red" id="btnOpenConf" type="button">${conflicts.length} Conflict</button>` : '<span class="badge teal">Offline Ready</span>'}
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
        `).join('') : '<div class="muted">Save your Moodle, Canvas, Blackboard, or Google Classroom calendar .ics URL here.</div>'}
      </div>

      ${sec.joined && sec.inboundEmail ? `
        <div class="card" style="padding:13px">
          <div class="row-between">
            <strong>Section Inbound Email</strong>
            <button class="badge teal" id="btnCopyInb" type="button">${iconSvg('copy', 11)} Copy</button>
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
        <div class="field"><label>Feed Label</label><input class="input" id="fdName" placeholder="e.g., Google Classroom Calendar" /></div>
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
        <div class="muted-xs" style="margin-bottom:8px">Upload an exported .ics calendar file from Google Classroom, Moodle, Canvas, or Blackboard, or paste raw iCalendar text below.</div>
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
    const courses = Store.scoped('courses');
    const cMap = Object.fromEntries(courses.map(c => [c.id, c]));
    const selectedCount = this.pasteDrafts.filter(d => d.include && d.title.trim()).length;

    box.innerHTML = `
      <div class="card" style="padding:12px">
        <div class="row-between" style="margin-bottom:6px">
          <strong>Multi-Task Smart Paste</strong>
          <span class="muted-xs">1 or many tasks</span>
        </div>
        <div class="muted-xs" style="margin-bottom:8px">Paste a single notice or a whole list of announcements (numbered, bulleted, or grouped by course). All detected tasks can be edited below before saving.</div>
        <textarea class="textarea" id="spInput" rows="5" placeholder="Paste one or multiple announcements here...&#10;e.g.:&#10;1. COMP 201 Lab 4 due Friday 11:59 PM&#10;2. MATH 204 Quiz 3 on Dec 28 10:00 AM">${escHtml(this.pasteRaw)}</textarea>
        <div class="grid-2" style="margin-top:8px">
          <button class="btn-ghost btn-sm" id="btnSpClear" type="button">Clear</button>
          <button class="btn-primary btn-sm" id="btnRunPaste" type="button">${iconSvg('paste', 14)} Extract Tasks</button>
        </div>
      </div>

      ${this.pasteDrafts.length ? `
        <div class="row-between" style="margin:12px 2px 8px">
          <span class="section-title">Review &amp; Edit Before Saving (${this.pasteDrafts.length})</span>
          <button class="muted-xs" id="btnSpAddBlank" type="button">+ Add Item</button>
        </div>

        ${this.pasteDrafts.map((d, idx) => `
          <div class="card" style="padding:12px;margin-bottom:10px;opacity:${d.include ? 1 : 0.48}">
            <div class="row-between" style="margin-bottom:8px">
              <label class="row-gap" style="cursor:pointer">
                <input type="checkbox" data-sp-inc="${idx}" ${d.include ? 'checked' : ''} />
                <strong style="font-size:13px">Task #${idx + 1}</strong>
                ${d.isDuplicate ? '<span class="badge amber">Possible Duplicate</span>' : ''}
              </label>
              <button class="icon-btn" data-sp-del="${idx}" type="button" style="width:28px;height:28px;color:var(--red)" aria-label="Remove">${iconSvg('trash', 13)}</button>
            </div>

            <div class="field" style="margin-bottom:8px">
              <label>Title</label>
              <input class="input" data-sp-f="${idx}|title" value="${escHtml(d.title)}" style="min-height:38px" />
            </div>

            <div class="grid-2" style="margin-bottom:8px">
              <div class="field" style="margin-bottom:0">
                <label>Course</label>
                <button class="cselect-trigger" data-sp-crs="${idx}" type="button" style="min-height:38px;padding:6px 10px;font-size:12.5px">
                  <span class="truncate">${escHtml(cMap[d.courseId]?.code || 'General')}</span>${iconSvg('chevronDown', 13)}
                </button>
              </div>
              <div class="field" style="margin-bottom:0">
                <label>Activity Type</label>
                <button class="cselect-trigger" data-sp-typ="${idx}" type="button" style="min-height:38px;padding:6px 10px;font-size:12.5px">
                  <span>${escHtml(d.activityType)}</span>${iconSvg('chevronDown', 13)}
                </button>
              </div>
            </div>

            <div class="grid-2" style="margin-bottom:8px">
              <div class="field" style="margin-bottom:0">
                <label>Due Date &amp; Time</label>
                <button class="picker-trigger" data-sp-duebtn="${idx}" type="button" style="min-height:38px">
                  <span class="truncate">${d.dueAt ? `${DateUtil.formatShort(d.dueAt.slice(0, 10))} · ${DateUtil.format12h(d.dueAt.slice(11, 16) || '23:59')}` : 'Set due date'}</span>${iconSvg('calendar', 13)}
                </button>
              </div>
              <div class="field" style="margin-bottom:0">
                <label>Extracted Link / IM</label>
                <input class="input" data-sp-f="${idx}|imUrl" value="${escHtml(d.imUrl)}" placeholder="https://..." style="min-height:38px" />
              </div>
            </div>

            <div class="field" style="margin-bottom:0">
              <label>Notes / Original Text</label>
              <textarea class="textarea" data-sp-f="${idx}|imNotes" rows="2">${escHtml(d.imNotes)}</textarea>
            </div>
          </div>
        `).join('')}

        <button class="btn-primary" id="btnCommitAllPaste" style="width:100%;margin-top:4px" type="button" ${selectedCount ? '' : 'disabled'}>
          Save ${selectedCount} Task${selectedCount === 1 ? '' : 's'} to Queue
        </button>
      ` : ''}
    `;

    box.querySelector('#btnSpClear').onclick = () => {
      this.pasteRaw = ''; this.pasteDrafts = []; this.renderPaste(box);
    };
    box.querySelector('#btnRunPaste').onclick = () => {
      this.pasteRaw = box.querySelector('#spInput').value;
      if (!this.pasteRaw.trim()) return UI.toast('Paste one or more announcements first', false);
      this.pasteDrafts = SmartPasteEngine.extractMultiple(this.pasteRaw);
      if (!this.pasteDrafts.length) UI.toast('No tasks detected in pasted text', false);
      else UI.toast(`Extracted ${this.pasteDrafts.length} task${this.pasteDrafts.length === 1 ? '' : 's'} — review below`, false);
      this.renderPaste(box);
    };

    const addBlank = box.querySelector('#btnSpAddBlank');
    if (addBlank) {
      addBlank.onclick = () => {
        this.pasteDrafts.push({
          id: uid('sp'), include: true, title: '', courseId: courses[0]?.id || '',
          activityType: 'Assignment', dueAt: '', imUrl: '', imNotes: '', isDuplicate: false
        });
        this.renderPaste(box);
      };
    }

    box.querySelectorAll('[data-sp-inc]').forEach(c => {
      c.onchange = () => { this.pasteDrafts[Number(c.dataset.spInc)].include = c.checked; this.renderPaste(box); };
    });
    box.querySelectorAll('[data-sp-del]').forEach(b => {
      b.onclick = () => { this.pasteDrafts.splice(Number(b.dataset.spDel), 1); this.renderPaste(box); };
    });
    box.querySelectorAll('[data-sp-f]').forEach(inp => {
      inp.oninput = () => {
        const [i, field] = inp.dataset.spF.split('|');
        this.pasteDrafts[Number(i)][field] = inp.value;
      };
    });
    box.querySelectorAll('[data-sp-duebtn]').forEach(b => {
      b.onclick = () => {
        const i = Number(b.dataset.spDuebtn);
        UI.openDateTimePicker(this.pasteDrafts[i].dueAt, (val) => {
          this.pasteDrafts[i].dueAt = val || '';
          this.renderPaste(box);
        }, { title: 'Task Due Date & Time', defaultTime: '23:59' });
      };
    });
    box.querySelectorAll('[data-sp-crs]').forEach(b => {
      b.onclick = (e) => {
        const i = Number(b.dataset.spCrs);
        const cur = this.pasteDrafts[i].courseId;
        const items = [{ id: '', label: 'General', active: !cur }]
          .concat(courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === cur })));
        UI.openPopover(e.currentTarget, items, (p) => { this.pasteDrafts[i].courseId = p.id; this.renderPaste(box); });
      };
    });
    box.querySelectorAll('[data-sp-typ]').forEach(b => {
      b.onclick = (e) => {
        const i = Number(b.dataset.spTyp);
        const cur = this.pasteDrafts[i].activityType;
        UI.openPopover(e.currentTarget, ACTIVITY_TYPES.map(t => ({ id: t, label: t, active: t === cur })), (p) => {
          this.pasteDrafts[i].activityType = p.id; this.renderPaste(box);
        });
      };
    });

    const commitBtn = box.querySelector('#btnCommitAllPaste');
    if (commitBtn) {
      commitBtn.onclick = () => {
        const valid = this.pasteDrafts.filter(d => d.include && d.title.trim());
        if (!valid.length) return UI.toast('Keep at least one titled task selected', false);
        Store.mutate(`Saved ${valid.length} pasted task${valid.length === 1 ? '' : 's'}`, 'sync', (st) => {
          for (const d of valid) {
            st.tasks.push({
              id: uid('tsk'), semesterId: st.activeSemesterId, courseId: d.courseId || '',
              scope: 'personal', title: d.title.trim(), activityType: d.activityType || 'Assignment',
              dueAt: d.dueAt || '', completed: false, source: 'paste',
              imTitle: d.imUrl ? 'Attached Link' : (d.imNotes ? 'Parsed Notice' : ''),
              imUrl: (d.imUrl || '').trim(), imNotes: (d.imNotes || '').trim(), subtasks: []
            });
          }
        });
        this.pasteDrafts = []; this.pasteRaw = '';
        UI.closeSubView();
        UI.switchTab(2, true);
      };
    }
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
        <div class="card" style="padding:10px;margin:0;border-color:var(--teal-bright)">
          <div class="muted-xs">Incoming Feed</div>
          <strong style="font-size:13px;color:var(--teal-text)">${c.incomingDue ? DateUtil.formatShort(c.incomingDue.slice(0, 10)) : 'None'}</strong>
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
