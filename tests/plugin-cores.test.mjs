import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import test from "node:test";
import { evaluatePadRows, parseMultilinePaste } from "../plugins/calc-pad/engine.js";
import { buildPlainTextSummary } from "../plugins/calc-pad/exporter.js";
import { computeAllHashes, ExtraCodecs, generateUuidV7 } from "../plugins/codec/crypto-core.js";
import {
  buildFallbackRates, convertCurrency, evalAmountExpr, fetchLiveUsdRates,
  parseInitialCurrencyQuery, quoteOrigin, removeCurrency, validRates,
} from "../plugins/currency/currencies.js";
import {
  calculateSubnet, octetsToUint32, parseSmartIpText, planMaskForHosts, uint32ToOctets,
} from "../plugins/subnet-calc/subnet.js";
import { formatDurationSpan, formatInZone, parseSmartTimeInput } from "../plugins/timestamp/time-core.js";
import { md5Hex, sha256Hex } from "../plugins/translate/providers.js";

function calculate(...expressions) {
  return evaluatePadRows(expressions.map(expr => ({ expr, note: "" }))).at(-1);
}

test("稿纸聚合函数的逗号分隔参数，保留普通算式的千分位", () => {
  for (const [expr, result] of [
    ["sum(100,200.50)", "300.5"], ["sum(100, 200.50)", "300.5"],
    ["avg(10,100.5)", "55.25"], ["count(10,100.5)", "2"],
    ["1,234.56", "1234.56"], ["sum(1_234.56,1)", "1235.56"],
    ["sum((1,234.56),1)", "1235.56"], ["0.1+0.2", "0.3"],
  ]) assert.equal(calculate(expr).rawText, result, expr);
});

test("稿纸行号有界，支持倒序区间，极小数复制不丢精度", () => {
  assert.equal(calculate("10", "20", "sum(#2:#1)").rawText, "30");
  for (const range of ["#0:#1", "#1:#302", "#9007199254740992:#9007199254740992"]) {
    assert.equal(calculate(`sum(${range})`).status, "error");
  }
  const n = calculate("1e-11");
  assert.equal(n.formatted, "0.00000000001");
  assert.equal(n.rawText, n.formatted);
  assert.equal(calculate("1e-11", "ans*1e11").rawText, "1");
});

test("单行稿纸带备注导出后可再次导入，普通单行仍正常粘贴", () => {
  const pad = { title: "示例", rows: [{ note: "公交", expr: "2+3" }] };
  assert.deepEqual(parseMultilinePaste(buildPlainTextSummary(pad)), pad.rows);
  assert.equal(parseMultilinePaste("2+3"), null);
});

test("汇率源缺项不会混入参考价，状态取决于货币对两端", async t => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ rates: { CNY: 7.5, JPY: 0, EUR: -2, GBP: "invalid" } }));
  const live = await fetchLiveUsdRates(false);
  assert.deepEqual(live.rates, { USD: 1, CNY: 7.5 });
  assert.deepEqual(validRates({ cny: 7.5, usd: 100, jpy: Infinity }), live.rates);
  const state = { quotedCodes: Object.keys(live.rates), isLive: true };
  assert.equal(quoteOrigin(state, "USD", "CNY"), "实时");
  assert.equal(quoteOrigin(state, "USD", "JPY"), "参考");
  assert.equal(quoteOrigin(state, "JPY", "CNY"), "参考");
  state.isLive = false;
  assert.equal(quoteOrigin(state, "USD", "CNY"), "缓存");
});

test("移除基准币种时保持其他币种价值，并保留最少两个币种", () => {
  const state = {
    watchlist: ["CNY", "USD", "JPY"], baseCode: "USD", baseAmount: 100,
    rates: { ...buildFallbackRates(), CNY: 7.5, JPY: 150 },
  };
  assert.ok(removeCurrency(state, "USD"));
  assert.equal(state.baseCode, "CNY");
  assert.equal(state.baseAmount, 750);
  assert.equal(convertCurrency(state.baseAmount, state.baseCode, "JPY", state.rates), 15000);
  assert.equal(removeCurrency(state, "CNY"), false);
});

test("金额算式和快捷查询拒绝不完整的表达式与无效的目标币种", () => {
  for (const s of ["10*(20+3", "1,2", "1.2.3", "10/0", "12+"]) {
    assert.equal(evalAmountExpr(s), null, s);
  }
  assert.equal(evalAmountExpr("1,200 * (3+4)"), 8400);
  assert.equal(parseInitialCurrencyQuery("100 usd to xyz"), null);
  assert.equal(parseInitialCurrencyQuery("100美元转日元").toCode, "JPY");
  assert.equal(parseInitialCurrencyQuery("100 usd").toCode, "CNY");
});

test("IPv4 导入时区分缺省前缀、显式非法前缀、非连续掩码", () => {
  for (const ip of [
    "192.168.1.99/33", "192.168.1.99/128", "10.0.0.1/24x", "10.0.0.1/",
    "10.0.0.1 255.0.255.0", "10.0.0.1 255.999.0.0", "0xC0A80001/44",
  ]) assert.equal(parseSmartIpText(ip), null, ip);
  assert.equal(parseSmartIpText("192.168.1.99").bits, null);
  assert.equal(parseSmartIpText("192.168.1.99/0").bits, 0);
  assert.equal(parseSmartIpText("10.0.0.1 255.255.252.0").bits, 22);
  assert.equal(parseSmartIpText("0xC0A80001/32").bits, 32);
  assert.equal(planMaskForHosts(1.5), null);
  assert.equal(planMaskForHosts(0), null);
});

test("IPv4 从 /0 到 /32 的网络、广播及可用地址边界", () => {
  for (let bits = 0; bits <= 32; bits++) {
    for (const ip of [0, 1, 99, 10100200, 2 ** 31, 2 ** 32 - 2, 2 ** 32 - 1]) {
      const r = calculateSubnet(uint32ToOctets(ip), bits);
      const span = 2 ** (32 - bits);
      const start = Math.floor(ip / span) * span;
      const skip = bits < 31 ? 1 : 0;
      assert.equal(octetsToUint32(r.networkOctets), start);
      assert.equal(octetsToUint32(r.broadcastOctets), start + span - 1);
      assert.equal(octetsToUint32(r.firstOctets), start + skip);
      assert.equal(octetsToUint32(r.lastOctets), start + span - 1 - skip);
      assert.equal(r.usableCount, span - 2 * skip);
    }
  }
});

test("负微秒、负纳秒、十进制秒及带时区的 ISO 时间保留纳秒", () => {
  for (const [s, ns] of [
    ["-1700000000123456", -1700000000123456000n],
    ["-1700000000123456789", -1700000000123456789n],
    ["-0.000000001", -1n], ["1700000000.123456", 1700000000123456000n],
    ["1700000000.123456789", 1700000000123456789n],
    ["2026-01-01T00:00:00.123456789Z", 1767225600123456789n],
    ["2026-01-01T08:00:00.123456789+08:00", 1767225600123456789n],
  ]) {
    const { epochMs, subNs } = parseSmartTimeInput(s, "Asia/Shanghai");
    assert.equal(BigInt(epochMs) * 1000000n + subNs, ns, s);
    assert.ok(subNs >= 0n && subNs < 1000000n);
  }
});

test("ISO 时间在本地时区和 UTC 间转换保留纳秒", () => {
  const { epochMs, subNs } = parseSmartTimeInput("2026-01-01T00:00:00.123456789Z", "UTC");
  const options = { withMs: true, iso: true, subNs };
  assert.equal(formatInZone(epochMs, "Asia/Shanghai", options), "2026-01-01T08:00:00.123456789+08:00");
  assert.equal(formatInZone(epochMs, "UTC", options), "2026-01-01T00:00:00.123456789Z");
});

test("时间差先计算纳秒再显示毫秒，跨边界和负间隔均精确", () => {
  assert.equal(formatDurationSpan(1, -999999n).totalMs, "0.000001");
  assert.equal(formatDurationSpan(-1, 999999n).totalSeconds, "-0.000000001");
  assert.equal(formatDurationSpan(1000).totalMs, "1,000");
});

test("拒绝非法日历日期和夏令时跳过的本地时间", () => {
  for (const s of ["20260230", "20260230000000", "2026-02-30", "2026-02-30T12:30:00Z",
    "2026-03-08 02:30:00", "2026-01-01 25:80:00"]) {
    assert.equal(parseSmartTimeInput(s, "America/New_York"), null, s);
  }
  assert.ok(parseSmartTimeInput("2026-03-08 03:30:00", "America/New_York"));
  assert.ok(parseSmartTimeInput("2024-02-29", "UTC"));
});

test("编码与翻译的摘要及 HMAC 和 Node 内置结果一致", () => {
  for (const s of ["", "中文😊", ...[55,56,63,64,65,111,112,127,128,129,257,512].map(n => "a".repeat(n))]) {
    assert.equal(md5Hex(s), createHash("md5").update(s).digest("hex"));
    assert.equal(sha256Hex(s), createHash("sha256").update(s).digest("hex"));
    for (const key of ["", "key", "密钥".repeat(40)]) {
      const out = computeAllHashes(s, key);
      for (const alg of ["md5", "sha1", "sha256", "sha512"]) {
        const ref = key ? createHmac(alg, key) : createHash(alg);
        assert.equal(out[alg === "md5" ? "md5_32" : alg], ref.update(s).digest("hex"));
      }
    }
  }
});

test("Hex 拒绝非法字符和残缺字节", () => {
  assert.equal(ExtraCodecs.hex.decode("41 42:43"), "ABC");
  assert.throws(() => ExtraCodecs.hex.decode("41zz42"), /第 3 个字符/);
  assert.throws(() => ExtraCodecs.hex.decode("F"));
});

test("UUID v7 在同一毫秒序列回绕及系统时钟回拨后仍递增", t => {
  let time = 1700000000000;
  t.mock.method(Date, "now", () => time);
  let last = generateUuidV7();
  for (let i = 0; i < 8200; i++) {
    if (i === 8000) time--;
    const next = generateUuidV7();
    assert.ok(next > last);
    last = next;
  }
});
