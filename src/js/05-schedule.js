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

// Fine-tuned COR / CSV / ICS / OCR Schedule Importer with full inline editable review before saving
const ScheduleImporter = {
  previewImageUrl: null,
  showPreviewImg: true,
  statusMsg: '',
  rawText: '',
  rows: [],

  open() {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    UI.setDrawer(false);
    this.statusMsg = '';
    this.render();
  },

  parseTime24(rawStr, fallbackAmPm = null) {
    if (!rawStr) return '';
    const s = String(rawStr).trim().toUpperCase().replace(/\./g, ':');
    const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/);
    if (!m) return '';
    let h = Number(m[1]);
    const mm = Number(m[2] || 0);
    const ap = m[3] || fallbackAmPm;
    if (ap === 'PM' && h < 12) h += 12;
    else if (ap === 'AM' && h === 12) h = 0;
    else if (!ap && h >= 1 && h <= 6) h += 12; // Academic heuristic: 1:00–6:59 without AM/PM -> PM
    if (h > 23 || mm > 59) return '';
    return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  },

  parseDaysToken(str) {
    const out = new Set();
    const s = String(str || '').trim();
    const fullMap = [
      [/\bsun(?:day)?\b/gi, 0], [/\bmon(?:day)?\b/gi, 1], [/\btue(?:s|sday)?\b/gi, 2],
      [/\bwed(?:nesday)?\b/gi, 3], [/\bthu(?:rs|rsday|r)?\b/gi, 4], [/\bfri(?:day)?\b/gi, 5], [/\bsat(?:urday)?\b/gi, 6]
    ];
    fullMap.forEach(([re, d]) => { if (re.test(s)) out.add(d); });
    if (out.size) return Array.from(out).sort((a, b) => a - b);

    // Compact PH COR tokens: MWF, TTh, M/W, W/F, Th, Su, S, M, T, W, F
    const compact = s.replace(/[\s,/&-]+/g, '');
    if (/^[MTWFSUHthua]+$/i.test(compact) && compact.length <= 10) {
      let i = 0;
      const up = compact.toUpperCase();
      while (i < up.length) {
        const two = up.slice(i, i + 2);
        if (two === 'TH') { out.add(4); i += 2; continue; }
        if (two === 'SU') { out.add(0); i += 2; continue; }
        if (two === 'SA') { out.add(6); i += 2; continue; }
        if (two === 'TU') { out.add(2); i += 2; continue; }
        const ch = up[i];
        if (ch === 'M') out.add(1);
        else if (ch === 'T') out.add(2);
        else if (ch === 'W') out.add(3);
        else if (ch === 'H') out.add(4);
        else if (ch === 'F') out.add(5);
        else if (ch === 'S') out.add(6);
        i++;
      }
    }
    return Array.from(out).sort((a, b) => a - b);
  },

  parseScheduleText(text) {
    const raw = String(text || '').trim();
    if (!raw) return [];
    if (raw.includes('BEGIN:VCALENDAR')) return this.parseIcsSchedule(raw);

    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const parsed = [];
    let pendingCode = '';
    let pendingTitle = '';

    for (const line of lines) {
      if (/^(subject|course|code|schedule|time|room|section|units|day)\b/i.test(line) && !/\d{1,2}:\d{2}/.test(line)) continue;

      const timeRe = /(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\s*(?:-|–|—|to)\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)/i;
      const tm = line.match(timeRe);

      // Detect course code e.g. COMP 201, IT-302, GEED 10033, PATHFIT 2, MATH204
      const codeMatch = line.match(/\b([A-Z]{2,7}[\s-]?\d{2,5}[A-Z]?)\b/);
      if (codeMatch && !tm) {
        pendingCode = codeMatch[1].replace(/\s+/, ' ').trim();
        pendingTitle = line.replace(codeMatch[0], '').replace(/^[\s|,\-:]+|[\s|,\-:]+$/g, '').slice(0, 60);
        continue;
      }
      if (!tm) continue;

      const endUpper = tm[2].toUpperCase();
      const endAp = endUpper.includes('PM') ? 'PM' : endUpper.includes('AM') ? 'AM' : null;
      const startUpper = tm[1].toUpperCase();
      const startAp = startUpper.includes('PM') ? 'PM' : startUpper.includes('AM') ? 'AM' : endAp;
      const startTime = this.parseTime24(tm[1], startAp) || '09:00';
      const endTime = this.parseTime24(tm[2], endAp) || '10:30';

      // Extract days from segments around the time range
      const beforeTime = line.slice(0, tm.index);
      const afterTime = line.slice(tm.index + tm[0].length);
      let days = [];
      const dayCandidates = (beforeTime + ' ' + afterTime).split(/[|,\t]+/);
      for (const seg of dayCandidates) {
        const tokens = seg.trim().split(/\s+/);
        for (const tok of tokens) {
          const d = this.parseDaysToken(tok);
          if (d.length) { days = Array.from(new Set([...days, ...d])); }
        }
        if (!days.length) {
          const d = this.parseDaysToken(seg);
          if (d.length) days = d;
        }
      }
      if (!days.length) days = [1];

      const code = codeMatch ? codeMatch[1].replace(/\s+/, ' ').trim() : (pendingCode || `SUBJ ${parsed.length + 1}`);
      let title = '';
      if (codeMatch) {
        const mid = beforeTime.slice(beforeTime.indexOf(codeMatch[0]) + codeMatch[0].length)
          .replace(/\b(MWF|TTh|M\/W\/F|M\/W|T\/TH|MON|TUE|WED|THU|FRI|SAT|SUN|M|T|W|TH|F|S)\b/gi, '')
          .replace(/[|,\t\-:]+/g, ' ').trim();
        title = mid.slice(0, 60) || pendingTitle || code;
      } else {
        title = pendingTitle || code;
      }

      const urlMatch = line.match(/https?:\/\/[^\s|]+/i);
      const isOnline = Boolean(urlMatch || /\b(online|zoom|meet|teams|sync|async|virtual)\b/i.test(line));
      let loc = urlMatch ? urlMatch[0] : '';
      if (!loc) {
        const roomMatch = afterTime.match(/(?:room|rm\.?|bldg\.?|lab|hall)\s*[A-Z0-9\-]+/i) || afterTime.match(/\b([A-Z]{1,3}-?\d{2,4})\b/);
        loc = roomMatch ? roomMatch[0].trim() : afterTime.replace(/[|,\t]+/g, ' ').trim().slice(0, 40);
      }
      if (!loc && isOnline) loc = 'Online Class';

      parsed.push({
        id: uid('imp'), include: true, code, title: title || code,
        days: days.sort((a, b) => a - b), startTime, endTime,
        modality: isOnline ? 'online' : 'onsite', locationOrUrl: loc || 'TBA'
      });
      pendingCode = ''; pendingTitle = '';
    }
    return parsed;
  },

  parseIcsSchedule(icsRaw) {
    const unfolded = String(icsRaw || '').replace(/\r?\n[ \t]/g, '');
    const lines = unfolded.split(/\r?\n/);
    const mapByDay = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    const out = [];
    let cur = null;

    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') { cur = { summary: '', start: '', end: '', loc: '', byday: [] }; continue; }
      if (line === 'END:VEVENT' && cur) {
        if (cur.summary && cur.start) {
          const codeM = cur.summary.match(/\b([A-Z]{2,7}[\s-]?\d{2,5}[A-Z]?)\b/);
          const code = codeM ? codeM[1] : cur.summary.slice(0, 12);
          const days = cur.byday.length ? cur.byday : [DateUtil.dow(cur.start.slice(0, 10))];
          const st = cur.start.slice(11, 16) || '09:00';
          const en = cur.end ? cur.end.slice(11, 16) : '10:30';
          const isOnline = /https?:\/\/|meet|zoom|online/i.test(cur.loc);
          out.push({
            id: uid('imp'), include: true, code, title: cur.summary.slice(0, 60),
            days, startTime: st, endTime: en, modality: isOnline ? 'online' : 'onsite',
            locationOrUrl: cur.loc || (isOnline ? 'Online' : 'TBA')
          });
        }
        cur = null; continue;
      }
      if (!cur) continue;
      const idx = line.indexOf(':'); if (idx < 0) continue;
      const key = line.slice(0, idx).split(';')[0].toUpperCase();
      const val = line.slice(idx + 1).trim();
      if (key === 'SUMMARY') cur.summary = val.replace(/\\,/g, ',');
      else if (key === 'LOCATION') cur.loc = val.replace(/\\,/g, ',');
      else if (key === 'DTSTART') cur.start = IcsParser.toPhtIso(val);
      else if (key === 'DTEND') cur.end = IcsParser.toPhtIso(val);
      else if (key === 'RRULE') {
        const bm = val.match(/BYDAY=([A-Z,]+)/);
        if (bm) cur.byday = bm[1].split(',').map(d => mapByDay[d.slice(-2)]).filter(v => v != null);
      }
    }
    return out;
  },

  async handleImageFile(file) {
    const reader = new FileReader();
    reader.onload = async () => {
      this.previewImageUrl = reader.result;
      this.showPreviewImg = true;
      this.statusMsg = 'Scanning schedule photo...';
      this.render();

      // Attempt optional on-device OCR if online & Tesseract CDN reachable, with clean offline fallback
      if (navigator.onLine) {
        try {
          if (!window.Tesseract) {
            await new Promise((res, rej) => {
              const s = document.createElement('script');
              s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
              s.onload = res; s.onerror = rej;
              setTimeout(() => rej(new Error('OCR timeout')), 9000);
              document.head.appendChild(s);
            });
          }
          if (window.Tesseract) {
            const result = await window.Tesseract.recognize(this.previewImageUrl, 'eng');
            const extracted = (result?.data?.text || '').trim();
            this.rawText = extracted;
            const found = this.parseScheduleText(extracted);
            if (found.length) {
              this.rows = found;
              this.statusMsg = `Detected ${found.length} class slot${found.length === 1 ? '' : 's'} from photo — review & edit below.`;
            } else {
              this.statusMsg = 'Photo loaded. Auto-OCR found partial text — edit or add your classes below while referencing your photo.';
              if (!this.rows.length) this.addBlankRow();
            }
            this.render();
            return;
          }
        } catch {}
      }

      this.statusMsg = 'Photo pinned for reference (offline mode). Tap + Add Class Row below to enter or adjust classes while viewing your schedule.';
      if (!this.rows.length) this.addBlankRow();
      this.render();
    };
    reader.readAsDataURL(file);
  },

  handleAnyFile(file) {
    if (!file) return;
    if (file.type && file.type.startsWith('image/')) {
      return this.handleImageFile(file);
    }
    const reader = new FileReader();
    reader.onload = () => {
      this.rawText = String(reader.result || '');
      const found = this.parseScheduleText(this.rawText);
      this.rows = found;
      this.statusMsg = found.length
        ? `Parsed ${found.length} class entries from ${file.name} — review and edit below before saving.`
        : `Read ${file.name}, but no time ranges matched automatically. Edit the text or add rows manually.`;
      this.render();
    };
    reader.readAsText(file);
  },

  addBlankRow() {
    this.rows.push({
      id: uid('imp'), include: true, code: '', title: '', days: [1],
      startTime: '09:00', endTime: '10:30', modality: 'onsite', locationOrUrl: ''
    });
  },

  render() {
    const existingCodes = new Set(Store.scoped('courses').map(c => c.code.trim().toUpperCase()));
    const dayLabels = ['Su', 'M', 'Tu', 'W', 'Th', 'F', 'Sa'];
    const selectedCount = this.rows.filter(r => r.include && r.code.trim() && r.days.length).length;
    const totalSlots = this.rows.filter(r => r.include && r.code.trim()).reduce((a, r) => a + r.days.length, 0);

    const el = UI.openSubView(`
      <div class="sub-header">
        <button class="icon-btn" id="btnImpBack" type="button" aria-label="Back">${iconSvg('back', 18)}</button>
        <strong style="font-size:15px">Import Schedule</strong>
        <button class="btn-ghost btn-sm" id="btnImpClear" type="button">Reset</button>
      </div>
      <div class="sub-body">
        <div class="grid-3" style="margin-bottom:10px">
          <label class="import-action-tile">
            <span class="ic" style="color:var(--teal-text)">${iconSvg('camera', 22)}</span>
            <span>Take Photo</span>
            <input type="file" id="impCamera" accept="image/*" capture="environment" hidden />
          </label>
          <label class="import-action-tile">
            <span class="ic" style="color:var(--cyan)">${iconSvg('image', 22)}</span>
            <span>Photo / File</span>
            <input type="file" id="impFile" accept="image/*,.ics,.csv,.txt" hidden />
          </label>
          <button class="import-action-tile" id="btnImpAddManual" type="button">
            <span class="ic" style="color:var(--orange)">${iconSvg('plus', 22)}</span>
            <span>Add Row</span>
          </button>
        </div>

        ${this.previewImageUrl ? `
          <div class="card" style="padding:10px 12px">
            <div class="row-between">
              <strong style="font-size:12.5px">Schedule Photo Reference</strong>
              <button class="muted-xs" id="btnTogPrevImg" type="button">${this.showPreviewImg ? 'Collapse' : 'Show Photo'}</button>
            </div>
            ${this.showPreviewImg ? `<img class="import-preview-img" src="${this.previewImageUrl}" alt="Uploaded schedule" />` : ''}
          </div>
        ` : ''}

        <div class="card" style="padding:12px">
          <div class="row-between" style="margin-bottom:6px">
            <strong style="font-size:13px">Paste COR / Timetable Text</strong>
            <span class="muted-xs">MWF, TTh, .ics, CSV</span>
          </div>
          <textarea class="textarea" id="impRawText" rows="3" placeholder="e.g., COMP 201 | Data Structures | MWF 09:00 AM - 10:30 AM | Room E-402">${escHtml(this.rawText)}</textarea>
          <button class="btn-primary btn-sm" id="btnParseSchedTxt" style="width:100%;margin-top:8px" type="button">${iconSvg('paste', 14)} Parse Schedule Text</button>
        </div>

        ${this.statusMsg ? `<div class="card" style="padding:10px 12px;border-color:var(--teal-border);color:var(--teal-text);font-size:12px">${escHtml(this.statusMsg)}</div>` : ''}

        <div class="row-between" style="margin:12px 2px 8px">
          <span class="section-title">Review & Edit Before Saving (${this.rows.length})</span>
          <button class="muted-xs" id="btnImpAddRow2" type="button">+ Add Row</button>
        </div>

        ${this.rows.length ? this.rows.map((r, idx) => {
          const isMatched = r.code.trim() && existingCodes.has(r.code.trim().toUpperCase());
          return `<div class="card" style="padding:12px;margin-bottom:10px;opacity:${r.include ? 1 : 0.48}">
            <div class="row-between" style="margin-bottom:8px">
              <label class="row-gap" style="cursor:pointer">
                <input type="checkbox" data-ri-inc="${idx}" ${r.include ? 'checked' : ''} />
                <strong style="font-size:13px">${escHtml(r.code || `Class #${idx + 1}`)}</strong>
                ${r.code.trim() ? `<span class="badge ${isMatched ? 'teal' : 'cyan'}">${isMatched ? 'Existing Course' : 'New Course'}</span>` : ''}
              </label>
              <button class="icon-btn" data-ri-del="${idx}" type="button" style="width:28px;height:28px;color:var(--red)" aria-label="Remove row">${iconSvg('trash', 13)}</button>
            </div>

            <div class="grid-2" style="margin-bottom:8px">
              <div><label class="muted-xs">Course Code</label><input class="input" data-ri-f="${idx}|code" value="${escHtml(r.code)}" placeholder="COMP 201" style="min-height:36px;margin-top:3px" /></div>
              <div><label class="muted-xs">Course Title</label><input class="input" data-ri-f="${idx}|title" value="${escHtml(r.title)}" placeholder="Data Structures" style="min-height:36px;margin-top:3px" /></div>
            </div>

            <div style="margin-bottom:8px">
              <label class="muted-xs" style="display:block;margin-bottom:4px">Days of Week</label>
              <div class="row-gap" style="flex-wrap:wrap;gap:5px">
                ${dayLabels.map((dl, dIdx) => `<button class="day-chip ${r.days.includes(dIdx) ? 'active' : ''}" data-ri-day="${idx}|${dIdx}" type="button">${dl}</button>`).join('')}
              </div>
            </div>

            <div class="grid-2" style="margin-bottom:8px">
              <div><label class="muted-xs">Start</label><input class="input" type="time" data-ri-f="${idx}|startTime" value="${escHtml(r.startTime)}" style="min-height:36px;margin-top:3px" /></div>
              <div><label class="muted-xs">End</label><input class="input" type="time" data-ri-f="${idx}|endTime" value="${escHtml(r.endTime)}" style="min-height:36px;margin-top:3px" /></div>
            </div>

            <div class="grid-2">
              <div>
                <label class="muted-xs">Modality</label>
                <button class="cselect-trigger" data-ri-mod="${idx}" type="button" style="min-height:36px;margin-top:3px;padding:6px 10px;font-size:12.5px">
                  <span>${r.modality === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 13)}
                </button>
              </div>
              <div><label class="muted-xs">Room / Link</label><input class="input" data-ri-f="${idx}|locationOrUrl" value="${escHtml(r.locationOrUrl)}" placeholder="Room 304 or Meet URL" style="min-height:36px;margin-top:3px" /></div>
            </div>
          </div>`;
        }).join('') : '<div class="card muted">Take a photo of your COR, upload a screenshot / .ics / CSV file, or paste your timetable text above.</div>'}
      </div>
      ${this.rows.length ? `
        <div class="entry-footer">
          <button class="btn-primary" id="btnSaveImportedSched" style="width:100%" type="button" ${selectedCount ? '' : 'disabled'}>
            Save ${totalSlots} Class Slot${totalSlots === 1 ? '' : 's'} to Schedule
          </button>
        </div>
      ` : ''}
    `, () => this.render());

    el.querySelector('#btnImpBack').onclick = () => UI.closeSubView();
    el.querySelector('#btnImpClear').onclick = () => {
      this.previewImageUrl = null; this.rawText = ''; this.rows = []; this.statusMsg = '';
      this.render();
    };
    el.querySelector('#impCamera').onchange = (e) => this.handleAnyFile(e.target.files?.[0]);
    el.querySelector('#impFile').onchange = (e) => this.handleAnyFile(e.target.files?.[0]);
    el.querySelector('#btnImpAddManual').onclick = () => { this.addBlankRow(); this.render(); };
    el.querySelector('#btnImpAddRow2').onclick = () => { this.addBlankRow(); this.render(); };

    const togImg = el.querySelector('#btnTogPrevImg');
    if (togImg) togImg.onclick = () => { this.showPreviewImg = !this.showPreviewImg; this.render(); };

    el.querySelector('#btnParseSchedTxt').onclick = () => {
      this.rawText = el.querySelector('#impRawText').value;
      const found = this.parseScheduleText(this.rawText);
      if (!found.length) {
        this.statusMsg = 'No class time ranges detected (try format like "COMP 201 MWF 9:00AM-10:30AM Room 402").';
      } else {
        this.rows = found;
        this.statusMsg = `Parsed ${found.length} class entry${found.length === 1 ? '' : ' entries'} — edit any field below before saving.`;
      }
      this.render();
    };

    el.querySelectorAll('[data-ri-inc]').forEach(c => {
      c.onchange = () => { this.rows[Number(c.dataset.riInc)].include = c.checked; this.render(); };
    });
    el.querySelectorAll('[data-ri-del]').forEach(b => {
      b.onclick = () => { this.rows.splice(Number(b.dataset.riDel), 1); this.render(); };
    });
    el.querySelectorAll('[data-ri-f]').forEach(inp => {
      inp.oninput = () => {
        const [i, field] = inp.dataset.riF.split('|');
        this.rows[Number(i)][field] = inp.value;
      };
    });
    el.querySelectorAll('[data-ri-day]').forEach(b => {
      b.onclick = () => {
        const [i, d] = b.dataset.riDay.split('|').map(Number);
        const arr = this.rows[i].days;
        if (arr.includes(d)) this.rows[i].days = arr.filter(x => x !== d);
        else this.rows[i].days = [...arr, d].sort((a, b2) => a - b2);
        this.render();
      };
    });
    el.querySelectorAll('[data-ri-mod]').forEach(b => {
      b.onclick = (e) => {
        const i = Number(b.dataset.riMod);
        const cur = this.rows[i].modality;
        UI.openPopover(e.currentTarget, [
          { id: 'onsite', label: 'Onsite', active: cur === 'onsite' },
          { id: 'online', label: 'Online', active: cur === 'online' }
        ], (p) => { this.rows[i].modality = p.id; this.render(); });
      };
    });

    const saveBtn = el.querySelector('#btnSaveImportedSched');
    if (saveBtn) {
      saveBtn.onclick = () => {
        const valid = this.rows.filter(r => r.include && r.code.trim() && r.days.length);
        if (!valid.length) return UI.toast('Add at least one valid course code and day', false);
        let createdSessions = 0;
        let createdCourses = 0;
        Store.mutate(`Imported ${valid.reduce((a, r) => a + r.days.length, 0)} class slots`, 'schedule', (st) => {
          const semId = st.activeSemesterId;
          for (const row of valid) {
            const normCode = row.code.trim();
            let course = st.courses.find(c => c.semesterId === semId && c.code.trim().toUpperCase() === normCode.toUpperCase());
            if (!course) {
              course = {
                id: uid('crs'), semesterId: semId, scope: 'personal',
                code: normCode, title: row.title.trim() || normCode,
                units: 3, professor: '', maxAbsences: 3,
                accentColor: COURSE_COLORS[st.courses.filter(c => c.semesterId === semId).length % COURSE_COLORS.length],
                subjectJoinCode: `SUB-${normCode.replace(/\s+/g, '').toUpperCase().slice(0, 8)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
                grading: { base: 0, targetGrade: 1.50, criteria: [] }, materials: []
              };
              st.courses.push(course);
              createdCourses++;
            }
            for (const d of row.days) {
              st.sessions.push({
                id: uid('ses'), semesterId: semId, courseId: course.id,
                dayOfWeek: d, startTime: row.startTime || '09:00', endTime: row.endTime || '10:30',
                modality: row.modality || 'onsite', locationOrUrl: row.locationOrUrl.trim() || 'TBA'
              });
              createdSessions++;
            }
          }
        });
        this.rows = []; this.rawText = ''; this.previewImageUrl = null; this.statusMsg = '';
        UI.closeSubView();
        UI.switchTab(1, true);
        if (createdCourses > 0) UI.toast(`Saved ${createdSessions} slots (+${createdCourses} new courses)`, true);
      };
    }
  }
};

const ScheduleView = {
  mode: 'month', // Default view is Month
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
      <div class="row-between" style="margin-bottom:10px;gap:6px">
        <div class="seg-bar" style="flex:1">
          <button class="seg-btn ${this.mode === 'day' ? 'active' : ''}" data-smode="day" type="button">Day</button>
          <button class="seg-btn ${this.mode === 'week' ? 'active' : ''}" data-smode="week" type="button">Week</button>
          <button class="seg-btn ${this.mode === 'month' ? 'active' : ''}" data-smode="month" type="button">Month</button>
        </div>
        ${!Store.isReadOnly() ? `
          <button class="btn-ghost btn-sm" id="btnImpSched" type="button" style="min-height:38px;border-radius:11px" title="Import Schedule">${iconSvg('camera', 14)} Import</button>
          <button class="btn-primary btn-sm" id="btnAddSession" type="button" style="min-height:38px;border-radius:11px">${iconSvg('plus', 14)} Class</button>
        ` : ''}
      </div>
      <div id="schedBody"></div>
    `;

    pane.querySelectorAll('[data-smode]').forEach(b => { b.onclick = () => { this.mode = b.dataset.smode; this.render(pane); }; });
    const impBtn = pane.querySelector('#btnImpSched');
    if (impBtn) impBtn.onclick = () => ScheduleImporter.open();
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
      <div class="sched-bar" style="background:${escHtml(c?.accentColor || 'var(--teal-bright)')}"></div>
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
        ${att ? `<div style="margin-top:5px"><span class="badge ${att.status === 'absent' ? 'red' : 'teal'}">${escHtml(att.status)}</span></div>` : ''}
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
    }).join('') || '<div class="card muted">No weekly classes configured yet. Tap Import or + Class to add your timetable.</div>';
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
          ${hasClass ? '<span class="cal-dot" style="background:var(--teal-bright)"></span>' : ''}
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
          <span class="row-gap"><span class="cal-dot" style="background:var(--teal-bright)"></span>Classes</span>
          <span class="row-gap"><span class="cal-dot" style="background:var(--orange)"></span>Deadlines</span>
        </div>
      </div>

      <div class="section-head"><span class="section-title">Agenda · ${DateUtil.shortDay(this.selectedIso)}, ${DateUtil.formatShort(this.selectedIso)}</span></div>
      ${dayClasses.map(o => this.renderSessionCard(o, courseById)).join('')}
      ${dayTasks.map(t => {
        const c = courseById[t.courseId];
        return `<div class="card row-between" style="padding:10px 12px;margin-bottom:8px">
          <div style="min-width:0"><strong class="truncate" style="font-size:13px">${escHtml(t.title)}</strong><div class="muted-xs">${escHtml(c?.code || 'General')} · ${escHtml(t.activityType || 'Task')}</div></div>
          <span class="badge ${t.completed ? 'teal' : 'amber'}">${t.completed ? 'Done' : 'Due'}</span>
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
          ${['present','late','excused','absent'].map(st => `<button class="btn-ghost btn-sm" data-att="${st}" type="button" style="${att?.status === st ? 'border-color:var(--teal-bright);color:var(--teal-text)' : ''}">${st.toUpperCase()}</button>`).join('')}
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
    if (!courses.length) return UI.toast('Add a course first or use Import Schedule', false);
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
Modules.openImportSchedule = () => ScheduleImporter.open();
