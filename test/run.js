#!/usr/bin/env node
// node tests/run.mjs —— 识别用例（真实脱敏 + 规则）+ 三种输入格式的月报冒烟测试
import { readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify } from '../src/classify.js';

const here = fileURLToPath(new URL('.', import.meta.url));
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('✗', msg); } };

for (const file of ['cases-real.json', 'cases-rules.json']) {
  for (const c of JSON.parse(readFileSync(join(here, file), 'utf8'))) {
    const r = classify(c, { selfDomains: ['example.com'] });
    ok(r.channel === c.expect.channel && r.platform === c.expect.platform,
      `${file} ${c.name}: 期望 ${c.expect.channel}/${c.expect.platform}，实际 ${r.channel}/${r.platform}`);
  }
}

const report = (...args) => {
  const out = mkdtempSync(join(tmpdir(), 'ges-'));
  execFileSync('node', [join(here, '../bin/ai-referral-report.js'), ...args, '--out', out], { stdio: 'pipe' });
  return JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
};
const F = n => join(here, 'fixtures', n);

// nginx：静态资源、POST、Next.js 预取（_rsc=）不算；ChatGPT-User 记成 AI 现场抓取不算来访
let r = report('--in', F('nginx.log'), '--self', 'example.com', '--ranges', F('bot-ranges.json'));
ok(r.months['2026-11'].aiByPlatform.ChatGPT === 1 && r.months['2026-11'].aiByPlatform['豆包'] === 1, 'nginx 11 月 AI 平台');
ok(r.months['2026-11'].aiUserFetch.ChatGPT === 1, 'nginx AI 现场抓取');
ok(r.months['2026-12'].bots.ChatGPT === 1 && r.months['2026-12'].searchByEngine['百度'] === 1, 'nginx 爬虫与搜索');
ok(r.rowsInScope === 7, `nginx 过滤静态、POST 和 _rsc 预取，实际 ${r.rowsInScope}`);
// 官方 IP 段核验：自称 ChatGPT-User 但 IP 不在 OpenAI 公布段里的算冒充、不计数；Bytespider 没公布 IP 段，照 UA 算，用途「未说明」
ok(r.months['2026-11'].ipCheck['ChatGPT·现场抓取'].已核验 === 1 && r.months['2026-11'].ipCheck['ChatGPT·现场抓取'].冒充 === 1, '官方 IP 段核验 已核验 / 冒充');
ok(r.months['2026-12'].aiBotsByPurpose['训练'] === 1 && r.months['2026-12'].aiBotsByPurpose['未说明'] === 1 && r.months['2026-12'].bots['豆包'] === 1, 'AI 爬虫按用途');

// CDN 离线日志（.gz）：阿里云（方括号时间、"方法 完整URL"）和腾讯云（空格分隔，UA 含空格）；格式按两家官方文档字段顺序构造
// 腾讯云另按官方示例图（2026-12-07 核）：无来源页写 NULL、UA 和 Range 带引号、旧日志 15 列没有端口、域名可能为空
r = report('--in', F('aliyun-cdn_2026_11_08_000000_010000.gz'), '--in', F('tencent-cdn_2026110910-www.example.com-mainland.gz'), '--self', 'example.com');
ok(r.rowsInScope === 7, `CDN 日志去掉静态资源、POST 和 HEAD，实际 ${r.rowsInScope}`);
ok(r.months['2026-11'].aiByPlatform['豆包'] === 1 && r.months['2026-11'].aiByPlatform['千问'] === 1 && r.months['2026-11'].aiByPlatform.ChatGPT === 2 && r.months['2026-11'].aiByPlatform['元宝'] === 1, 'CDN 日志 AI 平台（来源页 / App UA / utm）');
ok(!r.months['2026-11'].pv['其他引荐'], '腾讯云 Referer 写 NULL 算直接访问，不算其他引荐');
ok(r.months['2026-11'].aiTopPages['/blog/a'] === 1 && r.months['2026-11'].aiTopPages['/pricing'] === 1, 'CDN 日志落地页去掉域名和参数');

// GA4 导出（汇总行，按会话数累加，没有 UV）
r = report('--in', F('ga4.csv'), '--preset', 'ga4');
ok(r.aggregated && r.months['2026-11'].uv === null, 'GA4 汇总模式');
ok(r.months['2026-11'].pv['AI来访'] === 1230 && r.months['2026-11'].pv['搜索'] === 3400 && r.months['2026-11'].pv['直接访问'] === 5000, 'GA4 11 月渠道');
ok(r.months['2026-12'].aiByPlatform.Perplexity === 15 && r.months['2026-12'].pv['其他引荐'] === 9, 'GA4 12 月');

// 百度统计导出（GBK、带总计行、日期在文件名里、搜索引擎只给名字、utm 访问在「自定义来源」里要靠入口页面拆）
r = report('--in', F('baidu-sources_20261101-20261130.csv'), '--in', F('baidu-landing_20261101-20261130.csv'), '--preset', 'baidu', '--self', 'example.com');
const b = r.months['2026-11'];
ok(b && b.pv['AI来访'] === 22 && b.aiByPlatform.ChatGPT === 15 && b.aiByPlatform['元宝'] === 5 && b.aiByPlatform['豆包'] === 2, '百度统计 AI 来访（来源网站 + 入口页面 utm）');
ok(b && b.pv['搜索'] === 22 && b.searchByEngine['百度'] === 12 && b.searchByEngine['必应'] === 10 && b.pv['直接访问'] === 150, '百度统计 搜索引擎名字 / 直接访问');
ok(b && b.pv['其他引荐'] === 6 && b.utmPool.total === 20 && b.utmPool.splitByLandingPage === 19 && b.utmPool.left === 1, '百度统计 自定义来源拆分与剩余');
ok(r.rowsInScope === 10, `百度统计 跳过总计行和不带 utm 的入口页，实际 ${r.rowsInScope}`);

// GA4 报告页「共享此报告 → 下载 CSV」原样文件：开头 # 注释里带统计期，来源 / 媒介合在一列
r = report('--in', F('ga4-report-export.csv'), '--preset', 'ga4');
const g4 = r.months['2026-11'];
ok(g4 && g4.pv['AI来访'] === 20 && g4.aiByPlatform.ChatGPT === 16 && g4.aiByPlatform['豆包'] === 4, 'GA4 报告导出 AI（chatgpt.com 被 GA4 改成 organic 的、只有 openai 的也认）');
ok(g4 && g4.pv['直接访问'] === 503 && g4.pv['搜索'] === 120 && g4.pv['其他引荐'] === 7, 'GA4 报告导出 直接 / 搜索 / 引荐（(not set) 算直接）');

// 前端打点 + 线索关联：同设备同天、线索时间前最后一次访问
r = report('--in', F('visits.jsonl'), '--self', 'example.com', '--host', 'example.com,www.example.com', '--leads', F('leads.csv'));
const m = r.months['2026-11'];
ok(m.uv['AI来访'] === 1 && m.pv['AI来访'] === 2, '打点 AI 去重设备');
ok(r.rowsInScope === 4, '按站点过滤掉别的站');
ok(r.months['2026-11'].leads.n === 3 && m.leads.matched === 2 && m.leads.byPlatform['豆包'] === 1 && m.leads.byChannel['搜索'] === 1, '线索关联');
ok(m.pv['直接访问'] === 1 && !m.uv['直接访问'], '设备号为 nan 的访问算 PV 不算 UV');

// 线索取法：线索时刻之前、最后一次有外部来源的访问；直接访问不抢功劳；线索之后的访问不算；只有日期的取当天第一次外部来源
r = report('--in', F('visits-leads.jsonl'), '--self', 'example.com', '--leads', F('leads-timing.csv'));
const lt = r.months['2026-11'].leads;
ok(lt.n === 4 && lt.matched === 3 && lt.byChannel['搜索'] === 1 && lt.byChannel['直接访问'] === 1 && lt.byChannel['未找到落地访问'] === 1 && lt.byPlatform['豆包'] === 1 && !lt.byPlatform.ChatGPT, '线索取法：直接访问不抢功劳、线索之后的访问不算');

console.log(`通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
