// Reads the latest US dollar price in Libyan dinar from the public Telegram channel t.me/dollar_ly and prints it as JSON.
// Display only: the app shows this number next to your savings and never uses it for anything that moves money.
//   node source/rate/fetch_rate.mjs [previous.json]
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const CHANNEL = 'dollar_ly', PAGE = 'https://t.me/s/' + CHANNEL;
const plain = (html) => html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/٫/g, '.');

// Posts look like "دولار 💵= 11.05 دينار 🔻". The date line above it, other currencies and the "صكوك" price are ignored.
export function parse(page) {
  const out = [];
  for (const block of page.split(/(?=<div[^>]*\bdata-post=")/).slice(1)) {
    const post = block.match(/data-post="([^"/]+)\/(\d+)"/), time = block.match(/<time[^>]*\bdatetime="([^"]+)"/);
    if (!post || post[1].toLowerCase() !== CHANNEL || !time) continue;
    const m = plain(block).match(/(?:^|[\n\s])دولار[^\d\n=]{0,24}=\s*(\d{1,3}(?:\.\d{1,3})?)\s*دينار/);
    const rate = m && Number(m[1]), at = Math.floor(Date.parse(time[1]) / 1000);
    if (rate && at) out.push({ rate, at, post: Number(post[2]) });
  }
  return out.sort((a, b) => b.post - a.post);
}
// A typo in a post must not turn into a wild number in the app: the price has to be close to the middle of the recent ones.
export function choose(posts) {
  const near = posts.slice(0, 7).map((p) => p.rate).sort((a, b) => a - b), mid = near[Math.floor(near.length / 2)];
  return posts.find((p) => p.rate >= 1 && p.rate <= 100 && Math.abs(p.rate / mid - 1) <= 0.25) || null;
}

// The last price from an earlier day in Libya (UTC+2), so the app can say what the dollar was before.
export function before(posts, now) {
  const day = (t) => Math.floor((t + 7200) / 86400), old = now && posts.find((p) => day(p.at) < day(now.at) && Math.abs(p.rate / now.rate - 1) <= 0.25);
  return old ? { rate: old.rate, at: old.at } : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = await fetch(PAGE, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; rate-reader)' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('Telegram answered ' + res.status);
  const posts = parse(await res.text()), best = choose(posts);
  if (!best) throw new Error('No dollar price found on ' + PAGE + '. The channel may have changed how it posts.');
  let old = null; try { old = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); } catch {}
  const next = old && old.post > best.post ? old : { base: 'USD', quote: 'LYD', ...best, prev: before(posts, best) || (old && old.prev) || undefined, source: PAGE };
  process.stdout.write(JSON.stringify(next) + '\n');
}
