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
let r = report('--in', F('nginx.log'), '--self', 'example.com');
ok(r.months['2026-11'].aiByPlatform.ChatGPT === 1 && r.months['2026-11'].aiByPlatform['豆包'] === 1, 'nginx 11 月 AI 平台');
ok(r.months['2026-11'].aiUserFetch.ChatGPT === 1, 'nginx AI 现场抓取');
ok(r.months['2026-12'].bots.ChatGPT === 1 && r.months['2026-12'].searchByEngine['百度'] === 1, 'nginx 爬虫与搜索');
ok(r.rowsInScope === 5, `nginx 过滤静态、POST 和 _rsc 预取，实际 ${r.rowsInScope}`);

// GA4 导出（汇总行，按会话数累加，没有 UV）
r = report('--in', F('ga4.csv'), '--preset', 'ga4');
ok(r.aggregated && r.months['2026-11'].uv === null, 'GA4 汇总模式');
ok(r.months['2026-11'].pv['AI来访'] === 1230 && r.months['2026-11'].pv['搜索'] === 3400 && r.months['2026-11'].pv['直接访问'] === 5000, 'GA4 11 月渠道');
ok(r.months['2026-12'].aiByPlatform.Perplexity === 15 && r.months['2026-12'].pv['其他引荐'] === 9, 'GA4 12 月');

// 前端打点 + 线索关联：同设备同天、线索时间前最后一次访问
r = report('--in', F('visits.jsonl'), '--self', 'example.com', '--host', 'example.com,www.example.com', '--leads', F('leads.csv'));
const m = r.months['2026-11'];
ok(m.uv['AI来访'] === 1 && m.pv['AI来访'] === 2, '打点 AI 去重设备');
ok(r.rowsInScope === 4, '按站点过滤掉别的站');
ok(r.months['2026-11'].leads.n === 3 && m.leads.matched === 2 && m.leads.byPlatform['豆包'] === 1 && m.leads.byChannel['搜索'] === 1, '线索关联');
ok(m.pv['直接访问'] === 1 && !m.uv['直接访问'], '设备号为 nan 的访问算 PV 不算 UV');

console.log(`通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
