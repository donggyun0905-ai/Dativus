// "저장 버튼 찾아줘" → "저장 버튼" 처럼, 찾을 대상만 남긴다.
export const FIND_RE = /(찾아|어디|어딨|위치|표시해)/

export function extractTarget(q) {
  let s = (q || '').trim()
  s = s.replace(/[?!.~]+/g, ' ')
  s = s.replace(/(좀\s*)?(찾아\s*(줘|줄래|봐|주세요|줘요)?|표시해\s*(줘|줄래|주세요)?|위치\s*(알려\s*(줘|주세요))?|어디\s*(에\s*)?(있어|있지|있냐|있는지|있니|야)?|어딨(어|지|냐)?|알려\s*(줘|주세요))/g, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  // 끝에 붙은 조사 정리
  s = s.replace(/\s*(은|는|이|가|을|를|좀)$/u, '').trim()
  // "플러그인 버튼" → "플러그인": 화면에 '버튼'이라는 글자는 보통 없다
  const core = s.replace(UI_WORDS, ' ').replace(/\s+/g, ' ').trim()
  return core || s
}

// 화면 글자로는 안 보이는 일반 UI 이름 (뒤에 붙은 조사까지)
const UI_WORDS = /(^|\s)(버튼|버턴|아이콘|메뉴|탭|링크|입력창|입력칸|검색창|창|칸|button|icon|menu|tab|link)(을|를|이|가|은|는)?(?=\s|$)/giu
