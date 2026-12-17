import { tao } from "./sdk.js";
import {
  WORLD_ZONES,
  extractInitialTimeQuery,
  formatDurationSpan,
  formatInZone,
  formatRelativeTime,
  getCalendarStats,
  getZonedParts,
  parseSmartTimeInput,
  transformBatchLogText,
  zonedPartsToEpochMs,
} from "./time-core.js";

const STORAGE_KEY = "timestamp_state_v1";
const LOCAL_FALLBACK_KEY = "com.tao.timestamp.fallback_v1";

const liveSecEl = document.getElementById("live-sec");
const liveDtEl = document.getElementById("live-dt");
const btnLiveToggleEl = document.getElementById("btn-live-toggle");
const tzSelectEl = document.getElementById("tz-select");

const omniInputEl = document.getElementById("omni-input");
const detectTypeBadgeEl = document.getElementById("detect-type-badge");
const relTimeTextEl = document.getElementById("rel-time-text");
const calDetailTextEl = document.getElementById("cal-detail-text");
const formatsListEl = document.getElementById("formats-list");
const worldGridEl = document.getElementById("world-grid");

const partInputs = {
  year: document.getElementById("pt-year"),
  month: document.getElementById("pt-month"),
  day: document.getElementById("pt-day"),
  hour: document.getElementById("pt-hour"),
  minute: document.getElementById("pt-min"),
  second: document.getElementById("pt-sec"),
  ms: document.getElementById("pt-ms"),
};

const batchInputEl = document.getElementById("batch-input");
const batchOutputEl = document.getElementById("batch-output");
const batchModeEl = document.getElementById("batch-mode");
const diffAEl = document.getElementById("diff-a");
const diffBEl = document.getElementById("diff-b");
const diffOutputEl = document.getElementById("diff-output");
const calcBaseEl = document.getElementById("calc-base");
const calcOpEl = document.getElementById("calc-op");
const calcAmountEl = document.getElementById("calc-amount");
const calcUnitEl = document.getElementById("calc-unit");
const calcOutputEl = document.getElementById("calc-output");
const toastEl = document.getElementById("toast");

let isHostConnected = false;
let currentTz = "Asia/Shanghai";
let isLiveRunning = true;
let saveTimer = null;
let toastTimer = null;

function showToast(msg) {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.classList.add("is-visible");
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("is-visible");
  }, 1800);
}

async function copyText(text, label) {
  if (!text) {
    showToast("当前没有可复制的内容");
    return;
  }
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

async function readClipboardText() {
  try {
    if (isHostConnected) {
      return await tao.clipboard.readText();
    }
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

function hydrateState(saved) {
  if (!saved || typeof saved !== "object") return;
  if (
    typeof saved.timeZone === "string" &&
    Array.from(tzSelectEl.options).some((o) => o.value === saved.timeZone)
  ) {
    currentTz = saved.timeZone;
    tzSelectEl.value = currentTz;
  }
  if (saved.batchMode === "annotate" || saved.batchMode === "replace") {
    batchModeEl.value = saved.batchMode;
  }
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const payload = {
      version: 1,
      timeZone: currentTz,
      batchMode: batchModeEl.value,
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

/* =========================================================================
 * 1. 顶部实时时钟条（按秒平稳刷新）
 * ========================================================================= */
function tickLiveClock() {
  if (!isLiveRunning) return;
  const now = Date.now();
  liveSecEl.textContent = String(Math.floor(now / 1000));
  liveDtEl.textContent = formatInZone(now, currentTz);
}

setInterval(tickLiveClock, 1000);

document
  .getElementById("live-copy-sec")
  .addEventListener("click", () =>
    copyText(liveSecEl.textContent, `已复制秒级时间戳 ${liveSecEl.textContent}`),
  );
document
  .getElementById("live-copy-dt")
  .addEventListener("click", () =>
    copyText(liveDtEl.textContent, `已复制时间 ${liveDtEl.textContent}`),
  );

btnLiveToggleEl.addEventListener("click", () => {
  isLiveRunning = !isLiveRunning;
  btnLiveToggleEl.textContent = isLiveRunning ? "暂停跳动" : "恢复跳动";
  if (isLiveRunning) tickLiveClock();
});

document.getElementById("btn-live-use").addEventListener("click", () => {
  const nowSec = Math.floor(Date.now() / 1000);
  omniInputEl.value = String(nowSec);
  applyParsedState(
    { epochMs: nowSec * 1000, subNs: 0n, kindLabel: "当前秒级时间戳" },
    true,
  );
});

/* =========================================================================
 * 2. 视图 1：时间戳双向全能转换台
 * ========================================================================= */
function syncStepperFields(epochMs) {
  const p = getZonedParts(epochMs, currentTz);
  partInputs.year.value = p.year;
  partInputs.month.value = p.month;
  partInputs.day.value = p.day;
  partInputs.hour.value = p.hour;
  partInputs.minute.value = p.minute;
  partInputs.second.value = p.second;
  partInputs.ms.value = p.ms;
}

function renderRightOutputs(epochMs, subNs, kindLabel) {
  omniInputEl.classList.remove("is-error");
  detectTypeBadgeEl.classList.remove("is-error");
  detectTypeBadgeEl.textContent = kindLabel;

  const parts = getZonedParts(epochMs, currentTz);
  const stats = getCalendarStats(parts);
  relTimeTextEl.textContent = formatRelativeTime(epochMs);
  calDetailTextEl.textContent = `${stats.weekdayName} · Q${stats.quarter} · 第 ${stats.weekNo} 周 · 第 ${stats.dayOfYear} 天${stats.isLeap ? " · 闰年" : ""}`;

  const secVal = String(Math.floor(epochMs / 1000));
  const msVal = String(epochMs);
  const usBig = BigInt(epochMs) * 1000n + subNs / 1000n;
  const nsBig = BigInt(epochMs) * 1000000n + subNs;
  const isoOptions = { withMs: true, iso: true, subNs };

  const rows = [
    { name: "秒级 (10位 s)", val: secVal },
    { name: "毫秒 (13位 ms)", val: msVal },
    { name: "微秒 (16位 μs)", val: usBig.toString() },
    { name: "纳秒 (19位 ns)", val: nsBig.toString() },
    { name: "标准日期时间", val: formatInZone(epochMs, currentTz) },
    {
      name: "带毫秒时间",
      val: formatInZone(epochMs, currentTz, { withMs: true }),
    },
    {
      name: "ISO 8601 (基准)",
      val: formatInZone(epochMs, currentTz, isoOptions),
    },
    { name: "ISO 8601 (UTC)", val: formatInZone(epochMs, "UTC", isoOptions) },
    { name: "GMT / HTTP 头", val: new Date(epochMs).toUTCString() },
  ];

  formatsListEl.innerHTML = "";
  for (const r of rows) {
    const item = document.createElement("div");
    item.className = "fmt-row";
    item.innerHTML = `
      <span class="fmt-name">${r.name}</span>
      <span class="fmt-val">${r.val}</span>
    `;
    item.addEventListener("click", () => copyText(r.val, `已复制 ${r.val}`));
    formatsListEl.appendChild(item);
  }

  worldGridEl.innerHTML = "";
  for (const z of WORLD_ZONES) {
    const zStr = formatInZone(epochMs, z.tz);
    const card = document.createElement("div");
    card.className = "world-item";
    card.innerHTML = `
      <span class="world-city">${z.label}</span>
      <span class="world-time">${zStr}</span>
    `;
    card.addEventListener("click", () =>
      copyText(zStr, `已复制 ${z.label}: ${zStr}`),
    );
    worldGridEl.appendChild(card);
  }
}

function applyParsedState(parsed, updateStepper = true) {
  if (!parsed || !Number.isFinite(parsed.epochMs)) {
    const empty = updateStepper && !omniInputEl.value.trim();
    omniInputEl.classList.toggle("is-error", !empty);
    detectTypeBadgeEl.classList.toggle("is-error", !empty);
    detectTypeBadgeEl.textContent = empty ? "等待输入" : "时间无效或不存在";
    formatsListEl.replaceChildren();
    worldGridEl.replaceChildren();
    calDetailTextEl.textContent = "";
    relTimeTextEl.textContent = "";
    if (updateStepper) {
      for (const field of Object.values(partInputs)) field.value = "";
    }
    return;
  }
  if (updateStepper) syncStepperFields(parsed.epochMs);
  renderRightOutputs(parsed.epochMs, parsed.subNs ?? 0n, parsed.kindLabel);
}

omniInputEl.addEventListener("input", () => {
  applyParsedState(parseSmartTimeInput(omniInputEl.value, currentTz));
});

document.getElementById("btn-now-omni").addEventListener("click", () => {
  const nowSec = Math.floor(Date.now() / 1000);
  omniInputEl.value = String(nowSec);
  applyParsedState(
    { epochMs: nowSec * 1000, subNs: 0n, kindLabel: "当前秒级时间戳" },
    true,
  );
});

document.getElementById("btn-clear-omni").addEventListener("click", () => {
  omniInputEl.value = "";
  applyParsedState(null);
  omniInputEl.focus();
});

document
  .getElementById("btn-paste-omni")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip || !clip.trim()) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    omniInputEl.value = clip.trim();
    applyParsedState(parseSmartTimeInput(omniInputEl.value, currentTz), true);
  });

Object.values(partInputs).forEach((inp) => {
  inp.addEventListener("input", () => {
    const fields = Object.entries(partInputs);
    const valid = fields.every(([, field]) => field.value !== "" && field.validity.valid);
    const nextMs = valid ? zonedPartsToEpochMs(
      Object.fromEntries(fields.map(([name, field]) => [name, Number(field.value)])),
      currentTz,
    ) : NaN;
    if (!Number.isFinite(nextMs)) {
      omniInputEl.value = "";
      applyParsedState(null, false);
      return;
    }
    omniInputEl.value = formatInZone(nextMs, currentTz, {
      withMs: Number(partInputs.ms.value) > 0,
    });
    applyParsedState(
      { epochMs: nextMs, subNs: 0n, kindLabel: "分段手动调整" },
      false,
    );
  });
});

tzSelectEl.addEventListener("change", () => {
  currentTz = tzSelectEl.value;
  scheduleSave();
  tickLiveClock();
  applyParsedState(parseSmartTimeInput(omniInputEl.value, currentTz));
  runBatchConvert();
  runDiffCalc();
  runDateMathCalc();
});

/* =========================================================================
 * 3. 视图 2：日志批量转换 & 时间差推算
 * ========================================================================= */
function runBatchConvert() {
  batchOutputEl.value = transformBatchLogText(
    batchInputEl.value,
    currentTz,
    batchModeEl.value,
  );
}

batchInputEl.addEventListener("input", runBatchConvert);
batchModeEl.addEventListener("change", () => {
  scheduleSave();
  runBatchConvert();
});

document
  .getElementById("btn-batch-paste")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip || !clip.trim()) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    batchInputEl.value = clip;
    runBatchConvert();
  });

document.getElementById("btn-batch-sample").addEventListener("click", () => {
  batchInputEl.value = [
    '{"event":"order_created","order_id":"ORD_991","created_at":1797216804,"paid_ms":1797216899520}',
    "[INFO] 1797217200 - Worker heartbeat ok, phone=13800138000",
    "1797303204",
  ].join("\n");
  runBatchConvert();
});

document
  .getElementById("btn-batch-copy")
  .addEventListener("click", () =>
    copyText(batchOutputEl.value, "已复制批量转换结果"),
  );

function runDiffCalc() {
  const a = parseSmartTimeInput(diffAEl.value, currentTz);
  const b = parseSmartTimeInput(diffBEl.value, currentTz);
  if (!a || !b) {
    diffOutputEl.textContent =
      "请输入有效的起始与结束时间（支持任意时间戳或日期格式）";
    return;
  }
  const span = formatDurationSpan(b.epochMs - a.epochMs, b.subNs - a.subNs);
  diffOutputEl.innerHTML = [
    `<div>精确间隔：<strong>${span.exact}</strong></div>`,
    `<div>总计天数：${span.totalDays} 天 · 总小时：${span.totalHours} 小时</div>`,
    `<div>相差总秒：${span.totalSeconds} s · 总毫秒：${span.totalMs} ms</div>`,
  ].join("");
}

function runDateMathCalc() {
  const base = parseSmartTimeInput(calcBaseEl.value, currentTz);
  const amt = Number(calcAmountEl.value);
  if (!base || !calcAmountEl.value.trim() || !Number.isFinite(amt)) {
    calcOutputEl.textContent = "请输入有效的基准时间与偏移数量";
    return;
  }
  const delta = Number(calcOpEl.value) * amt * Number(calcUnitEl.value);
  const targetMs = base.epochMs + Math.round(delta);
  if (!Number.isFinite(new Date(targetMs).getTime())) {
    calcOutputEl.textContent = "目标时间超出范围";
    return;
  }
  const dtStr = formatInZone(targetMs, currentTz);
  const secStr = String(Math.floor(targetMs / 1000));
  calcOutputEl.innerHTML = [
    `<div>目标时间：<strong>${dtStr}</strong></div>`,
    `<div>秒时间戳：<code>${secStr}</code> · 毫秒：<code>${targetMs}</code></div>`,
  ].join("");
}

[diffAEl, diffBEl].forEach((el) => el.addEventListener("input", runDiffCalc));
[calcBaseEl, calcOpEl, calcAmountEl, calcUnitEl].forEach((el) =>
  el.addEventListener("input", runDateMathCalc),
);

document.querySelectorAll("[data-fill-now]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = document.getElementById(btn.dataset.fillNow);
    if (target) {
      target.value = formatInZone(Date.now(), currentTz);
      runDiffCalc();
      runDateMathCalc();
    }
  });
});

/* 标签切换与快捷键 (⌘1 / ⌘2) */
function switchView(viewName) {
  document.querySelectorAll("#ts-tabs .tab-btn").forEach((b) =>
    b.classList.toggle("is-active", b.dataset.view === viewName),
  );
  document.querySelectorAll(".view-panel").forEach((p) =>
    p.classList.toggle("is-active", p.dataset.panel === viewName),
  );
  if (viewName === "single") omniInputEl.focus();
  else batchInputEl.focus();
}

document.getElementById("ts-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-view]");
  if (btn) switchView(btn.dataset.view);
});

window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
    if (e.key === "1") {
      e.preventDefault();
      switchView("single");
    } else if (e.key === "2") {
      e.preventDefault();
      switchView("batch");
    }
  }
});

/* =========================================================================
 * 初始化与 Tao 宿主状态同步
 * ========================================================================= */
try {
  const localRaw = localStorage.getItem(LOCAL_FALLBACK_KEY);
  if (localRaw) hydrateState(JSON.parse(localRaw));
} catch {
  // ignore
}

function initDefaultValues() {
  const now = Date.now();
  tickLiveClock();
  omniInputEl.value = String(Math.floor(now / 1000));
  applyParsedState(parseSmartTimeInput(omniInputEl.value, currentTz), true);

  diffAEl.value = formatInZone(now - 3 * 86400000 - 7200000, currentTz);
  diffBEl.value = formatInZone(now, currentTz);
  calcBaseEl.value = formatInZone(now, currentTz);
  runDiffCalc();
  runDateMathCalc();
  omniInputEl.focus();
}

initDefaultValues();

void (async () => {
  const ctx = await tao.ready();
  isHostConnected = true;

  try {
    const saved = await tao.storage.getJSON(STORAGE_KEY);
    if (saved) hydrateState(saved);
  } catch {
    // ignore
  }

  const fromQuery = extractInitialTimeQuery(ctx.initialQuery, currentTz);
  if (fromQuery) {
    omniInputEl.value = fromQuery;
  }

  tickLiveClock();
  applyParsedState(parseSmartTimeInput(omniInputEl.value, currentTz), true);
  runBatchConvert();
  runDiffCalc();
  runDateMathCalc();
})();
