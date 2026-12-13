// 트렌드 검색의 무료 대신 길: 구글 뉴스 RSS 에서 최근 기사 '제목·언론사·링크'만 모은다 (열쇠 필요 없음).
// 제미나이 무료 열쇠는 '구글 검색' 기능이 늘 429 로 막혀서 만든 길 (2026-12-11 확인). 기사 본문은 읽지도 저장하지도 않는다.
const FEED = 'https://news.google.com/rss/search';

const unescape = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .trim();

/** RSS 글 → [{ title, source, url, date }] */
export function parseRss(xml) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const tag = (n) => unescape(it.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1] ?? '');
    const source = tag('source');
    let title = tag('title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    return { title, source, url: tag('link'), date: tag('pubDate') };
  }).filter((x) => x.title && x.url);
}

export const SALES_TITLE = /모음전|기획전|이벤트|한정|증정|무료|1\+1|할인|특가|세일|쿠폰|적립|최저가|타임딜|SALE/i;
export const TITLE_MAX = 80;

/** 여러 검색어의 최근 기사 제목을 모아 겹치는 것을 빼고 최신순으로 */
export async function newsHeadlines({ queries, days = 60, perQuery = 15, max = 40, fetchFn = fetch, now = new Date() }) {
  const seen = new Set();
  const all = [];
  let lastError = null;
  for (const q of queries) {
    try {
      const url = `${FEED}?q=${encodeURIComponent(`${q} when:${days}d`)}&hl=ko&gl=KR&ceid=KR:ko`;
      const res = await fetchFn(url, { headers: { 'user-agent': 'Mozilla/5.0 (banner-agent)' } });
      if (!res.ok) throw new Error(`뉴스 ${res.status}`);
      for (const h of parseRss(await res.text()).slice(0, perQuery)) {
        const t = Date.parse(h.date);
        if (Number.isFinite(t) && now - t > days * 86400_000) continue;
        // 판매 기사 제목(모음전·할인·1+1 등)은 트렌드가 아니라서 빼고, 너무 긴 제목은 줄인다 (2026-12-13)
        if (SALES_TITLE.test(h.title)) continue;
        if (h.title.length > TITLE_MAX) h.title = `${h.title.slice(0, TITLE_MAX - 1)}…`;
        if (seen.has(h.title)) continue;
        seen.add(h.title);
        all.push(h);
      }
    } catch (err) {
      lastError = err;
    }
  }
  if (!all.length && lastError) throw lastError;
  return all.sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)).slice(0, max);
}
