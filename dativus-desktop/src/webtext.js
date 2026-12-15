// 가져온 웹 페이지(research_fetch)를 글자로. DOMParser로 만든 문서는 스크립트를 실행하지 않고 그림도 받지 않는다.

/** page = { contentType, body(base64) } → HTML 글자. 한국 사이트 중에는 EUC-KR도 있다 */
export function decodePage(page) {
  const bytes = Uint8Array.from(atob(page.body), (c) => c.charCodeAt(0))
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 2048))
  const name = (page.contentType.match(/charset=["']?([\w-]+)/i) || head.match(/<meta[^>]+charset=["']?([\w-]+)/i) || [])[1] || 'utf-8'
  try { return new TextDecoder(name).decode(bytes) } catch { return new TextDecoder().decode(bytes) }
}

const parse = (html) => new DOMParser().parseFromString(html, 'text/html')

/** DuckDuckGo 결과 → [{ title, url }]. 광고는 뺀다 */
export function parseResults(html) {
  return [...parse(html).querySelectorAll('a.result__a')].map((a) => {
    const u = new URL(a.getAttribute('href') || '', 'https://duckduckgo.com/')
    return { title: a.textContent.trim(), url: u.hostname.endsWith('duckduckgo.com') ? u.searchParams.get('uddg') || '' : u.href }
  }).filter((r) => r.url)
}

/** 본문 글자. 메뉴·바닥글은 뺀다 */
export function pageText(html) {
  const doc = parse(html)
  doc.querySelectorAll('script,style,noscript,template,svg,nav,header,footer,aside,form,iframe,button').forEach((e) => e.remove())
  const text = (e) => (e?.textContent || '').replace(/\s+/g, ' ').trim()
  const main = text(doc.querySelector('article') || doc.querySelector('main') || doc.querySelector('[role=main]'))
  return main.length >= 300 ? main : text(doc.body)
}
