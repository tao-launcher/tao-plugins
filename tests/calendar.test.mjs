import assert from "node:assert/strict";
import test from "node:test";
import {
  getDayOfYear,
  getFestivalsOnDate,
  getLunarDate,
  getMonthLunarSpan,
  getSolarTermOnDate,
  getTodayCountdown,
  getYearProgress,
  getYearSolarTerms,
  isValidYmd,
  parseYmd,
  ymdToDn,
} from "../plugins/calendar/lunar.js";
import {
  BUILTIN_HOLIDAY_YEARS,
  buildFallbackHolidayStore,
  buildHolidayIndex,
  fetchHolidayYear,
  getContiguousDateRanges,
  getHolidayRangeLabel,
  getNextHolidayInfo,
  parseInitialCalendarQuery,
  shouldAutoRefreshYear,
  validateAndNormalizeHolidayCn,
  validateStoredHolidayYear,
} from "../plugins/calendar/holidays.js";

test("农历算法覆盖 GB/T 33661-2017 午夜朔日边界、闰月与干支", () => {
  const cases = [
    [2025, 1, 28, "腊月", "廿九", true, "甲辰", "龙"],
    [2025, 1, 29, "正月", "初一", false, "乙巳", "蛇"],
    [2025, 7, 25, "闰六月", "初一", false, "乙巳", "蛇"],
    [2026, 2, 16, "腊月", "廿九", true, "乙巳", "蛇"],
    [2026, 2, 17, "正月", "初一", false, "丙午", "马"],
    [2026, 12, 21, "冬月", "十三", false, "丙午", "马"],
    [2027, 2, 5, "腊月", "廿九", true, "丙午", "马"],
    [2027, 2, 6, "正月", "初一", false, "丁未", "羊"],
    [2030, 2, 3, "正月", "初一", false, "庚戌", "狗"],
    [2033, 12, 22, "闰冬月", "初一", false, "癸丑", "牛"],
  ];

  for (const [y, m, d, monthLabel, dayLabel, isChuxi, gzYear, zodiac] of cases) {
    const info = getLunarDate(y, m, d);
    assert.ok(info, `${y}-${m}-${d}`);
    assert.equal(info.monthLabel, monthLabel, `${y}-${m}-${d}`);
    assert.equal(info.dayLabel, dayLabel, `${y}-${m}-${d}`);
    assert.equal(info.isChuxi, isChuxi, `${y}-${m}-${d}`);
    assert.equal(info.gzYear, gzYear, `${y}-${m}-${d}`);
    assert.equal(info.zodiac, zodiac, `${y}-${m}-${d}`);
  }

  // 2026-12-21 为丙午年 庚子月 己巳日
  const todayInfo = getLunarDate(2026, 12, 21);
  assert.equal(todayInfo.gzMonth, "庚子");
  assert.equal(todayInfo.gzDay, "己巳");

  // 2027-02-04 立春当天：民历仍属丙午年腊月廿八，节气月柱已切换为壬寅月
  const lichun2027 = getLunarDate(2027, 2, 4);
  assert.equal(lichun2027.gzYear, "丙午");
  assert.equal(lichun2027.gzMonth, "壬寅");
  assert.equal(getSolarTermOnDate(2027, 2, 4)?.name, "立春");
  assert.equal(getSolarTermOnDate(2026, 12, 22)?.name, "冬至");
  assert.equal(getFestivalsOnDate(2027, 2, 5, getLunarDate(2027, 2, 5))[0], "除夕");
  assert.equal(getYearSolarTerms(2026).length, 24);
  assert.equal(getMonthLunarSpan(2026, 2), "乙巳蛇 / 丙午马 · 腊月 / 正月");
});

test("日期校验拒绝非法公历日期", () => {
  assert.equal(isValidYmd(2026, 2, 30), false);
  assert.equal(isValidYmd(2024, 2, 29), true);
  assert.equal(parseYmd("2026-02-29"), null);
  assert.deepEqual(parseYmd("2026-12-21"), { year: 2026, month: 12, day: 21 });
});

test("内置 2025–2027 法定节假日与调休索引完整", () => {
  const index = buildHolidayIndex(buildFallbackHolidayStore());
  assert.equal(BUILTIN_HOLIDAY_YEARS[2025].items.reduce((s, h) => s + h.offDays.length, 0), 28);
  assert.equal(BUILTIN_HOLIDAY_YEARS[2026].items.reduce((s, h) => s + h.offDays.length, 0), 33);
  assert.equal(BUILTIN_HOLIDAY_YEARS[2027].items.reduce((s, h) => s + h.offDays.length, 0), 29);

  assert.equal(index.scheduleMap.get("2026-02-14")?.type, "work");
  assert.equal(index.scheduleMap.get("2026-02-17")?.type, "rest");
  assert.equal(index.scheduleMap.get("2027-02-05")?.type, "rest");
  assert.equal(index.scheduleMap.get("2027-01-31")?.type, "work");
  assert.equal(index.scheduleMap.get("2027-02-14")?.type, "work");
});

test("最近假期按日期差倒数，假期内从第 1 天开始，结束后切换到下一假期", () => {
  const index = buildHolidayIndex(buildFallbackHolidayStore());
  const cases = [
    [2026, 12, 29, "元旦", false, "3 天后"],
    [2026, 12, 31, "元旦", false, "明天放假"],
    [2027, 1, 1, "元旦", true, "第 1 / 3 天"],
    [2027, 1, 2, "元旦", true, "第 2 / 3 天"],
    [2027, 1, 3, "元旦", true, "最后一天"],
    [2027, 1, 4, "春节", false, "32 天后"],
    [2027, 2, 3, "春节", false, "2 天后"],
    [2027, 2, 4, "春节", false, "明天放假"],
    [2027, 2, 5, "春节", true, "第 1 / 9 天"],
    [2027, 6, 9, "端午节", true, "仅此一天"],
  ];
  for (const [year, month, day, name, ongoing, label] of cases) {
    const info = getNextHolidayInfo(index, ymdToDn(year, month, day));
    assert.equal(info.holiday.name, name);
    assert.equal(info.ongoing, ongoing);
    assert.equal(info.label, label);
    assert.equal(info.jumpDn, info.holiday.startDn);
  }
  assert.equal(getNextHolidayInfo(index, ymdToDn(2027, 10, 8)), null);
});

test("假期提示标明剩余天数的起点，节后首个工作日考虑周末和补班", () => {
  const index = buildHolidayIndex(buildFallbackHolidayStore());
  const newYear = getNextHolidayInfo(index, ymdToDn(2027, 1, 1));
  assert.match(newYear.title, /1\/1–1\/3，共 3 天/);
  assert.match(newYear.title, /今天之后还剩 2 天/);
  assert.match(newYear.title, /1 月 4 日（星期一）/);
  const spring = getNextHolidayInfo(index, ymdToDn(2027, 1, 4));
  assert.match(spring.title, /32 天（不含今天）/);
  assert.match(spring.title, /2 月 14 日（星期日，调休补班）/);
  const fridays = buildHolidayIndex({
    2027: { items: [
      { name: "年初假期", offDays: ["2027-01-01"] },
      { name: "年末假期", offDays: ["2027-12-31"] },
    ] },
  });
  assert.match(getNextHolidayInfo(fridays, ymdToDn(2027, 1, 1)).title, /1 月 4 日（星期一）/);
  assert.doesNotMatch(getNextHolidayInfo(fridays, ymdToDn(2027, 12, 31)).title, /节后首个工作日/);
});

test("holiday-cn JSON 校验、分组与非连续假期区间处理", () => {
  const payload = {
    year: 2028,
    papers: ["国务院办公厅关于2028年部分节假日安排的通知（国办发明电〔2027〕9号）"],
    days: [
      { name: "元旦", date: "2028-01-01", isOffDay: true },
      { name: "元旦", date: "2028-01-02", isOffDay: true },
      { name: "国庆节、中秋节", date: "2028-10-01", isOffDay: true },
      { name: "国庆节、中秋节", date: "2028-10-03", isOffDay: true },
      { name: "国庆节、中秋节", date: "2028-10-08", isOffDay: false },
    ],
  };

  const ok = validateAndNormalizeHolidayCn(payload, 2028, {
    sourceLabel: "jsDelivr",
    fetchedAt: 1000,
  });
  assert.equal(ok.status, "ok");
  assert.equal(ok.record.notice, "国办发明电〔2027〕9号");
  assert.equal(ok.record.items.length, 2);
  const nd = ok.record.items[1];
  assert.equal(nd.name, "国庆节·中秋节");
  assert.equal(nd.shortName, "国庆中秋");
  assert.equal(getHolidayRangeLabel(nd), "10/1、10/3");
  assert.deepEqual(getContiguousDateRanges(nd.offDays), [
    { start: "2028-10-01", end: "2028-10-01" },
    { start: "2028-10-03", end: "2028-10-03" },
  ]);

  const idx = buildHolidayIndex({ 2028: ok.record });
  assert.equal(idx.scheduleMap.get("2028-10-02"), undefined);
  assert.equal(idx.scheduleMap.get("2028-10-08")?.type, "work");
  const gap = getNextHolidayInfo(idx, ymdToDn(2028, 10, 2));
  assert.equal(gap.ongoing, false);
  assert.equal(gap.label, "明天放假");
  assert.equal(gap.jumpDn, ymdToDn(2028, 10, 3));
  assert.equal(getNextHolidayInfo(idx, gap.jumpDn).label, "最后一天");

  assert.equal(validateAndNormalizeHolidayCn({ year: 2028, days: [] }, 2028).status, "unpublished");
  assert.equal(validateAndNormalizeHolidayCn({ year: 2027, days: payload.days }, 2028).status, "invalid");
  assert.equal(
    validateAndNormalizeHolidayCn({ year: 2028, days: [{ name: "元旦", date: "2028-02-30", isOffDay: true }] }, 2028).status,
    "invalid",
  );
  assert.equal(validateStoredHolidayYear({ ...ok.record, year: 2027 }, 2028), null);
  assert.equal(validateStoredHolidayYear(ok.record, 2028)?.source, "cache");
});

test("在线双源拉取回退、404 未发布与刷新策略", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    if (url.includes("cdn.jsdelivr.net")) {
      return new Response("boom", { status: 502 });
    }
    return Response.json({
      year: 2028,
      papers: ["国办发明电〔2027〕9号"],
      days: [{ name: "元旦", date: "2028-01-01", isOffDay: true }],
    });
  });

  const res = await fetchHolidayYear(2028, { useHostFetch: false, nowMs: 12345 });
  assert.equal(res.status, "ok");
  assert.equal(res.record.sourceLabel, "Fastly CDN");
  assert.equal(calls.length, 2);

  t.mock.method(globalThis, "fetch", async () => new Response("Not Found", { status: 404 }));
  const notPub = await fetchHolidayYear(2029, { useHostFetch: false });
  assert.equal(notPub.status, "unpublished");

  const today = { year: 2026, month: 12, day: 21 };
  const now = 1_700_000_000_000;
  assert.equal(shouldAutoRefreshYear(2027, undefined, today, now), true);
  assert.equal(shouldAutoRefreshYear(2027, { source: "builtin", fetchedAt: 0 }, today, now), true);
  assert.equal(shouldAutoRefreshYear(2027, { source: "cache", fetchedAt: now - 2 * 3_600_000 }, today, now), false);
  assert.equal(shouldAutoRefreshYear(2027, { source: "cache", fetchedAt: now - 2 * 86_400_000 }, today, now), true);
  assert.equal(shouldAutoRefreshYear(2026, { source: "cache", fetchedAt: now - 2 * 86_400_000 }, today, now), false);
});

test("快捷唤醒词解析支持日期、年月、年份、节日与今天", () => {
  assert.deepEqual(parseInitialCalendarQuery("2027-02-06"), { year: 2027, month: 2, day: 6 });
  assert.deepEqual(parseInitialCalendarQuery("日历 2027年2月"), { year: 2027, month: 2, day: null });
  assert.deepEqual(parseInitialCalendarQuery("2028"), { year: 2028, month: null, day: null });
  assert.deepEqual(parseInitialCalendarQuery("五一"), { holidayKeyword: "劳动节" });
  assert.deepEqual(parseInitialCalendarQuery("春节"), { holidayKeyword: "春节" });
  assert.deepEqual(parseInitialCalendarQuery("今天"), { today: true });
  assert.equal(parseInitialCalendarQuery("2026-02-30"), null);
});

test("年度进度计入今天，剩余天数比到次年元旦的倒计时少一天", () => {
  const index = buildHolidayIndex(buildFallbackHolidayStore());
  const newYear = index.scheduleMap.get("2027-01-01").holiday;
  assert.equal(getDayOfYear(2026, 12, 29), 363);
  for (const day of [29, 30, 31]) {
    const progress = getYearProgress(2026, 12, day);
    assert.equal(progress.remainingDays, newYear.startDn - ymdToDn(2026, 12, day) - 1);
    assert.equal(progress.elapsedDays, getDayOfYear(2026, 12, day));
    assert.equal(progress.elapsedDays + progress.remainingDays, 365);
  }
});

test("元旦是年度第 1 天，闰日是第 60 天，年末没有剩余天数", () => {
  assert.deepEqual(getYearProgress(2027, 1, 1), {
    elapsedDays: 1, remainingDays: 364, totalDays: 365,
  });
  assert.deepEqual(getYearProgress(2027, 12, 31), {
    elapsedDays: 365, remainingDays: 0, totalDays: 365,
  });
  assert.deepEqual(getYearProgress(2028, 2, 29), {
    elapsedDays: 60, remainingDays: 306, totalDays: 366,
  });
  assert.deepEqual(getYearProgress(2028, 12, 31), {
    elapsedDays: 366, remainingDays: 0, totalDays: 366,
  });
});

test("今日倒计时精确到秒并处理子秒与午夜边界", () => {
  assert.deepEqual(getTodayCountdown(new Date(2026, 11, 23, 17, 48, 11, 0)), {
    totalSeconds: 22309,
    hours: 6,
    minutes: 11,
    seconds: 49,
    text: "06:11:49",
  });
  assert.deepEqual(getTodayCountdown(new Date(2026, 11, 23, 23, 59, 59, 400)), {
    totalSeconds: 1,
    hours: 0,
    minutes: 0,
    seconds: 1,
    text: "00:00:01",
  });
  assert.deepEqual(getTodayCountdown(new Date(2026, 11, 23, 0, 0, 0, 0)), {
    totalSeconds: 86400,
    hours: 24,
    minutes: 0,
    seconds: 0,
    text: "24:00:00",
  });
  assert.equal(getTodayCountdown(new Date(2026, 11, 23, 12, 0, 0, 20)).text, "12:00:00");
});
