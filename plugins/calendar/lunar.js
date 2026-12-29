/*
 * GB/T 33661-2017 astronomical Chinese lunar calendar & 24 solar terms engine.
 * Uses Jean Meeus Ch. 25 (solar apparent longitude) and Ch. 49 (new moon),
 * evaluated strictly in China Standard Time (UTC+8).
 * Zero external dependencies and zero lookup tables.
 */

export const DAY_MS = 86_400_000;
const DEG = Math.PI / 180;
const CST_OFFSET_MS = 8 * 3_600_000;

export const MIN_SUPPORTED_YEAR = 1901;
export const MAX_SUPPORTED_YEAR = 2099;

export const STEMS = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
export const BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
export const ZODIAC = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];
export const WEEKDAYS_CN = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

const LUNAR_MONTH_NAMES = [
  "",
  "正月",
  "二月",
  "三月",
  "四月",
  "五月",
  "六月",
  "七月",
  "八月",
  "九月",
  "十月",
  "冬月",
  "腊月",
];

const LUNAR_DAY_NAMES = [
  "",
  "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十",
];

// Solar longitude degrees within each Gregorian year:
// 285..345 = Jan–Mar, 0..270 = Mar–Dec
const SOLAR_TERMS = [
  { deg: 285, name: "小寒" },
  { deg: 300, name: "大寒" },
  { deg: 315, name: "立春" },
  { deg: 330, name: "雨水" },
  { deg: 345, name: "惊蛰" },
  { deg: 0, name: "春分" },
  { deg: 15, name: "清明" },
  { deg: 30, name: "谷雨" },
  { deg: 45, name: "立夏" },
  { deg: 60, name: "小满" },
  { deg: 75, name: "芒种" },
  { deg: 90, name: "夏至" },
  { deg: 105, name: "小暑" },
  { deg: 120, name: "大暑" },
  { deg: 135, name: "立秋" },
  { deg: 150, name: "处暑" },
  { deg: 165, name: "白露" },
  { deg: 180, name: "秋分" },
  { deg: 195, name: "寒露" },
  { deg: 210, name: "霜降" },
  { deg: 225, name: "立冬" },
  { deg: 240, name: "小雪" },
  { deg: 255, name: "大雪" },
  { deg: 270, name: "冬至" },
];

const JIE_ANGLES = [315, 345, 15, 45, 75, 105, 135, 165, 195, 225, 255, 285];

const SOLAR_FESTIVALS = {
  "01-01": "元旦",
  "02-14": "情人节",
  "03-08": "妇女节",
  "03-12": "植树节",
  "04-01": "愚人节",
  "05-01": "劳动节",
  "05-04": "青年节",
  "06-01": "儿童节",
  "07-01": "建党节",
  "08-01": "建军节",
  "09-10": "教师节",
  "10-01": "国庆节",
  "10-31": "万圣夜",
  "12-24": "平安夜",
  "12-25": "圣诞节",
};

const LUNAR_FESTIVALS = {
  "1-1": "春节",
  "1-15": "元宵节",
  "2-2": "龙抬头",
  "5-5": "端午节",
  "7-7": "七夕节",
  "7-15": "中元节",
  "8-15": "中秋节",
  "9-9": "重阳节",
  "10-1": "寒衣节",
  "12-8": "腊八节",
  "12-23": "北方小年",
  "12-24": "南方小年",
};

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function ymdKey(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

export function isValidYmd(y, m, d) {
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > 31
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function parseYmd(str) {
  if (typeof str !== "string") return null;
  const m = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidYmd(year, month, day)) return null;
  return { year, month, day };
}

export function ymdToDn(y, m, d) {
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function dnToYmd(dn) {
  const dt = new Date(dn * DAY_MS);
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
    weekday: dt.getUTCDay(),
  };
}

export function formatShortMd(str) {
  const p = parseYmd(str);
  return p ? `${p.month}/${p.day}` : String(str ?? "");
}

export function getTodayYmd(now = new Date()) {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

export function getTodayCountdown(now = new Date()) {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0,
  );
  const diffMs = Math.max(0, nextMidnight.getTime() - now.getTime());
  const totalSeconds = Math.ceil(diffMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return {
    totalSeconds,
    hours,
    minutes,
    seconds,
    text: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
  };
}

export function getIsoWeek(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  return Math.ceil(((dt - yearStart) / DAY_MS + 1) / 7);
}

export function getDayOfYear(y, m, d) {
  return ymdToDn(y, m, d) - ymdToDn(y, 1, 1) + 1;
}

export function getYearProgress(y, m, d) {
  const startDn = ymdToDn(y, 1, 1);
  const todayDn = ymdToDn(y, m, d);
  const nextYearDn = ymdToDn(y + 1, 1, 1);
  // 与假期倒计时一样，按目标日期减去今天计算，今天仍算在剩余天数内。
  return {
    elapsedDays: todayDn - startDn,
    remainingDays: nextYearDn - todayDn,
    totalDays: nextYearDn - startDn,
  };
}

function norm360(deg) {
  let d = deg % 360;
  if (d < 0) d += 360;
  return d;
}

function formatGanzhi(index) {
  const i = ((index % 60) + 60) % 60;
  return STEMS[i % 10] + BRANCHES[i % 12];
}

function deltaTSeconds(year) {
  if (year >= 2005 && year <= 2050) {
    const t = year - 2000;
    return 62.92 + 0.32217 * t + 0.005589 * t * t;
  }
  if (year >= 1986 && year < 2005) {
    const t = year - 2000;
    return 63.86 + 0.3345 * t - 0.060374 * t * t + 0.0017275 * t * t * t;
  }
  if (year > 2050 && year <= 2150) {
    return -20 + 32 * ((year - 1820) / 100) ** 2 - 0.5628 * (2150 - year);
  }
  const t = year - 1900;
  return (
    -2.79 +
    1.494119 * t -
    0.0598939 * t * t +
    0.0061966 * t * t * t -
    0.000197 * t * t * t * t
  );
}

function jdeToUtcMs(jde) {
  const yearApprox = 2000 + (jde - 2451545.0) / 365.2425;
  return (jde - deltaTSeconds(yearApprox) / 86400 - 2440587.5) * DAY_MS;
}

function cstDayNumber(utcMs) {
  return Math.floor((utcMs + CST_OFFSET_MS) / DAY_MS);
}

function formatCstTime(utcMs) {
  const dt = new Date(utcMs + CST_OFFSET_MS);
  return `${pad2(dt.getUTCHours())}:${pad2(dt.getUTCMinutes())}`;
}

function solarApparentLongitude(jde) {
  const T = (jde - 2451545.0) / 36525.0;
  const L0 = norm360(280.46646 + 36000.76983 * T + 0.0003032 * T * T);
  const M = norm360(357.52911 + 35999.05029 * T - 0.0001537 * T * T);
  const Mr = M * DEG;
  const C =
    (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(Mr) +
    (0.019993 - 0.000101 * T) * Math.sin(2 * Mr) +
    0.000289 * Math.sin(3 * Mr);
  const sunTrueLon = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  return norm360(sunTrueLon - 0.00569 - 0.00478 * Math.sin(omega * DEG));
}

function findSolarTermUtcMs(year, targetDeg) {
  let jde =
    2451623.80984 +
    365.24218967 * (year - 2000) +
    norm360(targetDeg) * (365.2422 / 360);
  if (targetDeg >= 280) jde -= 365.24218967;
  for (let i = 0; i < 8; i++) {
    const lon = solarApparentLongitude(jde);
    let diff = targetDeg - lon;
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    jde += (diff / 360) * 365.2422;
    if (Math.abs(diff) < 1e-6) break;
  }
  return jdeToUtcMs(jde);
}

function newMoonUtcMs(k) {
  const T = k / 1236.85;
  const T2 = T * T;
  const T3 = T2 * T;
  const T4 = T3 * T;
  let jde =
    2451550.09766 +
    29.530588861 * k +
    0.00015437 * T2 -
    0.00000015 * T3 +
    0.00000000073 * T4;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const M =
    norm360(2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3) * DEG;
  const Mp =
    norm360(
      201.5643 +
        385.81693528 * k +
        0.0107582 * T2 +
        0.00001238 * T3 -
        0.000000058 * T4,
    ) * DEG;
  const F =
    norm360(
      160.7108 +
        390.67050284 * k -
        0.0016118 * T2 -
        0.00000227 * T3 +
        0.000000011 * T4,
    ) * DEG;
  const O =
    norm360(124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3) *
    DEG;

  jde +=
    -0.4072 * Math.sin(Mp) +
    0.17241 * E * Math.sin(M) +
    0.01608 * Math.sin(2 * Mp) +
    0.01039 * Math.sin(2 * F) +
    0.00739 * E * Math.sin(Mp - M) -
    0.00514 * E * Math.sin(Mp + M) +
    0.00208 * E * E * Math.sin(2 * M) -
    0.00111 * Math.sin(Mp - 2 * F) -
    0.00057 * Math.sin(Mp + 2 * F) +
    0.00056 * E * Math.sin(2 * Mp + M) -
    0.00042 * Math.sin(3 * Mp) +
    0.00042 * E * Math.sin(M + 2 * F) +
    0.00038 * E * Math.sin(M - 2 * F) -
    0.00024 * E * Math.sin(2 * Mp - M) -
    0.00017 * Math.sin(O) -
    0.00007 * Math.sin(Mp + 2 * M) +
    0.00004 * Math.sin(2 * Mp - 2 * F) +
    0.00004 * Math.sin(3 * M) +
    0.00003 * Math.sin(Mp + M - 2 * F) +
    0.00003 * Math.sin(2 * Mp + 2 * F) -
    0.00003 * Math.sin(Mp + M + 2 * F) +
    0.00003 * Math.sin(Mp - M + 2 * F) -
    0.00002 * Math.sin(Mp - M - 2 * F) -
    0.00002 * Math.sin(3 * Mp + M) +
    0.00002 * Math.sin(4 * Mp);

  const A1 = norm360(299.77 + 0.107408 * k - 0.009173 * T2) * DEG;
  const A2 = norm360(251.88 + 0.016321 * k) * DEG;
  const A3 = norm360(251.83 + 26.651886 * k) * DEG;
  const A4 = norm360(349.42 + 36.412478 * k) * DEG;
  const A5 = norm360(84.66 + 18.206239 * k) * DEG;
  const A6 = norm360(141.74 + 53.303771 * k) * DEG;
  const A7 = norm360(207.14 + 2.453732 * k) * DEG;
  const A8 = norm360(154.84 + 7.30686 * k) * DEG;
  const A9 = norm360(34.52 + 27.261239 * k) * DEG;
  const A10 = norm360(207.19 + 0.121824 * k) * DEG;
  const A11 = norm360(291.34 + 1.844379 * k) * DEG;
  const A12 = norm360(161.72 + 24.198154 * k) * DEG;
  const A13 = norm360(239.56 + 25.513099 * k) * DEG;
  const A14 = norm360(331.55 + 3.592518 * k) * DEG;

  jde +=
    0.000325 * Math.sin(A1) +
    0.000165 * Math.sin(A2) +
    0.000164 * Math.sin(A3) +
    0.000126 * Math.sin(A4) +
    0.00011 * Math.sin(A5) +
    0.000062 * Math.sin(A6) +
    0.00006 * Math.sin(A7) +
    0.000056 * Math.sin(A8) +
    0.000047 * Math.sin(A9) +
    0.000042 * Math.sin(A10) +
    0.00004 * Math.sin(A11) +
    0.000037 * Math.sin(A12) +
    0.000035 * Math.sin(A13) +
    0.000023 * Math.sin(A14);

  return jdeToUtcMs(jde);
}

const yearTermsCache = new Map();
const suiCache = new Map();

export function getYearSolarTerms(year) {
  if (yearTermsCache.has(year)) return yearTermsCache.get(year);
  const list = SOLAR_TERMS.map((t) => {
    const utcMs = findSolarTermUtcMs(year, t.deg);
    const dn = cstDayNumber(utcMs);
    return {
      deg: t.deg,
      name: t.name,
      utcMs,
      dn,
      timeStr: formatCstTime(utcMs),
      ...dnToYmd(dn),
    };
  });
  yearTermsCache.set(year, list);
  return list;
}

function getNewMoonDays(startDn, endDn) {
  const kApprox =
    Math.floor((startDn + 2440587.5 - 2451550.09766) / 29.530588861) - 2;
  const out = [];
  for (let k = kApprox; ; k++) {
    const dn = cstDayNumber(newMoonUtcMs(k));
    if (dn > endDn) break;
    if (dn >= startDn) out.push(dn);
  }
  return out;
}

function getSuiMonths(suiStartYear) {
  if (suiCache.has(suiStartYear)) return suiCache.get(suiStartYear);
  const zq = [];
  zq.push(cstDayNumber(findSolarTermUtcMs(suiStartYear, 270)));
  for (let deg = 300; deg <= 330; deg += 30) {
    zq.push(cstDayNumber(findSolarTermUtcMs(suiStartYear + 1, deg)));
  }
  for (let deg = 0; deg <= 270; deg += 30) {
    zq.push(cstDayNumber(findSolarTermUtcMs(suiStartYear + 1, deg)));
  }
  const dz0 = zq[0];
  const dz1 = zq[zq.length - 1];
  const moons = getNewMoonDays(dz0 - 35, dz1 + 40);
  let i0 = -1;
  let i1 = -1;
  for (let i = 0; i < moons.length - 1; i++) {
    if (moons[i] <= dz0 && dz0 < moons[i + 1]) i0 = i;
    if (moons[i] <= dz1 && dz1 < moons[i + 1]) i1 = i;
  }
  const monthCount = i1 - i0;
  const hasLeap = monthCount === 13;
  const months = [];
  let lunarMonthNum = 10;
  let lunarYear = suiStartYear;
  let leapAssigned = false;

  for (let idx = 0; idx < monthCount; idx++) {
    const startDn = moons[i0 + idx];
    const endDn = moons[i0 + idx + 1];
    const hasZq = zq.some((d) => d >= startDn && d < endDn);
    let isLeap = false;
    if (hasLeap && !leapAssigned && !hasZq) {
      isLeap = true;
      leapAssigned = true;
    } else {
      lunarMonthNum += 1;
      if (lunarMonthNum > 12) {
        lunarMonthNum = 1;
        lunarYear = suiStartYear + 1;
      }
    }
    months.push({
      startDn,
      endDn,
      days: endDn - startDn,
      year: lunarYear,
      month: lunarMonthNum,
      isLeap,
    });
  }
  suiCache.set(suiStartYear, months);
  return months;
}

export function getLunarDate(y, m, d) {
  const dn = ymdToDn(y, m, d);
  let monthEntry = null;
  for (const sy of [y - 1, y]) {
    const found = getSuiMonths(sy).find((mo) => dn >= mo.startDn && dn < mo.endDn);
    if (found) {
      monthEntry = found;
      break;
    }
  }
  if (!monthEntry) return null;

  const day = dn - monthEntry.startDn + 1;
  const monthLabel = `${monthEntry.isLeap ? "闰" : ""}${LUNAR_MONTH_NAMES[monthEntry.month]}`;
  const dayLabel = LUNAR_DAY_NAMES[day];
  const isChuxi =
    !monthEntry.isLeap && monthEntry.month === 12 && day === monthEntry.days;

  const gzYearIdx = (((monthEntry.year - 4) % 60) + 60) % 60;
  const gzYear = formatGanzhi(gzYearIdx);
  const zodiac = ZODIAC[(((monthEntry.year - 4) % 12) + 12) % 12];

  const candidateJie = [];
  for (const yr of [y - 1, y, y + 1]) {
    for (const t of getYearSolarTerms(yr)) {
      const mIdx = JIE_ANGLES.indexOf(t.deg);
      if (mIdx !== -1) {
        candidateJie.push({
          dn: t.dn,
          mIdx,
          solarYear: t.deg === 285 ? yr - 1 : yr,
        });
      }
    }
  }
  candidateJie.sort((a, b) => a.dn - b.dn);
  let activeJie = candidateJie[0];
  for (const j of candidateJie) {
    if (j.dn <= dn) activeJie = j;
    else break;
  }
  const solarYearStem = (((activeJie.solarYear - 4) % 10) + 10) % 10;
  const yinStem = (solarYearStem * 2 + 2) % 10;
  const gzMonth =
    STEMS[(yinStem + activeJie.mIdx) % 10] +
    BRANCHES[(activeJie.mIdx + 2) % 12];
  const gzDay = formatGanzhi(dn + 17);

  return {
    year: monthEntry.year,
    month: monthEntry.month,
    day,
    daysInMonth: monthEntry.days,
    isLeap: monthEntry.isLeap,
    isChuxi,
    monthLabel,
    dayLabel,
    gzYear,
    gzMonth,
    gzDay,
    zodiac,
  };
}

export function getSolarTermOnDate(y, m, d) {
  const dn = ymdToDn(y, m, d);
  return getYearSolarTerms(y).find((t) => t.dn === dn) || null;
}

export function getNextSolarTerm(y, m, d) {
  const dn = ymdToDn(y, m, d);
  const pool = [...getYearSolarTerms(y), ...getYearSolarTerms(y + 1)];
  for (const t of pool) {
    if (t.dn > dn) return { ...t, diffDays: t.dn - dn };
  }
  return null;
}

export function getFestivalsOnDate(y, m, d, lunar) {
  const list = [];
  if (lunar?.isChuxi) list.push("除夕");
  if (lunar && !lunar.isLeap) {
    const lf = LUNAR_FESTIVALS[`${lunar.month}-${lunar.day}`];
    if (lf) list.push(lf);
  }
  const sf = SOLAR_FESTIVALS[`${pad2(m)}-${pad2(d)}`];
  if (sf) list.push(sf);
  return list;
}

export function getMonthLunarSpan(y, m) {
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstLunar = getLunarDate(y, m, 1);
  const lastLunar = getLunarDate(y, m, daysInMonth);
  if (!firstLunar || !lastLunar) return "";
  const yearLabel =
    firstLunar.year === lastLunar.year
      ? `${firstLunar.gzYear}${firstLunar.zodiac}年`
      : `${firstLunar.gzYear}${firstLunar.zodiac} / ${lastLunar.gzYear}${lastLunar.zodiac}`;
  const monthSpan =
    firstLunar.monthLabel === lastLunar.monthLabel
      ? firstLunar.monthLabel
      : `${firstLunar.monthLabel} / ${lastLunar.monthLabel}`;
  return `${yearLabel} · ${monthSpan}`;
}
