#!/usr/bin/env node
// 拉各家 AI 爬虫官方公布的 IP 段 → rules/bot-ranges.json，report.mjs 用它核验「自称 GPTBot 的是不是真的」。
// 来源清单参考 GEOInflow（MIT）config/liekan/crawler-range-baselines.json，只收我们规则里有的身份。
// Node 的 fetch 默认不走代理，需要代理时：NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://<代理> node bin/update-bot-ranges.js
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCES = [
  { kw: ['gptbot'], url: 'https://openai.com/gptbot.json' },
  { kw: ['oai-searchbot'], url: 'https://openai.com/searchbot.json' },
  { kw: ['chatgpt-user'], url: 'https://openai.com/chatgpt-user.json' },
  { kw: ['claudebot', 'claude-searchbot', 'claude-user'], url: 'https://claude.com/crawling/bots.json' },
  { kw: ['perplexitybot'], url: 'https://www.perplexity.ai/perplexitybot.json' },
  { kw: ['perplexity-user'], url: 'https://www.perplexity.ai/perplexity-user.json' },
  { kw: ['mistralai-user'], url: 'https://mistral.ai/mistralai-user-ips.json' },
  { kw: ['mistralai-index'], url: 'https://mistral.ai/mistralai-index-ips.json' },
  { kw: ['duckassistbot'], url: 'https://duckduckgo.com/duckassistbot.json' },
  { kw: ['ccbot'], url: 'https://index.commoncrawl.org/ccbot.json' },
];

const out = { retrievedAt: new Date().toISOString(), note: '官方公布的爬虫 IP 段；UA 自称是它、IP 不在段里的按「冒充」算。没列的身份（豆包、元宝、Kimi 等）官方没公布，核验不了。', sources: [] };
let failed = 0;
for (const s of SOURCES) {
  try {
    const j = await (await fetch(s.url, { signal: AbortSignal.timeout(20000) })).json();
    const prefixes = (j.prefixes || []).map(p => p.ipv4Prefix || p.ipv6Prefix).filter(Boolean);
    if (!prefixes.length) throw new Error('没有 prefixes');
    out.sources.push({ kw: s.kw, url: s.url, publishedAt: j.creationTime || null, prefixes });
    console.error('✓', s.url, prefixes.length);
  } catch (e) { failed++; console.error('✗', s.url, e.message); }
}
if (!out.sources.length) process.exit(1);
writeFileSync(fileURLToPath(new URL('../rules/bot-ranges.json', import.meta.url)), JSON.stringify(out, null, 1) + '\n');
console.error(`写入 rules/bot-ranges.json：${out.sources.length} 个来源${failed ? `，${failed} 个失败（旧数据没保留，重跑一次）` : ''}`);
