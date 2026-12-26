/**
 * Multi-source real-time news list & on-demand live full-article detail engine.
 * - List fetchers only return lightweight headline metadata (zero detail persisted locally).
 * - Detail fetchers pull complete multi-paragraph articles, GitHub READMEs, hot-topic
 *   news coverage, and community replies live from the network on selection.
 * - Zero external dependencies; isomorphic across WebKit/Browser and Node.js tests.
 */

export const TOPICS = [
  {
    id: "china",
    name: "国内",
    desc: "新浪国内要闻 · 中新网即时要闻",
    aliases: ["china", "cn", "国内", "要闻", "时事"],
  },
  {
    id: "finance",
    name: "财经",
    desc: "华尔街见闻深度资讯 · 新浪财经 · 东方财富",
    aliases: ["finance", "cj", "财经", "电报", "股票", "a股"],
  },
  {
    id: "tech",
    name: "科技",
    desc: "IT之家 · 少数派 · 36氪 · Solidot",
    aliases: ["tech", "科技", "数码", "it之家"],
  },
  {
    id: "ai",
    name: "AI",
    desc: "量子位 · 机器之心 · OpenAI · AI 前沿",
    aliases: ["ai", "llm", "大模型", "人工智能"],
  },
  {
    id: "github",
    name: "GitHub",
    desc: "GitHub Trending 飙升榜（实时拉取 README）",
    aliases: ["github", "gh", "trending", "开源"],
  },
  {
    id: "hot",
    name: "热榜",
    desc: "知乎热榜 · 百度热搜 · 微博热点",
    aliases: ["hot", "热榜", "热搜", "知乎", "微博"],
  },
  {
    id: "dev",
    name: "开发者",
    desc: "稀土掘金 · V2EX · 开源中国",
    aliases: ["dev", "v2ex", "juejin", "掘金", "开发者", "程序员"],
  },
  {
    id: "hn",
    name: "极客 HN",
    desc: "Hacker News 硅谷热榜（实时原文 + 评论）",
    aliases: ["hn", "hackernews", "geek", "极客"],
  },
  {
    id: "crypto",
    name: "加密",
    desc: "BlockBeats 律动 · CoinTelegraph",
    aliases: ["crypto", "btc", "web3", "加密", "区块链"],
  },
  {
    id: "papers",
    name: "论文",
    desc: "HuggingFace Daily Papers · ArXiv",
    aliases: ["paper", "papers", "arxiv", "论文"],
  },
];

export const DEFAULT_PINNED_IDS = [
  "china",
  "finance",
  "tech",
  "ai",
  "github",
  "hot",
];

const WAKE_WORDS = new Set([
  "news",
  "rss",
  "新闻",
  "速看",
  "实时速看",
  "快讯",
  "头条",
  "资讯",
]);

/* =========================================================================
 * 1. Text, HTML Entity, Image URL & Language Utilities
 * ========================================================================= */
const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  middot: "·",
  bull: "•",
  copy: "©",
};

export function decodeHtmlEntities(raw) {
  if (!raw) return "";
  return String(raw).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, ent) => {
    if (ent[0] === "#") {
      const isHex = ent[1] === "x" || ent[1] === "X";
      const code = Number.parseInt(ent.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    }
    const mapped = NAMED_ENTITIES[ent.toLowerCase()];
    return mapped !== undefined ? mapped : full;
  });
}

export function stripCdata(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/i, "$1")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .trim();
}

function normalizeFeedHtmlInput(raw) {
  let s = stripCdata(raw);
  if (/&lt;\/?[a-zA-Z][a-zA-Z0-9]*\b/.test(s)) {
    s = decodeHtmlEntities(s);
  }
  return s;
}

export function resolveHttpsImageUrl(rawSrc, baseUrl = "") {
  if (!rawSrc) return undefined;
  let src = decodeHtmlEntities(String(rawSrc).trim());
  if (!src || src.startsWith("data:")) return undefined;
  if (src.startsWith("//")) src = `https:${src}`;
  else if (!/^https?:\/\//i.test(src) && baseUrl) {
    try {
      src = new URL(src, baseUrl).href;
    } catch {
      return undefined;
    }
  }
  if (!/^https:\/\//i.test(src)) return undefined;
  if (
    /(?:avatar|emoji|pixel|beacon|track|spacer|qrcode|wx_qrcode|logo|icon|badge|shields\.io|1x1|\.gif$|\.svg$)/i.test(
      src,
    )
  ) {
    return undefined;
  }
  return src;
}

export function extractFirstImageUrl(html, baseUrl = "") {
  if (!html) return undefined;
  const normalized = normalizeFeedHtmlInput(html);
  const imgRe = /<img\b[^>]*?(?:data-original|data-src|src)=["']([^"'\s>]+)["'][^>]*>/gi;
  let match;
  while ((match = imgRe.exec(normalized)) !== null) {
    const tag = match[0];
    if (/\b(?:width|height)=["'][12]["']/i.test(tag)) continue;
    const resolved = resolveHttpsImageUrl(match[1], baseUrl);
    if (resolved) return resolved;
  }
  return undefined;
}

export function htmlToParagraphs(rawHtml, maxParagraphs = 12) {
  if (!rawHtml) return [];
  const cleaned = normalizeFeedHtmlInput(rawHtml)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|noscript|svg)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr|section|article)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ");

  const decoded = decodeHtmlEntities(cleaned);
  const lines = decoded
    .split(/\n+/)
    .map((line) => line.replace(/[ \t\r\u00a0]+/g, " ").trim())
    .filter((line) => {
      if (line.length < 4) return false;
      if (
        /^(阅读全文|查看原文|点击查看|责任编辑|延伸阅读|相关阅读|免责声明|本文来源|Read more|Continue reading)[：:»›….\s]*$/i.test(
          line,
        )
      ) {
        return false;
      }
      return true;
    });

  const deduped = [];
  for (const line of lines) {
    if (!deduped.includes(line)) deduped.push(line);
    if (deduped.length >= maxParagraphs) break;
  }
  return deduped;
}

export function detectIsEnglish(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (s.match(/[A-Za-z]/g) || []).length;
  return cjk <= 2 && latin >= 12;
}

export function parseTimestamp(raw, fallbackMs = Date.now()) {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === "string" && raw.trim()) {
    const s = raw.trim();
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      return s.length === 10 ? n * 1000 : n;
    }
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)
      ? `${s.replace(" ", "T")}+08:00`
      : s;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallbackMs;
}

function stableHashId(prefix, key) {
  let h = 2166136261;
  const str = String(key || "");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}-${(h >>> 0).toString(36)}`;
}

export function parseInitialNewsQuery(rawQuery, customBoards = []) {
  const trimmed = String(rawQuery || "").trim();
  if (!trimmed) return { boardId: null, query: "" };

  let rest = trimmed;
  const firstToken = rest.split(/\s+/)[0].toLowerCase();
  if (WAKE_WORDS.has(firstToken)) {
    rest = rest.slice(firstToken.length).trim();
  }
  if (!rest) return { boardId: null, query: "" };

  const token = rest.startsWith("#")
    ? rest.slice(1).split(/\s+/)[0].toLowerCase()
    : rest.toLowerCase();

  const all = [...TOPICS, ...customBoards];
  const matched = all.find(
    (b) =>
      b.id.toLowerCase() === token ||
      b.name.toLowerCase() === token ||
      (b.aliases || []).some((a) => a.toLowerCase() === token),
  );

  if (matched) {
    const afterBoard = rest.startsWith("#")
      ? rest.slice(1 + token.length).trim()
      : "";
    return { boardId: matched.id, query: afterBoard };
  }

  return { boardId: null, query: rest };
}

/* =========================================================================
 * 2. Universal HTML & Markdown -> Clean Structured Detail Blocks
 * ========================================================================= */
const NOISE_LINE_RE =
  /^(?:打开\s*App|扫码下载|微信扫一扫|分享到|新浪微博|QQ空间|收藏本文|举报|返回搜狐|返回首页|点击进入专题|特别声明：以上内容|未经授权不得转载|版权声明|相关推荐|热门评论|发表评论|登录\s*后参与讨论|Advertisement|Sponsor|Subscribe to our newsletter)/i;

function cleanInlineText(htmlFragment) {
  return decodeHtmlEntities(
    String(htmlFragment || "")
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\r\u00a0]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function extractHtmlToBlocks(rawHtml, baseUrl = "", maxBlocks = 45) {
  if (!rawHtml) return [];
  const cleaned = normalizeFeedHtmlInput(rawHtml)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|noscript|svg|canvas|form|button|nav|footer)\b[\s\S]*?<\/\1>/gi, "");

  const blocks = [];
  const seenTexts = new Set();
  const seenImages = new Set();

  // Tokenize meaningful block elements in document reading order
  const tokenRe =
    /<(h[1-4]|blockquote|pre|ul|ol|p|img)\b([^>]*)>([\s\S]*?)<\/\1>|<img\b([^>]*?)\/?>/gi;
  let match;

  while ((match = tokenRe.exec(cleaned)) !== null && blocks.length < maxBlocks) {
    if (!match[1]) {
      // Self-closing <img ... />
      const attrs = match[4] || "";
      const srcM = attrs.match(/\b(?:data-original|data-actualsrc|data-src|src)=["']([^"'\s>]+)["']/i);
      const imgUrl = resolveHttpsImageUrl(srcM?.[1], baseUrl);
      if (imgUrl && !seenImages.has(imgUrl) && seenImages.size < 6) {
        seenImages.add(imgUrl);
        blocks.push({ type: "img", src: imgUrl });
      }
      continue;
    }

    const tag = match[1].toLowerCase();
    const attrs = match[2] || "";
    const inner = match[3] || "";

    if (/\b(?:class|id)=["'][^"']*(?:ad-|ads-|recommend|related|share|copyright|qrcode|toolbar|comment)[^"']*["']/i.test(attrs)) {
      continue;
    }

    // Check inline images inside <p>
    const innerImgs = [...inner.matchAll(/<img\b[^>]*?\b(?:data-original|data-actualsrc|data-src|src)=["']([^"'\s>]+)["'][^>]*>/gi)];

    if (tag === "pre") {
      const code = decodeHtmlEntities(inner.replace(/<[^>]+>/g, "")).trim();
      if (code.length >= 4) {
        blocks.push({ type: "code", text: code.slice(0, 2400) });
      }
      continue;
    }

    if (tag === "ul" || tag === "ol") {
      const liMatches = [...inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)];
      const items = liMatches
        .map((m) => cleanInlineText(m[1]))
        .filter((s) => s.length >= 3 && !NOISE_LINE_RE.test(s))
        .slice(0, 12);
      if (items.length > 0) {
        blocks.push({ type: "li", items });
      }
      continue;
    }

    if (tag.startsWith("h")) {
      const heading = cleanInlineText(inner);
      if (heading.length >= 2 && heading.length <= 120 && !NOISE_LINE_RE.test(heading) && !seenTexts.has(heading)) {
        seenTexts.add(heading);
        blocks.push({ type: "h", text: heading });
      }
      continue;
    }

    if (tag === "blockquote") {
      const quote = cleanInlineText(inner);
      if (quote.length >= 6 && !seenTexts.has(quote)) {
        seenTexts.add(quote);
        blocks.push({ type: "quote", text: quote });
      }
      continue;
    }

    // <p>
    const text = cleanInlineText(inner);
    if (text.length >= 4 && !NOISE_LINE_RE.test(text) && !seenTexts.has(text)) {
      seenTexts.add(text);
      blocks.push({ type: "p", text });
    }

    for (const im of innerImgs) {
      const imgUrl = resolveHttpsImageUrl(im[1], baseUrl);
      if (imgUrl && !seenImages.has(imgUrl) && seenImages.size < 6) {
        seenImages.add(imgUrl);
        blocks.push({ type: "img", src: imgUrl });
      }
    }
  }

  // Fallback if page used <div>/<br> instead of <p>
  if (blocks.filter((b) => b.type === "p" || b.type === "li").length === 0) {
    const fallbackParas = htmlToParagraphs(cleaned, 20).filter((p) => !NOISE_LINE_RE.test(p));
    for (const p of fallbackParas) {
      blocks.push({ type: "p", text: p });
    }
    const leadImg = extractFirstImageUrl(cleaned, baseUrl);
    if (leadImg && !seenImages.has(leadImg)) {
      blocks.unshift({ type: "img", src: leadImg });
    }
  }

  return blocks;
}

/**
 * Isolates main article container from a full web page HTML document
 * (supports Sina, Chinanews, ITHome, Eastmoney, ThePaper, 36kr, QbitAI, OSChina, Solidot & generic `<article>`).
 */
export function extractReadableArticleFromHtml(fullHtml, pageUrl = "") {
  const html = String(fullHtml || "");
  if (!html) return [];

  // 1. Check embedded SSR JSON rich HTML payloads (e.g. 36kr widgetContent / Next.js content)
  const jsonHtmlMatch = html.match(
    /"(?:widgetContent|contentHtml|article_content|content_rendered)"\s*:\s*"((?:\\.|[^"\\]){40,})"/,
  );
  if (jsonHtmlMatch?.[1]) {
    try {
      const decodedStr = JSON.parse(`"${jsonHtmlMatch[1]}"`);
      const blocks = extractHtmlToBlocks(decodedStr, pageUrl);
      if (blocks.length >= 2) return blocks;
    } catch {}
  }

  // 2. Strip non-content head/scripts/nav/sidebars before container isolation
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = (bodyMatch ? bodyMatch[1] : html)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|iframe|header|footer|nav|aside)\b[\s\S]*?<\/\1>/gi, "");

  // 3. Known high-precision domestic & tech media article container patterns
  const containerPatterns = [
    /<div\b[^>]*\bid=["'](?:artibody|article|paragraph|ContentBody|article_content|cnblogs_post_body)["'][^>]*>([\s\S]*)/i,
    /<div\b[^>]*\bclass=["'][^"']*(?:post_content|articleDetailContent|article-detail|article__content|entry-content|markdown-body|left_zw|index_cententWrap|news_txt|p_mainnew|article-content)[^"']*["'][^>]*>([\s\S]*)/i,
    /<article\b[^>]*>([\s\S]*?)<\/article>/i,
    /<main\b[^>]*>([\s\S]*?)<\/main>/i,
  ];

  for (const pattern of containerPatterns) {
    const m = bodyHtml.match(pattern);
    if (m?.[1]) {
      // Stop before common trailing comment / recommendation sections
      const slice = m[1].split(
        /<div\b[^>]*\b(?:id|class)=["'][^"']*(?:comment|related|recommend|footer|share-box|hot-news|app-guide)[^"']*["']/i,
      )[0];
      const blocks = extractHtmlToBlocks(slice, pageUrl);
      const textLen = blocks.reduce((sum, b) => sum + (b.text?.length || 0), 0);
      if (blocks.length >= 2 || textLen >= 90) {
        return blocks;
      }
    }
  }

  // 4. Generic paragraph extraction across cleaned body
  return extractHtmlToBlocks(bodyHtml, pageUrl);
}

/**
 * Parses Markdown (GitHub README, Juejin mark_content, or Jina Reader Markdown) into clean blocks.
 */
export function parseMarkdownToBlocks(markdown, { rawBaseUrl = "", maxBlocks = 48 } = {}) {
  let md = String(markdown || "").replace(/\r\n/g, "\n");
  if (!md.trim()) return [];

  // Strip Jina Reader metadata header if present
  if (md.startsWith("Title:") && md.includes("Markdown Content:")) {
    md = md.split("Markdown Content:").slice(1).join("Markdown Content:");
  }

  // Convert inline HTML tags sometimes embedded inside GitHub READMEs
  md = md
    .replace(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi, (_, src) => `\n![](${src})\n`)
    .replace(/<\/?(?:div|p|center|picture|source|span|sup|sub|kbd|details|summary)\b[^>]*>/gi, "\n");

  const lines = md.split("\n");
  const blocks = [];
  let inCode = false;
  let codeLines = [];
  let listItems = [];
  let paraLines = [];
  const seenImgs = new Set();

  const flushPara = () => {
    if (!paraLines.length) return;
    const text = paraLines
      .join(" ")
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*([^*]+)\*/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    paraLines = [];
    if (text.length >= 4 && !NOISE_LINE_RE.test(text)) {
      blocks.push({ type: "p", text });
    }
  };

  const flushList = () => {
    if (!listItems.length) return;
    blocks.push({ type: "li", items: listItems.slice(0, 14) });
    listItems = [];
  };

  for (const rawLine of lines) {
    if (blocks.length >= maxBlocks) break;
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("```")) {
      flushPara();
      flushList();
      if (inCode) {
        const code = codeLines.join("\n").trim();
        if (code) blocks.push({ type: "code", text: code.slice(0, 2200) });
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }

    if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) {
      flushPara();
      flushList();
      continue;
    }

    // Skip lines composed purely of shield badges
    if (/^(?:\[!\[[^\]]*\]\([^)]+\)\]\([^)]+\)\s*)+$/.test(trimmed)) {
      continue;
    }

    // Standalone image
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
    if (imgMatch) {
      flushPara();
      flushList();
      const resolved = resolveHttpsImageUrl(imgMatch[2], rawBaseUrl);
      if (resolved && !seenImgs.has(resolved) && seenImgs.size < 5) {
        seenImgs.add(resolved);
        blocks.push({ type: "img", src: resolved, alt: imgMatch[1] || "" });
      }
      continue;
    }

    // Heading
    const hMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (hMatch) {
      flushPara();
      flushList();
      const hText = hMatch[1]
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[*_`#]/g, "")
        .trim();
      if (hText) blocks.push({ type: "h", text: hText });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      flushPara();
      flushList();
      const qText = trimmed
        .replace(/^>+\s*/, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .trim();
      if (qText.length >= 4) blocks.push({ type: "quote", text: qText });
      continue;
    }

    // Bullet / numbered list
    const liMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);
    if (liMatch) {
      flushPara();
      const itemText = liMatch[1]
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .trim();
      if (itemText.length >= 2) listItems.push(itemText);
      continue;
    }

    flushList();
    paraLines.push(trimmed);
  }

  flushPara();
  flushList();
  return blocks;
}

/* =========================================================================
 * 3. Lightweight List Parsers (Metadata Only — Zero Detail Saved Locally!)
 * ========================================================================= */
function readXmlTag(block, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(":", "\\:");
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
    const m = block.match(re);
    if (m && m[1] !== undefined) return stripCdata(m[1]);
  }
  return "";
}

function readXmlLink(block, isAtom) {
  if (isAtom) {
    const alt = block.match(
      /<link\b[^>]*?\brel=["']alternate["'][^>]*?\bhref=["']([^"']+)["'][^>]*\/?>/i,
    );
    if (alt?.[1]) return decodeHtmlEntities(alt[1].trim());
    const hrefFirst = block.match(/<link\b[^>]*?\bhref=["']([^"']+)["'][^>]*\/?>/i);
    if (hrefFirst?.[1]) return decodeHtmlEntities(hrefFirst[1].trim());
  }
  const direct = readXmlTag(block, ["link", "guid"]);
  if (/^https?:\/\//i.test(direct)) return decodeHtmlEntities(direct);
  const anyHref = block.match(/<link\b[^>]*?\bhref=["']([^"']+)["']/i);
  return anyHref?.[1] ? decodeHtmlEntities(anyHref[1].trim()) : "";
}

export function parseXmlFeed(
  xml,
  { boardId, defaultSource = "RSS", feedUrl = "", limit = 24 } = {},
) {
  const text = String(xml || "");
  if (!text.includes("<")) return [];

  const feedTitleMatch = text.match(
    /<(?:channel|feed)\b[\s\S]*?<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i,
  );
  const channelTitle = decodeHtmlEntities(stripCdata(feedTitleMatch?.[1] || ""))
    .replace(/\s+/g, " ")
    .trim();
  const sourceLabel = defaultSource || channelTitle || "RSS";

  const atomEntries = [...text.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  const rssItems = [...text.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const isAtom = atomEntries.length > 0 && rssItems.length === 0;
  const blocks = (isAtom ? atomEntries : rssItems).slice(0, limit);

  const out = [];
  blocks.forEach((m, idx) => {
    const block = m[1];
    const rawTitle = readXmlTag(block, ["title"]);
    const title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ""))
      .replace(/\s+/g, " ")
      .trim();
    if (!title) return;

    const url = readXmlLink(block, isAtom);
    const dateRaw = readXmlTag(block, ["pubDate", "published", "updated", "dc:date"]);
    const time = parseTimestamp(dateRaw, Date.now() - idx * 60_000);

    out.push({
      id: stableHashId(boardId || "rss", url || title),
      boardId,
      source: sourceLabel,
      time,
      hot: false,
      isEn: detectIsEnglish(title),
      title,
      url,
      detailMeta: feedUrl ? { kind: "rss-item", feedUrl } : undefined,
    });
  });

  return out;
}

export function parseRss2JsonPayload(
  data,
  { boardId, defaultSource = "RSS", feedUrl = "" } = {},
) {
  if (!data || data.status !== "ok" || !Array.isArray(data.items)) return [];
  const feedTitle = data.feed?.title?.trim() || defaultSource;
  return data.items
    .map((item, idx) => {
      const title = decodeHtmlEntities(item.title || "").replace(/\s+/g, " ").trim();
      if (!title) return null;
      return {
        id: stableHashId(boardId || "rss", item.link || item.guid || title),
        boardId,
        source: defaultSource || feedTitle,
        time: parseTimestamp(item.pubDate, Date.now() - idx * 60_000),
        hot: false,
        isEn: detectIsEnglish(title),
        title,
        url: item.link || "",
        detailMeta: feedUrl ? { kind: "rss-item", feedUrl } : undefined,
      };
    })
    .filter(Boolean);
}

export function parseWallstreetcnArticles(json) {
  const items = json?.data?.items;
  if (!Array.isArray(items)) return [];
  return items
    .map((entry) => {
      const res = entry.resource || entry;
      const type = entry.resource_type || "article";
      if (type !== "article" && !res?.content_short && !res?.title) return null;
      const id = res?.id;
      const title = decodeHtmlEntities(res?.title || "").trim();
      if (!id || !title) return null;
      const author = res.author?.display_name ? `华尔街见闻 · ${res.author.display_name}` : "华尔街见闻";
      return {
        id: `wscn-art-${id}`,
        boardId: "finance",
        source: author,
        time: parseTimestamp(res.display_time),
        hot: Boolean(res.is_Calendar || res.score >= 2 || /央行|美联储|重磅|突发|暴涨|暴跌/.test(title)),
        isEn: false,
        title,
        url: res.uri || `https://wallstreetcn.com/articles/${id}`,
        detailMeta: { kind: "wscn-article", articleId: String(id) },
      };
    })
    .filter(Boolean);
}

export function parseEastmoneyFastNews(json) {
  const list = json?.data?.fastNewsList;
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      const title = decodeHtmlEntities(item.title || "").trim();
      if (!title) return null;
      return {
        id: `em-${item.code || stableHashId("em", title)}`,
        boardId: "finance",
        source: "东方财富财经",
        time: parseTimestamp(item.showTime),
        hot: Number(item.level || 0) >= 1 || /重磅|突发|央行|工信部|证监会/.test(title),
        isEn: false,
        title,
        url: item.code
          ? `https://finance.eastmoney.com/a/${item.code}.html`
          : "https://kuaixun.eastmoney.com/",
      };
    })
    .filter(Boolean);
}

export function parseSinaRollNews(json, boardId = "china") {
  const list = json?.result?.data;
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      const title = decodeHtmlEntities(item.title || "").trim();
      if (!title) return null;
      const media =
        decodeHtmlEntities(item.media_name || "").trim() ||
        (boardId === "finance" ? "新浪财经" : "国内要闻");
      return {
        id: `sina-${item.docid || item.oid || stableHashId("sina", title)}`,
        boardId,
        source: media,
        time: parseTimestamp(item.ctime || item.intime),
        hot: /国务院|央行|发改委|工信部|新华社|重大|突发/.test(`${media} ${title}`),
        isEn: false,
        title,
        url: item.url || item.wapurl || "https://news.sina.com.cn/china/",
      };
    })
    .filter(Boolean);
}

export function parseGitHubTrendingHtml(html) {
  const articles = [
    ...String(html || "").matchAll(
      /<article\b[^>]*class=["'][^"']*Box-row[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi,
    ),
  ];
  if (!articles.length) return [];

  return articles
    .slice(0, 25)
    .map((m, idx) => {
      const block = m[1];
      const h2Match = block.match(
        /<h2\b[^>]*>[\s\S]*?<a\b[^>]*href=["']\/([^"'/?#]+\/[^"'/?#]+)["']/i,
      );
      const slug = h2Match?.[1]?.trim();
      if (!slug) return null;

      const descMatch = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
      const desc = decodeHtmlEntities((descMatch?.[1] || "").replace(/<[^>]+>/g, ""))
        .replace(/\s+/g, " ")
        .trim();

      const langMatch = block.match(
        /itemprop=["']programmingLanguage["'][^>]*>([\s\S]*?)<\/span>/i,
      );
      const lang = decodeHtmlEntities(langMatch?.[1] || "").trim() || "Code";

      const starMatch = block.match(/\/stargazers["'][^>]*>[\s\S]*?([\d,]+)\s*<\/a>/i);
      const stars = (starMatch?.[1] || "").trim() || "—";

      const todayMatch = block.match(/([\d,]+)\s+stars\s+today/i);
      const todayNum = todayMatch?.[1] ? `+${todayMatch[1]}` : "Trending";

      return {
        id: `gh-${slug.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}`,
        boardId: "github",
        source: `GitHub · ${lang}`,
        time: Date.now() - idx * 60_000,
        hot: idx < 3,
        isEn: detectIsEnglish(desc || slug),
        title: desc ? `${slug} — ${desc}` : slug,
        signal: { text: `★ ${todayNum}`, type: "star" },
        repo: {
          slug,
          lang,
          stars,
          today: todayNum,
          cmd: `git clone https://github.com/${slug}.git`,
        },
        url: `https://github.com/${slug}`,
        detailMeta: { kind: "github-repo", slug, tagline: desc },
      };
    })
    .filter(Boolean);
}

export function parseGitHubSearchRepos(json) {
  const items = json?.items;
  if (!Array.isArray(items)) return [];
  return items.slice(0, 25).map((repo, idx) => {
    const slug = repo.full_name || "github/repo";
    const desc = (repo.description || "").trim();
    const stars = Number(repo.stargazers_count || 0).toLocaleString("en-US");
    const lang = repo.language || "Code";
    return {
      id: `ghs-${repo.id || slug}`,
      boardId: "github",
      source: `GitHub · ${lang}`,
      time: parseTimestamp(repo.pushed_at || repo.created_at, Date.now() - idx * 60_000),
      hot: idx < 3,
      isEn: detectIsEnglish(desc || slug),
      title: desc ? `${slug} — ${desc}` : slug,
      signal: { text: `★ ${stars}`, type: "star" },
      repo: {
        slug,
        lang,
        stars,
        today: "高星项目",
        cmd: `git clone https://github.com/${slug}.git`,
      },
      url: repo.html_url || `https://github.com/${slug}`,
      detailMeta: { kind: "github-repo", slug, tagline: desc },
    };
  });
}

export function parseZhihuHotList(json) {
  const list = json?.data;
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 25)
    .map((entry, idx) => {
      const target = entry.target || {};
      const title = decodeHtmlEntities(target.title || target.title_area?.text || "").trim();
      if (!title) return null;
      const heat = String(entry.detail_text || "").trim();
      const qid = target.id || "";

      return {
        id: `zhihu-${qid || stableHashId("zh", title)}`,
        boardId: "hot",
        source: `知乎热榜 #${idx + 1}`,
        time: Date.now() - idx * 45_000,
        hot: idx < 3,
        isEn: false,
        title,
        signal: heat ? { text: heat.replace(/\s*热度$/, ""), type: "neutral" } : undefined,
        url: qid ? `https://www.zhihu.com/question/${qid}` : "https://www.zhihu.com/hot",
        detailMeta: { kind: "hot-topic", topic: title, zhihuId: String(qid || "") },
      };
    })
    .filter(Boolean);
}

export function parseBaiduHotBoard(json) {
  const cards = json?.data?.cards;
  if (!Array.isArray(cards) || !cards.length) return [];
  let rawItems = cards[0]?.content || [];
  if (Array.isArray(rawItems[0]?.content)) {
    rawItems = rawItems[0].content;
  }
  if (!Array.isArray(rawItems)) return [];

  return rawItems
    .filter((it) => !it.isTop)
    .slice(0, 25)
    .map((it, idx) => {
      const title = decodeHtmlEntities(it.word || it.query || "").trim();
      if (!title) return null;
      const score = it.hotScore ? `${Math.round(Number(it.hotScore) / 10000)}万` : "";
      return {
        id: `bdhot-${stableHashId("bd", title)}`,
        boardId: "hot",
        source: `百度热搜 #${idx + 1}`,
        time: Date.now() - idx * 50_000,
        hot: idx < 3,
        isEn: false,
        title,
        signal: score ? { text: `${score}热`, type: "neutral" } : undefined,
        url: it.rawUrl || it.url || `https://www.baidu.com/s?wd=${encodeURIComponent(title)}`,
        detailMeta: {
          kind: "hot-topic",
          topic: title,
          leadSummary: decodeHtmlEntities(it.desc || "").trim(),
        },
      };
    })
    .filter(Boolean);
}

export function parseWeiboHotSearch(json) {
  const list = json?.data?.realtime;
  if (!Array.isArray(list)) return [];
  return list
    .filter((it) => !it.is_ad)
    .slice(0, 20)
    .map((it, idx) => {
      const title = decodeHtmlEntities(it.note || it.word || "").trim();
      if (!title) return null;
      const num = it.num ? `${Math.round(Number(it.num) / 10000)}万` : "";
      return {
        id: `wb-${stableHashId("wb", title)}`,
        boardId: "hot",
        source: `微博热搜 #${idx + 1}`,
        time: Date.now() - idx * 55_000,
        hot: idx < 3 || it.label_name === "沸" || it.label_name === "爆",
        isEn: false,
        title,
        signal: num ? { text: num, type: "neutral" } : undefined,
        url: `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${title}#`)}`,
        detailMeta: { kind: "hot-topic", topic: title },
      };
    })
    .filter(Boolean);
}

export function parseV2exHotTopics(json) {
  if (!Array.isArray(json)) return [];
  return json.slice(0, 22).map((t) => {
    const title = decodeHtmlEntities(t.title || "").trim();
    const nodeName = t.node?.title ? `V2EX · ${t.node.title}` : "V2EX 热议";
    return {
      id: `v2ex-${t.id}`,
      boardId: "dev",
      source: nodeName,
      time: parseTimestamp(t.created),
      hot: Number(t.replies || 0) >= 80,
      isEn: detectIsEnglish(title),
      title,
      signal: t.replies ? { text: `💬 ${t.replies}`, type: "neutral" } : undefined,
      url: t.url || `https://www.v2ex.com/t/${t.id}`,
      detailMeta: { kind: "v2ex", topicId: String(t.id) },
    };
  });
}

export function parseJuejinRank(json) {
  const list = json?.data;
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 20)
    .map((row, idx) => {
      const c = row.content || {};
      const title = decodeHtmlEntities(c.title || "").trim();
      if (!title || !c.content_id) return null;
      const author = row.author?.name ? ` · ${row.author.name}` : "";
      return {
        id: `jj-${c.content_id}`,
        boardId: "dev",
        source: `稀土掘金${author}`,
        time: parseTimestamp(c.ctime, Date.now() - idx * 60_000),
        hot: idx < 3,
        isEn: false,
        title,
        url: `https://juejin.cn/post/${c.content_id}`,
        detailMeta: { kind: "juejin", articleId: String(c.content_id) },
      };
    })
    .filter(Boolean);
}

export function parseHnAlgolia(json, boardId = "hn") {
  const hits = json?.hits;
  if (!Array.isArray(hits)) return [];
  return hits
    .map((hit) => {
      const title = decodeHtmlEntities(hit.title || hit.story_title || "").trim();
      if (!title) return null;
      const pts = Number(hit.points || 0);
      const hnUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
      let host = "news.ycombinator.com";
      if (hit.url) {
        try {
          host = new URL(hit.url).hostname.replace(/^www\./, "");
        } catch {}
      }

      return {
        id: `hn-${hit.objectID}`,
        boardId,
        source: `HN · ${host}`,
        time: parseTimestamp(hit.created_at_i),
        hot: pts >= 250,
        isEn: detectIsEnglish(title),
        title,
        signal: pts ? { text: `▲ ${pts}`, type: "neutral" } : undefined,
        url: hit.url || hnUrl,
        detailMeta: { kind: "hn", itemId: String(hit.objectID) },
      };
    })
    .filter(Boolean);
}

export function parseHuggingFacePapers(json) {
  if (!Array.isArray(json)) return [];
  return json
    .slice(0, 22)
    .map((entry, idx) => {
      const p = entry.paper || entry;
      const id = p.id || "";
      const title = decodeHtmlEntities(entry.title || p.title || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!title) return null;
      const upvotes = Number(p.upvotes ?? entry.numComments ?? 0);

      return {
        id: `hfp-${id || stableHashId("hf", title)}`,
        boardId: "papers",
        source: "HF Daily Papers",
        time: parseTimestamp(entry.publishedAt || p.publishedAt, Date.now() - idx * 60_000),
        hot: upvotes >= 40 || idx < 2,
        isEn: detectIsEnglish(title),
        title,
        signal: upvotes > 0 ? { text: `▲ ${upvotes}`, type: "star" } : undefined,
        url: id ? `https://huggingface.co/papers/${id}` : "https://huggingface.co/papers",
        detailMeta: id ? { kind: "hf-paper", paperId: String(id) } : undefined,
      };
    })
    .filter(Boolean);
}

export function parseBlockBeatsArticles(json) {
  const rows = json?.data?.data || json?.data;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((item) => {
      const title = decodeHtmlEntities(item.title || "").trim();
      if (!title) return null;
      const url = item.link || item.url || `https://www.theblockbeats.info/flash/${item.id || ""}`;
      return {
        id: `bb-${item.id || stableHashId("bb", title)}`,
        boardId: "crypto",
        source: "律动 BlockBeats",
        time: parseTimestamp(item.create_time || item.add_time),
        hot: /ETF|美联储|突破|新高|黑客|重磅/i.test(title),
        isEn: detectIsEnglish(title),
        title,
        url,
        detailMeta: { kind: "blockbeats", flashId: String(item.id || "") },
      };
    })
    .filter(Boolean);
}

export function dedupeAndSortArticles(items, limit = 38) {
  const seenKeys = new Set();
  const unique = [];

  const sorted = [...(items || [])].sort((a, b) => (b.time || 0) - (a.time || 0));
  for (const item of sorted) {
    if (!item?.title) continue;
    const normKey = item.title
      .toLowerCase()
      .replace(/[\s\p{P}\p{S}]+/gu, "")
      .slice(0, 32);
    if (!normKey || seenKeys.has(normKey)) continue;
    seenKeys.add(normKey);
    unique.push(item);
    if (unique.length >= limit) break;
  }
  return unique;
}

/* =========================================================================
 * 4. Network Transport & List Fetchers
 * ========================================================================= */
export function createHttpClient(taoInstance, isHostConnectedFn) {
  return async function httpRequest(url, init = {}) {
    const timeoutMs = init.timeoutMs ?? 7500;
    const method = init.method ?? "GET";
    const headers = {
      Accept: "application/json, application/xml, text/xml, text/html, text/plain, */*",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
      ...(init.headers || {}),
    };

    const useHost = Boolean(isHostConnectedFn?.() && taoInstance?.http?.fetch);
    if (useHost) {
      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout (${timeoutMs}ms)`)), timeoutMs);
      });
      try {
        const res = await Promise.race([
          taoInstance.http.fetch(url, {
            method,
            headers,
            body: init.body,
          }),
          timeoutPromise,
        ]);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.body;
      } finally {
        clearTimeout(timer);
      }
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const fetchHeaders = { ...headers };
      delete fetchHeaders["User-Agent"];
      const res = await fetch(url, {
        method,
        headers: fetchHeaders,
        body: init.body,
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  };
}

async function fetchJson(httpRequest, url, init = {}) {
  const raw = await httpRequest(url, init);
  return JSON.parse(raw);
}

async function collectSettled(tasks) {
  const results = await Promise.allSettled(tasks.map((fn) => fn()));
  const merged = [];
  for (const r of results) {
    if (r.status === "fulfilled" && Array.isArray(r.value)) {
      merged.push(...r.value);
    }
  }
  return merged;
}

export async function fetchCustomRssBoard(board, httpRequest) {
  const feedUrl = board.rss;
  if (!feedUrl) return [];

  try {
    const xml = await httpRequest(feedUrl, { timeoutMs: 6500 });
    const parsed = parseXmlFeed(xml, {
      boardId: board.id,
      defaultSource: board.name,
      feedUrl,
      limit: 25,
    });
    if (parsed.length > 0) return parsed;
  } catch {
    // Fallback to universal rss2json gateway
  }

  const gatewayUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feedUrl)}`;
  const json = await fetchJson(httpRequest, gatewayUrl, { timeoutMs: 7000 });
  const items = parseRss2JsonPayload(json, {
    boardId: board.id,
    defaultSource: board.name,
    feedUrl,
  });
  if (!items.length) throw new Error("无法解析该 RSS 订阅源");
  return items;
}

export async function fetchBoardArticles(board, httpRequest) {
  if (!board) return [];
  if (board.rss) {
    return dedupeAndSortArticles(await fetchCustomRssBoard(board, httpRequest), 30);
  }

  let items = [];

  switch (board.id) {
    case "china": {
      items = await collectSettled([
        async () =>
          parseSinaRollNews(
            await fetchJson(
              httpRequest,
              "https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2510&k=&num=25&page=1",
            ),
            "china",
          ),
        async () =>
          parseXmlFeed(
            await httpRequest("https://www.chinanews.com.cn/rss/scroll-news.xml"),
            { boardId: "china", defaultSource: "中新网要闻", limit: 20 },
          ),
      ]);
      break;
    }

    case "finance": {
      items = await collectSettled([
        async () =>
          parseWallstreetcnArticles(
            await fetchJson(
              httpRequest,
              "https://api-one-wscn.awtmt.com/apiv1/content/information-flow?channel=global&accept=article&limit=25",
            ),
          ),
        async () =>
          parseSinaRollNews(
            await fetchJson(
              httpRequest,
              "https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&k=&num=22&page=1",
            ),
            "finance",
          ),
        async () =>
          parseEastmoneyFastNews(
            await fetchJson(
              httpRequest,
              "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&pageSize=20&pageIndex=1",
            ),
          ),
      ]);
      break;
    }

    case "tech": {
      items = await collectSettled([
        async () =>
          parseXmlFeed(await httpRequest("https://www.ithome.com/rss/"), {
            boardId: "tech",
            defaultSource: "IT之家",
            feedUrl: "https://www.ithome.com/rss/",
            limit: 16,
          }),
        async () =>
          parseXmlFeed(await httpRequest("https://sspai.com/feed"), {
            boardId: "tech",
            defaultSource: "少数派",
            feedUrl: "https://sspai.com/feed",
            limit: 12,
          }),
        async () =>
          parseXmlFeed(await httpRequest("https://36kr.com/feed"), {
            boardId: "tech",
            defaultSource: "36氪",
            feedUrl: "https://36kr.com/feed",
            limit: 14,
          }),
        async () =>
          parseXmlFeed(await httpRequest("https://www.solidot.org/index.rss"), {
            boardId: "tech",
            defaultSource: "Solidot",
            feedUrl: "https://www.solidot.org/index.rss",
            limit: 10,
          }),
      ]);
      break;
    }

    case "ai": {
      items = await collectSettled([
        async () =>
          parseXmlFeed(await httpRequest("https://www.qbitai.com/feed"), {
            boardId: "ai",
            defaultSource: "量子位",
            feedUrl: "https://www.qbitai.com/feed",
            limit: 15,
          }),
        async () =>
          parseXmlFeed(await httpRequest("https://www.jiqizhixin.com/rss"), {
            boardId: "ai",
            defaultSource: "机器之心",
            feedUrl: "https://www.jiqizhixin.com/rss",
            limit: 15,
          }),
        async () =>
          parseXmlFeed(await httpRequest("https://openai.com/news/rss.xml"), {
            boardId: "ai",
            defaultSource: "OpenAI",
            feedUrl: "https://openai.com/news/rss.xml",
            limit: 10,
          }),
        async () =>
          parseHnAlgolia(
            await fetchJson(
              httpRequest,
              "https://hn.algolia.com/api/v1/search_by_date?tags=story&query=AI%20OR%20LLM%20OR%20Claude%20OR%20MCP%20OR%20DeepSeek%20OR%20Qwen&numericFilters=points>25&hitsPerPage=14",
            ),
            "ai",
          ),
      ]);
      break;
    }

    case "github": {
      try {
        const html = await httpRequest("https://github.com/trending?since=daily", {
          timeoutMs: 7000,
        });
        items = parseGitHubTrendingHtml(html);
      } catch {
        items = [];
      }
      if (!items.length) {
        const sinceDate = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
        const json = await fetchJson(
          httpRequest,
          `https://api.github.com/search/repositories?q=created:>${sinceDate}&sort=stars&order=desc&per_page=25`,
          { timeoutMs: 7000 },
        );
        items = parseGitHubSearchRepos(json);
      }
      break;
    }

    case "hot": {
      items = await collectSettled([
        async () =>
          parseZhihuHotList(
            await fetchJson(
              httpRequest,
              "https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=22",
            ),
          ),
        async () =>
          parseBaiduHotBoard(
            await fetchJson(
              httpRequest,
              "https://top.baidu.com/api/board?platform=wise&tab=realtime",
            ),
          ),
        async () =>
          parseWeiboHotSearch(
            await fetchJson(httpRequest, "https://weibo.com/ajax/side/hotSearch"),
          ),
      ]);
      break;
    }

    case "dev": {
      items = await collectSettled([
        async () =>
          parseJuejinRank(
            await fetchJson(
              httpRequest,
              "https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot",
            ),
          ),
        async () =>
          parseV2exHotTopics(
            await fetchJson(httpRequest, "https://www.v2ex.com/api/topics/hot.json"),
          ),
        async () =>
          parseXmlFeed(await httpRequest("https://www.oschina.net/news/rss"), {
            boardId: "dev",
            defaultSource: "开源中国",
            feedUrl: "https://www.oschina.net/news/rss",
            limit: 14,
          }),
      ]);
      break;
    }

    case "hn": {
      items = parseHnAlgolia(
        await fetchJson(
          httpRequest,
          "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=28",
        ),
        "hn",
      );
      break;
    }

    case "crypto": {
      items = await collectSettled([
        async () =>
          parseBlockBeatsArticles(
            await fetchJson(
              httpRequest,
              "https://api.theblockbeats.news/v1/open-api/open-information?size=20&page=1",
            ),
          ),
        async () =>
          parseBlockBeatsArticles(
            await fetchJson(
              httpRequest,
              "https://api.theblockbeats.news/v1/open-api/open-flash?size=20&page=1",
            ),
          ),
        async () =>
          parseXmlFeed(await httpRequest("https://cointelegraph.com/rss"), {
            boardId: "crypto",
            defaultSource: "CoinTelegraph",
            feedUrl: "https://cointelegraph.com/rss",
            limit: 14,
          }),
      ]);
      break;
    }

    case "papers": {
      items = await collectSettled([
        async () =>
          parseHuggingFacePapers(
            await fetchJson(httpRequest, "https://huggingface.co/api/daily_papers?limit=24"),
          ),
        async () =>
          parseXmlFeed(
            await httpRequest(
              "https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.CL&sortBy=submittedDate&sortOrder=descending&max_results=18",
            ),
            {
              boardId: "papers",
              defaultSource: "ArXiv CS.AI",
              feedUrl:
                "https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.CL&sortBy=submittedDate&sortOrder=descending&max_results=18",
              limit: 18,
            },
          ),
      ]);
      break;
    }

    default:
      items = [];
  }

  const normalized = dedupeAndSortArticles(items, 38);
  if (!normalized.length) {
    throw new Error(`${board.name} 实时源暂不可达`);
  }
  return normalized;
}

/* =========================================================================
 * 5. On-Demand Live Network Full-Detail Fetchers (Never Persisted Locally!)
 * ========================================================================= */
function hasSufficientBlocks(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return false;
  const charCount = blocks.reduce((sum, b) => {
    if (b.text) return sum + b.text.length;
    if (b.items) return sum + b.items.join("").length;
    return sum;
  }, 0);
  return charCount >= 45 || blocks.length >= 2;
}

function decodeBase64Utf8(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(clean, "base64").toString("utf8");
  }
  const bin = atob(clean);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

async function fetchViaJinaReader(targetUrl, httpRequest) {
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return [];
  const jinaUrl = `https://r.jina.ai/${targetUrl}`;
  const md = await httpRequest(jinaUrl, {
    timeoutMs: 9000,
    headers: {
      Accept: "text/plain",
      "X-No-Cache": "true",
    },
  });
  return parseMarkdownToBlocks(md, { rawBaseUrl: targetUrl });
}

async function fetchSingleFeedEntryBlocks(feedUrl, targetUrl, targetTitle, httpRequest) {
  if (!feedUrl) return [];
  try {
    const xml = await httpRequest(feedUrl, { timeoutMs: 6500 });
    const entries = [
      ...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi),
      ...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi),
    ];
    for (const m of entries) {
      const block = m[1];
      const title = decodeHtmlEntities(readXmlTag(block, ["title"]).replace(/<[^>]+>/g, "")).trim();
      const link = readXmlLink(block, block.includes("<published") || block.includes("<updated"));
      if ((targetUrl && link === targetUrl) || (targetTitle && title === targetTitle)) {
        const rawBody = readXmlTag(block, [
          "content:encoded",
          "content",
          "description",
          "summary",
        ]);
        const blocks = extractHtmlToBlocks(rawBody, targetUrl || feedUrl);
        if (blocks.length) return blocks;
      }
    }
  } catch {}

  try {
    const gw = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feedUrl)}`;
    const data = await fetchJson(httpRequest, gw, { timeoutMs: 6500 });
    for (const it of data?.items || []) {
      const t = decodeHtmlEntities(it.title || "").trim();
      if ((targetUrl && it.link === targetUrl) || (targetTitle && t === targetTitle)) {
        const blocks = extractHtmlToBlocks(it.content || it.description || "", targetUrl);
        if (blocks.length) return blocks;
      }
    }
  } catch {}
  return [];
}

export async function extractWebPageDetail(url, httpRequest, fallbackFeedUrl = "", title = "") {
  // 1) Try direct SSR HTML extraction first (ultra-fast for whitelisted domestic & tech media)
  if (url && /^https?:\/\//i.test(url)) {
    try {
      const html = await httpRequest(url, { timeoutMs: 7000 });
      const blocks = extractReadableArticleFromHtml(html, url);
      if (hasSufficientBlocks(blocks)) return blocks;
    } catch {
      // Domain may not be in networkAllow or requires JS rendering -> proceed to Tier 2
    }
  }

  // 2) If item originated from an RSS/Atom feed with full <content:encoded> (e.g. 36kr / Solidot / Blogs)
  if (fallbackFeedUrl) {
    const rssBlocks = await fetchSingleFeedEntryBlocks(fallbackFeedUrl, url, title, httpRequest);
    if (hasSufficientBlocks(rssBlocks)) return rssBlocks;
  }

  // 3) Universal Jina Reader Markdown extraction (works across ANY external domain!)
  const jinaBlocks = await fetchViaJinaReader(url, httpRequest);
  if (jinaBlocks.length) return jinaBlocks;

  throw new Error("未能获取到正文内容");
}

export function parseBaiduNewsSearchHtml(html) {
  const str = String(html || "");
  const results = [];
  const cardRe =
    /<div\b[^>]*class=["'][^"']*result-op\s+c-container[^"']*["'][^>]*>([\s\S]*?)(?=<div\b[^>]*class=["'][^"']*result-op\s+c-container|$)/gi;
  let m;
  while ((m = cardRe.exec(str)) !== null && results.length < 6) {
    const card = m[1];
    const titleLinkM = card.match(/<h3\b[^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!titleLinkM) continue;
    const href = decodeHtmlEntities(titleLinkM[1]).trim();
    const headline = cleanInlineText(titleLinkM[2]);
    const sourceM = card.match(/class=["'][^"']*c-color-gray["'][^>]*>([\s\S]*?)<\/span>/i);
    const media = cleanInlineText(sourceM?.[1] || "") || "媒体报道";
    const summaryM = card.match(
      /class=["'][^"']*(?:c-font-normal\s+c-color-text|content-right_[^"']*)["'][^>]*>([\s\S]*?)<\/span>/i,
    );
    const summary = cleanInlineText(summaryM?.[1] || "");
    if (headline && summary.length >= 10) {
      results.push({ media, headline, summary, url: href });
    }
  }
  return results;
}

async function fetchHotTopicDetail(article, httpRequest) {
  const meta = article.detailMeta || {};
  const topic = meta.topic || article.title;
  const blocks = [];
  const comments = [];

  if (meta.leadSummary) {
    blocks.push({ type: "quote", text: `热榜导语：${meta.leadSummary}` });
  }

  // 1) For Zhihu questions, try pulling question description & top answers
  if (meta.zhihuId) {
    try {
      const zhHtml = await httpRequest(`https://www.zhihu.com/question/${meta.zhihuId}`, {
        timeoutMs: 6500,
      });
      const initMatch = zhHtml.match(/<script\b[^>]*id=["']js-initialData["'][^>]*>([\s\S]*?)<\/script>/i);
      if (initMatch?.[1]) {
        const initJson = JSON.parse(initMatch[1]);
        const qObj = initJson?.initialState?.entities?.questions?.[meta.zhihuId];
        if (qObj?.detail) {
          blocks.push(...extractHtmlToBlocks(qObj.detail, article.url, 12));
        }
        const answersObj = initJson?.initialState?.entities?.answers || {};
        for (const ans of Object.values(answersObj).slice(0, 3)) {
          const author = ans.author?.name || "知乎答主";
          const votes = ans.voteupCount ? `${ans.voteupCount} 赞同` : "";
          const paras = htmlToParagraphs(ans.content || ans.excerpt || "", 4);
          if (paras.length) {
            comments.push({
              author: `${author}${votes ? ` · ${votes}` : ""}`,
              text: paras.join("\n"),
            });
          }
        }
      }
    } catch {}
  }

  // 2) Pull real-time authoritative news reports covering this hot topic via Baidu News
  try {
    const searchUrl = `https://www.baidu.com/s?tn=news&rtt=1&bsst=1&cl=2&wd=${encodeURIComponent(topic)}`;
    const newsHtml = await httpRequest(searchUrl, { timeoutMs: 6500 });
    const reports = parseBaiduNewsSearchHtml(newsHtml);

    if (reports.length > 0) {
      // Try pulling the #1 report's full article paragraphs if we don't have deep blocks yet
      if (blocks.length < 3 && reports[0].url) {
        try {
          const fullFirst = await extractWebPageDetail(reports[0].url, httpRequest);
          if (hasSufficientBlocks(fullFirst)) {
            blocks.push({ type: "h", text: `${reports[0].media}：${reports[0].headline}` });
            blocks.push(...fullFirst.slice(0, 18));
          }
        } catch {}
      }

      blocks.push({ type: "h", text: "多家媒体实时进展报道" });
      for (const rep of reports) {
        blocks.push({
          type: "p",
          text: `【${rep.media}】${rep.headline} —— ${rep.summary}`,
        });
      }
    }
  } catch {}

  // 3) Fallback to Jina Reader on the hotlist URL if still thin
  if (!hasSufficientBlocks(blocks) && article.url) {
    try {
      const jinaBlocks = await fetchViaJinaReader(article.url, httpRequest);
      blocks.push(...jinaBlocks.slice(0, 20));
    } catch {}
  }

  if (!blocks.length && !comments.length) {
    throw new Error("实时热点详情加载失败");
  }
  return { blocks, comments };
}

export async function fetchArticleDetail(article, httpRequest) {
  if (!article) throw new Error("无效的新闻条目");
  const meta = article.detailMeta || {};
  const url = article.url || "";

  // 1. WallstreetCN Full Financial Article API
  if (meta.kind === "wscn-article" && meta.articleId) {
    try {
      const json = await fetchJson(
        httpRequest,
        `https://api-one-wscn.awtmt.com/apiv1/content/articles/${meta.articleId}?extract=0`,
      );
      const data = json?.data || {};
      const blocks = [];
      if (data.content_short) {
        blocks.push({ type: "quote", text: cleanInlineText(data.content_short) });
      }
      blocks.push(...extractHtmlToBlocks(data.content || "", url));
      if (hasSufficientBlocks(blocks)) {
        return {
          subtitle: data.source_name || data.author?.display_name || undefined,
          blocks,
        };
      }
    } catch {}
  }

  // 2. SSPai (少数派) Official Full Article API
  const sspaiMatch = url.match(/sspai\.com\/post\/(\d+)/i);
  if (sspaiMatch?.[1]) {
    try {
      const json = await fetchJson(
        httpRequest,
        `https://sspai.com/api/v1/article/info/get?id=${sspaiMatch[1]}&view=second`,
      );
      const data = json?.data || {};
      const blocks = [];
      const banner = resolveHttpsImageUrl(data.promote_image, url);
      if (banner) blocks.push({ type: "img", src: banner });
      blocks.push(...extractHtmlToBlocks(data.body || "", url));
      if (hasSufficientBlocks(blocks)) {
        return {
          subtitle: data.author?.nickname ? `作者：${data.author.nickname}` : undefined,
          blocks,
        };
      }
    } catch {}
  }

  // 3. Juejin (稀土掘金) Official Full Markdown Detail API
  const juejinId = meta.kind === "juejin" ? meta.articleId : url.match(/juejin\.cn\/post\/(\d+)/i)?.[1];
  if (juejinId) {
    try {
      const json = await fetchJson(
        httpRequest,
        "https://api.juejin.cn/content_api/v1/article/detail",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ article_id: String(juejinId) }),
        },
      );
      const info = json?.data?.article_info || {};
      const blocks = info.mark_content
        ? parseMarkdownToBlocks(info.mark_content)
        : extractHtmlToBlocks(info.content || "", url);
      if (hasSufficientBlocks(blocks)) {
        return { blocks };
      }
    } catch {}
  }

  // 4. GitHub Repository Live README.md Fetcher
  if (meta.kind === "github-repo" && meta.slug) {
    const slug = meta.slug;
    const rawBaseUrl = `https://raw.githubusercontent.com/${slug}/HEAD/`;
    let md = "";
    try {
      const rawRes = await httpRequest(`https://api.github.com/repos/${slug}/readme`, {
        timeoutMs: 7500,
        headers: { Accept: "application/vnd.github.raw+json" },
      });
      if (rawRes.trim().startsWith("{")) {
        const parsed = JSON.parse(rawRes);
        if (parsed.content && parsed.encoding === "base64") {
          md = decodeBase64Utf8(parsed.content);
        }
      } else {
        md = rawRes;
      }
    } catch {}

    if (!md.trim()) {
      try {
        md = await httpRequest(`${rawBaseUrl}README.md`, { timeoutMs: 7000 });
      } catch {}
    }

    const blocks = parseMarkdownToBlocks(md, { rawBaseUrl, maxBlocks: 45 });
    if (!blocks.length && meta.tagline) {
      blocks.push({ type: "p", text: meta.tagline });
    }
    return { repo: article.repo, blocks };
  }

  // 5. V2EX Live Full Post + Community Replies
  if (meta.kind === "v2ex" && meta.topicId) {
    const [topicRes, repliesRes] = await Promise.allSettled([
      fetchJson(httpRequest, `https://www.v2ex.com/api/topics/show.json?id=${meta.topicId}`),
      fetchJson(
        httpRequest,
        `https://www.v2ex.com/api/replies/show.json?topic_id=${meta.topicId}`,
      ),
    ]);

    const blocks = [];
    if (topicRes.status === "fulfilled" && Array.isArray(topicRes.value) && topicRes.value[0]) {
      const t = topicRes.value[0];
      const mainBlocks = t.content_rendered
        ? extractHtmlToBlocks(t.content_rendered, url)
        : parseMarkdownToBlocks(t.content || "");
      blocks.push(...mainBlocks);
      if (Array.isArray(t.supplements)) {
        t.supplements.forEach((s, idx) => {
          const supText = cleanInlineText(s.content_rendered || s.content || "");
          if (supText) blocks.push({ type: "quote", text: `附言 ${idx + 1}：${supText}` });
        });
      }
    }
    if (!blocks.length) {
      blocks.push({ type: "p", text: article.title });
    }

    const comments =
      repliesRes.status === "fulfilled" && Array.isArray(repliesRes.value)
        ? repliesRes.value.slice(0, 8).map((r) => ({
            author: `@${r.member?.username || "v2er"}${r.thanks ? ` · ♥ ${r.thanks}` : ""}`,
            text: cleanInlineText(r.content_rendered || r.content || ""),
          }))
        : [];

    return { blocks, comments: comments.filter((c) => c.text) };
  }

  // 6. Hacker News External Full Article + Live HN Discussion Thread
  if (meta.kind === "hn" && meta.itemId) {
    const isSelfHn = !url || url.includes("news.ycombinator.com");
    const [hnItemRes, extBlocksRes] = await Promise.allSettled([
      fetchJson(httpRequest, `https://hn.algolia.com/api/v1/items/${meta.itemId}`),
      isSelfHn ? Promise.resolve([]) : extractWebPageDetail(url, httpRequest),
    ]);

    const blocks = [];
    const comments = [];

    if (extBlocksRes.status === "fulfilled" && extBlocksRes.value.length) {
      blocks.push(...extBlocksRes.value);
    }

    if (hnItemRes.status === "fulfilled" && hnItemRes.value) {
      const hn = hnItemRes.value;
      if (hn.text) {
        blocks.unshift(...extractHtmlToBlocks(hn.text, url));
      }
      for (const child of (hn.children || []).slice(0, 6)) {
        const text = cleanInlineText(child.text || "");
        if (text.length >= 8) {
          comments.push({
            author: `HN @${child.author || "anon"}`,
            text: text.slice(0, 520),
          });
        }
      }
    }

    if (!blocks.length && !comments.length) {
      throw new Error("未能获取到 HN 原文或讨论详情");
    }
    return { blocks, comments };
  }

  // 7. HuggingFace Daily Papers / ArXiv Full Abstract & Metadata
  if (meta.kind === "hf-paper" && meta.paperId) {
    const json = await fetchJson(
      httpRequest,
      `https://huggingface.co/api/papers/${meta.paperId}`,
    );
    const blocks = [];
    const authors = Array.isArray(json.authors)
      ? json.authors
          .slice(0, 6)
          .map((a) => a.name || a.user?.fullname || "")
          .filter(Boolean)
          .join(", ")
      : "";

    if (json.ai_summary) {
      blocks.push({ type: "quote", text: `Paper Highlight: ${json.ai_summary}` });
    }
    if (json.summary) {
      blocks.push({ type: "h", text: "Abstract" });
      for (const para of String(json.summary).split(/\n+/).filter(Boolean)) {
        blocks.push({ type: "p", text: para.trim() });
      }
    }

    const repo = json.githubRepo
      ? {
          slug: String(json.githubRepo).replace(/^https?:\/\/github\.com\//i, ""),
          lang: "Code",
          stars: json.githubStars ? String(json.githubStars) : "Repo",
          today: `▲ ${json.upvotes || 0}`,
          cmd: `git clone ${json.githubRepo}.git`,
        }
      : undefined;

    const comments = Array.isArray(json.comments)
      ? json.comments.slice(0, 4).map((c) => ({
          author: `@${c.user?.name || "researcher"}`,
          text: cleanInlineText(c.data?.latest?.raw || ""),
        }))
      : [];

    return {
      subtitle: authors ? `Authors: ${authors}` : undefined,
      repo,
      blocks,
      comments: comments.filter((c) => c.text),
    };
  }

  // 8. Hotlist Topics (Zhihu / Baidu Hot / Weibo Hot)
  if (meta.kind === "hot-topic") {
    return fetchHotTopicDetail(article, httpRequest);
  }

  // 9. BlockBeats Crypto Flash / Article API
  if (meta.kind === "blockbeats") {
    try {
      const blocks = await extractWebPageDetail(url, httpRequest);
      if (hasSufficientBlocks(blocks)) return { blocks };
    } catch {}
  }

  // 10. Universal Web Page / Custom RSS Live Article Extraction
  const blocks = await extractWebPageDetail(
    url,
    httpRequest,
    meta.feedUrl || "",
    article.title,
  );
  return { blocks };
}

/* =========================================================================
 * 6. Live English -> Chinese Detail Translation
 * ========================================================================= */
async function translateChunkToZh(text, httpRequest) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return "";

  try {
    const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&dj=1&q=${encodeURIComponent(trimmed)}`;
    const data = await fetchJson(httpRequest, gUrl, { timeoutMs: 6000 });
    const out = (data?.sentences || [])
      .map((s) => s.trans || "")
      .join("")
      .trim();
    if (out) return out;
  } catch {}

  const mUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trimmed.slice(0, 480))}&langpair=en|zh-CN`;
  const mData = await fetchJson(httpRequest, mUrl, { timeoutMs: 6000 });
  const mOut = mData?.responseData?.translatedText?.trim() || "";
  if (!mOut) throw new Error("翻译服务暂时不可用");
  return mOut;
}

export async function translateDetailToZh(title, blocks, httpRequest) {
  const translatable = (blocks || [])
    .filter((b) => b.type === "p" || b.type === "h" || b.type === "quote")
    .slice(0, 10);

  const lines = [title, ...translatable.map((b) => b.text)];
  const joined = lines.join("\n\n").slice(0, 2600);
  const translatedRaw = await translateChunkToZh(joined, httpRequest);
  const parts = translatedRaw
    .split(/\n{2,}|\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const titleZh = parts[0] || title;
  const translatedTexts = parts.slice(1);
  let cursor = 0;

  const blocksZh = (blocks || []).map((b) => {
    if ((b.type === "p" || b.type === "h" || b.type === "quote") && cursor < translatedTexts.length) {
      return { ...b, text: translatedTexts[cursor++] };
    }
    return b;
  });

  return { titleZh, blocksZh };
}
