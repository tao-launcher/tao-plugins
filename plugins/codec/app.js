import { createWriter, flushOnEscape, openDocument } from "./storage.js";
import { tao } from "./sdk.js";
import {
  ExtraCodecs,
  computeAllHashes,
  decodeBase64ToText,
  decodeJwtToken,
  encodeBase64Text,
  formatByteSize,
  generateNanoId,
  generateUuidV4,
  generateUuidV7,
  resolveInitialRoute,
} from "./crypto-core.js";

const STORAGE_KEY = "codec_state_v1";
const LOCAL_FALLBACK_KEY = "com.tao.codec.fallback_v1";

const TAB_ORDER = ["base64", "hash", "uuid", "url", "jwt"];

const b64PlainEl = document.getElementById("b64-plain");
const b64CodeEl = document.getElementById("b64-code");
const b64PlainMetaEl = document.getElementById("b64-plain-meta");
const b64CodeMetaEl = document.getElementById("b64-code-meta");
const b64UrlSafeEl = document.getElementById("b64-urlsafe");
const b64ImgBarEl = document.getElementById("b64-img-bar");
const b64ImgThumbEl = document.getElementById("b64-img-thumb");
const b64ImgMetaEl = document.getElementById("b64-img-meta");
const b64DropZoneEl = document.getElementById("b64-drop-zone");
const b64FileInput = document.getElementById("b64-file-input");

const hashInputEl = document.getElementById("hash-input");
const hmacKeyEl = document.getElementById("hmac-key");
const hashUpperEl = document.getElementById("hash-uppercase");
const hashInputMetaEl = document.getElementById("hash-input-meta");

const uuidHyphensEl = document.getElementById("uuid-hyphens");
const uuidUpperEl = document.getElementById("uuid-upper");
const uuidCountEl = document.getElementById("uuid-count");
const uuidListEl = document.getElementById("uuid-list");

const codecPlainEl = document.getElementById("codec-plain");
const codecEncodedEl = document.getElementById("codec-encoded");

const jwtInputEl = document.getElementById("jwt-input");
const jwtOutputEl = document.getElementById("jwt-output");
const jwtExpBadgeEl = document.getElementById("jwt-exp-badge");
const toastEl = document.getElementById("toast");

let isHostConnected = false;
let activeTab = "base64";
let b64LastDirection = "encode";
let currentUuidVer = "v4";
let currentCodecMode = "url";
let generatedIds = [];
let lastJwtPayloadJson = "";
let stateDocument;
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

const writer = createWriter(async () => {
  // 只保存用户输入的一侧，不保存 JWT、HMAC 密钥或图片内容。
  const isImage = b64CodeEl.value.startsWith("data:image/");
  const payload = {
    version: 1,
    activeTab,
    b64UrlSafe: b64UrlSafeEl.checked,
    b64LastDirection,
    b64Plain: !isImage && b64LastDirection === "encode" ? b64PlainEl.value : "",
    b64Code: !isImage && b64LastDirection === "decode" ? b64CodeEl.value : "",
    hashUpper: hashUpperEl.checked,
    hashInput: hashInputEl.value,
    uuidVer: currentUuidVer,
    uuidHyphens: uuidHyphensEl.checked,
    uuidUpper: uuidUpperEl.checked,
    uuidCount: Number(uuidCountEl.value) || 10,
    codecMode: currentCodecMode,
    codecPlain: codecPlainEl.value,
  };
  if (isHostConnected) await stateDocument.save(JSON.stringify(payload));
  else localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(payload));
}, () => showToast("编辑内容保存失败"));
flushOnEscape(writer, () => tao.ui.close());

function scheduleSave() {
  if (isHostConnected && !stateDocument) return;
  void writer.schedule();
}

function hydrateState(saved) {
  if (!saved || typeof saved !== "object") return;
  if (TAB_ORDER.includes(saved.activeTab)) {
    activeTab = saved.activeTab;
  }
  b64UrlSafeEl.checked = Boolean(saved.b64UrlSafe);
  if (typeof saved.b64Plain === "string") b64PlainEl.value = saved.b64Plain;
  if (typeof saved.b64Code === "string" && saved.b64Code) {
    b64CodeEl.value = saved.b64Code;
    b64LastDirection = saved.b64LastDirection === "decode" ? "decode" : "encode";
  }

  hashUpperEl.checked = Boolean(saved.hashUpper);
  if (typeof saved.hashInput === "string") hashInputEl.value = saved.hashInput;

  if (["v4", "v7", "nanoid"].includes(saved.uuidVer)) {
    currentUuidVer = saved.uuidVer;
  }
  if (typeof saved.uuidHyphens === "boolean") {
    uuidHyphensEl.checked = saved.uuidHyphens;
  }
  uuidUpperEl.checked = Boolean(saved.uuidUpper);
  if (typeof saved.uuidCount === "number" && saved.uuidCount >= 1) {
    uuidCountEl.value = String(Math.min(100, saved.uuidCount));
  }

  if (["url", "unicode", "hex", "html"].includes(saved.codecMode)) {
    currentCodecMode = saved.codecMode;
  }
  if (typeof saved.codecPlain === "string") {
    codecPlainEl.value = saved.codecPlain;
  }
}

/* =========================================================================
 * 标签页切换与焦点引导
 * ========================================================================= */
function focusActiveTabInput() {
  if (activeTab === "base64") b64PlainEl.focus();
  else if (activeTab === "hash") hashInputEl.focus();
  else if (activeTab === "url") codecPlainEl.focus();
  else if (activeTab === "jwt") jwtInputEl.focus();
}

function switchTab(tabId, persist = true) {
  if (!TAB_ORDER.includes(tabId)) return;
  activeTab = tabId;
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("is-active", panel.dataset.panel === tabId);
  });
  focusActiveTabInput();
  if (persist) scheduleSave();
}

document.getElementById("main-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (btn) switchTab(btn.dataset.tab, true);
});

window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && /^[1-5]$/.test(e.key)) {
    e.preventDefault();
    switchTab(TAB_ORDER[Number(e.key) - 1], true);
  }
});

/* =========================================================================
 * Tab 1: Base64 双向联动 + 图片 DataURL 转换
 * ========================================================================= */
function updateB64Metas() {
  document.getElementById("b64-copy-plain").disabled = !b64PlainEl.value;
  document.getElementById("b64-copy-code").disabled = !b64CodeEl.value;
  b64PlainMetaEl.textContent = formatByteSize(b64PlainEl.value);
  b64CodeMetaEl.textContent = formatByteSize(b64CodeEl.value);
}

function runBase64Encode(persist = true) {
  b64LastDirection = "encode";
  b64CodeEl.classList.remove("is-error");
  b64ImgBarEl.classList.remove("is-visible");
  const raw = b64PlainEl.value;
  b64CodeEl.value = raw ? encodeBase64Text(raw, b64UrlSafeEl.checked) : "";
  updateB64Metas();
  if (persist) scheduleSave();
}

function runBase64Decode(persist = true) {
  b64LastDirection = "decode";
  const code = b64CodeEl.value.trim();
  if (!code) {
    b64PlainEl.value = "";
    b64CodeEl.classList.remove("is-error");
    b64ImgBarEl.classList.remove("is-visible");
    updateB64Metas();
    if (persist) scheduleSave();
    return;
  }
  try {
    const res = decodeBase64ToText(code);
    b64CodeEl.classList.remove("is-error");
    b64PlainEl.value = res.text;
    if (res.isImage) {
      b64ImgThumbEl.src = code;
      b64ImgMetaEl.textContent = `Base64 图片 (${res.mime} · ${(res.byteLength / 1024).toFixed(1)} KB)`;
      b64ImgBarEl.classList.add("is-visible");
    } else {
      b64ImgBarEl.classList.remove("is-visible");
    }
  } catch {
    b64CodeEl.classList.add("is-error");
    b64PlainEl.value = "";
    b64ImgBarEl.classList.remove("is-visible");
    b64ImgThumbEl.removeAttribute("src");
  }
  updateB64Metas();
  if (persist) scheduleSave();
}

function loadImageFileToBase64(file) {
  if (!file || !file.type.startsWith("image/")) {
    showToast("请选择有效的图片文件");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    b64CodeEl.value = String(reader.result || "");
    runBase64Decode(false);
    showToast(`已将 ${file.name} 编码为 Base64 DataURL`);
  };
  reader.readAsDataURL(file);
}

b64PlainEl.addEventListener("input", () => runBase64Encode(true));
b64CodeEl.addEventListener("input", () => runBase64Decode(true));
b64UrlSafeEl.addEventListener("change", () => {
  if (b64LastDirection === "encode") runBase64Encode(true);
  else scheduleSave();
});

document
  .getElementById("b64-btn-encode")
  .addEventListener("click", () => runBase64Encode(true));

document.getElementById("b64-btn-decode").addEventListener("click", () => {
  if (!b64CodeEl.value.trim() && b64PlainEl.value.trim()) {
    b64CodeEl.value = b64PlainEl.value.trim();
  }
  runBase64Decode(true);
});

document.getElementById("b64-btn-swap").addEventListener("click", () => {
  const tmp = b64PlainEl.value;
  b64PlainEl.value = b64CodeEl.value;
  b64CodeEl.value = tmp;
  b64CodeEl.classList.remove("is-error");
  updateB64Metas();
  scheduleSave();
});

document.getElementById("b64-btn-clear").addEventListener("click", () => {
  b64PlainEl.value = "";
  b64CodeEl.value = "";
  b64CodeEl.classList.remove("is-error");
  b64ImgBarEl.classList.remove("is-visible");
  updateB64Metas();
  scheduleSave();
  b64PlainEl.focus();
});

document
  .getElementById("b64-copy-plain")
  .addEventListener("click", () => copyText(b64PlainEl.value, "已复制原文"));
document
  .getElementById("b64-copy-code")
  .addEventListener("click", () => copyText(b64CodeEl.value, "已复制 Base64"));

document
  .getElementById("b64-paste-plain")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    b64PlainEl.value = clip;
    runBase64Encode(true);
  });

document
  .getElementById("b64-paste-code")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    b64CodeEl.value = clip;
    runBase64Decode(true);
  });

document
  .getElementById("b64-btn-img")
  .addEventListener("click", () => b64FileInput.click());

b64FileInput.addEventListener("change", () => {
  const file = b64FileInput.files?.[0];
  if (file) loadImageFileToBase64(file);
  b64FileInput.value = "";
});

b64DropZoneEl.addEventListener("dragover", (e) => {
  e.preventDefault();
  b64DropZoneEl.classList.add("is-dragover");
});
b64DropZoneEl.addEventListener("dragleave", () => {
  b64DropZoneEl.classList.remove("is-dragover");
});
b64DropZoneEl.addEventListener("drop", (e) => {
  e.preventDefault();
  b64DropZoneEl.classList.remove("is-dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) loadImageFileToBase64(file);
});

/* =========================================================================
 * Tab 2: MD5 / SHA-1 / SHA-256 / SHA-512 / HMAC
 * ========================================================================= */
function refreshHashes(persist = true) {
  const text = hashInputEl.value;
  const key = hmacKeyEl.value;
  hashInputMetaEl.textContent = formatByteSize(text);

  const hasContent = text.length > 0 || key.length > 0;
  const res = hasContent ? computeAllHashes(text, key, hashUpperEl.checked) : null;
  const prefix = res?.isHmac ? "HMAC-" : "";

  document.querySelectorAll("#hash-results-list .hash-algo-tag").forEach((tag) => {
    tag.textContent = prefix + tag.dataset.label;
  });

  document.getElementById("out-md5-32").textContent = res ? res.md5_32 : "—";
  document.getElementById("out-md5-16").textContent = res ? res.md5_16 : "—";
  document.getElementById("out-sha1").textContent = res ? res.sha1 : "—";
  document.getElementById("out-sha256").textContent = res ? res.sha256 : "—";
  document.getElementById("out-sha512").textContent = res ? res.sha512 : "—";

  if (persist) scheduleSave();
}

hashInputEl.addEventListener("input", () => refreshHashes(true));
hmacKeyEl.addEventListener("input", () => refreshHashes(false));
hashUpperEl.addEventListener("change", () => refreshHashes(true));

document.getElementById("hash-results-list").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-copy-hash]");
  if (btn) {
    const val = document.getElementById(btn.dataset.copyHash)?.textContent;
    if (val && val !== "—") void copyText(val);
    return;
  }
  const valSpan = e.target.closest(".hash-val");
  if (valSpan && valSpan.textContent !== "—") {
    void copyText(valSpan.textContent);
  }
});

document.getElementById("hash-btn-clear").addEventListener("click", () => {
  hashInputEl.value = "";
  hmacKeyEl.value = "";
  refreshHashes(true);
  hashInputEl.focus();
});

document
  .getElementById("hash-btn-paste")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    hashInputEl.value = clip;
    refreshHashes(true);
  });

/* =========================================================================
 * Tab 3: UUID v4 / UUID v7 / NanoID 生成器
 * ========================================================================= */
function syncUuidVerPills() {
  document.querySelectorAll("[data-uuid-ver]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.uuidVer === currentUuidVer);
  });
}

function renderUuids(persist = true) {
  syncUuidVerPills();
  const count = Math.max(1, Math.min(100, Number(uuidCountEl.value) || 10));
  uuidCountEl.value = String(count);
  const hyphens = uuidHyphensEl.checked;
  const upper = uuidUpperEl.checked;

  generatedIds = [];
  for (let i = 0; i < count; i++) {
    if (currentUuidVer === "v7") {
      generatedIds.push(generateUuidV7(hyphens, upper));
    } else if (currentUuidVer === "nanoid") {
      const id = generateNanoId(21);
      generatedIds.push(upper ? id.toUpperCase() : id);
    } else {
      generatedIds.push(generateUuidV4(hyphens, upper));
    }
  }

  uuidListEl.innerHTML = "";
  generatedIds.forEach((id, idx) => {
    const row = document.createElement("div");
    row.className = "uuid-row";

    const idxSpan = document.createElement("span");
    idxSpan.className = "uuid-idx";
    idxSpan.textContent = `#${idx + 1}`;

    const textSpan = document.createElement("span");
    textSpan.className = "uuid-text";
    textSpan.textContent = id;

    const hintSpan = document.createElement("span");
    hintSpan.className = "uuid-copy-hint";
    hintSpan.textContent = "点击复制";

    row.append(idxSpan, textSpan, hintSpan);
    row.addEventListener("click", () => copyText(id, `已复制 ${id}`));
    uuidListEl.appendChild(row);
  });

  if (persist) scheduleSave();
}

document.getElementById("uuid-version-pills").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-uuid-ver]");
  if (!btn) return;
  currentUuidVer = btn.dataset.uuidVer;
  renderUuids(true);
});

uuidHyphensEl.addEventListener("change", () => renderUuids(true));
uuidUpperEl.addEventListener("change", () => renderUuids(true));
uuidCountEl.addEventListener("change", () => renderUuids(true));
document
  .getElementById("uuid-btn-gen")
  .addEventListener("click", () => renderUuids(false));
document.getElementById("uuid-btn-copy-all").addEventListener("click", () =>
  copyText(generatedIds.join("\n"), `已复制全部 ${generatedIds.length} 条 ID`),
);

/* =========================================================================
 * Tab 4: URL / Unicode / Hex / HTML 实体编解码
 * ========================================================================= */
function syncCodecModePills() {
  document.querySelectorAll("[data-codec-mode]").forEach((btn) => {
    btn.classList.toggle(
      "is-active",
      btn.dataset.codecMode === currentCodecMode,
    );
  });
}

function syncExtraCopy() {
  document.getElementById("codec-copy-plain").disabled = !codecPlainEl.value;
  document.getElementById("codec-copy-encoded").disabled = !codecEncodedEl.value;
}

function runExtraEncode(persist = true) {
  syncCodecModePills();
  codecEncodedEl.title = "";
  codecEncodedEl.classList.remove("is-error");
  try {
    codecEncodedEl.value = codecPlainEl.value
      ? ExtraCodecs[currentCodecMode].encode(codecPlainEl.value)
      : "";
  } catch {
    codecEncodedEl.value = "";
    codecEncodedEl.classList.add("is-error");
  }
  syncExtraCopy();
  if (persist) scheduleSave();
}

function runExtraDecode(persist = true) {
  codecEncodedEl.classList.remove("is-error");
  codecEncodedEl.title = "";
  if (!codecEncodedEl.value) {
    codecPlainEl.value = "";
    syncExtraCopy();
    if (persist) scheduleSave();
    return;
  }
  try {
    codecPlainEl.value = ExtraCodecs[currentCodecMode].decode(
      codecEncodedEl.value,
    );
  } catch (error) {
    codecPlainEl.value = "";
    codecEncodedEl.classList.add("is-error");
    codecEncodedEl.title = error.message;
  }
  syncExtraCopy();
  if (persist) scheduleSave();
}

document.getElementById("codec-mode-pills").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-codec-mode]");
  if (!btn) return;
  currentCodecMode = btn.dataset.codecMode;
  runExtraEncode(true);
});

codecPlainEl.addEventListener("input", () => runExtraEncode(true));
codecEncodedEl.addEventListener("input", () => runExtraDecode(true));
document
  .getElementById("codec-btn-encode")
  .addEventListener("click", () => runExtraEncode(true));
document.getElementById("codec-btn-decode").addEventListener("click", () => {
  if (!codecEncodedEl.value.trim() && codecPlainEl.value.trim()) {
    codecEncodedEl.value = codecPlainEl.value.trim();
  }
  runExtraDecode(true);
});
document.getElementById("codec-btn-clear").addEventListener("click", () => {
  codecPlainEl.value = "";
  codecEncodedEl.value = "";
  codecEncodedEl.title = "";
  codecEncodedEl.classList.remove("is-error");
  syncExtraCopy();
  scheduleSave();
  codecPlainEl.focus();
});

document
  .getElementById("codec-paste-plain")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    codecPlainEl.value = clip;
    runExtraEncode(true);
  });

document
  .getElementById("codec-paste-encoded")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    codecEncodedEl.value = clip;
    runExtraDecode(true);
  });

document
  .getElementById("codec-copy-plain")
  .addEventListener("click", () => copyText(codecPlainEl.value, "已复制原文"));
document
  .getElementById("codec-copy-encoded")
  .addEventListener("click", () =>
    copyText(codecEncodedEl.value, "已复制编码结果"),
  );

/* =========================================================================
 * Tab 5: JWT 离线解码透视
 * ========================================================================= */
function parseJwt() {
  const raw = jwtInputEl.value.trim();
  jwtInputEl.classList.remove("is-error");
  document.getElementById("jwt-copy-json").disabled = true;
  if (!raw) {
    jwtOutputEl.value = "";
    lastJwtPayloadJson = "";
    jwtExpBadgeEl.hidden = true;
    return;
  }

  try {
    const { header, payload } = decodeJwtToken(raw);
    lastJwtPayloadJson = JSON.stringify(payload, null, 2);

    const lines = [
      "// Header",
      JSON.stringify(header, null, 2),
      "",
      "// Payload",
      lastJwtPayloadJson,
    ];

    if (typeof payload.iat === "number") {
      lines.push(
        `\n// iat 签发时间: ${new Date(payload.iat * 1000).toLocaleString("zh-CN")}`,
      );
    }

    jwtExpBadgeEl.hidden = false;
    if (typeof payload.exp === "number") {
      const expMs = payload.exp * 1000;
      const expired = Date.now() >= expMs;
      const expStr = new Date(expMs).toLocaleString("zh-CN");
      lines.push(`// exp 过期时间: ${expStr}`);
      jwtExpBadgeEl.textContent = expired ? "已过期 · 未验证签名" : "已解码 · 未验证签名";
      jwtExpBadgeEl.classList.toggle("is-expired", expired);
    } else {
      jwtExpBadgeEl.textContent = "已解码 · 未验证签名";
      lines.push("// 未设置 exp");
      jwtExpBadgeEl.classList.remove("is-expired");
    }

    jwtOutputEl.value = lines.join("\n");
    document.getElementById("jwt-copy-json").disabled = false;
  } catch (err) {
    jwtInputEl.classList.add("is-error");
    jwtExpBadgeEl.hidden = true;
    lastJwtPayloadJson = "";
    jwtOutputEl.value = `JWT 解码失败：${err instanceof Error ? err.message : String(err)}`;
  }
}

jwtInputEl.addEventListener("input", parseJwt);
document.getElementById("jwt-btn-clear").addEventListener("click", () => {
  jwtInputEl.value = "";
  parseJwt();
  jwtInputEl.focus();
});
document
  .getElementById("jwt-btn-paste")
  .addEventListener("click", async () => {
    const clip = await readClipboardText();
    if (!clip) {
      showToast("剪贴板中没有可用文本");
      return;
    }
    jwtInputEl.value = clip.trim();
    parseJwt();
  });
document
  .getElementById("jwt-copy-json")
  .addEventListener("click", () =>
    copyText(lastJwtPayloadJson, "已复制 Payload JSON"),
  );

/* =========================================================================
 * 初始化与 Tao 宿主状态同步
 * ========================================================================= */
function refreshAllViews() {
  if (b64LastDirection === "decode" && b64CodeEl.value) {
    runBase64Decode(false);
  } else {
    runBase64Encode(false);
  }
  refreshHashes(false);
  renderUuids(false);
  runExtraEncode(false);
  parseJwt();
  switchTab(activeTab, false);
}

try {
  const fallbackRaw = localStorage.getItem(LOCAL_FALLBACK_KEY);
  if (fallbackRaw) {
    const saved = JSON.parse(fallbackRaw);
    hydrateState(saved);
    if (saved && "jwtInput" in saved) {
      delete saved.jwtInput;
      localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(saved));
    }
  }
} catch {
  // ignore
}

refreshAllViews();
if (window.parent !== window) document.body.inert = true;

void (async () => {
  const ctx = await tao.ready();
  isHostConnected = true;

  try {
    const doc = await openDocument(tao.storage, STORAGE_KEY);
    const saved = JSON.parse(doc.value);
    if (saved) hydrateState(saved);
    stateDocument = doc;
    if (saved && "jwtInput" in saved) scheduleSave();
  } catch {
    showToast("无法读取存储，本次编辑不会覆盖原记录");
  } finally {
    document.body.inert = false;
  }

  const route = resolveInitialRoute(ctx.initialQuery);
  if (route) {
    activeTab = route.tab;
    if (route.uuidVer) currentUuidVer = route.uuidVer;
    if (route.codecMode) currentCodecMode = route.codecMode;
    if (route.payload) {
      if (route.tab === "hash") hashInputEl.value = route.payload;
      else if (route.tab === "base64") {
        b64PlainEl.value = route.payload;
        b64LastDirection = "encode";
      } else if (route.tab === "jwt") {
        jwtInputEl.value = route.payload;
      }
    }
  }

  refreshAllViews();
})();
