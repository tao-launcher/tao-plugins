import assert from "node:assert/strict";
import test from "node:test";
import {
  CORE_INDICES,
  computeSeriesXRatios,
  currencyForStock,
  downsampleSeries,
  fetchBatchQuotes,
  fetchStockTrend,
  formatLargeNumber,
  formatVolume,
  getExchangeClockLabel,
  getIntradayProgress,
  getMarketTradingStatus,
  normalizeEastmoneySuggestItem,
  normalizeSearchInput,
  parseBinance24hrTickers,
  parseCoinGeckoSearch,
  parseEastmoneyBatchQuotes,
  parseTencentQuotes,
  parseTencentSmartbox,
  parseTimeOfDayMinutes,
  priceDecimals,
  searchLocalCatalog,
  searchStocks,
  unitForStock,
  unitLabelForStock,
} from "../plugins/stock-monitor/api.mjs";

test("股票与加密货币：规范化跨市场代码前缀与后缀", () => {
  assert.deepEqual(normalizeSearchInput("sh600519"), {
    keyword: "600519",
    hintedMarket: "CN",
  });
  assert.deepEqual(normalizeSearchInput("002594.SZ"), {
    keyword: "002594",
    hintedMarket: "CN",
  });
  assert.deepEqual(normalizeSearchInput("700.hk"), {
    keyword: "00700",
    hintedMarket: "HK",
  });
  assert.deepEqual(normalizeSearchInput("$nvda"), {
    keyword: "NVDA",
    hintedMarket: "US",
  });
  assert.deepEqual(normalizeSearchInput("AAPL.US"), {
    keyword: "AAPL",
    hintedMarket: "US",
  });
  assert.deepEqual(normalizeSearchInput("btc/usdt"), {
    keyword: "BTC",
    hintedMarket: "CRYPTO",
  });
  assert.deepEqual(normalizeSearchInput("$eth"), {
    keyword: "ETH",
    hintedMarket: "CRYPTO",
  });
});

test("股票与加密货币：双语本地目录支持中文、英文、代码与拼音检索", () => {
  assert.equal(searchLocalCatalog("茅台")[0]?.id, "sh600519");
  assert.equal(searchLocalCatalog("Moutai")[0]?.id, "sh600519");
  assert.equal(searchLocalCatalog("gzmt")[0]?.id, "sh600519");
  assert.equal(searchLocalCatalog("Tencent", "HK")[0]?.id, "hk00700");
  assert.equal(searchLocalCatalog("NVIDIA")[0]?.id, "usNVDA");
  assert.equal(searchLocalCatalog("比特币")[0]?.id, "crypto_BTC");
  assert.equal(searchLocalCatalog("Ethereum", "CRYPTO")[0]?.id, "crypto_ETH");
  assert.equal(searchLocalCatalog("00700", "CN").length, 0);
});

test("股票与加密货币：东方财富与腾讯检索结果规范化及非权益品种过滤", async () => {
  const cn = normalizeEastmoneySuggestItem({
    Code: "600519",
    Name: "贵州茅台",
    MktNum: "1",
    QuoteID: "1.600519",
    SecurityTypeName: "沪A",
    Classify: "AStock",
    PinYin: "GZMT",
  });
  assert.equal(cn?.id, "sh600519");
  assert.equal(cn?.symbol, "600519.SH");
  assert.equal(cn?.currency, "¥");

  const hk = normalizeEastmoneySuggestItem({
    Code: "700",
    Name: "腾讯控股",
    MktNum: "116",
    SecurityTypeName: "港股",
    Classify: "HK",
  });
  assert.equal(hk?.id, "hk00700");
  assert.equal(hk?.code, "00700");
  assert.equal(hk?.currency, "HK$");

  const us = normalizeEastmoneySuggestItem({
    Code: "BRK_B",
    Name: "伯克希尔-B",
    MktNum: "106",
    SecurityTypeName: "美股",
    Classify: "UsStock",
  });
  assert.equal(us?.id, "usBRK.B");
  assert.equal(us?.code, "BRK.B");
  assert.equal(us?.secid, "106.BRK_B");
  assert.equal(us?.currency, "$");

  assert.equal(
    normalizeEastmoneySuggestItem({
      Code: "113050",
      Name: "南银转债",
      MktNum: "1",
      SecurityTypeName: "可转债",
    }),
    null,
  );

  const smartbox = parseTencentSmartbox(
    'v_hint="sh~600519~\\u8d35\\u5dde\\u8305\\u53f0~gzmt~GP-A^hk~00700~\\u817e\\u8baf\\u63a7\\u80a1~txkg~GP^us~ORCL.N~\\u7532\\u9aa8\\u6587~jgw~GP";',
  );
  assert.equal(smartbox.length, 3);
  assert.equal(smartbox[2].id, "usORCL");

  const results = await searchStocks(
    async (url) => {
      if (url.includes("searchapi.eastmoney.com")) {
        return { ok: false, status: 503, body: "", json: () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        body: 'v_hint="us~CRM.N~\\u8d5b\\u5bcc\\u65f6~sfs~GP";',
        json: () => ({}),
      };
    },
    "CRM",
    "US",
  );
  assert.equal(results[0]?.id, "usCRM");
  assert.equal(results[0]?.name, "赛富时");
});

test("股票与加密货币：股票批量行情容灾、开盘前兜底与分时解析", async () => {
  const parsed = parseEastmoneyBatchQuotes({
    data: {
      diff: [
        {
          f12: "600519",
          f13: 1,
          f14: "贵州茅台",
          f2: "-",
          f3: "-",
          f4: "-",
          f15: "-",
          f16: "-",
          f17: "-",
          f18: 1530.5,
          f20: 1920000000000,
        },
      ],
    },
  });
  assert.equal(parsed.get("1.600519")?.price, 1530.5);

  const mockFetch = async (url) => {
    if (url.includes("push2.eastmoney.com")) {
      return {
        ok: true,
        status: 200,
        body: "",
        json: () => ({
          data: {
            diff: [
              {
                f12: "ORCL",
                f13: 106,
                f14: "甲骨文",
                f2: 178.4,
                f3: 2.35,
                f4: 4.1,
                f15: 180.0,
                f16: 175.2,
                f17: 175.8,
                f18: 174.3,
              },
            ],
          },
        }),
      };
    }
    const fields = new Array(48).fill("0");
    fields[1] = "腾讯控股";
    fields[2] = "00700";
    fields[3] = "418.60";
    fields[4] = "411.00";
    fields[31] = "7.60";
    fields[32] = "1.85";
    return {
      ok: true,
      status: 200,
      body: `v_hk00700="${fields.join("~")}";`,
      json: () => ({}),
    };
  };

  const { quotes, resolvedSecids } = await fetchBatchQuotes(
    mockFetch,
    [
      { id: "usORCL", market: "US", code: "ORCL", secid: "", tencentCode: "usORCL" },
      { id: "hk00700", market: "HK", code: "00700", secid: "116.00700", tencentCode: "hk00700" },
    ],
    false,
  );
  assert.equal(resolvedSecids.get("usORCL"), "106.ORCL");
  assert.equal(quotes.get("hk00700")?.price, 418.6);
  assert.equal(parseTencentQuotes("").size, 0);

  const trend = await fetchStockTrend(
    async (url) => {
      if (url.includes("eastmoney.com")) {
        return { ok: false, status: 500, body: "", json: () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        body: "",
        json: () => ({
          data: {
            sh600519: {
              data: { data: ["0930 1536.00 120", "1130 1568.00 560"] },
              qt: { sh600519: ["1", "贵州茅台", "600519", "1568.00", "1530.50"] },
            },
          },
        }),
      };
    },
    { id: "sh600519", market: "CN", secid: "1.600519", tencentCode: "sh600519" },
    "1D",
  );
  assert.equal(trend?.prevClose, 1530.5);
  assert.equal(downsampleSeries(Array.from({ length: 80 }, (_, i) => ({ label: String(i), price: i + 1 })), 20).length, 20);
});

test("股票与加密货币：加密货币检索、Binance 与 CoinGecko 容灾及自适应精度", async () => {
  const cgCoins = parseCoinGeckoSearch({
    coins: [
      { id: "tether", name: "Tether", symbol: "USDT" },
      { id: "hyperliquid", name: "Hyperliquid", symbol: "HYPE" },
      { id: "wrapped-hype", name: "Wrapped HYPE", symbol: "HYPE" },
    ],
  });
  assert.equal(cgCoins.length, 1);
  assert.equal(cgCoins[0].id, "crypto_HYPE");

  const probeResults = await searchStocks(
    async (url) => {
      if (url.includes("coingecko.com")) {
        return { ok: false, status: 429, body: "", json: () => ({}) };
      }
      if (url.includes("symbol=WIFUSDT")) {
        return {
          ok: true,
          status: 200,
          body: "",
          json: () => ({ symbol: "WIFUSDT", lastPrice: "2.4500" }),
        };
      }
      return { ok: false, status: 404, body: "", json: () => ({}) };
    },
    "WIF",
    "CRYPTO",
  );
  assert.equal(probeResults[0]?.id, "crypto_WIF");

  const { quotes } = await fetchBatchQuotes(
    async (url) => {
      if (url.includes("symbols=")) {
        return { ok: false, status: 400, body: "", json: () => ({ code: -1121 }) };
      }
      if (url.includes("symbol=BTCUSDT")) {
        return {
          ok: true,
          status: 200,
          body: "",
          json: () => ({
            symbol: "BTCUSDT",
            lastPrice: "104280.50",
            openPrice: "101588.00",
            highPrice: "105120.00",
            lowPrice: "100940.00",
            priceChange: "2692.50",
            priceChangePercent: "2.65",
            volume: "24100.5",
            quoteVolume: "2510000000",
          }),
        };
      }
      if (url.includes("api.coingecko.com/api/v3/coins/markets")) {
        return {
          ok: true,
          status: 200,
          body: "",
          json: () => [
            {
              id: "hyperliquid",
              name: "Hyperliquid",
              current_price: 28.45,
              high_24h: 29.8,
              low_24h: 26.1,
              price_change_24h: 1.95,
              price_change_percentage_24h: 7.36,
              total_volume: 420000000,
              market_cap: 9500000000,
            },
          ],
        };
      }
      return { ok: false, status: 400, body: "", json: () => ({}) };
    },
    [
      { id: "crypto_BTC", market: "CRYPTO", code: "BTC", binancePair: "BTCUSDT", cgId: "bitcoin" },
      { id: "crypto_HYPE", market: "CRYPTO", code: "HYPE", binancePair: "HYPEUSDT", cgId: "hyperliquid" },
    ],
    false,
  );

  assert.equal(quotes.get("crypto_BTC")?.price, 104280.5);
  assert.equal(quotes.get("crypto_HYPE")?.price, 28.45);
  assert.equal(parseBinance24hrTickers({}).size, 0);
  assert.equal(priceDecimals({ market: "CRYPTO", code: "PEPE" }, 0.00002138), 8);
  assert.equal(formatLargeNumber(1.97e12), "1.97万亿");
  assert.equal(formatVolume(24100, "CRYPTO", "BTC"), "2.4万 BTC");
  assert.equal(getMarketTradingStatus("CRYPTO", new Date("2026-12-13T02:00:00Z")).kind, "live");
});

test("股票与加密货币：分时曲线横轴按各市场交易时段映射时间比例", () => {
  assert.equal(parseTimeOfDayMinutes("2026-12-24 11:41"), 701);
  assert.equal(parseTimeOfDayMinutes("09:30"), 570);
  assert.equal(parseTimeOfDayMinutes("2026-12-24"), null);

  // HK: 09:30-12:00 (150m) + 13:00-16:00 (180m) = 330m
  assert.equal(getIntradayProgress("HK", "2026-12-24 09:20"), 0);
  assert.equal(getIntradayProgress("HK", "2026-12-24 09:30"), 0);
  assert.ok(Math.abs(getIntradayProgress("HK", "2026-12-24 11:41") - 131 / 330) < 1e-9);
  assert.ok(Math.abs(getIntradayProgress("HK", "2026-12-24 12:00") - 150 / 330) < 1e-9);
  assert.ok(Math.abs(getIntradayProgress("HK", "2026-12-24 12:30") - 150 / 330) < 1e-9);
  assert.ok(Math.abs(getIntradayProgress("HK", "2026-12-24 13:00") - 150 / 330) < 1e-9);
  assert.ok(Math.abs(getIntradayProgress("HK", "2026-12-24 14:30") - 240 / 330) < 1e-9);
  assert.equal(getIntradayProgress("HK", "2026-12-24 16:08"), 1);

  // CN: 09:30-11:30 (120m) + 13:00-15:00 (120m) = 240m
  assert.equal(getIntradayProgress("CN", "11:30"), 0.5);
  assert.equal(getIntradayProgress("CN", "12:15"), 0.5);
  assert.equal(getIntradayProgress("CN", "13:00"), 0.5);
  assert.equal(getIntradayProgress("CN", "14:00"), 0.75);
  assert.equal(getIntradayProgress("CN", "15:00"), 1);

  // US: 09:30-16:00 (390m)
  assert.equal(getIntradayProgress("US", "2026-12-23 09:30"), 0);
  assert.equal(getIntradayProgress("US", "2026-12-23 12:45"), 0.5);
  assert.equal(getIntradayProgress("US", "2026-12-23 16:00"), 1);

  // computeSeriesXRatios uses session time for equity 1D, falls back to uniform for daily/5D/CRYPTO
  const hkRatios = computeSeriesXRatios(
    "HK",
    [
      { label: "2026-12-24 09:30", price: 24.7 },
      { label: "2026-12-24 11:41", price: 25.16 },
    ],
    "1D",
  );
  assert.equal(hkRatios[0], 0);
  assert.ok(Math.abs(hkRatios[1] - 131 / 330) < 1e-9);

  assert.deepEqual(
    computeSeriesXRatios(
      "HK",
      [
        { label: "2026-12-23", price: 24.5 },
        { label: "2026-12-24", price: 25.16 },
      ],
      "1D",
    ),
    [0, 1],
  );
  assert.deepEqual(
    computeSeriesXRatios(
      "CRYPTO",
      [
        { label: "09:30", price: 1 },
        { label: "11:41", price: 2 },
      ],
      "1D",
    ),
    [0, 1],
  );
  assert.deepEqual(
    computeSeriesXRatios(
      "HK",
      [
        { label: "2026-12-24 09:30", price: 1 },
        { label: "2026-12-24 11:41", price: 2 },
      ],
      "5D",
    ),
    [0, 1],
  );

  // Exchange timezone clock formatting
  assert.equal(
    getExchangeClockLabel("HK", new Date("2026-12-24T03:41:20Z")),
    "2026-12-24 11:41",
  );
  assert.equal(
    getExchangeClockLabel("US", new Date("2026-12-23T17:45:00Z")),
    "2026-12-23 12:45",
  );
});

test("股票与加密货币：黄金与贵金属检索、单位规范化、腾讯容灾、走势与交易时段", async () => {
  // 1. Input normalization
  assert.deepEqual(normalizeSearchInput("xau/usd"), {
    keyword: "XAU",
    hintedMarket: "GOLD",
  });
  assert.deepEqual(normalizeSearchInput("XAUUSD"), {
    keyword: "XAU",
    hintedMarket: "GOLD",
  });
  assert.deepEqual(normalizeSearchInput("Au99.99"), {
    keyword: "AU9999",
    hintedMarket: "GOLD",
  });
  assert.deepEqual(normalizeSearchInput("Au(T+D)"), {
    keyword: "AUTD",
    hintedMarket: "GOLD",
  });
  assert.deepEqual(normalizeSearchInput("GC00Y"), {
    keyword: "GC00Y",
    hintedMarket: "GOLD",
  });

  // 2. Local catalog & benchmarks
  assert.ok(CORE_INDICES.some((i) => i.id === "idx_gold_cn" && i.secid === "118.AU9999"));
  assert.ok(CORE_INDICES.some((i) => i.id === "idx_gold_xau" && i.secid === "122.XAU"));

  const goldSearch = searchLocalCatalog("黄金");
  assert.ok(goldSearch.some((item) => item.id === "gold_AU9999"));
  assert.ok(goldSearch.some((item) => item.id === "gold_XAU"));
  assert.ok(goldSearch.some((item) => item.id === "sh518880"));
  assert.ok(goldSearch.some((item) => item.id === "usGLD"));
  assert.ok(goldSearch.some((item) => item.id === "crypto_PAXG"));

  const goldPriceSearch = searchLocalCatalog("金价", "GOLD");
  assert.equal(goldPriceSearch[0]?.id, "gold_AU9999");
  assert.ok(goldPriceSearch.every((item) => item.market === "GOLD"));

  const defaultAll = searchLocalCatalog("", "ALL").slice(0, 12);
  assert.ok(defaultAll.some((item) => item.id === "gold_AU9999"));
  assert.ok(defaultAll.some((item) => item.id === "gold_XAU"));

  // 3. Eastmoney suggest normalization for precious metals & filtering non-precious futures
  const sge = normalizeEastmoneySuggestItem({
    Code: "AU9999",
    Name: "黄金9999",
    MktNum: "118",
    QuoteID: "118.AU9999",
    SecurityTypeName: "现货",
    Classify: "SGE",
  });
  assert.equal(sge?.id, "gold_AU9999");
  assert.equal(sge?.market, "GOLD");
  assert.equal(sge?.currency, "¥");
  assert.equal(sge?.unit, "/克");
  assert.equal(unitLabelForStock(sge), "人民币/克");

  const spotXau = normalizeEastmoneySuggestItem({
    Code: "XAU",
    Name: "黄金/美元",
    MktNum: "122",
    QuoteID: "122.XAU",
    SecurityTypeName: "现货",
    Classify: "FORPM",
  });
  assert.equal(spotXau?.id, "gold_XAU");
  assert.equal(spotXau?.currency, "$");
  assert.equal(spotXau?.unit, "/盎司");
  assert.equal(spotXau?.tencentCode, "hf_XAU");
  assert.equal(unitLabelForStock(spotXau), "美元/盎司");

  // Non-USD FORPM crosses and non-precious futures are filtered out
  assert.equal(
    normalizeEastmoneySuggestItem({
      Code: "EXAG",
      Name: "白银/欧元",
      MktNum: "122",
      SecurityTypeName: "现货",
      Classify: "FORPM",
    }),
    null,
  );
  assert.equal(
    normalizeEastmoneySuggestItem({
      Code: "rb2705",
      Name: "螺纹钢2705",
      MktNum: "113",
      SecurityTypeName: "期货",
      Classify: "Futures",
    }),
    null,
  );

  const shfeGold = normalizeEastmoneySuggestItem({
    Code: "au2706",
    Name: "沪金2706",
    MktNum: "113",
    SecurityTypeName: "期货",
    Classify: "Futures",
  });
  assert.equal(shfeGold?.id, "gold_AU2706");
  assert.equal(shfeGold?.market, "GOLD");
  assert.equal(currencyForStock(shfeGold), "¥");
  assert.equal(unitForStock(shfeGold), "/克");

  const comexGold = normalizeEastmoneySuggestItem({
    Code: "GC00Y",
    Name: "COMEX黄金",
    MktNum: "101",
    SecurityTypeName: "期货",
    Classify: "UniversalFutures",
  });
  assert.equal(comexGold?.id, "gold_GC00Y");
  assert.equal(comexGold?.tencentCode, "hf_GC");
  assert.equal(formatVolume(17781, "GOLD"), "1.8万手");

  // 4. Tencent hf_* fallback quote parsing & batch fetch failover
  const tqGold = parseTencentQuotes(
    'v_hf_XAU="3594.41,-1.16,3594.41,3594.61,3643.07,3592.57,11:11:00,3636.76,3637.83,0,0,0,2026-12-28,伦敦金（现货黄金）";',
  );
  assert.equal(tqGold.get("hf_xau")?.price, 3594.41);
  assert.equal(tqGold.get("hf_xau")?.prevClose, 3636.76);
  assert.equal(tqGold.get("hf_xau")?.pct, -1.16);

  const { quotes } = await fetchBatchQuotes(
    async (url) => {
      if (url.includes("push2.eastmoney.com")) {
        return {
          ok: true,
          status: 200,
          body: "",
          json: () => ({
            data: {
              diff: [
                {
                  f12: "AU9999",
                  f13: 118,
                  f14: "黄金9999",
                  f2: 774.9,
                  f3: -0.94,
                  f4: -7.35,
                  f5: 327010,
                  f6: 2545397728,
                  f15: 785.5,
                  f16: 773.88,
                  f17: 783,
                  f18: 782.25,
                },
              ],
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        body: 'v_hf_XAU="3595.44,-1.40,3595.44,3595.64,3643.56,3592.82,11:15:00,3646.31,3643.54,0,0,0,2026-12-28,伦敦金";',
        json: () => ({}),
      };
    },
    [
      { id: "gold_AU9999", market: "GOLD", code: "AU9999", secid: "118.AU9999", tencentCode: "" },
      { id: "gold_XAU", market: "GOLD", code: "XAU", secid: "122.XAU", tencentCode: "hf_XAU" },
    ],
    false,
  );
  assert.equal(quotes.get("gold_AU9999")?.price, 774.9);
  assert.equal(quotes.get("gold_XAU")?.price, 3595.44);

  // 5. GOLD 1M kline fallback to 5D trends when push2his kline is blocked
  const gold1m = await fetchStockTrend(
    async (url) => {
      if (url.includes("/kline/get")) {
        return { ok: false, status: 503, body: "", json: () => ({}) };
      }
      if (url.includes("push2his.eastmoney.com/api/qt/stock/trends2/get")) {
        return {
          ok: true,
          status: 200,
          body: "",
          json: () => ({
            data: {
              preClose: 3646.31,
              trends: [
                "2026-12-22 07:00,0.00,3619.88",
                "2026-12-28 11:15,3591.72,3592.01",
              ],
            },
          }),
        };
      }
      return { ok: false, status: 404, body: "", json: () => ({}) };
    },
    { id: "gold_XAU", market: "GOLD", secid: "122.XAU", tencentCode: "hf_XAU" },
    "1M",
  );
  assert.equal(gold1m?.fallbackRange, "5D");
  assert.equal(gold1m?.points.length, 2);

  // 6. Trading status for domestic & international gold
  const cnGold = { id: "gold_AU9999", market: "GOLD", secid: "118.AU9999", currency: "¥" };
  const intlGold = { id: "gold_XAU", market: "GOLD", secid: "122.XAU", currency: "$" };
  // Mon 10:30 CST (02:30 UTC) -> CN gold live, Intl gold live (Sun 21:30 ET)
  assert.equal(getMarketTradingStatus("GOLD", new Date("2026-12-28T02:30:00Z"), cnGold).kind, "live");
  assert.equal(getMarketTradingStatus("GOLD", new Date("2026-12-28T02:30:00Z"), intlGold).kind, "live");
  // Mon 21:30 CST (13:30 UTC) -> CN gold night session live
  assert.equal(getMarketTradingStatus("GOLD", new Date("2026-12-28T13:30:00Z"), cnGold).label, "夜盘交易");
  // Sun 12:00 CST (04:00 UTC) -> both closed
  assert.equal(getMarketTradingStatus("GOLD", new Date("2026-12-27T04:00:00Z"), cnGold).kind, "closed");
  assert.equal(getMarketTradingStatus("GOLD", new Date("2026-12-27T04:00:00Z"), intlGold).kind, "closed");
});
