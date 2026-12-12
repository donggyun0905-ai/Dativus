# Dati 그림 만들기

캐릭터 그림은 공개 레포에 올리지 않습니다. 완성본은 프로젝트 폴더의 `dati-character.zip`을 `public/character/`에 풀면 됩니다.
그림을 다시 뽑거나 표정을 추가할 때 이 순서를 따릅니다. 키는 레포 루트 `.env`의 `GOOGLE_API_KEY`를 씁니다.

1. 시트: `prompts/01-sheet.txt` + 참고 이미지(초안, 그림체 예시) → 3인격 시트 (`AR=16:9`)
2. 낱장: `prompts/02-single-*.txt` + 시트 → `Dati-default.png` 등 (인격 이름만 바꿔서)
3. 포즈: `03-blink`, `04-held`, `05-pat` + 각 인격 default → `-blink`, `-held`, `-pat`
4. 머리카락 마스크: `06-hairmask` + default → `-hairmask`
5. 펫: `07-quills` + 시트 → `quills.png` (`AR=16:9`)
6. `python tools/make_sprites.py <원본폴더> public/character`

```bash
python tools/gen_image.py tools/prompts/03-blink.txt raw/Dati-blink.png raw/Dati-default.png
```

결과물(인격당 약 190KB): `idle/blink/held/petted/pet.webp`, `hair.png`. 손이 그려지거나 다른 사람이 끼면 다시 뽑으세요.
