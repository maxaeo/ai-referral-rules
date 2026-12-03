#!/usr/bin/env node
// 生成示例访问日志（合成数据，不是任何真实网站）：node examples/make-sample.js > examples/sample-access.log
// 再跑：node bin/ai-referral-report.js --in examples/sample-access.log --self example.com --out examples/
let seed = 42; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = a => a[Math.floor(rnd() * a.length)];
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const AND = 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const PAGES = ['/', '/', '/pricing', '/blog/how-to-choose', '/blog/vs-competitor', '/docs/getting-started'];
// [每月条数, 来源页, UA, 网址参数]；名字后面是它在报告里会被认成什么
const MIX = {
  '10': [[40, '', IOS + ' doubao_13.5.0'], [12, '', IOS + ' yuanbao/2.30.0'], [8, '', AND + ' AliApp(Tongyi/3.2.0)'], [25, '', PC, '?utm_source=chatgpt.com'], [10, 'https://chatgpt.com/', PC], [6, 'https://www.doubao.com/', PC], [4, 'https://chat.deepseek.com/', PC], [5, 'https://www.perplexity.ai/', PC], [3, 'https://gemini.google.com/', PC], [260, 'https://www.baidu.com/link?url=x', PC], [180, 'https://www.google.com/', PC], [70, 'https://cn.bing.com/', PC], [520, '', PC], [60, 'https://news.example.org/post/1', PC]],
  '11': [[66, '', IOS + ' doubao_13.6.0'], [18, '', IOS + ' yuanbao/2.31.0'], [11, '', AND + ' AliApp(Tongyi/3.3.0)'], [6, '', IOS + ' Kimi/2.4.0'], [41, '', PC, '?utm_source=chatgpt.com'], [14, 'https://chatgpt.com/', PC], [9, 'https://www.doubao.com/', PC], [7, 'https://chat.deepseek.com/', PC], [6, 'https://www.perplexity.ai/', PC], [5, 'https://gemini.google.com/', PC], [3, 'https://yuanbao.tencent.com/', PC], [250, 'https://www.baidu.com/link?url=x', PC], [190, 'https://www.google.com/', PC], [85, 'https://cn.bing.com/', PC], [540, '', PC], [55, 'https://news.example.org/post/1', PC]],
};
const BOTS = { '10': [[30, 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', '4.151.71.180'], [120, 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)', '132.196.86.10'], [60, 'Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)', '74.7.175.130'], [200, 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)', '110.249.201.3']],
  '11': [[48, 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', '4.151.71.181'], [9, 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', '45.12.33.7'], [15, 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)', '216.73.216.20'], [140, 'Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)', '132.196.86.11'], [75, 'Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)', '74.7.175.131'], [180, 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)', '110.249.201.4']] };
const lines = [];
for (const mo of ['10', '11']) {
  const line = (ip, ua, ref, path) => { const d = String(1 + Math.floor(rnd() * 28)).padStart(2, '0'), h = String(Math.floor(rnd() * 24)).padStart(2, '0'); lines.push(`${ip} - - [${d}/${mo === '10' ? 'Oct' : 'Nov'}/2026:${h}:15:00 +0800] "GET ${path} HTTP/1.1" 200 5120 "${ref || '-'}" "${ua}"`); };
  for (const [n, ref, ua, q = ''] of MIX[mo]) for (let i = 0; i < n; i++) line(`198.51.${Math.floor(rnd() * 250)}.${Math.floor(rnd() * 250)}`, ua, ref, pick(PAGES) + q);
  for (const [n, ua, ip] of BOTS[mo]) for (let i = 0; i < n; i++) line(ip, ua, '', pick(PAGES));
}
console.log(lines.sort((a, b) => a.split('[')[1].localeCompare(b.split('[')[1])).join('\n'));
