/* ============ Liquid Calendar · 渲染进程逻辑 ============ */
(function () {
  'use strict';

  // 在无 Electron 环境（浏览器预览）下提供空实现，保证同一份代码可直接预览
  const api = window.electronAPI || {
    isElectron: false,
    setIgnoreMouseEvents() {},
    updateShortcut() {},
    setOnTop() {},
    quit() {},
    onToggleCalendar() {},
    storeGet: () => Promise.resolve(null),
    storeSet() {},
    onStoreChanged() {},
    widgetHide() {},
    openEditorAt() {},
    onOpenEditorAt() {},
    autostartGet: () => Promise.resolve(false),
    autostartSet() {},
    exportEvents: () => Promise.resolve({ ok: false, error: '浏览器预览模式不支持导出' }),
    importEvents: () => Promise.resolve({ ok: false, error: '浏览器预览模式不支持导入' }),
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  // 桌面日历窗口：与弹窗加载同一份页面，仅通过 ?mode=desktop 区分形态
  const IS_DESKTOP = new URLSearchParams(location.search).get('mode') === 'desktop';

  const STORAGE_KEY = 'liquid-calendar-v1';
  const DEFAULT_STATE = {
    events: {},
    settings: {
      theme: 'light',
      islandMode: 'island',
      islandColor: '#161618', // 灵动岛独立配色（不随主题变化）
      islandPos: null, // 移动后的位置 { cx: 中心X, y: 顶部Y }；null = 默认顶部居中
      islandScale: 1, // 灵动岛整体大小比例（0.8 ~ 1.4）
      islandRadius: 28, // 灵动岛圆角基准像素（6 ~ 40）
      showIsland: true,
      bgImage: '',
      bgBrightness: 100,
      shortcut: 'Ctrl+Alt+C',
      onTop: true,
      panelWidth: 560,
      showLunar: true,
      glassBlur: 40,
      popupTransparency: 70,
      desktopTransparency: 40,
      widgetOn: true,
      widgetOnTop: true,
      widgetW: 440,
      widgetH: 620,
      showHolidays: true,
      bigSmallWeek: false,
      weekRestType: 'double', // 'double' = 本周双休；'single' = 本周单休（周六上班、周日休息）。每周自动轮换
      bigSmallAnchor: null, // 基准周（该周周六的日期 key），weekRestType 描述基准周的作息，其余周按奇偶轮换
      autoLaunch: false,
    },
  };
  const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const dateKey = (y, m, d) => `${y}-${pad2(m + 1)}-${pad2(d)}`;
  const todayKey = () => { const t = new Date(); return dateKey(t.getFullYear(), t.getMonth(), t.getDate()); };
  const genId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 将 #rrggbb 转为 rgba，用于 Mac 风格日程条目的淡色底
  function hexToRgba(hex, a) {
    const h = String(hex || '#0a84ff').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const r = parseInt(full.slice(0, 2), 16) || 0;
    const g = parseInt(full.slice(2, 4), 16) || 0;
    const b = parseInt(full.slice(4, 6), 16) || 0;
    return `rgba(${r},${g},${b},${a})`;
  }
  // 标题最多显示 5 个字符，超出时以省略号收尾
  function shortTitle(title, max) {
    const arr = Array.from(String(title || ''));
    const n = max || 5;
    return arr.length <= n ? arr.join('') : arr.slice(0, n - 1).join('') + '…';
  }

  // ---------- 农历（公历转农历，支持 1900–2100） ----------
  const LUNAR_INFO = [
    0x04bd8,0x04ae0,0x0a570,0x054d5,0x0d260,0x0d950,0x16554,0x056a0,0x09ad0,0x055d2,
    0x04ae0,0x0a5b6,0x0a4d0,0x0d250,0x1d255,0x0b540,0x0d6a0,0x0ada2,0x095b0,0x14977,
    0x04970,0x0a4b0,0x0b4b5,0x06a50,0x06d40,0x1ab54,0x02b60,0x09570,0x052f2,0x04970,
    0x06566,0x0d4a0,0x0ea50,0x06e95,0x05ad0,0x02b60,0x186e3,0x092e0,0x1c8d7,0x0c950,
    0x0d4a0,0x1d8a6,0x0b550,0x056a0,0x1a5b4,0x025d0,0x092d0,0x0d2b2,0x0a950,0x0b557,
    0x06ca0,0x0b550,0x15355,0x04da0,0x0a5b0,0x14573,0x052b0,0x0a9a8,0x0e950,0x06aa0,
    0x0aea6,0x0ab50,0x04b60,0x0aae4,0x0a570,0x05260,0x0f263,0x0d950,0x05b57,0x056a0,
    0x096d0,0x04dd5,0x04ad0,0x0a4d0,0x0d4d4,0x0d250,0x0d558,0x0b540,0x0b6a0,0x195a6,
    0x095b0,0x049b0,0x0a974,0x0a4b0,0x0b27a,0x06a50,0x06d40,0x0af46,0x0ab60,0x09570,
    0x04af5,0x04970,0x064b0,0x074a3,0x0ea50,0x06b58,0x055c0,0x0ab60,0x096d5,0x092e0,
    0x0c960,0x0d954,0x0d4a0,0x0da50,0x07552,0x056a0,0x0abb7,0x025d0,0x092d0,0x0cab5,
    0x0a950,0x0b4a0,0x0baa4,0x0ad50,0x055d9,0x04ba0,0x0a5b0,0x15176,0x052b0,0x0a930,
    0x07954,0x06aa0,0x0ad50,0x05b52,0x04b60,0x0a6e6,0x0a4e0,0x0d260,0x0ea65,0x0d530,
    0x05aa0,0x076a3,0x096d0,0x04afb,0x04ad0,0x0a4d0,0x1d0b6,0x0d250,0x0d520,0x0dd45,
    0x0b5a0,0x056d0,0x055b2,0x049b0,0x0a577,0x0a4b0,0x0aa50,0x1b255,0x06d20,0x0ada0,
    0x14b63,0x09370,0x049f8,0x04970,0x064b0,0x168a6,0x0ea50,0x06b20,0x1a6c4,0x0aae0,
    0x0a2e0,0x0d2e3,0x0c960,0x0d557,0x0d4a0,0x0da50,0x05d55,0x056a0,0x0a6d0,0x055d4,
    0x052d0,0x0a9b8,0x0a950,0x0b4a0,0x0b6a6,0x0ad50,0x055a0,0x0aba4,0x0a5b0,0x052b0,
    0x0b273,0x06930,0x07337,0x06aa0,0x0ad50,0x14b55,0x04b60,0x0a570,0x054e4,0x0d160,
    0x0e968,0x0d520,0x0daa0,0x16aa6,0x056d0,0x04ae0,0x0a9d4,0x0a2d0,0x0d150,0x0f252,
    0x0d520
  ];
  const LUNAR_MONTHS = ['正','二','三','四','五','六','七','八','九','十','冬','腊'];
  const LUNAR_DAYS = ['初一','初二','初三','初四','初五','初六','初七','初八','初九','初十',
    '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十',
    '廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十'];
  function lLeapMonth(y) { return LUNAR_INFO[y - 1900] & 0xf; }
  function lLeapDays(y) { return lLeapMonth(y) ? ((LUNAR_INFO[y - 1900] & 0x10000) ? 30 : 29) : 0; }
  function lYearDays(y) {
    let sum = 348;
    for (let i = 0x8000; i > 0x8; i >>= 1) sum += (LUNAR_INFO[y - 1900] & i) ? 1 : 0;
    return sum + lLeapDays(y);
  }
  function lMonthDays(y, m) { return (LUNAR_INFO[y - 1900] & (0x10000 >> m)) ? 30 : 29; }
  function solarToLunar(sy, sm, sd) {
    if (sy < 1900 || sy > 2100) return null;
    const base = Date.UTC(1900, 0, 31);
    let offset = Math.floor((Date.UTC(sy, sm - 1, sd) - base) / 86400000);
    let i, temp = 0;
    for (i = 1900; i < 2101 && offset > 0; i++) { temp = lYearDays(i); offset -= temp; }
    if (offset < 0) { offset += temp; i--; }
    const year = i;
    const leap = lLeapMonth(year);
    let isLeap = false;
    for (i = 1; i < 13 && offset > 0; i++) {
      if (leap > 0 && i === leap + 1 && !isLeap) { --i; isLeap = true; temp = lLeapDays(year); }
      else { temp = lMonthDays(year, i); }
      if (isLeap && i === leap + 1) isLeap = false;
      offset -= temp;
    }
    if (offset === 0 && leap > 0 && i === leap + 1) {
      if (isLeap) isLeap = false; else { isLeap = true; --i; }
    }
    if (offset < 0) { offset += temp; --i; }
    return { year, month: i, day: offset + 1, isLeap };
  }
  // y 为年份、mon 为 0-based 月份；月初显示月名（如“冬月”），其余显示日名（如“二十”）
  function lunarText(y, mon, d) {
    const l = solarToLunar(y, mon + 1, d);
    if (!l) return '';
    if (l.day === 1) return (l.isLeap ? '闰' : '') + LUNAR_MONTHS[l.month - 1] + '月';
    return LUNAR_DAYS[l.day - 1] || '';
  }

  // ---------- 二十四节气（低精度太阳视黄经，换算北京时间；误差数分钟内，足够判定日期） ----------
  const SOLAR_TERMS = ['小寒', '大寒', '立春', '雨水', '惊蛰', '春分', '清明', '谷雨',
    '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑',
    '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至'];
  const TERM_CACHE = {};
  function sunApparentLongitude(jd) {
    const T = (jd - 2451545) / 36525;
    const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
    const M = (357.52911 + 35999.05029 * T - 0.0001537 * T * T) * Math.PI / 180;
    const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M) +
      (0.019993 - 0.000101 * T) * Math.sin(2 * M) + 0.000289 * Math.sin(3 * M);
    const omega = (125.04 - 1934.136 * T) * Math.PI / 180;
    const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega);
    return ((lambda % 360) + 360) % 360;
  }
  function computeYearTerms(year) {
    const map = {};
    for (let n = 0; n < 24; n++) {
      const target = (285 + n * 15) % 360; // 小寒太阳黄经 285°，此后每 15° 一个节气
      let jd = Date.UTC(year, 0, 5, 20) / 86400000 + 2440587.5 + n * 15.2184;
      for (let i = 0; i < 10; i++) {
        let diff = target - sunApparentLongitude(jd);
        diff = ((diff + 540) % 360) - 180;
        jd += diff / 0.9856;
      }
      // 换算为北京时间（UTC+8）所在日期
      const d = new Date((jd - 2440587.5) * 86400000 + 8 * 3600000);
      map[`${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`] = SOLAR_TERMS[n];
    }
    return map;
  }
  function solarTermOf(y, m, d) {
    if (!TERM_CACHE[y]) TERM_CACHE[y] = computeYearTerms(y);
    return TERM_CACHE[y][dateKey(y, m, d)] || '';
  }

  // ---------- 法定节假日（放假安排，含调休放假日；数字标橙并打“休”角标） ----------
  // 每条：[节日名, 起始 MM-DD, 结束 MM-DD, 节日当天 MM-DD(可选，默认起始日)]；
  // 名字只在“节日当天”替换农历显示，假期其余日期仍显示农历/节气。跨月/跨年用 Date 迭代自然处理。
  // 覆盖 2024–2027；2027 为依据节日公历日期的参考安排，可按需在 HOLIDAY_DATA 中校正。
  const HOLIDAY_DATA = {
    2024: [
      ['元旦', '01-01'],
      ['春节', '02-10', '02-17'],
      ['清明', '04-04', '04-06'],
      ['劳动节', '05-01', '05-05'],
      ['端午', '06-08', '06-10', '06-10'],
      ['中秋', '09-15', '09-17', '09-17'],
      ['国庆', '10-01', '10-07'],
    ],
    2025: [
      ['元旦', '01-01'],
      ['春节', '01-28', '02-04', '01-29'], // 除夕起放假，正月初一为春节当天
      ['清明', '04-04', '04-06'],
      ['劳动节', '05-01', '05-05'],
      ['端午', '05-31', '06-02'],
      ['国庆', '10-01', '10-08', '10-01'],
      ['中秋', '10-06', '10-06'],
    ],
    2026: [
      ['元旦', '01-01', '01-03'],
      ['春节', '02-15', '02-23', '02-17'], // 正月初一
      ['清明', '04-04', '04-06', '04-05'], // 清明节气当天
      ['劳动节', '05-01', '05-05'],
      ['端午', '06-19', '06-21'],
      ['中秋', '09-25', '09-27'],
      ['国庆', '10-01', '10-07'],
    ],
    2027: [
      ['元旦', '01-01', '01-03'],
      ['春节', '02-06', '02-14'],
      ['清明', '04-04', '04-06', '04-05'],
      ['劳动节', '05-01', '05-05'],
      ['端午', '06-09', '06-11'],
      ['中秋', '09-15', '09-17'],
      ['国庆', '10-01', '10-07'],
    ],
  };
  // HOLIDAY_MAP：放假区间内每一天 → 节日名（用于“休”角标、橙色数字与悬停提示）
  // HOLIDAY_LABEL_MAP：仅节日当天 → 节日名（用于日期下方替换农历显示）
  const HOLIDAY_MAP = {};
  const HOLIDAY_LABEL_MAP = {};
  Object.keys(HOLIDAY_DATA).forEach((yearStr) => {
    const year = Number(yearStr);
    HOLIDAY_DATA[yearStr].forEach((row) => {
      const name = row[0];
      const start = row[1];
      const end = row[2] || row[1];
      const label = row[3] || start;
      const [sm, sd] = start.split('-').map(Number);
      const [em, ed] = end.split('-').map(Number);
      const [lm, ld] = label.split('-').map(Number);
      HOLIDAY_LABEL_MAP[dateKey(year, lm - 1, ld)] = name;
      const d = new Date(year, sm - 1, sd);
      const last = new Date(year, em - 1, ed);
      while (d <= last) {
        HOLIDAY_MAP[dateKey(d.getFullYear(), d.getMonth(), d.getDate())] = name;
        d.setDate(d.getDate() + 1);
      }
    });
  });
  function holidayNameOf(y, m, d) {
    return HOLIDAY_MAP[dateKey(y, m, d)] || '';
  }
  function holidayLabelOf(y, m, d) {
    return HOLIDAY_LABEL_MAP[dateKey(y, m, d)] || '';
  }
  // 某日期所在周的周六 key（周一为一周起点）
  function keyToDate(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function weekSatKeyOf(key) {
    const t = keyToDate(key);
    const diffToMon = (t.getDay() + 6) % 7;
    const mon = new Date(t.getFullYear(), t.getMonth(), t.getDate() - diffToMon);
    const sat = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 5);
    return dateKey(sat.getFullYear(), sat.getMonth(), sat.getDate());
  }
  // 今天所在周的周六 key
  function currentWeekSaturdayKey() { return weekSatKeyOf(todayKey()); }
  // 大小周：以基准周（bigSmallAnchor 所在周）的作息为基准，单休周 / 双休周每隔一周自动轮换
  // 单休周 = 周六上班、周日休息；双休周 = 周六周日都休息
  function weekRestTypeOf(key) {
    const s = state.settings;
    if (!s.bigSmallWeek) return 'double';
    const base = s.weekRestType === 'single' ? 'single' : 'double';
    const anchor = s.bigSmallAnchor || currentWeekSaturdayKey();
    const weeks = Math.round((keyToDate(weekSatKeyOf(key)).getTime() - keyToDate(anchor).getTime()) / (7 * 86400000));
    if (Math.abs(weeks) % 2 === 0) return base;
    return base === 'single' ? 'double' : 'single';
  }
  // 进入新的一周时自动翻转作息类型，使 weekRestType 始终表示“本周”的作息；有变化返回 true
  function normalizeBigSmallWeek() {
    const s = state.settings;
    if (!s.bigSmallWeek) return false;
    const sat = currentWeekSaturdayKey();
    if (!s.bigSmallAnchor) { s.bigSmallAnchor = sat; return true; }
    if (s.bigSmallAnchor === sat) return false;
    const weeks = Math.round((keyToDate(sat).getTime() - keyToDate(s.bigSmallAnchor).getTime()) / (7 * 86400000));
    if (Math.abs(weeks) % 2 === 1) s.weekRestType = (s.weekRestType === 'single') ? 'double' : 'single';
    s.bigSmallAnchor = sat;
    return true;
  }

  // ---------- 状态与持久化（自动保存） ----------
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return JSON.parse(JSON.stringify(DEFAULT_STATE));
      const parsed = JSON.parse(raw);
      const settings = { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) };
      if (!settings.panelWidth || settings.panelWidth < 520) settings.panelWidth = 560;
      return {
        events: parsed.events && typeof parsed.events === 'object' ? parsed.events : {},
        settings,
      };
    } catch (_) {
      return JSON.parse(JSON.stringify(DEFAULT_STATE));
    }
  }
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (err) { console.warn('[LiquidCalendar] 保存失败', err); }
    // 提交到主进程共享数据源 → 广播给桌面小窗
    if (api.isElectron && api.storeSet) {
      api.storeSet({ events: state.events, settings: state.settings });
    }
  }

  // 合并共享状态（来自主进程 / 其它窗口），仅在真正变化时重渲染，避免回声循环
  function stripEphemeral(s) {
    if (!s || typeof s !== 'object') return {};
    const { widgetX, widgetY, widgetW, widgetH, ...rest } = s;
    return rest;
  }
  function applySharedState(shared) {
    if (!shared || typeof shared !== 'object') return;
    const events = shared.events && typeof shared.events === 'object' ? shared.events : {};
    const settings = { ...DEFAULT_STATE.settings, ...(shared.settings || {}) };
    if (!settings.panelWidth || settings.panelWidth < 520) settings.panelWidth = 560;
    const same = JSON.stringify(events) === JSON.stringify(state.events) &&
      JSON.stringify(stripEphemeral(settings)) === JSON.stringify(stripEphemeral(state.settings));
    // 无论是否重渲染，都把最新状态（含窗口坐标）静默并入，保持与共享源一致
    state.events = events;
    state.settings = { ...state.settings, ...settings };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
    if (same) return;
    applySettings();
    renderAll();
  }

  let state = loadState();
  let view = { year: new Date().getFullYear(), month: new Date().getMonth() };
  let editing = { date: null, id: null };
  let isOpen = false;

  // ---------- 渲染日历 ----------
  function renderCalendar() {
    // 大小周跨周自动翻转；若状态更新，同步到共享源并刷新设置面板高亮
    if (normalizeBigSmallWeek()) { saveState(); applySettings(); }
    const grid = $('#calendar-grid');
    grid.innerHTML = '';
    const { year, month } = view;
    const firstDay = new Date(year, month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // 周一为一周起点
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysPrevMonth = new Date(year, month, 0).getDate();
    const tk = todayKey();
    const showHolidays = state.settings.showHolidays !== false;
    const bigSmall = !!state.settings.bigSmallWeek;
    // 按当月实际需要的周数渲染，避免出现整行都是下月日期
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    for (let i = 0; i < totalCells; i++) {
      const idx = i - startOffset;
      let y = year, m = month, d, other = false;
      if (idx < 0) { d = daysPrevMonth + idx + 1; m = month - 1; other = true; }
      else if (idx >= daysInMonth) { d = idx - daysInMonth + 1; m = month + 1; other = true; }
      else { d = idx + 1; }
      if (m < 0) { m = 11; y--; }
      if (m > 11) { m = 0; y++; }

      const key = dateKey(y, m, d);
      const evs = state.events[key] || [];
      const wd = new Date(y, m, d).getDay();

      // —— 节假日 / 大小周休息判断 ——
      const holiday = showHolidays ? holidayNameOf(y, m, d) : '';
      // 是否法定节假日（含调休放假日）→ 标“休”、数字橙
      const isHoliday = !!holiday;
      // 大小周：每周自动在单休周 / 双休周之间轮换；单休周的周六视为上班日（法定节假日优先显示“休”）
      const weekRest = bigSmall ? weekRestTypeOf(key) : 'double';
      const isSingleWorkSaturday = bigSmall && weekRest === 'single' && wd === 6 && !isHoliday;
      // 视觉上的“周末休息日”：法定节假日，或（周六/周日且非单休上班日）
      const isWeekendRest = (wd === 0 || wd === 6) && !isSingleWorkSaturday;
      // 数字标橙：法定节假日 或 周末休息日
      const isRestOrange = isHoliday || isWeekendRest;

      const cell = document.createElement('div');
      cell.className = 'day-cell';
      if (other) cell.classList.add('other-month');
      if (isWeekendRest) cell.classList.add('weekend');
      if (isHoliday) cell.classList.add('holiday');
      if (isSingleWorkSaturday) cell.classList.add('workday-single');
      if (isRestOrange && !isSingleWorkSaturday) cell.classList.add('rest-orange');
      if (key === tk) cell.classList.add('today');
      if (evs.length) {
        cell.classList.add('has-events');
        if (evs.length === 1) cell.classList.add('single-event');
      }
      else cell.classList.add('no-events');
      cell.dataset.key = key;

      let inner = `<div class="cell-inner"><span class="day-num">${d}</span>`;
      if (!evs.length) {
        // 数字下方一行：仅节日当天显示节日名（替换农历），节气日显示节气（替换农历），其余显示农历
        const term = solarTermOf(y, m, d);
        const holidayLabel = showHolidays ? holidayLabelOf(y, m, d) : '';
        if (holidayLabel) inner += `<span class="sub-text holiday-text">${escapeHtml(holidayLabel)}</span>`;
        else if (term) inner += `<span class="lunar-text term-text">${term}</span>`;
        else inner += `<span class="lunar-text">${lunarText(y, m, d)}</span>`;
      }
      if (evs.length) {
        const dark = ['dark', 'custom'].includes(document.body.dataset.theme);
        const alpha = dark ? 0.28 : 0.16;
        inner += '<div class="cell-events">' + evs.slice(0, 2).map((e) => {
          const c = e.color || '#0a84ff';
          return `<div class="cell-event" style="--ev-color:${c};background:${hexToRgba(c, alpha)};color:${c}">` +
            `<span class="ce-bar"></span><span class="ce-title">${escapeHtml(shortTitle(e.title))}</span></div>`;
        }).join('') + '</div>';
      }
      inner += '</div>';
      if (evs.length > 2) inner += `<span class="more-count">+${evs.length - 2}</span>`;
      if (evs.some((e) => e.remind)) inner += `<span class="remind-badge">🔔</span>`;
      // “休”角标：法定节假日 / 周末休息日；单休上班的周六显示“班”
      if (isHoliday || isWeekendRest) inner += `<span class="rest-badge">休</span>`;
      else if (isSingleWorkSaturday) inner += `<span class="work-badge">班</span>`;
      cell.innerHTML = inner;
      cell.addEventListener('mouseenter', () => showTooltip(cell, key, evs));
      cell.addEventListener('mouseleave', hideTooltip);
      grid.appendChild(cell);
    }
    $('#month-title').textContent = `${year}年 ${month + 1}月`;
    updateOtherBadge();
  }

  // ---------- 悬浮详情 ----------
  function showTooltip(cell, key, evs) {
    const tip = $('#day-tooltip');
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    let html = `<div class="tooltip-date">${m}月${d}日 ${WEEK_NAMES[date.getDay()]}</div>`;
    // 节假日标签 + 大小周休息说明
    const holiday = state.settings.showHolidays !== false ? holidayNameOf(y, m - 1, d) : '';
    const wd = date.getDay();
    const bigSmall = !!state.settings.bigSmallWeek;
    const weekRest = bigSmall ? weekRestTypeOf(key) : 'double';
    const term = solarTermOf(y, m - 1, d);
    let restLine = '';
    if (holiday) restLine = `<div class="tooltip-holiday">🎉 ${escapeHtml(holiday)} · 法定节假日</div>`;
    else if (bigSmall && wd === 6 && weekRest === 'single') restLine = `<div class="tooltip-holiday tooltip-work">大小周 · 单休周 · 周六上班</div>`;
    else if (bigSmall && wd === 6) restLine = `<div class="tooltip-holiday">大小周 · 双休周 · 周六休息</div>`;
    if (restLine) html += restLine;
    if (term && term !== holiday) html += `<div class="tooltip-holiday tooltip-term">🌿 ${term}</div>`;
    if (!evs.length) {
      html += '<div class="tooltip-item tooltip-empty">暂无日程</div>';
    } else {
      evs.forEach((e) => {
        html += `<div class="tooltip-item"><span class="bar" style="background:${e.color}"></span><span>` +
          `<span class="time">${e.time || '全天'}</span>${e.remind ? ' 🔔' : ''} ${escapeHtml(e.title)}` +
          (e.note ? `<br><span style="opacity:.65">${escapeHtml(e.note)}</span>` : '') +
          `</span></div>`;
      });
    }
    tip.innerHTML = html;
    tip.classList.add('show');
    const r = cell.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let left = r.left + r.width / 2 - tw / 2;
    left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
    let top = r.bottom + 8;
    if (top + th > window.innerHeight - 8) top = r.top - th - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }
  function hideTooltip() { $('#day-tooltip').classList.remove('show'); }

  // ---------- 灵动岛 ----------
  function updateIsland() {
    const t = new Date();
    $('#island-time').textContent = `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
    $('#island-date').textContent = `${t.getMonth() + 1}月${t.getDate()}日 ${WEEK_NAMES[t.getDay()]}`;
    const evs = state.events[todayKey()] || [];
    const box = $('#island-events');
    if (!evs.length) {
      box.innerHTML = '';
    } else {
      box.innerHTML = evs.slice(0, 2).map((e) =>
        `<span class="island-event-chip"><span class="island-event-dot" style="background:${e.color};color:${e.color}"></span>${escapeHtml(e.title)}</span>`
      ).join('') + (evs.length > 2 ? `<span class="island-event-chip">+${evs.length - 2}</span>` : '');
    }
    // 宽度随日程胶囊变化后，按已确认位置重新贴齐（不打断正在进行的拖动）
    if (!IS_DESKTOP && !islandEditing && !islandDragging) applyIslandPosition(getSavedIslandPos());
  }

  // ---------- 其他月份日程提醒（左=之前月份，右=之后月份）----------
  function updateOtherBadge() {
    const ym = `${view.year}-${pad2(view.month + 1)}`;
    const today = todayKey();
    const prevList = [], nextList = [];
    Object.keys(state.events).forEach((key) => {
      if (key < today) return; // 今天之前（已过去）的日程不再用铃铛提醒
      const keyYm = key.slice(0, 7); // YYYY-MM
      if (keyYm === ym) return;
      (state.events[key] || []).forEach((e) => {
        const item = { date: key, ...e };
        if (keyYm < ym) prevList.push(item); // 早于当前月 → 左边
        else nextList.push(item);            // 晚于当前月 → 右边
      });
    });
    prevList.sort((a, b) => a.date.localeCompare(b.date));
    nextList.sort((a, b) => a.date.localeCompare(b.date));
    const prevBtn = $('#other-events-prev');
    prevBtn.classList.toggle('hidden', !prevList.length);
    $('#other-events-prev-count').textContent = prevList.length;
    prevBtn._list = prevList;
    const nextBtn = $('#other-events-btn');
    nextBtn.classList.toggle('hidden', !nextList.length);
    $('#other-events-count').textContent = nextList.length;
    nextBtn._list = nextList;
  }
  function showOtherPopover(btn) {
    const list = (btn && btn._list) || [];
    if (!list.length) return;
    const pop = $('#other-popover');
    pop.innerHTML = '<div class="popover-title">其他月份的日程</div>' + list.slice(0, 12).map((e) =>
      `<div class="popover-item" data-jump="${e.date}"><span class="p-dot" style="background:${e.color}"></span>` +
      `<span class="p-date">${e.date.slice(5).replace('-', '/')}</span>` +
      `<span class="p-title">${escapeHtml(e.title)}</span></div>`
    ).join('');
    pop.classList.add('show');
  }

  // ---------- 展开 / 收起 ----------
  function setOpen(open) {
    if (IS_DESKTOP) open = true; // 桌面日历窗口常驻展开，不参与收起
    if (open === isOpen) return;
    isOpen = open;
    const panel = $('#calendar-panel');
    document.body.classList.toggle('panel-open', open);
    if (open) {
      panel.classList.remove('hidden');
      void panel.offsetWidth; // 强制回流，确保过渡触发
      panel.classList.add('open');
      // 岛体收成小横条：只切换一个状态类，形变全部由 --collapse 这一条进度统一驱动
      document.body.classList.add('island-bar');
    } else {
      // 还原：撤掉状态类，--collapse 沿同一条曲线回落，岛体、肩角、文字同时复位
      document.body.classList.remove('island-bar');
      panel.classList.remove('open');
      hideTooltip();
      $('#other-popover').classList.remove('show');
      if (lastIgnore !== true && api.isElectron) { lastIgnore = true; api.setIgnoreMouseEvents(true); }
    }
  }
  function toggleCalendar() { setOpen(!isOpen); }

  // ---------- 日程编辑器 ----------
  function openEditor(date, id = null) {
    editing = { date, id };
    const ev = id ? (state.events[date] || []).find((x) => x.id === id) : null;
    $('#editor-title').textContent = ev ? '编辑日程' : '添加日程';
    $('#event-date-input').value = date;
    $('#event-title-input').value = ev ? ev.title : '';
    $('#event-time-input').value = ev ? (ev.time || '') : '';
    $('#event-note-input').value = ev ? (ev.note || '') : '';
    $('#event-remind-input').checked = Boolean(ev && ev.remind);
    const color = ev ? ev.color : '#0a84ff';
    $$('.color-dot').forEach((d) => d.classList.toggle('active', d.dataset.color === color));
    $('#delete-event-btn').classList.toggle('hidden', !ev);
    renderExisting(date);
    openModal('event-editor');
    setTimeout(() => $('#event-title-input').focus(), 140);
  }
  function renderExisting(date) {
    const box = $('#editor-existing');
    const evs = state.events[date] || [];
    if (!evs.length) { box.innerHTML = ''; box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = '<div class="existing-label">当天已有日程</div>' + evs.map((e) =>
      `<div class="existing-item"><span class="p-dot" style="background:${e.color}"></span>` +
      `<span class="e-time">${e.time || '全天'}</span><span class="e-title">${escapeHtml(e.title)}</span>` +
      `<button class="e-btn" data-edit="${e.id}" title="编辑">✎</button>` +
      `<button class="e-btn e-del" data-del="${e.id}" title="删除">×</button></div>`
    ).join('');
  }
  function saveEvent() {
    const title = $('#event-title-input').value.trim();
    if (!title) { $('#event-title-input').focus(); return; }
    const newDate = $('#event-date-input').value || editing.date;
    const item = {
      id: editing.id || genId(),
      time: $('#event-time-input').value,
      title,
      note: $('#event-note-input').value.trim(),
      color: $('.color-dot.active') ? $('.color-dot.active').dataset.color : '#0a84ff',
      remind: $('#event-remind-input').checked,
    };
    // 编辑时若更换了日期，先从原日期移除
    if (editing.id && editing.date !== newDate) {
      const old = state.events[editing.date] || [];
      const oi = old.findIndex((x) => x.id === editing.id);
      if (oi >= 0) old.splice(oi, 1);
      if (!old.length) delete state.events[editing.date];
    }
    let list = state.events[newDate];
    if (!list) list = state.events[newDate] = [];
    if (editing.id) {
      const i = list.findIndex((x) => x.id === editing.id);
      if (i >= 0) list[i] = item; else list.push(item);
    } else list.push(item);
    saveState();
    renderAll();
    closeModal('event-editor');
  }
  function deleteEvent(date, id) {
    const list = state.events[date] || [];
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) delete state.events[date];
    saveState();
    renderAll();
    if (!$('#event-editor').classList.contains('hidden')) {
      if (editing.id === id) closeModal('event-editor');
      else renderExisting(date);
    }
  }

  // ---------- 模态框 ----------
  function openModal(id) { $('#' + id).classList.remove('hidden'); }
  function closeModal(id) { $('#' + id).classList.add('hidden'); }
  function anyModalOpen() { return $$('.modal-overlay:not(.hidden)').length > 0; }

  // ---------- 灵动岛独立配色 ----------
  const DEFAULT_ISLAND_COLOR = '#161618';
  function islandHexToRgb(hex) {
    let h = String(hex || '').trim().replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) h = '161618';
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  function mixHex(hex, target, ratio) { // target: 0 黑 / 255 白；ratio: 0~1
    const { r, g, b } = islandHexToRgb(hex);
    const m = (c) => Math.round(c + (target - c) * ratio);
    return `rgb(${m(r)}, ${m(g)}, ${m(b)})`;
  }
  function applyIslandColor(color) {
    const hex = /^#[0-9a-fA-F]{6}$/.test(String(color || '')) ? String(color).toLowerCase() : DEFAULT_ISLAND_COLOR;
    const { r, g, b } = islandHexToRgb(hex);
    // 相对亮度：决定岛内文字/副信息用浅色还是深色
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const root = document.documentElement.style;
    if (hex === DEFAULT_ISLAND_COLOR) {
      // 上暗下亮：贴顶时顶部为最暗色，与屏幕顶部黑色边框自然融合
      root.setProperty('--island-bg', 'linear-gradient(180deg, #050506, #161618)');
    } else {
      root.setProperty('--island-bg', `linear-gradient(180deg, ${mixHex(hex, 0, 0.16)}, ${mixHex(hex, 255, 0.10)})`);
    }
    if (lum < 0.56) {
      root.setProperty('--island-fg', '#f5f5f7');
      root.setProperty('--island-fg-dim', 'rgba(255, 255, 255, 0.72)');
      root.setProperty('--island-sep', 'rgba(255, 255, 255, 0.35)');
      root.setProperty('--island-chip-bg', 'rgba(255, 255, 255, 0.14)');
      root.setProperty('--island-shadow', '0 8px 26px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.14), inset 0 -1px 0 rgba(255, 255, 255, 0.05)');
      root.setProperty('--island-ring', 'rgba(255, 255, 255, 0.32)');
      root.setProperty('--island-shine', 'rgba(255, 255, 255, 0.10)');
      root.setProperty('--island-dock-shadow', '0 10px 26px rgba(0, 0, 0, 0.45), inset 0 -1px 0 rgba(255, 255, 255, 0.08)');
    } else {
      root.setProperty('--island-fg', '#1d1d1f');
      root.setProperty('--island-fg-dim', 'rgba(0, 0, 0, 0.62)');
      root.setProperty('--island-sep', 'rgba(0, 0, 0, 0.28)');
      root.setProperty('--island-chip-bg', 'rgba(0, 0, 0, 0.08)');
      root.setProperty('--island-shadow', '0 8px 26px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.55), inset 0 -1px 0 rgba(0, 0, 0, 0.08)');
      root.setProperty('--island-ring', 'rgba(0, 0, 0, 0.22)');
      root.setProperty('--island-shine', 'rgba(255, 255, 255, 0.35)');
      root.setProperty('--island-dock-shadow', '0 10px 26px rgba(0, 0, 0, 0.22), inset 0 -1px 0 rgba(0, 0, 0, 0.06)');
    }
    if ($('#island-color-input')) $('#island-color-input').value = hex;
    if ($('#island-color-hex')) $('#island-color-hex').textContent = hex.toUpperCase();
  }

  // ---------- 灵动岛位置：拖动 / 居中吸附 / 贴顶形态 / 手动确认 / 大小与圆角 ----------
  const ISLAND_TOP_DEFAULT = 14;
  const ISLAND_HEIGHT = 46;       // 100% 大小下的基准高度
  const ISLAND_DOCK_RANGE = 14;   // y 由 14 → 0 时，形态从胶囊平滑过渡到贴顶
  const ISLAND_DOCK_SNAP = 5;     // 拖到距顶端 ≤5px 时吸附贴顶
  const ISLAND_CENTER_SNAP = 14;  // 左右距屏幕中线 ≤14px 时吸附居中
  const ISLAND_SCALE_MIN = 0.8, ISLAND_SCALE_MAX = 1.4;
  const ISLAND_RADIUS_MIN = 6, ISLAND_RADIUS_MAX = 40;
  let islandEditing = false;      // 仅右键“移动位置”后为 true；确认/取消后落锁，不可拖动
  let islandDragging = false;     // 拖动中（同时让鼠标穿透逻辑暂时让路）
  let islandDragEnd = null;       // 结束当前拖动并移除全部拖动监听（供确认/取消/Esc 时清理）
  let islandEditingBackup = null; // 进入移动模式前的位置，取消时恢复
  let islandPos = null;           // 当前实际位置 { cx, y }
  let islandSnapCenter = false;   // 当前是否吸附在水平居中

  function islandEl() { return $('#dynamic-island'); }
  function islandScale() {
    const v = Number(state.settings.islandScale);
    if (!Number.isFinite(v)) return 1;
    return Math.min(ISLAND_SCALE_MAX, Math.max(ISLAND_SCALE_MIN, v));
  }
  function islandRadius() {
    const v = Number(state.settings.islandRadius);
    if (!Number.isFinite(v)) return 28;
    return Math.min(ISLAND_RADIUS_MAX, Math.max(ISLAND_RADIUS_MIN, v));
  }
  function islandHeight() { return ISLAND_HEIGHT * islandScale(); }
  // 贴顶形态的几何约束：下圆角与外翻肩角之和不能超过岛高，否则岛体侧边被圆角吃掉会出现断层
  function islandDockMetrics() {
    const h = islandHeight();
    const R = islandRadius();
    const dockR = Math.min(R, h * 0.62);
    const wantShoulder = Math.max(4, Math.round(R * 18 / 28));
    const shoulder = Math.max(4, Math.min(wantShoulder, Math.floor(h - dockR)));
    return { h, R, dockR, shoulder };
  }
  // 高光同步：外翻肩角里的高光与岛体高光共用同一条时间轴，避免显示时机不同造成错位
  function syncIslandShine() {
    const glow = $('.island-glow');
    if (!glow || !glow.getAnimations) return;
    const base = glow.getAnimations().find((a) => a.animationName === 'islandShine');
    if (!base) return;
    $$('.island-shoulder').forEach((el) => {
      if (!el.getAnimations) return;
      el.getAnimations({ subtree: true }).forEach((a) => {
        if (a === base || a.animationName !== 'islandShine') return;
        try { a.startTime = base.startTime; } catch (_) {}
      });
    });
  }
  // 记录灵动岛当前宽度，供外翻肩角里的高光层对齐同一套横扫动画
  function syncIslandWidth() {
    const zone = $('#island-zone');
    if (!zone) return;
    const w = zone.offsetWidth;
    if (w > 0) document.documentElement.style.setProperty('--island-w', `${w}px`);
  }
  // 将大小 / 圆角设置写入 CSS 变量，并同步右键菜单里的滑块与当前贴顶形态
  function applyIslandStyle() {
    const s = islandScale();
    const m = islandDockMetrics();
    const root = document.documentElement.style;
    root.setProperty('--island-s', String(s));
    root.setProperty('--island-h', `${m.h.toFixed(2)}px`);
    // 外翻肩角半径跟随圆角基准，并受岛高约束
    root.setProperty('--island-shoulder', `${m.shoulder}px`);
    const sizeInput = $('#island-size-range');
    const radiusInput = $('#island-radius-range');
    if (sizeInput) sizeInput.value = String(Math.round(s * 100));
    if (radiusInput) radiusInput.value = String(Math.round(m.R));
    if ($('#island-size-val')) $('#island-size-val').textContent = `${Math.round(s * 100)}%`;
    if ($('#island-radius-val')) $('#island-radius-val').textContent = `${Math.round(m.R)}px`;
    const y = islandPos ? islandPos.y : getSavedIslandPos().y;
    if (islandEl()) updateIslandDock(y);
    syncIslandWidth();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncIslandShine);
    setTimeout(syncIslandShine, 80);
  }
  function getSavedIslandPos() {
    const p = state.settings.islandPos;
    if (p && Number.isFinite(Number(p.cx)) && Number.isFinite(Number(p.y))) {
      return { cx: Number(p.cx), y: Number(p.y) };
    }
    return { cx: window.innerWidth / 2, y: ISLAND_TOP_DEFAULT };
  }
  function clampIslandPos(pos) {
    const zone = $('#island-zone');
    const w = zone && zone.offsetWidth ? zone.offsetWidth : 0;
    const cx = Math.min(window.innerWidth - w / 2, Math.max(w / 2, pos.cx));
    const y = Math.min(window.innerHeight - islandHeight(), Math.max(0, pos.y));
    return { cx, y };
  }
  // 根据距顶端的距离计算形态：0 = 胶囊，1 = 贴顶（顶部上角变平直，由两侧外翻圆角与屏幕顶边直线衔接）
  function updateIslandDock(y) {
    const island = islandEl();
    if (!island) return;
    const t = Math.max(0, Math.min(1, 1 - y / ISLAND_DOCK_RANGE));
    const m = islandDockMetrics();
    // 胶囊：上下均为设定圆角（超过半高自动收敛为全圆角）；贴顶：上角归零由外翻肩角过渡，下角用受限后的贴顶圆角
    const rTop = m.R * (1 - t);
    const rBottom = m.R + (m.dockR - m.R) * t;
    island.style.setProperty('--island-r-top', `${rTop.toFixed(2)}px`);
    island.style.setProperty('--island-r-bottom', `${rBottom.toFixed(2)}px`);
    island.classList.toggle('docked', t >= 0.999);
    const zone = $('#island-zone');
    if (zone) zone.style.setProperty('--dock-t', t.toFixed(3));
  }
  function showIslandGuide(on) {
    const g = $('#island-center-guide');
    if (g) g.classList.toggle('show', !!on);
  }
  function positionMoveBar() {
    const bar = $('#island-move-bar');
    const zone = $('#island-zone');
    if (!bar || !zone || bar.classList.contains('hidden') || !islandPos) return;
    bar.style.left = `${islandPos.cx}px`;
    const zoneH = zone.offsetHeight || islandHeight();
    let top = islandPos.y + zoneH + 12;
    if (top + 44 > window.innerHeight) top = Math.max(8, islandPos.y - 52);
    bar.style.top = `${top}px`;
  }
  function applyIslandPosition(pos) {
    if (IS_DESKTOP) return;
    const zone = $('#island-zone');
    if (!zone) return;
    const p = clampIslandPos(pos || getSavedIslandPos());
    islandPos = { cx: p.cx, y: p.y };
    zone.style.left = `${p.cx}px`;
    zone.style.top = `${p.y}px`;
    updateIslandDock(p.y);
    syncIslandWidth();
    positionMoveBar();
  }
  function closeIslandMenu() {
    const menu = $('#island-menu');
    if (menu) menu.classList.add('hidden');
  }
  function openIslandMenu(x, y) {
    const menu = $('#island-menu');
    if (!menu) return;
    $('#island-menu-move').classList.toggle('hidden', islandEditing);
    $('#island-menu-confirm').classList.toggle('hidden', !islandEditing);
    $('#island-menu-cancel').classList.toggle('hidden', !islandEditing);
    if ($('#island-menu-adjust')) $('#island-menu-adjust').classList.toggle('hidden', islandEditing);
    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 148;
    const mh = menu.offsetHeight || 44;
    let left = x + 6;
    let top = y + 6;
    if (left + mw > window.innerWidth - 8) left = Math.max(8, x - mw - 6);
    if (top + mh > window.innerHeight - 8) top = Math.max(8, y - mh - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }
  function startIslandMove() {
    if (IS_DESKTOP || islandEditing) return;
    if (state.settings.islandMode !== 'island') return;
    closeIslandMenu();
    if (isOpen) setOpen(false);
    islandEditing = true;
    islandEditingBackup = { ...(islandPos || getSavedIslandPos()) };
    islandSnapCenter = false;
    document.body.classList.add('island-editing');
    const bar = $('#island-move-bar');
    if (bar) bar.classList.remove('hidden');
    applyIslandPosition(islandPos || getSavedIslandPos());
    showIslandGuide(false);
  }
  function confirmIslandMove() {
    if (!islandEditing || IS_DESKTOP) return;
    if (islandDragEnd) islandDragEnd();
    islandEditing = false;
    islandDragging = false;
    islandSnapCenter = false;
    document.body.classList.remove('island-editing', 'island-dragging');
    const bar = $('#island-move-bar');
    if (bar) bar.classList.add('hidden');
    closeIslandMenu();
    showIslandGuide(false);
    const finalPos = { cx: Math.round(islandPos.cx), y: Math.round(islandPos.y) };
    state.settings.islandPos = finalPos;
    applyIslandPosition(finalPos);
    saveState();
    showToast('灵动岛位置已确认', '右键灵动岛可再次移动', '📍');
  }
  function cancelIslandMove() {
    if (!islandEditing || IS_DESKTOP) return;
    if (islandDragEnd) islandDragEnd();
    islandEditing = false;
    islandDragging = false;
    islandSnapCenter = false;
    document.body.classList.remove('island-editing', 'island-dragging');
    const bar = $('#island-move-bar');
    if (bar) bar.classList.add('hidden');
    closeIslandMenu();
    showIslandGuide(false);
    const back = islandEditingBackup || getSavedIslandPos();
    islandEditingBackup = null;
    applyIslandPosition(back);
  }

  // ---------- 设置 ----------
  function applySettings() {
    const s = state.settings;
    // 兼容：已移除的「模糊玻璃」(glass) 主题自动回退到浅色
    if (s.theme === 'glass') s.theme = 'light';
    document.body.dataset.theme = s.theme;
    document.body.dataset.islandMode = s.islandMode;
    document.body.classList.toggle('hide-island', s.islandMode === 'none');
    const root = document.documentElement.style;
    root.setProperty('--panel-w', (s.panelWidth || 560) + 'px');
    root.setProperty('--bg-brightness', String((s.bgBrightness == null ? 100 : s.bgBrightness) / 100));
    // 毛玻璃强度：--glass-blur-px 只影响主弹窗/弹层，桌面日历已改为纯色半透明
    const _blur = s.glassBlur == null ? 40 : s.glassBlur;
    root.setProperty('--glass-blur-px', _blur + 'px');
    // 弹出日历透明度：滑块 0 = 完全不透明，100 = 完全透明；CSS alpha = 1 - 透明度/100
    const _popup = s.popupTransparency == null ? 70 : s.popupTransparency;
    root.setProperty('--popup-alpha', String((100 - _popup) / 100));
    // 桌面日历背景透明度
    const _trans = s.desktopTransparency == null ? 40 : s.desktopTransparency;
    root.setProperty('--desktop-alpha', String((100 - _trans) / 100));
    if (s.bgImage) root.setProperty('--custom-bg', `url("${s.bgImage}")`);
    else root.removeProperty('--custom-bg');

    $$('.theme-option').forEach((b) => b.classList.toggle('active', b.dataset.themeValue === s.theme));
    // 顶部形态分段：只作用于 #island-mode 内的按钮（大小周的分段不属于这里）
    $$('#island-mode .seg').forEach((b) => b.classList.toggle('active', b.dataset.mode === s.islandMode));
    // 灵动岛独立配色（仅灵动岛形态时显示取色项）
    applyIslandColor(s.islandColor || DEFAULT_ISLAND_COLOR);
    if ($('#island-color-section')) $('#island-color-section').classList.toggle('hidden', s.islandMode !== 'island');
    // 灵动岛大小与圆角（写入 CSS 变量，并在下方重新应用位置时使用新尺寸）
    applyIslandStyle();
    // 灵动岛位置：非移动模式下应用已确认（或默认居中）的位置；切换出灵动岛形态时退出移动模式
    if (!IS_DESKTOP) {
      if (s.islandMode !== 'island' && islandEditing) {
        if (islandDragEnd) islandDragEnd();
        islandEditing = false;
        islandDragging = false;
        document.body.classList.remove('island-editing', 'island-dragging');
        const bar = $('#island-move-bar');
        if (bar) bar.classList.add('hidden');
        closeIslandMenu();
        showIslandGuide(false);
      }
      if (!islandEditing && !islandDragging) applyIslandPosition(getSavedIslandPos());
    }
    // 开机自动启动
    if ($('#autostart-toggle')) $('#autostart-toggle').checked = !!s.autoLaunch;
    $('#bg-brightness').value = s.bgBrightness == null ? 100 : s.bgBrightness;
    $('#bg-brightness-value').textContent = (s.bgBrightness == null ? 100 : s.bgBrightness) + '%';
    $('#shortcut-input').value = s.shortcut || 'Ctrl+Alt+C';
    $('#ontop-toggle').checked = s.onTop !== false;
    $('#lunar-toggle').checked = s.showLunar !== false;
    document.body.dataset.showLunar = s.showLunar !== false ? '1' : '0';
    // 法定节假日标注
    if ($('#holiday-toggle')) $('#holiday-toggle').checked = s.showHolidays !== false;
    // 大小周开关 + 本周作息分段
    const bigSmall = !!s.bigSmallWeek;
    if ($('#bigsmall-toggle')) $('#bigsmall-toggle').checked = bigSmall;
    if ($('#weekrest-options')) $('#weekrest-options').classList.toggle('hidden', !bigSmall);
    const restType = s.weekRestType || 'double';
    $$('#weekrest-options .seg').forEach((b) => b.classList.toggle('active', b.dataset.rest === restType));
    // 弹出日历透明度滑块
    const popupVal = s.popupTransparency == null ? 70 : s.popupTransparency;
    if ($('#popup-opacity')) $('#popup-opacity').value = popupVal;
    if ($('#popup-opacity-value')) $('#popup-opacity-value').textContent = popupVal + '%';
    // 桌面日历背景透明度滑块
    const transVal = s.desktopTransparency == null ? 40 : s.desktopTransparency;
    if ($('#desktop-opacity')) $('#desktop-opacity').value = transVal;
    if ($('#desktop-opacity-value')) $('#desktop-opacity-value').textContent = transVal + '%';
    // 桌面小窗开关
    if ($('#widget-toggle')) $('#widget-toggle').checked = s.widgetOn !== false;
    if ($('#widget-ontop-toggle')) $('#widget-ontop-toggle').checked = s.widgetOnTop !== false;
    $('#bg-image-section').classList.toggle('hidden', s.theme !== 'custom');
    if (api.isElectron) api.updateShortcut(s.shortcut || 'Ctrl+Alt+C');
  }
  function compressImage(file, cb) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1400;
        let w = img.width, h = img.height;
        if (Math.max(w, h) > max) { const r = max / Math.max(w, h); w = Math.round(w * r); h = Math.round(h * r); }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        cb(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  // ---------- 到点提醒（灵动岛弹窗，手动确认才收回） ----------
  const firedReminders = new Set();
  const reminderQueue = [];
  let reminderActive = false;
  function showReminderPopup() {
    if (reminderActive || !reminderQueue.length) return;
    reminderActive = true;
    const ev = reminderQueue.shift();
    $('#reminder-time').textContent = ev.time || '全天';
    $('#reminder-title').textContent = ev.title;
    $('#reminder-note').textContent = ev.note || '';
    const pop = $('#reminder-popup');
    pop.classList.remove('hidden');
    void pop.offsetWidth;
    pop.classList.add('show');
    pop._current = ev;
  }
  function dismissReminder() {
    const pop = $('#reminder-popup');
    if (!reminderActive) return;
    const ev = pop._current;
    if (ev) firedReminders.add(ev.token);
    pop.classList.remove('show');
    reminderActive = false;
    setTimeout(() => {
      pop.classList.add('hidden');
      if (reminderQueue.length) showReminderPopup();
    }, 380);
  }
  function queueReminder(ev, time, token) {
    reminderQueue.push({ title: ev.title, note: ev.note, time, token });
    showReminderPopup();
  }
  function checkReminders() {
    const t = new Date();
    const hm = `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
    Object.keys(state.events).forEach((key) => {
      (state.events[key] || []).forEach((e) => {
        if (e.remind && e.time === hm) {
          const token = `${key}|${e.id}|${hm}`;
          if (!firedReminders.has(token) && !reminderQueue.some((q) => q.token === token) &&
              !(reminderActive && $('#reminder-popup')._current && $('#reminder-popup')._current.token === token)) {
            queueReminder(e, hm, token);
          }
        }
      });
    });
  }

  // ---------- 轻提示 ----------
  function showToast(title, sub, icon) {
    const stack = $('#toast-stack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span class="toast-icon">${icon || '✅'}</span><div>` +
      `<div class="toast-title">${escapeHtml(title)}</div>` +
      (sub ? `<div class="toast-sub">${escapeHtml(sub)}</div>` : '') + '</div>';
    stack.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 420);
    }, 2800);
  }

  // ---------- 导入日程：合并（按 日期+标题+时间 去重）/ 覆盖 ----------
  function applyImportedEvents(imported, mode) {
    const src = imported && typeof imported === 'object' ? imported : {};
    if (mode === 'replace') state.events = {};
    let added = 0, skipped = 0;
    Object.keys(src).forEach((date) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const list = Array.isArray(src[date]) ? src[date] : [];
      if (!list.length) return;
      if (!Array.isArray(state.events[date])) state.events[date] = [];
      const target = state.events[date];
      list.forEach((e) => {
        const title = String((e && e.title) || '').trim();
        if (!title) return;
        const time = e.time ? String(e.time).slice(0, 5) : '';
        if (mode !== 'replace' && target.some((x) => String(x.title) === title && (x.time || '') === time)) {
          skipped++;
          return;
        }
        let id = e.id ? String(e.id) : genId();
        if (target.some((x) => x.id === id)) id = genId();
        target.push({
          id,
          title,
          time,
          note: e.note ? String(e.note) : '',
          color: e.color || '#0a84ff',
          remind: !!e.remind,
        });
        added++;
      });
      if (!target.length) delete state.events[date];
    });
    saveState();
    renderAll();
    return { added, skipped };
  }

  // ---------- 事件绑定 ----------
  function bindEvents() {
    const islandNode = $('#dynamic-island');
    islandNode.addEventListener('click', () => {
      if (islandEditing) return; // 移动位置模式下点击不打开日历
      toggleCalendar();
    });

    // 灵动岛右键菜单：移动位置 / 确认位置 / 取消移动
    islandNode.addEventListener('contextmenu', (e) => {
      if (IS_DESKTOP || state.settings.islandMode !== 'island') return;
      e.preventDefault();
      e.stopPropagation();
      openIslandMenu(e.clientX, e.clientY);
    });
    if ($('#island-menu-move')) $('#island-menu-move').addEventListener('click', (e) => { e.stopPropagation(); startIslandMove(); });
    if ($('#island-menu-confirm')) $('#island-menu-confirm').addEventListener('click', (e) => { e.stopPropagation(); confirmIslandMove(); });
    if ($('#island-menu-cancel')) $('#island-menu-cancel').addEventListener('click', (e) => { e.stopPropagation(); cancelIslandMove(); });
    if ($('#island-move-confirm')) $('#island-move-confirm').addEventListener('click', confirmIslandMove);
    if ($('#island-move-cancel')) $('#island-move-cancel').addEventListener('click', cancelIslandMove);
    // 右键菜单：灵动岛大小 / 圆角实时调节
    if ($('#island-size-range')) {
      $('#island-size-range').addEventListener('input', (e) => {
        state.settings.islandScale = Math.min(ISLAND_SCALE_MAX, Math.max(ISLAND_SCALE_MIN, Number(e.target.value) / 100));
        applyIslandStyle();
        applyIslandPosition(islandPos || getSavedIslandPos());
        positionMoveBar();
      });
      $('#island-size-range').addEventListener('change', () => saveState());
    }
    if ($('#island-radius-range')) {
      $('#island-radius-range').addEventListener('input', (e) => {
        state.settings.islandRadius = Math.min(ISLAND_RADIUS_MAX, Math.max(ISLAND_RADIUS_MIN, Number(e.target.value)));
        applyIslandStyle();
      });
      $('#island-radius-range').addEventListener('change', () => saveState());
    }

    // 移动位置模式：拖动灵动岛（水平居中自动吸附 + 虚线，靠近顶端平滑贴顶）
    islandNode.addEventListener('pointerdown', (e) => {
      if (IS_DESKTOP || !islandEditing || e.button !== 0) return;
      e.preventDefault();
      closeIslandMenu();
      if (islandDragEnd) islandDragEnd(); // 清理可能残留的上一次拖动监听
      const startPos = { ...(islandPos || getSavedIslandPos()) };
      const startX = e.clientX, startY = e.clientY;
      const pointerId = e.pointerId;
      islandDragging = true;
      document.body.classList.add('island-dragging');
      // 拖动期间关闭鼠标穿透：快速拖动时即使光标滑出岛屿也能持续收到 move/up
      lastIgnore = false;
      if (api.isElectron) api.setIgnoreMouseEvents(false);
      try { islandNode.setPointerCapture(pointerId); } catch (_) {}
      const onMove = (ev) => {
        if (!islandDragging) return;
        const zone = $('#island-zone');
        const w = zone ? zone.offsetWidth : 0;
        let nx = startPos.cx + (ev.clientX - startX);
        let ny = startPos.y + (ev.clientY - startY);
        // 垂直：限制在屏幕内；靠近最顶端时吸附贴顶，形态随之平滑过渡
        ny = Math.min(window.innerHeight - islandHeight(), Math.max(0, ny));
        if (ny <= ISLAND_DOCK_SNAP) ny = 0;
        // 水平：限制在屏幕内；靠近屏幕中线时自动吸附并显示居中虚线
        nx = Math.min(window.innerWidth - w / 2, Math.max(w / 2, nx));
        const center = window.innerWidth / 2;
        islandSnapCenter = Math.abs(nx - center) <= ISLAND_CENTER_SNAP;
        if (islandSnapCenter) nx = center;
        applyIslandPosition({ cx: nx, y: ny });
        showIslandGuide(islandSnapCenter);
      };
      const end = () => {
        islandNode.removeEventListener('pointermove', onMove);
        islandNode.removeEventListener('pointerup', end);
        islandNode.removeEventListener('pointercancel', end);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        window.removeEventListener('blur', end);
        try { islandNode.releasePointerCapture(pointerId); } catch (_) {}
        if (islandDragEnd === end) islandDragEnd = null;
        if (!islandDragging) return;
        islandDragging = false;
        document.body.classList.remove('island-dragging');
        // 松手后交还鼠标穿透判定：下一次指针移动时按实际目标重新计算
        lastIgnore = null;
        showIslandGuide(islandEditing && islandSnapCenter);
      };
      islandNode.addEventListener('pointermove', onMove);
      islandNode.addEventListener('pointerup', end);
      islandNode.addEventListener('pointercancel', end);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
      window.addEventListener('blur', end);
      islandDragEnd = end;
    });
    $('#hint-line').addEventListener('click', toggleCalendar);
    // 点击日历面板以外的区域 → 收起日历（仅主窗口；桌面日历窗口常驻不受影响）
    $('#outside-catcher').addEventListener('click', () => {
      if (!IS_DESKTOP && isOpen && !anyModalOpen()) setOpen(false);
    });
    $('#reminder-confirm').addEventListener('click', (e) => { e.stopPropagation(); dismissReminder(); });
    $('#collapse-btn').addEventListener('click', () => {
      if (IS_DESKTOP) { api.widgetHide(); return; } // 桌面窗口：此按钮 = 关闭桌面日历
      setOpen(false);
    });
    $('#settings-btn').addEventListener('click', () => openModal('settings-panel'));
    $('#quick-add-btn').addEventListener('click', () => openEditor(todayKey()));

    $('#prev-month').addEventListener('click', () => {
      view.month--; if (view.month < 0) { view.month = 11; view.year--; }
      renderCalendar();
    });
    $('#next-month').addEventListener('click', () => {
      view.month++; if (view.month > 11) { view.month = 0; view.year++; }
      renderCalendar();
    });

    $('#calendar-grid').addEventListener('click', (e) => {
      const cell = e.target.closest('.day-cell');
      if (cell) openEditor(cell.dataset.key);
    });

    ['#other-events-prev', '#other-events-btn'].forEach((sel) => {
      $(sel).addEventListener('click', (e) => {
        e.stopPropagation();
        const pop = $('#other-popover');
        if (pop.classList.contains('show')) pop.classList.remove('show');
        else showOtherPopover(e.currentTarget);
      });
    });
    $('#other-popover').addEventListener('click', (e) => {
      const item = e.target.closest('[data-jump]');
      if (!item) return;
      const [y, m] = item.dataset.jump.split('-').map(Number);
      view.year = y; view.month = m - 1;
      renderCalendar();
      $('#other-popover').classList.remove('show');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#other-popover') && !e.target.closest('.other-events-btn')) {
        $('#other-popover').classList.remove('show');
      }
    });

    $$('[data-close]').forEach((b) => b.addEventListener('click', () => closeModal(b.dataset.close)));
    $$('.modal-overlay').forEach((o) => o.addEventListener('mousedown', (e) => {
      if (e.target === o) closeModal(o.id);
    }));

    $('#save-event-btn').addEventListener('click', saveEvent);
    $('#delete-event-btn').addEventListener('click', () => deleteEvent(editing.date, editing.id));
    $('#editor-existing').addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (del) { deleteEvent(editing.date, del.dataset.del); return; }
      const edit = e.target.closest('[data-edit]');
      if (edit) openEditor(editing.date, edit.dataset.edit);
    });
    $$('.color-dot').forEach((d) => d.addEventListener('click', () => {
      $$('.color-dot').forEach((x) => x.classList.remove('active'));
      d.classList.add('active');
    }));

    $$('.theme-option').forEach((b) => b.addEventListener('click', () => {
      state.settings.theme = b.dataset.themeValue; saveState(); applySettings();
    }));
    $$('#island-mode .seg').forEach((b) => b.addEventListener('click', () => {
      state.settings.islandMode = b.dataset.mode; saveState(); applySettings();
    }));
    // 灵动岛独立颜色
    if ($('#island-color-input')) {
      $('#island-color-input').addEventListener('input', (e) => {
        state.settings.islandColor = e.target.value;
        applyIslandColor(e.target.value);
        saveState();
      });
      $('#island-color-reset').addEventListener('click', () => {
        state.settings.islandColor = DEFAULT_ISLAND_COLOR;
        applyIslandColor(DEFAULT_ISLAND_COLOR);
        saveState();
      });
    }
    $('#ontop-toggle').addEventListener('change', (e) => {
      state.settings.onTop = e.target.checked; saveState();
      if (api.isElectron) api.setOnTop(e.target.checked);
    });
    $('#lunar-toggle').addEventListener('change', (e) => {
      state.settings.showLunar = e.target.checked; saveState();
      document.body.dataset.showLunar = e.target.checked ? '1' : '0';
      renderCalendar();
    });
    // 法定节假日标注开关
    if ($('#holiday-toggle')) $('#holiday-toggle').addEventListener('change', (e) => {
      state.settings.showHolidays = e.target.checked; saveState(); renderCalendar();
    });
    // 大小周开关：开启时以当前周为基准周，此后每周自动在单休周 / 双休周间轮换
    if ($('#bigsmall-toggle')) $('#bigsmall-toggle').addEventListener('change', (e) => {
      state.settings.bigSmallWeek = e.target.checked;
      if (e.target.checked) state.settings.bigSmallAnchor = currentWeekSaturdayKey();
      saveState(); applySettings(); renderCalendar();
    });
    // 本周双休 / 本周单休：以当前周为基准周；下周自动切换为另一种
    $$('#weekrest-options .seg').forEach((b) => b.addEventListener('click', () => {
      state.settings.weekRestType = b.dataset.rest;
      state.settings.bigSmallAnchor = currentWeekSaturdayKey();
      saveState(); applySettings(); renderCalendar();
    }));
    $('#bg-image-input').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      compressImage(file, (dataUrl) => {
        state.settings.bgImage = dataUrl;
        state.settings.theme = 'custom';
        saveState(); applySettings();
      });
    });
    $('#clear-bg-btn').addEventListener('click', () => {
      state.settings.bgImage = ''; saveState(); applySettings();
    });
    $('#bg-brightness').addEventListener('input', (e) => {
      state.settings.bgBrightness = Number(e.target.value);
      $('#bg-brightness-value').textContent = e.target.value + '%';
      document.documentElement.style.setProperty('--bg-brightness', String(Number(e.target.value) / 100));
      saveState();
    });
    // 弹出日历透明度
    if ($('#popup-opacity')) $('#popup-opacity').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      state.settings.popupTransparency = v;
      $('#popup-opacity-value').textContent = v + '%';
      document.documentElement.style.setProperty('--popup-alpha', String((100 - v) / 100));
      saveState();
    });
    // 桌面日历背景透明度
    if ($('#desktop-opacity')) $('#desktop-opacity').addEventListener('input', (e) => {
      const v = Number(e.target.value);
      state.settings.desktopTransparency = v;
      $('#desktop-opacity-value').textContent = v + '%';
      document.documentElement.style.setProperty('--desktop-alpha', String((100 - v) / 100));
      saveState();
    });
    // 桌面日历小窗开关
    if ($('#widget-toggle')) $('#widget-toggle').addEventListener('change', (e) => {
      state.settings.widgetOn = e.target.checked;
      saveState();
    });
    if ($('#widget-ontop-toggle')) $('#widget-ontop-toggle').addEventListener('change', (e) => {
      state.settings.widgetOnTop = e.target.checked;
      saveState();
    });
    $('#shortcut-input').addEventListener('change', (e) => {
      state.settings.shortcut = e.target.value.trim() || 'Ctrl+Alt+C';
      e.target.value = state.settings.shortcut;
      saveState(); applySettings();
    });
    // 开机自动启动
    if ($('#autostart-toggle')) $('#autostart-toggle').addEventListener('change', (e) => {
      const on = e.target.checked;
      state.settings.autoLaunch = on;
      saveState();
      if (api.isElectron && api.autostartSet) api.autostartSet(on);
      showToast(on ? '已开启开机自动启动' : '已关闭开机自动启动',
        on ? '登录 Windows 后将自动运行' : '下次开机不会自动运行', on ? '🚀' : '⏸');
    });
    // 导出所有日程
    if ($('#export-events-btn')) $('#export-events-btn').addEventListener('click', async () => {
      const res = await api.exportEvents({ events: state.events });
      if (!res || res.canceled) return;
      if (res.ok) showToast('日程已导出', `${res.count} 条 · ${String(res.path).split(/[\\/]/).pop()}`, '📤');
      else showToast('导出失败', res.error || '未知错误', '⚠️');
    });
    // 导入日程文件
    if ($('#import-events-btn')) $('#import-events-btn').addEventListener('click', async () => {
      const res = await api.importEvents();
      if (!res || res.canceled) return;
      if (!res.ok) { showToast('导入失败', res.error || '未知错误', '⚠️'); return; }
      const { added, skipped } = applyImportedEvents(res.events, res.mode);
      const label = res.mode === 'replace' ? '覆盖导入' : '合并导入';
      const sub = `${added} 条已导入` + (skipped ? ` · 跳过 ${skipped} 条重复` : '');
      showToast(`日程${label}成功`, sub, '📥');
    });
    $('#quit-btn').addEventListener('click', () => {
      if (api.isElectron) api.quit();
      else alert('这是浏览器预览模式。打包成 Windows 应用后可直接退出。');
    });

    // 面板尺寸拖拽调节
    let resizing = null;
    $('#resize-handle').addEventListener('mousedown', (e) => {
      e.preventDefault();
      resizing = { x: e.clientX, w: $('#calendar-panel').offsetWidth };
      document.body.style.cursor = 'nwse-resize';
    });
    document.addEventListener('mousemove', (e) => {
      if (resizing) {
        const w = Math.max(400, Math.min(820, Math.round(resizing.w + (e.clientX - resizing.x))));
        document.documentElement.style.setProperty('--panel-w', w + 'px');
        state.settings.panelWidth = w;
      }
    });
    document.addEventListener('mouseup', () => {
      if (!resizing) return;
      resizing = null;
      document.body.style.cursor = '';
      saveState();
    });

    // 鼠标穿透：仅在 UI 元素上接收鼠标，透明区域穿透到桌面（仅主窗口的全屏透明层需要）
    document.addEventListener('mousemove', (e) => {
      if (!api.isElectron || IS_DESKTOP) return;
      if (islandDragging) return; // 拖动灵动岛期间保持可交互
      const ignore = !e.target.closest('.interactive');
      if (ignore !== lastIgnore) {
        lastIgnore = ignore;
        api.setIgnoreMouseEvents(ignore);
      }
    });

    // 指针离开菜单与灵动岛后自动收起右键菜单
    let menuCloseTimer = 0;
    document.addEventListener('mousemove', (e) => {
      const menu = $('#island-menu');
      if (!menu || menu.classList.contains('hidden')) return;
      if (e.target.closest && e.target.closest('#island-menu, #dynamic-island')) {
        clearTimeout(menuCloseTimer); menuCloseTimer = 0;
        return;
      }
      if (!menuCloseTimer) {
        menuCloseTimer = setTimeout(() => { menuCloseTimer = 0; closeIslandMenu(); }, 300);
      }
    });

    // 窗口尺寸变化时重新约束灵动岛位置
    window.addEventListener('resize', () => {
      if (IS_DESKTOP || !api.isElectron) return;
      applyIslandPosition(islandEditing && islandPos ? islandPos : getSavedIslandPos());
    });

    // 键盘：Esc 关闭 / 移动位置时 Esc 取消、Enter 确认
    document.addEventListener('keydown', (e) => {
      const tag = ((e.target && e.target.tagName) || '').toLowerCase();
      const inField = tag === 'input' || tag === 'textarea';
      if (islandEditing) {
        if (e.key === 'Escape') { e.preventDefault(); cancelIslandMove(); return; }
        if (e.key === 'Enter' && !inField) { e.preventDefault(); confirmIslandMove(); return; }
      }
      if (e.key === 'Escape') {
        if (!$('#island-menu').classList.contains('hidden')) { closeIslandMenu(); return; }
        if (anyModalOpen()) {
          const overlays = $$('.modal-overlay:not(.hidden)');
          closeModal(overlays[overlays.length - 1].id);
        } else if ($('#other-popover').classList.contains('show')) {
          $('#other-popover').classList.remove('show');
        } else setOpen(false);
        return;
      }
      if (!api.isElectron && matchShortcut(e, state.settings.shortcut)) {
        e.preventDefault();
        toggleCalendar();
      }
    });

    api.onToggleCalendar(toggleCalendar);
  }

  let lastIgnore = null;
  function matchShortcut(e, shortcut) {
    const need = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
    String(shortcut).toLowerCase().split('+').forEach((part) => {
      const p = part.trim();
      if (p === 'ctrl' || p === 'control') need.ctrl = true;
      else if (p === 'alt' || p === 'option') need.alt = true;
      else if (p === 'shift') need.shift = true;
      else if (p === 'meta' || p === 'cmd' || p === 'win') need.meta = true;
      else need.key = p;
    });
    return e.ctrlKey === need.ctrl && e.altKey === need.alt &&
      e.shiftKey === need.shift && e.metaKey === need.meta &&
      (!need.key || e.key.toLowerCase() === need.key);
  }

  function renderAll() { renderCalendar(); updateIsland(); }

  // ---------- 桌面日历窗口：尺寸自适应（窗口高度始终刚好包住卡片，不多留透明空白、不裁切） ----------
  let gripDragging = false;
  function fitDesktopHeight() {
    if (!IS_DESKTOP || gripDragging || !api.isElectron || !api.widgetSetBounds || !api.widgetGetBounds) return;
    const panel = $('#calendar-panel');
    if (!panel) return;
    // 卡片已铺满窗口（--card-inset:0），无需额外留边
    const need = Math.ceil(panel.getBoundingClientRect().height);
    Promise.resolve(api.widgetGetBounds()).then((cur) => {
      if (!cur || gripDragging) return;
      if (Math.abs(cur.height - need) <= 2) return;
      api.widgetSetBounds({ x: cur.x, y: cur.y, width: cur.width, height: need });
    }).catch(() => {});
  }
  let fitQueued = false;
  function scheduleFitDesktop() {
    if (!IS_DESKTOP || fitQueued) return;
    fitQueued = true;
    requestAnimationFrame(() => { fitQueued = false; fitDesktopHeight(); });
  }

  // ---------- 桌面日历窗口：八向缩放控制柄（等比缩放，卡片比例不变） ----------
  function setupWindowGrips() {
    if (!IS_DESKTOP || !api.isElectron || !api.widgetSetBounds || !api.widgetGetBounds) return;
    const MIN_W = 380, MIN_H = 340;
    let rafId = 0;
    let pending = null;
    const flush = () => {
      rafId = 0;
      if (pending) { api.widgetSetBounds(pending); pending = null; }
    };
    ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].forEach((dir) => {
      const grip = document.createElement('div');
      grip.className = 'win-grip ' + dir;
      grip.title = '拖动调整窗口大小';
      document.body.appendChild(grip);
      grip.addEventListener('pointerdown', async (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        try { grip.setPointerCapture(e.pointerId); } catch (_) {}
        let start;
        try { start = await api.widgetGetBounds(); } catch (_) { start = null; }
        if (!start) return;
        gripDragging = true;
        const sx = e.screenX, sy = e.screenY;
        const onMove = (ev) => {
          const dx = ev.screenX - sx, dy = ev.screenY - sy;
          // 等比缩放：拖水平边以宽度为准，拖上下边以高度为准，另一边按当前卡片高宽比推导，
          // 这样缩放时界面比例始终和弹窗一致，不会把月历格子拉变形
          const ratio = start.height / start.width;
          const horiz = dir.includes('e') || dir.includes('w');
          let width, height;
          if (horiz) {
            width = Math.max(MIN_W, dir.includes('e') ? start.width + dx : start.width - dx);
            height = Math.round(width * ratio);
          } else {
            height = Math.max(MIN_H, dir.includes('s') ? start.height + dy : start.height - dy);
            width = Math.max(MIN_W, Math.round(height / ratio));
            height = Math.round(width * ratio);
          }
          let x = start.x, y = start.y;
          if (dir.includes('w')) x = start.x + start.width - width;
          else if (!horiz) x = start.x + Math.round((start.width - width) / 2);
          if (dir.includes('n')) y = start.y + start.height - height;
          pending = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
          if (!rafId) rafId = requestAnimationFrame(flush);
        };
        const onUp = () => {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onUp);
          try { grip.releasePointerCapture(e.pointerId); } catch (_) {}
          flush();
          gripDragging = false;
          scheduleFitDesktop();
        };
        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onUp);
      });
    });
  }

  function init() {
    if (IS_DESKTOP) document.body.classList.add('desktop-mode');
    if (!api.isElectron) document.body.classList.add('preview');
    $$('.modal-overlay').forEach((o) => o.classList.add('interactive'));
    applySettings();
    renderAll();
    bindEvents();
    if (IS_DESKTOP) {
      // 桌面日历：与弹窗同一套界面/功能，常驻展开，可拖动可缩放
      document.title = '日富一日 · 桌面日历';
      const cb = $('#collapse-btn');
      if (cb) { cb.title = '关闭桌面日历'; cb.setAttribute('aria-label', '关闭桌面日历'); }
      setupWindowGrips();
      setOpen(true);
      // 窗口高度始终贴合卡片内容：换月（5/6 行）、日程同步、窗口缩放时自动校正
      window.addEventListener('resize', scheduleFitDesktop);
      if (window.ResizeObserver) new ResizeObserver(scheduleFitDesktop).observe($('#calendar-panel'));
      setTimeout(fitDesktopHeight, 80);
    } else {
      updateIsland();
      setInterval(updateIsland, 15000);
      setInterval(checkReminders, 15000);
      checkReminders();
      if (!api.isElectron) setTimeout(() => setOpen(true), 420); // 浏览器预览默认展开
    }

    // 跨周后自动轮换大小周（主窗口与桌面小窗都检查，结果一致）
    setInterval(() => {
      if (!state.settings.bigSmallWeek) return;
      if (normalizeBigSmallWeek()) { saveState(); applySettings(); renderCalendar(); }
    }, 60000);

    // 跨天检测：过 0 点后自动把日历刷新到今天（主窗口 + 桌面小窗都执行）
    // 原逻辑只在初始化/增删改日程/手动切月/跨周时重绘日历，缺少跨天触发，
    // 导致过了午夜"今天"高亮停在昨天、跨月时视图仍指向上个月。
    let _lastDayKey = todayKey();
    setInterval(() => {
      const nowKey = todayKey();
      if (nowKey === _lastDayKey) return;
      const prevKey = _lastDayKey;
      _lastDayKey = nowKey;

      const t = new Date();
      // 仅当用户原本停在"昨天所在月"时跟随切到新月份；
      // 若用户主动翻到别的月份浏览，则不打扰
      if (view.year === Number(prevKey.slice(0, 4)) &&
          view.month === Number(prevKey.slice(5, 7)) - 1) {
        view.year = t.getFullYear();
        view.month = t.getMonth();
      }
      renderCalendar();   // 重绘网格，"今天"高亮移到新的一天
      updateIsland();     // 更新灵动岛日期 / 今日日程
      checkReminders();
    }, 30000);            // 每 30 秒检查一次

    // Electron：以主进程共享数据源为准，接收其它窗口的同步
    if (api.isElectron && api.storeGet) {
      api.storeGet().then((shared) => {
        if (!shared) return;
        // 判断共享源是否还是全新状态（缺少主窗口管理的 theme 字段）
        const sharedFresh = !shared.settings || shared.settings.theme === undefined;
        const localHasData = Object.keys(state.events || {}).length > 0 ||
          (state.settings && state.settings.theme !== undefined &&
           JSON.stringify(state.settings) !== JSON.stringify(DEFAULT_STATE.settings));
        if (sharedFresh && localHasData) {
          // 旧版 localStorage 数据迁移：把本地已有日程/设置推送到共享源
          saveState();
          return;
        }
        applySharedState(shared);
      }).catch(() => {});
      api.onStoreChanged((shared) => applySharedState(shared));
      if (!IS_DESKTOP) {
        // 开机启动：以系统登录项的真实状态为准（未打包的开发模式返回 null，忽略）
        if (api.autostartGet) {
          api.autostartGet().then((on) => {
            if (typeof on !== 'boolean') return;
            if (!!state.settings.autoLaunch !== on) {
              state.settings.autoLaunch = on;
              saveState();
              applySettings();
            }
          }).catch(() => {});
        }
        // 桌面窗口点击日期 → 展开面板并打开编辑器（仅主窗口需要）
        api.onOpenEditorAt((date) => {
          if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
          const [y, m] = date.split('-').map(Number);
          view.year = y; view.month = m - 1;
          renderCalendar();
          setOpen(true);
          openEditor(date);
        });
      }
    }
  }

  init();
})();
