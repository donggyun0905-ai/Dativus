// 캐릭터 이미지 교체 지점.
//
// public/character/<인격>/ 아래에 이 파일들을 넣으면 앱이 자동으로 쓴다.
//   인격: default(다티) | sad(슬픔) | yandere(얀데레)
//   idle.webp    기본 서 있는 모습 (WebGL로 머리카락 흔들림, 숨쉬기)
//   blink.webp   idle과 같은 그림에 눈만 감은 것 (깜빡임)
//   held.webp    마우스로 잡혀 들렸을 때
//   petted.webp  머리 쓰다듬을 때
//   pet.webp     옆에 떠다니는 깃털펜
//   hair.png     머리카락 흔들림 가중치 (흰색일수록 많이 움직임, idle과 같은 구도)
// 만드는 방법은 tools/README.md 참고.
// 아무것도 없으면 DATI 로고(placeholder.png) 한 장으로 동작한다.

export const PERSONAS = ['default', 'sad', 'yandere']
export const FILES = ['idle', 'blink', 'held', 'petted', 'pet', 'hair']
export const PLACEHOLDER = 'character/placeholder.png'

const ext = (f) => (f === 'hair' ? 'png' : 'webp')
export const spritePath = (persona, file) => `character/${persona}/${file}.${ext(file)}`

/**
 * 실제로 있는 파일만 모아 { persona: { file: path|null } } 를 만든다.
 * 인격 폴더가 비어 있으면 default 인격 것을 빌려 쓴다.
 * default.idle 조차 없으면 null (로고 모드).
 */
export async function resolveCharacter(exists) {
  const found = {}
  for (const p of PERSONAS) {
    found[p] = {}
    await Promise.all(FILES.map(async (f) => {
      const path = spritePath(p, f)
      found[p][f] = (await exists(path)) ? path : null
    }))
  }
  if (!found.default.idle) return null
  for (const p of PERSONAS) {
    for (const f of FILES) {
      if (!found[p][f]) found[p][f] = found.default[f]
    }
    // 포즈 그림이 없으면 기본 그림으로
    for (const f of ['blink', 'held', 'petted']) if (!found[p][f]) found[p][f] = found[p].idle
  }
  return found
}
