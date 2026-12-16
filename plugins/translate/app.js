import { createWriter, flushOnEscape, openDocument } from "./storage.js";
import { tao } from "./sdk.js";
import {
  LANG_NAMES,
  classifyInputKind,
  detectLocalLangHint,
  extractInitialQueryPayload,
  resolveTargetLanguage,
  runTranslationPipeline,
} from "./providers.js";
import {
  isSpeechPlaying,
  playWordPronunciation,
  stopAllSpeech,
  toggleSpeakText,
} from "./speech.js";

const STORAGE_KEY = "translate_state_v1";
const LOCAL_FALLBACK_KEY = "com.tao.translate.fallback_v1";
const SETTINGS_KEY = "translate_config_v1";

const sourceInputEl = document.getElementById("source-input");
const sourceLangEl = document.getElementById("source-lang");
const targetLangEl = document.getElementById("target-lang");
const charCountEl = document.getElementById("char-count");
const modeBadgeEl = document.getElementById("mode-badge");
const detectedLangEl = document.getElementById("detected-lang");
const resultScrollerEl = document.getElementById("result-scroller");
const providerLabelEl = document.getElementById("provider-label");
const settingsModalEl = document.getElementById("settings-modal");
const cfgProviderEl = document.getElementById("cfg-provider");
const historyModalEl = document.getElementById("history-modal");
const historyListEl = document.getElementById("history-list");
const toastEl = document.getElementById("toast");

let isHostConnected = false;
let config = {
  provider: "free",
  oaBase: "https://api.deepseek.com",
  oaKey: "",
  oaModel: "deepseek-chat",
  bdAppid: "",
  bdSecret: "",
  ydKey: "",
  ydSecret: "",
  dlKey: "",
};
let historyList = [];
let currentTransText = "";
let currentDetectedSrc = "en";
let currentResolvedTarget = "zh-CN";
let debounceTimer = null;
let contentDocument;
let settingsReady = false;
let toastTimer = null;
let requestSeq = 0;

function showToast(msg) {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.classList.add("is-visible");
  toastTimer = setTimeout(() => {
    toastEl.classList.remove("is-visible");
  }, 1800);
}

function escapeHtml(str) {
  return String(str || "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
}

function syncEscapeGuard() {
  const modalOpen =
    settingsModalEl.classList.contains("is-open") ||
    historyModalEl.classList.contains("is-open");
  tao.ui.setEscapeAutoClose(!modalOpen);
}

function scheduleEscapeGuardRefresh() {
  setTimeout(syncEscapeGuard, 0);
}

const writer = createWriter(async () => {
  const data = {
    version: 2,
    sourceLang: sourceLangEl.value,
    targetLang: targetLangEl.value,
    draft: sourceInputEl.value,
    history: historyList.slice(0, 30),
  };
  if (isHostConnected) await contentDocument.save(JSON.stringify(data));
  else localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify({ ...data, config }));
}, () => showToast("草稿及历史保存失败"));
flushOnEscape(writer, () => tao.ui.close());

function scheduleSave() {
  if (isHostConnected && !contentDocument) return;
  void writer.schedule();
}

function hydrateState(saved) {
  if (!saved || typeof saved !== "object") return;
  if (saved.config && typeof saved.config === "object") {
    config = { ...config, ...saved.config };
  }
  if (typeof saved.sourceLang === "string") {
    sourceLangEl.value = saved.sourceLang;
  }
  if (typeof saved.targetLang === "string") {
    targetLangEl.value = saved.targetLang;
  }
  if (typeof saved.draft === "string") {
    sourceInputEl.value = saved.draft;
  }
  if (Array.isArray(saved.history)) {
    historyList = saved.history
      .filter((h) => h && typeof h.src === "string" && typeof h.dst === "string")
      .slice(0, 30);
  }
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
    showToast(label || "已复制到剪贴板");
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

function updateProviderLabel() {
  const names = {
    free: "智能聚合",
    openai: "AI 大模型",
    baidu: "百度翻译",
    youdao: "有道智云",
    deepl: "DeepL",
  };
  providerLabelEl.textContent = `引擎: ${names[config.provider] || "智能聚合"}`;
}

/* =========================================================================
 * 核心翻译执行与单词 / 文档模式差异化渲染
 * ========================================================================= */
const copyDst = document.getElementById("btn-copy-dst");
const speakDst = document.getElementById("btn-speak-dst");

function invalidateTranslation() {
  clearTimeout(debounceTimer);
  requestSeq++;
  if (isSpeechPlaying()) stopAllSpeech();
  currentTransText = "";
  currentDetectedSrc = "";
  currentResolvedTarget = "";
  copyDst.disabled = speakDst.disabled = true;
  charCountEl.textContent = `${sourceInputEl.value.length} 字符`;
  resultScrollerEl.replaceChildren();
}

function showIdle() {
  invalidateTranslation();
  const hasText = !!sourceInputEl.value.trim();
  modeBadgeEl.textContent = hasText ? "等待翻译" : "等待输入";
  modeBadgeEl.className = "mode-badge is-doc";
  detectedLangEl.textContent = hasText ? "按 Enter 发送当前内容" : "单词词典 · 短语/文档翻译";
  const hint = document.createElement("div");
  hint.className = "empty-placeholder";
  hint.textContent = hasText
    ? "点击翻译或按 Enter 获取译文"
    : "输入单词查看音标和释义，或粘贴文档进行翻译";
  resultScrollerEl.appendChild(hint);
}

async function executeTranslation(persistDraft = true) {
  const raw = sourceInputEl.value;
  if (persistDraft) scheduleSave();
  const classified = classifyInputKind(raw);
  if (classified.kind === "empty") return showIdle();
  invalidateTranslation();
  if (isHostConnected && !settingsReady) {
    detectedLangEl.textContent = "请先确认并保存引擎设置";
    return;
  }

  const seq = requestSeq;
  const sl = sourceLangEl.value;
  const tl = resolveTargetLanguage(
    classified.queryText,
    sl,
    targetLangEl.value,
  );

  if (classified.kind === "word") {
    modeBadgeEl.textContent = "📖 单词词典模式";
    modeBadgeEl.className = "mode-badge is-word";
  } else if (classified.kind === "code") {
    modeBadgeEl.textContent = "💻 代码标识符拆词";
    modeBadgeEl.className = "mode-badge is-doc";
  } else {
    modeBadgeEl.textContent = "📄 短语 / 文档模式";
    modeBadgeEl.className = "mode-badge is-doc";
  }

  detectedLangEl.textContent = "正在翻译…";

  try {
    const { transRes, youdaoDict, freeDict, targetEnWord, targetEnDict } =
      await runTranslationPipeline(
        classified,
        sl,
        tl,
        config,
        isHostConnected,
      );

    if (seq !== requestSeq) return;

    if (!transRes.translated) throw new Error("未获取到有效译文");
    currentTransText = transRes.translated;
    currentDetectedSrc = transRes.detectedLang;
    currentResolvedTarget = transRes.targetLang;

    const srcName =
      LANG_NAMES[transRes.detectedLang] || transRes.detectedLang.toUpperCase();
    const tgtName =
      LANG_NAMES[transRes.targetLang] || transRes.targetLang.toUpperCase();
    detectedLangEl.textContent = `${srcName} → ${tgtName} · ${transRes.providerName}`;

    if (raw.trim().length <= 240 && transRes.translated) {
      historyList = [
        { src: raw.trim(), dst: transRes.translated, ts: Date.now() },
        ...historyList.filter((h) => h.src !== raw.trim()),
      ].slice(0, 30);
      scheduleSave();
    }

    if (classified.kind === "word") {
      renderWordResult(
        classified,
        transRes,
        youdaoDict,
        freeDict,
        targetEnWord,
        targetEnDict,
      );
    } else {
      renderDocumentResult(classified, transRes);
    }
    copyDst.disabled = speakDst.disabled = false;
  } catch (err) {
    if (seq !== requestSeq) return;
    currentTransText = "";
    detectedLangEl.textContent = "请求失败";
    resultScrollerEl.innerHTML = `<div class="error-banner">${escapeHtml(
      err instanceof Error ? err.message : String(err),
    )}</div>`;
  }
}

function renderWordResult(
  classified,
  transRes,
  youdaoDict,
  freeDict,
  targetEnWord,
  targetEnDict,
) {
  const isEnWord = classified.wordLang === "en";
  const speakWord = isEnWord ? classified.queryText : targetEnWord;
  const enDict = isEnWord ? freeDict : targetEnDict;

  const ukIpa =
    (isEnWord ? youdaoDict?.ukIpa : "") || enDict?.ukIpa || "";
  const usIpa =
    (isEnWord ? youdaoDict?.usIpa : "") || enDict?.usIpa || "";
  const zhPinyin = youdaoDict?.pinyin || transRes.translit || "";

  let html = `
    <div class="word-head-row">
      <h3 class="word-title">${escapeHtml(classified.queryText)}</h3>
      <div class="word-primary-trans">${escapeHtml(transRes.translated)}</div>
    </div>
  `;

  if (youdaoDict?.examTags && youdaoDict.examTags.length > 0) {
    html += `<div class="exam-tags">${youdaoDict.examTags
      .map((t) => `<span class="exam-tag">${escapeHtml(t)}</span>`)
      .join("")}</div>`;
  }

  // 发音与语音按钮组
  html += `<div class="phonetics-bar">`;
  if (speakWord) {
    html += `
      <button class="voice-btn" type="button" data-word-voice="uk" data-word="${escapeHtml(speakWord)}" data-audio="${escapeHtml(enDict?.ukAudio || "")}">
        <span>🇬🇧 英${isHostConnected ? " · 合成" : ""}</span>
        ${ukIpa ? `<span class="phonetic-text">${escapeHtml(ukIpa)}</span>` : ""}
        <span>🔊</span>
      </button>
      <button class="voice-btn" type="button" data-word-voice="us" data-word="${escapeHtml(speakWord)}" data-audio="${escapeHtml(enDict?.usAudio || "")}">
        <span>🇺🇸 美${isHostConnected ? " · 合成" : ""}</span>
        ${usIpa ? `<span class="phonetic-text">${escapeHtml(usIpa)}</span>` : ""}
        <span>🔊</span>
      </button>
    `;
  }
  if (!isEnWord) {
    html += `
      <button class="voice-btn" type="button" data-zh-voice="${escapeHtml(classified.queryText)}">
        <span>🇨🇳 中文</span>
        ${zhPinyin ? `<span class="phonetic-text">[${escapeHtml(zhPinyin)}]</span>` : ""}
        <span>🔊</span>
      </button>
    `;
  }
  html += `</div>`;

  // 词性释义（优先有道词典中文释义 -> Google 词典 -> FreeDict 英文释义）
  const posItems =
    youdaoDict?.posList && youdaoDict.posList.length > 0
      ? youdaoDict.posList
      : transRes.dictPos && transRes.dictPos.length > 0
        ? transRes.dictPos
        : enDict?.enPosList || [];

  if (posItems.length > 0) {
    html += `<div class="pos-list">`;
    for (const item of posItems) {
      html += `
        <div class="pos-row">
          <span class="pos-tag">${escapeHtml(item.pos)}</span>
          <span class="pos-meanings">${escapeHtml(item.terms.join("；"))}</span>
        </div>
      `;
    }
    html += `</div>`;
  }

  // 词形变化（过去式、分词、复数等）
  if (youdaoDict?.wordForms && youdaoDict.wordForms.length > 0) {
    html += `
      <div class="word-extra-box">
        <div class="extra-title">词形变化</div>
        <div class="forms-line">
          ${youdaoDict.wordForms
            .map((wf) => `<span class="form-chip">${escapeHtml(wf)}</span>`)
            .join("")}
        </div>
      </div>
    `;
  }

  // 权威例句
  if (enDict?.examples && enDict.examples.length > 0) {
    html += `<div class="word-extra-box"><div class="extra-title">精选例句</div>`;
    for (const ex of enDict.examples) {
      html += `
        <div class="example-item">
          <div class="example-en">${escapeHtml(ex.en)}</div>
        </div>
      `;
    }
    html += `</div>`;
  }

  resultScrollerEl.innerHTML = html;

  resultScrollerEl.querySelectorAll("[data-word-voice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const word = btn.dataset.word;
      const accent = btn.dataset.wordVoice;
      const customAudio = btn.dataset.audio ? [btn.dataset.audio] : [];
      if (isHostConnected) {
        // Tao v1 仅提供文本网络响应，宿主不允许直接播放远程媒体。
        toggleSpeakText(word, accent === "uk" ? "en-GB" : "en-US", btn, showToast);
      } else {
        playWordPronunciation(word, accent, customAudio, btn, showToast);
      }
    });
  });

  resultScrollerEl.querySelectorAll("[data-zh-voice]").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleSpeakText(btn.dataset.zhVoice, "zh-CN", btn, showToast);
    });
  });
}

function renderDocumentResult(classified, transRes) {
  let html = "";
  if (classified.kind === "code") {
    html += `
      <div class="code-split-tip">
        <span>已拆解代码标识符：<code>${escapeHtml(classified.original)}</code> → <code>${escapeHtml(classified.queryText)}</code></span>
      </div>
    `;
  }
  html += `<div class="doc-trans-content">${escapeHtml(transRes.translated)}</div>`;
  resultScrollerEl.innerHTML = html;
}

/* =========================================================================
 * 交互事件与模态框控制
 * ========================================================================= */
function scheduleTranslate(delay = 420) {
  scheduleSave();
  if (!sourceInputEl.value.trim()) return showIdle();
  invalidateTranslation();
  detectedLangEl.textContent = "等待翻译…";
  debounceTimer = setTimeout(() => void executeTranslation(false), delay);
}

sourceInputEl.addEventListener("input", () => scheduleTranslate(420));

sourceInputEl.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    clearTimeout(debounceTimer);
    void executeTranslation(true);
  }
});

sourceLangEl.addEventListener("change", () => void executeTranslation(true));
targetLangEl.addEventListener("change", () => void executeTranslation(true));

document.getElementById("btn-swap-lang").addEventListener("click", () => {
  const s = sourceLangEl.value;
  const t = targetLangEl.value;
  if (s !== "auto" && t !== "auto") {
    sourceLangEl.value = t;
    targetLangEl.value = s;
  } else {
    sourceLangEl.value = currentResolvedTarget || "zh-CN";
    targetLangEl.value = currentDetectedSrc || "en";
  }
  void executeTranslation(true);
});

document.getElementById("btn-translate").addEventListener("click", () => {
  clearTimeout(debounceTimer);
  void executeTranslation(true);
});

document.getElementById("btn-clear").addEventListener("click", () => {
  stopAllSpeech();
  sourceInputEl.value = "";
  void executeTranslation(true);
  sourceInputEl.focus();
});

document.getElementById("btn-paste").addEventListener("click", async () => {
  const clip = await readClipboardText();
  if (!clip || !clip.trim()) {
    showToast("剪贴板中没有可用文本");
    return;
  }
  sourceInputEl.value = clip;
  void executeTranslation(true);
});

document.getElementById("btn-copy-dst").addEventListener("click", () => {
  void copyText(currentTransText, "已复制译文");
});

document.getElementById("btn-speak-src").addEventListener("click", (e) => {
  const lang =
    sourceLangEl.value === "auto"
      ? currentDetectedSrc || detectLocalLangHint(sourceInputEl.value)
      : sourceLangEl.value;
  toggleSpeakText(sourceInputEl.value, lang, e.currentTarget, showToast);
});

document.getElementById("btn-speak-dst").addEventListener("click", (e) => {
  toggleSpeakText(
    currentTransText,
    currentResolvedTarget,
    e.currentTarget,
    showToast,
  );
});

/* 引擎设置模态框 */
function syncProviderFormBoxes() {
  const val = cfgProviderEl.value;
  document.querySelectorAll("[data-cfg-box]").forEach((box) => {
    box.classList.toggle("is-active", box.dataset.cfgBox === val);
  });
}

function closeSettingsModal() {
  settingsModalEl.classList.remove("is-open");
  scheduleEscapeGuardRefresh();
}

document.getElementById("btn-settings").addEventListener("click", () => {
  cfgProviderEl.value = config.provider;
  document.getElementById("cfg-oa-base").value = config.oaBase;
  document.getElementById("cfg-oa-key").value = config.oaKey;
  document.getElementById("cfg-oa-model").value = config.oaModel;
  document.getElementById("cfg-bd-appid").value = config.bdAppid;
  document.getElementById("cfg-bd-secret").value = config.bdSecret;
  document.getElementById("cfg-yd-key").value = config.ydKey;
  document.getElementById("cfg-yd-secret").value = config.ydSecret;
  document.getElementById("cfg-dl-key").value = config.dlKey;
  syncProviderFormBoxes();
  settingsModalEl.classList.add("is-open");
  syncEscapeGuard();
});

cfgProviderEl.addEventListener("change", syncProviderFormBoxes);
document
  .getElementById("btn-close-settings")
  .addEventListener("click", closeSettingsModal);
settingsModalEl.addEventListener("click", (e) => {
  if (e.target === settingsModalEl) closeSettingsModal();
});

const saveSettingsButton = document.getElementById("btn-save-settings");
saveSettingsButton.addEventListener("click", async () => {
  const next = {
    provider: cfgProviderEl.value,
    oaBase: document.getElementById("cfg-oa-base").value.trim(),
    oaKey: document.getElementById("cfg-oa-key").value.trim(),
    oaModel: document.getElementById("cfg-oa-model").value.trim(),
    bdAppid: document.getElementById("cfg-bd-appid").value.trim(),
    bdSecret: document.getElementById("cfg-bd-secret").value.trim(),
    ydKey: document.getElementById("cfg-yd-key").value.trim(),
    ydSecret: document.getElementById("cfg-yd-secret").value.trim(),
    dlKey: document.getElementById("cfg-dl-key").value.trim(),
  };
  saveSettingsButton.disabled = true;
  try {
    if (isHostConnected) {
      await tao.storage.setJSON(SETTINGS_KEY, next);
    } else {
      const data = JSON.parse(localStorage.getItem(LOCAL_FALLBACK_KEY) || "{}");
      localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify({ ...data, config: next }));
    }
    config = next;
    settingsReady = true;
    updateProviderLabel();
    closeSettingsModal();
    showIdle();
    showToast("翻译引擎配置已保存");
  } catch {
    showToast("配置保存失败，未更换翻译引擎");
  } finally {
    saveSettingsButton.disabled = false;
  }
});

/* 历史记录 */
function closeHistoryModal() {
  historyModalEl.classList.remove("is-open");
  scheduleEscapeGuardRefresh();
}

function renderHistoryModal() {
  if (historyList.length === 0) {
    historyListEl.innerHTML =
      '<div class="empty-placeholder">暂无最近查词与翻译记录</div>';
    return;
  }
  historyListEl.innerHTML = "";
  for (const item of historyList) {
    const row = document.createElement("div");
    row.className = "history-item";
    row.innerHTML = `
      <div style="min-width: 0; flex: 1">
        <div class="history-src">${escapeHtml(item.src)}</div>
        <div class="history-dst">${escapeHtml(item.dst)}</div>
      </div>
    `;
    row.addEventListener("click", () => {
      sourceInputEl.value = item.src;
      closeHistoryModal();
      void executeTranslation(true);
    });
    historyListEl.appendChild(row);
  }
}

document.getElementById("btn-history").addEventListener("click", () => {
  renderHistoryModal();
  historyModalEl.classList.add("is-open");
  syncEscapeGuard();
});

document
  .getElementById("btn-close-history")
  .addEventListener("click", closeHistoryModal);
historyModalEl.addEventListener("click", (e) => {
  if (e.target === historyModalEl) closeHistoryModal();
});

document.getElementById("btn-clear-history").addEventListener("click", () => {
  historyList = [];
  scheduleSave();
  renderHistoryModal();
});

// 捕获阶段处理子弹窗关闭与停止朗读，防止误关宿主主窗口
document.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      if (settingsModalEl.classList.contains("is-open")) {
        e.preventDefault();
        e.stopPropagation();
        closeSettingsModal();
        return;
      }
      if (historyModalEl.classList.contains("is-open")) {
        e.preventDefault();
        e.stopPropagation();
        closeHistoryModal();
        return;
      }
      if (isSpeechPlaying()) {
        e.preventDefault();
        e.stopPropagation();
        stopAllSpeech();
      }
    }
  },
  true,
);

/* =========================================================================
 * 初始化与 Tao 宿主握手恢复
 * ========================================================================= */
try {
  const localRaw = localStorage.getItem(LOCAL_FALLBACK_KEY);
  if (localRaw) hydrateState(JSON.parse(localRaw));
} catch {
  // ignore
}

updateProviderLabel();
showIdle();
if (window.parent !== window) document.body.inert = true;
else sourceInputEl.focus();

void (async () => {
  const ctx = await tao.ready();
  isHostConnected = true;
  try {
    const doc = await openDocument(tao.storage, STORAGE_KEY);
    const saved = JSON.parse(doc.value);
    hydrateState(saved);
    const storedConfig = await tao.storage.getJSON(SETTINGS_KEY);
    if (storedConfig) config = { ...config, ...storedConfig };
    // 先确认旧配置已经独立保存，再从草稿中移除。
    else if (saved?.config) await tao.storage.setJSON(SETTINGS_KEY, config);
    contentDocument = doc;
    settingsReady = true;
    if (saved?.config) scheduleSave();
  } catch {
    showToast("存储读取失败，已暂停自动翻译及保存");
  } finally {
    document.body.inert = false;
  }

  const query = extractInitialQueryPayload(ctx.initialQuery);
  if (query) sourceInputEl.value = query;
  updateProviderLabel();
  sourceInputEl.focus();
  if (query && settingsReady) void executeTranslation(true);
  else showIdle();
})();
