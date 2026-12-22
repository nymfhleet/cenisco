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

// Table-Aware COR / OCR / ICS Schedule Importer v2 with Multi-Slot Courses & Optional Rooms
const ScheduleImporter = {
  previewImageUrl: null,
  showPreviewImg: true,
  statusMsg: '',
  rawText: '',
  rows: [], // each row = { id, include, code, title, units, professor, slots: [{ days:[], startTime, endTime, modality, locationOrUrl }] }

  open() {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    UI.setDrawer(false);
    this.statusMsg = '';
    this.render();
  },

  normalizeOcrTime(text) {
    return String(text || '').replace(/[0-9OoLlIS]{1,2}[:.;][0-9OoLlIS]{2}\s*(?:AM|PM)/gi, (tok) => {
      const head = tok.slice(0, -2)
        .replace(/[Oo]/g, '0')
        .replace(/[LlI]/g, '1')
        .replace(/S/g, '5')
        .replace(/[.;]/g, ':');
      return head + tok.slice(-2).toUpperCase();
    });
  },

  splitGluedCodeOcr(tok) {
    const m = String(tok || '').trim().match(/^(COMP|GEED|INTE|MATH|IT|CS|ENG|PHYS|CHEM|HIST|NSTP|PATHFIT|PE)([0-9OoLlIS]{1,5})$/i);
    if (!m) return null;
    const num = m[2].toUpperCase().replace(/O/g, '0').replace(/[LI]/g, '1').replace(/S/g, '5');
    return `${m[1].toUpperCase()} ${num}`;
  },

  parseDaySingle(tok) {
    const u = String(tok || '').trim().toUpperCase();
    const map = { SU: 0, SUN: 0, SUNDAY: 0, M: 1, MON: 1, MONDAY: 1, T: 2, TU: 2, TUE: 2, TUES: 2, TUESDAY: 2, W: 3, WED: 3, WEDNESDAY: 3, TH: 4, THU: 4, THUR: 4, THURS: 4, THURSDAY: 4, H: 4, F: 5, FRI: 5, FRIDAY: 5, S: 6, SA: 6, SAT: 6, SATURDAY: 6 };
    return Object.prototype.hasOwnProperty.call(map, u) ? map[u] : null;
  },

  parseCompactDays(str) {
    const out = [];
    const s = String(str || '').trim();
    if (!s) return out;
    // Slash-delimited list preserves order & duplicates (e.g., F/F/S -> [5, 5, 6] for 1-to-1 time pairing!)
    if (s.includes('/')) {
      for (const part of s.split('/')) {
        const d = this.parseDaySingle(part);
        if (d !== null) out.push(d);
      }
      if (out.length) return out;
    }
    const single = this.parseDaySingle(s);
    if (single !== null) return [single];

    const compact = s.replace(/[\s,&-]+/g, '').toUpperCase();
    if (/^[MTWFSUH]+$/.test(compact) && compact.length <= 8) {
      let i = 0;
      while (i < compact.length) {
        const two = compact.slice(i, i + 2);
        if (two === 'TH') { out.push(4); i += 2; continue; }
        if (two === 'SU') { out.push(0); i += 2; continue; }
        if (two === 'SA') { out.push(6); i += 2; continue; }
        if (two === 'TU') { out.push(2); i += 2; continue; }
        const ch = compact[i];
        if (ch === 'M') out.push(1);
        else if (ch === 'T') out.push(2);
        else if (ch === 'W') out.push(3);
        else if (ch === 'H') out.push(4);
        else if (ch === 'F') out.push(5);
        else if (ch === 'S') out.push(6);
        i++;
      }
    }
    return out;
  },

  parseTime24(rawStr, fallbackAmPm = null) {
    if (!rawStr) return '';
    const s = String(rawStr).trim().toUpperCase().replace(/[.;]/g, ':');
    const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/);
    if (!m) return '';
    let h = Number(m[1]);
    const mm = Number(m[2] || 0);
    const ap = m[3] || fallbackAmPm;
    if (ap === 'PM' && h < 12) h += 12;
    else if (ap === 'AM' && h === 12) h = 0;
    else if (!ap && h >= 1 && h <= 6) h += 12;
    if (h > 23 || mm > 59) return '';
    return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  },

  parseScheduleText(text) {
    let raw = String(text || '').trim();
    if (!raw) return [];
    if (raw.includes('BEGIN:VCALENDAR')) return this.parseIcsSchedule(raw);

    raw = this.normalizeOcrTime(raw);
    // Rejoin wrapped time ranges across line breaks (e.g., "10:30AM-\n12:30PM")
    raw = raw.replace(/(\d{1,2}:\d{2}\s*(?:AM|PM)?\s*[-–—])\s*\r?\n\s*(\d{1,2}:\d{2})/gi, '$1$2');
    // Rejoin wrapped section markers (e.g., "2-\nBSIT 2-2-")
    raw = raw.replace(/(\b\d\s*[-–])\s*\r?\n\s*([A-Z]{2,6}\s*\d)/gi, '$1 $2');

    const rawLines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const filtered = rawLines.filter(l => !(
      /^(?:#\s*)?(?:subject|code|description|lec|lab|unit|schedule|section|total|enrolled)\b/i.test(l) &&
      !/\d{1,2}:\d{2}/.test(l)
    ));

    // Group into logical course records (handles multi-line descriptions & Faculty: sub-rows)
    const records = [];
    let cur = null;
    const rowStartRe = /^(?:\d{1,2}\s+)?([A-Za-z]{2,8}(?:\s+[0-9OoLlIS]{1,5}[A-Za-z]?|[0-9OoLlIS]{2,5}))\b/;

    for (const l of filtered) {
      if (/^Faculty\s*:/i.test(l)) {
        const fac = l.replace(/^Faculty\s*:\s*/i, '').trim();
        if (cur && fac) cur.professor = fac;
        continue;
      }
      const m = l.match(rowStartRe);
      let isNewRow = false;
      if (m) {
        const hasRowIdx = /^\d{1,2}\s+/.test(l);
        const cand = m[1];
        if (hasRowIdx || /^[A-Z]{2,8}[\s-]?\d{1,5}[A-Z]?$/.test(cand) || this.splitGluedCodeOcr(cand)) {
          isNewRow = true;
        }
      }
      if (isNewRow) {
        if (cur) records.push(cur);
        cur = { raw: l, professor: '' };
      } else {
        if (cur) cur.raw += ' ' + l;
        else cur = { raw: l, professor: '' };
      }
    }
    if (cur) records.push(cur);

    // Strict time atom: requires :MM or AM/PM so section numbers like "2-2" NEVER match as times
    const tAtom = '(?:\\d{1,2}:\\d{2}\\s*(?:AM|PM)?|\\d{1,2}\\s*(?:AM|PM))';
    const timeRangeRe = new RegExp(`(${tAtom})\\s*(?:-|–|—|\\bto\\b)\\s*(${tAtom})`, 'gi');
    const parsed = [];

    for (const rec of records) {
      const lineNoIdx = rec.raw.replace(/^\d{1,2}\s+/, '').trim();
      const firstTok = (lineNoIdx.split(/\s+/)[0] || '');
      let code = this.splitGluedCodeOcr(firstTok);
      let rest = lineNoIdx;
      if (code) {
        rest = lineNoIdx.slice(firstTok.length).trim();
      } else {
        const cm = lineNoIdx.match(/^([A-Za-z]{2,8}[\s-]?\d{1,5}[A-Za-z]?)\b/);
        if (cm) {
          code = cm[1].replace(/\s+/g, ' ').toUpperCase().trim();
          rest = lineNoIdx.slice(cm[0].length).trim();
        } else {
          code = `SUBJ ${parsed.length + 1}`;
        }
      }

      const timeMatches = Array.from(rest.matchAll(timeRangeRe));
      if (!timeMatches.length) continue;

      const beforeTimes = rest.slice(0, timeMatches[0].index);
      const lastTm = timeMatches[timeMatches.length - 1];
      const afterTimes = rest.slice(lastTm.index + lastTm[0].length);

      // Ignore Lec / Lab / Unit numeric columns (e.g. "2.0 3.0 3.0" or OCR "20 30 30") & keep Unit count
      let units = 3;
      const unitMatches = Array.from(beforeTimes.matchAll(/\b(\d\.\d|\d0)\s+(\d\.\d|\d0)\s+(\d\.\d|\d0)\b/g));
      let titlePart = beforeTimes;
      let schedPrefix = beforeTimes;
      if (unitMatches.length) {
        const um = unitMatches[unitMatches.length - 1];
        const rawU = um[3];
        const uVal = (!rawU.includes('.') && rawU.endsWith('0')) ? Number(rawU) / 10 : Number(rawU);
        if (uVal >= 0.5 && uVal <= 9) units = uVal;
        titlePart = beforeTimes.slice(0, um.index).trim();
        schedPrefix = beforeTimes.slice(um.index + um[0].length).trim();
      } else {
        // Fallback: strip trailing day tokens from title
        titlePart = beforeTimes.replace(/\b(?:MWF|TTh|M\/W\/F|M\/W|T\/TH|T\/F|F\/F\/S|M\/TH|MON|TUE|WED|THU|FRI|SAT|SUN)\b.*$/i, '').replace(/[|,\t\-:]+$/g, '').trim();
      }

      // Strip section codes like "2 - BSIT 2-2 -" or "BSIT2-2-" from schedPrefix
      schedPrefix = schedPrefix.replace(/\b\d?\s*[-–]?\s*[A-Z]{2,6}\s*\d\s*[-–]\s*\d[A-Z]?\s*[-–]?\s*/gi, ' ').trim();
      schedPrefix = schedPrefix.replace(/^[\s\-–/|]+|[\s\-–/|]+$/g, '');

      let dayTokens = [];
      const dm = schedPrefix.match(/(?:^|[\s\-–|])((?:SU|SUN|MON|TUE|WED|THU|FRI|SAT|TH|TU|SA|M|T|W|F|S)(?:\s*\/\s*(?:SU|SUN|MON|TUE|WED|THU|FRI|SAT|TH|TU|SA|M|T|W|F|S))*)\s*$/i);
      if (dm) dayTokens = this.parseCompactDays(dm[1]);
      if (!dayTokens.length) {
        const fallbackTok = schedPrefix.split(/[\s,|]+/).reverse().find(t => this.parseCompactDays(t).length);
        if (fallbackTok) dayTokens = this.parseCompactDays(fallbackTok);
      }
      if (!dayTokens.length) dayTokens = [1];

      const timesParsed = timeMatches.map(tm => {
        const eu = tm[2].toUpperCase();
        const eap = eu.includes('PM') ? 'PM' : (eu.includes('AM') ? 'AM' : null);
        const su = tm[1].toUpperCase();
        const sap = su.includes('PM') ? 'PM' : (su.includes('AM') ? 'AM' : eap);
        return {
          startTime: this.parseTime24(tm[1], sap) || '09:00',
          endTime: this.parseTime24(tm[2], eap) || '10:30'
        };
      });

      // Extract Room / Link ONLY if an actual URL or explicit room/building identifier exists (never stray time/slash noise)
      const urlM = afterTimes.match(/https?:\/\/[^\s|]+/i);
      const roomM = afterTimes.match(/(?:(?:room|rm\.?|bldg\.?|lab|hall)\s*[A-Z0-9\-]+|\b[A-Z]{1,3}-\d{3,4}\b)/i);
      const isOnline = Boolean(urlM || /\b(online|zoom|meet|teams|virtual)\b/i.test(afterTimes));
      const loc = urlM ? urlM[0] : (roomM ? roomM[0].trim() : '');
      const modality = isOnline ? 'online' : 'onsite';

      const slots = [];
      if (dayTokens.length === timesParsed.length) {
        // Exact 1-to-1 pairing: e.g., T/F + 2 times, F/F/S + 3 times, M/TH + 2 times
        for (let i = 0; i < timesParsed.length; i++) {
          slots.push({
            id: uid('sl'), days: [dayTokens[i]],
            startTime: timesParsed[i].startTime, endTime: timesParsed[i].endTime,
            modality, locationOrUrl: loc
          });
        }
      } else if (timesParsed.length === 1) {
        slots.push({
          id: uid('sl'), days: Array.from(new Set(dayTokens)).sort((a, b) => a - b),
          startTime: timesParsed[0].startTime, endTime: timesParsed[0].endTime,
          modality, locationOrUrl: loc
        });
      } else {
        for (let i = 0; i < timesParsed.length; i++) {
          const d = dayTokens[i] != null ? dayTokens[i] : dayTokens[dayTokens.length - 1];
          slots.push({
            id: uid('sl'), days: [d],
            startTime: timesParsed[i].startTime, endTime: timesParsed[i].endTime,
            modality, locationOrUrl: loc
          });
        }
      }

      parsed.push({
        id: uid('imp'), include: true, code, title: (titlePart || code).slice(0, 80),
        units, professor: rec.professor || '', slots
      });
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
            id: uid('imp'), include: true, code, title: cur.summary.slice(0, 70), units: 3, professor: '',
            slots: [{ id: uid('sl'), days, startTime: st, endTime: en, modality: isOnline ? 'online' : 'onsite', locationOrUrl: cur.loc || '' }]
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

  // Upscale 2x & boost contrast grayscale on an offscreen canvas for dramatically better table OCR
  preprocessForOcr(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const scale = img.width < 1500 ? 2 : 1;
          const pad = 20;
          const canvas = document.createElement('canvas');
          canvas.width = img.width * scale + pad * 2;
          canvas.height = img.height * scale + pad * 2;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(img, pad, pad, img.width * scale, img.height * scale);

          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const d = imgData.data;
          for (let i = 0; i < d.length; i += 4) {
            const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
            const boosted = lum < 165 ? Math.max(0, (lum - 30) * 0.85) : 255;
            d[i] = d[i + 1] = d[i + 2] = boosted;
          }
          ctx.putImageData(imgData, 0, 0);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  },

  async handleImageFile(file) {
    const reader = new FileReader();
    reader.onload = async () => {
      this.previewImageUrl = reader.result;
      this.showPreviewImg = true;
      this.statusMsg = 'Enhancing table photo & scanning text...';
      this.render();

      if (navigator.onLine) {
        try {
          if (!window.Tesseract) {
            await new Promise((res, rej) => {
              const s = document.createElement('script');
              s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
              s.onload = res; s.onerror = rej;
              setTimeout(() => rej(new Error('OCR timeout')), 10000);
              document.head.appendChild(s);
            });
          }
          if (window.Tesseract) {
            const enhanced = await this.preprocessForOcr(this.previewImageUrl);
            const result = await window.Tesseract.recognize(enhanced, 'eng');
            const extracted = (result?.data?.text || '').trim();
            this.rawText = extracted;
            const found = this.parseScheduleText(extracted);
            if (found.length) {
              this.rows = found;
              this.statusMsg = `Detected ${found.length} course${found.length === 1 ? '' : 's'} — review & edit slots below before saving.`;
            } else {
              this.statusMsg = 'Photo loaded. OCR could not align all columns — edit the extracted text or add rows manually below.';
              if (!this.rows.length) this.addBlankRow();
            }
            this.render();
            return;
          }
        } catch {}
      }

      this.statusMsg = 'Photo pinned for reference (offline mode). Use + Add Row below while viewing your schedule.';
      if (!this.rows.length) this.addBlankRow();
      this.render();
    };
    reader.readAsDataURL(file);
  },

  handleAnyFile(file) {
    if (!file) return;
    if (file.type && file.type.startsWith('image/')) return this.handleImageFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      this.rawText = String(reader.result || '');
      const found = this.parseScheduleText(this.rawText);
      this.rows = found;
      this.statusMsg = found.length
        ? `Parsed ${found.length} course${found.length === 1 ? '' : 's'} from ${file.name} — review and edit below.`
        : `Read ${file.name}, but no time ranges matched automatically. Edit text or add rows manually.`;
      this.render();
    };
    reader.readAsText(file);
  },

  addBlankRow() {
    this.rows.push({
      id: uid('imp'), include: true, code: '', title: '', units: 3, professor: '',
      slots: [{ id: uid('sl'), days: [1], startTime: '09:00', endTime: '10:30', modality: 'onsite', locationOrUrl: '' }]
    });
  },

  render() {
    const existingCodes = new Set(Store.scoped('courses').map(c => c.code.trim().toUpperCase()));
    const dayLabels = ['Su', 'M', 'Tu', 'W', 'Th', 'F', 'Sa'];
    const validRows = this.rows.filter(r => r.include && r.code.trim() && r.slots.some(s => s.days.length));
    const totalSlots = validRows.reduce((a, r) => a + r.slots.reduce((sa, s) => sa + s.days.length, 0), 0);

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
            <span>Add Course</span>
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
            <span class="muted-xs">Tables, T/F, M/TH, .ics</span>
          </div>
          <textarea class="textarea" id="impRawText" rows="3" placeholder="Paste COR table rows or timetable text...">${escHtml(this.rawText)}</textarea>
          <button class="btn-primary btn-sm" id="btnParseSchedTxt" style="width:100%;margin-top:8px" type="button">${iconSvg('paste', 14)} Parse Schedule Text</button>
        </div>

        ${this.statusMsg ? `<div class="card" style="padding:10px 12px;border-color:var(--teal-border);color:var(--teal-text);font-size:12px">${escHtml(this.statusMsg)}</div>` : ''}

        <div class="row-between" style="margin:12px 2px 8px">
          <span class="section-title">Review &amp; Edit Before Saving (${this.rows.length})</span>
          <button class="muted-xs" id="btnImpAddRow2" type="button">+ Add Course</button>
        </div>

        ${this.rows.length ? this.rows.map((r, idx) => {
          const isMatched = r.code.trim() && existingCodes.has(r.code.trim().toUpperCase());
          return `<div class="card" style="padding:12px;margin-bottom:10px;opacity:${r.include ? 1 : 0.48}">
            <div class="row-between" style="margin-bottom:8px">
              <label class="row-gap" style="cursor:pointer">
                <input type="checkbox" data-ri-inc="${idx}" ${r.include ? 'checked' : ''} />
                <strong style="font-size:13px">${escHtml(r.code || `Course #${idx + 1}`)}</strong>
                ${r.code.trim() ? `<span class="badge ${isMatched ? 'teal' : 'cyan'}">${isMatched ? 'Existing' : 'New Course'}</span>` : ''}
              </label>
              <button class="icon-btn" data-ri-del="${idx}" type="button" style="width:28px;height:28px;color:var(--red)" aria-label="Remove">${iconSvg('trash', 13)}</button>
            </div>

            <div class="grid-2" style="margin-bottom:8px">
              <div><label class="muted-xs">Course Code</label><input class="input" data-ri-f="${idx}|code" value="${escHtml(r.code)}" placeholder="COMP 006" style="min-height:36px;margin-top:3px" /></div>
              <div><label class="muted-xs">Units</label><input class="input" type="number" step="0.5" data-ri-f="${idx}|units" value="${escHtml(r.units ?? 3)}" style="min-height:36px;margin-top:3px" /></div>
            </div>
            <div class="grid-2" style="margin-bottom:10px">
              <div><label class="muted-xs">Course Title</label><input class="input" data-ri-f="${idx}|title" value="${escHtml(r.title)}" placeholder="Data Structures" style="min-height:36px;margin-top:3px" /></div>
              <div><label class="muted-xs">Professor (Optional)</label><input class="input" data-ri-f="${idx}|professor" value="${escHtml(r.professor || '')}" placeholder="TBA" style="min-height:36px;margin-top:3px" /></div>
            </div>

            <div class="row-between" style="margin-bottom:6px">
              <span class="muted-xs" style="font-weight:700">TIME SLOTS (${r.slots.length})</span>
              <button class="muted-xs" data-ri-addslot="${idx}" type="button" style="color:var(--teal-text);font-weight:700">+ Add Time Slot</button>
            </div>

            ${r.slots.map((sl, si) => `
              <div class="slot-box">
                <div class="row-between" style="margin-bottom:6px">
                  <div class="row-gap" style="flex-wrap:wrap;gap:4px">
                    ${dayLabels.map((dl, dIdx) => `<button class="day-chip ${sl.days.includes(dIdx) ? 'active' : ''}" data-ri-day="${idx}|${si}|${dIdx}" type="button">${dl}</button>`).join('')}
                  </div>
                  ${r.slots.length > 1 ? `<button class="icon-btn" data-ri-delslot="${idx}|${si}" type="button" style="width:26px;height:26px;color:var(--red)" aria-label="Remove slot">${iconSvg('close', 12)}</button>` : ''}
                </div>
                <div class="grid-2" style="margin-bottom:6px">
                  <div><label class="muted-xs">Start</label><input class="input" type="time" data-ri-sf="${idx}|${si}|startTime" value="${escHtml(sl.startTime)}" style="min-height:34px;margin-top:2px" /></div>
                  <div><label class="muted-xs">End</label><input class="input" type="time" data-ri-sf="${idx}|${si}|endTime" value="${escHtml(sl.endTime)}" style="min-height:34px;margin-top:2px" /></div>
                </div>
                <div class="grid-2">
                  <div>
                    <label class="muted-xs">Modality</label>
                    <button class="cselect-trigger" data-ri-mod="${idx}|${si}" type="button" style="min-height:34px;margin-top:2px;padding:4px 9px;font-size:12px">
                      <span>${sl.modality === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 12)}
                    </button>
                  </div>
                  <div><label class="muted-xs">Room / Link (Optional)</label><input class="input" data-ri-sf="${idx}|${si}|locationOrUrl" value="${escHtml(sl.locationOrUrl || '')}" placeholder="Optional" style="min-height:34px;margin-top:2px" /></div>
                </div>
              </div>
            `).join('')}
          </div>`;
        }).join('') : '<div class="card muted">Optional tool: take a photo of your COR, upload a screenshot / .ics / CSV file, or paste your timetable text above.</div>'}
      </div>
      ${this.rows.length ? `
        <div class="entry-footer">
          <button class="btn-primary" id="btnSaveImportedSched" style="width:100%" type="button" ${totalSlots ? '' : 'disabled'}>
            Save ${totalSlots} Class Slot${totalSlots === 1 ? '' : 's'} to Schedule
          </button>
        </div>
      ` : ''}
    `, () => this.render(), 'import_sched');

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
        this.statusMsg = 'No class time ranges detected. Check that times include AM/PM or HH:MM.';
      } else {
        this.rows = found;
        this.statusMsg = `Parsed ${found.length} course${found.length === 1 ? '' : 's'} — edit any field or slot below before saving.`;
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
        this.rows[Number(i)][field] = field === 'units' ? (Number(inp.value) || 3) : inp.value;
      };
    });
    el.querySelectorAll('[data-ri-addslot]').forEach(b => {
      b.onclick = () => {
        const i = Number(b.dataset.riAddslot);
        this.rows[i].slots.push({ id: uid('sl'), days: [4], startTime: '13:30', endTime: '15:30', modality: 'onsite', locationOrUrl: '' });
        this.render();
      };
    });
    el.querySelectorAll('[data-ri-delslot]').forEach(b => {
      b.onclick = () => {
        const [i, si] = b.dataset.riDelslot.split('|').map(Number);
        this.rows[i].slots.splice(si, 1);
        this.render();
      };
    });
    el.querySelectorAll('[data-ri-day]').forEach(b => {
      b.onclick = () => {
        const [i, si, d] = b.dataset.riDay.split('|').map(Number);
        const arr = this.rows[i].slots[si].days;
        if (arr.includes(d)) this.rows[i].slots[si].days = arr.filter(x => x !== d);
        else this.rows[i].slots[si].days = [...arr, d].sort((a, b2) => a - b2);
        this.render();
      };
    });
    el.querySelectorAll('[data-ri-sf]').forEach(inp => {
      inp.oninput = () => {
        const [i, si, field] = inp.dataset.riSf.split('|');
        this.rows[Number(i)].slots[Number(si)][field] = inp.value;
      };
    });
    el.querySelectorAll('[data-ri-mod]').forEach(b => {
      b.onclick = (e) => {
        const [i, si] = b.dataset.riMod.split('|').map(Number);
        const cur = this.rows[i].slots[si].modality;
        UI.openPopover(e.currentTarget, [
          { id: 'onsite', label: 'Onsite', active: cur === 'onsite' },
          { id: 'online', label: 'Online', active: cur === 'online' }
        ], (p) => { this.rows[i].slots[si].modality = p.id; this.render(); });
      };
    });

    const saveBtn = el.querySelector('#btnSaveImportedSched');
    if (saveBtn) {
      saveBtn.onclick = () => {
        if (!validRows.length) return UI.toast('Add at least one valid course code and day', false);
        let createdSessions = 0;
        let createdCourses = 0;
        Store.mutate(`Imported ${totalSlots} class slot${totalSlots === 1 ? '' : 's'}`, 'schedule', (st) => {
          const semId = st.activeSemesterId;
          for (const row of validRows) {
            const normCode = row.code.trim();
            let course = st.courses.find(c => c.semesterId === semId && c.code.trim().toUpperCase() === normCode.toUpperCase());
            if (!course) {
              course = {
                id: uid('crs'), semesterId: semId, scope: 'personal',
                code: normCode, title: row.title.trim() || normCode,
                units: Number(row.units) || 3, professor: (row.professor || '').trim(), maxAbsences: 3,
                accentColor: COURSE_COLORS[st.courses.filter(c => c.semesterId === semId).length % COURSE_COLORS.length],
                subjectJoinCode: `SUB-${normCode.replace(/\s+/g, '').toUpperCase().slice(0, 8)}-${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
                grading: { base: 0, targetGrade: 1.50, criteria: [] }, materials: []
              };
              st.courses.push(course);
              createdCourses++;
            } else if (row.professor && !course.professor) {
              course.professor = row.professor.trim();
            }
            for (const sl of row.slots) {
              for (const d of sl.days) {
                st.sessions.push({
                  id: uid('ses'), semesterId: semId, courseId: course.id, scope: 'personal',
                  dayOfWeek: d, startTime: sl.startTime || '09:00', endTime: sl.endTime || '10:30',
                  modality: sl.modality || 'onsite', locationOrUrl: (sl.locationOrUrl || '').trim()
                });
                createdSessions++;
              }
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
  mode: 'month',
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
          <button class="btn-primary btn-sm" id="btnAddSession" type="button" style="min-height:38px;border-radius:11px">${iconSvg('plus', 14)} Class</button>
          <button class="icon-btn" id="btnImpSched" type="button" style="width:38px;height:38px;border-radius:11px" title="Import Schedule" aria-label="Import Schedule">${iconSvg('camera', 16)}</button>
        ` : ''}
      </div>
      <div id="schedBody"></div>
    `;

    pane.querySelectorAll('[data-smode]').forEach(b => { b.onclick = () => { this.mode = b.dataset.smode; this.render(pane); }; });
    const addBtn = pane.querySelector('#btnAddSession');
    if (addBtn) addBtn.onclick = () => this.openSessionForm(null);
    const impBtn = pane.querySelector('#btnImpSched');
    if (impBtn) impBtn.onclick = () => ScheduleImporter.open();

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
          <div class="row-gap" style="flex-shrink:0">
            ${occ.localLocked ? `<span class="badge amber" title="Local Override Locked">${iconSvg('lock', 10)}</span>` : ''}
            ${occ.status === 'rescheduled' ? '<span class="badge amber">Rescheduled</span>'
              : isCan ? '<span class="badge red">Cancelled</span>'
              : `<span class="badge">${occ.modality === 'online' ? 'Online' : 'Onsite'}</span>`}
          </div>
        </div>
        <div class="muted-xs ${isCan ? 'strike' : ''}" style="margin-top:4px">
          ${DateUtil.format12h(occ.startTime)} – ${DateUtil.format12h(occ.endTime)}${occ.locationOrUrl ? ` · ${escHtml(occ.locationOrUrl)}` : ''}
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
    }).join('') || '<div class="card muted">No weekly classes configured yet. Tap + Class to add your schedule.</div>';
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

    const body = UI.openSheet(`${course?.code || 'Class'} · ${DateUtil.formatShort(dateIso)}`, `
      <div class="muted" style="margin-bottom:10px">
        ${DateUtil.format12h(ov?.newStartTime || ses.startTime)} – ${DateUtil.format12h(ov?.newEndTime || ses.endTime)}${(ov?.newLocationOrUrl || ses.locationOrUrl) ? ` · ${escHtml(ov?.newLocationOrUrl || ses.locationOrUrl)}` : ` · ${escHtml(ov?.newModality || ses.modality)}`}
      </div>
      ${ses.masterId ? `
        <div class="card" style="padding:9px 11px;margin-bottom:12px;background:var(--elev)">
          <div class="row-between">
            <span class="muted-xs">${ses.localLocked ? 'Unsynced & Locked (local edits kept on sync)' : 'Synced from Section (editing locks locally)'}</span>
            ${ses.localLocked ? `<button class="btn-ghost btn-sm" id="btnResyncSes" type="button" style="min-height:26px;font-size:11px">Re-Sync</button>` : ''}
          </div>
        </div>
      ` : ''}
      <div class="field">
        <label>Attendance (${DateUtil.formatShort(dateIso)})</label>
        <div class="grid-2">
          ${['present','late','excused','absent'].map(st => `<button class="btn-ghost btn-sm" data-att="${st}" type="button" style="${att?.status === st ? 'border-color:var(--teal-bright);color:var(--teal-text)' : ''}">${st.toUpperCase()}</button>`).join('')}
        </div>
      </div>
      <div class="field" style="margin-top:12px">
        <label>Single-Day Override (Keeps Recurring Slot Intact)</label>
        <div class="grid-2">
          <button class="btn-ghost" id="btnTempResched" type="button">${iconSvg('repeat', 14)} Reschedule</button>
          <button class="btn-danger" id="btnMarkCancel" type="button">${iconSvg('slash', 14)} Cancel Class</button>
        </div>
        ${ov ? `<button class="btn-ghost" id="btnRevertOv" style="width:100%;margin-top:8px" type="button">Revert to Regular Schedule</button>` : ''}
      </div>
      <div class="grid-2" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
        <button class="btn-ghost" id="btnEditRecur" type="button">${iconSvg('edit', 14)} Edit Schedule</button>
        <button class="btn-danger" id="btnDelRecur" type="button">${iconSvg('trash', 14)} Delete Slot</button>
      </div>
      ${ses.masterId && !RBAC.can('editCourse', ses.courseId) ? `
        <button class="btn-ghost" id="btnSuggestSched" style="width:100%;margin-top:8px" type="button">${iconSvg('alert', 14)} Suggest Fix to Section Officers</button>
      ` : ''}
    `);

    const rs = body.querySelector('#btnResyncSes');
    if (rs) rs.onclick = () => {
      if (typeof SectionSync !== 'undefined') SectionSync.resyncSingleItem('sessions', ses.id);
      UI.closeSheet();
    };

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
      Store.mutate(ses.masterId ? 'Removed slot locally (locked from sync)' : 'Deleted recurring class slot', 'schedule', (st) => {
        if (ses.masterId && !st.section.deletedMasterIds.sessions.includes(ses.masterId)) {
          st.section.deletedMasterIds.sessions.push(ses.masterId);
        }
        st.sessions = st.sessions.filter(s => s.id !== ses.id);
        st.sessionOverrides = st.sessionOverrides.filter(o => o.sessionId !== ses.id);
      });
      UI.closeSheet();
    };
    const sug = body.querySelector('#btnSuggestSched');
    if (sug) sug.onclick = () => {
      if (Modules.openSuggestCorrection) Modules.openSuggestCorrection('session', ses.id, ses.courseId, `${course?.code || 'Class'} (${DateUtil.formatShort(dateIso)})`);
    };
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
      <div class="field"><label>Room or Online Link (Optional)</label><input class="input" id="ovLoc" value="${escHtml(existingOv?.newLocationOrUrl || ses.locationOrUrl || '')}" /></div>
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

  // Multi-Slot Schedule Editor (supports different times across multiple days on a single course + scroll preservation)
  openSessionForm(existing = null, defaultCourseId = null) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    const courses = Store.scoped('courses');
    if (!courses.length) {
      UI.toast('Add a course first before scheduling classes', false);
      return Modules.openCourseForm && Modules.openCourseForm(null);
    }

    let courseId = existing?.courseId || defaultCourseId || courses[0].id;
    let slots = [];

    if (existing) {
      // Load ALL existing recurring slots for this course so user can edit multiple days/times together!
      const sameCourse = Store.scoped('sessions').filter(s => s.courseId === courseId);
      slots = sameCourse.map(s => ({
        existingId: s.id, masterId: s.masterId || null,
        days: [Number(s.dayOfWeek)], startTime: s.startTime, endTime: s.endTime,
        modality: s.modality || 'onsite', locationOrUrl: s.locationOrUrl || ''
      }));
    } else {
      slots = [{
        existingId: null, masterId: null,
        days: [1], startTime: '09:00', endTime: '10:30',
        modality: 'onsite', locationOrUrl: ''
      }];
    }

    const dayLabels = ['Su', 'M', 'Tu', 'W', 'Th', 'F', 'Sa'];
    const isEditCourseMode = Boolean(existing);

    const drawForm = () => {
      const curCourse = courses.find(c => c.id === courseId) || courses[0];
      const body = UI.openSheet(isEditCourseMode ? `Edit ${curCourse.code} Schedule` : 'Add Class Schedule', `
        <div class="field">
          <label>Course</label>
          <button class="cselect-trigger" id="sfCourse" type="button" ${isEditCourseMode ? 'disabled' : ''}>
            <span class="truncate" id="sfCourseLbl">${escHtml(`${curCourse.code} · ${curCourse.title}`)}</span>
            ${iconSvg('chevronDown', 15)}
          </button>
        </div>

        <div class="row-between" style="margin:6px 2px 8px">
          <span class="section-title">Time Slots (${slots.length})</span>
          <button class="btn-ghost btn-sm" id="btnAddSlot" type="button" style="color:var(--teal-text)">${iconSvg('plus', 13)} Add Time Slot</button>
        </div>

        ${slots.map((sl, si) => `
          <div class="slot-box">
            <div class="row-between" style="margin-bottom:7px">
              <strong style="font-size:12px;color:var(--text-2)">Slot #${si + 1}</strong>
              ${slots.length > 1 ? `<button class="icon-btn" data-sf-delslot="${si}" type="button" style="width:26px;height:26px;color:var(--red)" aria-label="Remove slot">${iconSvg('close', 12)}</button>` : ''}
            </div>
            <div class="row-gap" style="flex-wrap:wrap;gap:5px;margin-bottom:8px">
              ${dayLabels.map((dl, dIdx) => `<button class="day-chip ${sl.days.includes(dIdx) ? 'active' : ''}" data-sf-day="${si}|${dIdx}" type="button">${dl}</button>`).join('')}
            </div>
            <div class="grid-2" style="margin-bottom:8px">
              <div><label class="muted-xs">Start Time</label><input class="input" type="time" data-sf-f="${si}|startTime" value="${escHtml(sl.startTime)}" style="min-height:36px;margin-top:3px" /></div>
              <div><label class="muted-xs">End Time</label><input class="input" type="time" data-sf-f="${si}|endTime" value="${escHtml(sl.endTime)}" style="min-height:36px;margin-top:3px" /></div>
            </div>
            <div class="grid-2">
              <div>
                <label class="muted-xs">Modality</label>
                <button class="cselect-trigger" data-sf-mod="${si}" type="button" style="min-height:36px;margin-top:3px;padding:6px 10px;font-size:12.5px">
                  <span>${sl.modality === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 13)}
                </button>
              </div>
              <div><label class="muted-xs">Room / Link (Optional)</label><input class="input" data-sf-f="${si}|locationOrUrl" value="${escHtml(sl.locationOrUrl || '')}" placeholder="Optional" style="min-height:36px;margin-top:3px" /></div>
            </div>
          </div>
        `).join('')}

        <button class="btn-primary" id="btnSaveMultiSes" style="width:100%;margin-top:6px" type="button">
          ${isEditCourseMode ? 'Save Schedule Changes' : 'Add to Timetable'}
        </button>
      `, 'sched_form');

      if (!isEditCourseMode) {
        body.querySelector('#sfCourse').onclick = (e) => {
          UI.openPopover(e.currentTarget, courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === courseId })), (p) => {
            courseId = p.id; drawForm();
          });
        };
      }
      body.querySelector('#btnAddSlot').onclick = () => {
        slots.push({ existingId: null, masterId: null, days: [4], startTime: '13:30', endTime: '15:30', modality: 'onsite', locationOrUrl: '' });
        drawForm();
      };
      body.querySelectorAll('[data-sf-delslot]').forEach(b => {
        b.onclick = () => { slots.splice(Number(b.dataset.sfDelslot), 1); drawForm(); };
      });
      body.querySelectorAll('[data-sf-day]').forEach(b => {
        b.onclick = () => {
          const [si, d] = b.dataset.sfDay.split('|').map(Number);
          const arr = slots[si].days;
          if (arr.includes(d)) slots[si].days = arr.filter(x => x !== d);
          else slots[si].days = [...arr, d].sort((a, b2) => a - b2);
          drawForm();
        };
      });
      body.querySelectorAll('[data-sf-f]').forEach(inp => {
        inp.oninput = () => {
          const [si, field] = inp.dataset.sfF.split('|');
          slots[Number(si)][field] = inp.value;
        };
      });
      body.querySelectorAll('[data-sf-mod]').forEach(b => {
        b.onclick = (e) => {
          const si = Number(b.dataset.sfMod);
          const cur = slots[si].modality;
          UI.openPopover(e.currentTarget, [
            { id: 'onsite', label: 'Onsite', active: cur === 'onsite' },
            { id: 'online', label: 'Online', active: cur === 'online' }
          ], (p) => { slots[si].modality = p.id; drawForm(); });
        };
      });

      body.querySelector('#btnSaveMultiSes').onclick = () => {
        const validSlots = slots.filter(s => s.days.length > 0);
        if (!validSlots.length) return UI.toast('Select at least one day', false);
        const totalCreated = validSlots.reduce((a, s) => a + s.days.length, 0);

        Store.mutate(isEditCourseMode ? `Updated ${curCourse.code} schedule` : `Added ${totalCreated} class slot${totalCreated === 1 ? '' : 's'}`, 'schedule', (st) => {
          const semId = st.activeSemesterId;
          if (isEditCourseMode) {
            const prevForCourse = st.sessions.filter(s => s.semesterId === semId && s.courseId === courseId);
            const keptMasterIds = new Set(validSlots.map(s => s.masterId).filter(Boolean));
            prevForCourse.forEach(ps => {
              if (ps.masterId && !keptMasterIds.has(ps.masterId) && !st.section.deletedMasterIds.sessions.includes(ps.masterId)) {
                st.section.deletedMasterIds.sessions.push(ps.masterId);
              }
            });
            st.sessions = st.sessions.filter(s => !(s.semesterId === semId && s.courseId === courseId));
          }
          for (const sl of validSlots) {
            sl.days.forEach((d, dIdx) => {
              const keepMaster = dIdx === 0 ? sl.masterId : null;
              st.sessions.push({
                id: (dIdx === 0 && sl.existingId) ? sl.existingId : uid('ses'),
                masterId: keepMaster,
                localLocked: Boolean(keepMaster),
                semesterId: semId, courseId, scope: keepMaster ? 'section' : 'personal',
                dayOfWeek: d, startTime: sl.startTime || '09:00', endTime: sl.endTime || '10:30',
                modality: sl.modality || 'onsite', locationOrUrl: (sl.locationOrUrl || '').trim()
              });
            });
          }
        });
        UI.closeSheet();
      };
    };

    drawForm();
  }
};

Modules.tabs[1] = (pane) => ScheduleView.render(pane);
Modules.openAddSession = (cid) => ScheduleView.openSessionForm(null, cid);
Modules.openImportSchedule = () => ScheduleImporter.open();
