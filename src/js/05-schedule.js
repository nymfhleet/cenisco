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
  },

  // Merge contiguous back-to-back sessions of the same course (or identical meal/free block) where endTime === next.startTime
  mergeAdjacent(list) {
    const sorted = [...(list || [])].sort((a, b) => DateUtil.toMinutes(a.startTime) - DateUtil.toMinutes(b.startTime));
    const merged = [];
    for (const item of sorted) {
      const prev = merged[merged.length - 1];
      const bPrev = prev ? (prev.blockType || 'class') : null;
      const bCur = item.blockType || 'class';
      const sameIdentity = prev && bPrev === bCur && (
        bCur === 'class'
          ? (prev.courseId && prev.courseId === item.courseId)
          : ((prev.customLabel || '').trim().toLowerCase() === (item.customLabel || '').trim().toLowerCase())
      );
      const isBackToBack = prev && DateUtil.toMinutes(prev.endTime) === DateUtil.toMinutes(item.startTime);
      const compatibleStatus = prev && (prev.status || 'regular') !== 'cancelled' && (item.status || 'regular') !== 'cancelled';

      if (sameIdentity && isBackToBack && compatibleStatus) {
        prev.endTime = item.endTime;
        if (!prev.locationOrUrl && item.locationOrUrl) prev.locationOrUrl = item.locationOrUrl;
        if (!prev.mergedIds) prev.mergedIds = [prev.sessionId || prev.id];
        prev.mergedIds.push(item.sessionId || item.id);
      } else {
        merged.push({ ...item });
      }
    }
    return merged;
  },

  blockMeta(occ, courseById) {
    const bType = occ.blockType || 'class';
    if (bType === 'meal') {
      return {
        bType: 'meal',
        title: occ.customLabel || 'Meal Break',
        code: 'Meal',
        color: '#f59e0b',
        sub: occ.locationOrUrl || 'Meal'
      };
    }
    if (bType === 'free') {
      return {
        bType: 'free',
        title: occ.customLabel || 'Free Time',
        code: 'Free Time',
        color: '#71717a',
        sub: occ.locationOrUrl || 'Break'
      };
    }
    const c = courseById[occ.courseId];
    return {
      bType: 'class',
      title: c?.title || c?.code || 'Class',
      code: c?.code || 'Class',
      color: c?.accentColor || '#14b8a6',
      sub: [c?.code, occ.locationOrUrl || (occ.modality === 'online' ? 'Online' : '')].filter(Boolean).join(' · ')
    };
  }
};

// High-Resolution Weekly Timetable Photo Exporter (Landscape 1920x1080 & Portrait 1080x1920)
const TimetableExporter = {
  orientation: 'landscape', // 'landscape' | 'portrait'
  theme: null,              // 'dark' | 'light'
  includeSunday: true,
  lastDataUrl: '',

  open() {
    if (!this.theme) this.theme = AppMeta.theme || 'dark';
    this.renderSheet();
  },

  formatCompact12h(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return hhmm || '';
    const [hStr, mStr] = hhmm.split(':');
    let h = Number(hStr) % 12;
    if (h === 0) h = 12;
    return `${h}:${mStr}`;
  },

  roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  },

  wrapLines(ctx, text, maxW, maxLines = 3) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const cand = cur + ' ' + words[i];
      if (ctx.measureText(cand).width <= maxW) {
        cur = cand;
      } else {
        lines.push(cur);
        cur = words[i];
        if (lines.length === maxLines - 1) {
          const rest = words.slice(i).join(' ');
          let trimmed = rest;
          while (trimmed.length > 3 && ctx.measureText(trimmed + '...').width > maxW) {
            trimmed = trimmed.slice(0, -1);
          }
          lines.push(trimmed === rest ? trimmed : trimmed.trim() + '...');
          return lines;
        }
      }
    }
    lines.push(cur);
    return lines.slice(0, maxLines);
  },

  buildCanvasDataUrl() {
    const isLand = this.orientation === 'landscape';
    const isDark = this.theme === 'dark';

    const pal = isDark ? {
      bg: '#0b0b0c', surface: '#141416', headBg: '#1b1b1f',
      grid: '#26262b', gridStrong: '#3b3b44', text: '#f4f4f5',
      text2: '#b4b4be', text3: '#71717a', cardBg: '#1c1c21',
      noClass: 'rgba(244, 244, 245, 0.14)', accent: '#14b8a6'
    } : {
      bg: '#f4f4f6', surface: '#ffffff', headBg: '#e8eaee',
      grid: '#d4d6dc', gridStrong: '#9ca3af', text: '#111114',
      text2: '#3f3f46', text3: '#71717a', cardBg: '#f3f4f6',
      noClass: 'rgba(17, 17, 20, 0.14)', accent: '#0d9488'
    };

    const sem = Store.activeSemester();
    const sec = Store.state.section;
    const courses = Store.scoped('courses');
    const cMap = Object.fromEntries(courses.map(c => [c.id, c]));
    const sessions = Store.scoped('sessions');

    const dayOrder = this.includeSunday ? [1, 2, 3, 4, 5, 6, 0] : [1, 2, 3, 4, 5, 6];
    const dayLabels = isLand
      ? ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']
      : ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
    const labelsForOrder = dayOrder.map(d => dayLabels[d === 0 ? 6 : d - 1]);

    // Group, sort chronologically & merge contiguous same-course blocks per day column
    const byDay = dayOrder.map(dow =>
      ScheduleEngine.mergeAdjacent(sessions.filter(s => Number(s.dayOfWeek) === dow))
    );
    const maxStack = Math.max(2, ...byDay.map(arr => arr.length));

    // Standard uniform card height & dynamic canvas sizing so everything fits cleanly with zero overlap or wasted space
    const W = isLand ? 1920 : 1080;
    const padX = isLand ? 44 : 30;
    const padTop = isLand ? 36 : 48;
    const padBot = isLand ? 38 : 44;
    const titleH = isLand ? 74 : 92;
    const headH = isLand ? 62 : 68;
    const colPadY = isLand ? 18 : 16;
    const cardGap = isLand ? 14 : 12;
    const cardH = isLand ? 156 : 168;

    const minBodyH = isLand ? 520 : 720;
    const bodyH = Math.max(minBodyH, colPadY * 2 + maxStack * cardH + Math.max(0, maxStack - 1) * cardGap);
    const boardH = headH + bodyH;
    const H = padTop + titleH + boardH + padBot;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // Header Title + Metadata
    ctx.fillStyle = pal.text;
    ctx.font = `800 ${isLand ? 34 : 36}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const titleText = sec?.joined && sec.name ? `${sec.name} · Weekly Schedule` : 'Weekly Class Schedule';
    ctx.fillText(titleText, padX, padTop);

    ctx.fillStyle = pal.text3;
    ctx.font = `600 ${isLand ? 18 : 19}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText(`${sem?.name || 'Current Term'} · Generated by Cenisco`, padX, padTop + (isLand ? 42 : 46));

    const boardX = padX;
    const boardY = padTop + titleH;
    const boardW = W - padX * 2;
    const colW = boardW / dayOrder.length;
    const bodyY = boardY + headH;

    // Outer rounded board
    ctx.save();
    this.roundRectPath(ctx, boardX, boardY, boardW, boardH, 20);
    ctx.fillStyle = pal.surface;
    ctx.fill();
    ctx.clip();

    // Header band
    ctx.fillStyle = pal.headBg;
    ctx.fillRect(boardX, boardY, boardW, headH);

    // Header bottom divider
    ctx.strokeStyle = pal.gridStrong;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(boardX, bodyY);
    ctx.lineTo(boardX + boardW, bodyY);
    ctx.stroke();

    // Day columns — stacked uniform cards from top to bottom
    dayOrder.forEach((dow, idx) => {
      const cx = boardX + idx * colW;
      if (idx > 0) {
        ctx.strokeStyle = pal.grid;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx, boardY);
        ctx.lineTo(cx, boardY + boardH);
        ctx.stroke();
      }

      // Day heading
      ctx.fillStyle = pal.text;
      ctx.font = `800 ${isLand ? 20 : 18}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelsForOrder[idx], cx + colW / 2, boardY + headH / 2);

      const daySessions = byDay[idx];
      if (!daySessions.length) {
        ctx.save();
        ctx.translate(cx + colW / 2, bodyY + bodyH / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = pal.noClass;
        ctx.font = `800 ${isLand ? 44 : 38}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('NO CLASSES', 0, 0);
        ctx.restore();
        return;
      }

      daySessions.forEach((s, slotIdx) => {
        const meta = ScheduleEngine.blockMeta(s, cMap);
        const top = bodyY + colPadY + slotIdx * (cardH + cardGap);
        const bx = cx + (isLand ? 10 : 6);
        const bw = colW - (isLand ? 20 : 12);
        const col = meta.color || pal.accent;

        ctx.save();
        this.roundRectPath(ctx, bx, top, bw, cardH, 14);
        ctx.fillStyle = pal.cardBg;
        ctx.fill();
        if (meta.bType === 'free') ctx.setLineDash([7, 5]);
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();

        // Subtle tint + left accent bar
        ctx.save();
        this.roundRectPath(ctx, bx, top, bw, cardH, 14);
        ctx.clip();
        ctx.fillStyle = col;
        ctx.globalAlpha = meta.bType === 'free' ? (isDark ? 0.08 : 0.06) : (isDark ? 0.14 : 0.10);
        ctx.fillRect(bx, top, bw, cardH);
        ctx.globalAlpha = 1;
        ctx.fillRect(bx, top, 6, cardH);
        ctx.restore();

        const innerW = bw - 18;
        const midX = bx + bw / 2 + 2;
        const timeStr = `${DateUtil.format12h(s.startTime)} - ${DateUtil.format12h(s.endTime)}`;
        const titleStr = meta.title;
        const subStr = meta.sub;

        const timeFontSz = isLand ? 16.5 : 12;
        const titleFontSz = isLand ? 15.5 : 13;
        const subFontSz = isLand ? 13 : 11;

        ctx.font = `600 ${titleFontSz}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
        const titleLines = this.wrapLines(ctx, titleStr, innerW, 2);
        const lineH = titleFontSz * 1.28;
        const contentH = timeFontSz + 14 + titleLines.length * lineH + (subStr ? subFontSz + 8 : 0);
        let ty = top + Math.max(12, (cardH - contentH) / 2);

        ctx.fillStyle = pal.text;
        ctx.font = `800 ${timeFontSz}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(timeStr, midX, ty);
        ty += timeFontSz + 6;

        ctx.fillStyle = col;
        ctx.globalAlpha = 0.75;
        ctx.fillRect(midX - innerW * 0.36, ty, innerW * 0.72, 2.2);
        ctx.globalAlpha = 1;
        ty += 8;

        ctx.fillStyle = pal.text;
        ctx.font = `600 ${titleFontSz}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
        titleLines.forEach(ln => {
          ctx.fillText(ln, midX, ty);
          ty += lineH;
        });

        if (subStr) {
          ctx.fillStyle = pal.text2;
          ctx.font = `600 ${subFontSz}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
          const subTrim = this.wrapLines(ctx, subStr, innerW, 1)[0] || '';
          ctx.fillText(subTrim, midX, ty + 6);
        }
      });
    });

    ctx.restore();

    this.roundRectPath(ctx, boardX, boardY, boardW, boardH, 20);
    ctx.strokeStyle = pal.gridStrong;
    ctx.lineWidth = 2;
    ctx.stroke();

    return canvas.toDataURL('image/png');
  },

  async downloadCurrent() {
    if (!this.lastDataUrl) this.lastDataUrl = this.buildCanvasDataUrl();
    const fileName = `cenisco-timetable-${this.orientation}-${getPhtParts().isoDate}.png`;
    const base64 = this.lastDataUrl.split(',')[1];
    const fsPlugin = window.Capacitor?.Plugins?.Filesystem;
    const sharePlugin = window.Capacitor?.Plugins?.Share;

    if (fsPlugin && base64) {
      try {
        const saved = await fsPlugin.writeFile({
          path: `Cenisco/${fileName}`,
          data: base64,
          directory: 'DOCUMENTS',
          recursive: true
        });
        UI.toast(`Saved to Documents/Cenisco/${fileName}`, false);
        if (sharePlugin && saved?.uri) {
          sharePlugin.share({ title: 'Cenisco Weekly Timetable', url: saved.uri }).catch(() => {});
        }
        return;
      } catch {}
    }

    try {
      const a = document.createElement('a');
      a.href = this.lastDataUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      UI.toast(`Downloaded ${fileName}`, false);
    } catch {
      UI.toast('Could not save image on this browser', false);
    }
  },

  renderSheet() {
    this.lastDataUrl = this.buildCanvasDataUrl();
    const body = UI.openSheet('Export Timetable Photo', `
      <div class="grid-2" style="margin-bottom:8px">
        <div class="seg-bar cols-2">
          <button class="seg-btn ${this.orientation === 'landscape' ? 'active' : ''}" data-tto="landscape" type="button">Landscape</button>
          <button class="seg-btn ${this.orientation === 'portrait' ? 'active' : ''}" data-tto="portrait" type="button">Portrait</button>
        </div>
        <div class="seg-bar cols-2">
          <button class="seg-btn ${this.theme === 'dark' ? 'active' : ''}" data-ttt="dark" type="button">${iconSvg('moon', 12)} Dark</button>
          <button class="seg-btn ${this.theme === 'light' ? 'active' : ''}" data-ttt="light" type="button">${iconSvg('sun', 12)} Light</button>
        </div>
      </div>

      <div class="switch-row" style="padding:6px 2px 8px">
        <div><strong style="font-size:12.5px">Include Sunday Column</strong><div class="muted-xs">${this.orientation === 'landscape' ? 'Landscape HD PNG (Auto-Sized)' : 'Portrait Phone PNG (Auto-Sized)'}</div></div>
        <button class="toggle ${this.includeSunday ? 'on' : ''}" id="togTtSun" type="button"></button>
      </div>

      <img class="tt-preview-img" src="${this.lastDataUrl}" alt="Weekly timetable preview" />

      <button class="btn-primary" id="btnDlTtPhoto" style="width:100%" type="button">${iconSvg('download', 15)} Save / Share ${this.orientation === 'landscape' ? 'Landscape' : 'Portrait'} Photo</button>
    `, 'tt_export');

    body.querySelectorAll('[data-tto]').forEach(b => { b.onclick = () => { this.orientation = b.dataset.tto; this.renderSheet(); }; });
    body.querySelectorAll('[data-ttt]').forEach(b => { b.onclick = () => { this.theme = b.dataset.ttt; this.renderSheet(); }; });
    body.querySelector('#togTtSun').onclick = () => { this.includeSunday = !this.includeSunday; this.renderSheet(); };
    body.querySelector('#btnDlTtPhoto').onclick = () => this.downloadCurrent();
  }
};

// Table-Aware COR / OCR / ICS Schedule Importer v3 (Gridline Cell Isolation + Stroke-Preserving OCR + Hardened Fallback)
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
    const clean = String(tok || '').replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
    const m = clean.match(/^(COMP|GEED|INTE|MATH|IT|CS|ENG|PHYS|CHEM|HIST|NSTP|PATHFIT|PE)([0-9OoLlIS]{1,5})$/i);
    if (!m) return null;
    const num = m[2].toUpperCase().replace(/O/g, '0').replace(/[LI]/g, '1').replace(/S/g, '5');
    return `${m[1].toUpperCase()} ${num}`;
  },

  cleanCourseCode(raw) {
    const cleaned = String(raw || '')
      .replace(/^[\s|[\](){}_•\-–—.]+/, '')
      .replace(/^\d{1,2}\s+/, '')
      .replace(/[|[\](){}]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const glued = this.splitGluedCodeOcr(cleaned);
    if (glued) return glued;
    const m = cleaned.match(/^([A-Za-z]{2,8})[\s-]*([0-9OoLlIS]{1,5}[A-Za-z]?)$/);
    if (!m) return cleaned.toUpperCase();
    const dept = m[1].toUpperCase();
    let num = m[2].toUpperCase().replace(/O/g, '0').replace(/[LI]/g, '1');
    return `${dept} ${num}`;
  },

  parseDaySingle(tok) {
    const u = String(tok || '').replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '').toUpperCase();
    const map = { SU: 0, SUN: 0, SUNDAY: 0, M: 1, MON: 1, MONDAY: 1, T: 2, TU: 2, TUE: 2, TUES: 2, TUESDAY: 2, W: 3, WED: 3, WEDNESDAY: 3, TH: 4, THU: 4, THUR: 4, THURS: 4, THURSDAY: 4, H: 4, F: 5, FRI: 5, FRIDAY: 5, S: 6, SA: 6, SAT: 6, SATURDAY: 6 };
    return Object.prototype.hasOwnProperty.call(map, u) ? map[u] : null;
  },

  parseCompactDays(str) {
    const out = [];
    const s = String(str || '').trim();
    if (!s) return out;
    if (s.includes('/')) {
      for (const part of s.split('/')) {
        const d = this.parseDaySingle(part);
        if (d !== null) out.push(d);
      }
      if (out.length) return out;
    }
    const single = this.parseDaySingle(s);
    if (single !== null) return [single];

    const compact = s.replace(/[\s,&\-–—.]+/g, '').toUpperCase();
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

  // Strict room/link extractor: strips Faculty names first & requires word boundaries so "FERMIN" NEVER matches "rm" -> "RMIN"
  extractRoomOrUrl(text) {
    const clean = String(text || '')
      .replace(/Facu[li1t]+y\s*[:;.]?[\s\S]*$/i, '')
      .replace(/Instructor\s*[:;.]?[\s\S]*$/i, '')
      .trim();
    if (!clean) return { modality: 'onsite', locationOrUrl: '' };
    const urlM = clean.match(/https?:\/\/[^\s|]+/i);
    const isOnline = Boolean(urlM || /\b(?:online|zoom|google\s*meet|ms\s*teams|teams|virtual|synchronous)\b/i.test(clean));
    if (urlM) return { modality: 'online', locationOrUrl: urlM[0] };
    // Require explicit room keyword WITH boundary + space/dot OR classic building-room code with digits (e.g., E-402, S-301, RM 204, LAB 101)
    const roomM = clean.match(/\b(?:room|rm\.?|bldg\.?|building|hall)\s+[A-Z0-9][A-Z0-9\-]{1,10}\b/i)
      || clean.match(/\b(?:lab)\s+[A-Z0-9\-]{1,10}\b/i)
      || clean.match(/\b[A-Z]{1,3}-\d{2,4}[A-Z]?\b/);
    return {
      modality: isOnline ? 'online' : 'onsite',
      locationOrUrl: roomM ? roomM[0].trim() : ''
    };
  },

  // Parses a single schedule cell / string into { slots, professor }
  parseScheduleSegment(schedText, explicitProf = '', explicitRoom = '') {
    let s = this.normalizeOcrTime(String(schedText || ''));
    // Rejoin wrapped time ranges like "10:30AM-\n12:30PM"
    s = s.replace(/(\d{1,2}:\d{2}\s*(?:AM|PM)?\s*[-–—])\s*\r?\n\s*(\d{1,2}:\d{2})/gi, '$1$2');

    // Separate Faculty: ... cleanly before parsing schedule times or rooms
    let professor = String(explicitProf || '').trim();
    const facMatch = s.match(/Facu[li1t]+y\s*[:;.]?\s*([^\r\n]*)/i);
    if (facMatch) {
      if (!professor && facMatch[1].trim()) professor = facMatch[1].trim();
      s = s.slice(0, facMatch.index).trim();
    }

    const tAtom = '(?:\\d{1,2}:\\d{2}\\s*(?:AM|PM)?|\\d{1,2}\\s*(?:AM|PM))';
    const timeRangeRe = new RegExp(`(${tAtom})\\s*(?:-|–|—|\\bto\\b)\\s*(${tAtom})`, 'gi');
    const timeMatches = Array.from(s.matchAll(timeRangeRe));
    if (!timeMatches.length) return { slots: [], professor };

    const beforeTimes = s.slice(0, timeMatches[0].index);
    const lastTm = timeMatches[timeMatches.length - 1];
    const afterTimes = s.slice(lastTm.index + lastTm[0].length);

    // Strip section markers like "2 - BSIT 2-2 -" or "BSIT2-2-" cleanly while preserving single-letter days (-T, -S, -M)
    let dayPart = beforeTimes
      .replace(/\b\d?\s*[-–—]?\s*[A-Z]{2,6}\s*\d\s*[-–—]\s*\d[A-Z]?\b/gi, ' ')
      .replace(/[|[\](){}]+/g, ' ')
      .replace(/^[\s\-–—/,.:]+|[\s\-–—/,.:]+$/g, '')
      .trim();

    // Extract day token(s) at the end of dayPart (handles T, S, M, W, F, TH, T/F, F/F/S, M/TH, MWF, TTh)
    let dayTokens = [];
    const dm = dayPart.match(/(?:^|[\s\-–—,])((?:SU|SUN|MON|TUE|WED|THU|FRI|SAT|TH|TU|SA|M|T|W|F|S)(?:\s*\/\s*(?:SU|SUN|MON|TUE|WED|THU|FRI|SAT|TH|TU|SA|M|T|W|F|S))*)\s*$/i);
    if (dm) {
      dayTokens = this.parseCompactDays(dm[1]);
    }
    if (!dayTokens.length) {
      const toks = dayPart.split(/[\s,\-–—]+/).filter(Boolean).reverse();
      for (const tok of toks) {
        const parsed = this.parseCompactDays(tok);
        if (parsed.length) { dayTokens = parsed; break; }
      }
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

    const roomInfo = explicitRoom
      ? { modality: /https?:\/\/|online|meet|zoom/i.test(explicitRoom) ? 'online' : 'onsite', locationOrUrl: explicitRoom.trim() }
      : this.extractRoomOrUrl(afterTimes);

    const slots = [];
    if (dayTokens.length === timesParsed.length) {
      for (let i = 0; i < timesParsed.length; i++) {
        slots.push({
          id: uid('sl'), days: [dayTokens[i]],
          startTime: timesParsed[i].startTime, endTime: timesParsed[i].endTime,
          modality: roomInfo.modality, locationOrUrl: roomInfo.locationOrUrl
        });
      }
    } else if (timesParsed.length === 1) {
      slots.push({
        id: uid('sl'), days: Array.from(new Set(dayTokens)).sort((a, b) => a - b),
        startTime: timesParsed[0].startTime, endTime: timesParsed[0].endTime,
        modality: roomInfo.modality, locationOrUrl: roomInfo.locationOrUrl
      });
    } else {
      for (let i = 0; i < timesParsed.length; i++) {
        const d = dayTokens[i] != null ? dayTokens[i] : dayTokens[dayTokens.length - 1];
        slots.push({
          id: uid('sl'), days: [d],
          startTime: timesParsed[i].startTime, endTime: timesParsed[i].endTime,
          modality: roomInfo.modality, locationOrUrl: roomInfo.locationOrUrl
        });
      }
    }

    return { slots, professor };
  },

  // Grid-Aware Cell-by-Cell Extractor using detected table H-lines & V-lines + Tesseract word bounding boxes
  parseFromOcrGrid(words, grid) {
    if (!Array.isArray(words) || !words.length || !grid) return [];
    const { hLines, vLines, scale, pad } = grid;
    if (!hLines || hLines.length < 3) return [];

    const numRows = hLines.length - 1;
    const hasCols = vLines && vLines.length >= 4;
    const numCols = hasCols ? (vLines.length - 1) : 1;

    const cells = Array.from({ length: numRows }, () => Array.from({ length: numCols }, () => []));
    const findBand = (val, lines) => {
      for (let i = 0; i < lines.length - 1; i++) {
        if (val >= lines[i] - 3 && val <= lines[i + 1] + 3) return i;
      }
      return -1;
    };

    for (const w of words) {
      const txt = String(w.text || '').trim();
      if (!txt || /^[|[\]_—–\-]+$/.test(txt)) continue;
      const b = w.bbox;
      if (!b) continue;
      const cx = ((b.x0 + b.x1) / 2 - pad) / scale;
      const cy = ((b.y0 + b.y1) / 2 - pad) / scale;
      const r = findBand(cy, hLines);
      if (r < 0) continue;
      const c = hasCols ? findBand(cx, vLines) : 0;
      if (c < 0) continue;
      cells[r][c].push({ text: txt, x: cx, y: cy });
    }

    const joinCell = (arr) => {
      if (!arr || !arr.length) return '';
      // Sort top-to-bottom in line clusters (~10px tolerance), then left-to-right
      const sorted = [...arr].sort((a, b) => (Math.abs(a.y - b.y) > 9 ? a.y - b.y : a.x - b.x));
      const lines = [];
      let curY = sorted[0].y;
      let curLine = [sorted[0].text];
      for (let i = 1; i < sorted.length; i++) {
        if (Math.abs(sorted[i].y - curY) > 9) {
          lines.push(curLine.join(' '));
          curY = sorted[i].y;
          curLine = [sorted[i].text];
        } else {
          curLine.push(sorted[i].text);
        }
      }
      lines.push(curLine.join(' '));
      return lines.join('\n').trim();
    };

    if (!hasCols) {
      // Row-band isolated text parsing (still prevents ALL cross-row merges!)
      const out = [];
      for (let r = 0; r < numRows; r++) {
        const rowStr = joinCell(cells[r][0]);
        if (!rowStr || (/^(?:#\s*)?(?:subject|code|description|lec|lab|unit|schedule)\b/i.test(rowStr) && !/\d{1,2}:\d{2}/.test(rowStr))) continue;
        const parsed = this.parseScheduleText(rowStr);
        out.push(...parsed);
      }
      return out;
    }

    // Detect header row & map semantic column indexes
    let headerRow = -1;
    let colIdx = { code: -1, title: -1, unit: -1, sched: -1, room: -1, prof: -1 };
    for (let r = 0; r < Math.min(2, numRows); r++) {
      const hdrTexts = cells[r].map(c => joinCell(c).toLowerCase());
      const joined = hdrTexts.join(' ');
      if (/(?:code|subject|description|schedule|unit)/.test(joined)) {
        headerRow = r;
        hdrTexts.forEach((ht, ci) => {
          if (colIdx.code < 0 && /(?:code|subj)/.test(ht)) colIdx.code = ci;
          else if (colIdx.title < 0 && /(?:desc|title|course|name)/.test(ht)) colIdx.title = ci;
          else if (colIdx.unit < 0 && /(?:unit|cred)/.test(ht) && !/lec|lab/.test(ht)) colIdx.unit = ci;
          else if (colIdx.sched < 0 && /(?:sched|time|day)/.test(ht)) colIdx.sched = ci;
          else if (colIdx.room < 0 && /(?:room|bldg|loc)/.test(ht)) colIdx.room = ci;
          else if (colIdx.prof < 0 && /(?:facu|prof|inst)/.test(ht)) colIdx.prof = ci;
        });
        break;
      }
    }

    // Sensible defaults for standard 7-column PH COR table (#, Code, Description, Lec, Lab, Unit, Schedule)
    if (colIdx.sched < 0) colIdx.sched = numCols - 1;
    if (colIdx.code < 0) colIdx.code = numCols >= 6 ? 1 : 0;
    if (colIdx.title < 0) colIdx.title = Math.min(colIdx.code + 1, colIdx.sched - 1);
    if (colIdx.unit < 0 && numCols >= 6) colIdx.unit = numCols - 2;

    const out = [];
    for (let r = headerRow + 1; r < numRows; r++) {
      const codeRaw = joinCell(cells[r][colIdx.code]).replace(/\n/g, ' ').trim();
      const titleRaw = joinCell(cells[r][colIdx.title]).replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
      const unitRaw = colIdx.unit >= 0 ? joinCell(cells[r][colIdx.unit]).replace(/\n/g, ' ').trim() : '';
      const schedRaw = joinCell(cells[r][colIdx.sched]);
      const roomRaw = colIdx.room >= 0 ? joinCell(cells[r][colIdx.room]).replace(/\n/g, ' ').trim() : '';
      const profRaw = colIdx.prof >= 0 ? joinCell(cells[r][colIdx.prof]).replace(/\n/g, ' ').trim() : '';

      if (!schedRaw && !codeRaw) continue;
      const seg = this.parseScheduleSegment(schedRaw, profRaw, roomRaw);
      if (!seg.slots.length) continue;

      let units = 3;
      const um = unitRaw.match(/(\d+(?:\.\d+)?)/);
      if (um) {
        let uv = Number(um[1]);
        if (!um[1].includes('.') && uv >= 10 && uv % 10 === 0) uv = uv / 10;
        if (uv >= 0.5 && uv <= 9) units = uv;
      }

      const code = this.cleanCourseCode(codeRaw) || `SUBJ ${out.length + 1}`;
      out.push({
        id: uid('imp'), include: true, code,
        title: (titleRaw || code).slice(0, 90),
        units, professor: seg.professor || '',
        slots: seg.slots
      });
    }
    return out;
  },

  // Hardened Text Parser (for pasted COR text, CSV, or borderless images)
  parseScheduleText(text) {
    let raw = String(text || '').trim();
    if (!raw) return [];
    if (raw.includes('BEGIN:VCALENDAR')) return this.parseIcsSchedule(raw);

    raw = this.normalizeOcrTime(raw);
    raw = raw.replace(/(\d{1,2}:\d{2}\s*(?:AM|PM)?\s*[-–—])\s*\r?\n\s*(\d{1,2}:\d{2})/gi, '$1$2');
    raw = raw.replace(/(\b\d\s*[-–])\s*\r?\n\s*([A-Z]{2,6}\s*\d)/gi, '$1 $2');

    const rawLines = raw.split(/\r?\n/)
      .map(l => l.replace(/^[\s|[\](){}_•\-–—]+/, '').replace(/[|[\]]+$/g, '').trim())
      .filter(Boolean);

    const filtered = rawLines.filter(l => !(
      /^(?:#\s*)?(?:subject|code|description|lec|lab|unit|schedule|section|total|enrolled)\b/i.test(l) &&
      !/\d{1,2}:\d{2}/.test(l)
    ));

    const records = [];
    let cur = null;
    const rowStartRe = /^(?:\d{1,2}[.)]?\s+)?([A-Za-z]{2,8}(?:\s+[0-9OoLlIS]{1,5}[A-Za-z]?|[0-9OoLlIS]{1,5}))\b/;

    for (const l of filtered) {
      if (/^Facu[li1t]+y\s*[:;.]?/i.test(l)) {
        const fac = l.replace(/^Facu[li1t]+y\s*[:;.]?\s*/i, '').trim();
        if (cur && fac) cur.professor = fac;
        continue;
      }
      const m = l.match(rowStartRe);
      let isNewRow = false;
      if (m) {
        const hasRowIdx = /^\d{1,2}[.)]?\s+/.test(l);
        const cand = m[1];
        const isDeptCode = /^[A-Z]{2,8}[\s-]?\d{1,5}[A-Z]?$/.test(cand);
        const isKnownGlued = Boolean(this.splitGluedCodeOcr(cand));
        // Avoid false split on wrapped title tail like "Fitness 3 2.0 0.0 2.0"
        const looksLikeTitleTail = !hasRowIdx && !isDeptCode && !isKnownGlued;
        if (!looksLikeTitleTail && (hasRowIdx || isDeptCode || isKnownGlued)) {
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

    const tAtom = '(?:\\d{1,2}:\\d{2}\\s*(?:AM|PM)?|\\d{1,2}\\s*(?:AM|PM))';
    const timeRangeRe = new RegExp(`(${tAtom})\\s*(?:-|–|—|\\bto\\b)\\s*(${tAtom})`, 'gi');
    const parsed = [];

    for (const rec of records) {
      // Strip inline Faculty: before parsing schedule or room
      let line = rec.raw;
      let prof = rec.professor || '';
      const inlineFac = line.match(/Facu[li1t]+y\s*[:;.]?\s*([^\r\n]*)/i);
      if (inlineFac) {
        if (!prof && inlineFac[1].trim()) prof = inlineFac[1].trim();
        line = line.slice(0, inlineFac.index).trim();
      }

      const lineNoIdx = line.replace(/^\d{1,2}[.)]?\s+/, '').trim();
      const firstTok = (lineNoIdx.split(/\s+/)[0] || '');
      let code = this.splitGluedCodeOcr(firstTok);
      let rest = lineNoIdx;
      if (code) {
        rest = lineNoIdx.slice(firstTok.length).trim();
      } else {
        const cm = lineNoIdx.match(/^([A-Za-z]{2,8}[\s-]?\d{1,5}[A-Za-z]?)\b/);
        if (cm) {
          code = this.cleanCourseCode(cm[1]);
          rest = lineNoIdx.slice(cm[0].length).trim();
        } else {
          code = `SUBJ ${parsed.length + 1}`;
        }
      }

      const timeMatches = Array.from(rest.matchAll(timeRangeRe));
      if (!timeMatches.length) continue;

      const beforeTimes = rest.slice(0, timeMatches[0].index);
      let units = 3;
      const unitMatches = Array.from(beforeTimes.matchAll(/\b(\d\.\d|\d0)\s+(\d\.\d|\d0)\s+(\d\.\d|\d0)\b/g));
      let titlePart = beforeTimes;
      let schedSlice = rest;
      if (unitMatches.length) {
        const um = unitMatches[unitMatches.length - 1];
        const rawU = um[3];
        const uVal = (!rawU.includes('.') && rawU.endsWith('0')) ? Number(rawU) / 10 : Number(rawU);
        if (uVal >= 0.5 && uVal <= 9) units = uVal;
        titlePart = beforeTimes.slice(0, um.index).trim();
        schedSlice = rest.slice(um.index + um[0].length).trim();
      } else {
        titlePart = beforeTimes.replace(/\b(?:MWF|TTh|M\/W\/F|M\/W|T\/TH|T\/F|F\/F\/S|M\/TH|MON|TUE|WED|THU|FRI|SAT|SUN)\b.*$/i, '').replace(/[|,\t\-:]+$/g, '').trim();
      }

      const seg = this.parseScheduleSegment(schedSlice, prof, '');
      if (!seg.slots.length) continue;

      parsed.push({
        id: uid('imp'), include: true, code,
        title: (titlePart || code).slice(0, 90),
        units, professor: seg.professor || prof,
        slots: seg.slots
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

  // Detect horizontal & vertical table gridlines on native pixels, erase them, and smoothly upscale 2.2x for accurate OCR
  preprocessAndDetectTable(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.width, nh = img.height;
          const probe = document.createElement('canvas');
          probe.width = nw; probe.height = nh;
          const pctx = probe.getContext('2d');
          pctx.drawImage(img, 0, 0);
          const pData = pctx.getImageData(0, 0, nw, nh).data;

          // Compute grayscale buffer & check if dark-mode screenshot
          const gray = new Uint8Array(nw * nh);
          let sumLum = 0;
          for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
            const lum = Math.round(0.299 * pData[p] + 0.587 * pData[p + 1] + 0.114 * pData[p + 2]);
            gray[i] = lum;
            sumLum += lum;
          }
          const isDarkImg = (sumLum / gray.length) < 110;
          if (isDarkImg) {
            for (let i = 0; i < gray.length; i++) gray[i] = 255 - gray[i];
          }

          // Detect thin light/medium gray table gridlines (70%+ of row/col within lum 120..242)
          const hRaw = [];
          for (let y = 0; y < nh; y++) {
            let hits = 0;
            const off = y * nw;
            for (let x = 0; x < nw; x++) {
              const v = gray[off + x];
              if (v >= 115 && v <= 243) hits++;
            }
            if (hits / nw >= 0.70) hRaw.push(y);
          }
          const vRaw = [];
          for (let x = 0; x < nw; x++) {
            let hits = 0;
            for (let y = 0; y < nh; y++) {
              const v = gray[y * nw + x];
              if (v >= 115 && v <= 243) hits++;
            }
            if (hits / nh >= 0.70) vRaw.push(x);
          }

          const cluster = (arr, gap = 6) => {
            if (!arr.length) return [];
            const groups = [[arr[0]]];
            for (let i = 1; i < arr.length; i++) {
              if (arr[i] - groups[groups.length - 1][groups[groups.length - 1].length - 1] <= gap) {
                groups[groups.length - 1].push(arr[i]);
              } else {
                groups.push([arr[i]]);
              }
            }
            return groups.map(g => Math.round(g.reduce((a, b) => a + b, 0) / g.length));
          };

          const hLines = cluster(hRaw, 6);
          const vLines = cluster(vRaw, 6);
          if (hLines.length && hLines[0] > 20) hLines.unshift(0);
          if (hLines.length && nh - hLines[hLines.length - 1] > 20) hLines.push(nh - 1);
          if (vLines.length && vLines[0] > 15) vLines.unshift(0);
          if (vLines.length && nw - vLines[vLines.length - 1] > 15) vLines.push(nw - 1);

          // Erase detected gridlines & apply smooth stroke-preserving grayscale contrast onto probe canvas
          const outImg = pctx.createImageData(nw, nh);
          const od = outImg.data;
          for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
            const v = gray[i];
            // Only whiten light background/gridlines (> 218); preserve antialiased text strokes smoothly!
            const stretched = v > 218 ? 255 : Math.max(0, Math.min(255, Math.round((v - 16) * (255 / 202))));
            od[p] = od[p + 1] = od[p + 2] = stretched;
            od[p + 3] = 255;
          }
          pctx.putImageData(outImg, 0, 0);

          // Paint pure white over exact gridlines so Tesseract never sees '|' or '_' characters
          pctx.fillStyle = '#ffffff';
          hRaw.forEach(y => pctx.fillRect(0, Math.max(0, y - 1), nw, 3));
          vRaw.forEach(x => pctx.fillRect(Math.max(0, x - 1), 0, 3, nh));

          // Upscale 2.2x with padding for sharp small-font recognition
          const scale = nw < 1400 ? 2.2 : 1.2;
          const pad = 24;
          const hi = document.createElement('canvas');
          hi.width = Math.round(nw * scale + pad * 2);
          hi.height = Math.round(nh * scale + pad * 2);
          const hctx = hi.getContext('2d');
          hctx.fillStyle = '#ffffff';
          hctx.fillRect(0, 0, hi.width, hi.height);
          hctx.imageSmoothingEnabled = true;
          hctx.imageSmoothingQuality = 'high';
          hctx.drawImage(probe, pad, pad, Math.round(nw * scale), Math.round(nh * scale));

          resolve({
            enhancedUrl: hi.toDataURL('image/png'),
            grid: { hLines, vLines, scale, pad }
          });
        } catch {
          resolve({ enhancedUrl: dataUrl, grid: null });
        }
      };
      img.onerror = () => resolve({ enhancedUrl: dataUrl, grid: null });
      img.src = dataUrl;
    });
  },

  async handleImageFile(file) {
    const reader = new FileReader();
    reader.onload = async () => {
      this.previewImageUrl = reader.result;
      this.showPreviewImg = true;
      this.statusMsg = 'Detecting table grid & scanning text...';
      this.render();

      if (navigator.onLine) {
        try {
          if (!window.Tesseract) {
            await new Promise((res, rej) => {
              const s = document.createElement('script');
              s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
              s.onload = res; s.onerror = rej;
              setTimeout(() => rej(new Error('OCR timeout')), 12000);
              document.head.appendChild(s);
            });
          }
          if (window.Tesseract) {
            const { enhancedUrl, grid } = await this.preprocessAndDetectTable(this.previewImageUrl);
            const result = await window.Tesseract.recognize(enhancedUrl, 'eng');
            const extracted = (result?.data?.text || '').trim();
            this.rawText = extracted;

            // Path A: Exact table-cell extraction using detected gridlines + word bounding boxes
            let found = [];
            let usedGrid = false;
            if (grid && grid.hLines && grid.hLines.length >= 3 && Array.isArray(result?.data?.words) && result.data.words.length) {
              found = this.parseFromOcrGrid(result.data.words, grid);
              if (found.length) usedGrid = true;
            }
            // Path B: Hardened text fallback
            if (!found.length) {
              found = this.parseScheduleText(extracted);
            }

            if (found.length) {
              this.rows = found;
              this.statusMsg = usedGrid
                ? `Table grid detected (${grid.hLines.length - 1} rows) · Extracted ${found.length} courses cleanly — review below.`
                : `Detected ${found.length} course${found.length === 1 ? '' : 's'} — review & edit slots below before saving.`;
            } else {
              this.statusMsg = 'Photo loaded. Auto-OCR found partial text — edit or add rows manually below.';
              if (!this.rows.length) this.addBlankRow();
            }
            this.render();
            return;
          }
        } catch {}
      }

      this.statusMsg = 'Photo pinned for reference (offline mode). Use + Add Course below while viewing your schedule.';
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
                  <div>
                    <label class="muted-xs">Start</label>
                    <button class="picker-trigger" data-ri-tp="${idx}|${si}|startTime" type="button" style="min-height:34px;margin-top:2px">
                      <span>${DateUtil.format12h(sl.startTime)}</span>${iconSvg('clock', 13)}
                    </button>
                  </div>
                  <div>
                    <label class="muted-xs">End</label>
                    <button class="picker-trigger" data-ri-tp="${idx}|${si}|endTime" type="button" style="min-height:34px;margin-top:2px">
                      <span>${DateUtil.format12h(sl.endTime)}</span>${iconSvg('clock', 13)}
                    </button>
                  </div>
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
    el.querySelectorAll('[data-ri-tp]').forEach(b => {
      b.onclick = () => {
        const [i, si, field] = b.dataset.riTp.split('|');
        const slot = this.rows[Number(i)].slots[Number(si)];
        UI.openTimePicker(slot[field], (hhmm) => { slot[field] = hhmm; this.render(); }, { title: field === 'startTime' ? 'Start Time' : 'End Time' });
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
  weekStyle: 'list', // 'list' | 'grid' (visual timetable board)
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
    const meta = ScheduleEngine.blockMeta(occ, courseById);
    const isCan = occ.status === 'cancelled';
    const att = meta.bType === 'class' ? Store.scoped('attendance').find(a => a.courseId === occ.courseId && a.sessionDate === occ.date) : null;
    const headTxt = meta.bType === 'class' ? `${meta.code} · ${meta.title}` : meta.title;
    const typeBadge = occ.status === 'rescheduled' ? '<span class="badge amber">Rescheduled</span>'
      : isCan ? '<span class="badge red">Cancelled</span>'
      : meta.bType === 'meal' ? `<span class="badge amber">${iconSvg('utensils', 10)} Meal</span>`
      : meta.bType === 'free' ? `<span class="badge">${iconSvg('coffee', 10)} Free</span>`
      : `<span class="badge">${occ.modality === 'online' ? 'Online' : 'Onsite'}</span>`;

    return `<button class="sched-card ${isCan ? 'is-cancelled' : ''}" data-occ="${occ.sessionId}|${occ.date}|${occ.originalDate || occ.date}" type="button">
      <div class="sched-bar" style="background:${escHtml(meta.color)}"></div>
      <div style="flex:1;min-width:0">
        <div class="row-between">
          <strong class="truncate ${isCan ? 'strike' : ''}">${escHtml(headTxt)}</strong>
          <div class="row-gap" style="flex-shrink:0">
            ${occ.localLocked ? `<span class="badge amber" title="Local Override Locked">${iconSvg('lock', 10)}</span>` : ''}
            ${typeBadge}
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
    const list = ScheduleEngine.mergeAdjacent(ScheduleEngine.getDaySchedule(this.selectedIso, semId));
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
    const hasAny = Store.scoped('sessions').length > 0;

    let contentHtml = '';
    if (!hasAny) {
      contentHtml = '<div class="card muted">No weekly classes configured yet. Tap + Class to add your schedule.</div>';
    } else if (this.weekStyle === 'list') {
      contentHtml = days.map(iso => {
        const occs = ScheduleEngine.mergeAdjacent(ScheduleEngine.getDaySchedule(iso, semId));
        if (!occs.length) return '';
        return `<div class="section-head"><span class="section-title">${DateUtil.shortDay(iso)} · ${DateUtil.formatShort(iso)}</span></div>` +
          occs.map(o => this.renderSessionCard(o, courseById)).join('');
      }).join('') || '<div class="card muted">No classes this week.</div>';
    } else {
      // Visual Timetable Grid — Stacked Uniform Box Frames + AM/PM + Contiguous Auto-Merge
      const dayHeaders = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
      const colHtml = days.map((iso) => {
        const occs = ScheduleEngine.mergeAdjacent(
          ScheduleEngine.getDaySchedule(iso, semId).filter(o => o.status !== 'cancelled')
        );
        if (!occs.length) {
          return `<div class="tt-day-col"><div class="tt-no-class"><span>NO CLASSES</span></div></div>`;
        }
        const blocks = occs.map(occ => {
          const meta = ScheduleEngine.blockMeta(occ, courseById);
          const col = meta.color;
          const timeLbl = `${DateUtil.format12h(occ.startTime)} - ${DateUtil.format12h(occ.endTime)}`;
          const clsExtra = meta.bType === 'free' ? 'is-free' : meta.bType === 'meal' ? 'is-meal' : '';
          return `<button class="tt-block ${clsExtra}" data-occ="${occ.sessionId}|${occ.date}|${occ.originalDate || occ.date}" type="button" style="border-left:3.5px solid ${escHtml(col)};border-color:${escHtml(col)}">
            <div class="tt-block-time" style="font-size:9.2px">${escHtml(timeLbl)}</div>
            <div class="tt-block-div" style="background:${escHtml(col)}"></div>
            <div class="tt-block-title">${escHtml(meta.title)}</div>
            ${meta.sub ? `<div class="tt-block-sub">${escHtml(meta.sub)}</div>` : ''}
          </button>`;
        }).join('');
        return `<div class="tt-day-col">${blocks}</div>`;
      }).join('');

      contentHtml = `
        <div class="tt-scroll" data-hscroll="1">
          <div class="tt-board">
            <div class="tt-head-row">
              ${dayHeaders.map(d => `<div class="tt-head-cell">${d}</div>`).join('')}
            </div>
            <div class="tt-body-grid">
              ${colHtml}
            </div>
          </div>
        </div>
        <div class="muted-xs" style="text-align:center;margin-top:7px">Scroll horizontally to view all days · Tap any block to edit</div>
      `;
    }

    el.innerHTML = `
      <div class="row-between" style="margin-bottom:10px;gap:8px">
        <div class="seg-bar cols-2" style="flex:1">
          <button class="seg-btn ${this.weekStyle === 'list' ? 'active' : ''}" data-wstyle="list" type="button" style="display:inline-flex;align-items:center;justify-content:center;gap:5px">${iconSvg('list', 13)} List</button>
          <button class="seg-btn ${this.weekStyle === 'grid' ? 'active' : ''}" data-wstyle="grid" type="button" style="display:inline-flex;align-items:center;justify-content:center;gap:5px">${iconSvg('grid', 13)} Timetable</button>
        </div>
        ${hasAny ? `<button class="btn-ghost btn-sm" id="btnExportTt" type="button" style="min-height:38px;border-radius:11px">${iconSvg('download', 14)} Photo</button>` : ''}
      </div>
      ${contentHtml}
    `;

    el.querySelectorAll('[data-wstyle]').forEach(b => { b.onclick = () => { this.weekStyle = b.dataset.wstyle; UI.renderTab(1); }; });
    const expBtn = el.querySelector('#btnExportTt');
    if (expBtn) expBtn.onclick = () => TimetableExporter.open();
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
    const bType = ses.blockType || 'class';
    const isCourse = bType === 'class';
    const course = isCourse ? Store.state.courses.find(c => c.id === ses.courseId) : null;
    const ov = Store.state.sessionOverrides.find(o => o.sessionId === sessionId && o.originalDate === originalDateIso);
    const att = isCourse ? Store.state.attendance.find(a => a.courseId === ses.courseId && a.sessionDate === dateIso) : null;
    const sheetTitle = isCourse
      ? `${course?.code || 'Class'} · ${DateUtil.formatShort(dateIso)}`
      : `${ses.customLabel || (bType === 'meal' ? 'Meal Break' : 'Free Time')} · ${DateUtil.formatShort(dateIso)}`;

    const body = UI.openSheet(sheetTitle, `
      <div class="muted" style="margin-bottom:10px">
        ${DateUtil.format12h(ov?.newStartTime || ses.startTime)} – ${DateUtil.format12h(ov?.newEndTime || ses.endTime)}${(ov?.newLocationOrUrl || ses.locationOrUrl) ? ` · ${escHtml(ov?.newLocationOrUrl || ses.locationOrUrl)}` : (isCourse ? ` · ${escHtml(ov?.newModality || ses.modality)}` : '')}
      </div>

      ${ses.masterId ? `
        <div class="card" style="padding:8px 11px;margin-bottom:10px;background:var(--elev)">
          <div class="row-between">
            <span class="muted-xs">${ses.localLocked ? 'Unsynced & Locked (local edits kept)' : 'Synced from Section (editing locks locally)'}</span>
            ${ses.localLocked ? `<button class="btn-ghost btn-sm" id="btnResyncSes" type="button" style="min-height:26px;font-size:11px">Re-Sync</button>` : ''}
          </div>
        </div>
      ` : ''}

      ${isCourse && course && !Store.isReadOnly() ? `
        <div class="field" style="margin-bottom:10px">
          <label>Quick Course Actions</label>
          <div class="grid-2">
            <button class="btn-primary btn-sm" id="btnSesNewTask" type="button" style="min-height:36px;border-radius:10px">${iconSvg('plus', 13)} New Task</button>
            <button class="btn-ghost btn-sm" id="btnSesInputScore" type="button" style="min-height:36px;border-radius:10px;border-color:var(--teal-border);color:var(--teal-text)">${iconSvg('award', 13)} Input Score</button>
          </div>
        </div>
      ` : ''}

      ${isCourse ? `
        <div class="field" style="margin-bottom:10px">
          <label>Attendance (${DateUtil.formatShort(dateIso)})</label>
          <div class="sheet-action-grid-4">
            ${[['present','Present'],['late','Late'],['excused','Excused'],['absent','Absent']].map(([st, lbl]) => `<button class="btn-ghost btn-sm" data-att="${st}" type="button" style="min-height:32px;padding:0 4px;font-size:11px;${att?.status === st ? 'border-color:var(--teal-bright);color:var(--teal-text);background:var(--teal-soft)' : ''}">${lbl}</button>`).join('')}
          </div>
        </div>
      ` : ''}

      <div class="field" style="margin-bottom:10px">
        <label>Single-Day Override</label>
        <div class="grid-2">
          <button class="btn-ghost btn-sm" id="btnTempResched" type="button" style="min-height:35px">${iconSvg('repeat', 13)} Reschedule</button>
          <button class="btn-danger btn-sm" id="btnMarkCancel" type="button" style="min-height:35px">${iconSvg('slash', 13)} Cancel Today</button>
        </div>
        ${ov ? `<button class="btn-ghost btn-sm" id="btnRevertOv" style="width:100%;margin-top:6px;min-height:33px" type="button">Revert to Regular Schedule</button>` : ''}
      </div>

      <div class="grid-2" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
        <button class="btn-ghost btn-sm" id="btnEditRecur" type="button" style="min-height:35px">${iconSvg('edit', 13)} Edit Schedule</button>
        <button class="btn-danger btn-sm" id="btnDelRecur" type="button" style="min-height:35px">${iconSvg('trash', 13)} Delete Slot</button>
      </div>
      ${isCourse && ses.masterId && !RBAC.can('editCourse', ses.courseId) ? `
        <button class="btn-ghost btn-sm" id="btnSuggestSched" style="width:100%;margin-top:8px;min-height:34px" type="button">${iconSvg('alert', 13)} Suggest Fix to Section Officers</button>
      ` : ''}
    `);

    const rs = body.querySelector('#btnResyncSes');
    if (rs) rs.onclick = () => {
      if (typeof SectionSync !== 'undefined') SectionSync.resyncSingleItem('sessions', ses.id);
      UI.closeSheet();
    };

    const btnNT = body.querySelector('#btnSesNewTask');
    if (btnNT && course) btnNT.onclick = () => { UI.closeSheet(); Modules.openTaskForm && Modules.openTaskForm(null, course.id); };
    const btnIS = body.querySelector('#btnSesInputScore');
    if (btnIS && course) btnIS.onclick = () => { UI.closeSheet(); Modules.openQuickGrade && Modules.openQuickGrade(null, course.id); };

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
      Store.mutate(`Cancelled ${isCourse ? (course?.code || 'class') : (ses.customLabel || 'block')} on ${DateUtil.formatShort(originalDateIso)}`, 'schedule', (st) => {
        st.sessionOverrides = st.sessionOverrides.filter(o => !(o.sessionId === ses.id && o.originalDate === originalDateIso));
        st.sessionOverrides.push({ id: uid('ov'), semesterId: st.activeSemesterId, sessionId: ses.id, originalDate: originalDateIso, overrideType: 'cancelled', reason: 'Cancelled for this date' });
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
      Store.mutate(ses.masterId ? 'Removed slot locally (locked from sync)' : 'Deleted schedule slot', 'schedule', (st) => {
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
    let ovDate = existingOv?.newDate || originalDateIso;
    let ovStart = existingOv?.newStartTime || ses.startTime || '09:00';
    let ovEnd = existingOv?.newEndTime || ses.endTime || '10:30';
    const body = UI.openSheet('Temporary Reschedule', `
      <div class="field">
        <label>New Date</label>
        <button class="picker-trigger" id="ovDateBtn" type="button">
          <span id="ovDateLbl">${DateUtil.shortDay(ovDate)}, ${DateUtil.formatShort(ovDate)}</span>${iconSvg('calendar', 14)}
        </button>
      </div>
      <div class="grid-2">
        <div class="field">
          <label>Start</label>
          <button class="picker-trigger" id="ovStartBtn" type="button">
            <span id="ovStartLbl">${DateUtil.format12h(ovStart)}</span>${iconSvg('clock', 14)}
          </button>
        </div>
        <div class="field">
          <label>End</label>
          <button class="picker-trigger" id="ovEndBtn" type="button">
            <span id="ovEndLbl">${DateUtil.format12h(ovEnd)}</span>${iconSvg('clock', 14)}
          </button>
        </div>
      </div>
      <div class="field"><label>Modality</label><button class="cselect-trigger" id="ovModBtn" type="button"><span id="ovModLbl">${mod === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 15)}</button></div>
      <div class="field"><label>Room or Online Link (Optional)</label><input class="input" id="ovLoc" value="${escHtml(existingOv?.newLocationOrUrl || ses.locationOrUrl || '')}" /></div>
      <div class="field"><label>Reason (Optional)</label><input class="input" id="ovReason" value="${escHtml(existingOv?.reason || '')}" placeholder="e.g., Prof moved to Google Meet" /></div>
      <button class="btn-primary" id="btnSaveOv" style="width:100%" type="button">Save Temporary Reschedule</button>
    `);
    body.querySelector('#ovDateBtn').onclick = () => {
      UI.openDatePicker(ovDate, (iso) => {
        if (!iso) return;
        ovDate = iso;
        body.querySelector('#ovDateLbl').textContent = `${DateUtil.shortDay(ovDate)}, ${DateUtil.formatShort(ovDate)}`;
      }, { title: 'Reschedule Date' });
    };
    body.querySelector('#ovStartBtn').onclick = () => {
      UI.openTimePicker(ovStart, (hhmm) => { ovStart = hhmm; body.querySelector('#ovStartLbl').textContent = DateUtil.format12h(ovStart); }, { title: 'Start Time' });
    };
    body.querySelector('#ovEndBtn').onclick = () => {
      UI.openTimePicker(ovEnd, (hhmm) => { ovEnd = hhmm; body.querySelector('#ovEndLbl').textContent = DateUtil.format12h(ovEnd); }, { title: 'End Time' });
    };
    body.querySelector('#ovModBtn').onclick = (e) => {
      UI.openPopover(e.currentTarget, [{ id: 'onsite', label: 'Onsite', active: mod === 'onsite' }, { id: 'online', label: 'Online', active: mod === 'online' }], (p) => {
        mod = p.id; body.querySelector('#ovModLbl').textContent = p.label;
      });
    };
    body.querySelector('#btnSaveOv').onclick = () => {
      const newDate = ovDate || originalDateIso;
      Store.mutate(`Rescheduled class to ${DateUtil.formatShort(newDate)}`, 'schedule', (st) => {
        st.sessionOverrides = st.sessionOverrides.filter(o => !(o.sessionId === ses.id && o.originalDate === originalDateIso));
        st.sessionOverrides.push({
          id: uid('ov'), semesterId: st.activeSemesterId, sessionId: ses.id, originalDate: originalDateIso,
          overrideType: 'rescheduled', newDate, newStartTime: ovStart,
          newEndTime: ovEnd, newModality: mod,
          newLocationOrUrl: body.querySelector('#ovLoc').value.trim(), reason: body.querySelector('#ovReason').value.trim()
        });
      });
      UI.closeSheet();
    };
  },

  openSessionForm(existing = null, defaultCourseId = null) {
    if (Store.isReadOnly()) return UI.toast('Archived term is read-only', false);
    const courses = Store.scoped('courses');
    let blockType = existing?.blockType || (courses.length ? 'class' : 'meal');
    let courseId = existing?.courseId || defaultCourseId || (courses[0]?.id || '');
    let customLabel = existing?.customLabel || (blockType === 'meal' ? 'Lunch Break' : blockType === 'free' ? 'Free Time' : '');
    let slots = [];

    if (existing) {
      if (blockType === 'class') {
        const sameCourse = Store.scoped('sessions').filter(s => (!s.blockType || s.blockType === 'class') && s.courseId === courseId);
        slots = sameCourse.map(s => ({
          existingId: s.id, masterId: s.masterId || null,
          days: [Number(s.dayOfWeek)], startTime: s.startTime, endTime: s.endTime,
          modality: s.modality || 'onsite', locationOrUrl: s.locationOrUrl || ''
        }));
      } else {
        slots = [{
          existingId: existing.id, masterId: null,
          days: [Number(existing.dayOfWeek)], startTime: existing.startTime || '12:00', endTime: existing.endTime || '13:00',
          modality: 'onsite', locationOrUrl: existing.locationOrUrl || ''
        }];
      }
    } else {
      slots = [{
        existingId: null, masterId: null,
        days: [1], startTime: blockType === 'meal' ? '12:00' : '09:00', endTime: blockType === 'meal' ? '13:00' : '10:30',
        modality: 'onsite', locationOrUrl: ''
      }];
    }

    const dayLabels = ['Su', 'M', 'Tu', 'W', 'Th', 'F', 'Sa'];
    const isEditMode = Boolean(existing);

    const drawForm = () => {
      const curCourse = courses.find(c => c.id === courseId) || courses[0];
      const titleStr = isEditMode
        ? (blockType === 'class' ? `Edit ${curCourse?.code || 'Class'} Schedule` : `Edit ${blockType === 'meal' ? 'Meal' : 'Free Time'}`)
        : 'Add Schedule';

      const body = UI.openSheet(titleStr, `
        ${!isEditMode ? `
          <div class="seg-bar" style="margin-bottom:12px">
            <button class="seg-btn ${blockType === 'class' ? 'active' : ''}" data-sfbtype="class" type="button">Class</button>
            <button class="seg-btn ${blockType === 'meal' ? 'active' : ''}" data-sfbtype="meal" type="button">Meal</button>
            <button class="seg-btn ${blockType === 'free' ? 'active' : ''}" data-sfbtype="free" type="button">Free Time</button>
          </div>
        ` : ''}

        ${blockType === 'class' ? (courses.length ? `
          <div class="field">
            <label>Course</label>
            <button class="cselect-trigger" id="sfCourse" type="button" ${isEditMode ? 'disabled' : ''}>
              <span class="truncate" id="sfCourseLbl">${escHtml(`${curCourse.code} · ${curCourse.title}`)}</span>
              ${iconSvg('chevronDown', 15)}
            </button>
          </div>
        ` : `
          <div class="card muted" style="padding:11px;margin-bottom:10px">
            No courses added yet. Add a course first, or switch to <strong>Meal</strong> / <strong>Free Time</strong> above.
            <button class="btn-primary btn-sm" id="sfAddCourseNow" style="width:100%;margin-top:8px" type="button">+ Add Course</button>
          </div>
        `) : `
          <div class="field">
            <label>${blockType === 'meal' ? 'Meal Label' : 'Free Time Label'}</label>
            <input class="input" id="sfCustomLbl" value="${escHtml(customLabel)}" placeholder="${blockType === 'meal' ? 'e.g., Lunch Break, Dinner' : 'e.g., Free Time, Study Break, Rest'}" />
          </div>
        `}

        ${(blockType !== 'class' || courses.length) ? `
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
                <div>
                  <label class="muted-xs">Start Time</label>
                  <button class="picker-trigger" data-sf-tp="${si}|startTime" type="button" style="min-height:36px;margin-top:3px">
                    <span>${DateUtil.format12h(sl.startTime)}</span>${iconSvg('clock', 13)}
                  </button>
                </div>
                <div>
                  <label class="muted-xs">End Time</label>
                  <button class="picker-trigger" data-sf-tp="${si}|endTime" type="button" style="min-height:36px;margin-top:3px">
                    <span>${DateUtil.format12h(sl.endTime)}</span>${iconSvg('clock', 13)}
                  </button>
                </div>
              </div>
              ${blockType === 'class' ? `
                <div class="grid-2">
                  <div>
                    <label class="muted-xs">Modality</label>
                    <button class="cselect-trigger" data-sf-mod="${si}" type="button" style="min-height:36px;margin-top:3px;padding:6px 10px;font-size:12.5px">
                      <span>${sl.modality === 'online' ? 'Online' : 'Onsite'}</span>${iconSvg('chevronDown', 13)}
                    </button>
                  </div>
                  <div><label class="muted-xs">Room / Link (Optional)</label><input class="input" data-sf-f="${si}|locationOrUrl" value="${escHtml(sl.locationOrUrl || '')}" placeholder="Optional" style="min-height:36px;margin-top:3px" /></div>
                </div>
              ` : `
                <div><label class="muted-xs">Place / Note (Optional)</label><input class="input" data-sf-f="${si}|locationOrUrl" value="${escHtml(sl.locationOrUrl || '')}" placeholder="${blockType === 'meal' ? 'e.g., Canteen, Lagoon' : 'e.g., Library, Dorm'}" style="min-height:36px;margin-top:3px" /></div>
              `}
            </div>
          `).join('')}

          <button class="btn-primary" id="btnSaveMultiSes" style="width:100%;margin-top:6px" type="button">
            ${isEditMode ? 'Save Schedule Changes' : 'Add to Timetable'}
          </button>
        ` : ''}
      `, 'sched_form');

      body.querySelectorAll('[data-sfbtype]').forEach(b => {
        b.onclick = () => {
          blockType = b.dataset.sfbtype;
          if (blockType === 'meal' && (!customLabel || customLabel === 'Free Time')) customLabel = 'Lunch Break';
          if (blockType === 'free' && (!customLabel || customLabel === 'Lunch Break')) customLabel = 'Free Time';
          if (blockType === 'meal' && slots.length === 1 && slots[0].startTime === '09:00') {
            slots[0].startTime = '12:00'; slots[0].endTime = '13:00';
          }
          drawForm();
        };
      });

      const addCNow = body.querySelector('#sfAddCourseNow');
      if (addCNow) addCNow.onclick = () => { UI.closeSheet(); Modules.openCourseForm && Modules.openCourseForm(null); };

      const clInp = body.querySelector('#sfCustomLbl');
      if (clInp) clInp.oninput = () => { customLabel = clInp.value; };

      const sfCrs = body.querySelector('#sfCourse');
      if (sfCrs && !isEditMode) {
        sfCrs.onclick = (e) => {
          UI.openPopover(e.currentTarget, courses.map(c => ({ id: c.id, label: `${c.code} · ${c.title}`, active: c.id === courseId })), (p) => {
            courseId = p.id; drawForm();
          });
        };
      }

      const addSlotBtn = body.querySelector('#btnAddSlot');
      if (addSlotBtn) {
        addSlotBtn.onclick = () => {
          slots.push({ existingId: null, masterId: null, days: [4], startTime: blockType === 'meal' ? '12:00' : '13:30', endTime: blockType === 'meal' ? '13:00' : '15:30', modality: 'onsite', locationOrUrl: '' });
          drawForm();
        };
      }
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
      body.querySelectorAll('[data-sf-tp]').forEach(b => {
        b.onclick = () => {
          const [si, field] = b.dataset.sfTp.split('|');
          const slot = slots[Number(si)];
          UI.openTimePicker(slot[field], (hhmm) => { slot[field] = hhmm; drawForm(); }, { title: field === 'startTime' ? 'Start Time' : 'End Time' });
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

      const saveBtn = body.querySelector('#btnSaveMultiSes');
      if (saveBtn) {
        saveBtn.onclick = () => {
          const validSlots = slots.filter(s => s.days.length > 0);
          if (!validSlots.length) return UI.toast('Select at least one day', false);
          const totalCreated = validSlots.reduce((a, s) => a + s.days.length, 0);
          const finalLabel = blockType === 'class' ? '' : (customLabel.trim() || (blockType === 'meal' ? 'Meal Break' : 'Free Time'));

          Store.mutate(
            isEditMode
              ? `Updated ${blockType === 'class' ? (curCourse?.code || 'class') : finalLabel} schedule`
              : `Added ${totalCreated} ${blockType === 'class' ? 'class' : blockType} slot${totalCreated === 1 ? '' : 's'}`,
            'schedule',
            (st) => {
              const semId = st.activeSemesterId;
              if (isEditMode) {
                if (blockType === 'class') {
                  const prevForCourse = st.sessions.filter(s => s.semesterId === semId && (!s.blockType || s.blockType === 'class') && s.courseId === courseId);
                  const keptMasterIds = new Set(validSlots.map(s => s.masterId).filter(Boolean));
                  prevForCourse.forEach(ps => {
                    if (ps.masterId && !keptMasterIds.has(ps.masterId) && !st.section.deletedMasterIds.sessions.includes(ps.masterId)) {
                      st.section.deletedMasterIds.sessions.push(ps.masterId);
                    }
                  });
                  st.sessions = st.sessions.filter(s => !(s.semesterId === semId && (!s.blockType || s.blockType === 'class') && s.courseId === courseId));
                } else {
                  st.sessions = st.sessions.filter(s => s.id !== existing.id);
                }
              }
              for (const sl of validSlots) {
                sl.days.forEach((d, dIdx) => {
                  const keepMaster = (blockType === 'class' && dIdx === 0) ? sl.masterId : null;
                  st.sessions.push({
                    id: (dIdx === 0 && sl.existingId) ? sl.existingId : uid('ses'),
                    masterId: keepMaster,
                    localLocked: Boolean(keepMaster),
                    semesterId: semId,
                    blockType,
                    courseId: blockType === 'class' ? courseId : '',
                    customLabel: finalLabel,
                    scope: keepMaster ? 'section' : 'personal',
                    dayOfWeek: d, startTime: sl.startTime || '09:00', endTime: sl.endTime || '10:30',
                    modality: blockType === 'class' ? (sl.modality || 'onsite') : 'onsite',
                    locationOrUrl: (sl.locationOrUrl || '').trim()
                  });
                });
              }
            }
          );
          UI.closeSheet();
        };
      }
    };

    drawForm();
  }
};

Modules.tabs[1] = (pane) => ScheduleView.render(pane);
Modules.openAddSession = (cid) => ScheduleView.openSessionForm(null, cid);
Modules.openImportSchedule = () => ScheduleImporter.open();
