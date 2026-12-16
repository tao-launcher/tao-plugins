import { createWriter, flushOnEscape, openDocument } from "./storage.js";
import { tao } from "./sdk.js";
import {
  canUseAsInitialFormula,
  evaluatePadRows,
  parseMultilinePaste,
} from "./engine.js";
import { buildPlainTextSummary, renderPadToDataUrl } from "./exporter.js";

const STORAGE_KEY = "calc_pad_state_v1";
const LOCAL_FALLBACK_KEY = "com.tao.calc-pad.fallback_v1";
const VALID_THEMES = new Set([
  "classic-dark",
  "tao-glass",
  "warm-paper",
  "clean-light",
]);

const DROPLET_NOTE_SVG = `
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2C7.8 2 4.5 5.3 4.5 9.4c0 5.1 6.4 11.7 6.8 12.1.4.4 1 .4 1.4 0 .4-.4 6.8-7 6.8-12.1C19.5 5.3 16.2 2 12 2Zm-1.7 10.6l-.8.2.2-.8 3.2-3.2.6.6-3.2 3.2Zm4-3.4l-.6-.6.5-.5c.2-.2.5-.2.6 0 .2.2.2.5 0 .6l-.5.5Z" opacity="0.88"/>
  </svg>
`;

const appEl = document.getElementById("calc-app");
const rowsListEl = document.getElementById("rows-list");
const rowsBlankTailEl = document.getElementById("rows-blank-tail");
const padListEl = document.getElementById("pad-list");
const btnThemeEl = document.getElementById("btn-theme");
const themePopoverEl = document.getElementById("theme-popover");
const btnLockEl = document.getElementById("btn-lock");
const iconLockSvgEl = document.getElementById("icon-lock-svg");
const btnDeleteEl = document.getElementById("btn-delete");
const btnRenameEl = document.getElementById("btn-rename");
const btnExportEl = document.getElementById("btn-export");
const btnNewPadEl = document.getElementById("btn-new-pad");
const toastBannerEl = document.getElementById("toast-banner");
const toastTextEl = document.getElementById("toast-text");
const toastActionEl = document.getElementById("toast-action");
const exportModalEl = document.getElementById("export-modal");
const exportPreviewImgEl = document.getElementById("export-preview-img");
const exportModalTitleEl = document.getElementById("export-modal-title");

let isHostConnected = false;
let hostTheme =
  document.documentElement.dataset.theme === "light" ? "light" : "dark";
let activeRowId = null;
let editingNoteRowId = null;
let renamingPadId = null;
let lastDeletedBackup = null;
let currentExportDataUrl = "";
let padDocument;
let temporaryChanges = false;
const saveWarning = document.getElementById("save-warning");
let toastTimer = null;

function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

function formatTimestamp(date = new Date()) {
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(
    date.getDate(),
  )} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function createFreshPad(initialExpr = "") {
  const firstRow = { id: uid("r"), expr: initialExpr, note: "" };
  const rows = initialExpr
    ? [firstRow, { id: uid("r"), expr: "", note: "" }]
    : [firstRow];
  return {
    id: uid("pad"),
    title: formatTimestamp(),
    locked: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    rows,
  };
}

function createInitialState() {
  const pad = createFreshPad();
  return {
    version: 1,
    theme: "classic-dark",
    activePadId: pad.id,
    pads: [pad],
  };
}

function sanitizeState(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.pads)) {
    return null;
  }
  const pads = raw.pads
    .filter((p) => p && typeof p === "object")
    .map((p) => {
      const rows = Array.isArray(p.rows)
        ? p.rows
            .filter((r) => r && typeof r === "object")
            .map((r) => ({
              id: typeof r.id === "string" && r.id ? r.id : uid("r"),
              expr: typeof r.expr === "string" ? r.expr : "",
              note: typeof r.note === "string" ? r.note : "",
            }))
        : [];
      return {
        id: typeof p.id === "string" && p.id ? p.id : uid("pad"),
        title:
          typeof p.title === "string" && p.title.trim()
            ? p.title.trim()
            : formatTimestamp(),
        locked: Boolean(p.locked),
        createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
        updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : Date.now(),
        rows: rows.length > 0 ? rows : [{ id: uid("r"), expr: "", note: "" }],
      };
    });

  if (pads.length === 0) return null;

  const theme = VALID_THEMES.has(raw.theme) ? raw.theme : "classic-dark";
  const activePadId = pads.some((p) => p.id === raw.activePadId)
    ? raw.activePadId
    : pads[0].id;

  return {
    version: 1,
    theme,
    activePadId,
    pads,
  };
}

function loadFallbackLocalState() {
  try {
    const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
    if (!raw) return null;
    return sanitizeState(JSON.parse(raw));
  } catch {
    return null;
  }
}

let state = loadFallbackLocalState() || createInitialState();

function getActivePad() {
  return state.pads.find((p) => p.id === state.activePadId) || state.pads[0];
}

function syncEscapeGuard() {
  const hasOverlayOrSubEdit =
    exportModalEl.classList.contains("is-open") ||
    themePopoverEl.classList.contains("is-open") ||
    renamingPadId !== null ||
    editingNoteRowId !== null;
  tao.ui.setEscapeAutoClose(!hasOverlayOrSubEdit);
}

function scheduleEscapeGuardRefresh() {
  setTimeout(syncEscapeGuard, 0);
}

function warnUnsaved(message) {
  saveWarning.textContent = message;
  saveWarning.hidden = false;
}

const writer = createWriter(async () => {
  const snapshot = JSON.stringify(state);
  if (isHostConnected) {
    await padDocument.save(snapshot);
  } else {
    localStorage.setItem(LOCAL_FALLBACK_KEY, snapshot);
  }
  saveWarning.hidden = true;
}, () => warnUnsaved("稿纸未保存，点击重试"));

function scheduleSave() {
  if (isHostConnected && !padDocument) {
    temporaryChanges = true;
    warnUnsaved("临时稿纸未保存，点击重读并合并");
    return;
  }
  void writer.schedule();
}

async function loadPads() {
  appEl.inert = true;
  try {
    const doc = await openDocument(tao.storage, STORAGE_KEY);
    const raw = doc.value === null ? null : JSON.parse(doc.value);
    const saved = sanitizeState(raw);
    if (doc.value !== null && (!saved || raw.pads.some(pad =>
      !Array.isArray(pad?.rows) || pad.rows.some(row => typeof row?.expr !== "string")
    ))) {
      throw new Error("稿纸数据异常");
    }
    if (saved) {
      if (temporaryChanges) state.pads.push(...saved.pads);
      else state = saved;
    }
    padDocument = doc;
    saveWarning.hidden = true;
    if (temporaryChanges) {
      temporaryChanges = false;
      scheduleSave();
    }
  } catch {
    warnUnsaved("读取失败，当前为临时稿纸，点击重试");
  } finally {
    appEl.inert = false;
  }
}

saveWarning.addEventListener("click", async () => {
  if (isHostConnected && !padDocument) {
    await loadPads();
    activeRowId = getActivePad().rows.at(-1).id;
    renderAll(true);
  } else {
    void writer.flush();
  }
});

function showToast(message, actionLabel = null, onAction = null, duration = 2200) {
  clearTimeout(toastTimer);
  toastTextEl.textContent = message;
  if (actionLabel && typeof onAction === "function") {
    toastActionEl.textContent = actionLabel;
    toastActionEl.hidden = false;
    toastActionEl.onclick = () => {
      toastBannerEl.classList.remove("is-visible");
      onAction();
    };
  } else {
    toastActionEl.hidden = true;
    toastActionEl.onclick = null;
  }
  toastBannerEl.classList.add("is-visible");
  toastTimer = setTimeout(() => {
    toastBannerEl.classList.remove("is-visible");
  }, duration);
}

async function copyText(text, message) {
  try {
    if (isHostConnected) {
      await tao.clipboard.writeText(text);
    } else {
      await navigator.clipboard.writeText(text);
    }
    showToast(message || `已复制 ${text}`);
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

function insertParsedLinesIntoPad(parsedLines, insertAtIndex = null) {
  const pad = getActivePad();
  if (!pad || pad.locked || !parsedLines || parsedLines.length === 0) {
    return false;
  }

  const newRows = parsedLines.map((item) => ({
    id: uid("r"),
    expr: item.expr,
    note: item.note,
  }));

  const targetIndex =
    typeof insertAtIndex === "number" && insertAtIndex >= 0
      ? insertAtIndex
      : pad.rows.length - 1;
  const currentRow = pad.rows[targetIndex];
  const replaceCurrent =
    currentRow && !currentRow.expr.trim() && !(currentRow.note || "").trim();

  pad.rows.splice(targetIndex + (replaceCurrent ? 0 : 1), replaceCurrent ? 1 : 0, ...newRows);
  pad.updatedAt = Date.now();
  activeRowId = newRows[newRows.length - 1].id;
  scheduleSave();
  renderRows({ rowId: activeRowId, field: "expr", caret: "end" });
  showToast(`已批量导入 ${newRows.length} 行算式`);
  return true;
}

function applyPaperThemeUI() {
  const paperTheme = VALID_THEMES.has(state.theme)
    ? state.theme
    : "classic-dark";
  appEl.dataset.paperTheme = paperTheme;
  themePopoverEl.querySelectorAll("[data-theme-pick]").forEach((btn) => {
    btn.classList.toggle("is-selected", btn.dataset.themePick === paperTheme);
  });
}

function updateToolbarLockUI(pad) {
  const locked = Boolean(pad?.locked);
  btnLockEl.classList.toggle("is-locked", locked);
  btnLockEl.title = locked
    ? "当前稿纸已锁定（点击解锁 ⌘L）"
    : "锁定当前稿纸（防止误改误删 ⌘L）";
  if (locked) {
    iconLockSvgEl.innerHTML = `
      <rect x="5" y="11" width="14" height="10" rx="2"/>
      <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
      <circle cx="12" cy="16" r="1.2" fill="currentColor"/>
    `;
  } else {
    iconLockSvgEl.innerHTML = `
      <rect x="5" y="11" width="14" height="10" rx="2"/>
      <path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>
      <circle cx="12" cy="16" r="1.2" fill="currentColor"/>
    `;
  }
}

function renderSidebar() {
  padListEl.innerHTML = "";
  for (const pad of state.pads) {
    const item = document.createElement("div");
    item.className =
      "pad-item" + (pad.id === state.activePadId ? " is-active" : "");

    if (renamingPadId === pad.id) {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "pad-rename-input";
      input.value = pad.title;
      input.maxLength = 36;

      let finished = false;
      const finishRename = (save) => {
        if (finished) return;
        finished = true;
        if (save) {
          const next = input.value.trim();
          if (next) {
            pad.title = next;
            pad.updatedAt = Date.now();
          }
          scheduleSave();
        }
        renamingPadId = null;
        scheduleEscapeGuardRefresh();
        renderSidebar();
      };

      input.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          finishRename(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finishRename(false);
        }
      });
      input.addEventListener("blur", () => finishRename(true));

      item.appendChild(input);
      padListEl.appendChild(item);
      syncEscapeGuard();
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
      continue;
    }

    const titleSpan = document.createElement("span");
    titleSpan.className = "pad-title-text";
    titleSpan.textContent = pad.title;
    item.appendChild(titleSpan);

    if (pad.locked) {
      const lockBadge = document.createElement("span");
      lockBadge.className = "pad-lock-mini";
      lockBadge.title = "已锁定";
      lockBadge.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
      item.appendChild(lockBadge);
    }

    item.addEventListener("click", () => {
      if (state.activePadId !== pad.id) {
        state.activePadId = pad.id;
        const activePad = getActivePad();
        activeRowId = activePad.rows[activePad.rows.length - 1]?.id || null;
        editingNoteRowId = null;
        syncEscapeGuard();
        scheduleSave();
        renderAll(true);
      }
    });

    item.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      state.activePadId = pad.id;
      renamingPadId = pad.id;
      syncEscapeGuard();
      renderSidebar();
    });

    padListEl.appendChild(item);
  }
}

function refreshEvaluationsOnly() {
  const pad = getActivePad();
  if (!pad) return;
  const results = evaluatePadRows(pad.rows);
  const rowEls = rowsListEl.querySelectorAll(".calc-row");

  pad.rows.forEach((row, idx) => {
    const rowEl = rowEls[idx];
    if (!rowEl) return;
    const res = results[idx];
    const zoneEl = rowEl.querySelector(".result-zone");
    const valEl = rowEl.querySelector(".result-value, .result-error-hint");

    rowEl.classList.toggle("has-note", Boolean((row.note || "").trim()));

    if (res.status === "ok") {
      zoneEl.classList.add("has-value");
      zoneEl.dataset.raw = res.rawText;
      zoneEl.dataset.formatted = res.formatted;
      zoneEl.title = `点击复制 ${res.rawText}（Shift+点击复制 ${res.formatted}）`;
      valEl.textContent = res.formatted;
      valEl.className = "result-value";
    } else {
      zoneEl.classList.remove("has-value");
      delete zoneEl.dataset.raw;
      delete zoneEl.dataset.formatted;
      zoneEl.title = res.status === "error" ? res.message : "";
      if (
        res.status === "error" &&
        (res.code === "DIV_ZERO" || res.code === "REF")
      ) {
        valEl.textContent = res.message;
        valEl.className = "result-error-hint";
      } else {
        valEl.textContent = "";
        valEl.className = "result-value";
      }
    }
  });
}

function renderRows(focusTarget = null) {
  const pad = getActivePad();
  if (!pad) return;
  if (!Array.isArray(pad.rows) || pad.rows.length === 0) {
    pad.rows = [{ id: uid("r"), expr: "", note: "" }];
  }
  if (!activeRowId || !pad.rows.some((r) => r.id === activeRowId)) {
    activeRowId = pad.rows[pad.rows.length - 1].id;
  }

  updateToolbarLockUI(pad);
  rowsListEl.innerHTML = "";

  pad.rows.forEach((row, idx) => {
    const rowEl = document.createElement("div");
    const isActive = row.id === activeRowId;
    const hasNote = Boolean((row.note || "").trim());
    const isEditingNote = editingNoteRowId === row.id;

    rowEl.className = [
      "calc-row",
      isActive ? "is-active" : "",
      hasNote ? "has-note" : "",
      isEditingNote ? "is-editing-note" : "",
    ]
      .filter(Boolean)
      .join(" ");
    rowEl.dataset.rowId = row.id;

    const topEl = document.createElement("div");
    topEl.className = "row-top";

    const badgeEl = document.createElement("span");
    badgeEl.className = "row-index-badge";
    badgeEl.textContent = `#${idx + 1}`;
    badgeEl.title = `可在下方算式中通过 #${idx + 1} 引用该行结果`;

    const exprInput = document.createElement("input");
    exprInput.type = "text";
    exprInput.className = "expr-input";
    exprInput.value = row.expr;
    exprInput.placeholder =
      isActive || pad.rows.length === 1 ? "计算公式" : "";
    exprInput.spellcheck = false;
    exprInput.autocomplete = "off";
    exprInput.readOnly = Boolean(pad.locked);

    exprInput.addEventListener("focus", () => {
      if (activeRowId !== row.id) {
        activeRowId = row.id;
        rowsListEl.querySelectorAll(".calc-row").forEach((el) => {
          const match = el.dataset.rowId === row.id;
          el.classList.toggle("is-active", match);
          const inp = el.querySelector(".expr-input");
          if (inp) {
            inp.placeholder =
              match || pad.rows.length === 1 ? "计算公式" : "";
          }
        });
      }
    });

    exprInput.addEventListener("input", () => {
      row.expr = exprInput.value;
      pad.updatedAt = Date.now();
      scheduleSave();
      refreshEvaluationsOnly();
    });

    // 支持直接粘贴多行账目自动拆行
    exprInput.addEventListener("paste", (e) => {
      if (pad.locked) return;
      const clip = e.clipboardData?.getData("text/plain") || "";
      const parsed = parseMultilinePaste(clip);
      if (parsed) {
        e.preventDefault();
        const curIndex = pad.rows.findIndex((r) => r.id === row.id);
        insertParsedLinesIntoPad(parsed, curIndex);
      }
    });

    exprInput.addEventListener("keydown", (e) => {
      if (e.isComposing) return;

      // Cmd/Ctrl + Enter 快速复制当前行结果
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        const zone = rowEl.querySelector(".result-zone");
        const raw = zone?.dataset.raw;
        const formatted = zone?.dataset.formatted;
        if (raw) {
          const out = e.shiftKey ? formatted : raw;
          void copyText(out, `已复制结果 ${out}`);
        }
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        if (pad.locked) return;
        const curIndex = pad.rows.findIndex((r) => r.id === row.id);
        if (curIndex < pad.rows.length - 1) {
          activeRowId = pad.rows[curIndex + 1].id;
          renderRows({ rowId: activeRowId, field: "expr", caret: "end" });
        } else {
          const newRow = { id: uid("r"), expr: "", note: "" };
          pad.rows.push(newRow);
          pad.updatedAt = Date.now();
          activeRowId = newRow.id;
          scheduleSave();
          renderRows({ rowId: newRow.id, field: "expr" });
        }
        return;
      }

      if (
        e.key === "Backspace" &&
        exprInput.value === "" &&
        !(row.note || "").trim() &&
        pad.rows.length > 1 &&
        !pad.locked
      ) {
        e.preventDefault();
        const curIndex = pad.rows.findIndex((r) => r.id === row.id);
        pad.rows.splice(curIndex, 1);
        pad.updatedAt = Date.now();
        const prevRow = pad.rows[Math.max(0, curIndex - 1)];
        activeRowId = prevRow.id;
        scheduleSave();
        renderRows({ rowId: prevRow.id, field: "expr", caret: "end" });
        return;
      }

      if (e.key === "ArrowUp") {
        const curIndex = pad.rows.findIndex((r) => r.id === row.id);
        if (curIndex > 0) {
          e.preventDefault();
          activeRowId = pad.rows[curIndex - 1].id;
          renderRows({ rowId: activeRowId, field: "expr", caret: "end" });
        }
        return;
      }

      if (e.key === "ArrowDown") {
        const curIndex = pad.rows.findIndex((r) => r.id === row.id);
        if (curIndex < pad.rows.length - 1) {
          e.preventDefault();
          activeRowId = pad.rows[curIndex + 1].id;
          renderRows({ rowId: activeRowId, field: "expr", caret: "end" });
        }
        return;
      }

      if (e.key === "Tab" && !e.shiftKey) {
        e.preventDefault();
        editingNoteRowId = row.id;
        syncEscapeGuard();
        renderRows({ rowId: row.id, field: "note", caret: "end" });
      }
    });

    topEl.appendChild(badgeEl);
    topEl.appendChild(exprInput);

    const bottomEl = document.createElement("div");
    bottomEl.className = "row-bottom";

    const noteZone = document.createElement("div");
    noteZone.className = "note-zone";

    const noteBtn = document.createElement("button");
    noteBtn.type = "button";
    noteBtn.className = "note-trigger";
    noteBtn.title = "添加备注 / 变量名（Tab 键快速切换）";
    noteBtn.innerHTML = DROPLET_NOTE_SVG;
    noteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pad.locked) {
        showToast("当前稿纸已锁定，解锁后可编辑备注");
        return;
      }
      activeRowId = row.id;
      editingNoteRowId = row.id;
      syncEscapeGuard();
      renderRows({ rowId: row.id, field: "note", caret: "end" });
    });

    const notePill = document.createElement("div");
    notePill.className = "note-pill";

    const noteInput = document.createElement("input");
    noteInput.type = "text";
    noteInput.className = "note-input";
    noteInput.value = row.note || "";
    noteInput.placeholder = "备注 / 变量名";
    noteInput.maxLength = 24;
    noteInput.readOnly = Boolean(pad.locked);

    noteInput.addEventListener("focus", () => {
      activeRowId = row.id;
      editingNoteRowId = row.id;
      rowEl.classList.add("is-editing-note");
      syncEscapeGuard();
    });

    noteInput.addEventListener("input", () => {
      row.note = noteInput.value;
      pad.updatedAt = Date.now();
      scheduleSave();
      refreshEvaluationsOnly();
    });

    noteInput.addEventListener("blur", () => {
      if (editingNoteRowId === row.id) editingNoteRowId = null;
      rowEl.classList.remove("is-editing-note");
      rowEl.classList.toggle("has-note", Boolean((row.note || "").trim()));
      scheduleEscapeGuardRefresh();
    });

    noteInput.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter" || e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        editingNoteRowId = null;
        scheduleEscapeGuardRefresh();
        renderRows({ rowId: row.id, field: "expr", caret: "end" });
      }
    });

    notePill.appendChild(noteInput);
    noteZone.appendChild(noteBtn);
    noteZone.appendChild(notePill);

    const resultZone = document.createElement("div");
    resultZone.className = "result-zone";

    const eqSpan = document.createElement("span");
    eqSpan.className = "eq-symbol";
    eqSpan.textContent = "=";

    const valSpan = document.createElement("span");
    valSpan.className = "result-value";

    resultZone.appendChild(eqSpan);
    resultZone.appendChild(valSpan);

    resultZone.addEventListener("click", (e) => {
      e.stopPropagation();
      const raw = resultZone.dataset.raw;
      const formatted = resultZone.dataset.formatted;
      if (!raw) return;
      const toCopy = e.shiftKey ? formatted : raw;
      void copyText(toCopy, `已复制结果 ${toCopy}`);
    });

    bottomEl.appendChild(noteZone);
    bottomEl.appendChild(resultZone);

    rowEl.appendChild(topEl);
    rowEl.appendChild(bottomEl);

    rowEl.addEventListener("mousedown", (e) => {
      if (
        e.target === exprInput ||
        e.target === noteInput ||
        noteBtn.contains(e.target) ||
        resultZone.contains(e.target)
      ) {
        return;
      }
      requestAnimationFrame(() => exprInput.focus());
    });

    rowsListEl.appendChild(rowEl);
  });

  refreshEvaluationsOnly();

  if (focusTarget) {
    const targetRowEl = rowsListEl.querySelector(
      `[data-row-id="${focusTarget.rowId}"]`,
    );
    if (targetRowEl) {
      const selector =
        focusTarget.field === "note" ? ".note-input" : ".expr-input";
      const input = targetRowEl.querySelector(selector);
      if (input) {
        input.focus();
        if (focusTarget.caret === "end") {
          const len = input.value.length;
          input.setSelectionRange(len, len);
        }
        targetRowEl.scrollIntoView({ block: "nearest" });
      }
    }
  }
}

function renderAll(autoFocusActiveRow = false) {
  applyPaperThemeUI();
  renderSidebar();
  const pad = getActivePad();
  const target =
    autoFocusActiveRow && pad
      ? {
          rowId: activeRowId || pad.rows[pad.rows.length - 1]?.id,
          field: "expr",
          caret: "end",
        }
      : null;
  renderRows(target);
}

function createNewScratchpad(initialExpr = "") {
  const newPad = createFreshPad(initialExpr);
  state.pads.unshift(newPad);
  state.activePadId = newPad.id;
  activeRowId = newPad.rows[newPad.rows.length - 1].id;
  editingNoteRowId = null;
  renamingPadId = null;
  syncEscapeGuard();
  scheduleSave();
  renderAll(true);
  padListEl.scrollTop = 0;
}

function toggleLockActivePad() {
  const pad = getActivePad();
  if (!pad) return;
  pad.locked = !pad.locked;
  pad.updatedAt = Date.now();
  scheduleSave();
  renderAll(false);
  showToast(pad.locked ? "稿纸已锁定（只读保护）" : "稿纸已解锁");
}

/* =========================================================================
 * 事件绑定
 * ========================================================================= */
rowsBlankTailEl.addEventListener("click", () => {
  const pad = getActivePad();
  if (!pad) return;
  const lastRow = pad.rows[pad.rows.length - 1];
  if (!lastRow || lastRow.expr.trim() === "" || pad.locked) {
    activeRowId = lastRow.id;
    renderRows({ rowId: lastRow.id, field: "expr", caret: "end" });
  } else {
    const newRow = { id: uid("r"), expr: "", note: "" };
    pad.rows.push(newRow);
    pad.updatedAt = Date.now();
    activeRowId = newRow.id;
    scheduleSave();
    renderRows({ rowId: newRow.id, field: "expr" });
  }
});

btnThemeEl.addEventListener("click", (e) => {
  e.stopPropagation();
  themePopoverEl.classList.toggle("is-open");
  syncEscapeGuard();
});

themePopoverEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-theme-pick]");
  if (!btn) return;
  state.theme = btn.dataset.themePick;
  themePopoverEl.classList.remove("is-open");
  syncEscapeGuard();
  scheduleSave();
  applyPaperThemeUI();
});

document.addEventListener("click", (e) => {
  if (
    themePopoverEl.classList.contains("is-open") &&
    !themePopoverEl.contains(e.target) &&
    !btnThemeEl.contains(e.target)
  ) {
    themePopoverEl.classList.remove("is-open");
    syncEscapeGuard();
  }
});

btnLockEl.addEventListener("click", toggleLockActivePad);

btnDeleteEl.addEventListener("click", () => {
  const pad = getActivePad();
  if (!pad) return;
  if (pad.locked) {
    showToast("当前稿纸已锁定，请先解锁后再删除");
    return;
  }

  const idx = state.pads.findIndex((p) => p.id === pad.id);
  lastDeletedBackup = { pad: JSON.parse(JSON.stringify(pad)), index: idx };

  state.pads.splice(idx, 1);
  if (state.pads.length === 0) {
    state.pads.push(createFreshPad());
  }
  const nextPad = state.pads[Math.min(idx, state.pads.length - 1)];
  state.activePadId = nextPad.id;
  activeRowId = nextPad.rows[nextPad.rows.length - 1]?.id || null;
  scheduleSave();
  renderAll(true);

  showToast(
    `已删除「${pad.title}」`,
    "撤销",
    () => {
      if (!lastDeletedBackup) return;
      const restoreIdx = Math.min(lastDeletedBackup.index, state.pads.length);
      state.pads.splice(restoreIdx, 0, lastDeletedBackup.pad);
      state.activePadId = lastDeletedBackup.pad.id;
      activeRowId =
        lastDeletedBackup.pad.rows[lastDeletedBackup.pad.rows.length - 1]?.id ||
        null;
      lastDeletedBackup = null;
      scheduleSave();
      renderAll(true);
      showToast("已恢复稿纸");
    },
    4500,
  );
});

btnRenameEl.addEventListener("click", () => {
  const pad = getActivePad();
  if (!pad) return;
  renamingPadId = pad.id;
  syncEscapeGuard();
  renderSidebar();
});

btnNewPadEl.addEventListener("click", () => createNewScratchpad());

function closeExportModal() {
  exportModalEl.classList.remove("is-open");
  scheduleEscapeGuardRefresh();
}

btnExportEl.addEventListener("click", () => {
  const pad = getActivePad();
  if (!pad) return;
  try {
    currentExportDataUrl = renderPadToDataUrl(pad, state.theme, hostTheme);
  } catch {
    currentExportDataUrl = "";
  }
  const hasImage = currentExportDataUrl.startsWith("data:image/png");
  exportPreviewImgEl.hidden = !hasImage;
  document.getElementById("btn-download-png").hidden = !hasImage;
  document.querySelector(".export-tip").textContent = !hasImage
    ? "图片过大，请复制纯文本账单"
    : isHostConnected ? "拖动预览图保存 PNG" : "可拖动预览图或下载 PNG";
  exportPreviewImgEl.src = currentExportDataUrl;
  exportModalTitleEl.textContent = `导出预览 — ${pad.title}`;
  exportModalEl.classList.add("is-open");
  syncEscapeGuard();
});

document
  .getElementById("btn-export-close")
  .addEventListener("click", closeExportModal);

exportModalEl.addEventListener("click", (e) => {
  if (e.target === exportModalEl) closeExportModal();
});

document.getElementById("btn-copy-text").addEventListener("click", () => {
  const pad = getActivePad();
  if (!pad) return;
  void copyText(buildPlainTextSummary(pad), "已复制纯文本计算清单");
});

document.getElementById("btn-download-png").addEventListener("click", () => {
  const pad = getActivePad();
  if (!pad || !currentExportDataUrl) return;
  if (isHostConnected) {
    if (currentExportDataUrl.length > 1_000_000) {
      showToast("图片超过剪贴板上限，请拖动预览图保存");
      return;
    }
    void copyText(currentExportDataUrl, "已复制 PNG 数据地址");
    return;
  }
  const a = document.createElement("a");
  const safeName = pad.title.replace(/[\\/:*?"<>|\s]+/g, "-");
  a.href = currentExportDataUrl;
  a.download = `计算稿纸-${safeName}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();

});

// 捕获阶段优先处理子浮层 Escape 与全局快捷键，避免误触发宿主窗口关闭
document.addEventListener(
  "keydown",
  (e) => {
    if (e.isComposing) return;

    if (e.key === "Escape") {
      if (exportModalEl.classList.contains("is-open")) {
        e.preventDefault();
        e.stopPropagation();
        closeExportModal();
        return;
      }
      if (themePopoverEl.classList.contains("is-open")) {
        e.preventDefault();
        e.stopPropagation();
        themePopoverEl.classList.remove("is-open");
        scheduleEscapeGuardRefresh();
        return;
      }
    }

    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      createNewScratchpad();
      return;
    }

    if (mod && !e.shiftKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      toggleLockActivePad();
      return;
    }

    // Cmd/Ctrl + Shift + V 任意位置批量导入剪贴板多行账单
    if (mod && e.shiftKey && e.key.toLowerCase() === "v") {
      e.preventDefault();
      void (async () => {
        const pad = getActivePad();
        if (pad?.locked) {
          showToast("当前稿纸已锁定，请先解锁");
          return;
        }
        const clip = await readClipboardText();
        if (!clip || !clip.trim()) {
          showToast("剪贴板中没有可用文本");
          return;
        }
        const parsed = parseMultilinePaste(clip) || [
          { expr: clip.trim(), note: "" },
        ];
        insertParsedLinesIntoPad(parsed);
      })();
    }
  },
  true,
);

/* =========================================================================
 * 初始化渲染与 Tao 宿主握手恢复
 * ========================================================================= */
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && temporaryChanges && !event.defaultPrevented && !event.isComposing) {
    event.preventDefault();
    showToast("临时稿纸尚未保存，请先重试或导出");
  }
});
flushOnEscape(writer, () => tao.ui.close());
if (window.parent !== window) appEl.inert = true;
renderAll(true);

tao.onThemeChange((nextTheme) => {
  hostTheme = nextTheme === "light" ? "light" : "dark";
});

void (async () => {
  const ctx = await tao.ready();
  isHostConnected = true;
  hostTheme = ctx.theme === "light" ? "light" : "dark";

  document.getElementById("btn-download-png").textContent = "复制 PNG 数据地址";
  await loadPads();

  // 若用户从 Tao 搜索框携带有效算式唤醒，自动填入并求值
  if (canUseAsInitialFormula(ctx.initialQuery)) {
    const formula = ctx.initialQuery.trim();
    const pad = getActivePad();
    if (!pad || pad.locked) {
      createNewScratchpad(formula);
      return;
    }
    const emptyRow = pad.rows.find(
      (r) => !r.expr.trim() && !(r.note || "").trim(),
    );
    if (emptyRow) {
      emptyRow.expr = formula;
      const idx = pad.rows.indexOf(emptyRow);
      if (idx === pad.rows.length - 1) {
        const nextRow = { id: uid("r"), expr: "", note: "" };
        pad.rows.push(nextRow);
        activeRowId = nextRow.id;
      } else {
        activeRowId = emptyRow.id;
      }
    } else {
      const calcRow = { id: uid("r"), expr: formula, note: "" };
      const nextRow = { id: uid("r"), expr: "", note: "" };
      pad.rows.push(calcRow, nextRow);
      activeRowId = nextRow.id;
    }
    pad.updatedAt = Date.now();
    scheduleSave();
  } else {
    const pad = getActivePad();
    activeRowId = pad?.rows[pad.rows.length - 1]?.id || null;
  }

  renderAll(true);
})();
