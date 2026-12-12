// 캐릭터 이미지 교체 지점.
// public/character/ 에 아래 이름으로 PNG(투명 배경 권장)를 넣으면 자동으로 바뀐다.
// 표정 파일이 없으면 default.png, 그것도 없으면 DATI 로고(placeholder.png)를 쓴다.
export const SPRITES = {
  default: 'character/default.png',
  sad: 'character/sad.png',
  yandere: 'character/yandere.png',
  held: 'character/held.png',       // 잡고 있을 때
  petted: 'character/petted.png',   // 쓰다듬을 때
}
export const PLACEHOLDER = 'character/placeholder.png'

// 실제로 존재하는 파일만 골라서 { 상태: 경로 } 를 만든다.
export async function resolveSprites(exists) {
  const out = {}
  const base = (await exists(SPRITES.default)) ? SPRITES.default : PLACEHOLDER
  for (const [k, p] of Object.entries(SPRITES)) out[k] = (await exists(p)) ? p : base
  return out
}
