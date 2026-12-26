import { tao } from "./sdk.js";
import {
  DEFAULT_PINNED_IDS,
  TOPICS,
  compactCachePayload,
  createHttpClient,
  dedupeAndSortArticles,
  fetchBoardArticles,
  parseInitialNewsQuery,
  translateArticleToZh,
} from "./feeds.mjs";

const PREFS_KEY = "news_prefs_v1";
const CACHE_KEY = "news_cache_v1";
const SAVED_KEY = "news_saved_v1";
const LOCAL_PREFIX = "com.tao.news-flash.";

const STALE_TTL_MS = 90_000;
const AUTO_POLL_MS = 120_000;
const MAX_SAVED_ITEMS = 60;
const MAX_READ_IDS = 400;

// DOM Elements
const boardNavEl = document.getElementById("board-nav");
const btnOpenPicker = document.getElementById("btn-open-picker");
const searchInput = document.getElementById("search-input");
const searchClear = document.getElementById("search-clear");
const btnSaved = document.getElementById("btn-saved");
const btnRefresh = document.getElementById("btn-refresh");
const refreshSvg = document.getElementById("refresh-svg");
const filterNoticeEl = document.getElementById("filter-notice");
const newsListEl = document.getElementById("news-list");
const detailPaneEl = document.getElementById("detail-pane");
const boardModalEl = document.getElementById("board-modal");
const btnCloseModal = document.getElementById("btn-close-modal");
const activeChipsEl = document.getElementById("active-chips");
const topicsGridEl = document.getElementById("topics-grid");
const customFormLabel = document.getElementById("custom-form-label");
const btnCancelEdit = document.getElementById("btn-cancel-edit");
const customNameInput = document.getElementById("custom-name");
const customRuleInput = document.getElementById("custom-rule");
const btnAddCustom = document.getElementById("btn-add-custom");
const liveDotEl = document.getElementById("live-dot");
const syncStatusEl = document.getElementById("sync-status");
const toastEl = document.getElementById("toast");

let isHostConnected = false;
const httpText = createHttpClient(tao, () => isHostConnected);

const state = {
  pinnedIds: [...DEFAULT_PINNED_IDS],
  customBoards: [],
  editingCustomId: null,
  activeBoard: "ALL",
  query: "",
  onlySaved: false,
  selectedId: "",
  readIds: new Set(),
  savedMap: new Map(), // id -> compact article object
  translatedOpenIds: new Set(),
  translatingId: "",
  articlesByBoard: {}, // boardId -> Article[]
  boardMeta: new Map(), // boardId -> { loading, error, fetchedAt }
  lastSyncAt: 0,
  syncingCount: 0,
};

let toastTimer = null;
let savePrefsTimer = null;
let saveCacheTimer = null;
let suppressNavClick = false;

/* =========================================================================
 * 1. Utilities, Persistence & Host Bridge Helpers
 * ========================================================================= */
function esc(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function markQuery(text) {
  const safe = esc(text);
  const q = state.query.trim();
  if (!q) return safe;
  const pattern = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return safe.replace(new RegExp(`(${pattern})`, "gi"), "<mark>$1</mark>");
}

function relTime(ts) {
  if (!ts) return "";
  const diffMin = Math.floor(Math.max(0, Date.now() - ts) / 60_000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}小时前`;
  return `${Math.floor(hrs / 24)}天前`;
}

function clockTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function showToast(msg) {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.classList.add("is-show");
  toastTimer = setTimeout(() => toastEl.classList.remove("is-show"), 1700);
}

async function copyText(text, okMsg = "已复制到剪贴板") {
  if (!text) return;
  try {
    if (isHostConnected) {
      await tao.clipboard.writeText(text);
    } else {
      await navigator.clipboard.writeText(text);
    }
    showToast(okMsg);
  } catch {
    showToast("复制失败，请检查剪贴板权限");
  }
}

async function openExternalUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return;
  try {
    if (isHostConnected) {
      await tao.openExternal(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function syncEscapeAutoClose() {
  const modalOpen = !boardModalEl.hidden;
  const inSearch = document.activeElement === searchInput || state.query.length > 0;
  const shouldIntercept = modalOpen || inSearch || state.onlySaved;
  tao.ui.setEscapeAutoClose(!shouldIntercept);
}

function allBoardsMap() {
  const map = new Map();
  for (const t of TOPICS) map.set(t.id, t);
  for (const c of state.customBoards) map.set(c.id, c);
  return map;
}

function hydratePrefs(data) {
  if (!data || typeof data !== "object") return;
  if (Array.isArray(data.customBoards)) {
    state.customBoards = data.customBoards.filter(
      (b) => b && typeof b.id === "string" && typeof b.name === "string",
    );
  }
  const map = allBoardsMap();
  if (Array.isArray(data.pinnedIds)) {
    const valid = data.pinnedIds.filter((id) => map.has(id));
    if (valid.length > 0) state.pinnedIds = valid;
  }
  if (Array.isArray(data.readIds)) {
    state.readIds = new Set(data.readIds.slice(-MAX_READ_IDS));
  }
}

function hydrateSaved(list) {
  if (!Array.isArray(list)) return;
  state.savedMap.clear();
  for (const item of list.slice(0, MAX_SAVED_ITEMS)) {
    if (item?.id && item?.title) {
      state.savedMap.set(item.id, item);
    }
  }
}

function hydrateCache(payload) {
  if (!payload || typeof payload !== "object") return;
  if (payload.articlesByBoard && typeof payload.articlesByBoard === "object") {
    state.articlesByBoard = payload.articlesByBoard;
  }
  if (typeof payload.lastSyncAt === "number") {
    state.lastSyncAt = payload.lastSyncAt;
  }
}

async function writeStoreJSON(key, value) {
  const raw = JSON.stringify(value);
  try {
    localStorage.setItem(LOCAL_PREFIX + key, raw);
  } catch {}
  if (isHostConnected) {
    try {
      await tao.storage.set(key, raw);
    } catch {}
  }
}

function scheduleSavePrefs() {
  clearTimeout(savePrefsTimer);
  savePrefsTimer = setTimeout(() => {
    void writeStoreJSON(PREFS_KEY, {
      pinnedIds: state.pinnedIds,
      customBoards: state.customBoards,
      readIds: [...state.readIds].slice(-MAX_READ_IDS),
    });
  }, 180);
}

function saveSavedArticles() {
  const compactList = [...state.savedMap.values()].slice(0, MAX_SAVED_ITEMS).map((a) => ({
    id: a.id,
    boardId: a.boardId,
    source: a.source,
    time: a.time,
    hot: Boolean(a.hot),
    isEn: Boolean(a.isEn),
    title: String(a.title || "").slice(0, 160),
    titleZh: a.titleZh,
    signal: a.signal,
    repo: a.repo,
    quotes: a.quotes?.slice(0, 2),
    body: (a.body || []).slice(0, 3).map((p) => String(p).slice(0, 260)),
    bodyZh: a.bodyZh,
    url: a.url,
  }));
  void writeStoreJSON(SAVED_KEY, compactList);
}

function scheduleSaveCache() {
  clearTimeout(saveCacheTimer);
  saveCacheTimer = setTimeout(() => {
    const compacted = compactCachePayload(state.articlesByBoard, 44_000);
    void writeStoreJSON(CACHE_KEY, {
      lastSyncAt: state.lastSyncAt,
      articlesByBoard: compacted,
    });
  }, 350);
}

/* =========================================================================
 * 2. Article Querying, Keyword Matching & Board Refreshing
 * ========================================================================= */
function getAllCachedPool() {
  const pool = [];
  for (const list of Object.values(state.articlesByBoard)) {
    if (Array.isArray(list)) pool.push(...list);
  }
  return dedupeAndSortArticles(pool, 240);
}

function matchesKeywordBoard(art, board) {
  if (!board?.keywords?.length) return false;
  const hay = `${art.title} ${art.titleZh || ""} ${(art.body || []).join(" ")} ${art.source}`.toLowerCase();
  return board.keywords.some((kw) => kw && hay.includes(kw.toLowerCase()));
}

function filterByQuery(items, rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return items;
  return items.filter((a) => {
    const hay = `${a.title} ${a.titleZh || ""} ${(a.points || []).join(" ")} ${(a.body || []).join(" ")} ${a.source} ${a.repo?.slug || ""}`.toLowerCase();
    return hay.includes(q);
  });
}

function getArticlesForBoard(boardId) {
  const map = allBoardsMap();
  if (boardId === "ALL") {
    const combined = [];
    for (const pid of state.pinnedIds) {
      const b = map.get(pid);
      if (!b) continue;
      if (b.keywords?.length) {
        combined.push(...getAllCachedPool().filter((a) => matchesKeywordBoard(a, b)));
      } else if (Array.isArray(state.articlesByBoard[pid])) {
        combined.push(...state.articlesByBoard[pid]);
      }
    }
    return dedupeAndSortArticles(combined, 80);
  }

  const board = map.get(boardId);
  if (!board) return [];
  if (board.keywords?.length) {
    return getAllCachedPool().filter((a) => matchesKeywordBoard(a, board));
  }
  return state.articlesByBoard[boardId] || [];
}

function getVisibleArticles() {
  if (state.onlySaved) {
    const savedItems = [...state.savedMap.values()].sort((a, b) => (b.time || 0) - (a.time || 0));
    return filterByQuery(savedItems, state.query);
  }
  return filterByQuery(getArticlesForBoard(state.activeBoard), state.query);
}

function findArticleById(id) {
  if (!id) return null;
  if (state.savedMap.has(id)) {
    const live = getAllCachedPool().find((a) => a.id === id);
    return live || state.savedMap.get(id);
  }
  return getAllCachedPool().find((a) => a.id === id) || null;
}

async function refreshSingleBoard(board, force = false) {
  if (!board || board.keywords?.length) return false;
  const meta = state.boardMeta.get(board.id) || { loading: false, error: null, fetchedAt: 0 };
  if (meta.loading) return false;
  if (!force && meta.fetchedAt > 0 && Date.now() - meta.fetchedAt < STALE_TTL_MS) {
    return true;
  }

  state.boardMeta.set(board.id, { ...meta, loading: true, error: null });
  state.syncingCount += 1;
  renderStatusOnly();

  try {
    const items = await fetchBoardArticles(board, httpText);
    // Preserve cached translations on refreshed items
    const prevById = new Map((state.articlesByBoard[board.id] || []).map((a) => [a.id, a]));
    for (const it of items) {
      const prev = prevById.get(it.id);
      if (prev?.titleZh) {
        it.titleZh = prev.titleZh;
        it.bodyZh = prev.bodyZh;
      }
    }
    state.articlesByBoard[board.id] = items;
    state.lastSyncAt = Date.now();
    state.boardMeta.set(board.id, { loading: false, error: null, fetchedAt: Date.now() });
    scheduleSaveCache();
    return true;
  } catch (err) {
    state.boardMeta.set(board.id, {
      loading: false,
      error: err instanceof Error ? err.message : "同步超时",
      fetchedAt: meta.fetchedAt,
    });
    return false;
  } finally {
    state.syncingCount = Math.max(0, state.syncingCount - 1);
    render();
  }
}

async function refreshActiveScope(manual = false) {
  if (manual) {
    refreshSvg.classList.add("is-spinning");
    setTimeout(() => refreshSvg.classList.remove("is-spinning"), 580);
  }

  const map = allBoardsMap();
  let targets = [];

  if (state.activeBoard === "ALL") {
    targets = state.pinnedIds
      .map((id) => map.get(id))
      .filter((b) => b && !b.keywords?.length);
  } else {
    const cur = map.get(state.activeBoard);
    if (cur?.keywords?.length) {
      // Keyword board aggregates across pinned official/RSS boards
      targets = state.pinnedIds
        .map((id) => map.get(id))
        .filter((b) => b && !b.keywords?.length);
      if (!targets.length) targets = TOPICS.slice(0, 4);
    } else if (cur) {
      targets = [cur];
    }
  }

  if (!targets.length) return;
  const results = await Promise.all(targets.map((b) => refreshSingleBoard(b, manual)));
  if (manual) {
    const anyOk = results.some(Boolean);
    showToast(anyOk ? "已同步最新快讯" : "部分源暂不可达，已显示缓存");
  }
}

/* =========================================================================
 * 3. UI Rendering
 * ========================================================================= */
function updateNavOverflowMask() {
  const isOverflow = boardNavEl.scrollWidth > boardNavEl.clientWidth + 4;
  boardNavEl.classList.toggle("is-overflowing", isOverflow);
}

function renderStatusOnly() {
  if (state.syncingCount > 0) {
    liveDotEl.className = "live-dot is-syncing";
    syncStatusEl.textContent = "正在同步…";
    return;
  }
  if (state.lastSyncAt > 0) {
    liveDotEl.className = "live-dot";
    syncStatusEl.textContent = `实时同步 · ${clockTime(state.lastSyncAt)}`;
  } else {
    const activeMeta = state.boardMeta.get(state.activeBoard);
    if (activeMeta?.error) {
      liveDotEl.className = "live-dot is-offline";
      syncStatusEl.textContent = "网络受限 · 点击刷新重试";
    } else {
      liveDotEl.className = "live-dot";
      syncStatusEl.textContent = "准备就绪";
    }
  }
}

function renderBoardTabs() {
  if (boardNavEl.classList.contains("is-sorting")) return;
  const map = allBoardsMap();

  const html = [
    `<button class="nav-tab ${!state.onlySaved && state.activeBoard === "ALL" ? "is-active" : ""}" data-board="ALL" type="button">全部</button>`,
    ...state.pinnedIds
      .map((id) => map.get(id))
      .filter(Boolean)
      .map(
        (b) =>
          `<button class="nav-tab ${!state.onlySaved && state.activeBoard === b.id ? "is-active" : ""}" data-board="${esc(b.id)}" data-sortable="true" title="点击切换，按住左右拖动可调整位置（或按 ⌥+←/→）" type="button">${esc(b.name)}</button>`,
      ),
  ].join("");

  boardNavEl.innerHTML = html;
  requestAnimationFrame(updateNavOverflowMask);
}

function renderFilterNotice() {
  if (state.onlySaved) {
    filterNoticeEl.hidden = false;
    filterNoticeEl.innerHTML = `
      <span>★ 正在查看收藏夹（共 ${state.savedMap.size} 条）</span>
      <button class="text-link-btn" id="btn-exit-saved" type="button">返回全部</button>
    `;
    document.getElementById("btn-exit-saved")?.addEventListener("click", () => {
      state.onlySaved = false;
      syncEscapeAutoClose();
      render();
    });
    return;
  }
  filterNoticeEl.hidden = true;
}

function renderListAndDetail() {
  const map = allBoardsMap();
  const list = getVisibleArticles();
  const activeMeta = state.boardMeta.get(state.activeBoard);
  const isInitialLoading =
    list.length === 0 &&
    !state.onlySaved &&
    !state.query.trim() &&
    (state.syncingCount > 0 || activeMeta?.loading);

  if (isInitialLoading) {
    newsListEl.innerHTML = Array.from({ length: 6 })
      .map(
        () => `
        <div class="skeleton-row">
          <div class="sk-line-1"></div>
          <div class="sk-line-2"></div>
        </div>
      `,
      )
      .join("");
    detailPaneEl.innerHTML = `<div class="empty-state">正在拉取实时快讯…</div>`;
    return;
  }

  if (list.length === 0) {
    // Check cross-board search hits when searching inside a single board
    let crossBoardHintHtml = "";
    if (state.query.trim() && !state.onlySaved && state.activeBoard !== "ALL") {
      const globalHits = filterByQuery(getAllCachedPool(), state.query);
      if (globalHits.length > 0) {
        crossBoardHintHtml = `
          <button class="sm-btn is-on" id="btn-search-all" type="button">
            在全部板块中找到 ${globalHits.length} 条相关快讯 →
          </button>
        `;
      }
    }

    const emptyMsg = state.onlySaved
      ? "暂无收藏快讯，浏览时按 S 键或点击「☆ 收藏」即可保存"
      : state.query.trim()
        ? "当前板块未搜到匹配快讯"
        : activeMeta?.error
          ? "暂未连接到该板块实时源"
          : "暂无快讯内容";

    newsListEl.innerHTML = `
      <div class="empty-state">
        <div>${esc(emptyMsg)}</div>
        ${crossBoardHintHtml}
        ${
          !state.onlySaved && !state.query.trim()
            ? `<button class="sm-btn" id="btn-retry-board" type="button">重新加载</button>`
            : ""
        }
      </div>
    `;

    document.getElementById("btn-search-all")?.addEventListener("click", () => {
      state.activeBoard = "ALL";
      render();
    });
    document.getElementById("btn-retry-board")?.addEventListener("click", () => {
      void refreshActiveScope(true);
    });

    detailPaneEl.innerHTML = `<div class="empty-state">选择左侧条目即可速看正文</div>`;
    return;
  }

  if (!list.some((a) => a.id === state.selectedId)) {
    state.selectedId = list[0].id;
  }

  const showBoardPrefix =
    state.onlySaved ||
    state.activeBoard === "ALL" ||
    Boolean(map.get(state.activeBoard)?.keywords?.length);

  newsListEl.innerHTML = list
    .map((a) => {
      const isSel = a.id === state.selectedId;
      const isRead = state.readIds.has(a.id);
      const showZh = a.isEn && state.translatedOpenIds.has(a.id) && a.titleZh;
      const bName = map.get(a.boardId)?.name;
      const prefix = showBoardPrefix && bName ? `${bName} · ` : "";

      return `
        <article
          class="news-item ${isSel ? "is-selected" : ""} ${isRead ? "is-read" : ""}"
          data-id="${esc(a.id)}"
          role="option"
          aria-selected="${isSel}"
        >
          <h4 class="news-title">
            ${a.hot ? '<i class="hot-indicator" title="重点快讯"></i>' : ""}${markQuery(showZh ? a.titleZh : a.title)}
          </h4>
          <div class="news-meta">
            <span class="news-meta-left">${esc(prefix + a.source)} · ${relTime(a.time)}</span>
            ${
              a.signal
                ? `<span class="mini-signal ${esc(a.signal.type || "neutral")}">${esc(a.signal.text)}</span>`
                : state.savedMap.has(a.id)
                  ? `<span style="color:#fbbf24">★</span>`
                  : ""
            }
          </div>
        </article>
      `;
    })
    .join("");

  const cur = list.find((a) => a.id === state.selectedId) || list[0];
  renderDetail(cur, map);
}

function renderDetail(cur, map) {
  if (!cur) {
    detailPaneEl.innerHTML = "";
    return;
  }

  const isSaved = state.savedMap.has(cur.id);
  const isTranslating = state.translatingId === cur.id;
  const showZh = cur.isEn && state.translatedOpenIds.has(cur.id) && Boolean(cur.titleZh);
  const bName = map.get(cur.boardId)?.name || "快讯";

  const repoBlock = cur.repo
    ? `
      <div class="detail-card repo-bar">
        <div>
          <strong style="color:var(--star-text)">${esc(cur.repo.slug)}</strong>
          <span style="color:var(--tao-text-muted);margin-left:8px">${esc(cur.repo.lang)} · ★ ${esc(cur.repo.stars)} (${esc(cur.repo.today)})</span>
        </div>
        <button class="sm-btn" data-copy="${esc(cur.repo.cmd)}" type="button">复制 git clone</button>
      </div>
    `
    : "";

  const pointsBlock = cur.points?.length
    ? `
      <div class="detail-card">
        <ul class="summary-points">
          ${cur.points.map((p) => `<li>${markQuery(p)}</li>`).join("")}
        </ul>
      </div>
    `
    : "";

  const quotesBlock = cur.quotes?.length
    ? `
      <div class="quote-strip">
        ${cur.quotes
          .map(
            (q) => `
            <span class="quote-tag">
              <strong>${esc(q.name)}</strong>
              ${q.price ? `<span>${esc(q.price)}</span>` : ""}
              ${q.change ? `<span class="mini-signal ${esc(q.dir || "neutral")}">${esc(q.change)}</span>` : ""}
            </span>
          `,
          )
          .join("")}
      </div>
    `
    : "";

  const coverBlock = cur.image
    ? `<img class="detail-cover" id="detail-cover-img" src="${esc(cur.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
    : "";

  const paragraphs = showZh && cur.bodyZh?.length ? cur.bodyZh : cur.body || [];
  const commentBlock = cur.comment
    ? `<div class="hot-comment">💬 ${markQuery(cur.comment)}</div>`
    : "";

  detailPaneEl.innerHTML = `
    <div class="detail-bar">
      <span class="detail-source">${esc(bName)} · ${esc(cur.source)} · ${clockTime(cur.time)}</span>
      <div class="detail-actions">
        ${
          cur.isEn
            ? `<button class="sm-btn ${showZh ? "is-on" : ""}" data-act="trans" type="button" ${isTranslating ? "disabled" : ""} title="快捷键 T">
                ${isTranslating ? "翻译中…" : showZh ? "原文" : "译成中文"}
              </button>`
            : ""
        }
        <button class="sm-btn ${isSaved ? "is-on" : ""}" data-act="save" type="button" title="快捷键 S">
          ${isSaved ? "★ 已收藏" : "☆ 收藏"}
        </button>
        <button class="sm-btn" data-act="copy" type="button" title="快捷键 ⌘C">复制</button>
        <button class="sm-btn" data-act="open" type="button" title="快捷键 Enter">原文 ↗</button>
      </div>
    </div>

    <h2 class="detail-title" data-act="open" title="点击在浏览器中打开原文">
      ${markQuery(showZh && cur.titleZh ? cur.titleZh : cur.title)}
    </h2>
    ${coverBlock}
    ${repoBlock}
    ${pointsBlock}
    ${quotesBlock}

    <div class="detail-paragraphs">
      ${paragraphs.map((p) => `<p>${markQuery(p)}</p>`).join("")}
    </div>

    ${commentBlock}
  `;

  const coverImg = document.getElementById("detail-cover-img");
  if (coverImg) {
    coverImg.addEventListener("error", () => {
      coverImg.hidden = true;
    });
  }
}

function render() {
  searchClear.hidden = state.query.length === 0;
  btnSaved.classList.toggle("is-active", state.onlySaved);
  renderStatusOnly();
  renderBoardTabs();
  renderFilterNotice();
  renderListAndDetail();
}

/* =========================================================================
 * 4. Board Picker Modal & Reordering Logic
 * ========================================================================= */
function moveBoardOrder(id, delta) {
  const idx = state.pinnedIds.indexOf(id);
  const nextIdx = idx + delta;
  if (idx < 0 || nextIdx < 0 || nextIdx >= state.pinnedIds.length) return false;
  const arr = [...state.pinnedIds];
  const [moved] = arr.splice(idx, 1);
  arr.splice(nextIdx, 0, moved);
  state.pinnedIds = arr;
  scheduleSavePrefs();
  return true;
}

function openPicker() {
  boardModalEl.hidden = false;
  syncEscapeAutoClose();
  renderPicker();
}

function closePicker() {
  state.editingCustomId = null;
  customNameInput.value = "";
  customRuleInput.value = "";
  boardModalEl.hidden = true;
  syncEscapeAutoClose();
}

function renderPicker() {
  const map = allBoardsMap();
  const pinnedBoards = state.pinnedIds.map((id) => map.get(id)).filter(Boolean);

  activeChipsEl.innerHTML = pinnedBoards
    .map(
      (b, idx) => `
      <span class="active-chip" data-chip-id="${esc(b.id)}" title="按住拖动或点 ‹ › 调整位置">
        <span>${esc(b.name)}</span>
        <button data-move="${esc(b.id)}" data-dir="-1" type="button" title="前移" ${idx === 0 ? "disabled" : ""}>‹</button>
        <button data-move="${esc(b.id)}" data-dir="1" type="button" title="后移" ${idx === pinnedBoards.length - 1 ? "disabled" : ""}>›</button>
        <button data-remove="${esc(b.id)}" type="button" title="移除">×</button>
      </span>
    `,
    )
    .join("");

  const allAvailable = [...TOPICS, ...state.customBoards];
  topicsGridEl.innerHTML = allAvailable
    .map((t) => {
      const isOn = state.pinnedIds.includes(t.id);
      const isCustom = t.id.startsWith("custom-");
      return `
        <div class="topic-tile ${isOn ? "is-on" : ""}" data-toggle="${esc(t.id)}" role="button" tabindex="0">
          <div style="min-width:0">
            <div class="topic-name">${esc(t.name)}</div>
            <div class="topic-sub">${esc(t.desc)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex:none">
            ${
              isCustom
                ? `<button class="sm-btn" data-edit="${esc(t.id)}" type="button" style="height:21px;padding:0 6px;font-size:10.5px">改</button>
                   <button class="sm-btn" data-del="${esc(t.id)}" type="button" style="height:21px;padding:0 6px;font-size:10.5px">删</button>`
                : ""
            }
            <span class="topic-check">${isOn ? "✓" : "+"}</span>
          </div>
        </div>
      `;
    })
    .join("");

  const isEditing = Boolean(state.editingCustomId);
  btnCancelEdit.hidden = !isEditing;
  btnAddCustom.textContent = isEditing ? "保存" : "+ 添加";
  customFormLabel.textContent = isEditing
    ? "正在修改自定义板块："
    : "添加自定义板块（输入关注话题关键词，或粘贴任意 RSS/Atom 链接）";
}

function toggleBoardSubscription(id) {
  const idx = state.pinnedIds.indexOf(id);
  const map = allBoardsMap();
  if (idx >= 0) {
    if (state.pinnedIds.length <= 1) {
      showToast("至少保留 1 个关注板块");
      return;
    }
    state.pinnedIds.splice(idx, 1);
    if (state.activeBoard === id) state.activeBoard = "ALL";
  } else {
    state.pinnedIds.push(id);
    const b = map.get(id);
    if (b && !b.keywords?.length && !state.articlesByBoard[id]?.length) {
      void refreshSingleBoard(b, false);
    }
  }
  scheduleSavePrefs();
  renderPicker();
  render();
}

function saveCustomBoard() {
  const name = customNameInput.value.trim();
  const rule = customRuleInput.value.trim();
  if (!name || !rule) {
    showToast("请填写板块名称与关键词（或 RSS 地址）");
    return;
  }

  const isRss = /^https?:\/\//i.test(rule);
  const keywords = isRss
    ? []
    : rule
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

  if (!isRss && keywords.length === 0) {
    showToast("请输入至少一个有效关键词或 https:// 订阅链接");
    return;
  }

  const desc = isRss ? `RSS: ${rule}` : `关键词: ${keywords.join(" / ")}`;
  let targetBoard = null;

  if (state.editingCustomId) {
    targetBoard = state.customBoards.find((c) => c.id === state.editingCustomId);
    if (targetBoard) {
      targetBoard.name = name;
      targetBoard.desc = desc;
      targetBoard.keywords = isRss ? undefined : keywords;
      targetBoard.rss = isRss ? rule : undefined;
    }
    state.editingCustomId = null;
    showToast(`已更新「${name}」`);
  } else {
    const id = `custom-${Date.now()}`;
    targetBoard = {
      id,
      name,
      desc,
      keywords: isRss ? undefined : keywords,
      rss: isRss ? rule : undefined,
    };
    state.customBoards.push(targetBoard);
    state.pinnedIds.push(id);
    state.activeBoard = id;
    state.onlySaved = false;
    showToast(`已添加板块「${name}」`);
  }

  customNameInput.value = "";
  customRuleInput.value = "";
  scheduleSavePrefs();
  renderPicker();
  render();

  if (targetBoard?.rss) {
    void refreshSingleBoard(targetBoard, true);
  }
}

/* =========================================================================
 * 5. Actions: Save Bookmark & Live English Translation
 * ========================================================================= */
function toggleSaveCurrent(article) {
  if (!article) return;
  if (state.savedMap.has(article.id)) {
    state.savedMap.delete(article.id);
    showToast("已取消收藏");
  } else {
    state.savedMap.set(article.id, article);
    showToast("★ 已加入收藏");
  }
  saveSavedArticles();
  render();
}

async function handleToggleTranslation(article) {
  if (!article || !article.isEn || state.translatingId) return;

  if (state.translatedOpenIds.has(article.id) && article.titleZh) {
    state.translatedOpenIds.delete(article.id);
    render();
    return;
  }

  if (article.titleZh) {
    state.translatedOpenIds.add(article.id);
    render();
    return;
  }

  state.translatingId = article.id;
  render();

  try {
    const { titleZh, bodyZh } = await translateArticleToZh(article, httpText);
    article.titleZh = titleZh;
    article.bodyZh = bodyZh;
    if (state.savedMap.has(article.id)) {
      const savedCopy = state.savedMap.get(article.id);
      savedCopy.titleZh = titleZh;
      savedCopy.bodyZh = bodyZh;
      saveSavedArticles();
    }
    state.translatedOpenIds.add(article.id);
    scheduleSaveCache();
  } catch {
    showToast("翻译服务暂不可用，请稍后重试");
  } finally {
    state.translatingId = "";
    render();
  }
}

/* =========================================================================
 * 6. Direct Top-Bar & Modal Pointer Dragging + Event Listeners
 * ========================================================================= */
(function initPointerReordering() {
  boardNavEl.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        boardNavEl.scrollLeft += e.deltaY;
      }
    },
    { passive: true },
  );

  // 1) Top-bar direct tab dragging
  boardNavEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const tab = e.target.closest(".nav-tab[data-sortable='true']");
    if (!tab) return;

    const pointerId = e.pointerId;
    let startX = e.clientX;
    let dragging = false;
    let movedOrder = false;

    function onMove(ev) {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;

      if (!dragging) {
        if (Math.abs(dx) < 4) return;
        dragging = true;
        suppressNavClick = true;
        try {
          tab.setPointerCapture(pointerId);
        } catch {}
        tab.classList.add("is-dragging");
        boardNavEl.classList.add("is-sorting");
      }

      tab.style.transform = `translateX(${dx}px)`;

      const navRect = boardNavEl.getBoundingClientRect();
      if (ev.clientX < navRect.left + 26) {
        boardNavEl.scrollLeft -= 7;
      } else if (ev.clientX > navRect.right - 26) {
        boardNavEl.scrollLeft += 7;
      }

      const tabRect = tab.getBoundingClientRect();
      const tabCenter = tabRect.left + tabRect.width / 2;

      const prev = tab.previousElementSibling;
      if (prev && prev.matches(".nav-tab[data-sortable='true']")) {
        const prevRect = prev.getBoundingClientRect();
        if (tabCenter < prevRect.left + prevRect.width / 2) {
          const prevOldLeft = prev.offsetLeft;
          const tabOldLeft = tab.offsetLeft;
          boardNavEl.insertBefore(tab, prev);
          startX += tab.offsetLeft - tabOldLeft;
          tab.style.transform = `translateX(${ev.clientX - startX}px)`;
          const prevDelta = prevOldLeft - prev.offsetLeft;
          prev.animate?.(
            [{ transform: `translateX(${prevDelta}px)` }, { transform: "translateX(0)" }],
            { duration: 150, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" },
          );
          movedOrder = true;
          return;
        }
      }

      const next = tab.nextElementSibling;
      if (next && next.matches(".nav-tab[data-sortable='true']")) {
        const nextRect = next.getBoundingClientRect();
        if (tabCenter > nextRect.left + nextRect.width / 2) {
          const nextOldLeft = next.offsetLeft;
          const tabOldLeft = tab.offsetLeft;
          boardNavEl.insertBefore(next, tab);
          startX += tab.offsetLeft - tabOldLeft;
          tab.style.transform = `translateX(${ev.clientX - startX}px)`;
          const nextDelta = nextOldLeft - next.offsetLeft;
          next.animate?.(
            [{ transform: `translateX(${nextDelta}px)` }, { transform: "translateX(0)" }],
            { duration: 150, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" },
          );
          movedOrder = true;
        }
      }
    }

    function onEnd(ev) {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);

      if (dragging) {
        tab.classList.remove("is-dragging");
        boardNavEl.classList.remove("is-sorting");
        tab.style.transform = "";

        if (movedOrder) {
          state.pinnedIds = [...boardNavEl.querySelectorAll(".nav-tab[data-sortable='true']")].map(
            (el) => el.dataset.board,
          );
          scheduleSavePrefs();
          render();
          showToast("已调整板块位置");
        }

        setTimeout(() => {
          suppressNavClick = false;
        }, 50);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });

  // 2) Modal chips 2D pointer dragging
  activeChipsEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const chip = e.target.closest(".active-chip[data-chip-id]");
    if (!chip) return;

    const pointerId = e.pointerId;
    let startX = e.clientX;
    let startY = e.clientY;
    let dragging = false;
    let moved = false;

    function onChipMove(ev) {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (!dragging) {
        if (Math.hypot(dx, dy) < 4) return;
        dragging = true;
        try {
          chip.setPointerCapture(pointerId);
        } catch {}
        chip.classList.add("is-dragging");
      }

      chip.style.transform = `translate(${dx}px, ${dy}px)`;

      for (const other of activeChipsEl.querySelectorAll(".active-chip[data-chip-id]")) {
        if (other === chip) continue;
        const r = other.getBoundingClientRect();
        if (
          ev.clientX >= r.left &&
          ev.clientX <= r.right &&
          ev.clientY >= r.top &&
          ev.clientY <= r.bottom
        ) {
          const oldLeft = chip.offsetLeft;
          const oldTop = chip.offsetTop;
          const all = [...activeChipsEl.children];
          if (all.indexOf(chip) < all.indexOf(other)) {
            activeChipsEl.insertBefore(other, chip);
          } else {
            activeChipsEl.insertBefore(chip, other);
          }
          startX += chip.offsetLeft - oldLeft;
          startY += chip.offsetTop - oldTop;
          chip.style.transform = `translate(${ev.clientX - startX}px, ${ev.clientY - startY}px)`;
          moved = true;
          break;
        }
      }
    }

    function onChipEnd(ev) {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onChipMove);
      window.removeEventListener("pointerup", onChipEnd);
      window.removeEventListener("pointercancel", onChipEnd);

      if (dragging) {
        chip.classList.remove("is-dragging");
        chip.style.transform = "";
        if (moved) {
          state.pinnedIds = [...activeChipsEl.querySelectorAll(".active-chip[data-chip-id]")].map(
            (el) => el.dataset.chipId,
          );
          scheduleSavePrefs();
          renderPicker();
          render();
          showToast("已调整板块位置");
        }
      }
    }

    window.addEventListener("pointermove", onChipMove);
    window.addEventListener("pointerup", onChipEnd);
    window.addEventListener("pointercancel", onChipEnd);
  });
})();

window.addEventListener("resize", updateNavOverflowMask);

boardNavEl.addEventListener("click", (e) => {
  if (suppressNavClick) {
    e.preventDefault();
    return;
  }
  const btn = e.target.closest("[data-board]");
  if (!btn) return;
  const nextBoard = btn.dataset.board;
  state.activeBoard = nextBoard;
  state.onlySaved = false;
  syncEscapeAutoClose();
  render();

  const b = allBoardsMap().get(nextBoard);
  if (b && !b.keywords?.length) {
    void refreshSingleBoard(b, false);
  }
});

btnOpenPicker.addEventListener("click", openPicker);
btnCloseModal.addEventListener("click", closePicker);
btnCancelEdit.addEventListener("click", () => {
  state.editingCustomId = null;
  customNameInput.value = "";
  customRuleInput.value = "";
  renderPicker();
});

searchInput.addEventListener("focus", syncEscapeAutoClose);
searchInput.addEventListener("blur", syncEscapeAutoClose);
searchInput.addEventListener("input", () => {
  state.query = searchInput.value;
  syncEscapeAutoClose();
  render();
});

searchClear.addEventListener("click", () => {
  state.query = "";
  searchInput.value = "";
  searchInput.focus();
  syncEscapeAutoClose();
  render();
});

btnSaved.addEventListener("click", () => {
  state.onlySaved = !state.onlySaved;
  syncEscapeAutoClose();
  render();
});

btnRefresh.addEventListener("click", () => {
  void refreshActiveScope(true);
});

newsListEl.addEventListener("click", (e) => {
  const item = e.target.closest("[data-id]");
  if (!item) return;
  state.selectedId = item.dataset.id;
  state.readIds.add(state.selectedId);
  scheduleSavePrefs();
  render();
});

detailPaneEl.addEventListener("click", (e) => {
  const copyCmd = e.target.closest("[data-copy]");
  if (copyCmd) {
    void copyText(copyCmd.dataset.copy, "已复制克隆命令");
    return;
  }

  const actEl = e.target.closest("[data-act]");
  if (!actEl) return;
  const cur = findArticleById(state.selectedId) || getVisibleArticles()[0];
  if (!cur) return;

  const act = actEl.dataset.act;
  if (act === "trans") {
    void handleToggleTranslation(cur);
  } else if (act === "save") {
    toggleSaveCurrent(cur);
  } else if (act === "copy") {
    const showZh = cur.isEn && state.translatedOpenIds.has(cur.id) && cur.titleZh;
    const title = showZh ? cur.titleZh : cur.title;
    const paras = showZh && cur.bodyZh?.length ? cur.bodyZh : cur.body || [];
    const summary = [...(cur.points || []), ...paras].join("\n");
    void copyText(`${title}\n${summary}\n${cur.url || ""}`.trim(), "已复制快讯摘要");
  } else if (act === "open" && cur.url) {
    void openExternalUrl(cur.url);
  }
});

btnAddCustom.addEventListener("click", saveCustomBoard);
customRuleInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    saveCustomBoard();
  }
});

boardModalEl.addEventListener("click", (e) => {
  if (e.target === boardModalEl) {
    closePicker();
    return;
  }

  const sampleBtn = e.target.closest("[data-sample-name]");
  if (sampleBtn) {
    customNameInput.value = sampleBtn.dataset.sampleName;
    customRuleInput.value = sampleBtn.dataset.sampleRule;
    customRuleInput.focus();
    return;
  }

  const mv = e.target.closest("[data-move]");
  if (mv) {
    if (moveBoardOrder(mv.dataset.move, Number(mv.dataset.dir))) {
      renderPicker();
      render();
    }
    return;
  }

  const rm = e.target.closest("[data-remove]");
  if (rm) {
    toggleBoardSubscription(rm.dataset.remove);
    return;
  }

  const editBtn = e.target.closest("[data-edit]");
  if (editBtn) {
    e.stopPropagation();
    const c = state.customBoards.find((b) => b.id === editBtn.dataset.edit);
    if (c) {
      state.editingCustomId = c.id;
      customNameInput.value = c.name;
      customRuleInput.value = c.rss || (c.keywords || []).join(", ");
      renderPicker();
      customRuleInput.focus();
    }
    return;
  }

  const delBtn = e.target.closest("[data-del]");
  if (delBtn) {
    e.stopPropagation();
    const cid = delBtn.dataset.del;
    if (state.editingCustomId === cid) state.editingCustomId = null;
    state.customBoards = state.customBoards.filter((b) => b.id !== cid);
    state.pinnedIds = state.pinnedIds.filter((id) => id !== cid);
    delete state.articlesByBoard[cid];
    if (!state.pinnedIds.length) state.pinnedIds = ["china"];
    if (state.activeBoard === cid) state.activeBoard = "ALL";
    scheduleSavePrefs();
    scheduleSaveCache();
    renderPicker();
    render();
    return;
  }

  const tile = e.target.closest("[data-toggle]");
  if (tile) toggleBoardSubscription(tile.dataset.toggle);
});

// Keyboard Shortcuts
window.addEventListener("keydown", (e) => {
  const modalOpen = !boardModalEl.hidden;
  const inInput = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
  const mod = e.metaKey || e.ctrlKey;

  if (e.key === "Escape") {
    if (modalOpen) {
      e.preventDefault();
      closePicker();
      return;
    }
    if (inInput || state.query) {
      e.preventDefault();
      state.query = "";
      searchInput.value = "";
      searchInput.blur();
      syncEscapeAutoClose();
      render();
      return;
    }
    if (state.onlySaved) {
      e.preventDefault();
      state.onlySaved = false;
      syncEscapeAutoClose();
      render();
      return;
    }
  }

  if (mod && e.key.toLowerCase() === "b") {
    e.preventDefault();
    modalOpen ? closePicker() : openPicker();
    return;
  }

  if (mod && e.key.toLowerCase() === "r") {
    e.preventDefault();
    void refreshActiveScope(true);
    return;
  }

  if (
    ((e.key === "/" && !inInput) || (mod && e.key.toLowerCase() === "f")) &&
    !modalOpen
  ) {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }

  if (modalOpen || inInput) return;

  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    if (state.activeBoard !== "ALL" && !state.onlySaved) {
      e.preventDefault();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      if (moveBoardOrder(state.activeBoard, dir)) {
        render();
        boardNavEl
          .querySelector(`.nav-tab[data-board="${CSS.escape(state.activeBoard)}"]`)
          ?.scrollIntoView({ block: "nearest", inline: "nearest" });
        showToast("已移动板块位置");
      }
    }
    return;
  }

  if (e.key === "Tab") {
    e.preventDefault();
    state.onlySaved = false;
    const tabs = ["ALL", ...state.pinnedIds];
    const idx = Math.max(0, tabs.indexOf(state.activeBoard));
    const nextBoard = tabs[(idx + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
    state.activeBoard = nextBoard;
    render();
    boardNavEl
      .querySelector(`.nav-tab[data-board="${CSS.escape(nextBoard)}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });

    const b = allBoardsMap().get(nextBoard);
    if (b && !b.keywords?.length) {
      void refreshSingleBoard(b, false);
    }
    return;
  }

  if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "j" || e.key === "k") {
    const list = getVisibleArticles();
    if (!list.length) return;
    e.preventDefault();
    const curIdx = Math.max(0, list.findIndex((a) => a.id === state.selectedId));
    const step = e.key === "ArrowDown" || e.key === "j" ? 1 : -1;
    const next = list[Math.min(list.length - 1, Math.max(0, curIdx + step))];
    state.selectedId = next.id;
    state.readIds.add(next.id);
    scheduleSavePrefs();
    render();
    newsListEl
      .querySelector(`.news-item[data-id="${CSS.escape(next.id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
    return;
  }

  if (e.key.toLowerCase() === "s" && !mod) {
    e.preventDefault();
    const cur = findArticleById(state.selectedId) || getVisibleArticles()[0];
    if (cur) toggleSaveCurrent(cur);
    return;
  }

  if (e.key.toLowerCase() === "t" && !mod) {
    e.preventDefault();
    const cur = findArticleById(state.selectedId) || getVisibleArticles()[0];
    if (cur?.isEn) void handleToggleTranslation(cur);
    return;
  }

  if (mod && e.key.toLowerCase() === "c") {
    const sel = window.getSelection()?.toString();
    if (!sel && state.selectedId) {
      e.preventDefault();
      const cur = findArticleById(state.selectedId);
      if (cur) {
        const showZh = cur.isEn && state.translatedOpenIds.has(cur.id) && cur.titleZh;
        const title = showZh ? cur.titleZh : cur.title;
        const paras = showZh && cur.bodyZh?.length ? cur.bodyZh : cur.body || [];
        void copyText(`${title}\n${paras.join("\n")}\n${cur.url || ""}`.trim(), "已复制快讯摘要");
      }
    }
    return;
  }

  if (e.key === "Enter" && state.selectedId) {
    e.preventDefault();
    const cur = findArticleById(state.selectedId);
    if (cur?.url) void openExternalUrl(cur.url);
  }
});

/* =========================================================================
 * 7. Bootstrap (0ms Local Hydration -> Tao Host Ready -> Background SWR)
 * ========================================================================= */
try {
  const localPrefs = localStorage.getItem(LOCAL_PREFIX + PREFS_KEY);
  if (localPrefs) hydratePrefs(JSON.parse(localPrefs));
  const localSaved = localStorage.getItem(LOCAL_PREFIX + SAVED_KEY);
  if (localSaved) hydrateSaved(JSON.parse(localSaved));
  const localCache = localStorage.getItem(LOCAL_PREFIX + CACHE_KEY);
  if (localCache) hydrateCache(JSON.parse(localCache));
} catch {}

render();

setInterval(() => {
  if (!document.hidden) {
    void refreshActiveScope(false);
  }
}, AUTO_POLL_MS);

void (async () => {
  // Race tao.ready() with 350ms fallback so standalone browser preview starts fetching immediately too
  const ctx = await Promise.race([
    tao.ready().then((c) => ({ connected: true, ctx: c })),
    new Promise((resolve) => setTimeout(() => resolve({ connected: false, ctx: null }), 350)),
  ]);

  if (ctx.connected) {
    isHostConnected = true;
  } else {
    // Still attach listener if host handshake arrives slightly later
    void tao.ready().then(async (lateCtx) => {
      isHostConnected = true;
      await restoreFromTaoStorage(lateCtx);
    });
  }

  if (isHostConnected) {
    await restoreFromTaoStorage(ctx.ctx);
  } else {
    void refreshActiveScope(false);
  }
})();

async function restoreFromTaoStorage(ctx) {
  try {
    const [prefs, savedList, cache] = await Promise.all([
      tao.storage.getJSON(PREFS_KEY),
      tao.storage.getJSON(SAVED_KEY),
      tao.storage.getJSON(CACHE_KEY),
    ]);
    if (prefs) hydratePrefs(prefs);
    if (savedList) hydrateSaved(savedList);
    if (cache) hydrateCache(cache);
  } catch {}

  if (ctx?.initialQuery?.trim()) {
    const parsed = parseInitialNewsQuery(ctx.initialQuery, state.customBoards);
    if (parsed.boardId) {
      if (!state.pinnedIds.includes(parsed.boardId)) {
        state.pinnedIds.push(parsed.boardId);
      }
      state.activeBoard = parsed.boardId;
    }
    if (parsed.query) {
      state.query = parsed.query;
      searchInput.value = parsed.query;
    }
    syncEscapeAutoClose();
  }

  render();
  void refreshActiveScope(false);
}
