#!/usr/bin/env node
// 访问日志 → AI / 搜索 / 直接来访月报（可选：关联线索、成交）。用法见 ../SKILL.md
import { createReadStream, readFileSync, openSync, readSync, closeSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { extname, join, basename } from 'node:path';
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
  [--leads 线索文件 --leads-map device=列,time=列,id=列,amount=列] [--ranges 官方IP段文件] [--out 输出目录]`);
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
    referer: ['Session source', '会话来源', 'Source', '来源', 'Session source / medium', '会话来源/媒介', '带来会话的来源/媒介', 'Session source/medium'],
    utmSource: ['Session source', '会话来源', 'Source', '来源'],
    utmMedium: ['Session medium', '会话媒介', 'Medium', '媒介'],
    page: ['Landing page + query string', 'Landing page', '着陆页 + 查询字符串', '着陆页'],
    count: ['Sessions', '会话数', '会话'],
    time: ['Year month', 'Month', 'Date', '年月', '月份', '日期'],
  },
  // 百度统计「来源分析 → 全部来源（按来源网站）」+「访问分析 → 入口页面」的 CSV 下载（GBK 编码，带总计行，日期只在文件名里）
  baidu: {
    referer: ['来源网站', '外部链接'],
    url: ['页面URL'],
    count: ['访客数(UV)', '访客数'],
    time: ['日期'],
  },
};
// 百度统计「来源网站」里搜索引擎只给名字
const BAIDU_ENGINES = { '百度': 'www.baidu.com', 'Google': 'www.google.com', '谷歌': 'www.google.com', '搜狗': 'www.sogou.com', '360搜索': 'www.so.com', '必应': 'cn.bing.com', 'Bing': 'cn.bing.com', '神马': 'm.sm.cn', '神马搜索': 'm.sm.cn', '夸克': 'quark.cn', 'Yahoo': 'search.yahoo.com', 'Yandex': 'yandex.com' };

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
// 阿里云 CDN 离线日志（help.aliyun.com/zh/cdn/user-guide/offline-logs-quick-start）：
// [访问时间] 客户端IP 代理IP 响应时间 "Referer" "方法 完整URL" 状态码 请求字节 响应字节 HIT/MISS "UA" "文件类型" 访问IP
const ALIYUN = /^\[([^\]]+)\]\s+(\S+)\s+\S+\s+\S+\s+"([^"]*)"\s+"(\S+)\s+(\S+)"\s+(\d{3})\s+\S+\s+\S+\s+\S+\s+"([^"]*)"/;
// 腾讯云 CDN 访问日志（cloud.tencent.com/document/product/228/6316，空格分隔）：
// 时间(YYYYMMDDhhmmss) IP 域名 路径含参数 字节 省份 运营商 状态码 Referer 响应时间 "UA" "Range" 方法 协议 HIT/MISS [端口]
// 照官方示例：没有来源页写 NULL；UA、Range 带引号（UA 里有空格）；旧日志没有末尾端口（15 列）；域名可能为空（两个空格连着）
const TENCENT_HEAD = /^(\d{14}) (\S+) (\S*) (\S+) \d+ -?\d+ -?\d+ (\d{3}) (\S+) \d+ (.+)$/;
const TENCENT_TAIL = /^(.*) ("[^"]*"|\S+) ([A-Z]+) (HTTP\/[\d.]+|-) (\S+)(?: \d+)?$/;
function parseTencent(line) {
  const h = line.trim().match(TENCENT_HEAD); if (!h) return null;
  const t = h[7].match(TENCENT_TAIL); if (!t) return null;
  const unq = v => v.replace(/^"|"$/g, '');
  const ref = unq(h[6]);
  return { ip: h[2], time: `${h[1].slice(0, 4)}-${h[1].slice(4, 6)}-${h[1].slice(6, 8)}`, path: h[4], status: h[5], referer: /^(-|NULL|\(null\))$/i.test(ref) ? '' : ref, ua: unq(t[1]), method: t[3] };
}
const dayOf = t => { const d = t.match(/(\d{1,2})\/(\w{3})\/(\d{4})/); return d ? `${d[3]}-${MON[d[2]]}-${d[1].padStart(2, '0')}` : ''; };
const STATIC = /\.(js|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|map|json|xml|txt|mp4|mp3)(\?|$)/i;
const MON = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };

// 表格导出可能是 GBK（百度统计、国内 Excel 另存的 CSV）：开头 64KB 不是合法 UTF-8 就整份按 GB18030 解
function openText(file, fmt) {
  if (/\.gz$/i.test(file)) return createReadStream(file).pipe(createGunzip()).setEncoding('utf8'); // CDN 日志按小时打成 .gz
  if (fmt === 'nginx' || fmt === 'jsonl') return createReadStream(file, 'utf8');
  const fd = openSync(file, 'r'), head = Buffer.alloc(65536), n = readSync(fd, head, 0, head.length, 0); closeSync(fd);
  try { new TextDecoder('utf-8', { fatal: true }).decode(head.subarray(0, n), { stream: true }); return createReadStream(file, 'utf8'); }
  catch { return Readable.from([new TextDecoder('gb18030').decode(readFileSync(file))]); }
}
// 汇总导出没有日期列时，从文件名里取「YYYYMMDD-YYYYMMDD」当统计期
function periodOf(file) {
  const m = basename(file).match(/(20\d{6})\D{1,3}(20\d{6})/); if (!m) return '';
  const f = d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  return m[1].slice(0, 6) === m[2].slice(0, 6) && m[1].endsWith('01') ? f(m[1]).slice(0, 7) : `${f(m[1])}~${f(m[2])}`;
}
const TOTAL_ROW = /^(总计|合计|当前汇总|total|grand total)$/i;

async function* readRows(file, format, mapSpec) {
  // 服务器 / CDN 日志：.log、.gz 或文件名里没有表格后缀的，逐行试 nginx、阿里云 CDN、腾讯云 CDN 三种格式
  const ext = extname(file.replace(/\.gz$/i, '')).toLowerCase();
  const fmt = format || ({ '.jsonl': 'jsonl', '.ndjson': 'jsonl', '.tsv': 'tsv', '.csv': 'csv', '.txt': 'csv' }[ext] || 'nginx');
  const rl = createInterface({ input: openText(file, fmt), crlfDelay: Infinity });
  let period = periodOf(file), start = '';
  let header, map;
  for await (let line of rl) {
    if (!line.trim()) continue;
    if (fmt === 'nginx') {
      let ip, time, method, path, status, referer, ua, m;
      if ((m = line.match(NGINX))) { [, ip, , method, path, status, referer, ua] = m; time = dayOf(m[2]); }
      else if ((m = line.match(ALIYUN))) { [, , ip, referer, method, path, status, ua] = m; time = dayOf(m[1]); path = path.replace(/^[a-z]+:\/\/[^/]+/i, '') || '/'; }
      else if ((m = parseTencent(line))) ({ ip, time, method, path, status, referer, ua } = m);
      else continue;
      // _rsc= 是 Next.js 站内跳转预取，不是页面打开（实测一个 Next.js 站两周 4.6 万条）
      if (method !== 'GET' || STATIC.test(path) || /[?&]_rsc=/.test(path) || !/^[23]/.test(status)) continue;
      yield { ua, referer: referer === '-' ? '' : referer, url: path, page: path.split('?')[0], time, device: ip + '|' + ua, ip, count: 1 };
      continue;
    }
    let obj;
    if (fmt === 'jsonl') obj = JSON.parse(line);
    else {
      // GA4 下载的 CSV 开头有 # 注释，统计期写在「# 开始日期：20261119」「# 结束日期：20261202」里
      if (!header && /^\s*#/.test(line.replace(/^﻿/, ''))) {
        const d = line.match(/(开始日期|Start date|结束日期|End date)\s*[：:]\s*(\d{8})/i);
        if (d && /开始|start/i.test(d[1])) start = d[2];
        else if (d && start) period = periodOf(`${start}-${d[2]}`);
        continue;
      }
      const cells = splitCsv(line.replace(/^﻿/, ''), fmt === 'tsv' ? '\t' : ',');
      if (!header) { header = cells; continue; }
      obj = Object.fromEntries(header.map((h, i) => [h, cells[i]]));
    }
    if (!map) map = resolveMap(Object.keys(obj), mapSpec);
    const g = f => (map[f] ? obj[map[f]] : undefined);
    if ([g('referer'), g('url'), g('page')].some(v => TOTAL_ROW.test(String(v ?? '').trim()))) continue;
    const url = g('url') || '';
    let referer = String(g('referer') || '').trim(), pool = false, fromPool = false;
    // GA4「来源 / 媒介」合在一列：拆开；(direct) / (not set) 等于没有
    let utmSourceV = map.utmSource ? String(g('utmSource') || '') : undefined, utmMediumV = map.utmMedium ? String(g('utmMedium') || '') : undefined;
    if (opt.preset === 'ga4' && /媒介|medium/i.test(map.referer || '')) {
      const [src, med = ''] = referer.split(/\s*\/\s*(?=[^/]*$)/);
      referer = src; utmSourceV = src; utmMediumV = med;
    }
    if (opt.preset === 'ga4' && /^\((direct|not set|none)\)$/i.test(referer)) referer = '';
    if (opt.preset === 'baidu') {
      if (map.referer) {
        // 「自定义来源」= 带 utm 参数的访问，免费版不拆；先记成待拆，入口页面里带 utm 的落地页再把它拆开
        if (referer === '自定义来源') pool = true;
        else if (referer === '直接访问') referer = '';
        else if (BAIDU_ENGINES[referer]) referer = 'https://' + BAIDU_ENGINES[referer] + '/';
        else if (referer && !/^[a-z]+:\/\//i.test(referer)) referer = 'https://' + referer + '/';
      } else if (!/[?&]utm_source=/i.test(url)) continue; // 入口页面只取带 utm 的，其余已在「全部来源」里算过
      else fromPool = true;
    }
    yield {
      pool, fromPool, period: g('time') ? '' : period,
      ua: g('ua') || '', referer, url,
      utmSource: utmSourceV,
      utmMedium: utmMediumV,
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

// ---------- 官方 IP 段核验（rules/bot-ranges.json，由 update-bot-ranges.mjs 生成） ----------
let RANGES = [];
try { RANGES = JSON.parse(readFileSync(opt.ranges || new URL('../rules/bot-ranges.json', import.meta.url), 'utf8')).sources; } catch {}
const ipNum = ip => {
  if (ip.includes(':')) { // IPv6，补全 :: 后按 128 位
    const [h, t = ''] = ip.split('::'), a = h ? h.split(':') : [], b = t ? t.split(':') : [];
    const all = ip.includes('::') ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a;
    return { v: 6, n: all.reduce((x, g) => (x << 16n) + BigInt(parseInt(g || '0', 16)), 0n) };
  }
  const p = ip.split('.').map(Number); if (p.length !== 4 || p.some(x => !(x >= 0 && x <= 255))) return null;
  return { v: 4, n: p.reduce((x, o) => (x << 8n) + BigInt(o), 0n) };
};
const CIDRS = RANGES.map(s => ({ kw: s.kw, nets: s.prefixes.map(c => { const [a, l] = c.split('/'); const x = ipNum(a); if (!x) return null; const bits = x.v === 4 ? 32 : 128; return { v: x.v, shift: BigInt(bits - Number(l)), base: x.n >> BigInt(bits - Number(l)) }; }).filter(Boolean) }));
// 返回 '已核验' / '冒充'（UA 自称、IP 不在官方段）/ null（这个身份官方没公布 IP 段，或日志里没有 IP）
function verifyIp(kw, ip) {
  const src = CIDRS.find(s => s.kw.includes(kw)); if (!src || !ip) return null;
  const x = ipNum(String(ip).trim()); if (!x) return null;
  return src.nets.some(n => n.v === x.v && (x.n >> n.shift) === n.base) ? '已核验' : '冒充';
}

// ---------- 统计 ----------
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
const months = {};
const M = m => (months[m] ||= { pv: {}, uv: {}, plat: {}, platUv: {}, end: {}, search: {}, aiPage: {}, fetch: {}, bot: {}, botPurpose: {}, ipCheck: {} });
const visitsByDevDay = new Map(); // 线索关联用：device|day → [{time, channel, platform}]
let total = 0, kept = 0, aggregated = false;

for (const file of opt.in) {
  for await (const r of readRows(file, opt.format, opt.map)) {
    total++;
    if (opt.host.length) { const h = hostOfUrl(r.url); if (h && !opt.host.includes(h)) continue; }
    const day = r.time.slice(0, 10), month = r.period || r.time.slice(0, 7) || '未知';
    if (opt.from && day && day < opt.from) continue;
    if (opt.to && day && day > opt.to) continue;
    kept++; aggregated ||= r.aggregated;
    const m = M(month), n = r.count;
    if (r.pool) { m.pool = (m.pool || 0) + n; continue; }
    if (r.fromPool) m.poolUsed = (m.poolUsed || 0) + n;
    const c = classify(r, { selfDomains: opt.self });
    if (c.channel === CH.AI_FETCH || c.channel === CH.AI_BOT) {
      const kw = c.evidence.replace(/^ua:/, ''), v = verifyIp(kw, r.ip);
      if (v) { const k = c.platform + (c.channel === CH.AI_FETCH ? '·现场抓取' : '·爬虫'); (m.ipCheck[k] ||= { 已核验: 0, 冒充: 0 })[v] += n; }
      if (v === '冒充') continue; // UA 自称、IP 不在官方段：不算这家的抓取（多半是别人借名字爬站）
    }
    if (c.channel === CH.AI_FETCH) { bump(m.fetch, c.platform, n); continue; }
    if (c.channel === CH.AI_BOT || c.channel === CH.BOT) { bump(m.bot, c.channel === CH.AI_BOT ? c.platform : '其他', n); if (c.channel === CH.AI_BOT) bump(m.botPurpose, c.purpose, n); continue; }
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

// 百度统计「自定义来源」里入口页面拆不出来的部分，算其他引荐
for (const m of Object.values(months)) if (m.pool) { m.poolLeft = Math.max(0, m.pool - (m.poolUsed || 0)); if (m.poolLeft) bump(m.pv, CH.OTHER, m.poolLeft); }

// ---------- 线索 / 成交关联：同一设备、同一天的落地访问，取线索时间前最后一次；没有时间取当天第一次外部来源 ----------
const leads = {};
if (opt.leads) {
  for (const file of opt.leads) {
    for await (const r of readRows(file, undefined, opt['leads-map'])) {
      const day = r.time.slice(0, 10), month = r.time.slice(0, 7);
      if (!day || (opt.from && day < opt.from) || (opt.to && day > opt.to)) continue;
      const L = (leads[month] ||= { n: 0, matched: 0, byChannel: {}, byPlatform: {} });
      L.n++;
      // 线索带时刻：只看这一刻之前的访问，取最后一次有外部来源的（直接访问、站内跳转不抢功劳）；
      // 线索只有日期：看当天全部访问，取第一次有外部来源的
      const all = (visitsByDevDay.get(r.device + '|' + day) || []).sort((a, b) => (a.time < b.time ? -1 : 1));
      const vs = r.time.length > 10 ? all.filter(v => v.time <= r.time) : all;
      if (!vs.length) { bump(L.byChannel, '未找到落地访问'); continue; }
      L.matched++;
      const ext = vs.filter(x => ![CH.SELF, CH.DIRECT].includes(x.channel));
      const v = (r.time.length > 10 ? ext.at(-1) : ext[0]) || vs.at(-1);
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
    aiUserFetch: sortObj(m.fetch), bots: sortObj(m.bot), aiBotsByPurpose: sortObj(m.botPurpose), ipCheck: m.ipCheck,
    utmPool: m.pool ? { total: m.pool, splitByLandingPage: m.poolUsed || 0, left: m.poolLeft } : undefined,
    leads: leads[month] ? { ...leads[month], byChannel: sortObj(leads[month].byChannel), byPlatform: sortObj(leads[month].byPlatform) } : undefined,
  };
}

const unit = opt.preset === 'baidu' ? '访客数 UV（百度统计按行去重，跨行相加会有少量重复）' : aggregated ? '次数（导出里的会话/访问数）' : '访问条数 PV / 去重设备 UV';
let md = `# AI 来访月报\n\n- 输入：${opt.in.join('、')}；读入 ${total} 行，范围内 ${kept} 行\n- 计数：${unit}\n- 口径：「AI来访」= 已识别的 AI 来访（DeepSeek、智谱、秘塔、Kimi 网页版多数不带来源，认不出的落在直接访问）\n\n`;
const chans = [CH.AI, CH.SEARCH, CH.OTHER, CH.DIRECT, CH.SELF];
md += `## 渠道\n\n| 月份 | ${chans.join(' | ')} |\n|---|${chans.map(() => '---:').join('|')}|\n`;
for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${chans.map(c => (x.pv[c] || 0) + (x.uv ? ` / ${x.uv[c] || 0}` : '')).join(' | ')} |\n`;
md += `\n## AI 平台\n\n| 月份 | 平台（${opt.preset === 'baidu' ? '访客数' : aggregated ? '次数' : 'PV / UV'}） | 端 |\n|---|---|---|\n`;
for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${Object.entries(x.aiByPlatform).map(([p, n]) => `${p} ${n}${x.aiUvByPlatform ? '/' + (x.aiUvByPlatform[p] || 0) : ''}`).join('，') || '-'} | ${Object.entries(x.aiByEnd).map(([e, n]) => `${e} ${n}`).join('，') || '-'} |\n`;
md += `\n## 搜索引擎\n\n| 月份 | 引擎 |\n|---|---|\n`;
for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${Object.entries(x.searchByEngine).map(([p, n]) => `${p} ${n}`).join('，') || '-'} |\n`;
if (Object.values(out.months).some(x => Object.keys(x.aiUserFetch).length || Object.keys(x.bots).length)) {
  md += `\n## AI 现场抓取与爬虫（只在服务器日志里有，不算真人来访）\n\n| 月份 | AI 现场抓取（用户提问时 AI 来读页面） | 爬虫 | AI 爬虫按用途 |\n|---|---|---|---|\n`;
  for (const [mo, x] of Object.entries(out.months)) md += `| ${mo} | ${Object.entries(x.aiUserFetch).map(([p, n]) => `${p} ${n}`).join('，') || '-'} | ${Object.entries(x.bots).map(([p, n]) => `${p} ${n}`).join('，') || '-'} | ${Object.entries(x.aiBotsByPurpose).map(([p, n]) => `${p} ${n}`).join('，') || '-'} |\n`;
  md += `\n「搜索」用途的爬虫是在给 AI 搜索建索引，和被 AI 搜索引用直接相关；「训练」是抓去训练模型；「未说明」是厂商没公开用途的（Bytespider 等）。\n`;
  const checks = Object.entries(out.months).filter(([, x]) => Object.keys(x.ipCheck).length);
  if (checks.length) {
    md += `\n### 官方 IP 段核验\n\n按各家公布的 IP 段核对（规则 bot-ranges.json，${RANGES.length} 个来源）。UA 自称是它、IP 不在官方段里的算「冒充」，不计入上面的数。豆包、元宝、Kimi 等官方没公布 IP 段的核验不了，照 UA 算。\n\n| 月份 | 已核验 / 冒充 |\n|---|---|\n`;
    for (const [mo, x] of checks) md += `| ${mo} | ${Object.entries(x.ipCheck).map(([k, v]) => `${k} ${v.已核验}/${v.冒充}`).join('，')} |\n`;
  }
}
const pools = Object.entries(out.months).filter(([, x]) => x.utmPool);
if (pools.length) {
  md += `\n## 百度统计「自定义来源」（带 utm 参数的访问）\n\n免费版不按 utm_source 拆，ChatGPT 这类只带 utm 不带来源页的来访都在这里；靠入口页面网址里的 utm_source 拆开。\n\n| 月份 | 自定义来源 | 入口页面拆出 | 拆不出（计入其他引荐） |\n|---|---:|---:|---:|\n`;
  for (const [mo, x] of pools) md += `| ${mo} | ${x.utmPool.total} | ${x.utmPool.splitByLandingPage} | ${x.utmPool.left} |\n`;
  if (pools.every(([, x]) => !x.utmPool.splitByLandingPage)) md += `\n没给入口页面导出：ChatGPT 等只带 utm 的来访没拆出来，AI 来访会偏少。\n`;
}
if (opt.leads) {
  md += `\n## 线索关联（同一设备、同一天）\n\n| 月份 | 线索 | 找到落地 | 按渠道 | AI 按平台 |\n|---|---:|---:|---|---|\n`;
  for (const [mo, x] of Object.entries(out.months)) if (x.leads) md += `| ${mo} | ${x.leads.n} | ${x.leads.matched} | ${Object.entries(x.leads.byChannel).map(([p, n]) => `${p} ${n}`).join('，')} | ${Object.entries(x.leads.byPlatform).map(([p, n]) => `${p} ${n}`).join('，') || '-'} |\n`;
}
if (opt.out) { mkdirSync(opt.out, { recursive: true }); writeFileSync(join(opt.out, 'report.json'), JSON.stringify(out, null, 2)); writeFileSync(join(opt.out, 'report.md'), md); console.error('写入', opt.out); }
else console.log(md);
