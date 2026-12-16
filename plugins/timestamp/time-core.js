/**
 * 零依赖多精度时间戳（s / ms / μs / 19位BigInt ns）与 IANA 跨时区转换核心模块
 */

export const WORLD_ZONES = [
  { tz: "Asia/Shanghai", label: "🇨🇳 北京 / 上海" },
  { tz: "UTC", label: "🌐 UTC 标准时" },
  { tz: "Asia/Tokyo", label: "🇯🇵 东京" },
  { tz: "Europe/London", label: "🇬🇧 伦敦" },
  { tz: "America/New_York", label: "🇺🇸 美东纽约" },
  { tz: "America/Los_Angeles", label: "🇺🇸 美西硅谷" },
];

const WEEKDAY_CN = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

const PLUGIN_WAKE_WORDS = new Set([
  "timestamp",
  "time",
  "unix",
  "epoch",
  "date",
  "utc",
  "iso",
  "时间戳",
  "时间戳转换",
  "时间",
  "毫秒",
  "日期",
  "时区",
]);

function pad2(n) {
  return String(n).padStart(2, "0");
}

function pad3(n) {
  return String(n).padStart(3, "0");
}

/**
 * 获取某毫秒时间戳在指定 IANA 时区下的精确日历分量与时区偏移（自动处理夏令时 DST）
 */
export function getZonedParts(epochMs, timeZone) {
  const d = new Date(epochMs);
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const map = {};
  for (const p of dtf.formatToParts(d)) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const ms = ((epochMs % 1000) + 1000) % 1000;

  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const offsetMin = Math.round((asUtc - epochMs) / 60000);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();

  return { year, month, day, hour, minute, second, ms, offsetMin, weekday };
}

/**
 * 将指定 IANA 时区下的日历分量反解为精确 UTC 毫秒时间戳（两遍逼近跨越 DST 边界）
 */
export function zonedPartsToEpochMs(
  { year, month, day, hour = 0, minute = 0, second = 0, ms = 0 },
  timeZone,
) {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (!Number.isFinite(targetAsUtc)) return NaN;
  let guess = targetAsUtc;
  for (let pass = 0; pass < 2; pass++) {
    const parts = getZonedParts(guess, timeZone);
    const guessInTz = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
      parts.ms,
    );
    guess -= guessInTz - targetAsUtc;
  }
  // Date.UTC 会自动进位。反向验证同时拒绝无效日期和夏令时跳过的时刻。
  const actual = getZonedParts(guess, timeZone);
  return actual.year === year && actual.month === month && actual.day === day &&
    actual.hour === hour && actual.minute === minute && actual.second === second &&
    actual.ms === ms ? guess : NaN;
}

export function formatOffsetIso(offsetMin) {
  if (offsetMin === 0) return "Z";
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  return `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

export function formatInZone(
  epochMs,
  timeZone,
  { withMs = false, iso = false, subNs = 0n } = {},
) {
  const p = getZonedParts(epochMs, timeZone);
  const datePart = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  const tail = subNs ? String(subNs).padStart(6, "0").replace(/0+$/, "") : "";
  const timePart = `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${
    withMs ? `.${pad3(p.ms)}${tail}` : ""
  }`;
  if (iso) {
    return `${datePart}T${timePart}${formatOffsetIso(p.offsetMin)}`;
  }
  return `${datePart} ${timePart}`;
}

function splitNanoseconds(ns, kindLabel) {
  const subNs = ((ns % 1000000n) + 1000000n) % 1000000n;
  const epochMs = Number((ns - subNs) / 1000000n);
  if (!Number.isFinite(new Date(epochMs).getTime())) return null;
  return { epochMs, subNs, kindLabel };
}

export function parseSmartTimeInput(raw, timeZone) {
  const s = String(raw ?? "").trim();
  if (!s) return null;

  // 紧凑日期优先，非法的日历输入不可再按数字时间戳解释。
  const compact = s.match(/^((?:19|20)\d{2})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2}))?$/);
  if (compact) {
    const [, year, month, day, hour = 0, minute = 0, second = 0] = compact;
    const epochMs = zonedPartsToEpochMs({
      year: +year, month: +month, day: +day, hour: +hour, minute: +minute, second: +second,
    }, timeZone);
    if (!Number.isFinite(epochMs)) return null;
    const kindLabel = s.length === 8 ? "紧凑日期 (YYYYMMDD)" : "紧凑时间 (14位)";
    return { epochMs, subNs: 0n, kindLabel };
  }

  const number = s.replace(/(\d)[,_](?=\d)/g, "$1");
  const numeric = number.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (numeric) {
    const [, sign, digits, fraction] = numeric;
    const len = digits.length;
    if (fraction) {
      if (len > 12 || fraction.length > 9) return null;
      const ns = BigInt(digits + fraction.padEnd(9, "0"));
      return splitNanoseconds(sign === "-" ? -ns : ns, "浮点秒时间戳");
    }
    if (len > 21) return null;
    const n = BigInt(number);
    if (len <= 11) return splitNanoseconds(n * 1000000000n, "秒级时间戳 (10位 s)");
    if (len <= 14) return splitNanoseconds(n * 1000000n, "毫秒时间戳 (13位 ms)");
    if (len <= 17) return splitNanoseconds(n * 1000n, "微秒时间戳 (16位 μs)");
    return splitNanoseconds(n, "纳秒时间戳 (19位 ns)");
  }

  const date = s.match(
    /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,9}))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i,
  );
  if (date) {
    const [, year, month, day, hour = 0, minute = 0, second = 0, frac = "", zone] = date;
    const digits = frac.padEnd(9, "0");
    let epochMs = zonedPartsToEpochMs({
      year: +year, month: +month, day: +day, hour: +hour, minute: +minute, second: +second,
      ms: Number(digits.slice(0, 3)),
    }, zone ? "UTC" : timeZone);
    if (!Number.isFinite(epochMs)) return null;
    if (zone && zone.toUpperCase() !== "Z") {
      const h = Number(zone.slice(1, 3));
      const m = Number(zone.slice(-2));
      if (h > 23 || m > 59) return null;
      epochMs -= (zone[0] === "-" ? -1 : 1) * (h * 60 + m) * 60000;
    }
    return {
      epochMs, subNs: BigInt(digits.slice(3)),
      kindLabel: zone ? "ISO / 标准时间串" : "日期时间字符串",
    };
  }

  // 仅将其余带有英文月份等标准时间文本交给原生解析器。
  if (!/[A-Za-z]{3}/.test(s)) return null;
  const epochMs = Date.parse(s);
  return Number.isFinite(epochMs) ? { epochMs, subNs: 0n, kindLabel: "ISO / 标准时间串" } : null;
}

export function formatRelativeTime(targetMs, nowMs = Date.now()) {
  const diffSec = Math.round((targetMs - nowMs) / 1000);
  const absSec = Math.abs(diffSec);
  if (absSec < 3) return "刚刚";
  const suffix = diffSec < 0 ? "前" : "后";
  if (absSec < 60) return `${absSec} 秒${suffix}`;
  const min = Math.floor(absSec / 60);
  if (min < 60) return `${min} 分钟${suffix}`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时 ${min % 60} 分${suffix}`;
  const days = Math.floor(hr / 24);
  if (days < 365) return `${days} 天 ${hr % 24} 小时${suffix}`;
  return `${(days / 365.25).toFixed(1)} 年${suffix}`;
}

export function getCalendarStats(parts) {
  const startOfYear = Date.UTC(parts.year, 0, 1);
  const curDayUtc = Date.UTC(parts.year, parts.month - 1, parts.day);
  const dayOfYear = Math.floor((curDayUtc - startOfYear) / 86400000) + 1;

  const tmp = new Date(curDayUtc);
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp - yearStart) / 86400000 + 1) / 7);
  const isLeap =
    (parts.year % 4 === 0 && parts.year % 100 !== 0) || parts.year % 400 === 0;

  return {
    weekdayName: WEEKDAY_CN[parts.weekday],
    dayOfYear,
    weekNo,
    quarter: Math.ceil(parts.month / 3),
    isLeap,
  };
}

/**
 * 批量转换日志文本中嵌入的 10 位秒级与 13 位毫秒级时间戳（自动避开 11 位手机号）
 */
export function transformBatchLogText(rawText, timeZone, mode = "annotate") {
  if (!rawText) return "";
  return rawText.replace(/\b([1-3]\d{12}|[1-3]\d{9})\b/g, (match) => {
    const isMs = match.length === 13;
    const ms = isMs ? Number(match) : Number(match) * 1000;
    const formatted = formatInZone(ms, timeZone, { withMs: isMs });
    return mode === "replace" ? formatted : `${match} [${formatted}]`;
  });
}

export function formatDurationSpan(diffMs, subNs = 0n) {
  const ns = BigInt(diffMs) * 1000000n + subNs;
  const abs = ns < 0n ? -ns : ns;
  const days = abs / 86400000000000n;
  const hours = (abs / 3600000000000n) % 24n;
  const mins = (abs / 60000000000n) % 60n;
  const secs = (abs / 1000000000n) % 60n;
  const ms = (abs / 1000000n) % 1000n;
  const rest = abs % 1000000n;
  const sign = ns < 0n ? "-" : "";
  function decimalTotal(scale, digits) {
    const integer = (abs / scale).toLocaleString("en-US");
    const decimal = String(abs % scale).padStart(digits, "0").replace(/0+$/, "");
    return sign + integer + (decimal ? "." + decimal : "");
  }
  return {
    exact: `${sign}${days} 天 ${hours} 小时 ${mins} 分钟 ${secs} 秒${ms ? ` ${ms} 毫秒` : ""}${rest ? ` ${rest} 纳秒` : ""}`,
    totalDays: (Number(ns) / 86400000000000).toFixed(4),
    totalHours: (Number(ns) / 3600000000000).toFixed(2),
    totalSeconds: decimalTotal(1000000000n, 9),
    totalMs: decimalTotal(1000000n, 6),
  };
}

export function extractInitialTimeQuery(query, timeZone) {
  const q = String(query || "").trim();
  if (!q || PLUGIN_WAKE_WORDS.has(q.toLowerCase())) return "";
  const stripped = q
    .replace(/^(?:时间戳转换|时间戳|时间|日期|timestamp|unix|epoch)\s+/i, "")
    .trim();
  if (!stripped || PLUGIN_WAKE_WORDS.has(stripped.toLowerCase())) return "";
  return parseSmartTimeInput(stripped, timeZone) ? stripped : "";
}
