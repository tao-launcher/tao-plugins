import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeHtmlEntities,
  dedupeAndSortArticles,
  detectIsEnglish,
  extractFirstImageUrl,
  extractHtmlToBlocks,
  extractReadableArticleFromHtml,
  fetchArticleDetail,
  fetchBoardArticles,
  fetchCustomRssBoard,
  htmlToParagraphs,
  parseArxivAtomFeed,
  parseBaiduHotBoard,
  parseBaiduNewsSearchHtml,
  parseBilibiliPopular,
  parseBlockBeatsArticles,
  parseEastmoneyFastNews,
  parseGitHubSearchRepos,
  parseGitHubTrendingHtml,
  parseHnAlgolia,
  parseHuggingFacePapers,
  parseInitialNewsQuery,
  parseJuejinRank,
  parseMarkdownToBlocks,
  parseRubyChinaTopics,
  parseSinaRollNews,
  parseSspaiArticles,
  parseToutiaoHotBoard,
  parseV2exHotTopics,
  parseWallstreetcnArticles,
  parseWeiboHotSearch,
  parseXmlFeed,
  parseZhihuHotList,
  translateDetailToZh,
} from "../plugins/news-flash/feeds.mjs";

test("实时速看：列表解析仅保留轻量元数据，不在本地携带或缓存详情正文", () => {
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0">
      <channel>
        <title>IT之家</title>
        <item>
          <title><![CDATA[国产操作系统桌面更新发布]]></title>
          <link>https://www.ithome.com/0/100/200.htm</link>
          <description><![CDATA[<p>列表阶段不应持久化正文。</p>]]></description>
          <pubDate>Fri, 25 Dec 2026 10:00:00 GMT</pubDate>
        </item>
      </channel>
    </rss>`;

  const rssItems = parseXmlFeed(rssXml, {
    boardId: "tech",
    defaultSource: "IT之家",
    feedUrl: "https://www.ithome.com/rss/",
  });
  assert.equal(rssItems.length, 1);
  assert.equal(rssItems[0].title, "国产操作系统桌面更新发布");
  assert.equal(rssItems[0].body, undefined);
  assert.equal(rssItems[0].detailMeta.feedUrl, "https://www.ithome.com/rss/");

  const wscn = parseWallstreetcnArticles({
    data: {
      items: [
        {
          resource_type: "article",
          resource: {
            id: 3729100,
            title: "全球算力资本开支进入新一轮上行周期",
            display_time: 1766650000,
            uri: "https://wallstreetcn.com/articles/3729100",
            author: { display_name: "见智研究" },
          },
        },
      ],
    },
  });
  assert.equal(wscn.length, 1);
  assert.equal(wscn[0].body, undefined);
  assert.deepEqual(wscn[0].detailMeta, {
    kind: "wscn-article",
    articleId: "3729100",
  });

  const sina = parseSinaRollNews({
    result: {
      data: [
        {
          docid: "doc1",
          title: "全国铁路实施新运行图",
          media_name: "澎湃新闻",
          ctime: "1766651000",
          url: "https://news.sina.com.cn/c/doc1.shtml",
        },
      ],
    },
  });
  assert.equal(sina[0].body, undefined);
  assert.equal(sina[0].source, "澎湃新闻");
});

test("实时速看：网页 HTML 正文提取器兼容新浪、IT之家、中新网与内嵌 JSON 正文", () => {
  const sinaHtml = `
    <html>
      <body>
        <header><nav>顶部导航噪音</nav></header>
        <div class="article" id="artibody">
          <h2>核心城市群通行提速</h2>
          <p>第一段：全国铁路新运行图将于下月零时起正式实行，增开客运列车 230 列。</p>
          <p><img data-src="//n.sinaimg.cn/news/train_photo.jpg" /></p>
          <p>第二段：京津冀与长三角至成渝最快旅行时间压缩 42 分钟。</p>
          <p>责任编辑：张三</p>
        </div>
        <div class="comment-wrap"><p>评论区噪音内容</p></div>
      </body>
    </html>
  `;
  const blocks = extractReadableArticleFromHtml(sinaHtml, "https://news.sina.com.cn/c/doc1.shtml");
  assert.equal(blocks[0].type, "h");
  assert.equal(blocks[0].text, "核心城市群通行提速");
  assert.equal(blocks[1].type, "p");
  assert.match(blocks[1].text, /增开客运列车 230 列/);
  assert.equal(blocks[2].type, "img");
  assert.equal(blocks[2].src, "https://n.sinaimg.cn/news/train_photo.jpg");
  assert.equal(blocks.some((b) => b.text?.includes("评论区噪音")), false);

  const ssrJsonHtml = `<html><body><script>window.initialState={"widgetContent":"<p>第一段深度商业报道正文内容超过五十个字符，验证服务端渲染内嵌 JSON 提取逻辑准确工作。</p><p>第二段产业链上下游访谈与数据拆解详情。</p>"}</script></body></html>`;
  const jsonBlocks = extractReadableArticleFromHtml(ssrJsonHtml, "https://36kr.com/p/123");
  assert.equal(jsonBlocks.length, 2);
  assert.match(jsonBlocks[0].text, /深度商业报道正文/);
});

test("实时速看：Markdown 解析器支持 GitHub README、代码块、相对图片与 Jina 正文", () => {
  const md = `Title: Sample Title
Markdown Content:
[![Build](https://img.shields.io/badge/build-passing-green)](https://example.com)

# Web Agent Runtime

![Architecture](docs/arch.png)

Fast zero-dependency browser automation runtime in **Rust**.

- 18MB memory footprint
- Built-in MCP server mode

\`\`\`bash
cargo install web-agent-rs
\`\`\`
`;
  const blocks = parseMarkdownToBlocks(md, {
    rawBaseUrl: "https://raw.githubusercontent.com/browser-use/web-agent-rs/HEAD/",
  });
  assert.equal(blocks[0].type, "h");
  assert.equal(blocks[0].text, "Web Agent Runtime");
  assert.equal(blocks[1].type, "img");
  assert.equal(
    blocks[1].src,
    "https://raw.githubusercontent.com/browser-use/web-agent-rs/HEAD/docs/arch.png",
  );
  assert.ok(blocks.some((b) => b.type === "li" && b.items.length === 2));
  assert.ok(blocks.some((b) => b.type === "code" && b.text.includes("cargo install")));
});

test("实时速看：按需实时拉取华尔街见闻、掘金、少数派、GitHub README、V2EX 与 HN 详情", async () => {
  const mockHttp = async (url, init = {}) => {
    if (url.includes("apiv1/content/articles/3729100")) {
      return JSON.stringify({
        data: {
          content_short: "超大规模云厂商下季度资本开支指引超预期。",
          content: "<p>第一段：算力产业链订单排期已延伸至明年三季度。</p><p>第二段：1.6T 光模块与液冷机柜需求最为紧俏。</p>",
          author: { display_name: "华尔街见闻" },
        },
      });
    }
    if (url.includes("api.juejin.cn/content_api/v1/article/detail")) {
      const body = JSON.parse(init.body);
      assert.equal(body.article_id, "745001");
      return JSON.stringify({
        data: {
          article_info: {
            mark_content: "## 架构演进\n\n通过细粒度增量缓存将全量检查耗时压入百毫秒级。\n\n- 零运行时依赖\n- 原生并发调度",
          },
        },
      });
    }
    if (url.includes("api.github.com/repos/browser-use/web-agent-rs/readme")) {
      return JSON.stringify({
        encoding: "base64",
        content: Buffer.from("# web-agent-rs\n\nLightweight Rust agent runtime for macOS & Linux.\n", "utf8").toString("base64"),
      });
    }
    if (url.includes("v2ex.com/api/topics/show.json")) {
      return JSON.stringify([
        {
          id: 998,
          content_rendered: "<p>分享一套精简桌面开发机常驻软件后的效率提升心得。</p>",
          supplements: [{ content_rendered: "<p>补充了快捷键配置清单。</p>" }],
        },
      ]);
    }
    if (url.includes("v2ex.com/api/replies/show.json")) {
      return JSON.stringify([
        { member: { username: "dev_lin" }, thanks: 12, content: "单顶栏左列表右正文确实最耐看。" },
      ]);
    }
    if (url.includes("hn.algolia.com/api/v1/items/42001")) {
      return JSON.stringify({
        id: 42001,
        children: [{ author: "karl", text: "<p>Zero-dependency tools age like fine wine.</p>" }],
      });
    }
    if (url === "https://external-tech-blog.example.dev/post") {
      throw new Error("Domain not in networkAllow");
    }
    if (url === "https://r.jina.ai/https://external-tech-blog.example.dev/post") {
      return "Title: SQLite WebGPU\nMarkdown Content:\nWe built a 40KB local SQLite B-tree visualizer using WebGPU shaders.\n\nIt mounts 500MB databases directly via File System Access API.";
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  // 1) WallstreetCN live detail
  const wscnDetail = await fetchArticleDetail(
    {
      id: "wscn-art-3729100",
      title: "算力资本开支指引上调",
      url: "https://wallstreetcn.com/articles/3729100",
      detailMeta: { kind: "wscn-article", articleId: "3729100" },
    },
    mockHttp,
  );
  assert.equal(wscnDetail.blocks[0].type, "quote");
  assert.equal(wscnDetail.blocks.length, 3);

  // 2) Juejin POST markdown detail
  const jjItems = parseJuejinRank({
    data: [{ content: { content_id: "745001", title: "高性能架构实践", ctime: 1766650000 } }],
  });
  const jjDetail = await fetchArticleDetail(jjItems[0], mockHttp);
  assert.equal(jjDetail.blocks[0].text, "架构演进");

  // 3) GitHub Repo base64 README live decode
  const ghHtml = `
    <article class="Box-row">
      <h2><a href="/browser-use/web-agent-rs">browser-use/web-agent-rs</a></h2>
      <p>Rust browser runtime.</p>
      <span itemprop="programmingLanguage">Rust</span>
    </article>`;
  const ghItems = parseGitHubTrendingHtml(ghHtml);
  const ghDetail = await fetchArticleDetail(ghItems[0], mockHttp);
  assert.equal(ghDetail.blocks[0].text, "web-agent-rs");
  assert.match(ghDetail.blocks[1].text, /Lightweight Rust agent runtime/);

  // 4) V2EX live post + replies
  const v2Items = parseV2exHotTopics([{ id: 998, title: "开发机工作流", replies: 32, created: 1766650000 }]);
  const v2Detail = await fetchArticleDetail(v2Items[0], mockHttp);
  assert.equal(v2Detail.blocks.length, 2);
  assert.equal(v2Detail.comments.length, 1);
  assert.match(v2Detail.comments[0].author, /@dev_lin/);

  // 5) HN external domain auto-fallback to r.jina.ai + HN discussion comments
  const hnItems = parseHnAlgolia({
    hits: [{ objectID: "42001", title: "Show HN: SQLite WebGPU", url: "https://external-tech-blog.example.dev/post", points: 310 }],
  });
  const hnDetail = await fetchArticleDetail(hnItems[0], mockHttp);
  assert.ok(hnDetail.blocks.some((b) => b.text?.includes("500MB databases")));
  assert.equal(hnDetail.comments[0].author, "HN @karl");
});

test("实时速看：热榜话题实时资讯聚合与英文全文分段翻译", async () => {
  const baiduNewsHtml = `
    <div class="result-op c-container xpath-log new-pmd">
      <h3 class="news-title_1YtI1"><a href="https://news.sina.com.cn/c/c919.shtml">C919新开沪港定期商业航班</a></h3>
      <span class="c-color-gray">新华社</span>
      <span class="c-font-normal c-color-text">记者从东航获悉，国产大飞机C919今日正式新开两条定期商业航线，机队日均利用率稳步提升。</span>
    </div>
  `;
  const parsedNews = parseBaiduNewsSearchHtml(baiduNewsHtml);
  assert.equal(parsedNews.length, 1);
  assert.equal(parsedNews[0].media, "新华社");

  const hotItems = parseBaiduHotBoard({
    data: {
      cards: [{ content: [{ word: "C919新开沪港快线", desc: "国产大飞机航线网络持续加密。", hotScore: "4900000" }] }],
    },
  });
  const hotDetail = await fetchArticleDetail(hotItems[0], async (url) => {
    if (url.includes("baidu.com/s?tn=news")) return baiduNewsHtml;
    if (url.includes("news.sina.com.cn/c/c919.shtml")) {
      return `<div id="artibody"><p>新华社上海电：国产大型客机 C919 今日新开沪港及成渝定期商业航线。</p><p>截至目前累计安全承运旅客突破新里程碑。</p></div>`;
    }
    throw new Error(url);
  });
  assert.ok(hotDetail.blocks.some((b) => b.text?.includes("国产大型客机 C919")));

  // Live translation of detail blocks
  const translated = await translateDetailToZh(
    "SQLite WebGPU Visualizer",
    [
      { type: "h", text: "Overview" },
      { type: "p", text: "Mounts local databases without uploading any bytes." },
      { type: "code", text: "npm run start" },
    ],
    async () =>
      JSON.stringify({
        sentences: [
          { trans: "SQLite WebGPU 可视化器\n\n" },
          { trans: "概览\n\n" },
          { trans: "在本地挂载数据库，不上传任何字节。" },
        ],
      }),
  );
  assert.equal(translated.titleZh, "SQLite WebGPU 可视化器");
  assert.equal(translated.blocksZh[0].text, "概览");
  assert.equal(translated.blocksZh[1].text, "在本地挂载数据库，不上传任何字节。");
  assert.equal(translated.blocksZh[2].text, "npm run start");
});

test("实时速看：其余板块解析、自定义 RSS 降级与唤醒词路由", async () => {
  assert.equal(decodeHtmlEntities("A&amp;B &#x26A1;"), "A&B ⚡");
  assert.equal(extractFirstImageUrl(`<p><img src="https://img.example.com/a.png"/></p>`), "https://img.example.com/a.png");
  assert.equal(htmlToParagraphs("<p>简短有效段落内容。</p>")[0], "简短有效段落内容。");
  assert.equal(extractHtmlToBlocks("<blockquote>引用核心观点内容</blockquote>")[0].type, "quote");
  assert.equal(detectIsEnglish("Introducing MCP 2.0 Specification"), true);
  assert.deepEqual(parseInitialNewsQuery("速看 #github rust"), { boardId: "github", query: "rust" });

  assert.equal(
    parseEastmoneyFastNews({ data: { fastNewsList: [{ code: "1", title: "工信部发布新规", showTime: "2026-12-26 10:00:00" }] } }).length,
    1,
  );
  assert.equal(
    parseGitHubSearchRepos({ items: [{ id: 1, full_name: "a/b", description: "desc", stargazers_count: 100 }] }).length,
    1,
  );
  assert.equal(
    parseZhihuHotList({ data: [{ detail_text: "500 万热度", target: { id: 9, title: "知乎热榜测试" } }] }).length,
    1,
  );
  assert.equal(
    parseWeiboHotSearch({ data: { realtime: [{ note: "微博热搜测试", num: 900000, label_name: "沸" }] } }).length,
    1,
  );
  assert.equal(
    parseHuggingFacePapers([{ paper: { id: "2612.00001", title: "Scaling Code Agents", upvotes: 55 } }]).length,
    1,
  );
  assert.equal(
    parseBlockBeatsArticles({ data: { data: [{ id: 1, title: "比特币 ETF 净流入", create_time: 1766650000 }] } }).length,
    1,
  );

  const customItems = await fetchCustomRssBoard(
    { id: "custom-1", name: "Blog", rss: "https://unlisted.example.org/rss.xml" },
    async (url) => {
      if (url.startsWith("https://unlisted.example.org")) throw new Error("Blocked");
      return JSON.stringify({
        status: "ok",
        items: [{ title: "Custom RSS Title", link: "https://unlisted.example.org/1", pubDate: "2026-12-26 08:00:00" }],
      });
    },
  );
  assert.equal(customItems.length, 1);
  assert.equal(customItems[0].body, undefined);

  const boardItems = await fetchBoardArticles({ id: "finance", name: "财经" }, async (url) => {
    if (url.includes("awtmt.com")) throw new Error("Fail primary");
    if (url.includes("sina.com.cn")) {
      return JSON.stringify({
        result: { data: [{ docid: "s1", title: "A股算力板块走强", media_name: "新浪财经", ctime: "1766650000", url: "https://finance.sina.com.cn/s1.shtml" }] },
      });
    }
    return JSON.stringify({ data: { fastNewsList: [] } });
  });
  assert.equal(boardItems.length, 1);
  assert.equal(dedupeAndSortArticles([{ title: "重复标题！", time: 1 }, { title: "重复标题", time: 2 }]).length, 1);
});

test("实时速看：新增直连源（少数派 JSON、头条热榜、B站热门、RubyChina、ArXiv API）列表与实时详情", async () => {
  // 1) SSPai list + detail
  const sspaiList = parseSspaiArticles(
    {
      data: [
        {
          id: 121563,
          title: "桌面端高效率键盘流设计实践",
          released_time: 1766700000,
          like_count: 88,
          author: { nickname: "设计师阿林" },
        },
      ],
    },
    "tech",
    "少数派",
  );
  assert.equal(sspaiList.length, 1);
  assert.equal(sspaiList[0].detailMeta.kind, "sspai-article");

  const sspaiDet = await fetchArticleDetail(sspaiList[0], async (url) => {
    assert.match(url, /sspai\.com\/api\/v1\/article\/info\/get\?id=121563/);
    return JSON.stringify({
      data: {
        author: { nickname: "设计师阿林" },
        promote_image: "https://cdnfile.sspai.com/cover.png",
        body: "<p>第一段：优秀的工具应当减少视觉噪音。</p><p>第二段：所有操作皆可通过单手快捷键触达。</p>",
      },
    });
  });
  assert.equal(sspaiDet.subtitle, "作者：设计师阿林");
  assert.equal(sspaiDet.blocks[0].type, "img");
  assert.equal(sspaiDet.blocks.length, 3);

  // 2) Toutiao hot board
  const ttItems = parseToutiaoHotBoard({
    data: [{ ClusterIdStr: "772342", Title: "国产超算最新突破", HotValue: "8330000", Label: "沸" }],
  });
  assert.equal(ttItems.length, 1);
  assert.equal(ttItems[0].signal.text, "833万热");
  assert.equal(ttItems[0].url, "https://www.toutiao.com/trending/772342/");

  // 3) Bilibili popular list + live view detail
  const biliItems = parseBilibiliPopular({
    data: {
      list: [
        {
          bvid: "BV1xx411c7mD",
          title: "硬核拆解新一代开源芯片架构",
          pubdate: 1766700000,
          owner: { name: "硬件极客" },
          stat: { view: 365000 },
          rcmd_reason: { content: "百万点赞技术科普" },
        },
      ],
    },
  });
  assert.equal(biliItems.length, 1);
  assert.equal(biliItems[0].signal.text, "▶ 36.5万");

  const biliDet = await fetchArticleDetail(biliItems[0], async (url) => {
    assert.match(url, /api\.bilibili\.com\/x\/web-interface\/view\?bvid=BV1xx411c7mD/);
    return JSON.stringify({
      data: {
        pic: "http://i0.hdslb.com/bfs/archive/chip.jpg",
        title: "硬核拆解新一代开源芯片架构",
        desc: "本期视频深入讲解指令集流水线优化。\n附开源仓库与测试基准数据。",
        owner: { name: "硬件极客" },
        stat: { view: 365000, danmaku: 2100, like: 42000 },
        pages: [{ part: "指令集概览" }, { part: "实测跑分对比" }],
      },
    });
  });
  assert.match(biliDet.subtitle, /硬件极客/);
  assert.equal(biliDet.blocks[0].src, "https://i0.hdslb.com/bfs/archive/chip.jpg");
  assert.ok(biliDet.blocks.some((b) => b.type === "li" && b.items.length === 2));

  // 4) RubyChina list + detail + replies
  const rcItems = parseRubyChinaTopics({
    topics: [{ id: 44005, title: "聊聊代码的复杂性治理", node_name: "架构", replies_count: 18 }],
  });
  assert.equal(rcItems.length, 1);
  const rcDet = await fetchArticleDetail(rcItems[0], async (url) => {
    if (url.endsWith("/44005.json")) {
      return JSON.stringify({
        topic: {
          node_name: "架构",
          user: { login: "arch_chen" },
          body: "## 核心原则\n\n保持模块边界清晰，避免过度抽象带来的认知负担。",
        },
      });
    }
    return JSON.stringify({
      replies: [{ user: { login: "coder_wang" }, body_html: "<p>深有同感，简单直接的代码最易维护。</p>" }],
    });
  });
  assert.equal(rcDet.subtitle, "作者：@arch_chen · 架构");
  assert.equal(rcDet.comments[0].author, "@coder_wang");

  // 5) ArXiv Atom HTTPS upgrade + id_list live abstract fetch
  const arxivXml = `<feed>
    <entry>
      <id>http://arxiv.org/abs/2612.41455v1</id>
      <published>2026-12-26T18:00:00Z</published>
      <title>Efficient Speculative Decoding\n  for Long-Context Reasoning</title>
      <arxiv:primary_category term="cs.CL" />
    </entry>
  </feed>`;
  const axItems = parseArxivAtomFeed(arxivXml);
  assert.equal(axItems.length, 1);
  assert.equal(axItems[0].url, "https://arxiv.org/abs/2612.41455v1");
  assert.equal(axItems[0].title, "Efficient Speculative Decoding for Long-Context Reasoning");

  const axDet = await fetchArticleDetail(axItems[0], async (url) => {
    assert.match(url, /export\.arxiv\.org\/api\/query\?id_list=2612\.41455v1/);
    return `<feed><entry>
      <author><name>Alice Zhang</name></author>
      <author><name>Bob Li</name></author>
      <arxiv:comment>Accepted at ICLR 2027</arxiv:comment>
      <summary>We propose a memory-aware draft verification tree achieving 3.4x wall-clock speedup.</summary>
    </entry></feed>`;
  });
  assert.equal(axDet.subtitle, "Authors: Alice Zhang, Bob Li");
  assert.equal(axDet.blocks[0].type, "quote");
  assert.match(axDet.blocks[2].text, /3\.4x wall-clock speedup/);
});
