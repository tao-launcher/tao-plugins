# Tao Plugins

Tao Launcher 官方原生插件仓库：采用 **Git 仓库 + 静态索引 `registry.json` + `.tao`（ZIP）包 + GitHub Releases** 零服务器分发模式，供用户按需安装与更新。

## 目录结构

```text
tao-plugins/
├── plugins/
│   ├── calc-pad/              # 计算稿纸插件
│   ├── calendar/              # 日历与假期插件
│   ├── codec/                 # 编码与哈希插件
│   ├── currency/              # 汇率换算插件
│   ├── news-flash/            # 实时速看插件
│   ├── stock-monitor/         # 股票与加密货币插件
│   ├── subnet-calc/           # 子网掩码计算器插件
│   ├── timestamp/             # 时间戳转换插件
│   ├── translate/             # 词典与翻译插件
│   └── json-format/           # JSON 格式化插件（首个官方插件）
│       ├── plugin.json        # Tao v1 插件清单
│       ├── icon.svg
│       ├── index.html
│       ├── style.css
│       ├── theme.css          # Tao 毛玻璃双主题 token
│       ├── sdk.js             # Tao v1 零依赖官方 SDK
│       ├── json-core.js       # JSON 排版与转义
│       └── app.js
├── tests/                     # 插件逻辑、存储恢复、翻译交互及构建回归测试
├── scripts/
│   ├── lib/manifest.mjs       # 清单与资源安全校验
│   ├── lib/zip.mjs            # 零依赖确定性 .tao (PKZIP 2.0) 打包器
│   ├── verify-plugins.mjs     # 校验全部插件
│   ├── build-registry.mjs     # 打包 .tao + 图标 + 计算 SHA-256 + 生成 registry.json
│   └── serve-registry.mjs     # 本地静态测试源（http://127.0.0.1:8787/registry.json）
└── .github/workflows/
    ├── ci.yml                 # PR / push 自动校验与打包完整性测试
    └── release.yml            # 推 tag（v*）自动发布 .tao 与 registry.json 到 GitHub Release
```

## 当前收录插件

| 插件 | ID | 版本 | 权限 | 说明 |
|---|---|---|---|---|
| 计算稿纸 | `com.tao.calc-pad` | `1.0.1` | `storage`, `clipboard.read`, `clipboard.write` | 多行纸带式计算稿纸，支持高精度十进制运算、备注变量跨行引用、自动汇总、多稿纸管理与高清长图导出 |
| 日历与假期 | `com.tao.calendar` | `1.1.2` | `storage`, `clipboard.write`, `network` | 月历、GB/T 33661-2017 天文算法农历、二十四节气、干支生肖与法定节假日/调休安排，支持在线按年同步与离线缓存兜底 |
| 编码与哈希 | `com.tao.codec` | `1.0.1` | `storage`, `clipboard.read`, `clipboard.write` | 集 Base64 双向编解码、MD5/SHA1/SHA256/SHA512/HMAC、UUID v4/v7 生成、URL/Unicode/Hex 与 JWT 解码于一体 |
| 汇率换算 | `com.tao.currency` | `1.0.1` | `storage`, `clipboard.write`, `network` | 多币种实时联动汇率换算与牌价速查，支持框内算式、近 30 日汇率走势图、全球 38+ 货币搜索与离线缓存 |
| JSON 格式化 | `com.tao.json-format` | `1.3.1` | `storage`, `clipboard.read`, `clipboard.write` | 在同一编辑框内格式化、压缩、校验 JSON 并逐层增减转义，支持自动调节窗口高度、撤销、重做与本地草稿 |
| 实时速看 | `com.tao.news-flash` | `1.1.1` | `storage`, `clipboard.write`, `openExternal`, `network` | 聚合国内要闻、财经、科技、AI、GitHub 飙升与全网热榜的极简新闻速看插件，新闻正文实时联网拉取，支持拖拽调序与自定义板块 |
| 股票与加密货币 | `com.tao.stock-monitor` | `1.2.0` | `storage`, `clipboard.write`, `network` | 搜索 A股、港股、美股、黄金贵金属与加密货币（中英文/代码/拼音），加入自选列表实时监控价格、分时/24H 走势与涨跌幅 |
| 子网掩码计算器 | `com.tao.subnet-calc` | `1.0.1` | `storage`, `clipboard.read`, `clipboard.write` | IPv4 子网掩码与 CIDR 计算器，支持可用网段/广播地址计算、掩码十进制/十六进制双向转换与主机容量规划 |
| 时间戳转换 | `com.tao.timestamp` | `1.0.2` | `storage`, `clipboard.read`, `clipboard.write` | 多精度 Unix 时间戳（s/ms/μs/ns）与多时区日期时间双向转换，支持日志批量可读化与时间间隔推算 |
| 词典与翻译 | `com.tao.translate` | `1.0.2` | `storage`, `clipboard.read`, `clipboard.write`, `network` | 左右双栏智能词典与长文翻译，单词带英美音标、系统朗读与词性释义，支持多语种自动识别朗读与多引擎配置 |

### 数据与宿主兼容性

- 计算稿纸、JSON 编辑器、编码和翻译插件保留原有存档读取能力。超过单值 64 KiB 的内容会分块保存，写入完成后才更新索引。各安装包独立包含 `storage.js`，修改后运行 `npm test` 检查副本一致性。
- 稿纸读取失败时进入临时模式。点击顶部提示可重试并合并临时稿纸。Tao 内可拖动预览图导出 PNG，也可复制图片数据地址。独立浏览器支持直接下载。
- 词典在 Tao 内使用系统合成语音。恢复草稿时不会自动联网。翻译引擎设置单独保存。JWT 页只做本地解码，未验证签名，原文不会写入草稿。
- 汇率换算按货币对标记实时、缓存或参考价。旧版本缓存没有注明单个币种的来源，首次成功同步前按参考价展示。

### JSON 编辑器

输入或粘贴时保留原文。格式化、压缩和转义会直接替换编辑框中的内容，支持撤销和重做。格式化或压缩失败时，编辑框下方显示提示，原文保持不变。

窗口总高度按文本实际换行情况在 320–640 像素之间调整，超出后可在编辑框内滚动。宽度由 Tao 固定。

- **增加转义**（`⌘\`）先压缩 JSON 对象或数组，再增加一层转义。例如 `{"name":"Tao"}` 会变成 `{\"name\":\"Tao\"}`，可直接粘贴到字符串的双引号之间。
- **去除转义**（`⇧⌘\`）每次还原一层，支持 `{\"name\":\"Tao\"}` 和 `"{\"name\":\"Tao\"}"` 两种输入。还原后可以直接点击「格式化」或「压缩」。

连续点击可逐层处理。快捷键中的 ⌘ 也可替换为 Ctrl。

## 本地命令（无需安装任何第三方 npm 依赖，Node.js >= 20）

```bash
# 运行所有回归测试
npm test

# 1. 校验 plugins/ 下所有插件清单与资源合规性
npm run verify

# 2. 打包所有 .tao 文件、提取图标并生成 dist/registry.json
npm run build

# 3. 启动本地测试源（http://127.0.0.1:8787/registry.json）
npm run serve
```

如需把某个插件直接软链到本机 Tao 客户端即时调试：

```bash
ln -s "$(pwd)/plugins/json-format" \
  "$HOME/Library/Application Support/app.tao.desktop/plugins/com.tao.json-format"
```

然后在 Tao 搜索框执行 `> 重载插件` 即可生效。

## 新增插件规范

1. 在 `plugins/<目录名>/` 下创建插件目录，根目录必须包含 `plugin.json` 与入口 `.html`（如 `index.html`）。
2. `plugin.json` 必须满足：
   - `manifestVersion: 1`、`apiVersion: 1`
   - 唯一 `id`（反向域名格式，如 `com.tao.timestamp`）与 SemVer `version`
   - 仅声明实际需要的 `permissions`（`storage` / `clipboard.read` / `clipboard.write` / `openExternal` / `network`）；若声明 `network`，必须提供非空 `networkAllow` 域名白名单
   - 禁止在发布版清单中保留 `devUrl`
   - 仅包含允许的静态资源扩展名（`.html/.js/.mjs/.css/.json/.svg/.png/.jpg/.jpeg/.webp/.ico/.woff2`），禁止符号链接
3. 运行 `npm test && npm run verify && npm run build` 确认无报错后提交 PR。

## 发布新版本索引

推送形如 `v0.1.0` 的 Git tag 后，GitHub Actions（`release.yml`）会自动校验、打包并发布 GitHub Release，客户端可直接订阅固定地址：

```text
https://github.com/tao-launcher/tao-plugins/releases/latest/download/registry.json
```
