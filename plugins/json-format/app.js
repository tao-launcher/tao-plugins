import { tao } from "./sdk.js";
import {
  escapeOnce,
  formatValidJson,
  isStructuredJson,
  tryParseJson,
  unescapeOnce,
} from "./json-core.js";

const DRAFT_KEY = "draft";

const inputEl = document.getElementById("input");
const outputEl = document.getElementById("output");
const statusEl = document.getElementById("status");
const inputMetaEl = document.getElementById("input-meta");
const outputMetaEl = document.getElementById("output-meta");
const applyInputBtn = document.getElementById("btn-apply-input");

const modeButtons = {
  pretty: document.getElementById("btn-format"),
  minify: document.getElementById("btn-minify"),
  unescape: document.getElementById("btn-unescape"),
  escape: document.getElementById("btn-escape"),
};

let currentMode = "pretty";
let lastValidOutput = "";
let chainText = null;
let chainLayers = 0;
let saveTimer;

function formatByteLength(text) {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("is-error", isError);
}

function setActiveModeButton(mode) {
  for (const [key, btn] of Object.entries(modeButtons)) {
    btn.classList.toggle("tao-btn-primary", key === mode);
    btn.setAttribute("aria-pressed", String(key === mode));
  }
}

function syncApplyButton() {
  if (!applyInputBtn) return;
  const hasDiff = Boolean(lastValidOutput) && lastValidOutput !== inputEl.value;
  applyInputBtn.hidden = !hasDiff;
}

function renderOutput(text, metaLabel) {
  lastValidOutput = text;
  outputEl.textContent = text;
  outputEl.classList.remove("is-error");
  const lines = text.split("\n").length;
  const suffix = metaLabel ? ` · ${metaLabel}` : "";
  outputMetaEl.textContent = `${lines} 行 · ${formatByteLength(text)}${suffix}`;
  syncApplyButton();
}

function renderFormatProblem(error, escaped) {
  lastValidOutput = "";
  outputEl.textContent = escaped
    ? "检测到已转义的 JSON。点击「去除转义」可逐层还原。"
    : error.message;
  outputEl.classList.toggle("is-error", !escaped);
  outputMetaEl.textContent = escaped ? "已转义" : "语法错误";
  setStatus(escaped ? "请先点击「去除转义」" : "JSON 语法无效", !escaped);
  syncApplyButton();
}

function scheduleDraftSave(raw) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!raw.trim()) {
      void tao.storage.remove(DRAFT_KEY).catch(() => {});
    } else {
      void tao.storage.set(DRAFT_KEY, raw).catch(() => {});
    }
  }, 180);
}

function hasMoreEscapeLayers(text, parsed) {
  if (isStructuredJson(parsed)) return false;
  if (parsed.ok && typeof parsed.value === "string") return true;
  return unescapeOnce(text).changed;
}

function canUnescapeToValidJson(text, maxDepth = 5) {
  let cursor = text;
  for (let depth = 0; depth < maxDepth; depth++) {
    const step = unescapeOnce(cursor);
    if (!step.changed) return false;
    if (tryParseJson(step.text).ok) return true;
    cursor = step.text;
  }
  return false;
}

function getDefaultMetaLabel(mode) {
  switch (mode) {
    case "minify":
      return "单行压缩";
    case "unescape":
      return "去除转义";
    case "escape":
      return "增加转义";
    default:
      return "2 空格缩进";
  }
}

function resetEmptyState(mode, persist) {
  lastValidOutput = "";
  chainText = null;
  chainLayers = 0;
  outputEl.textContent = "";
  outputEl.classList.remove("is-error");
  outputMetaEl.textContent = getDefaultMetaLabel(mode);
  setStatus("等待输入");
  syncApplyButton();
  if (persist) scheduleDraftSave("");
}

function runFormatMode(raw, mode) {
  // Keep any decoded JSON value, including a string, available for formatting.
  if (chainText === raw) chainText = null;
  let parsed = tryParseJson(chainText ?? raw);
  if (!parsed.ok && chainText !== null) {
    chainText = null;
    parsed = tryParseJson(raw);
  }
  if (!parsed.ok) {
    renderFormatProblem(parsed.error, canUnescapeToValidJson(raw));
    return;
  }

  const formatted = formatValidJson(chainText ?? raw, mode === "pretty");
  renderOutput(formatted, chainText === null ? "" : "已去转义");
  if (
    typeof parsed.value === "string" &&
    isStructuredJson(tryParseJson(parsed.value))
  ) {
    setStatus("可点击「去除转义」查看 JSON");
  } else {
    setStatus(mode === "minify" ? "已压缩" : "已格式化");
  }
}

function runEscapeAction(source) {
  chainText = escapeOnce(source, chainLayers === 0);
  if (chainText === source) {
    renderOutput(source);
    setStatus("无需增加转义");
    return;
  }
  chainLayers++;
  renderOutput(chainText, `转义 ${chainLayers} 层`);
  setStatus(`已增加 ${chainLayers} 层转义`);
}

function runUnescapeAction(source) {
  const result = unescapeOnce(source);
  chainText = result.text;
  const parsed = tryParseJson(chainText);
  const moreLayers = result.changed && hasMoreEscapeLayers(chainText, parsed);
  const label = moreLayers ? "仍含转义" : parsed.ok ? "有效 JSON" : "纯文本";
  renderOutput(chainText, label);

  if (!result.changed) {
    setStatus("没有可去除的转义");
    return;
  }
  chainLayers++;
  const hint = moreLayers ? "，可继续去除" : "";
  setStatus(`已去除 ${chainLayers} 层转义${hint}`);
}

function transform(mode, persist = true) {
  if (currentMode !== mode) chainLayers = 0;
  currentMode = mode;
  setActiveModeButton(mode);

  const raw = inputEl.value;
  inputMetaEl.textContent = formatByteLength(raw);
  if (!raw || ((mode === "pretty" || mode === "minify") && !raw.trim())) {
    resetEmptyState(mode, persist);
    return;
  }
  if (persist) scheduleDraftSave(raw);

  if (mode === "escape") {
    runEscapeAction(chainText ?? raw);
  } else if (mode === "unescape") {
    runUnescapeAction(chainText ?? raw);
  } else {
    runFormatMode(raw, mode);
  }
}

function handleInputChanged(mode = currentMode, persist = true) {
  chainText = null;
  chainLayers = 0;
  transform(mode, persist);
}

function applyOutputToInput() {
  if (!lastValidOutput) return;
  inputEl.value = lastValidOutput;
  if (isStructuredJson(tryParseJson(lastValidOutput))) {
    handleInputChanged("pretty");
  } else {
    // Applying a result must not silently add or remove another layer.
    chainText = null;
    chainLayers = 0;
    inputMetaEl.textContent = formatByteLength(inputEl.value);
    scheduleDraftSave(inputEl.value);
    renderOutput(inputEl.value);
    setStatus("已填入输入框");
  }
  inputEl.focus();
}

async function pasteFromClipboard() {
  try {
    const clip = await tao.clipboard.readText();
    if (!clip || !clip.trim()) {
      await tao.ui.toast("剪贴板中没有可用文本");
      return;
    }
    inputEl.value = clip;
    handleInputChanged("pretty");
    await tao.ui.toast("已从剪贴板导入");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), true);
  }
}

async function copyResult() {
  if (!lastValidOutput) {
    await tao.ui.toast("当前没有可复制的结果");
    return;
  }
  try {
    await tao.clipboard.writeText(lastValidOutput);
    await tao.ui.toast("已复制到剪贴板");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), true);
  }
}

function clearAll() {
  inputEl.value = "";
  handleInputChanged("pretty");
  inputEl.focus();
}

for (const [mode, button] of Object.entries(modeButtons)) {
  button.addEventListener("click", () => transform(mode));
}

document
  .getElementById("btn-paste")
  .addEventListener("click", () => void pasteFromClipboard());
document
  .getElementById("btn-copy")
  .addEventListener("click", () => void copyResult());
document.getElementById("btn-clear").addEventListener("click", clearAll);
applyInputBtn?.addEventListener("click", applyOutputToInput);

inputEl.addEventListener("input", () => handleInputChanged());

window.addEventListener("keydown", (event) => {
  if (event.isComposing || !(event.metaKey || event.ctrlKey)) return;
  if (event.key === "Enter") {
    event.preventDefault();
    transform(event.shiftKey ? "minify" : "pretty");
  } else if (event.code === "Backslash" || event.key === "\\") {
    event.preventDefault();
    if (!event.repeat) transform(event.shiftKey ? "unescape" : "escape");
  }
});

transform("pretty", false);
inputEl.focus();

void (async () => {
  await tao.ready();
  const saved = await tao.storage.get(DRAFT_KEY);
  if (typeof saved === "string" && saved.trim()) {
    inputEl.value = saved;
    handleInputChanged("pretty", false);
  }
})();
