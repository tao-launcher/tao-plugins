import { tao } from "./sdk.js";
import {
  CURRENCY_CATALOG,
  CURRENCY_MAP,
  buildFallbackRates,
  convertCurrency,
  evalAmountExpr,
  fetch30DayHistory,
  fetchLiveUsdRates,
  formatConvertedAmount,
  formatUnitRate,
  parseInitialCurrencyQuery,
  removeCurrency,
  quoteOrigin,
  validRates,
} from "./currencies.js";

const STORAGE_KEY = "currency_state_v1";
const LOCAL_FALLBACK_KEY = "com.tao.currency.fallback_v1";

const rateDotEl = document.getElementById("rate-dot");
const rateStatusTextEl = document.getElementById("rate-status-text");
const watchlistScrollerEl = document.getElementById("watchlist-scroller");
const pairFromEl = document.getElementById("pair-from");
const pairToEl = document.getElementById("pair-to");
const detailPairLabelEl = document.getElementById("detail-pair-label");
const quoteMainEl = document.getElementById("quote-main");
const quoteInverseEl = document.getElementById("quote-inverse");
const chartChangeBadgeEl = document.getElementById("chart-change-badge");
const chartWrapEl = document.getElementById("chart-wrap");
const chartMinMaxEl = document.getElementById("chart-min-max");
const chartHoverPointEl = document.getElementById("chart-hover-point");
const denomGridEl = document.getElementById("denom-grid");
const catalogSearchEl = document.getElementById("catalog-search");
const catalogBaseSelectEl = document.getElementById("catalog-base-select");
const catalogGridEl = document.getElementById("catalog-grid");
const toastEl = document.getElementById("toast");

let isHostConnected = false;
let activeEditingCode = null;
let saveTimer = null;
let toastTimer = null;
let chartReqSeq = 0;

let state = {
  watchlist: ["CNY", "USD", "HKD", "EUR", "JPY", "GBP", "SGD", "KRW"],
  baseCode: "USD",
  baseAmount: 100,
  pairFrom: "USD",
  pairTo: "CNY",
  catalogBase: "CNY",
  rates: buildFallbackRates(),
  quotedCodes: [],
  updatedAt: 0,
  isLive: false,
  sourceName: "内置基准",
};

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

function hydrateState(saved) {
  if (!saved || typeof saved !== "object") return;
  if (Array.isArray(saved.watchlist)) {
    const valid = saved.watchlist.filter((c) => CURRENCY_MAP.has(c));
    if (valid.length >= 2) state.watchlist = valid;
  }
  if (CURRENCY_MAP.has(saved.baseCode)) state.baseCode = saved.baseCode;
  if (
    typeof saved.baseAmount === "number" &&
    Number.isFinite(saved.baseAmount) &&
    saved.baseAmount >= 0
  ) {
    state.baseAmount = saved.baseAmount;
  }
  if (CURRENCY_MAP.has(saved.pairFrom)) state.pairFrom = saved.pairFrom;
  if (CURRENCY_MAP.has(saved.pairTo)) state.pairTo = saved.pairTo;
  if (CURRENCY_MAP.has(saved.catalogBase)) {
    state.catalogBase = saved.catalogBase;
  }
  if (saved.rates && typeof saved.rates.CNY === "number") {
    const cached = validRates(saved.rates);
    state.rates = { ...buildFallbackRates(), ...cached };
    // v1 存档混有内置报价，无法确认来源时按参考价处理。
    state.quotedCodes = saved.version === 2 ? Object.keys(cached) : [];
    state.updatedAt =
      typeof saved.updatedAt === "number" ? saved.updatedAt : 0;
    state.sourceName = saved.sourceName || "本地缓存";
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const payload = {
      version: 2,
      watchlist: state.watchlist,
      baseCode: state.baseCode,
      baseAmount: state.baseAmount,
      pairFrom: state.pairFrom,
      pairTo: state.pairTo,
      catalogBase: state.catalogBase,
      rates: Object.fromEntries(state.quotedCodes.map(code => [code, state.rates[code]])),
      updatedAt: state.updatedAt,
      sourceName: state.sourceName,
    };
    if (isHostConnected) {
      void tao.storage.setJSON(STORAGE_KEY, payload).catch(() => {});
    } else {
      try {
        localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    }
  }, 180);
}

function populateSelectOptions() {
  const html = CURRENCY_CATALOG.map(
    (c) => `<option value="${c.code}">${c.flag} ${c.code} · ${c.name}</option>`,
  ).join("");
  pairFromEl.innerHTML = html;
  pairToEl.innerHTML = html;
  catalogBaseSelectEl.innerHTML = html;
  syncSelectValues();
}

function syncSelectValues() {
  pairFromEl.value = state.pairFrom;
  pairToEl.value = state.pairTo;
  catalogBaseSelectEl.value = state.catalogBase;
}

function updateStatusUI() {
  rateDotEl.classList.toggle("is-offline", !state.isLive);
  if (state.updatedAt > 0 && state.quotedCodes.length) {
    const d = new Date(state.updatedAt);
    const pad = (n) => String(n).padStart(2, "0");
    const timeStr = `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(
      d.getHours(),
    )}:${pad(d.getMinutes())}`;
    const mixed = state.quotedCodes.length < CURRENCY_CATALOG.length;
    const label = state.isLive ? "实时" : "缓存";
    rateStatusTextEl.textContent = `${label}${mixed ? "及参考价" : "汇率"} · ${timeStr}`;
  } else {
    rateStatusTextEl.textContent = "离线参考基准汇率";
  }
}

/* =========================================================================
 * 左栏：自选多币种联动看板
 * ========================================================================= */
function unitHint(code) {
  if (code === state.baseCode) return "当前换算基准";
  const unit = convertCurrency(1, state.baseCode, code, state.rates);
  return `1 ${state.baseCode} = ${formatUnitRate(unit)} ${code} · ${quoteOrigin(state, state.baseCode, code)}`;
}

function unpin(code) {
  if (!removeCurrency(state, code)) {
    showToast("自选看板至少保留 2 种货币");
    return;
  }
  activeEditingCode = null;
  scheduleSave();
  renderWatchlist();
  renderCatalog();
}

function refreshWatchlistValuesOnly() {
  watchlistScrollerEl.querySelectorAll(".currency-row").forEach((rowEl) => {
    const code = rowEl.dataset.code;
    rowEl.classList.toggle("is-base", code === state.baseCode);

    const input = rowEl.querySelector(".cur-amount-input");
    const hint = rowEl.querySelector(".cur-unit-hint");

    if (code !== activeEditingCode && input) {
      const val = convertCurrency(
        state.baseAmount,
        state.baseCode,
        code,
        state.rates,
      );
      input.value = formatConvertedAmount(val, code);
    }

    if (hint && !input.classList.contains("is-error")) hint.textContent = unitHint(code);
  });
}

function renderWatchlist() {
  watchlistScrollerEl.innerHTML = "";
  for (const code of state.watchlist) {
    const meta = CURRENCY_MAP.get(code);
    if (!meta) continue;

    const row = document.createElement("div");
    row.className =
      "currency-row" + (code === state.baseCode ? " is-base" : "");
    row.dataset.code = code;

    const val = convertCurrency(
      state.baseAmount,
      state.baseCode,
      code,
      state.rates,
    );
    const unitText = unitHint(code);

    row.innerHTML = `
      <div class="cur-info" title="点击查看 ${meta.code} 汇率走势">
        <span class="cur-flag">${meta.flag}</span>
        <div class="cur-names">
          <div class="cur-code-line">
            <span class="cur-code">${meta.code}</span>
            <span class="base-tag">基准</span>
          </div>
          <span class="cur-cn-name">${meta.name}</span>
        </div>
      </div>

      <div class="cur-input-wrap">
        <div class="cur-amount-line">
          <span class="cur-symbol">${meta.symbol}</span>
          <input
            class="cur-amount-input"
            type="text"
            inputmode="decimal"
            spellcheck="false"
            value="${formatConvertedAmount(val, code)}"
          />
        </div>
        <span class="cur-unit-hint">${unitText}</span>
      </div>

      <div class="row-hover-tools">
        <button class="icon-mini-btn" type="button" data-action="copy" title="复制换算金额">⧉</button>
        <button class="icon-mini-btn" type="button" data-action="remove" title="从自选移除">✕</button>
      </div>
    `;

    const inputEl = row.querySelector(".cur-amount-input");

    const activatePairForCode = (selectedCode) => {
      if (selectedCode !== "CNY" && state.pairFrom !== selectedCode) {
        state.pairFrom = selectedCode;
        state.pairTo = "CNY";
        syncSelectValues();
        void renderDetailPanel();
      }
    };

    row.querySelector(".cur-info").addEventListener("click", () => {
      activatePairForCode(code);
      inputEl.focus();
      inputEl.select();
    });

    inputEl.addEventListener("focus", () => {
      activeEditingCode = code;
      const currentNumeric = convertCurrency(
        state.baseAmount,
        state.baseCode,
        code,
        state.rates,
      );
      state.baseCode = code;
      state.baseAmount = currentNumeric;
      activatePairForCode(code);
      refreshWatchlistValuesOnly();
      scheduleSave();
    });

    inputEl.addEventListener("input", () => {
      const evaluated = evalAmountExpr(inputEl.value);
      inputEl.classList.toggle("is-error", evaluated === null);
      row.querySelector('[data-action="copy"]').disabled = evaluated === null;
      if (evaluated === null) {
        row.querySelector(".cur-unit-hint").textContent = "算式无效，请检查数字和括号";
      } else {
        state.baseCode = code;
        state.baseAmount = evaluated;
        refreshWatchlistValuesOnly();
        scheduleSave();
      }
    });

    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        inputEl.blur();
      }
    });

    inputEl.addEventListener("blur", () => {
      if (activeEditingCode === code) activeEditingCode = null;
      if (inputEl.classList.contains("is-error")) {
        inputEl.classList.remove("is-error");
        row.querySelector('[data-action="copy"]').disabled = false;
        showToast("算式无效，已恢复上次金额");
      }
      refreshWatchlistValuesOnly();
    });

    row.querySelector('[data-action="copy"]').addEventListener("click", (e) => {
      e.stopPropagation();
      const num = convertCurrency(
        state.baseAmount,
        state.baseCode,
        code,
        state.rates,
      );
      const formatted = formatConvertedAmount(num, code);
      void copyText(formatted.replace(/,/g, ""), `已复制 ${code} ${formatted}`);
    });

    row
      .querySelector('[data-action="remove"]')
      .addEventListener("click", (e) => {
        e.stopPropagation();
        unpin(code);
      });

    watchlistScrollerEl.appendChild(row);
  }
}

/* =========================================================================
 * 右栏：单对牌价详情、近 30 日走势 SVG 与面额速查矩阵
 * ========================================================================= */
function renderSvgSparkline(points, toCode) {
  const w = 310;
  const h = 110;
  const padX = 6;
  const padY = 12;

  const vals = points.map((p) => p.value);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = maxV - minV || minV * 0.01 || 1;

  const coords = points.map((pt, idx) => {
    const x = padX + (idx / (points.length - 1)) * (w - padX * 2);
    const y = h - padY - ((pt.value - minV) / span) * (h - padY * 2);
    return { x, y, date: pt.date, value: pt.value };
  });

  const pathD = coords
    .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const areaD = `${pathD} L${coords[coords.length - 1].x.toFixed(1)},${h} L${coords[0].x.toFixed(1)},${h} Z`;

  const firstVal = points[0].value;
  const lastVal = points[points.length - 1].value;
  const diffPct = ((lastVal - firstVal) / firstVal) * 100;
  const sign = diffPct >= 0 ? "+" : "";
  chartChangeBadgeEl.textContent = `${sign}${diffPct.toFixed(2)}% (30日)`;
  chartChangeBadgeEl.className =
    "trend-badge " + (diffPct >= 0 ? "is-up" : "is-down");
  chartChangeBadgeEl.hidden = false;

  chartMinMaxEl.textContent = `最低 ${formatUnitRate(minV)} / 最高 ${formatUnitRate(maxV)}`;
  chartHoverPointEl.textContent = `${points[points.length - 1].date}: ${formatUnitRate(lastVal)}`;

  chartWrapEl.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs>
        <linearGradient id="fxGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--fx-chart-fill-top)" />
          <stop offset="100%" stop-color="var(--fx-chart-fill-bot)" />
        </linearGradient>
      </defs>
      <path d="${areaD}" fill="url(#fxGrad)" />
      <path d="${pathD}" fill="none" stroke="var(--fx-chart-stroke)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      <line id="fx-cross-line" x1="0" y1="0" x2="0" y2="${h}" stroke="var(--tao-text-muted)" stroke-width="1" stroke-dasharray="3 3" opacity="0" />
      <circle id="fx-cross-dot" cx="0" cy="0" r="3.8" fill="var(--fx-chart-stroke)" stroke="#fff" stroke-width="1.5" opacity="0" />
    </svg>
  `;

  const svgEl = chartWrapEl.querySelector("svg");
  const crossLine = chartWrapEl.querySelector("#fx-cross-line");
  const crossDot = chartWrapEl.querySelector("#fx-cross-dot");

  svgEl.addEventListener("mousemove", (e) => {
    const rect = svgEl.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / rect.width),
    );
    const idx = Math.round(ratio * (coords.length - 1));
    const pt = coords[idx];
    if (!pt) return;
    crossLine.setAttribute("x1", pt.x);
    crossLine.setAttribute("x2", pt.x);
    crossLine.setAttribute("opacity", "0.75");
    crossDot.setAttribute("cx", pt.x);
    crossDot.setAttribute("cy", pt.y);
    crossDot.setAttribute("opacity", "1");
    chartHoverPointEl.textContent = `${pt.date}: ${formatUnitRate(pt.value)} ${toCode}`;
  });

  svgEl.addEventListener("mouseleave", () => {
    crossLine.setAttribute("opacity", "0");
    crossDot.setAttribute("opacity", "0");
    chartHoverPointEl.textContent = `${points[points.length - 1].date}: ${formatUnitRate(lastVal)} ${toCode}`;
  });
}

async function renderDetailPanel() {
  const from = state.pairFrom;
  const to = state.pairTo;
  const origin = quoteOrigin(state, from, to);
  detailPairLabelEl.textContent = `${from} / ${to} · ${origin}`;

  const unitRate = convertCurrency(1, from, to, state.rates);
  const invRate = convertCurrency(1, to, from, state.rates);
  quoteMainEl.textContent = `1 ${from} = ${formatUnitRate(unitRate)} ${to}`;
  quoteInverseEl.textContent = `1 ${to} = ${formatUnitRate(invRate)} ${from}`;

  const denoms =
    unitRate < 0.1
      ? [100, 500, 1000, 5000, 10000, 50000]
      : [1, 10, 50, 100, 500, 1000];

  denomGridEl.innerHTML = "";
  for (const amt of denoms) {
    const converted = formatConvertedAmount(amt * unitRate, to);
    const cell = document.createElement("div");
    cell.className = "denom-item";
    cell.innerHTML = `
      <span class="denom-src">${amt.toLocaleString("en-US")} ${from}</span>
      <span class="denom-dst">${converted} ${to}</span>
    `;
    cell.addEventListener("click", () =>
      copyText(
        converted.replace(/,/g, ""),
        `已复制 ${amt} ${from} = ${converted} ${to}`,
      ),
    );
    denomGridEl.appendChild(cell);
  }

  const seq = ++chartReqSeq;
  chartWrapEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--tao-text-muted);font-size:12px;">正在加载历史走势…</div>`;
  chartChangeBadgeEl.hidden = true;

  const points = await fetch30DayHistory(from, to, isHostConnected);
  if (seq !== chartReqSeq) return;

  if (points && points.length >= 3) {
    renderSvgSparkline(points, to);
  } else {
    chartMinMaxEl.textContent = "该币种对暂无欧洲央行历史日线";
    chartHoverPointEl.textContent = `当前使用${quoteOrigin(state, from, to)}汇率`;
    chartWrapEl.innerHTML = `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--tao-text-muted);font-size:12px;">暂无走势图，可查看下方换算速查表</div>`;
  }
}

/* =========================================================================
 * 视图 2：全球全币种牌价搜索表
 * ========================================================================= */
function renderCatalog() {
  const kw = catalogSearchEl.value.trim().toLowerCase();
  const base = state.catalogBase;
  const pinnedSet = new Set(state.watchlist);

  const filtered = CURRENCY_CATALOG.filter((c) => {
    if (!kw) return true;
    return (
      c.code.toLowerCase().includes(kw) ||
      c.name.toLowerCase().includes(kw) ||
      c.aliases.toLowerCase().includes(kw) ||
      c.symbol.toLowerCase().includes(kw)
    );
  });

  catalogGridEl.innerHTML = "";
  for (const c of filtered) {
    const isPinned = pinnedSet.has(c.code);
    const rateFromBase = convertCurrency(1, base, c.code, state.rates);
    const rateToBase = convertCurrency(1, c.code, base, state.rates);

    const card = document.createElement("div");
    card.className = "catalog-card";
    card.innerHTML = `
      <div class="cur-info" title="点击在走势面板查看该币种">
        <span class="cur-flag">${c.flag}</span>
        <div class="cur-names">
          <span class="cur-code">${c.code}</span>
          <span class="cur-cn-name">${c.name} (${c.symbol})</span>
        </div>
      </div>
      <div class="catalog-rate-col">
        <span class="catalog-rate-val">1 ${c.code} = ${formatUnitRate(rateToBase)} ${base} · ${quoteOrigin(state, c.code, base)}</span>
        <span class="catalog-rate-inv">1 ${base} = ${formatUnitRate(rateFromBase)} ${c.code}</span>
      </div>
      <button class="star-btn ${isPinned ? "is-pinned" : ""}" type="button">
        ${isPinned ? "★ 已自选" : "+ 自选"}
      </button>
    `;

    card.querySelector(".cur-info").addEventListener("click", () => {
      state.pairFrom = c.code;
      state.pairTo = base === c.code ? "CNY" : base;
      syncSelectValues();
      switchView("convert");
      void renderDetailPanel();
    });

    card.querySelector(".star-btn").addEventListener("click", () => {
      if (pinnedSet.has(c.code)) {
        unpin(c.code);
        return;
      } else {
        state.watchlist.push(c.code);
        showToast(`已将 ${c.name} (${c.code}) 加入自选看板`);
      }
      scheduleSave();
      renderWatchlist();
      renderCatalog();
    });

    catalogGridEl.appendChild(card);
  }
}

/* =========================================================================
 * 视图切换、实时汇率同步与 Tao 宿主握手
 * ========================================================================= */
function switchView(viewName) {
  document.querySelectorAll("#fx-tabs .tab-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.view === viewName);
  });
  document.querySelectorAll(".view-panel").forEach((panel) => {
    panel.classList.toggle("is-active", panel.dataset.panel === viewName);
  });
  if (viewName === "catalog") {
    catalogSearchEl.focus();
  }
}

document.getElementById("fx-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-view]");
  if (btn) switchView(btn.dataset.view);
});

document.getElementById("btn-add-currency").addEventListener("click", () => {
  switchView("catalog");
});

window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
    if (e.key === "1") {
      e.preventDefault();
      switchView("convert");
    } else if (e.key === "2") {
      e.preventDefault();
      switchView("catalog");
    }
  }
});

pairFromEl.addEventListener("change", () => {
  state.pairFrom = pairFromEl.value;
  scheduleSave();
  void renderDetailPanel();
});

pairToEl.addEventListener("change", () => {
  state.pairTo = pairToEl.value;
  scheduleSave();
  void renderDetailPanel();
});

document.getElementById("btn-swap-pair").addEventListener("click", () => {
  const tmp = state.pairFrom;
  state.pairFrom = state.pairTo;
  state.pairTo = tmp;
  syncSelectValues();
  scheduleSave();
  void renderDetailPanel();
});

catalogSearchEl.addEventListener("input", renderCatalog);
catalogBaseSelectEl.addEventListener("change", () => {
  state.catalogBase = catalogBaseSelectEl.value;
  scheduleSave();
  renderCatalog();
});

async function syncRates(manual = false) {
  rateStatusTextEl.textContent = "正在更新汇率…";
  try {
    const live = await fetchLiveUsdRates(isHostConnected);
    state.quotedCodes = Object.keys(live.rates);
    state.rates = { ...buildFallbackRates(), ...live.rates };
    state.updatedAt = live.updatedAt;
    state.isLive = true;
    state.sourceName = live.source;
    scheduleSave();
    updateStatusUI();
    refreshWatchlistValuesOnly();
    renderCatalog();
    void renderDetailPanel();
    if (manual) showToast(`已更新 ${state.quotedCodes.length} 种货币 (${live.source})`);
  } catch {
    state.isLive = false;
    updateStatusUI();
    refreshWatchlistValuesOnly();
    renderCatalog();
    void renderDetailPanel();
    if (manual) showToast(state.quotedCodes.length ? "实时源暂不可用，已使用缓存" : "实时源暂不可用，已使用参考价");
  }
}

document
  .getElementById("btn-refresh")
  .addEventListener("click", () => void syncRates(true));

/* 本地回退初始化 */
try {
  const localRaw = localStorage.getItem(LOCAL_FALLBACK_KEY);
  if (localRaw) hydrateState(JSON.parse(localRaw));
} catch {
  // ignore
}

populateSelectOptions();
updateStatusUI();
renderWatchlist();
renderCatalog();

void (async () => {
  const ctx = await tao.ready();
  isHostConnected = true;

  try {
    const saved = await tao.storage.getJSON(STORAGE_KEY);
    if (saved) hydrateState(saved);
  } catch {
    // ignore
  }

  if (!state.watchlist.includes(state.baseCode)) {
    const next = state.watchlist[0];
    state.baseAmount = convertCurrency(state.baseAmount, state.baseCode, next, state.rates);
    state.baseCode = next;
  }
  const parsedQuery = parseInitialCurrencyQuery(ctx.initialQuery);
  if (parsedQuery) {
    if (!state.watchlist.includes(parsedQuery.fromCode)) {
      state.watchlist.unshift(parsedQuery.fromCode);
    }
    state.baseCode = parsedQuery.fromCode;
    state.baseAmount = parsedQuery.amount;
    state.pairFrom = parsedQuery.fromCode;
    state.pairTo = parsedQuery.toCode;
  } else if (/\d.+(?:\bto\b|\bin\b|->|转|换)\s*\S+/i.test(ctx.initialQuery)) {
    showToast("未识别金额或目标币种，请检查换算表达式");
  }

  syncSelectValues();
  updateStatusUI();
  renderWatchlist();
  renderCatalog();
  void renderDetailPanel();
  void syncRates(false);
})();
