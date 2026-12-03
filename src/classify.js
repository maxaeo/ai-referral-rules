// AI / 搜索 / 直接来访识别。规则全在 ../rules/ai-sources.json，这里只有判断顺序。
import { readFileSync } from 'node:fs';

export const RULES = JSON.parse(readFileSync(new URL('../rules/ai-sources.json', import.meta.url), 'utf8'));

// 渠道名（报表和测试都用这几个）
export const CH = {
  AI: 'AI来访',
  SEARCH: '搜索',
  SELF: '站内',
  OTHER: '其他引荐',
  DIRECT: '直接访问',
  AI_FETCH: 'AI现场抓取', // ChatGPT-User 这类：用户提问时 AI 来抓网页，只在服务器日志里有，不算真人
  AI_BOT: 'AI爬虫',
  BOT: '其他爬虫',
};

const matchDomain = (host, dom) => host === dom || host.endsWith('.' + dom);

// 来源页可能是完整网址，也可能是 GA4 / 百度统计导出里的裸域名（chatgpt.com、(direct)）
export function hostOf(ref) {
  const s = String(ref || '').trim().toLowerCase();
  if (!s || s === '(direct)' || s === '(none)' || s === '-' || s === 'direct' || s === '直接访问') return '';
  const m = s.match(/^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/:?#]+)/) || s.match(/^([a-z0-9.-]+\.[a-z]{2,})(?:[/:?#]|$)/);
  return m ? m[1].replace(/\.$/, '') : '';
}

function param(url, name) {
  const m = String(url || '').match(new RegExp(`[?&]${name}=([^&#]*)`, 'i'));
  if (!m) return '';
  try { return decodeURIComponent(m[1].replace(/\+/g, ' ')).trim(); } catch { return m[1].trim(); }
}

export function deviceOf(ua) {
  ua = ua || '';
  return /Windows NT|Macintosh|X11; Linux/.test(ua) && !/Mobile/.test(ua) ? '电脑' : '手机';
}

/**
 * @param {{ua?:string, referer?:string, url?:string, utmSource?:string, utmMedium?:string, bot?:boolean|string}} r
 * @param {{selfDomains?:string[], rules?:object}} opt
 * @returns {{channel:string, platform:string|null, end:string|null, evidence:string}}
 */
export function classify(r, opt = {}) {
  const R = opt.rules || RULES;
  const self = (opt.selfDomains || []).map(s => s.toLowerCase());
  const ual = String(r.ua || '').toLowerCase();
  const host = hostOf(r.referer);
  const isSelf = host && self.some(d => matchDomain(host, d));
  // GA4 导出里的 (direct) / (none) / (not set) 等于没有
  const blank = v => (/^\((direct|none|not set|not provided)\)$/.test(v) ? '' : v);
  const utmSource = blank(String(r.utmSource ?? param(r.url, 'utm_source')).trim().toLowerCase());
  const utmMedium = blank(String(r.utmMedium ?? param(r.url, 'utm_medium')).trim().toLowerCase());

  // 1. 爬虫：先认 AI 现场抓取和 AI 爬虫，再按通用关键词
  for (const b of R.bots.aiUserFetch) if (ual.includes(b.kw)) return { channel: CH.AI_FETCH, platform: b.platform, end: '-', evidence: 'ua:' + b.kw };
  for (const b of R.bots.aiCrawler) if (ual.includes(b.kw)) return { channel: CH.AI_BOT, platform: b.platform, purpose: b.purpose || '未说明', end: '-', evidence: 'ua:' + b.kw };
  for (const kw of R.bots.keywords) if (ual.includes(kw)) return { channel: CH.BOT, platform: null, end: '-', evidence: 'ua:' + kw };
  // 打点自带的爬虫标记（前端查 navigator.webdriver 等，UA 看不出来的自动化浏览器）
  if (/^(true|1|yes)$/i.test(String(r.bot ?? '').trim())) return { channel: CH.BOT, platform: null, end: '-', evidence: 'flag:bot' };

  // 2. App 内置浏览器打开（国内 AI 来访大头，来源页常为空）
  for (const u of R.ua) if (ual.includes(u.kw)) return { channel: CH.AI, platform: u.platform, end: u.end, evidence: 'ua:' + u.kw };

  // 3. AI 来源页
  const refPath = (String(r.referer || '').match(/^[a-z]+:\/\/[^/?#]+(\/[^?#]*)?/i)?.[1] || '').toLowerCase();
  if (host && !isSelf) for (const d of R.referer) if (matchDomain(host, d.domain) && (!d.path || refPath.startsWith(d.path))) return { channel: CH.AI, platform: d.platform, end: '网页-' + deviceOf(r.ua), evidence: 'referer:' + d.domain };

  // 4. 网址里的 AI 来源参数（平台自己加的 utm_source=chatgpt.com，或用户自己打的标签）
  if (utmSource && !R.nonSearchMedia.includes(utmMedium)) {
    const p = R.utmAiAliases[utmSource];
    if (p) return { channel: CH.AI, platform: p, end: (host ? '网页-' : '仅utm-') + deviceOf(r.ua), evidence: 'utm_source:' + utmSource };
  }

  // 5. 搜索引擎来源页
  if (host && !isSelf) for (const d of R.search) if (matchDomain(host, d.domain)) return { channel: CH.SEARCH, platform: d.name, end: '搜索-' + deviceOf(r.ua), evidence: 'referer:' + d.domain };
  if (utmSource && !R.nonSearchMedia.includes(utmMedium) && R.utmSearchAliases[utmSource])
    return { channel: CH.SEARCH, platform: R.utmSearchAliases[utmSource], end: '搜索-' + deviceOf(r.ua), evidence: 'utm_source:' + utmSource };

  if (isSelf) return { channel: CH.SELF, platform: null, end: null, evidence: 'referer:self' };
  if (host) return { channel: CH.OTHER, platform: host, end: null, evidence: 'referer:' + host };
  if (utmSource || utmMedium) return { channel: CH.OTHER, platform: 'utm:' + (utmSource || utmMedium), end: null, evidence: 'utm' };
  return { channel: CH.DIRECT, platform: null, end: null, evidence: '' };
}
