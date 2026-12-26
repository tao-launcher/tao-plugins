/**
 * Multi-source real-time news, 7×24 financial telegraph, domestic hotlists,
 * GitHub Trending, AI papers, and universal RSS/Atom parsers & fetchers.
 * Zero external dependencies; isomorphic across WebKit/Browser and Node.js tests.
 */

export const TOPICS = [
  {
    id: "china",
    name: "国内",
    desc: "新浪要闻 · 中新网即时要闻",
    aliases: ["china", "cn", "国内", "要闻", "时事"],
  },
  {
    id: "finance",
    name: "财经",
    desc: "华尔街见闻 · 东方财富 7×24 电报",
    aliases: ["finance", "cj", "财经", "电报", "股票", "a股"],
  },
  {
    id: "tech",
    name: "科技",
    desc: "IT之家 · 少数派 · 36氪",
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
    desc: "GitHub Trending 今日飙升开源项目",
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
    desc: "Hacker News 硅谷热门技术榜",
    aliases: ["hn", "hackernews", "geek", "极客"],
  },
  {
    id: "crypto",
    name: "加密",
    desc: "BlockBeats 律动 · Web3 实时快讯",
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
 * 1. Text, HTML Entity, XML/RSS/Atom & Language Utilities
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

export function extractFirstImageUrl(html) {
  if (!html) return undefined;
  const normalized = normalizeFeedHtmlInput(html);
  const imgRe = /<img\b[^>]*?\bsrc=["'](https:\/\/[^"'\s>]+)["'][^>]*>/gi;
  let match;
  while ((match = imgRe.exec(normalized)) !== null) {
    const tag = match[0];
    const url = decodeHtmlEntities(match[1]);
    if (/\b(?:width|height)=["']1["']/i.test(tag)) continue;
    if (/(?:avatar|emoji|pixel|beacon|track|icon|logo|\.gif$)/i.test(url)) continue;
    return url;
  }
  return undefined;
}

export function htmlToParagraphs(rawHtml, maxParagraphs = 5) {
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
      if (/^(阅读全文|查看原文|点击查看|Read more|Continue reading)[»›….\s]*$/i.test(line)) {
        return false;
      }
      return true;
    });

  const deduped = [];
  for (const line of lines) {
    const clipped = line.length > 420 ? `${line.slice(0, 418)}…` : line;
    if (!deduped.includes(clipped)) deduped.push(clipped);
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
 * 2. Isomorphic RSS 2.0 / Atom 1.0 XML Parser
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
    const hrefFirst = block.match(
      /<link\b[^>]*?\bhref=["']([^"']+)["'][^>]*\/?>/i,
    );
    if (hrefFirst?.[1]) return decodeHtmlEntities(hrefFirst[1].trim());
  }
  const direct = readXmlTag(block, ["link", "guid"]);
  if (/^https?:\/\//i.test(direct)) return decodeHtmlEntities(direct);
  const anyHref = block.match(/<link\b[^>]*?\bhref=["']([^"']+)["']/i);
  return anyHref?.[1] ? decodeHtmlEntities(anyHref[1].trim()) : "";
}

function readXmlMediaImage(block, rawContent) {
  const media = block.match(
    /<(?:enclosure|media:content|media:thumbnail)\b[^>]*?\burl=["'](https:\/\/[^"']+\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/i,
  );
  if (media?.[1]) return decodeHtmlEntities(media[1]);
  return extractFirstImageUrl(rawContent);
}

export function parseXmlFeed(xml, { boardId, defaultSource = "RSS", limit = 22 } = {}) {
  const text = String(xml || "");
  if (!text.includes("<")) return [];

  const feedTitleMatch = text.match(/<(?:channel|feed)\b[\s\S]*?<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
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
    const rawBody =
      readXmlTag(block, ["content:encoded", "content", "description", "summary"]) || "";
    const paragraphs = htmlToParagraphs(rawBody, 4);
    const dateRaw = readXmlTag(block, ["pubDate", "published", "updated", "dc:date"]);
    const time = parseTimestamp(dateRaw, Date.now() - idx * 60_000);
    const image = readXmlMediaImage(block, rawBody);

    out.push({
      id: stableHashId(boardId || "rss", url || title),
      boardId,
      source: sourceLabel,
      time,
      hot: false,
      isEn: detectIsEnglish(title),
      title,
      body: paragraphs.length ? paragraphs : [title],
      image,
      url,
    });
  });

  return out;
}

export function parseRss2JsonPayload(data, { boardId, defaultSource = "RSS" } = {}) {
  if (!data || data.status !== "ok" || !Array.isArray(data.items)) return [];
  const feedTitle = data.feed?.title?.trim() || defaultSource;
  return data.items
    .map((item, idx) => {
      const title = decodeHtmlEntities(item.title || "").replace(/\s+/g, " ").trim();
      if (!title) return null;
      const rawHtml = item.content || item.description || "";
      const body = htmlToParagraphs(rawHtml, 4);
      const image =
        (typeof item.thumbnail === "string" && /^https:\/\//i.test(item.thumbnail)
          ? item.thumbnail
          : undefined) || extractFirstImageUrl(rawHtml);
      return {
        id: stableHashId(boardId || "rss", item.link || item.guid || title),
        boardId,
        source: defaultSource || feedTitle,
        time: parseTimestamp(item.pubDate, Date.now() - idx * 60_000),
        hot: false,
        isEn: detectIsEnglish(title),
        title,
        body: body.length ? body : [title],
        image,
        url: item.link || "",
      };
    })
    .filter(Boolean);
}

/* =========================================================================
 * 3. Domain-Specific Structured API & HTML Parsers
 * ========================================================================= */
export function parseWallstreetcnLives(json) {
  const items = json?.data?.items;
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => {
      const text = decodeHtmlEntities(item.content_text || "")
        .replace(/\s+/g, " ")
        .trim();
      const rawTitle = decodeHtmlEntities(item.title || "").trim();
      if (!text && !rawTitle) return null;

      let title = rawTitle;
      if (!title) {
        const bracketMatch = text.match(/^【([^】]{4,64})】/);
        if (bracketMatch) {
          title = bracketMatch[1];
        } else {
          const firstSentence = text.split(/[。！？；]/)[0] || text;
          title = firstSentence.length > 58 ? `${firstSentence.slice(0, 56)}…` : firstSentence;
        }
      }

      const body = htmlToParagraphs(item.content || text, 4);
      const symbols = Array.isArray(item.symbols)
        ? item.symbols
            .slice(0, 3)
            .map((s) => ({
              name: s.name || s.key || "",
              price: s.key || "",
              change: "",
              dir: "neutral",
            }))
            .filter((s) => s.name)
        : [];

      return {
        id: `wscn-${item.id || stableHashId("wscn", title)}`,
        boardId: "finance",
        source: "华尔街见闻电报",
        time: parseTimestamp(item.display_time),
        hot: Number(item.score || 1) >= 2,
        isEn: false,
        title,
        body: body.length ? body : [text || title],
        quotes: symbols.length ? symbols : undefined,
        url: item.uri || "https://wallstreetcn.com/live/global",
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
      const summary = decodeHtmlEntities(item.summary || "").trim();
      if (!title && !summary) return null;
      return {
        id: `em-${item.code || stableHashId("em", title || summary)}`,
        boardId: "finance",
        source: "东方财富 7×24",
        time: parseTimestamp(item.showTime),
        hot: Number(item.level || 0) >= 1 || /重磅|突发|央行|工信部|证监会/.test(title),
        isEn: false,
        title: title || summary.slice(0, 54),
        body: [summary || title],
        url: item.code
          ? `https://finance.eastmoney.com/a/${item.code}.html`
          : "https://kuaixun.eastmoney.com/",
      };
    })
    .filter(Boolean);
}

export function parseSinaRollNews(json) {
  const list = json?.result?.data;
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      const title = decodeHtmlEntities(item.title || "").trim();
      if (!title) return null;
      const intro = decodeHtmlEntities(item.intro || "").trim();
      const media = decodeHtmlEntities(item.media_name || "").trim() || "国内要闻";
      return {
        id: `sina-${item.docid || item.oid || stableHashId("sina", title)}`,
        boardId: "china",
        source: media,
        time: parseTimestamp(item.ctime || item.intime),
        hot: /国务院|央行|发改委|工信部|新华社|重大|突发/.test(`${media} ${title}`),
        isEn: false,
        title,
        body: intro ? [intro] : [title],
        url: item.url || item.wapurl || "https://news.sina.com.cn/china/",
      };
    })
    .filter(Boolean);
}

export function parseGitHubTrendingHtml(html) {
  const articles = [...String(html || "").matchAll(/<article\b[^>]*class=["'][^"']*Box-row[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi)];
  if (!articles.length) return [];

  return articles
    .slice(0, 25)
    .map((m, idx) => {
      const block = m[1];
      const h2Match = block.match(/<h2\b[^>]*>[\s\S]*?<a\b[^>]*href=["']\/([^"'/?#]+\/[^"'/?#]+)["']/i);
      const slug = h2Match?.[1]?.trim();
      if (!slug) return null;

      const descMatch = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
      const desc = decodeHtmlEntities((descMatch?.[1] || "").replace(/<[^>]+>/g, ""))
        .replace(/\s+/g, " ")
        .trim();

      const langMatch = block.match(/itemprop=["']programmingLanguage["'][^>]*>([\s\S]*?)<\/span>/i);
      const lang = decodeHtmlEntities(langMatch?.[1] || "").trim() || "Code";

      const starMatch = block.match(/\/stargazers["'][^>]*>[\s\S]*?([\d,]+)\s*<\/a>/i);
      const stars = (starMatch?.[1] || "").trim() || "—";

      const todayMatch = block.match(/([\d,]+)\s+stars\s+today/i);
      const todayNum = todayMatch?.[1] ? `+${todayMatch[1]}` : "Trending";

      const headline = desc ? `${slug} — ${desc}` : slug;
      return {
        id: `gh-${slug.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}`,
        boardId: "github",
        source: "GitHub Trending",
        time: Date.now() - idx * 60_000,
        hot: idx < 3,
        isEn: detectIsEnglish(desc || slug),
        title: headline,
        signal: { text: `★ ${todayNum}`, type: "star" },
        repo: {
          slug,
          lang,
          stars,
          today: todayNum,
          cmd: `git clone https://github.com/${slug}.git`,
        },
        body: [desc || `GitHub 今日飙升开源仓库 ${slug}（主要语言：${lang}）。`],
        url: `https://github.com/${slug}`,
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
      source: "GitHub 热门开源",
      time: parseTimestamp(repo.pushed_at || repo.created_at, Date.now() - idx * 60_000),
      hot: idx < 3,
      isEn: detectIsEnglish(desc || slug),
      title: desc ? `${slug} — ${desc}` : slug,
      signal: { text: `★ ${stars}`, type: "star" },
      repo: {
        slug,
        lang,
        stars,
        today: "本周高星",
        cmd: `git clone https://github.com/${slug}.git`,
      },
      body: [desc || `近期备受关注的开源仓库 ${slug}。`],
      url: repo.html_url || `https://github.com/${slug}`,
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
      const excerpt = decodeHtmlEntities(target.excerpt || target.excerpt_area?.text || "").trim();
      const heat = String(entry.detail_text || "").trim();
      const qid = target.id || "";
      const image =
        entry.children?.[0]?.thumbnail && /^https:\/\//i.test(entry.children[0].thumbnail)
          ? entry.children[0].thumbnail
          : undefined;

      return {
        id: `zhihu-${qid || stableHashId("zh", title)}`,
        boardId: "hot",
        source: `知乎热榜 #${idx + 1}`,
        time: Date.now() - idx * 45_000,
        hot: idx < 3,
        isEn: false,
        title,
        signal: heat ? { text: heat.replace(/\s*热度$/, ""), type: "neutral" } : undefined,
        body: [excerpt || `知乎实时热议话题（当前排名第 ${idx + 1} 位${heat ? `，${heat}` : ""}）。`],
        image,
        url: qid ? `https://www.zhihu.com/question/${qid}` : "https://www.zhihu.com/hot",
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
      const desc = decodeHtmlEntities(it.desc || "").trim();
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
        body: [desc || `国内实时热搜话题：${title}`],
        image: typeof it.img === "string" && /^https:\/\//i.test(it.img) ? it.img : undefined,
        url: it.rawUrl || it.url || `https://www.baidu.com/s?wd=${encodeURIComponent(title)}`,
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
        body: [`微博实时热议词条：#${title}#`],
        url: `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${title}#`)}`,
      };
    })
    .filter(Boolean);
}

export function parseV2exHotTopics(json) {
  if (!Array.isArray(json)) return [];
  return json.slice(0, 22).map((t) => {
    const title = decodeHtmlEntities(t.title || "").trim();
    const body = htmlToParagraphs(t.content_rendered || t.content || "", 4);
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
      body: body.length ? body : [title],
      url: t.url || `https://www.v2ex.com/t/${t.id}`,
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
      if (!title) return null;
      const brief = decodeHtmlEntities(c.brief || "").trim();
      const author = row.author?.name ? ` · ${row.author.name}` : "";
      return {
        id: `jj-${c.content_id || stableHashId("jj", title)}`,
        boardId: "dev",
        source: `稀土掘金${author}`,
        time: parseTimestamp(c.ctime, Date.now() - idx * 60_000),
        hot: idx < 3,
        isEn: false,
        title,
        body: [brief || title],
        url: c.content_id ? `https://juejin.cn/post/${c.content_id}` : "https://juejin.cn/hot/articles",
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
      const cmts = Number(hit.num_comments || 0);
      const hnUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
      const storyParas = htmlToParagraphs(hit.story_text || "", 3);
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
        body: storyParas.length
          ? storyParas
          : [`Hacker News 热门技术话题（${pts} points · ${cmts} comments · by @${hit.author || "hn"}）。`],
        comment: cmts > 0 ? `Hacker News 社区讨论热度：共 ${cmts} 条评论（点击原文或前往 ${hnUrl} 查看讨论串）` : undefined,
        url: hit.url || hnUrl,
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
      const summary = decodeHtmlEntities(entry.summary || p.summary || "")
        .replace(/\s+/g, " ")
        .trim();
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
        body: summary ? [summary] : [title],
        image: typeof entry.thumbnail === "string" && /^https:\/\//i.test(entry.thumbnail)
          ? entry.thumbnail
          : undefined,
        url: id ? `https://huggingface.co/papers/${id}` : "https://huggingface.co/papers",
      };
    })
    .filter(Boolean);
}

export function parseBlockBeatsFlash(json) {
  const rows = json?.data?.data || json?.data;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((item) => {
      const title = decodeHtmlEntities(item.title || "").trim();
      const body = htmlToParagraphs(item.content || "", 3);
      if (!title && !body.length) return null;
      return {
        id: `bb-${item.id || stableHashId("bb", title)}`,
        boardId: "crypto",
        source: "律动 BlockBeats",
        time: parseTimestamp(item.create_time),
        hot: /ETF|美联储|突破|新高|黑客|重磅/i.test(title),
        isEn: detectIsEnglish(title),
        title: title || body[0].slice(0, 56),
        body: body.length ? body : [title],
        url: item.link || item.url || "https://www.theblockbeats.info/newsflash",
      };
    })
    .filter(Boolean);
}

/* =========================================================================
 * 4. Deduplication & 64 KiB Safe Storage Cache Compactor
 * ========================================================================= */
export function dedupeAndSortArticles(items, limit = 36) {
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

function utf8ByteLength(str) {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str).length;
  }
  return Buffer.byteLength(str, "utf8");
}

export function compactCachePayload(articlesByBoard, maxByteLength = 46_000) {
  const trimPass = (perBoardLimit, maxTitleChars, maxParaChars, maxParas) => {
    const out = {};
    for (const [boardId, list] of Object.entries(articlesByBoard || {})) {
      if (!Array.isArray(list) || !list.length) continue;
      out[boardId] = list.slice(0, perBoardLimit).map((a) => ({
        id: a.id,
        boardId: a.boardId,
        source: a.source,
        time: a.time,
        hot: Boolean(a.hot),
        isEn: Boolean(a.isEn),
        title: String(a.title || "").slice(0, maxTitleChars),
        titleZh: a.titleZh ? String(a.titleZh).slice(0, maxTitleChars) : undefined,
        signal: a.signal,
        repo: a.repo,
        quotes: a.quotes?.slice(0, 2),
        body: (a.body || []).slice(0, maxParas).map((p) => String(p).slice(0, maxParaChars)),
        bodyZh: a.bodyZh
          ? a.bodyZh.slice(0, maxParas).map((p) => String(p).slice(0, maxParaChars))
          : undefined,
        comment: a.comment ? String(a.comment).slice(0, 140) : undefined,
        image: a.image,
        url: a.url,
      }));
    }
    return out;
  };

  for (const [limit, titleChars, paraChars, paras] of [
    [20, 140, 220, 2],
    [14, 120, 150, 2],
    [9, 100, 110, 1],
    [6, 90, 80, 1],
    [3, 70, 50, 1],
  ]) {
    const candidate = trimPass(limit, titleChars, paraChars, paras);
    const json = JSON.stringify(candidate);
    if (utf8ByteLength(json) <= maxByteLength) return candidate;
  }
  return {};
}

/* =========================================================================
 * 5. Network Transport & Multi-Source Resilient Board Fetchers
 * ========================================================================= */
export function createHttpClient(taoInstance, isHostConnectedFn) {
  return async function requestText(url, timeoutMs = 6500) {
    const useHost = Boolean(isHostConnectedFn?.() && taoInstance?.http?.fetch);
    if (useHost) {
      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timeout (${timeoutMs}ms)`)), timeoutMs);
      });
      try {
        const res = await Promise.race([
          taoInstance.http.fetch(url, {
            method: "GET",
            headers: {
              Accept: "application/json, application/xml, text/xml, text/html, */*",
              "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
            },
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
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  };
}

async function fetchJson(httpText, url, timeoutMs = 6500) {
  const raw = await httpText(url, timeoutMs);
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

export async function fetchCustomRssBoard(board, httpText) {
  const feedUrl = board.rss;
  if (!feedUrl) return [];

  try {
    const xml = await httpText(feedUrl, 6500);
    const parsed = parseXmlFeed(xml, {
      boardId: board.id,
      defaultSource: board.name,
      limit: 25,
    });
    if (parsed.length > 0) return parsed;
  } catch {
    // Fallback to universal rss2json gateway (supports arbitrary domains outside networkAllow)
  }

  const gatewayUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feedUrl)}`;
  const json = await fetchJson(httpText, gatewayUrl, 7000);
  const items = parseRss2JsonPayload(json, {
    boardId: board.id,
    defaultSource: board.name,
  });
  if (!items.length) throw new Error("无法解析该 RSS 订阅源");
  return items;
}

export async function fetchBoardArticles(board, httpText) {
  if (!board) return [];
  if (board.rss) {
    return dedupeAndSortArticles(await fetchCustomRssBoard(board, httpText), 30);
  }

  let items = [];

  switch (board.id) {
    case "china": {
      items = await collectSettled([
        async () =>
          parseSinaRollNews(
            await fetchJson(
              httpText,
              "https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2510&k=&num=25&page=1",
            ),
          ),
        async () =>
          parseXmlFeed(
            await httpText("https://www.chinanews.com.cn/rss/scroll-news.xml"),
            { boardId: "china", defaultSource: "中新网要闻", limit: 20 },
          ),
      ]);
      break;
    }

    case "finance": {
      items = await collectSettled([
        async () =>
          parseWallstreetcnLives(
            await fetchJson(
              httpText,
              "https://api-one-wscn.awtmt.com/apiv1/content/lives?channel=global-channel&limit=30",
            ),
          ),
        async () =>
          parseEastmoneyFastNews(
            await fetchJson(
              httpText,
              "https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&pageSize=25&pageIndex=1",
            ),
          ),
      ]);
      break;
    }

    case "tech": {
      items = await collectSettled([
        async () =>
          parseXmlFeed(await httpText("https://www.ithome.com/rss/"), {
            boardId: "tech",
            defaultSource: "IT之家",
            limit: 16,
          }),
        async () =>
          parseXmlFeed(await httpText("https://sspai.com/feed"), {
            boardId: "tech",
            defaultSource: "少数派",
            limit: 12,
          }),
        async () =>
          parseXmlFeed(await httpText("https://36kr.com/feed"), {
            boardId: "tech",
            defaultSource: "36氪",
            limit: 14,
          }),
        async () =>
          parseXmlFeed(await httpText("https://www.solidot.org/index.rss"), {
            boardId: "tech",
            defaultSource: "Solidot",
            limit: 10,
          }),
      ]);
      break;
    }

    case "ai": {
      items = await collectSettled([
        async () =>
          parseXmlFeed(await httpText("https://www.qbitai.com/feed"), {
            boardId: "ai",
            defaultSource: "量子位",
            limit: 15,
          }),
        async () =>
          parseXmlFeed(await httpText("https://www.jiqizhixin.com/rss"), {
            boardId: "ai",
            defaultSource: "机器之心",
            limit: 15,
          }),
        async () =>
          parseXmlFeed(await httpText("https://openai.com/news/rss.xml"), {
            boardId: "ai",
            defaultSource: "OpenAI",
            limit: 10,
          }),
        async () =>
          parseHnAlgolia(
            await fetchJson(
              httpText,
              "https://hn.algolia.com/api/v1/search_by_date?tags=story&query=AI%20OR%20LLM%20OR%20Claude%20OR%20MCP%20OR%20DeepSeek%20OR%20Qwen&numericFilters=points>25&hitsPerPage=14",
            ),
            "ai",
          ),
      ]);
      break;
    }

    case "github": {
      try {
        const html = await httpText("https://github.com/trending?since=daily", 7000);
        items = parseGitHubTrendingHtml(html);
      } catch {
        items = [];
      }
      if (!items.length) {
        const sinceDate = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
        const json = await fetchJson(
          httpText,
          `https://api.github.com/search/repositories?q=created:>${sinceDate}&sort=stars&order=desc&per_page=25`,
          7000,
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
              httpText,
              "https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=22",
            ),
          ),
        async () =>
          parseBaiduHotBoard(
            await fetchJson(
              httpText,
              "https://top.baidu.com/api/board?platform=wise&tab=realtime",
            ),
          ),
        async () =>
          parseWeiboHotSearch(
            await fetchJson(httpText, "https://weibo.com/ajax/side/hotSearch"),
          ),
      ]);
      break;
    }

    case "dev": {
      items = await collectSettled([
        async () =>
          parseJuejinRank(
            await fetchJson(
              httpText,
              "https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot",
            ),
          ),
        async () =>
          parseV2exHotTopics(
            await fetchJson(httpText, "https://www.v2ex.com/api/topics/hot.json"),
          ),
        async () =>
          parseXmlFeed(await httpText("https://www.oschina.net/news/rss"), {
            boardId: "dev",
            defaultSource: "开源中国",
            limit: 14,
          }),
      ]);
      break;
    }

    case "hn": {
      items = parseHnAlgolia(
        await fetchJson(
          httpText,
          "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=28",
        ),
        "hn",
      );
      break;
    }

    case "crypto": {
      items = await collectSettled([
        async () =>
          parseBlockBeatsFlash(
            await fetchJson(
              httpText,
              "https://api.theblockbeats.news/v1/open-api/open-flash?size=24&page=1",
            ),
          ),
        async () =>
          parseXmlFeed(await httpText("https://cointelegraph.com/rss"), {
            boardId: "crypto",
            defaultSource: "CoinTelegraph",
            limit: 14,
          }),
      ]);
      break;
    }

    case "papers": {
      items = await collectSettled([
        async () =>
          parseHuggingFacePapers(
            await fetchJson(httpText, "https://huggingface.co/api/daily_papers?limit=24"),
          ),
        async () =>
          parseXmlFeed(
            await httpText(
              "https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.CL&sortBy=submittedDate&sortOrder=descending&max_results=18",
            ),
            { boardId: "papers", defaultSource: "ArXiv CS.AI", limit: 18 },
          ),
      ]);
      break;
    }

    default:
      items = [];
  }

  const normalized = dedupeAndSortArticles(items, 36);
  if (!normalized.length) {
    throw new Error(`${board.name} 实时源暂不可达`);
  }
  return normalized;
}

/* =========================================================================
 * 6. Lightweight English -> Chinese Article Translation
 * ========================================================================= */
async function translateSegmentToZh(text, httpText) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return "";

  try {
    const gUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&dj=1&q=${encodeURIComponent(trimmed)}`;
    const data = await fetchJson(httpText, gUrl, 5500);
    const out = (data?.sentences || [])
      .map((s) => s.trans || "")
      .join("")
      .trim();
    if (out) return out;
  } catch {
    // Fallback to MyMemory
  }

  const mUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trimmed.slice(0, 480))}&langpair=en|zh-CN`;
  const mData = await fetchJson(httpText, mUrl, 5500);
  const mOut = mData?.responseData?.translatedText?.trim() || "";
  if (!mOut) throw new Error("翻译服务暂时不可用");
  return mOut;
}

export async function translateArticleToZh(article, httpText) {
  if (!article) throw new Error("无效条目");
  if (article.titleZh && article.bodyZh?.length) {
    return { titleZh: article.titleZh, bodyZh: article.bodyZh };
  }

  const paragraphs = (article.body || []).slice(0, 2);
  const joined = [article.title, ...paragraphs].join("\n\n");
  const translatedJoined = await translateSegmentToZh(joined, httpText);
  const parts = translatedJoined
    .split(/\n{2,}|\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const titleZh = parts[0] || translatedJoined;
  const bodyZh = parts.length > 1 ? parts.slice(1) : [titleZh];
  return { titleZh, bodyZh };
}
