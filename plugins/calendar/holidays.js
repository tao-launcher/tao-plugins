/*
 * Chinese statutory holiday data, built-in fallback (2025–2027),
 * NateScarlet/holiday-cn JSON parser & dual-CDN online sync.
 */
import { tao } from "./sdk.js";
import {
  WEEKDAYS_CN,
  dnToYmd,
  formatShortMd,
  parseYmd,
  ymdKey,
  ymdToDn,
} from "./lunar.js";

export const HOLIDAY_SOURCES = [
  {
    name: "jsDelivr",
    urlForYear: (year) =>
      `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
  },
  {
    name: "Fastly CDN",
    urlForYear: (year) =>
      `https://fastly.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`,
  },
];

const WEEK_MS = 7 * 86_400_000;
const DAY_REFRESH_MS = 86_400_000;

function expandDateRange(startStr, endStr) {
  const s = parseYmd(startStr);
  const e = parseYmd(endStr);
  if (!s || !e) return [];
  const startDn = ymdToDn(s.year, s.month, s.day);
  const endDn = ymdToDn(e.year, e.month, e.day);
  const out = [];
  for (let dn = startDn; dn <= endDn; dn++) {
    const p = dnToYmd(dn);
    out.push(ymdKey(p.year, p.month, p.day));
  }
  return out;
}

function makeBuiltinItem(id, name, shortName, start, end, workdays) {
  const offDays = expandDateRange(start, end);
  return {
    id,
    name,
    shortName,
    start,
    end,
    offDays,
    workdays: [...workdays].sort(),
  };
}

/**
 * Built-in State Council official holiday schedules (offline fallback).
 * 2025: 国办发明电〔2024〕12号
 * 2026: 国办发明电〔2025〕7号
 * 2027: 国办发明电〔2026〕10号
 */
export const BUILTIN_HOLIDAY_YEARS = {
  2025: {
    year: 2025,
    source: "builtin",
    sourceLabel: "内置数据",
    fetchedAt: 0,
    notice: "国办发明电〔2024〕12号",
    items: [
      makeBuiltinItem("ny2025", "元旦", "元旦", "2025-01-01", "2025-01-01", []),
      makeBuiltinItem("sf2025", "春节", "春节", "2025-01-28", "2025-02-04", ["2025-01-26", "2025-02-08"]),
      makeBuiltinItem("qm2025", "清明节", "清明", "2025-04-04", "2025-04-06", []),
      makeBuiltinItem("ld2025", "劳动节", "劳动节", "2025-05-01", "2025-05-05", ["2025-04-27"]),
      makeBuiltinItem("dw2025", "端午节", "端午", "2025-05-31", "2025-06-02", []),
      makeBuiltinItem("nd2025", "国庆节·中秋节", "国庆中秋", "2025-10-01", "2025-10-08", ["2025-09-28", "2025-10-11"]),
    ],
  },
  2026: {
    year: 2026,
    source: "builtin",
    sourceLabel: "内置数据",
    fetchedAt: 0,
    notice: "国办发明电〔2025〕7号",
    items: [
      makeBuiltinItem("ny2026", "元旦", "元旦", "2026-01-01", "2026-01-03", ["2026-01-04"]),
      makeBuiltinItem("sf2026", "春节", "春节", "2026-02-15", "2026-02-23", ["2026-02-14", "2026-02-28"]),
      makeBuiltinItem("qm2026", "清明节", "清明", "2026-04-04", "2026-04-06", []),
      makeBuiltinItem("ld2026", "劳动节", "劳动节", "2026-05-01", "2026-05-05", ["2026-05-09"]),
      makeBuiltinItem("dw2026", "端午节", "端午", "2026-06-19", "2026-06-21", []),
      makeBuiltinItem("ma2026", "中秋节", "中秋", "2026-09-25", "2026-09-27", []),
      makeBuiltinItem("nd2026", "国庆节", "国庆", "2026-10-01", "2026-10-07", ["2026-09-20", "2026-10-10"]),
    ],
  },
  2027: {
    year: 2027,
    source: "builtin",
    sourceLabel: "内置数据",
    fetchedAt: 0,
    notice: "国办发明电〔2026〕10号",
    items: [
      makeBuiltinItem("ny2027", "元旦", "元旦", "2027-01-01", "2027-01-03", []),
      makeBuiltinItem("sf2027", "春节", "春节", "2027-02-05", "2027-02-13", ["2027-01-31", "2027-02-14"]),
      makeBuiltinItem("qm2027", "清明节", "清明", "2027-04-03", "2027-04-05", []),
      makeBuiltinItem("ld2027", "劳动节", "劳动节", "2027-05-01", "2027-05-05", ["2027-05-08"]),
      makeBuiltinItem("dw2027", "端午节", "端午", "2027-06-09", "2027-06-09", []),
      makeBuiltinItem("ma2027", "中秋节", "中秋", "2027-09-15", "2027-09-15", []),
      makeBuiltinItem("nd2027", "国庆节", "国庆", "2027-10-01", "2027-10-07", ["2027-09-26", "2027-10-09"]),
    ],
  },
};

export function buildFallbackHolidayStore() {
  const years = {};
  for (const [k, record] of Object.entries(BUILTIN_HOLIDAY_YEARS)) {
    years[k] = {
      ...record,
      items: record.items.map((item) => ({
        ...item,
        offDays: [...item.offDays],
        workdays: [...item.workdays],
      })),
    };
  }
  return years;
}

function normalizeHolidayDisplayName(rawName) {
  return String(rawName || "")
    .trim()
    .replace(/[、，,]/g, "·")
    .replace(/\s+/g, "");
}

function buildShortName(name) {
  if (name === "国庆节·中秋节" || name === "中秋节·国庆节") return "国庆中秋";
  if (name.length >= 3 && name.endsWith("节") && name !== "劳动节") {
    return name.slice(0, -1);
  }
  return name;
}

/**
 * Computes contiguous range strings from a sorted list of valid YYYY-MM-DD dates.
 */
export function getContiguousDateRanges(dateStrings) {
  if (!Array.isArray(dateStrings) || dateStrings.length === 0) return [];
  const sorted = [...new Set(dateStrings)].sort();
  const dns = sorted
    .map((s) => {
      const p = parseYmd(s);
      return p ? { str: s, dn: ymdToDn(p.year, p.month, p.day) } : null;
    })
    .filter(Boolean);
  if (dns.length === 0) return [];

  const ranges = [];
  let start = dns[0];
  let prev = dns[0];
  for (let i = 1; i < dns.length; i++) {
    const cur = dns[i];
    if (cur.dn === prev.dn + 1) {
      prev = cur;
    } else {
      ranges.push({ start: start.str, end: prev.str });
      start = cur;
      prev = cur;
    }
  }
  ranges.push({ start: start.str, end: prev.str });
  return ranges;
}

export function getHolidayRangeLabel(holiday) {
  const ranges = getContiguousDateRanges(holiday?.offDays || []);
  if (ranges.length === 0) {
    if (!holiday?.start || !holiday?.end) return "";
    return holiday.start === holiday.end
      ? formatShortMd(holiday.start)
      : `${formatShortMd(holiday.start)}–${formatShortMd(holiday.end)}`;
  }
  return ranges
    .map((r) =>
      r.start === r.end
        ? formatShortMd(r.start)
        : `${formatShortMd(r.start)}–${formatShortMd(r.end)}`,
    )
    .join("、");
}

function extractNoticeLabel(papers) {
  if (!Array.isArray(papers) || papers.length === 0) return "国务院办公厅";
  const joined = papers.filter((p) => typeof p === "string" && p.trim()).join("；");
  const codeMatch = joined.match(/国办发明电〔\d{4}〕\d+号/);
  if (codeMatch) return codeMatch[0];
  return joined ? joined.slice(0, 48) : "国务院办公厅";
}

/**
 * Validates and converts NateScarlet/holiday-cn JSON into normalized year record.
 * Returns:
 *   - { status: "ok", record } when valid non-empty days exist
 *   - { status: "unpublished" } when valid schema but days is empty
 *   - { status: "invalid", reason } when payload is malformed or mismatched year
 */
export function validateAndNormalizeHolidayCn(
  payload,
  expectedYear,
  meta = {},
) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { status: "invalid", reason: "响应不是有效 JSON 对象" };
  }
  if (
    payload.year !== undefined &&
    Number(payload.year) !== Number(expectedYear)
  ) {
    return {
      status: "invalid",
      reason: `年份不匹配（期望 ${expectedYear}，实际 ${String(payload.year)}）`,
    };
  }
  if (!Array.isArray(payload.days)) {
    return { status: "invalid", reason: "缺少 days 数组字段" };
  }
  if (payload.days.length === 0) {
    return { status: "unpublished" };
  }

  const groups = new Map();
  for (const entry of payload.days) {
    if (!entry || typeof entry !== "object") {
      return { status: "invalid", reason: "days 中存在非法条目" };
    }
    const name = normalizeHolidayDisplayName(entry.name);
    const parsedDate = parseYmd(entry.date);
    if (!name || !parsedDate || typeof entry.isOffDay !== "boolean") {
      return { status: "invalid", reason: "days 条目缺少合法的 name/date/isOffDay" };
    }
    if (
      parsedDate.year < expectedYear - 1 ||
      parsedDate.year > expectedYear + 1
    ) {
      return { status: "invalid", reason: `日期越界：${entry.date}` };
    }
    const dateKey = ymdKey(parsedDate.year, parsedDate.month, parsedDate.day);
    let g = groups.get(name);
    if (!g) {
      g = { name, offDays: new Set(), workdays: new Set() };
      groups.set(name, g);
    }
    if (entry.isOffDay) {
      g.offDays.add(dateKey);
      g.workdays.delete(dateKey);
    } else if (!g.offDays.has(dateKey)) {
      g.workdays.add(dateKey);
    }
  }

  const items = [];
  let idx = 0;
  for (const g of groups.values()) {
    const offDays = [...g.offDays].sort();
    const workdays = [...g.workdays].sort();
    if (offDays.length === 0) continue;
    const start = offDays[0];
    const end = offDays[offDays.length - 1];
    items.push({
      id: `h-${expectedYear}-${++idx}`,
      name: g.name,
      shortName: buildShortName(g.name),
      start,
      end,
      offDays,
      workdays,
    });
  }

  if (items.length === 0) {
    return { status: "unpublished" };
  }

  items.sort((a, b) => a.start.localeCompare(b.start));

  return {
    status: "ok",
    record: {
      year: Number(expectedYear),
      source: meta.source || "live",
      sourceLabel: meta.sourceLabel || "在线数据",
      fetchedAt: typeof meta.fetchedAt === "number" ? meta.fetchedAt : Date.now(),
      notice: extractNoticeLabel(payload.papers),
      items,
    },
  };
}

/**
 * Validates a persisted holiday year record loaded from storage.
 */
export function validateStoredHolidayYear(raw, expectedYear) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) return null;
  const year = Number(expectedYear);
  if (!Number.isInteger(year) || Number(raw.year) !== year) return null;

  const items = [];
  for (const item of raw.items) {
    if (!item || typeof item !== "object") return null;
    const name = normalizeHolidayDisplayName(item.name);
    if (!name || !Array.isArray(item.offDays) || item.offDays.length === 0) {
      return null;
    }
    const offDays = [...new Set(item.offDays)]
      .filter((d) => Boolean(parseYmd(d)))
      .sort();
    const workdays = Array.isArray(item.workdays)
      ? [...new Set(item.workdays)].filter((d) => Boolean(parseYmd(d))).sort()
      : [];
    if (offDays.length === 0) return null;
    items.push({
      id: typeof item.id === "string" && item.id ? item.id : `c-${year}-${items.length + 1}`,
      name,
      shortName:
        typeof item.shortName === "string" && item.shortName.trim()
          ? item.shortName.trim()
          : buildShortName(name),
      start: offDays[0],
      end: offDays[offDays.length - 1],
      offDays,
      workdays,
    });
  }

  if (items.length === 0) return null;
  items.sort((a, b) => a.start.localeCompare(b.start));
  return {
    year,
    source: "cache",
    sourceLabel: typeof raw.sourceLabel === "string" && raw.sourceLabel ? raw.sourceLabel : "在线缓存",
    fetchedAt: typeof raw.fetchedAt === "number" && Number.isFinite(raw.fetchedAt) ? raw.fetchedAt : 0,
    notice: typeof raw.notice === "string" && raw.notice ? raw.notice : "国务院办公厅",
    items,
  };
}

/**
 * Builds fast lookup structures from a map of year -> holiday record.
 */
export function buildHolidayIndex(yearRecordsMap) {
  const scheduleMap = new Map();
  const holidays = [];
  const years = {};

  for (const [yearKey, record] of Object.entries(yearRecordsMap || {})) {
    if (!record || !Array.isArray(record.items)) continue;
    const yearNum = Number(yearKey);
    const enrichedItems = [];
    for (const item of record.items) {
      const offDays = Array.isArray(item.offDays) && item.offDays.length > 0
        ? item.offDays
        : expandDateRange(item.start, item.end);
      const s = parseYmd(offDays[0]);
      const e = parseYmd(offDays[offDays.length - 1]);
      if (!s || !e) continue;
      const startDn = ymdToDn(s.year, s.month, s.day);
      const endDn = ymdToDn(e.year, e.month, e.day);
      const enriched = {
        ...item,
        year: yearNum,
        start: offDays[0],
        end: offDays[offDays.length - 1],
        offDays,
        workdays: Array.isArray(item.workdays) ? item.workdays : [],
        startDn,
        endDn,
        days: offDays.length,
        rangeLabel: getHolidayRangeLabel({ offDays, start: offDays[0], end: offDays[offDays.length - 1] }),
      };
      enrichedItems.push(enriched);
      holidays.push(enriched);
      for (const od of offDays) {
        scheduleMap.set(od, { type: "rest", holiday: enriched });
      }
      for (const wd of enriched.workdays) {
        if (!scheduleMap.has(wd)) {
          scheduleMap.set(wd, { type: "work", holiday: enriched });
        }
      }
    }
    enrichedItems.sort((a, b) => a.startDn - b.startDn);
    years[yearKey] = {
      ...record,
      year: yearNum,
      items: enrichedItems,
    };
  }

  holidays.sort((a, b) => a.startDn - b.startDn);
  // 同名假期可能分段，按实际放假日期查找，避免把中间的工作日算进假期。
  const restDates = [...scheduleMap.keys()].filter((key) => scheduleMap.get(key).type === "rest").sort();
  return { scheduleMap, holidays, years, restDates };
}

function firstWorkdayAfter(index, endDn) {
  for (let dn = endDn + 1; ; dn++) {
    const { year, month, day, weekday } = dnToYmd(dn);
    const type = index.scheduleMap.get(ymdKey(year, month, day))?.type;
    if (type === "rest") continue;
    if (!type && !index.years[year]) return null;
    if (type !== "work" && (weekday === 0 || weekday === 6)) continue;
    const note = type === "work" ? "，调休补班" : "";
    return `${month} 月 ${day} 日（${WEEKDAYS_CN[weekday]}${note}）`;
  }
}

export function getNextHolidayInfo(index, todayDn) {
  const today = dnToYmd(todayDn);
  const todayKey = ymdKey(today.year, today.month, today.day);
  const nextKey = index.restDates.find((key) => key >= todayKey);
  if (!nextKey) return null;

  const { holiday } = index.scheduleMap.get(nextKey);
  const ongoing = nextKey === todayKey;
  const details = [`${holiday.name}假期 ${holiday.rangeLabel}，共 ${holiday.days} 天`];
  let jumpDn = holiday.startDn;
  let label;
  if (ongoing) {
    const day = holiday.offDays.indexOf(todayKey) + 1;
    const remaining = holiday.days - day;
    if (holiday.days === 1) label = "仅此一天";
    else if (remaining === 0) label = "最后一天";
    else label = `第 ${day} / ${holiday.days} 天`;
    details.push(remaining ? `今天之后还剩 ${remaining} 天` : "今天是假期最后一天");
  } else {
    const { year, month, day } = parseYmd(nextKey);
    jumpDn = ymdToDn(year, month, day);
    const diff = jumpDn - todayDn;
    label = diff === 1 ? "明天放假" : `${diff} 天后`;
    details.push(`距放假还有 ${diff} 天（不含今天）`);
  }
  const workday = firstWorkdayAfter(index, holiday.endDn);
  if (workday) details.push(`节后首个工作日 ${workday}`);
  return { holiday, ongoing, label, jumpDn, title: details.join("\n") };
}

/**
 * Decides whether a year should be refreshed automatically in the background.
 */
export function shouldAutoRefreshYear(
  targetYear,
  record,
  today,
  nowMs = Date.now(),
) {
  if (!Number.isInteger(targetYear)) return false;
  if (targetYear < 2015 || targetYear > today.year + 2) return false;
  if (!record) return true;
  if (record.source === "builtin" || !record.fetchedAt) return true;
  const age = nowMs - record.fetchedAt;
  if (targetYear === today.year + 1 && today.month >= 10) {
    return age > DAY_REFRESH_MS;
  }
  return age > WEEK_MS;
}

async function httpGetHolidayJson(url, timeoutMs, useHostFetch) {
  if (useHostFetch) {
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`请求超时 (${timeoutMs}ms)`)),
        timeoutMs,
      );
    });
    try {
      const res = await Promise.race([
        tao.http.fetch(url, { method: "GET" }),
        timeoutPromise,
      ]);
      if (res.status === 404) return { notFound: true };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { notFound: false, data: res.json() };
    } finally {
      clearTimeout(timer);
    }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (res.status === 404) return { notFound: true };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { notFound: false, data: await res.json() };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches holiday JSON for a given year from dual CDN endpoints.
 * Returns:
 *   - { status: "ok", record }
 *   - { status: "unpublished", year }
 *   - { status: "error", year, error }
 */
export async function fetchHolidayYear(
  year,
  { useHostFetch = true, timeoutMs = 4500, nowMs = Date.now() } = {},
) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2007 || y > 2099) {
    return { status: "unpublished", year: y };
  }

  let lastError = null;
  let sawNotFound = false;

  for (const src of HOLIDAY_SOURCES) {
    const url = src.urlForYear(y);
    try {
      const res = await httpGetHolidayJson(url, timeoutMs, useHostFetch);
      if (res.notFound) {
        sawNotFound = true;
        continue;
      }
      const parsed = validateAndNormalizeHolidayCn(res.data, y, {
        source: "live",
        sourceLabel: src.name,
        fetchedAt: nowMs,
      });
      if (parsed.status === "ok") {
        return { status: "ok", record: parsed.record };
      }
      if (parsed.status === "unpublished") {
        return { status: "unpublished", year: y };
      }
      lastError = new Error(parsed.reason);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  if (sawNotFound && !lastError) {
    return { status: "unpublished", year: y };
  }
  return {
    status: "error",
    year: y,
    error: lastError ? lastError.message : "网络请求失败",
  };
}

/**
 * Parses Tao launcher initialQuery such as:
 * "2027-02-06", "2027-02", "2027年2月", "2027", "春节", "国庆"
 */
export function parseInitialCalendarQuery(query) {
  let q = String(query || "").trim();
  if (!q) return null;
  q = q
    .replace(/^(?:日历与假期|日历|万年历|农历|假期|节假日|calendar|lunar|holiday)\s*/i, "")
    .trim();
  if (!q) return null;

  if (/^(?:今天|今日|today|now)$/i.test(q)) {
    return { today: true };
  }

  const fullMatch = q.match(/^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/);
  if (fullMatch) {
    const year = Number(fullMatch[1]);
    const month = Number(fullMatch[2]);
    const day = Number(fullMatch[3]);
    const parsed = parseYmd(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
    if (parsed && parsed.year >= 1901 && parsed.year <= 2099) {
      return parsed;
    }
    return null;
  }

  const ymMatch = q.match(/^(\d{4})[-/年](\d{1,2})月?$/);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const month = Number(ymMatch[2]);
    if (year >= 1901 && year <= 2099 && month >= 1 && month <= 12) {
      return { year, month, day: null };
    }
    return null;
  }

  const yMatch = q.match(/^(\d{4})年?$/);
  if (yMatch) {
    const year = Number(yMatch[1]);
    if (year >= 1901 && year <= 2099) {
      return { year, month: null, day: null };
    }
    return null;
  }

  const holidayNames = ["元旦", "春节", "清明", "劳动节", "五一", "端午", "中秋", "国庆"];
  const hit = holidayNames.find((kw) => q.includes(kw));
  if (hit) {
    return { holidayKeyword: hit === "五一" ? "劳动节" : hit };
  }

  return null;
}
