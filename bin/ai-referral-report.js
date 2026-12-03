#!/usr/bin/env node
// 访问日志 → AI / 搜索 / 直接来访月报（可选：关联线索、成交）。用法见 ../SKILL.md
import { createReadStream, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { extname, join } from 'node:path';
import { classify, CH } from '../src/classify.js';

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const opt = { in: [], self: [], host: [] };
for (let i = 0; i < argv.length; i++) {
  const k = argv[i].replace(/^--/, ''), v = argv[i + 1];
  if (['in', 'leads'].includes(k)) { (opt[k] = [].concat(opt[k] || [], v)); i++; }
  else if (['self', 'host'].includes(k)) { opt[k] = v.split(',').map(s => s.trim().toLowerCase()).filter(Boolean); i++; }
  else if (k === 'help' || k === 'h') opt.help = true;
  else { opt[k] = v; i++; }
}
if (opt.help || !opt.in.length) {
  console.log(`ai-referral-report --in <文件> [--in ...] [--format csv|tsv|jsonl|nginx] [--preset ga4]
  [--map ua=列,referer=列,url=列,time=列,device=列,page=列,count=列,utmSource=列,utmMedium=列]
  [--self 自家域名,逗号分隔] [--host 只统计这些站点域名] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
  [--leads 线索文件 --leads-map device=列,time=列,id=列,amount=列] [--out 输出目录]`);
  process.exit(opt.help ? 0 : 1);
}

const GUESS = {
  ua: ['ua', 'user_agent', 'useragent', 'user-agent', 'http_user_agent'],
  referer: ['referer', 'ref', 'referrer', 'http_referer', 'document_referrer'],
  url: ['url', 'page_url', 'landing_url', 'request_url', 'href', 'location'],
  time: ['time', 'date', 'date_id', 'dt', 'ts', 'timestamp', 'created_at', 'event_time'],
  device: ['did', 'device', 'device_id', 'visitor_id', 'client_id', 'cookie_id'],
  page: ['page', 'path', 'landing_page'],
  count: ['count', 'pv', 'cnt'],
  utmSource: ['utm_source'],
  utmMedium: ['utm_medium'],
  bot: ['is_bot', 'isbot', 'bot'],
};
const PRESETS = {
  // GA4 探索 / 报告导出（英文或中文界面）：会话来源 / 媒介 × 着陆页 × 月份，按会话数汇总
  ga4: {
    referer: ['Session source', '会话来源', 'Source', '来源', 'Session source / medium', '会话来源/媒介'],
    utmSource: ['Session source', '会话来源', 'Source', '来源'],
    utmMedium: ['Session medium', '会话媒介', 'Medium', '媒介'],
    page: ['Landing page + query string', 'Landing page', '着陆页 + 查询字符串', '着陆页'],
    count: ['Sessions', '会话数', '会话'],
    time: ['Year month', 'Month', 'Date', '年月', '月份', '日期'],
  },
};

function resolveMap(header, extra) {
  const lower = header.map(h => h.toLowerCase().trim());
  const pick = names => { for (const n of [].concat(names)) { const i = lower.indexOf(String(n).toLowerCase().trim()); if (i >= 0) return header[i]; } };
  const m = {};
  for (const [f, names] of Object.entries(GUESS)) m[f] = pick(names);
  if (opt.preset) for (const [f, names] of Object.entries(PRESETS[opt.preset] || {})) m[f] = pick(names) ?? m[f];
  for (const kv of (extra || '').split(',').filter(Boolean)) { const [f, c] = kv.split('='); m[f.trim()] = c.trim(); }
  return m;
}

// ---------- 读文件（逐行流式，支持大文件） ----------
function splitCsv(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
const NGINX = /^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+)[^"]*" (\d{3}) \S+ "([^"]*)" "([^"]*)"/;
const STATIC = /\.(js|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|map|json|xml|txt|mp4|mp3)(\?|$)/i;
const MON = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

async function* readRows(file, format, mapSpec) {
  const fmt = format || ({ '.log': 'nginx', '.jsonl': 'jsonl', '.ndjson': 'jsonl', '.tsv': 'tsv' }[extname(file)] || 'csv');
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  let header, map;
  for await (let line of rl) {
    if (!line.trim()) continue;
    if (fmt === 'nginx') {
      const m = line.match(NGINX); if (!m) continue;
      const [, ip, t, method, path, status, referer, ua] = m;
      // _rsc= 是 Next.js 站内跳转预取，不是页面打开（实测一个 Next.js 站两周 4.6 万条）
      if (method !== 'GET' || STATIC.test(path) || /[?&]_rsc=/.test(path) || !/^[23]/.test(status)) continue;
      const d = t.match(/(\d{2})\/(\w{3})\/(\d{4})/);
      yield { ua, referer: referer === '-' ? '' : referer, url: path, page: path.split('?')[0], time: `${d[3]}-${MON[d[2]]}-${d[1]}`, device: ip + '|' + ua, count: 1 };
      continue;
    }
    let obj;
    if (fmt === 'jsonl') obj = JSON.parse(line);
    else {
      const cells = splitCsv(line.replace(/^﻿/, ''), fmt === 'tsv' ? '\t' : ',');
      if (!header) { header = cells; continue; }
      obj = Object.fromEntries(header.map((h, i) => [h, cells[i]]));
    }
    if (!map) map = resolveMap(Object.keys(obj), mapSpec);
    const g = f => (map[f] ? obj[map[f]] : undefined);
    const url = g('url') || '';
    yield {
      ua: g('ua') || '', referer: g('referer') || '', url,
      utmSource: map.utmSource ? String(g('utmSource') || '') : undefined,
      utmMedium: map.utmMedium ? String(g('utmMedium') || '') : undefined,
      bot: map.bot ? g('bot') : undefined,
      page: g('page') || pathOf(url), time: normTime(g('time')), device: normDevice(g('device')),
      count: map.count ? Number(String(g('count')).replace(/,/g, '')) || 0 : 1, aggregated: !!map.count,
    };
  }
}
function normDevice(d) { const s = d == null ? '' : String(d).trim(); return /^(nan|none|null|undefined|0)?$/i.test(s) ? '' : s; }
function pathOf(url) { const m = String(url).match(/^(?:https?:\/\/[^/?#]+)?([^?#]*)/i); return m && m[1] ? m[1] : '/'; }
function hostOfUrl(url) { const m = String(url).match(/^https?:\/\/([^/:?#]+)/i); return m ? m[1].toLowerCase() : ''; }
function normTime(t) {
  if (t == null || t === '') return '';
  const s = String(t).trim();
  if (/^\d{10,13}(\.\d+)?$/.test(s)) { const n = Number(s); return new Date((n < 1e12 ? n * 1000 : n) + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' '); }
  if (/^\d{6}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4)}`;          // GA4 Year month 202611
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
  return s.replace(/\//g, '-');
}

// ---------- 统计 ----------
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const months = {};
const M = m => (months[m] ||= { pv: {}, uv: {}, plat: {}, platUv: {}, end: {}, search: {}, aiPage: {}, fetch: {}, bot: {} });
const visitsByDevDay = new Map(); // 线索关联用：device|day → [{time, channel, platform}]
let total = 0, kept = 0, aggregated = false;

for (const file of opt.in) {
  for await (const r of readRows(file, opt.format, opt.map)) {
    total++;
    if (opt.host.length) { const h = hostOfUrl(r.url); if (h && !opt.host.includes(h)) continue; }
    const day = r.time.slice(0, 10), month = r.time.slice(0, 7) || '未知';
    if (opt.from && day && day < opt.from) continue;
    if (opt.to && day && day > opt.to) continue;
    kept++; aggregated ||= r.aggregated;
    const c = classify(r, { selfDomains: opt.self });
    const m = M(month), n = r.count;
    if (c.channel === CH.AI_FETCH) { bump(m.fetch, c.platform, n); continue; }
    if (c.channel === CH.AI_BOT || c.channel === CH.BOT) { bump(m.bot, c.channel === CH.AI_BOT ? c.platform : '其他', n); continue; }
    bump(m.pv, c.channel, n);
    if (r.device) (m.uv[c.channel] ||= new Set()).add(r.device);
    if (c.channel === CH.AI) {
      bump(m.plat, c.platform, n); bump(m.end, c.end.replace(/-.*/, ''), n); bump(m.aiPage, r.page || '/', n);
      if (r.device) (m.platUv[c.platform] ||= new Set()).add(r.device);
    }
    if (c.channel === CH.SEARCH) bump(m.search, c.platform, n);
    if (opt.leads && r.device && day) {
      const key = r.device + '|' + day; let a = visitsByDevDay.get(key); if (!a) visitsByDevDay.set(key, (a = []));
      a.push({ time: r.time, channel: c.channel, platform: c.platform });
    }
  }
}

// ---------- 线索 / 成交关联：同一设备、同一天的落地访问，取线索时间前最后一次；没有时间取当天第一次外部来源 ----------
const leads = {};
if (opt.leads) {
  for (const file of opt.leads) {
    for await (const r of readRows(file, undefined, opt['leads-map'])) {
      const day = r.time.slice(0, 10), month = r.time.slice(0, 7);
      if (!day || (opt.from && day < opt.from) || (opt.to && day > opt.to)) continue;
      const L = (leads[month] ||= { n: 0, matched: 0, byChannel: {}, byPlatform: {} });
      L.n++;
      const vs = (visitsByDevDay.get(r.device + '|' + day) || []).sort((a, b) => (a.time < b.time ? -1 : 1));
      if (!vs.length) { bump(L.byChannel, '未找到落地访问'); continue; }
      L.matched++;
      const before = r.time.length > 10 ? vs.filter(v => v.time <= r.time) : [];
      const v = before.at(-1) || vs.find(x => ![CH.SELF, CH.DIRECT].includes(x.channel)) || vs[0];
      bump(L.byChannel, v.channel);
      if (v.channel === CH.AI) bump(L.byPlatform, v.platform);
    }
  }
}

// ---------- 输出 ----------
const sortObj = o => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
const out = { generatedAt: new Date().toISOString(), input: opt.in, rowsRead: total, rowsInScope: kept, aggregated, months: {} };
for (const month of Object.keys(months).sort()) {
  const m = months[month];
  out.months[month] = {
    pv: sortObj(m.pv),
    uv: aggregated ? null : sortObj(Object.fromEntries(Object.entries(m.uv).map(([k, s]) => [k, s.size]))),
    aiByPlatform: sortObj(m.plat),
    aiUvByPlatform: aggregated ? null : sortObj(Object.fromEntries(Object.entries(m.platUv).map(([k, s]) => [k, s.size]))),
    aiByEnd: sortObj(m.end), searchByEngine: sortObj(m.search),
    aiTopPages: Object.fromEntries(Object.entries(sortObj(m.aiPage)).slice(0, 10)),
    aiUserFetch: sortObj(m.fetch), bots: sortObj(m.bot),
    leads: leads[month] ? { ...leads[month], byChannel: sortObj(leads[month].byChannel), byPlatform: sortObj(leads[month].byPlatform) } : undefined,
  };
}

const unit = aggregated ? '次数（导出里的会话/访问数）' : '访问条数 PV / 去重设备 UV';
let md = `# AI 来访月报\n\n- 输入：${opt.in.join('、')}；读入 ${total} 行，范围内 ${kept} 行\n- 计数：${unit}\n- 口径：「AI来访」= 已识别的 AI 来访（DeepSeek、智谱、秘塔、Kimi 网页版多数不带来源，认不出的落在直接访问）\n\n`;
const chans = [CH.AI, CH.SEARCH, CH.OTHER, CH.DIRECT, CH.SELF];
md += `## 渠道\n\n| 月份 | ${chans.join(' | ')} |\n|---|${chans.map(() => '---:').join('|')}|\n`;
for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${chans.map(c => (x.pv[c] || 0) + (x.uv ? ` / ${x.uv[c] || 0}` : '')).join(' | ')} |\n`;
md += `\n## AI 平台\n\n| 月份 | 平台（PV${aggregated ? '' : ' / UV'}） | 端 |\n|---|---|---|\n`;
for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${Object.entries(x.aiByPlatform).map(([p, n]) => `${p} ${n}${x.aiUvByPlatform ? '/' + (x.aiUvByPlatform[p] || 0) : ''}`).join('，') || '-'} | ${Object.entries(x.aiByEnd).map(([e, n]) => `${e} ${n}`).join('，') || '-'} |\n`;
md += `\n## 搜索引擎\n\n| 月份 | 引擎 |\n|---|---|\n`;
for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${Object.entries(x.searchByEngine).map(([p, n]) => `${p} ${n}`).join('，') || '-'} |\n`;
if (Object.values(out.months).some(x => Object.keys(x.aiUserFetch).length || Object.keys(x.bots).length)) {
  md += `\n## AI 现场抓取与爬虫（只在服务器日志里有，不算真人来访）\n\n| 月份 | AI 现场抓取（用户提问时 AI 来读页面） | 爬虫 |\n|---|---|---|\n`;
  for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${Object.entries(x.aiUserFetch).map(([p, n]) => `${p} ${n}`).join('，') || '-'} | ${Object.entries(x.bots).map(([p, n]) => `${p} ${n}`).join('，') || '-'} |\n`;
}
if (opt.leads) {
  md += `\n## 线索关联（同一设备、同一天）\n\n| 月份 | 线索 | 找到落地 | 按渠道 | AI 按平台 |\n|---|---:|---:|---|---|\n`;
  for (const [mo, x] of Object.entries(out.months)) if (x.leads) md += `| ${mo} | ${x.leads.n} | ${x.leads.matched} | ${Object.entries(x.leads.byChannel).map(([p, n]) => `${p} ${n}`).join('，')} | ${Object.entries(x.leads.byPlatform).map(([p, n]) => `${p} ${n}`).join('，') || '-'} |\n`;
}
if (opt.out) { mkdirSync(opt.out, { recursive: true }); writeFileSync(join(opt.out, 'report.json'), JSON.stringify(out, null, 2)); writeFileSync(join(opt.out, 'report.md'), md); console.error('写入', opt.out); }
else console.log(md);
