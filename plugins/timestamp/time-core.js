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
  return guess;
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
  { withMs = false, iso = false } = {},
) {
  const p = getZonedParts(epochMs, timeZone);
  const datePart = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  const timePart = `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${
    withMs ? `.${pad3(p.ms)}` : ""
  }`;
  if (iso) {
    return `${datePart}T${timePart}${formatOffsetIso(p.offsetMin)}`;
  }
  return `${datePart} ${timePart}`;
}

/**
 * 万能时间输入解析器：同时支持 10s / 13ms / 16μs / 19ns(BigInt无损) / 浮点秒 / 紧凑串 / 本地与ISO日期
 */
export function parseSmartTimeInput(raw, timeZone) {
  const s = String(raw ?? "").trim();
  if (!s) return null;

  // 1. 紧凑 8 位日期串 YYYYMMDD
  const compact8 = s.match(
    /^((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/,
  );
  if (compact8) {
    const epochMs = zonedPartsToEpochMs(
      {
        year: Number(compact8[1]),
        month: Number(compact8[2]),
        day: Number(compact8[3]),
      },
      timeZone,
    );
    return { epochMs, subNs: 0n, kindLabel: "紧凑日期 (YYYYMMDD)" };
  }

  // 2. 紧凑 14 位日期时间串 YYYYMMDDHHmmss
  const compact14 = s.match(
    /^((?:19|20)\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([01]\d|2[0-3])([0-5]\d)([0-5]\d)$/,
  );
  if (compact14) {
    const epochMs = zonedPartsToEpochMs(
      {
        year: Number(compact14[1]),
        month: Number(compact14[2]),
        day: Number(compact14[3]),
        hour: Number(compact14[4]),
        minute: Number(compact14[5]),
        second: Number(compact14[6]),
      },
      timeZone,
    );
    return { epochMs, subNs: 0n, kindLabel: "紧凑时间 (14位)" };
  }

  // 3. 纯整数时间戳（s / ms / μs / ns）
  const cleanNum = s.replace(/[,_]/g, "");
  if (/^[+-]?\d+$/.test(cleanNum)) {
    const big = BigInt(cleanNum);
    const absLen = cleanNum.replace(/^[+-]/, "").length;

    if (absLen <= 11) {
      return {
        epochMs: Number(big) * 1000,
        subNs: 0n,
        kindLabel: "秒级时间戳 (10位 s)",
      };
    }
    if (absLen <= 14) {
      return {
        epochMs: Number(big),
        subNs: 0n,
        kindLabel: "毫秒时间戳 (13位 ms)",
      };
    }
    if (absLen <= 17) {
      const msBig = big / 1000n;
      const remUs = ((big % 1000n) + 1000n) % 1000n;
      return {
        epochMs: Number(msBig),
        subNs: remUs * 1000n,
        kindLabel: "微秒时间戳 (16位 μs)",
      };
    }
    if (absLen <= 21) {
      const msBig = big / 1000000n;
      const remNs = ((big % 1000000n) + 1000000n) % 1000000n;
      return {
        epochMs: Number(msBig),
        subNs: remNs,
        kindLabel: "纳秒时间戳 (19位 ns)",
      };
    }
  }

  // 4. 浮点秒级时间戳（如 Python time.time()）
  if (/^[+-]?\d+\.\d+$/.test(cleanNum)) {
    const val = Number(cleanNum);
    if (Number.isFinite(val) && Math.abs(val) < 1e12) {
      const epochMs = Math.trunc(val * 1000);
      const subNs = BigInt(Math.round((val * 1000 - epochMs) * 1e6));
      return { epochMs, subNs, kindLabel: "浮点秒时间戳" };
    }
  }

  // 5. 不带显式时区的常规日期字符串（按所选基准时区解析）
  const localDtMatch = s.match(
    /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})[日]?(?:[\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,9}))?)?)?$/,
  );
  if (localDtMatch) {
    const fracRaw = (localDtMatch[7] || "").padEnd(9, "0");
    const ms = Number(fracRaw.slice(0, 3));
    const subNs = BigInt(fracRaw.slice(3, 9) || "0");
    const epochMs = zonedPartsToEpochMs(
      {
        year: Number(localDtMatch[1]),
        month: Number(localDtMatch[2]),
        day: Number(localDtMatch[3]),
        hour: Number(localDtMatch[4] || 0),
        minute: Number(localDtMatch[5] || 0),
        second: Number(localDtMatch[6] || 0),
        ms,
      },
      timeZone,
    );
    return { epochMs, subNs, kindLabel: "日期时间字符串" };
  }

  // 6. 带显式时区（Z / +08:00 / GMT / RFC 2822）的标准字符串
  const parsedNative = Date.parse(s);
  if (!Number.isNaN(parsedNative)) {
    return {
      epochMs: parsedNative,
      subNs: 0n,
      kindLabel: "ISO / 标准时间串",
    };
  }

  return null;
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

export function formatDurationSpan(diffMs) {
  const abs = Math.abs(diffMs);
  const sign = diffMs < 0 ? "- " : "";
  const days = Math.floor(abs / 86400000);
  const hours = Math.floor((abs % 86400000) / 3600000);
  const mins = Math.floor((abs % 3600000) / 60000);
  const secs = Math.floor((abs % 60000) / 1000);
  const ms = abs % 1000;
  return {
    exact: `${sign}${days} 天 ${hours} 小时 ${mins} 分钟 ${secs} 秒${ms ? ` ${ms} 毫秒` : ""}`,
    totalDays: (diffMs / 86400000).toFixed(4),
    totalHours: (diffMs / 3600000).toFixed(2),
    totalSeconds: Math.trunc(diffMs / 1000).toLocaleString("en-US"),
    totalMs: diffMs.toLocaleString("en-US"),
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
