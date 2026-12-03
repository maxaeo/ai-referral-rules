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
| GA4 导出 | 会话来源 / 媒介 × 着陆页 × 年月 × 会话数，中英文界面列名都认（`--preset ga4`） |
| 其他统计导出 | 用 `--map referer=列,page=列,count=列,time=列` 指定 |

```bash
node bin/ai-referral-report.js --in 访问日志.csv --self example.com --host example.com,www.example.com --from 2026-11-01 --to 2026-11-30 --out out/
node bin/ai-referral-report.js --in ga4.csv --preset ga4 --out out/
# 关联线索：同一设备、同一天，取线索时间前最后一次访问的来源
node bin/ai-referral-report.js --in 访问.jsonl --leads 线索.csv --leads-map device=did,time=提交时间 --out out/
```

输出 `report.md` 和 `report.json`：按月的渠道访问次数 / 去重访客、AI 逐平台、怎么进来的（App 内 / 网页 / 只带来源参数）、AI 访客的落地页 Top 10、搜索逐引擎、AI 现场抓取与爬虫、线索按渠道和 AI 平台。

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
- 只用 GA4 时，App 内打开（来源页为空）认不出来，这是只有来源页时的上限。

## 测试

```bash
npm test
```

用例包括真实网站脱敏样例（UA、来源页、网址，网站域名统一换成 example.com）和规则用例，外加三种输入格式的月报测试。

## 致谢与相关

- AI 平台名单的一部分来自 [GEOInflow](https://github.com/yaojingang/GEOInflow)（MIT）的 `config/liekan/ai-platform-coverage.json`，在此基础上补了 App 内置浏览器 UA、国内 AI 来源域名和反例。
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
- `bin/ai-referral-report.js` — a CLI (Node.js 20+, zero dependencies) that reads front-end event exports (csv/jsonl), nginx/Apache logs, or GA4 exports and writes a monthly Markdown + JSON report (channel visits / unique visitors, AI by platform, landing pages, AI fetchers and crawlers, optional lead attribution).

Results are **identified AI referrals**, not all AI traffic: assistants that strip the referrer and have no in-app browser signature fall into direct traffic.

Platform list partly derived from [GEOInflow](https://github.com/yaojingang/GEOInflow) (MIT). MIT licensed.
