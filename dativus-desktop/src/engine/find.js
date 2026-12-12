// "저장 버튼 찾아줘" → "저장 버튼" 처럼, 찾을 대상만 남긴다.
export const FIND_RE = /(찾아|어디|어딨|위치|표시해)/

export function extractTarget(q) {
  let s = (q || '').trim()
  s = s.replace(/[?!.~]+/g, ' ')
  s = s.replace(/(좀\s*)?(찾아\s*(줘|줄래|봐|주세요|줘요)?|표시해\s*(줘|줄래|주세요)?|위치\s*(알려\s*(줘|주세요))?|어디\s*(에\s*)?(있어|있지|있냐|있는지|있니|야)?|어딨(어|지|냐)?|알려\s*(줘|주세요))/g, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  // 끝에 붙은 조사 정리
  s = s.replace(/\s*(은|는|이|가|을|를|좀)$/u, '').trim()
  return s
}
