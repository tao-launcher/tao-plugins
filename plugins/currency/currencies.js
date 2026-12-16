import { tao } from "./sdk.js";

/**
 * 全球 38 种主流货币元数据目录与离线兜底汇率快照（基准 1 USD）
 */
export const CURRENCY_CATALOG = [
  { code: "CNY", name: "人民币", symbol: "¥", flag: "🇨🇳", aliases: "rmb 中国 元 软妹币", fallback: 7.25 },
  { code: "USD", name: "美元", symbol: "$", flag: "🇺🇸", aliases: "美金 刀 美国", fallback: 1 },
  { code: "HKD", name: "港币", symbol: "HK$", flag: "🇭🇰", aliases: "港元 香港", fallback: 7.78 },
  { code: "EUR", name: "欧元", symbol: "€", flag: "🇪🇺", aliases: "欧洲 欧盟", fallback: 0.95 },
  { code: "JPY", name: "日元", symbol: "¥", flag: "🇯🇵", aliases: "日本 日币", fallback: 153.2 },
  { code: "GBP", name: "英镑", symbol: "£", flag: "🇬🇧", aliases: "英国 镑", fallback: 0.79 },
  { code: "TWD", name: "新台币", symbol: "NT$", flag: "🇨🇳", aliases: "台币 台湾", fallback: 32.5 },
  { code: "MOP", name: "澳门元", symbol: "MOP$", flag: "🇲🇴", aliases: "葡币 澳门", fallback: 8.01 },
  { code: "SGD", name: "新加坡元", symbol: "S$", flag: "🇸🇬", aliases: "新币 坡币 新加坡", fallback: 1.35 },
  { code: "KRW", name: "韩元", symbol: "₩", flag: "🇰🇷", aliases: "韩国 韩币", fallback: 1435 },
  { code: "AUD", name: "澳大利亚元", symbol: "A$", flag: "🇦🇺", aliases: "澳元 澳币 澳洲", fallback: 1.57 },
  { code: "CAD", name: "加拿大元", symbol: "C$", flag: "🇨🇦", aliases: "加元 加币 加拿大", fallback: 1.42 },
  { code: "CHF", name: "瑞士法郎", symbol: "CHF", flag: "🇨🇭", aliases: "瑞郎 瑞士", fallback: 0.89 },
  { code: "NZD", name: "新西兰元", symbol: "NZ$", flag: "🇳🇿", aliases: "纽元 纽币 新西兰", fallback: 1.73 },
  { code: "THB", name: "泰铢", symbol: "฿", flag: "🇹🇭", aliases: "泰国 铢", fallback: 34.1 },
  { code: "MYR", name: "马来西亚林吉特", symbol: "RM", flag: "🇲🇾", aliases: "马币 林吉特 大马", fallback: 4.45 },
  { code: "VND", name: "越南盾", symbol: "₫", flag: "🇻🇳", aliases: "越南 盾", fallback: 25400 },
  { code: "PHP", name: "菲律宾比索", symbol: "₱", flag: "🇵🇭", aliases: "菲律宾 比索", fallback: 58.6 },
  { code: "IDR", name: "印尼卢比", symbol: "Rp", flag: "🇮🇩", aliases: "印尼盾 印度尼西亚", fallback: 16020 },
  { code: "INR", name: "印度卢比", symbol: "₹", flag: "🇮🇳", aliases: "印度 卢比", fallback: 84.8 },
  { code: "AED", name: "阿联酋迪拉姆", symbol: "AED", flag: "🇦🇪", aliases: "迪拜 阿布扎比 迪拉姆", fallback: 3.6725 },
  { code: "SAR", name: "沙特里亚尔", symbol: "SAR", flag: "🇸🇦", aliases: "沙特 里亚尔", fallback: 3.75 },
  { code: "RUB", name: "俄罗斯卢布", symbol: "₽", flag: "🇷🇺", aliases: "俄国 卢布", fallback: 103.5 },
  { code: "TRY", name: "土耳其里拉", symbol: "₺", flag: "🇹🇷", aliases: "土耳其 里拉", fallback: 34.9 },
  { code: "BRL", name: "巴西雷亚尔", symbol: "R$", flag: "🇧🇷", aliases: "巴西 雷亚尔", fallback: 6.05 },
  { code: "MXN", name: "墨西哥比索", symbol: "Mex$", flag: "🇲🇽", aliases: "墨西哥 比索", fallback: 20.15 },
  { code: "ZAR", name: "南非兰特", symbol: "R", flag: "🇿🇦", aliases: "南非 兰特", fallback: 17.85 },
  { code: "SEK", name: "瑞典克朗", symbol: "kr", flag: "🇸🇪", aliases: "瑞典 克朗", fallback: 10.95 },
  { code: "NOK", name: "挪威克朗", symbol: "kr", flag: "🇳🇴", aliases: "挪威 克朗", fallback: 11.15 },
  { code: "DKK", name: "丹麦克朗", symbol: "kr", flag: "🇩🇰", aliases: "丹麦 克朗", fallback: 7.08 },
  { code: "PLN", name: "波兰兹罗提", symbol: "zł", flag: "🇵🇱", aliases: "波兰 兹罗提", fallback: 4.05 },
  { code: "CZK", name: "捷克克朗", symbol: "Kč", flag: "🇨🇿", aliases: "捷克 克朗", fallback: 23.85 },
  { code: "HUF", name: "匈牙利福林", symbol: "Ft", flag: "🇭🇺", aliases: "匈牙利 福林", fallback: 389 },
  { code: "ILS", name: "以色列新谢克尔", symbol: "₪", flag: "🇮🇱", aliases: "以色列 谢克尔", fallback: 3.59 },
  { code: "ARS", name: "阿根廷比索", symbol: "$", flag: "🇦🇷", aliases: "阿根廷 比索", fallback: 1018 },
  { code: "CLP", name: "智利比索", symbol: "$", flag: "🇨🇱", aliases: "智利 比索", fallback: 978 },
  { code: "EGP", name: "埃及镑", symbol: "E£", flag: "🇪🇬", aliases: "埃及 埃镑", fallback: 50.8 },
  { code: "PKR", name: "巴基斯坦卢比", symbol: "₨", flag: "🇵🇰", aliases: "巴基斯坦 卢比", fallback: 278 },
];

export const CURRENCY_MAP = new Map(CURRENCY_CATALOG.map((c) => [c.code, c]));

export function buildFallbackRates() {
  const obj = {};
  for (const c of CURRENCY_CATALOG) {
    obj[c.code] = c.fallback;
  }
  return obj;
}

/**
 * 零 eval 安全四则算式解析器（支持框内输入如 199 + 29.9 或 49.9 * 3）
 */
export function evalAmountExpr(raw) {
  const clean = String(raw || "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .trim();
  if (!clean) return 0;

  // 逐个匹配，禁止跳过残缺的小数点或错误的金额分组。
  const tokens = [];
  const token = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+|[+\-*/()]|\s+/y;
  for (let i = 0; i < clean.length; i = token.lastIndex) {
    const m = token.exec(clean);
    if (!m) return null;
    if (m[0].trim()) tokens.push(m[0].replace(/,/g, ""));
  }

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++];

  function parseAdd() {
    let left = parseMul();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseMul();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseMul() {
    let left = parseUnary();
    while (peek() === "*" || peek() === "/") {
      const op = consume();
      const right = parseUnary();
      if (op === "/" && right === 0) return NaN;
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }

  function parseUnary() {
    if (peek() === "+" || peek() === "-") {
      const op = consume();
      const v = parseUnary();
      return op === "-" ? -v : v;
    }
    if (peek() === "(") {
      consume();
      const inner = parseAdd();
      if (consume() !== ")") return NaN;
      return inner;
    }
    const tok = consume();
    if (tok === undefined || !/^\d|\./.test(tok)) return NaN;
    return Number(tok);
  }

  const val = parseAdd();
  if (pos < tokens.length || !Number.isFinite(val) || val < 0) return null;
  return val;
}

export function convertCurrency(amount, fromCode, toCode, usdRates) {
  if (fromCode === toCode) return amount;
  const fromRate = usdRates[fromCode];
  const toRate = usdRates[toCode];
  if (!fromRate || !toRate) return 0;
  return (amount / fromRate) * toRate;
}

export function removeCurrency(state, code) {
  const watchlist = state.watchlist.filter(c => c !== code);
  if (watchlist.length < 2) return false;
  if (!watchlist.includes(state.baseCode)) {
    const next = watchlist[0];
    state.baseAmount = convertCurrency(state.baseAmount, state.baseCode, next, state.rates);
    state.baseCode = next;
  }
  state.watchlist = watchlist;
  return true;
}

export function quoteOrigin(state, from, to) {
  const available = code => code === "USD" || state.quotedCodes.includes(code);
  if (!available(from) || !available(to)) return "参考";
  return state.isLive ? "实时" : "缓存";
}

export function formatConvertedAmount(val, code) {
  if (!Number.isFinite(val) || val === 0) return "0";
  const zeroDecimalCodes = new Set(["JPY", "KRW", "VND", "IDR", "HUF", "CLP"]);
  let maxFrac = 2;
  if (zeroDecimalCodes.has(code) && val >= 10) {
    maxFrac = val >= 100 ? 0 : 2;
  } else if (val < 0.01) {
    maxFrac = 6;
  } else if (val < 1) {
    maxFrac = 4;
  }
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxFrac,
  });
}

export function formatUnitRate(rate) {
  if (!Number.isFinite(rate) || rate === 0) return "—";
  if (rate >= 100) return rate.toFixed(2);
  if (rate >= 1) return rate.toFixed(4);
  if (rate >= 0.01) return rate.toFixed(5);
  return rate.toFixed(6);
}

/**
 * 解析货币标识符（支持 ISO 代码或中文名，如 'usd' / '日元' / '泰铢' / '港币'）
 */
export function resolveCurrencyToken(token) {
  const t = String(token || "").trim().toLowerCase();
  if (!t) return null;
  const upper = t.toUpperCase();
  if (CURRENCY_MAP.has(upper)) return upper;

  for (const c of CURRENCY_CATALOG) {
    if (c.name === t) return c.code;
    const aliasWords = c.aliases.toLowerCase().split(/\s+/);
    if (aliasWords.includes(t)) return c.code;
  }
  return null;
}

/**
 * 从 Tao 搜索框唤醒词解析快捷换算请求（如 '汇率 25000 jpy' / '199 usd' / '500 港币' / '100 usd to jpy'）
 */
export function parseInitialCurrencyQuery(query) {
  let q = String(query || "").trim();
  if (!q) return null;
  q = q
    .replace(/^(?:汇率换算|汇率|换算|外汇|currency|rate|fx|exchange)\s*/i, "")
    .trim();
  if (!q) return null;

  const m = q.match(
    /^([0-9][0-9,.]*)\s*([A-Za-z\u4e00-\u9fff]+?)(?:\s*(?:to|in|->|转|换)\s*([A-Za-z\u4e00-\u9fff]+))?$/i,
  );
  if (m) {
    const amount = evalAmountExpr(m[1]);
    const fromCode = resolveCurrencyToken(m[2]);
    const toCode = m[3] ? resolveCurrencyToken(m[3]) : null;
    if (Number.isFinite(amount) && amount >= 0 && fromCode && (!m[3] || toCode)) {
      return {
        amount,
        fromCode,
        toCode: toCode || (fromCode === "CNY" ? "USD" : "CNY"),
      };
    }
  }

  const singleCur = resolveCurrencyToken(q);
  if (singleCur) {
    return {
      amount: 100,
      fromCode: singleCur,
      toCode: singleCur === "CNY" ? "USD" : "CNY",
    };
  }
  return null;
}

/* =========================================================================
 * 统一网络请求封装（Tao 宿主 tao.http.fetch 优先，浏览器 fetch 兜底）
 * ========================================================================= */
async function httpGetJson(url, timeoutMs = 4500, useHostFetch = true) {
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// 只保留数据源实际返回且有效的报价，不把内置参考价写入在线快照。
export function validRates(rates) {
  const result = { USD: 1 };
  for (const { code } of CURRENCY_CATALOG) {
    const value = rates?.[code] ?? rates?.[code.toLowerCase()];
    if (code !== "USD" && Number.isFinite(value) && value > 0) result[code] = value;
  }
  return result;
}

/**
 * 三级免密钥权威汇率源自动容灾拉取
 */
export async function fetchLiveUsdRates(useHostFetch = true) {
  // 源 1：ExchangeRate-API 开放接口（160+ 全币种）
  try {
    const data = await httpGetJson(
      "https://open.er-api.com/v6/latest/USD",
      4200,
      useHostFetch,
    );
    const rates = validRates(data?.rates);
    if (rates.CNY) {
      return {
        rates,
        updatedAt:
          (data.time_last_update_unix || Math.floor(Date.now() / 1000)) * 1000,
        source: "ExchangeRate-API",
      };
    }
  } catch {
    // 自动降级备源 2
  }

  // 源 2：jsDelivr 全球 CDN 每日汇率镜像
  try {
    const data = await httpGetJson(
      "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json",
      4500,
      useHostFetch,
    );
    const rates = validRates(data?.usd);
    if (rates.CNY) {
      return {
        rates,
        updatedAt: Date.now(),
        source: "Currency-CDN",
      };
    }
  } catch {
    // 自动降级备源 3
  }

  // 源 3：欧洲中央银行 (ECB) Frankfurter 接口
  const data = await httpGetJson(
    "https://api.frankfurter.dev/v1/latest?base=USD",
    4500,
    useHostFetch,
  );
  const rates = validRates(data?.rates);
  if (rates.CNY) {
    return {
      rates,
      updatedAt: Date.now(),
      source: "ECB Frankfurter",
    };
  }

  throw new Error("实时汇率源暂时不可达");
}

const trendCache = new Map();
export async function fetch30DayHistory(
  fromCode,
  toCode,
  useHostFetch = true,
) {
  if (fromCode === toCode) return null;
  const key = `${fromCode}_${toCode}`;
  if (trendCache.has(key)) return trendCache.get(key);

  const end = new Date();
  const start = new Date(end.getTime() - 32 * 24 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const startStr = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;

  try {
    const url = `https://api.frankfurter.dev/v1/${startStr}..?base=${encodeURIComponent(
      fromCode,
    )}&symbols=${encodeURIComponent(toCode)}`;
    const data = await httpGetJson(url, 4500, useHostFetch);
    const entries = Object.entries(data?.rates || {})
      .map(([date, obj]) => ({ date, value: obj?.[toCode] }))
      .filter((pt) => typeof pt.value === "number")
      .sort((a, b) => a.date.localeCompare(b.date));

    if (entries.length >= 3) {
      trendCache.set(key, entries);
      return entries;
    }
  } catch {
    // 非欧洲央行篮子内的部分货币无历史日线，返回 null 优雅降级
  }
  return null;
}
