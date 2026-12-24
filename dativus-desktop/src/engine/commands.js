// 서버에 묻지 않고 이 PC에서 바로 하는 말들. 맞는 것이 없으면 null → 평소처럼 대화/찾기로 간다.
// 평범한 질문을 가로채지 않도록 짧은 말만 본다.
import { GUIDE } from './guide.js'

/** "도와줘" 카드의 버튼. 버튼 이름을 그대로 말해도 같은 일을 한다 (집중 버튼은 features.js가 따로 넣는다) */
export const TOOLS = [
  ['오늘 브리핑', { type: 'briefing' }],
  ['이어하기', { type: 'resume' }],
  ['조사한 것', { type: 'research_list' }],
  ['할 일 보기', { type: 'memo_list' }],
  ['이 창 나중에', { type: 'memo_add', text: '' }],
  ['화면 오류 설명', { type: 'error_help' }],
  ['복사한 글', { type: 'clip', task: null, style: '' }],
  ['보던 글 요약', { type: 'summarize' }],
  ['주간 회고', { type: 'weekly' }],
  ['PC 상태', { type: 'resource' }],
  ['다운로드 정리', { type: 'downloads' }],
  ['우리 사이', { type: 'growth' }],
  ['답변 창 열기', { type: 'panel' }],
]
const squash = (s) => s.replace(/[\s.!?]/g, '').toLowerCase()
const BY_NAME = new Map([...GUIDE.flatMap((g) => g.items).filter((i) => i.cmd).map((i) => [i.title, i.cmd]), ...TOOLS,
  ['답변 창', { type: 'panel' }], ['답변 창 열어줘', { type: 'panel' }]].map(([k, c]) => [squash(k), c]))

const NUM = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 }
const n = (s) => NUM[s] ?? Number(s)
const MIN = 60_000
const ALERT = /(이라고|라고|다고)?\s*(좀\s*)?(알려\s*(줘|주라|주세요)|알림|깨워\s*줘|말해\s*줘)\s*[.!]*$/
const THIS = /^(이거|이건|이것|이\s*(창|탭|문서|글|파일|페이지))\s*(은|는|을|를)?/
const LATER = /나중에|이따가?|다음에/

/** "30분 뒤에 빨래 알려줘", "내일 오전 9시에 회의 알려줘" → { type, at, text } 또는 null */
export function parseReminder(q, t = Date.now()) {
  if (!ALERT.test(q)) return null
  // 요일·날짜·반복은 서버의 할 일 담당이 읽는다 (여기서는 '금요일 3시'를 오늘 3시로 잘못 읽었다). 적힌 것은 곧 이 목록으로 내려온다
  if (/[월화수목금토일]요일|매일|날마다|평일|매주|모레|글피|다음\s*주|\d\s*월|\d+\s*일(?:\s|에|까지|날|$)/.test(q)) return null
  let at
  let m = q.match(/(\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(시간|분)\s*(반)?\s*(?:뒤|후|있다가|이따가)(?:에)?/)
  if (m) {
    const hour = m[2] === '시간'
    at = t + (n(m[1]) * (hour ? 60 : 1) + (hour && m[3] ? 30 : 0)) * MIN
  } else {
    m = q.match(/(오늘|내일)?\s*(오전|오후|아침|저녁|밤)?\s*(\d{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*시\s*(?:(\d{1,2})\s*분|(반))?\s*(?:에|까지)/)
    if (!m) return null
    let h = n(m[3])
    if (h > 24) return null
    const part = m[2] || ''
    if (/오후|저녁|밤/.test(part) && h < 12) h += 12
    if (/오전|아침/.test(part) && h === 12) h = 0
    if (!part && m[1] === '내일' && h >= 1 && h <= 6) h += 12   // '내일 3시'는 낮 (웹과 같은 규칙)
    const d = new Date(t)
    d.setHours(h, m[4] ? Number(m[4]) : m[5] ? 30 : 0, 0, 0)
    if (m[1] === '내일') d.setDate(d.getDate() + 1)
    else {
      if (d.getTime() <= t && !part && h < 12) d.setHours(h + 12)   // 오전·오후를 안 말했으면 다음에 오는 그 시각
      if (d.getTime() <= t) d.setDate(d.getDate() + 1)
    }
    at = d.getTime()
  }
  const text = q.replace(m[0], ' ').replace(ALERT, ' ').replace(/\s+/g, ' ').trim().replace(/\s*(을|를|이|가|은|는)$/, '')
  return { type: 'remind', at, text: text || '알림' }
}

// 받침이 있는 글자 뒤의 '을'만 조사로 본다 ("마을"은 그대로)
const dropObj = (s) => s.replace(/를$/, '').replace(/([가-힣])을$/, (m, c) => ((c.charCodeAt(0) - 0xac00) % 28 ? c : m)).trim()

/** "도커 네트워크 자료 조사해줘" → 조사할 말. 조사 부탁이 아니면 null, 무엇인지 없으면 '' */
function researchTopic(s) {
  const m = s.match(/^(.*?)\s*(?:에\s*대해서?|에\s*대한|에\s*관한|에\s*관해서?|관련(?:된|해서)?)?\s*(?:자료\s*)?조사\s*(?:좀\s*)?(?:해\s*줘|해\s*줄래|해\s*봐|해\s*주세요|부탁해?)[.!?]*$/)
    || s.match(/^(?:웹|인터넷)에서\s+(.+?)\s*(?:좀\s*)?찾아\s*(?:줘|봐|줄래)[.!?]*$/)
    || (!isPastLookup(s) && s.match(/^(.+?)\s*(?:에\s*대한|에\s*관한|관련(?:된)?)?\s*(?:자료|정보)(?:를)?\s*(?:좀\s*)?(?:찾아|모아)\s*(?:줘|봐|줄래)[.!?]*$/))
  if (!m) return null
  const t = dropObj(m[1].trim())
  return /^(자료|좀|이거|이것|그거|정보)?$/.test(t) ? '' : t
}

export function localCommand(q, t = Date.now()) {
  const s = (q || '').trim()
  if (!s || s.length > 60) return null
  const named = BY_NAME.get(squash(s))
  if (named) return { ...named }
  let m

  if (/조사\s*(한|했던|해\s*둔)\s*(.*\s)?(거|것|자료|글|내용|사이트)(들)?\s*(좀\s*)?(다시\s*)?(보여\s*줘?|열어\s*줘?|찾아\s*줘?)?[.?!]*$/.test(s) || /^(자료\s*)?조사\s*(목록|기록)/.test(s)) return { type: 'research_list', q: s }
  const topic = researchTopic(s)
  if (topic != null) return { type: 'research', topic }
  if (/^(아침\s*)?브리핑/.test(s) || /^오늘\s*(은\s*)?(나\s*|내가\s*)?(뭐|뭘|무엇을?)\s*(부터\s*)?(할까|하지|해야\s*(돼|해|하지|할까)|하면\s*(돼|될까|좋아|좋을까))[.?!]*$/.test(s)) return { type: 'briefing' }

  if (/집중/.test(s)) {
    if (/집중\s*(?:타이머|모드)?\s*(?:을|를)?\s*(그만|취소|중지|꺼|끝|멈춰)/.test(s)) return { type: 'focus_stop' }
    m = s.match(/(\d+|한|두|세)\s*(시간|분)\s*(반)?\s*(?:동안|만)?\s*집중/) || s.match(/집중\s*(?:타이머|모드)?\s*(\d+|한|두|세)\s*(시간|분)\s*(반)?/)
    if (m) return { type: 'focus_start', min: n(m[1]) * (m[2] === '시간' ? 60 : 1) + (m[2] === '시간' && m[3] ? 30 : 0) }
    if (/^집중\s*(타이머|모드)?\s*(을|를)?\s*(시작|켜|할래|하자|할게)?\s*(해\s*)?(줘)?[.!]*$/.test(s)) return { type: 'focus_start', min: null }
  }

  if (/^(할\s*일|메모|알림)\s*(목록|리스트)?\s*(좀\s*)?(보여\s*줘?|알려\s*줘|목록|뭐\s*있(어|지))[.!?]*$/.test(s)) return { type: 'memo_list' }
  const r = parseReminder(s, t)
  if (r) return r
  if ((m = s.match(/^(?:할\s*일|메모)\s*[:：]\s*(.+)$/))) return { type: 'memo_add', text: m[1].trim() }
  if (THIS.test(s) && LATER.test(s) && !/\?$/.test(s)) {
    // "이거 나중에 해야 돼"에서 남는 말이 없으면 창 제목이 곧 할 일이다
    const text = s.replace(THIS, ' ').replace(LATER, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(다시\s*)?(해야\s*(돼|해|함|지|겠다)|할\s*거야|할게|하자|봐야\s*(돼|해|지|겠다)|볼게|보자)[.!]*$/, '')
    return { type: 'memo_add', text }
  }

  if (/(이어\s*하기|이어서\s*(하자|할래|해\s*줘|열어)|어제\s*하던\s*(거|것|일|창|탭)(들)?\s*(다시\s*)?(열어|띄워|이어))/.test(s)) return { type: 'resume' }
  if (/^주간\s*회고/.test(s) || /(이번\s*주|지난\s*7일|한\s*주).{0,12}(회고|뭐\s*(했|하)|요약|정리|활동)/.test(s)) return { type: 'weekly' }
  if (/^(이|저|화면|지금|방금|에러|오류)/.test(s) && /에러|오류/.test(s) && /(봐\s*줘|봐\s*줄래|뭐야|왜\s*(이래|나|떠)|도와|설명)/.test(s)) return { type: 'error_help' }
  if (/복사한|클립보드/.test(s)) {
    // 말투만 말하고 어떤 말투인지 없으면 null → 고르는 칸을 띄운다
    const style = /영어로/.test(s) ? '영어' : /일본어로/.test(s) ? '일본어' : /한국어로|한글로/.test(s) ? '한국어' : /번역/.test(s) ? 'auto'
      : /공손|존댓|정중/.test(s) ? '존댓말' : /반말/.test(s) ? '반말' : /업무|회사/.test(s) ? '업무용' : /맞춤법|띄어쓰기/.test(s) ? '맞춤법' : ''
    if (style) return { type: 'clip', task: 'rewrite', style }
    return { type: 'clip', task: /요약|정리/.test(s) ? 'summary' : null, style: '' }
  }
  if (/(이|지금|보고\s*있는)\s*(글|탭|페이지|문서|기사|사이트).{0,8}(요약|정리|세\s*줄)/.test(s)) return { type: 'summarize' }
  if (/다운로드.{0,8}(정리|청소|비워)/.test(s)) return { type: 'downloads' }
  if (/(컴퓨터|피시|pc|cpu|메모리|램).{0,10}(느려|느리|상태|사용량|뭐가\s*(많이|잡아))/i.test(s)) return { type: 'resource' }
  if (/^(우리|너랑\s*나).{0,6}(얼마나|사이|시간)|^(너\s*)?기분\s*(이\s*)?어때\??$/.test(s)) return { type: 'growth' }
  return null
}

/** "지난주에 본 도커 글", "어제 보던 문서 열어줘"처럼 지난 기록을 찾는 말인지 (parseTimeQuery와 함께 쓴다) */
export function isPastLookup(q) {
  const s = (q || '').trim()
  return s.length <= 60 && /(^|\s)(본|봤던|보던|읽은|읽던|하던|쓰던|작업하던|열어\s*둔|열었던)(\s|$)/.test(s)
    && (/(거|것|글|탭|창|문서|영상|페이지|사이트|기사|파일)\s*[?.!]*$/.test(s) || /(찾아|열어|띄워|어디|뭐였)/.test(s))
}
