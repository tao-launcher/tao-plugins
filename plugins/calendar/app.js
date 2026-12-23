import { tao } from "./sdk.js";
import {
  MAX_SUPPORTED_YEAR,
  MIN_SUPPORTED_YEAR,
  WEEKDAYS_CN,
  dnToYmd,
  getDayOfYear,
  getFestivalsOnDate,
  getIsoWeek,
  getLunarDate,
  getMonthLunarSpan,
  getNextSolarTerm,
  getSolarTermOnDate,
  getTodayCountdown,
  getTodayYmd,
  pad2,
  ymdKey,
  ymdToDn,
} from "./lunar.js";
import {
  buildFallbackHolidayStore,
  buildHolidayIndex,
  fetchHolidayYear,
  parseInitialCalendarQuery,
  shouldAutoRefreshYear,
  validateStoredHolidayYear,
} from "./holidays.js";

const PREFS_KEY = "calendar_prefs_v1";
const HOLIDAYS_KEY = "calendar_holidays_v1";
const LOCAL_PREFS_KEY = "com.tao.calendar.prefs_v1";
const LOCAL_HOLIDAYS_KEY = "com.tao.calendar.holidays_v1";

const ERROR_COOLDOWN_MS = 5 * 60_000;
const UNPUBLISHED_COOLDOWN_MS = 12 * 3_600_000;

/* DOM references */
const headerYmEl = document.getElementById("header-ym");
const headerLunarSpanEl = document.getElementById("header-lunar-span");
const btnYmTriggerEl = document.getElementById("btn-ym-trigger");
const ymPopoverEl = document.getElementById("ym-popover");
const ymYearInputEl = document.getElementById("ym-year-input");
const ymMonthsEl = document.getElementById("ym-months");
const ymQuickButtonsEl = document.getElementById("ym-quick-buttons");

const btnWeekMonEl = document.getElementById("btn-week-mon");
const btnWeekSunEl = document.getElementById("btn-week-sun");
const weekdayRowEl = document.getElementById("weekday-row");
const daysGridEl = document.getElementById("days-grid");

const detailDateMainEl = document.getElementById("detail-date-main");
const detailRelEl = document.getElementById("detail-rel");
const detailSubMetaEl = document.getElementById("detail-sub-meta");
const detailLunarMainEl = document.getElementById("detail-lunar-main");
const detailGanzhiEl = document.getElementById("detail-ganzhi");
const detailTagsEl = document.getElementById("detail-tags");
const detailTermHintEl = document.getElementById("detail-term-hint");
const detailYearStatsEl = document.getElementById("detail-year-stats");

const holidayTitleEl = document.getElementById("holiday-title");
const syncStatusPillEl = document.getElementById("sync-status-pill");
const syncLabelEl = document.getElementById("sync-label");
const btnRefreshHolidaysEl = document.getElementById("btn-refresh-holidays");
const nextHolidayStripEl = document.getElementById("next-holiday-strip");
const mosaicCardEl = document.getElementById("mosaic-card");
const toastEl = document.getElementById("toast");

let isHostConnected = false;
let toastTimer = null;
let savePrefsTimer = null;
let saveHolidaysTimer = null;
let countdownTimer = null;
let mosaicCountdownValueEl = null;

let today = getTodayYmd();
let todayDn = ymdToDn(today.year, today.month, today.day);

const state = {
  viewYear: today.year,
  viewMonth: today.month,
  selected: { ...today },
  weekStartsOn: 1,
  pickerYear: today.year,
};

// year string -> holiday year record (built-in + cached/live overrides)
const holidayRecords = buildFallbackHolidayStore();
let holidayIndex = buildHolidayIndex(holidayRecords);

// Per-year transient sync tracking
const inFlightYears = new Set();
const yearSyncStatus = new Map(); // year -> { state: "loading"|"unpublished"|"error", message, retryAt }

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function showToast(msg) {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.classList.add("is-visible");
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("is-visible");
  }, 1800);
}

async function copyText(text, label) {
  if (!text) return;
  try {
    if (isHostConnected) {
      await tao.clipboard.writeText(text);
    } else {
      await navigator.clipboard.writeText(text);
    }
    showToast(label || `已复制 ${text}`);
  } catch {
    showToast("复制失败，请检查剪贴板权限");
  }
}

function hydratePrefs(saved) {
  if (!saved || typeof saved !== "object") return;
  if (saved.weekStartsOn === 0 || saved.weekStartsOn === 1) {
    state.weekStartsOn = saved.weekStartsOn;
  }
}

function hydrateHolidays(saved) {
  if (!saved || typeof saved !== "object" || !saved.years) return;
  let changed = false;
  for (const [yearKey, rawRecord] of Object.entries(saved.years)) {
    const validated = validateStoredHolidayYear(rawRecord, yearKey);
    if (!validated) continue;
    holidayRecords[yearKey] = validated;
    changed = true;
  }
  if (changed) {
    holidayIndex = buildHolidayIndex(holidayRecords);
  }
}

function scheduleSavePrefs() {
  clearTimeout(savePrefsTimer);
  savePrefsTimer = setTimeout(() => {
    const payload = { version: 1, weekStartsOn: state.weekStartsOn };
    if (isHostConnected) {
      void tao.storage.setJSON(PREFS_KEY, payload).catch(() => {});
    } else {
      try {
        localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    }
  }, 160);
}

function scheduleSaveHolidays() {
  clearTimeout(saveHolidaysTimer);
  saveHolidaysTimer = setTimeout(() => {
    const persistedYears = {};
    for (const [yearKey, record] of Object.entries(holidayRecords)) {
      if (record.source === "live" || record.source === "cache") {
        persistedYears[yearKey] = {
          year: record.year,
          sourceLabel: record.sourceLabel,
          fetchedAt: record.fetchedAt,
          notice: record.notice,
          items: record.items.map((item) => ({
            id: item.id,
            name: item.name,
            shortName: item.shortName,
            offDays: item.offDays,
            workdays: item.workdays,
          })),
        };
      }
    }
    const payload = { version: 1, years: persistedYears };
    if (isHostConnected) {
      void tao.storage.setJSON(HOLIDAYS_KEY, payload).catch(() => {});
    } else {
      try {
        localStorage.setItem(LOCAL_HOLIDAYS_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    }
  }, 200);
}

function formatSyncTime(ts) {
  if (!ts) return "";
  const dt = new Date(ts);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
}

function getNextHolidayRecord() {
  return holidayIndex.holidays.find((h) => h.endDn >= todayDn) || null;
}

function updateSyncIndicator() {
  const nextHoliday = getNextHolidayRecord();
  const y = nextHoliday ? nextHoliday.year : today.year;
  const record = holidayRecords[String(y)];
  const syncMeta = yearSyncStatus.get(y);

  syncStatusPillEl.className = "sync-pill";
  const isBusy = inFlightYears.has(today.year) || inFlightYears.has(today.year + 1) || inFlightYears.has(y);
  btnRefreshHolidaysEl.classList.toggle("is-spinning", isBusy);

  if (isBusy) {
    syncStatusPillEl.classList.add("is-loading");
    syncLabelEl.textContent = "同步中";
    syncStatusPillEl.title = `正在从 CDN 获取 ${y} 年法定节假日数据…`;
    return;
  }

  if (record?.source === "live") {
    syncStatusPillEl.classList.add("is-live");
    syncLabelEl.textContent = "在线";
    syncStatusPillEl.title = `${record.notice} · 来源 ${record.sourceLabel}（${formatSyncTime(record.fetchedAt)}）`;
    return;
  }

  if (record?.source === "cache") {
    syncStatusPillEl.classList.add("is-cache");
    syncLabelEl.textContent = syncMeta?.state === "error" ? "缓存(离线)" : "缓存";
    syncStatusPillEl.title = syncMeta?.state === "error"
      ? `在线同步失败：${syncMeta.message}；当前使用缓存（${formatSyncTime(record.fetchedAt)}）`
      : `${record.notice} · 本地缓存（${formatSyncTime(record.fetchedAt)}）`;
    return;
  }

  if (record?.source === "builtin") {
    syncLabelEl.textContent = "内置";
    syncStatusPillEl.title = syncMeta?.state === "error"
      ? `在线同步失败：${syncMeta.message}；当前使用内置 ${record.notice}`
      : `当前使用内置 ${record.notice}`;
    return;
  }

  if (syncMeta?.state === "unpublished") {
    syncLabelEl.textContent = "未发布";
    syncStatusPillEl.title = `${y} 年官方放假安排暂未发布或未收录`;
    return;
  }

  if (syncMeta?.state === "error") {
    syncStatusPillEl.classList.add("is-error");
    syncLabelEl.textContent = "同步失败";
    syncStatusPillEl.title = `获取 ${y} 年假期失败：${syncMeta.message}`;
    return;
  }

  syncLabelEl.textContent = "未收录";
  syncStatusPillEl.title = `点击右侧刷新按钮尝试获取 ${y} 年假期数据`;
}

async function syncHolidayYear(year, { force = false, silent = true } = {}) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2007 || y > today.year + 2) {
    if (!silent) showToast(`${y} 年暂无官方节假日数据源`);
    return;
  }
  if (inFlightYears.has(y)) return;

  const existing = holidayRecords[String(y)];
  const meta = yearSyncStatus.get(y);
  if (!force) {
    if (meta && meta.retryAt > Date.now()) return;
    if (!shouldAutoRefreshYear(y, existing, today)) return;
  }

  inFlightYears.add(y);
  updateSyncIndicator();

  const res = await fetchHolidayYear(y, {
    useHostFetch: isHostConnected,
    timeoutMs: 4500,
  });

  inFlightYears.delete(y);

  if (res.status === "ok") {
    holidayRecords[String(y)] = res.record;
    holidayIndex = buildHolidayIndex(holidayRecords);
    yearSyncStatus.delete(y);
    scheduleSaveHolidays();
    if (!silent) showToast(`已同步 ${y} 年假期数据（${res.record.sourceLabel}）`);
  } else if (res.status === "unpublished") {
    yearSyncStatus.set(y, {
      state: "unpublished",
      message: "暂未发布",
      retryAt: Date.now() + UNPUBLISHED_COOLDOWN_MS,
    });
    if (!silent) showToast(`${y} 年官方放假安排暂未发布`);
  } else {
    yearSyncStatus.set(y, {
      state: "error",
      message: res.error,
      retryAt: Date.now() + ERROR_COOLDOWN_MS,
    });
    if (!silent) showToast(`同步 ${y} 年假期失败：${res.error}`);
  }

  renderAll();
}

function getQuickJumpYears() {
  const set = new Set([today.year - 1, today.year, today.year + 1]);
  for (const key of Object.keys(holidayRecords)) {
    const yr = Number(key);
    if (Number.isInteger(yr) && yr >= today.year - 2 && yr <= today.year + 2) {
      set.add(yr);
    }
  }
  return [...set].sort((a, b) => a - b).slice(-4);
}

/* =========================================================================
 * 渲染逻辑
 * ========================================================================= */
function renderWeekHeader() {
  const labels =
    state.weekStartsOn === 1
      ? [
          { t: "一", wk: false },
          { t: "二", wk: false },
          { t: "三", wk: false },
          { t: "四", wk: false },
          { t: "五", wk: false },
          { t: "六", wk: true },
          { t: "日", wk: true },
        ]
      : [
          { t: "日", wk: true },
          { t: "一", wk: false },
          { t: "二", wk: false },
          { t: "三", wk: false },
          { t: "四", wk: false },
          { t: "五", wk: false },
          { t: "六", wk: true },
        ];
  weekdayRowEl.replaceChildren(
    ...labels.map((item) =>
      createEl("div", `weekday-cell${item.wk ? " is-weekend" : ""}`, item.t),
    ),
  );
  btnWeekMonEl.classList.toggle("is-active", state.weekStartsOn === 1);
  btnWeekSunEl.classList.toggle("is-active", state.weekStartsOn === 0);
}

function chooseCellSubLabel(lunar, term, schedule, festivals) {
  if (schedule && schedule.type === "rest") {
    if (festivals.includes("除夕")) return { text: "除夕", kind: "is-holiday" };
    if (festivals.includes("春节")) return { text: "春节", kind: "is-holiday" };
    if (festivals.includes("元旦")) return { text: "元旦", kind: "is-holiday" };
    if (term?.name === "清明") return { text: "清明", kind: "is-holiday" };
    if (festivals.includes("劳动节")) return { text: "劳动节", kind: "is-holiday" };
    if (festivals.includes("端午节")) return { text: "端午", kind: "is-holiday" };
    if (festivals.includes("中秋节")) return { text: "中秋", kind: "is-holiday" };
    if (festivals.includes("国庆节")) return { text: "国庆", kind: "is-holiday" };
  }
  if (term) return { text: term.name, kind: "is-term" };
  if (festivals.length > 0) {
    const label = festivals[0].replace(/节$/, (m) =>
      festivals[0].length >= 4 ? "" : m,
    );
    return { text: label, kind: "is-fest" };
  }
  if (lunar) {
    if (lunar.day === 1) {
      return { text: lunar.monthLabel, kind: "is-lunar-month" };
    }
    return { text: lunar.dayLabel, kind: "" };
  }
  return { text: "", kind: "" };
}

function renderMonthGrid() {
  const y = state.viewYear;
  const m = state.viewMonth;
  headerYmEl.textContent = `${y} 年 ${m} 月`;
  headerLunarSpanEl.textContent = getMonthLunarSpan(y, m);

  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const leadingOffset = (firstWeekday - state.weekStartsOn + 7) % 7;
  const firstCellDn = ymdToDn(y, m, 1) - leadingOffset;
  const selectedDn = ymdToDn(
    state.selected.year,
    state.selected.month,
    state.selected.day,
  );

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < 42; i++) {
    const dn = firstCellDn + i;
    const d = dnToYmd(dn);
    const key = ymdKey(d.year, d.month, d.day);
    const inMonth = d.year === y && d.month === m;
    const isWeekend = d.weekday === 0 || d.weekday === 6;
    const isToday = dn === todayDn;
    const isSelected = dn === selectedDn;

    const lunar = getLunarDate(d.year, d.month, d.day);
    const term = getSolarTermOnDate(d.year, d.month, d.day);
    const schedule = holidayIndex.scheduleMap.get(key) || null;
    const festivals = getFestivalsOnDate(d.year, d.month, d.day, lunar);
    const sub = chooseCellSubLabel(lunar, term, schedule, festivals);

    const classes = ["day-cell"];
    if (!inMonth) classes.push("is-other-month");
    if (isWeekend) classes.push("is-weekend");
    if (schedule?.type === "rest") classes.push("is-rest");
    if (schedule?.type === "work") classes.push("is-work");
    if (isToday) classes.push("is-today");
    if (isSelected) classes.push("is-selected");

    const btn = createEl("button", classes.join(" "));
    btn.type = "button";
    btn.setAttribute("role", "gridcell");
    btn.setAttribute("aria-selected", String(isSelected));
    btn.dataset.dn = String(dn);

    const tooltipParts = [
      `${d.year}年${d.month}月${d.day}日 ${WEEKDAYS_CN[d.weekday]}`,
    ];
    if (lunar) tooltipParts.push(`农历${lunar.monthLabel}${lunar.dayLabel}`);
    if (schedule?.type === "rest") tooltipParts.push(`${schedule.holiday.name}放假`);
    if (schedule?.type === "work") {
      tooltipParts.push(`${schedule.holiday.name}调休上班`);
    }
    if (term) tooltipParts.push(`节气：${term.name} ${term.timeStr}`);
    if (festivals.length) tooltipParts.push(festivals.join("、"));
    btn.title = tooltipParts.join(" · ");

    if (schedule) {
      btn.appendChild(
        createEl(
          "span",
          `day-badge ${schedule.type === "rest" ? "is-rest" : "is-work"}`,
          schedule.type === "rest" ? "休" : "班",
        ),
      );
    }

    btn.appendChild(createEl("span", "day-num", String(d.day)));
    btn.appendChild(createEl("span", `day-sub ${sub.kind}`, sub.text));

    btn.addEventListener("click", () => selectDayNumber(dn));
    fragment.appendChild(btn);
  }
  daysGridEl.replaceChildren(fragment);
}

function formatRelativeLabel(dn) {
  const diff = dn - todayDn;
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff === -1) return "昨天";
  if (diff === 2) return "后天";
  if (diff === -2) return "前天";
  return diff > 0 ? `${diff} 天后` : `${Math.abs(diff)} 天前`;
}

function renderDetailCard() {
  const { year: y, month: m, day: d } = state.selected;
  const dn = ymdToDn(y, m, d);
  const weekday = dnToYmd(dn).weekday;
  const key = ymdKey(y, m, d);
  const lunar = getLunarDate(y, m, d);
  const term = getSolarTermOnDate(y, m, d);
  const schedule = holidayIndex.scheduleMap.get(key) || null;
  const festivals = getFestivalsOnDate(y, m, d, lunar);

  detailDateMainEl.textContent = `${m} 月 ${d} 日`;
  detailRelEl.textContent = formatRelativeLabel(dn);
  detailSubMetaEl.textContent = `${y} 年 · ${WEEKDAYS_CN[weekday]}`;

  if (lunar) {
    detailLunarMainEl.textContent = `农历${lunar.monthLabel}${lunar.dayLabel}${lunar.isChuxi ? "（除夕）" : ""}`;
    detailGanzhiEl.textContent = `${lunar.gzYear}年【${lunar.zodiac}】 · ${lunar.gzMonth}月 · ${lunar.gzDay}日`;
  } else {
    detailLunarMainEl.textContent = "—";
    detailGanzhiEl.textContent = "";
  }

  const tags = [];
  if (schedule?.type === "rest") {
    const h = schedule.holiday;
    tags.push(
      createEl(
        "div",
        "status-banner is-rest",
        `休 · ${h.name}假期（${h.rangeLabel}，共 ${h.days} 天）`,
      ),
    );
  } else if (schedule?.type === "work") {
    tags.push(
      createEl(
        "div",
        "status-banner is-work",
        `班 · ${schedule.holiday.name}调休补班工作日`,
      ),
    );
  }

  if (term) {
    tags.push(
      createEl(
        "div",
        "status-banner is-term",
        `节气 · ${term.name}（${term.timeStr} 交节）`,
      ),
    );
  } else if (festivals.length > 0) {
    const label = festivals.filter((f) => {
      if (schedule?.type === "rest") {
        if (f === "除夕" || schedule.holiday.name.includes(f)) return false;
      }
      return true;
    });
    if (label.length > 0) {
      tags.push(
        createEl("div", "status-banner is-term", `节日 · ${label.join(" / ")}`),
      );
    }
  }

  detailTagsEl.replaceChildren(...tags);

  const nextTerm = getNextSolarTerm(y, m, d);
  detailTermHintEl.textContent = nextTerm
    ? `距${nextTerm.name}还有 ${nextTerm.diffDays} 天（${nextTerm.month}/${nextTerm.day}）`
    : "";
  detailYearStatsEl.textContent = `第 ${getIsoWeek(y, m, d)} 周 · 第 ${getDayOfYear(y, m, d)} 天`;
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

// 强绑定真实 today，不随左侧选中日期或翻月/翻年变化。
function renderMosaicCard() {
  const y = today.year;
  const totalDays = isLeapYear(y) ? 366 : 365;
  const startDn = ymdToDn(y, 1, 1);
  const elapsedDays = todayDn - startDn + 1;
  const remainingDays = Math.max(0, totalDays - elapsedDays);
  const pct = ((elapsedDays / totalDays) * 100).toFixed(1);

  const head = createEl("div", "mosaic-head");
  const titleWrap = createEl("div", "mosaic-title-wrap");
  titleWrap.appendChild(createEl("span", "mosaic-title", `${y} 年已过`));
  titleWrap.appendChild(createEl("span", "mosaic-pct", `${pct}%`));
  head.appendChild(titleWrap);
  head.appendChild(
    createEl("span", "mosaic-stats", `${elapsedDays} / ${totalDays} 天 · 剩 ${remainingDays} 天`),
  );

  const grid = createEl("div", "mosaic-grid");
  grid.setAttribute("role", "img");
  grid.setAttribute(
    "aria-label",
    `${y} 年已过 ${elapsedDays} 天，共 ${totalDays} 天（${pct}%）`,
  );
  const frag = document.createDocumentFragment();
  for (let i = 0; i < totalDays; i++) {
    const dn = startDn + i;
    let cls = "mosaic-cell is-future";
    if (dn === todayDn) cls = "mosaic-cell is-today";
    else if (dn < todayDn) cls = "mosaic-cell is-past";
    frag.appendChild(createEl("span", cls));
  }
  grid.appendChild(frag);

  const footer = createEl("div", "mosaic-footer");

  const countdown = createEl("div", "mosaic-countdown");
  countdown.title = "距离今日结束（次日 00:00）剩余时间";
  countdown.appendChild(createEl("span", "mosaic-countdown-label", "今日剩"));
  const countdownVal = createEl(
    "span",
    "mosaic-countdown-time",
    getTodayCountdown().text,
  );
  countdown.appendChild(countdownVal);
  mosaicCountdownValueEl = countdownVal;

  const legend = createEl("div", "mosaic-legend");
  for (const [dotCls, label] of [
    ["is-past", "已过"],
    ["is-today", "今天"],
    ["is-future", "未到"],
  ]) {
    const item = createEl("span", "mosaic-legend-item");
    item.appendChild(createEl("span", `mosaic-legend-dot ${dotCls}`));
    item.appendChild(document.createTextNode(label));
    legend.appendChild(item);
  }

  footer.append(countdown, legend);
  mosaicCardEl.replaceChildren(head, grid, footer);
}

function syncTodayClock() {
  const now = new Date();
  const nextToday = getTodayYmd(now);
  const nextTodayDn = ymdToDn(nextToday.year, nextToday.month, nextToday.day);
  if (nextTodayDn !== todayDn) {
    const yearChanged = nextToday.year !== today.year;
    today = nextToday;
    todayDn = nextTodayDn;
    renderAll();
    if (yearChanged) {
      void syncHolidayYear(today.year, { silent: true });
      void syncHolidayYear(today.year + 1, { silent: true });
    }
  }
  if (mosaicCountdownValueEl) {
    mosaicCountdownValueEl.textContent = getTodayCountdown(now).text;
  }
  return now;
}

function scheduleCountdownTick() {
  clearTimeout(countdownTimer);
  countdownTimer = null;
  if (document.hidden) return;
  const now = syncTodayClock();
  const delay = 1000 - now.getMilliseconds() + 20;
  countdownTimer = setTimeout(scheduleCountdownTick, delay);
}

// 强绑定真实 today，只展示距离今天最近且尚未结束的那一个假期。
function renderHolidayCard() {
  holidayTitleEl.textContent = "最近假期";
  updateSyncIndicator();

  const nextHoliday = getNextHolidayRecord();
  if (nextHoliday) {
    nextHolidayStripEl.hidden = false;
    const left = createEl("span");
    const displayName =
      nextHoliday.year !== today.year
        ? `${nextHoliday.year} ${nextHoliday.name}`
        : nextHoliday.name;
    if (todayDn >= nextHoliday.startDn && todayDn <= nextHoliday.endDn) {
      left.appendChild(createEl("strong", "", `正在放假：${displayName}`));
      const remain = nextHoliday.endDn - todayDn + 1;
      nextHolidayStripEl.replaceChildren(
        left,
        createEl("span", "next-holiday-days", `剩 ${remain} 天`),
      );
    } else {
      const diff = nextHoliday.startDn - todayDn;
      left.append("下一假期：");
      left.appendChild(createEl("strong", "", displayName));
      left.append(`（${nextHoliday.days}天）`);
      nextHolidayStripEl.replaceChildren(
        left,
        createEl("span", "next-holiday-days", `${diff} 天后`),
      );
    }
    nextHolidayStripEl.dataset.jumpDn = String(nextHoliday.startDn);
  } else {
    nextHolidayStripEl.hidden = true;
  }

  renderMosaicCard();
}

function renderMonthPicker() {
  ymYearInputEl.value = String(state.pickerYear);
  const frag = document.createDocumentFragment();
  for (let mo = 1; mo <= 12; mo++) {
    const active = state.pickerYear === state.viewYear && mo === state.viewMonth;
    const btn = createEl("button", `ym-month-btn${active ? " is-active" : ""}`, `${mo}月`);
    btn.type = "button";
    btn.addEventListener("click", () => {
      state.viewYear = state.pickerYear;
      state.viewMonth = mo;
      const maxDay = new Date(Date.UTC(state.viewYear, mo, 0)).getUTCDate();
      state.selected = {
        year: state.viewYear,
        month: mo,
        day: Math.min(state.selected.day, maxDay),
      };
      closeYmPicker();
      renderAll();
      void syncHolidayYear(state.viewYear, { silent: true });
    });
    frag.appendChild(btn);
  }
  ymMonthsEl.replaceChildren(frag);

  const quickFrag = document.createDocumentFragment();
  for (const yr of getQuickJumpYears()) {
    const btn = createEl("button", "tao-btn tao-btn-xs", String(yr));
    btn.type = "button";
    btn.addEventListener("click", () => {
      state.pickerYear = yr;
      renderMonthPicker();
    });
    quickFrag.appendChild(btn);
  }
  ymQuickButtonsEl.replaceChildren(quickFrag);
}

function renderAll() {
  renderWeekHeader();
  renderMonthGrid();
  renderDetailCard();
  renderHolidayCard();
}

/* =========================================================================
 * 交互与导航
 * ========================================================================= */
function selectDayNumber(dn) {
  const next = dnToYmd(dn);
  if (next.year < MIN_SUPPORTED_YEAR || next.year > MAX_SUPPORTED_YEAR) return;
  const yearChanged = next.year !== state.viewYear;
  state.selected = { year: next.year, month: next.month, day: next.day };
  state.viewYear = next.year;
  state.viewMonth = next.month;
  renderAll();
  if (yearChanged) {
    void syncHolidayYear(next.year, { silent: true });
  }
}

function shiftMonth(delta) {
  const d = new Date(Date.UTC(state.viewYear, state.viewMonth - 1 + delta, 1));
  const nextY = d.getUTCFullYear();
  const nextM = d.getUTCMonth() + 1;
  if (nextY < MIN_SUPPORTED_YEAR || nextY > MAX_SUPPORTED_YEAR) return;
  const yearChanged = nextY !== state.viewYear;
  state.viewYear = nextY;
  state.viewMonth = nextM;
  const maxDay = new Date(Date.UTC(nextY, nextM, 0)).getUTCDate();
  state.selected = {
    year: nextY,
    month: nextM,
    day: Math.min(state.selected.day, maxDay),
  };
  renderAll();
  if (yearChanged) {
    void syncHolidayYear(nextY, { silent: true });
  }
}

function jumpToday() {
  const now = getTodayYmd();
  today = now;
  todayDn = ymdToDn(now.year, now.month, now.day);
  state.viewYear = now.year;
  state.viewMonth = now.month;
  state.selected = { ...now };
  closeYmPicker();
  renderAll();
}

function openYmPicker() {
  state.pickerYear = state.viewYear;
  renderMonthPicker();
  ymPopoverEl.hidden = false;
  btnYmTriggerEl.setAttribute("aria-expanded", "true");
}

function closeYmPicker() {
  ymPopoverEl.hidden = true;
  btnYmTriggerEl.setAttribute("aria-expanded", "false");
}

function applyInitialQuery(query) {
  const parsed = parseInitialCalendarQuery(query);
  if (!parsed) return;
  if (parsed.today) {
    jumpToday();
    return;
  }
  if (parsed.holidayKeyword) {
    const match =
      holidayIndex.holidays.find(
        (h) => h.endDn >= todayDn && h.name.includes(parsed.holidayKeyword),
      ) ||
      [...holidayIndex.holidays]
        .reverse()
        .find((h) => h.name.includes(parsed.holidayKeyword));
    if (match) selectDayNumber(match.startDn);
    return;
  }
  const month = parsed.month ?? 1;
  const day = parsed.day ?? 1;
  selectDayNumber(ymdToDn(parsed.year, month, day));
}

btnYmTriggerEl.addEventListener("click", (e) => {
  e.stopPropagation();
  if (ymPopoverEl.hidden) openYmPicker();
  else closeYmPicker();
});

ymPopoverEl.addEventListener("click", (e) => e.stopPropagation());
document.addEventListener("click", () => {
  if (!ymPopoverEl.hidden) closeYmPicker();
});

document.getElementById("ym-prev-year").addEventListener("click", () => {
  if (state.pickerYear > MIN_SUPPORTED_YEAR) {
    state.pickerYear -= 1;
    renderMonthPicker();
  }
});
document.getElementById("ym-next-year").addEventListener("click", () => {
  if (state.pickerYear < MAX_SUPPORTED_YEAR) {
    state.pickerYear += 1;
    renderMonthPicker();
  }
});
ymYearInputEl.addEventListener("change", () => {
  state.pickerYear = Math.max(
    MIN_SUPPORTED_YEAR,
    Math.min(MAX_SUPPORTED_YEAR, Number(ymYearInputEl.value) || state.viewYear),
  );
  renderMonthPicker();
});

document.getElementById("btn-prev-month").addEventListener("click", () => shiftMonth(-1));
document.getElementById("btn-next-month").addEventListener("click", () => shiftMonth(1));
document.getElementById("btn-today").addEventListener("click", jumpToday);

btnWeekMonEl.addEventListener("click", () => {
  state.weekStartsOn = 1;
  scheduleSavePrefs();
  renderAll();
});
btnWeekSunEl.addEventListener("click", () => {
  state.weekStartsOn = 0;
  scheduleSavePrefs();
  renderAll();
});

btnRefreshHolidaysEl.addEventListener("click", () => {
  void (async () => {
    await Promise.all([
      syncHolidayYear(today.year, { force: true, silent: true }),
      syncHolidayYear(today.year + 1, { force: true, silent: true }),
    ]);
    const nextH = getNextHolidayRecord();
    const targetYear = nextH ? nextH.year : today.year;
    const record = holidayRecords[String(targetYear)];
    const meta = yearSyncStatus.get(targetYear);
    if (record?.source === "live") {
      showToast(`已同步 ${today.year}–${today.year + 1} 年假期数据（${record.sourceLabel}）`);
    } else if (meta?.state === "error") {
      showToast(`同步假期失败：${meta.message}`);
    } else {
      showToast("已刷新假期数据");
    }
  })();
});

nextHolidayStripEl.addEventListener("click", () => {
  const dn = Number(nextHolidayStripEl.dataset.jumpDn);
  if (Number.isFinite(dn)) selectDayNumber(dn);
});
nextHolidayStripEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    const dn = Number(nextHolidayStripEl.dataset.jumpDn);
    if (Number.isFinite(dn)) selectDayNumber(dn);
  }
});

document.getElementById("btn-copy-day").addEventListener("click", () => {
  const { year: y, month: m, day: d } = state.selected;
  const dn = ymdToDn(y, m, d);
  const wk = WEEKDAYS_CN[dnToYmd(dn).weekday];
  const lunar = getLunarDate(y, m, d);
  const key = ymdKey(y, m, d);
  const schedule = holidayIndex.scheduleMap.get(key);
  const term = getSolarTermOnDate(y, m, d);
  const parts = [`${y}-${pad2(m)}-${pad2(d)} ${wk}`];
  if (lunar) {
    parts.push(
      `农历${lunar.gzYear}年(${lunar.zodiac})${lunar.monthLabel}${lunar.dayLabel}`,
    );
  }
  if (schedule?.type === "rest") parts.push(`${schedule.holiday.name}放假`);
  if (schedule?.type === "work") parts.push(`${schedule.holiday.name}调休上班`);
  if (term) parts.push(term.name);
  void copyText(parts.join(" · "), `已复制：${y}-${pad2(m)}-${pad2(d)}`);
});

// Capture-phase Escape handling ensures closing the popover prevents sdk.js from closing the plugin.
window.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && !ymPopoverEl.hidden) {
      e.preventDefault();
      e.stopPropagation();
      closeYmPicker();
      return;
    }
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const selDn = ymdToDn(
      state.selected.year,
      state.selected.month,
      state.selected.day,
    );
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      selectDayNumber(selDn - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      selectDayNumber(selDn + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      selectDayNumber(selDn - 7);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      selectDayNumber(selDn + 7);
    } else if (e.key === "[" || e.key === "PageUp") {
      e.preventDefault();
      shiftMonth(-1);
    } else if (e.key === "]" || e.key === "PageDown") {
      e.preventDefault();
      shiftMonth(1);
    } else if (
      (e.key === "t" || e.key === "T") &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey
    ) {
      e.preventDefault();
      jumpToday();
    }
  },
  true,
);

/* =========================================================================
 * 初始化与 Tao 宿主同步
 * ========================================================================= */
try {
  const localPrefs = localStorage.getItem(LOCAL_PREFS_KEY);
  if (localPrefs) hydratePrefs(JSON.parse(localPrefs));
  const localHolidays = localStorage.getItem(LOCAL_HOLIDAYS_KEY);
  if (localHolidays) hydrateHolidays(JSON.parse(localHolidays));
} catch {
  // ignore
}

renderAll();
scheduleCountdownTick();

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearTimeout(countdownTimer);
    countdownTimer = null;
  } else {
    scheduleCountdownTick();
  }
});
window.addEventListener("focus", scheduleCountdownTick);

void (async () => {
  const ctx = await tao.ready();
  isHostConnected = true;

  try {
    const [savedPrefs, savedHolidays] = await Promise.all([
      tao.storage.getJSON(PREFS_KEY),
      tao.storage.getJSON(HOLIDAYS_KEY),
    ]);
    if (savedPrefs) hydratePrefs(savedPrefs);
    if (savedHolidays) hydrateHolidays(savedHolidays);
  } catch {
    // ignore storage read errors; keep built-in fallback
  }

  applyInitialQuery(ctx.initialQuery);
  renderAll();

  // Background silent refresh for current & next year (and currently viewed year if different)
  const targets = new Set([today.year, today.year + 1, state.viewYear]);
  for (const yr of targets) {
    void syncHolidayYear(yr, { silent: true });
  }
})();
