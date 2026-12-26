import assert from "node:assert/strict";
import test from "node:test";
import {
  compactCachePayload,
  decodeHtmlEntities,
  dedupeAndSortArticles,
  detectIsEnglish,
  extractFirstImageUrl,
  fetchBoardArticles,
  fetchCustomRssBoard,
  htmlToParagraphs,
  parseBaiduHotBoard,
  parseBlockBeatsFlash,
  parseEastmoneyFastNews,
  parseGitHubSearchRepos,
  parseGitHubTrendingHtml,
  parseHnAlgolia,
  parseHuggingFacePapers,
  parseInitialNewsQuery,
  parseRss2JsonPayload,
  parseSinaRollNews,
  parseV2exHotTopics,
  parseWallstreetcnLives,
  parseWeiboHotSearch,
  parseXmlFeed,
  parseZhihuHotList,
  translateArticleToZh,
} from "../plugins/news-flash/feeds.mjs";

test("实时速看：HTML 实体解码、正文清理与配图提取", () => {
  assert.equal(
    decodeHtmlEntities("A&amp;B &lt;tag&gt; &ldquo;中国&#x26A1;&rdquo; &#65;"),
    "A&B <tag> “中国⚡” A",
  );

  const html = `
    <![CDATA[
      <script>alert(1)</script>
      <p>第一段：国内算力基础设施建设持续提速。</p>
      <p><img src="https://img.example.com/pixel.gif" width="1" height="1" /></p>
      <p><img src="https://img.example.com/cover.jpg" />第二段：多地推出算力券补贴细则。</p>
      <p>阅读全文</p>
    ]]>
  `;
  const paras = htmlToParagraphs(html, 4);
  assert.deepEqual(paras, [
    "第一段：国内算力基础设施建设持续提速。",
    "第二段：多地推出算力券补贴细则。",
  ]);
  assert.equal(extractFirstImageUrl(html), "https://img.example.com/cover.jpg");
});

test("实时速看：兼容 RSS 2.0 与 Atom 1.0 XML 订阅源解析", () => {
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0">
      <channel>
        <title>IT之家</title>
        <item>
          <title><![CDATA[国产操作系统桌面更新发布]]></title>
          <link>https://www.ithome.com/0/100/200.htm</link>
          <description><![CDATA[<p>带来更流畅的窗口动画与低功耗调度。</p>]]></description>
          <pubDate>Fri, 25 Dec 2026 10:00:00 GMT</pubDate>
        </item>
      </channel>
    </rss>`;

  const rssItems = parseXmlFeed(rssXml, { boardId: "tech", defaultSource: "IT之家" });
  assert.equal(rssItems.length, 1);
  assert.equal(rssItems[0].title, "国产操作系统桌面更新发布");
  assert.equal(rssItems[0].url, "https://www.ithome.com/0/100/200.htm");
  assert.equal(rssItems[0].body[0], "带来更流畅的窗口动画与低功耗调度。");
  assert.equal(rssItems[0].isEn, false);

  const atomXml = `<?xml version="1.0" encoding="utf-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <title>Simon Willison's Weblog</title>
      <entry>
        <title>Building single-file HTML tools with zero dependencies</title>
        <link rel="alternate" type="text/html" href="https://simonwillison.net/2026/Dec/25/tools/" />
        <published>2026-12-25T12:30:00Z</published>
        <summary type="html">&lt;p&gt;Single file prototypes iterate fast.&lt;/p&gt;</summary>
      </entry>
    </feed>`;

  const atomItems = parseXmlFeed(atomXml, { boardId: "custom-1", defaultSource: "SimonW" });
  assert.equal(atomItems.length, 1);
  assert.equal(atomItems[0].url, "https://simonwillison.net/2026/Dec/25/tools/");
  assert.equal(atomItems[0].isEn, true);
  assert.equal(atomItems[0].body[0], "Single file prototypes iterate fast.");
});

test("实时速看：国内要闻、华尔街见闻/东财财经与全网热榜解析", () => {
  const wscn = parseWallstreetcnLives({
    data: {
      items: [
        {
          id: 9001,
          title: "",
          content_text: "【央行今日开展1500亿元逆回购操作】人民银行公告称维护流动性充裕。",
          display_time: 1766650000,
          score: 2,
          uri: "https://wallstreetcn.com/livenews/9001",
          symbols: [{ key: "USDCNH", name: "离岸人民币" }],
        },
      ],
    },
  });
  assert.equal(wscn[0].title, "央行今日开展1500亿元逆回购操作");
  assert.equal(wscn[0].hot, true);
  assert.equal(wscn[0].quotes[0].name, "离岸人民币");

  const em = parseEastmoneyFastNews({
    data: {
      fastNewsList: [
        {
          code: "2026122601",
          title: "工信部推进算力互联互通",
          summary: "明确跨区域智算枢纽节点建设目标。",
          showTime: "2026-12-26 09:00:00",
          level: 1,
        },
      ],
    },
  });
  assert.equal(em[0].hot, true);
  assert.match(em[0].url, /2026122601\.html$/);

  const sina = parseSinaRollNews({
    result: {
      data: [
        {
          docid: "doc1",
          title: "全国铁路实施新运行图",
          intro: "多条城市群快线压缩旅行时间。",
          media_name: "澎湃新闻",
          ctime: "1766651000",
          url: "https://news.sina.com.cn/c/doc1.shtml",
        },
      ],
    },
  });
  assert.equal(sina[0].source, "澎湃新闻");
  assert.equal(sina[0].boardId, "china");

  const zhihu = parseZhihuHotList({
    data: [
      {
        detail_text: "860 万热度",
        target: { id: 123456, title: "如何看待国产端侧大模型最新进展？", excerpt: "参数效率显著提升。" },
      },
    ],
  });
  assert.equal(zhihu[0].signal.text, "860 万");
  assert.equal(zhihu[0].url, "https://www.zhihu.com/question/123456");

  const baidu = parseBaiduHotBoard({
    data: {
      cards: [
        {
          content: [
            { word: "置顶词条", isTop: true },
            { word: "C919新开沪港定期快线", desc: "国产大飞机商业运营提速。", hotScore: "4850000" },
          ],
        },
      ],
    },
  });
  assert.equal(baidu.length, 1);
  assert.equal(baidu[0].title, "C919新开沪港定期快线");
  assert.equal(baidu[0].signal.text, "485万热");

  const weibo = parseWeiboHotSearch({
    data: {
      realtime: [{ note: "全国铁路新运行图", num: 1230000, label_name: "沸" }],
    },
  });
  assert.equal(weibo[0].hot, true);
});

test("实时速看：GitHub Trending、HN、论文、V2EX 与加密快讯解析", () => {
  const ghHtml = `
    <article class="Box-row">
      <h2 class="h3 lh-condensed">
        <a href="/browser-use/web-agent-rs">browser-use / web-agent-rs</a>
      </h2>
      <p class="col-9 color-fg-muted my-1 pr-4">Zero-dependency Rust browser runtime for AI agents.</p>
      <div class="f6 color-fg-muted mt-2">
        <span itemprop="programmingLanguage">Rust</span>
        <a href="/browser-use/web-agent-rs/stargazers">28,410</a>
        <span class="d-inline-block float-sm-right">1,842 stars today</span>
      </div>
    </article>
  `;
  const gh = parseGitHubTrendingHtml(ghHtml);
  assert.equal(gh.length, 1);
  assert.equal(gh[0].repo.slug, "browser-use/web-agent-rs");
  assert.equal(gh[0].repo.lang, "Rust");
  assert.equal(gh[0].repo.stars, "28,410");
  assert.equal(gh[0].repo.today, "+1,842");
  assert.equal(gh[0].isEn, true);

  const ghFallback = parseGitHubSearchRepos({
    items: [
      {
        id: 77,
        full_name: "vercel/ai-elements",
        description: "Unstyled streaming UI primitives for modern web apps",
        language: "TypeScript",
        stargazers_count: 14200,
        html_url: "https://github.com/vercel/ai-elements",
      },
    ],
  });
  assert.equal(ghFallback[0].repo.slug, "vercel/ai-elements");

  const hn = parseHnAlgolia({
    hits: [
      {
        objectID: "42001",
        title: "Show HN: A 40KB SQLite query visualizer in WebGPU",
        url: "https://sqliteviz.example.dev",
        points: 320,
        num_comments: 95,
        author: "karl",
        created_at_i: 1766650000,
      },
    ],
  });
  assert.equal(hn[0].hot, true);
  assert.equal(hn[0].signal.text, "▲ 320");

  const papers = parseHuggingFacePapers([
    {
      publishedAt: "2026-12-25T08:00:00Z",
      paper: {
        id: "2612.12345",
        title: "Test-Time Compute Scaling in Modular Code Agents",
        summary: "Guided trajectory pruning reduces token cost by 58%.",
        upvotes: 86,
      },
    },
  ]);
  assert.equal(papers[0].url, "https://huggingface.co/papers/2612.12345");
  assert.equal(papers[0].signal.text, "▲ 86");

  const v2 = parseV2exHotTopics([
    {
      id: 998,
      title: "分享一个轻量桌面效率工作流",
      content: "减少切窗口次数显著提升专注度。",
      replies: 108,
      created: 1766650000,
      node: { title: "分享创造" },
    },
  ]);
  assert.equal(v2[0].hot, true);
  assert.equal(v2[0].signal.text, "💬 108");

  const bb = parseBlockBeatsFlash({
    data: {
      data: [
        {
          id: 55,
          title: "现货比特币 ETF 连续净流入",
          content: "<p>单日净流入突破 6 亿美元。</p>",
          create_time: 1766650000,
        },
      ],
    },
  });
  assert.equal(bb[0].hot, true);
});

test("实时速看：自定义 RSS 直连失败自动降级 rss2json 网关与译文降级", async () => {
  const customBoard = {
    id: "custom-blog",
    name: "独立博客",
    rss: "https://unlisted-personal-blog.example.org/feed.xml",
  };

  const mockHttp = async (url) => {
    if (url.startsWith("https://unlisted-personal-blog.example.org")) {
      throw new Error("Domain not in networkAllow");
    }
    if (url.startsWith("https://api.rss2json.com/v1/api.json")) {
      return JSON.stringify({
        status: "ok",
        feed: { title: "Personal Blog" },
        items: [
          {
            title: "Local-first software architecture notes",
            link: "https://unlisted-personal-blog.example.org/post-1",
            pubDate: "2026-12-25 14:00:00",
            content: "<p>Why SQLite and zero-build tools feel instant.</p>",
          },
        ],
      });
    }
    if (url.startsWith("https://translate.googleapis.com")) {
      throw new Error("Timeout");
    }
    if (url.startsWith("https://api.mymemory.translated.net")) {
      return JSON.stringify({
        responseData: {
          translatedText: "本地优先软件架构笔记\n\n为什么 SQLite 和零构建工具响应极快。",
        },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const items = await fetchCustomRssBoard(customBoard, mockHttp);
  assert.equal(items.length, 1);
  assert.equal(items[0].isEn, true);

  const zh = await translateArticleToZh(items[0], mockHttp);
  assert.equal(zh.titleZh, "本地优先软件架构笔记");
  assert.equal(zh.bodyZh[0], "为什么 SQLite 和零构建工具响应极快。");
});

test("实时速看：单板块多源容灾、标题去重、启动参数路由与 64KiB 缓存压缩", async () => {
  assert.equal(detectIsEnglish("Introducing MCP 2.0 Protocol Specification"), true);
  assert.equal(detectIsEnglish("工信部推进国家算力互联互通节点建设"), false);

  assert.deepEqual(parseInitialNewsQuery("速看 #github rust"), {
    boardId: "github",
    query: "rust",
  });
  assert.deepEqual(parseInitialNewsQuery("财经"), {
    boardId: "finance",
    query: "",
  });
  assert.deepEqual(parseInitialNewsQuery("新闻 DeepSeek"), {
    boardId: null,
    query: "DeepSeek",
  });

  // 华尔街见闻失败时自动使用东方财富兜底成功返回
  const financeItems = await fetchBoardArticles(
    { id: "finance", name: "财经" },
    async (url) => {
      if (url.includes("awtmt.com")) throw new Error("Network error");
      return JSON.stringify({
        data: {
          fastNewsList: [
            { code: "101", title: "A股半导体板块走强！", summary: "午后放量拉升", showTime: "2026-12-26 10:00:00" },
            { code: "102", title: "A股半导体板块走强", summary: "重复标题应被去重", showTime: "2026-12-26 09:59:00" },
          ],
        },
      });
    },
  );
  assert.equal(financeItems.length, 1);

  // 构造超大缓存对象，验证压缩后严格小于 46KB（远低于 Tao 64KiB 限制）
  const huge = {};
  for (let b = 0; b < 12; b++) {
    huge[`board_${b}`] = Array.from({ length: 40 }, (_, i) => ({
      id: `id_${b}_${i}`,
      boardId: `board_${b}`,
      source: "测试信源",
      time: Date.now() - i * 1000,
      title: "超长标题测试".repeat(30) + i,
      body: ["超长正文段落测试".repeat(60), "第二段正文".repeat(60)],
      url: "https://example.com/news/" + i,
    }));
  }
  const compacted = compactCachePayload(huge, 44_000);
  const bytes = Buffer.byteLength(JSON.stringify(compacted), "utf8");
  assert.ok(bytes > 100 && bytes <= 44_000, `Expected <= 44000 bytes, got ${bytes}`);

  assert.equal(
    dedupeAndSortArticles([
      { id: "1", title: "【快讯】今日重磅新闻！", time: 100 },
      { id: "2", title: "【快讯】今日重磅新闻", time: 200 },
    ]).length,
    1,
  );
  assert.equal(parseRss2JsonPayload({ status: "error" }).length, 0);
});
