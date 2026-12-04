# ai-referral-rules

认出网站访问里**从 AI 助手点过来的真人**：豆包、元宝、千问、Kimi、DeepSeek、文心、ChatGPT、Gemini、Claude、Perplexity、Meta AI 等，**包括 AI App 内置浏览器打开、没有来源页的那一部分**。拿你现有的访问日志或统计导出就能算，不用加埋点。

[English](#english)

```bash
git clone https://github.com/maxaeo/ai-referral-rules && cd ai-referral-rules
node bin/ai-referral-report.js --in access.log --self example.com --out out/
```

只依赖 Node.js 20+，没有第三方依赖。

由 [MaxAEO](https://maxaeo.ai)（国内 [maxaeo.cn](https://maxaeo.cn)）维护。MaxAEO 监测你的品牌在 ChatGPT、豆包、DeepSeek 等 AI 回答里有没有被提到、被引用；这个仓库看另一半：AI 实际给你的网站带来了多少访问。

## 为什么要单独认

从国内 AI App 的回答里点开网页，App 多数用内置浏览器打开，**不带来源页（Referer）、也不带 UTM**。只看来源页的统计工具会把这些访问算成「直接访问」。我们在一个国内教育网站上逐条核过：豆包带来的访问里，约四分之三是 App 内打开，只能靠 UA 认出来。

本仓库把这些识别依据整理成一份规则文件，附识别函数、命令行月报和测试用例。

## 识别顺序

1. **爬虫先排掉**：AI 现场抓取（用户提问时 AI 来读页面，如 ChatGPT-User、Claude-User、豆包代办虚拟机）→ AI 爬虫（GPTBot、Bytespider 等）→ 通用爬虫关键词 → 打点自带的爬虫标记（`is_bot`）。
2. **AI App 内置浏览器 UA**：豆包 `doubao` / `aid/482431` / 鸿蒙 `appname/nova_ai`、元宝 `yuanbao/`、千问 `aliapp(tongyi`、Kimi `kimi/`、Dola `appname/dola`、Claude 桌面端 `claude/`。
3. **AI 来源页**：36 个域名（含 `l.meta.ai`、必应 `/chat` 路径）。
4. **网址里的 AI 来源参数**：`utm_source=chatgpt.com` 等（ChatGPT 回答里的链接多数只带这个）。
5. 搜索引擎 → 站内 → 其他引荐 → 直接访问。

每条规则都写了依据（`why`），不能当证据的特征单独列在 `notEvidence`：例如 `use_xbridge3` 是字节系通用容器参数，抖音也带；百度 App、夸克里 AI 回答和普通搜索分不开。

## 输入

| 输入 | 说明 |
|---|---|
| 前端打点导出（csv / jsonl） | 列名自动猜（ua / referer / url / time / did / is_bot …），猜不中用 `--map` 指定 |
| nginx / Apache 访问日志 | combined 格式；自动去掉静态资源、非 GET、Next.js 站内预取 `_rsc=`；设备 = IP + UA；额外统计 AI 现场抓取和爬虫 |
| 阿里云 / 腾讯云 CDN 离线日志 | 控制台按小时下载的 `.gz` 直接给，不用解压；格式按两家官方文档的字段顺序解析，和 nginx 日志一样出报告 |
| GA4 导出 | 报告页「流量获取」主维度选来源 / 媒介 →「共享此报告 → 下载 CSV」的原样文件，或探索里导的会话来源 / 媒介 × 着陆页 × 年月 × 会话数，中英文界面都认（`--preset ga4`）。GA4 自己会把一部分 chatgpt.com 的媒介改成 organic、归到自然搜索，这里按来源认回 AI |
| 百度统计导出 | 「来源分析 → 全部来源（切到来源网站）」和「访问分析 → 入口页面」两份 CSV 一起给（`--preset baidu`），文件名保持下载时的原名。GBK 编码、总计行自动处理；ChatGPT 这类只带 `utm_source` 的访问在百度统计里统一记在「自定义来源」，靠入口页面网址里的参数拆出来 |
| 其他统计导出 | 用 `--map referer=列,page=列,count=列,time=列` 指定 |

```bash
node bin/ai-referral-report.js --in 访问日志.csv --self example.com --host example.com,www.example.com --from 2026-11-01 --to 2026-11-30 --out out/
node bin/ai-referral-report.js --in ga4.csv --preset ga4 --out out/
node bin/ai-referral-report.js --preset baidu --in 全部来源_20261101-20261130.csv --in 入口页面_20261101-20261130.csv --self example.com --out out/
node bin/ai-referral-report.js --in example.com_2026_11_08_000000_010000.gz --in example.com_2026_11_08_010000_020000.gz --self example.com --out out/
# 关联线索：同一设备、同一天，取线索时刻之前最后一次有外部来源的访问（直接访问不抢功劳，线索之后的访问不算）
node bin/ai-referral-report.js --in 访问.jsonl --leads 线索.csv --leads-map device=did,time=提交时间 --out out/
```

输出 `report.md` 和 `report.json`：按月的渠道访问次数 / 去重访客、AI 逐平台、怎么进来的（App 内 / 网页 / 只带来源参数）、AI 访客的落地页 Top 10、搜索逐引擎、AI 现场抓取与爬虫、线索按渠道和 AI 平台。

服务器 / CDN 日志里的 AI 爬虫会多两样：

- **按用途分**：训练（GPTBot、ClaudeBot…）、搜索（OAI-SearchBot、PerplexityBot…，给 AI 搜索建索引，和被引用直接相关）、未说明（厂商没公开用途的，不猜）。
- **官方 IP 段核验**：OpenAI、Anthropic、Perplexity、Mistral、DuckDuckGo、Common Crawl 公布了爬虫 IP 段（`rules/bot-ranges.json`，`node bin/update-bot-ranges.js` 更新）。UA 自称 GPTBot / ChatGPT-User、IP 却不在官方段里的算「冒充」，不计数。

### 示例报告

[`examples/sample-report.md`](examples/sample-report.md) 是用合成示例日志（[`examples/sample-access.log`](examples/sample-access.log)，不是任何真实网站）跑出来的完整报告，节选：

| 月份 | AI来访 | 搜索 | 其他引荐 | 直接访问 |
|---|---:|---:|---:|---:|
| 2026-11 | 186 | 525 | 55 | 540 |

| 月份 | AI 平台 | 怎么进来的 |
|---|---|---|
| 2026-11 | 豆包 75，ChatGPT 55，元宝 21，千问 11，DeepSeek 7，Kimi 6，Perplexity 6，Gemini 5 | App 内打开 101，网页 44，只带 utm 41 |

只看来源页的工具，这 186 次里「App 内打开」的 101 次会被算成直接访问。

## 在代码里用

```bash
npm install github:maxaeo/ai-referral-rules
```

```js
import { classify } from 'ai-referral-rules';

classify(
  { ua: 'Mozilla/5.0 (iPhone; ...) doubao_13.5.0', referer: '', url: 'https://example.com/' },
  { selfDomains: ['example.com'] },
);
// → { channel: 'AI来访', platform: '豆包', end: 'App', evidence: 'ua:doubao' }
```

规则文件本身是数据，可以直接被别的语言读：`import rules from 'ai-referral-rules/rules'`。

## 口径

- 结果是**已识别的 AI 来访**，不是全部：DeepSeek、智谱、秘塔、Kimi 网页版多数不带来源，认不出的会落在「直接访问」。
- AI 现场抓取（ChatGPT-User 等）是「AI 正在读你的页面」的证据，单独统计，不算真人来访。
- 只用 GA4 或百度统计时，App 内打开（来源页为空）认不出来，这是只有来源页时的上限；要看这部分，上传服务器或 CDN 日志。

## 测试

```bash
npm test
```

用例包括真实网站脱敏样例（UA、来源页、网址，网站域名统一换成 example.com）和规则用例，外加各种输入格式（打点、nginx、阿里云 / 腾讯云 CDN、GA4、百度统计）的月报测试和官方 IP 段核验测试。

## 致谢与相关

- AI 平台名单的一部分来自 [GEOInflow](https://github.com/yaojingang/GEOInflow)（MIT）的 `config/liekan/ai-platform-coverage.json`，在此基础上补了 App 内置浏览器 UA、国内 AI 来源域名和反例；官方爬虫 IP 段的来源清单参考了它的 `crawler-range-baselines.json`。
- 想看「AI 能不能抓到、会不会引用你的页面」：[maxaeo-geo-toolkit](https://github.com/maxaeo/maxaeo-geo-toolkit)、[llms-txt-validator](https://github.com/maxaeo/llms-txt-validator)。

发现新的 AI App UA 或来源域名，欢迎提 Issue，附一条脱敏样例（UA / 来源页 / 网址）。

---

## English

Identify **human visits referred by AI assistants** in the logs or analytics exports you already have — ChatGPT, Gemini, Claude, Perplexity, Meta AI, and Chinese assistants such as Doubao, Yuanbao, Qwen, Kimi and DeepSeek — **including in-app browser opens that carry no referrer**. No tracking script needed.

Maintained by [MaxAEO](https://maxaeo.ai), which tracks whether AI answers in ChatGPT, Gemini, Perplexity, Doubao, DeepSeek and others mention and cite your brand. This repo covers the other half: how many visits AI actually sends to your site.

Many AI apps open links in an in-app browser that sends neither a `Referer` nor UTM parameters, so referrer-only analytics count them as direct traffic. On one Chinese education site we checked visit by visit, about three quarters of Doubao-referred visits were in-app opens identifiable only by user agent.

This package ships:

- `rules/ai-sources.json` — AI app UAs, AI referrer domains, `utm_source` aliases, search engines, AI user-triggered fetchers and crawlers, plus known non-evidence patterns, each with a `why`.
- `classify()` — one function, order: bots → AI app UA → AI referrer → AI `utm_source` → search → internal → other referral → direct.
- `bin/ai-referral-report.js` — a CLI (Node.js 20+, zero dependencies) that reads front-end event exports (csv/jsonl), nginx/Apache logs, Alibaba Cloud / Tencent Cloud CDN logs (`.gz`), GA4 exports, or Baidu Tongji exports, and writes a monthly Markdown + JSON report (channel visits / unique visitors, AI by platform, landing pages, AI fetchers and crawlers, optional lead attribution).
- AI crawlers are split by purpose (training / search / undisclosed) and verified against the vendors' published IP ranges (`rules/bot-ranges.json`, refresh with `node bin/update-bot-ranges.js`); a self-declared GPTBot or ChatGPT-User outside those ranges is counted as spoofed.
- A sample report generated from synthetic logs: [`examples/sample-report.md`](examples/sample-report.md).

Results are **identified AI referrals**, not all AI traffic: assistants that strip the referrer and have no in-app browser signature fall into direct traffic.

Platform list partly derived from [GEOInflow](https://github.com/yaojingang/GEOInflow) (MIT). MIT licensed.
