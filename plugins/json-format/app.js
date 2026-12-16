import { createWriter, flushOnEscape, openDocument } from "./storage.js";
import { tao } from "./sdk.js";
import {
  escapeOnce,
  formatValidJson,
  isStructuredJson,
  tryParseJson,
  unescapeOnce,
} from "./json-core.js";

const DRAFT_KEY = "draft";
const MIN_HEIGHT = 320;
const MAX_HEIGHT = 640;
const HOST_HEADER_HEIGHT = 50;

const editor = document.getElementById("input");
const statusEl = document.getElementById("status");
const metaEl = document.getElementById("input-meta");
const undoBtn = document.getElementById("btn-undo");
const redoBtn = document.getElementById("btn-redo");

let hostReady = false;
let edited = false;
let replacing = false;
let originalText = null;
let resizeTimer;
let requestedHeight;

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.title = text;
  statusEl.classList.toggle("is-error", isError);
}

// textarea 将 CRLF 和 CR 统一为 LF。保留实际换行字符，直至用户编辑。
function readText() {
  return originalText ?? editor.value;
}

const draftReady = tao.ready().then(() => openDocument(tao.storage, DRAFT_KEY));
const writer = createWriter(
  async () => {
    const draft = await draftReady;
    await draft.save(readText() || null);
  },
  () => setStatus("草稿保存失败，请复制内容后重试", true),
);
flushOnEscape(writer, () => tao.ui.close());

function fitHeight() {
  // Tao sizes the entire panel, while the iframe excludes its title bar.
  const frameHeight = HOST_HEADER_HEIGHT + window.innerHeight - editor.clientHeight;
  const scrollTop = editor.scrollTop;
  editor.classList.add("measuring");
  const content = editor.scrollHeight;
  editor.classList.remove("measuring");
  editor.scrollTop = scrollTop;

  // Allow for subpixel rounding of line heights and borders.
  const target = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, frameHeight + content + 2));
  if (target === requestedHeight) return;
  requestedHeight = target;
  void tao.ui.setHeight(target).catch(() => {
    if (requestedHeight === target) requestedHeight = undefined;
  });
}

function scheduleResize() {
  if (!hostReady) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fitHeight, 80);
}

function canUnescapeToJson(text) {
  for (let depth = 0; depth < 5; depth++) {
    const step = unescapeOnce(text);
    if (!step.changed) return false;
    if (tryParseJson(step.text).ok) return true;
    text = step.text;
  }
  return false;
}

function showValidation(text, parsed = tryParseJson(text)) {
  if (!text.trim()) {
    setStatus("等待输入");
  } else if (parsed.ok) {
    const wrapped =
      typeof parsed.value === "string" &&
      isStructuredJson(tryParseJson(parsed.value));
    setStatus(wrapped ? "可点击「去除转义」查看 JSON" : "JSON 有效");
  } else if (canUnescapeToJson(text)) {
    setStatus("检测到已转义的 JSON，请先点击「去除转义」");
  } else {
    setStatus(`JSON 语法无效 · ${parsed.error.message}`, true);
  }
}

function syncHistory() {
  undoBtn.disabled = !document.queryCommandEnabled?.("undo");
  redoBtn.disabled = !document.queryCommandEnabled?.("redo");
}

function refresh(message) {
  const text = readText();
  const lines = text ? text.split("\n").length : 0;
  const bytes = new TextEncoder().encode(text).byteLength;
  const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
  metaEl.textContent = `${lines} 行 · ${size}`;
  if (message) setStatus(message);
  else showValidation(text);
  requestAnimationFrame(syncHistory);
  scheduleResize();
}

function onEdit(message) {
  edited = true;
  refresh(message);
  if (hostReady || window.parent !== window) void writer.schedule();
}

function replaceText(text, message) {
  editor.focus();
  const next = text.replace(/\r\n?/g, "\n");
  const changed = text !== readText();
  originalText = next !== text ? text : null;
  if (next === editor.value) {
    if (changed || !next) onEdit(message);
    else refresh(message);
    return;
  }

  // Keep a whole transformation in the textarea's native undo history.
  editor.select();
  replacing = true;
  try {
    document.execCommand?.(next ? "insertText" : "delete", false, next);
  } catch {
    // A webview can reject editing commands. Still apply the requested text.
    editor.value = next;
  } finally {
    replacing = false;
  }
  if (editor.value !== next) editor.value = next;
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  onEdit(message);
}

function transform(action) {
  const text = readText();
  if (!text) {
    editor.focus();
    return;
  }

  if (action === "escape") {
    const next = escapeOnce(text);
    replaceText(next, next === text ? "无需增加转义" : "已增加 1 层转义");
    return;
  }
  if (action === "unescape") {
    const result = unescapeOnce(text);
    if (!result.changed) {
      setStatus("没有可去除的转义");
      return;
    }
    const more =
      !isStructuredJson(tryParseJson(result.text)) &&
      unescapeOnce(result.text).changed;
    const hint = more ? "已去除 1 层转义，可继续去除" : "已去除 1 层转义";
    replaceText(result.text, hint);
    return;
  }

  const parsed = tryParseJson(text);
  if (!parsed.ok) {
    showValidation(text, parsed);
    editor.focus();
    return;
  }
  const pretty = action === "format";
  replaceText(formatValidJson(text, pretty), pretty ? "已格式化" : "已压缩");
}

async function pasteFromClipboard() {
  try {
    const clip = await tao.clipboard.readText();
    if (!clip) {
      await tao.ui.toast("剪贴板中没有可用文本");
      return;
    }
    replaceText(clip);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function copyText() {
  try {
    if (!editor.value) {
      await tao.ui.toast("当前没有可复制的内容");
      return;
    }
    await tao.clipboard.writeText(readText());
    await tao.ui.toast("已复制到剪贴板");
  } catch (error) {
    setStatus(error.message, true);
  }
}

function editHistory(command) {
  editor.focus();
  document.execCommand(command);
  syncHistory();
}

for (const action of ["format", "minify", "unescape", "escape"]) {
  document
    .getElementById(`btn-${action}`)
    .addEventListener("click", () => transform(action));
}
undoBtn.addEventListener("click", () => editHistory("undo"));
redoBtn.addEventListener("click", () => editHistory("redo"));
document.getElementById("btn-paste").addEventListener("click", pasteFromClipboard);
document.getElementById("btn-copy").addEventListener("click", copyText);
document.getElementById("btn-clear").addEventListener("click", () => replaceText(""));

editor.addEventListener("input", () => {
  if (!replacing) {
    originalText = null;
    onEdit();
  }
});

window.addEventListener("keydown", (event) => {
  if (event.isComposing || !(event.metaKey || event.ctrlKey)) return;
  if (event.key === "Enter") {
    event.preventDefault();
    transform(event.shiftKey ? "minify" : "format");
  } else if (event.code === "Backslash" || event.key === "\\") {
    event.preventDefault();
    if (!event.repeat) transform(event.shiftKey ? "unescape" : "escape");
  }
});

// A height change from Tao must not trigger another height request.
let width = window.innerWidth;
window.addEventListener("resize", () => {
  if (width === window.innerWidth) return;
  width = window.innerWidth;
  scheduleResize();
});

if (document.hasFocus()) editor.focus();
refresh();

void (async () => {
  let draft;
  try {
    draft = await draftReady;
  } catch {
    hostReady = true;
    scheduleResize();
    setStatus("草稿读取失败，编辑尚未保存", true);
    return;
  }
  hostReady = true;
  if (edited && window.parent === window) {
    void writer.schedule();
  } else if (!edited && draft.value !== null) {
    editor.value = draft.value;
    originalText = draft.value !== editor.value ? draft.value : null;
    editor.setSelectionRange(0, 0);
  }
  refresh();
})();
