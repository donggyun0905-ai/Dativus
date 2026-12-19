"""한국어 답에 섞인 외국 문자 고치기 (순수 함수 + 모델 호출은 밖에서 넘겨받음, 테스트 있음).

서버 로컬 모델(qwen2.5:3b)은 한국어로 쓰다가 중간에 중국어·태국어·일본어로 새는 일이 있다
(12-19 기준선: 58문항 중 7문항. "라이브러ีย입니다", "Kafka가更适合할 것입니다", "우승國はまだ決定されていません").
글자만 지우면 "속도上有利합니다" → "속도합니다"처럼 문장이 깨지므로,
섞인 문장만 모델에게 한국어로 다시 쓰게 하고, 그래도 안 되면 그 글자만 지운다.

코드 블록·인라인 코드 안은 건드리지 않는다 (코드 속 문자열은 일부러 쓴 것일 수 있다).
"""
from __future__ import annotations

import re
from typing import Callable

# 한자(CJK 통합·확장 A·호환), 일본 가나, 태국 문자
FOREIGN_RE = re.compile(r"[぀-ヿ㐀-䶿一-鿿豈-﫿฀-๿]")
_CODE_RE = re.compile(r"```[\s\S]*?```|`[^`\n]*`")
# 문장 끝: 마침표·물음표·느낌표(전각 포함) 뒤 공백, 또는 줄바꿈
_SENT_RE = re.compile(r"[^\n.!?。！？]*[.!?。！？]+[\"')\]]*|[^\n]+")
MAX_REWRITES = 3   # 한 답에서 모델로 다시 쓰는 문장 수 상한 (3b CPU에서 한 문장 1초 안팎)


def has_foreign(text: str) -> bool:
    return bool(FOREIGN_RE.search(_CODE_RE.sub("", text or "")))


def _split_code(text: str) -> list[tuple[bool, str]]:
    """[(코드인가, 조각)] — 코드 조각은 그대로 둔다."""
    out, pos = [], 0
    for m in _CODE_RE.finditer(text):
        if m.start() > pos:
            out.append((False, text[pos:m.start()]))
        out.append((True, m.group(0)))
        pos = m.end()
    if pos < len(text):
        out.append((False, text[pos:]))
    return out


def strip_foreign(text: str) -> str:
    """코드 밖의 외국 문자를 지우고, 지운 자리에 생긴 겹친 공백·공백+문장부호를 정리한다."""
    parts = []
    for is_code, chunk in _split_code(text or ""):
        if not is_code:
            chunk = FOREIGN_RE.sub("", chunk)
            chunk = re.sub(r"[。，、]", lambda m: {"。": ".", "，": ",", "、": ","}[m.group(0)], chunk)
            chunk = re.sub(r"[ \t]{2,}", " ", chunk)
            chunk = re.sub(r" +([.,!?])", r"\1", chunk)
            chunk = re.sub(r",\s*\.", ".", chunk)          # "있습니다.," / ",。" 지운 자리
            chunk = re.sub(r"\.\s*,", ".", chunk)
        parts.append(chunk)
    return "".join(parts)


def _good(sentence: str) -> bool:
    return bool(sentence.strip()) and not FOREIGN_RE.search(sentence) and bool(re.search(r"[가-힣]", sentence))


def fix(text: str, rewrite: Callable[[str], str] | None = None, max_rewrites: int = MAX_REWRITES) -> tuple[str, int]:
    """(고친 답, 모델로 다시 쓴 문장 수). 외국 문자가 없으면 그대로.

    rewrite(문장) -> 한국어 문장. 결과에 또 외국 문자가 있거나 한글이 없으면 버리고 글자만 지운다.
    rewrite가 없거나 상한을 넘으면 글자만 지운다.
    """
    if not has_foreign(text):
        return text, 0
    used = 0
    parts = []
    for is_code, chunk in _split_code(text):
        if is_code or not FOREIGN_RE.search(chunk):
            parts.append(chunk)
            continue
        out = []
        pos = 0
        for m in _SENT_RE.finditer(chunk):
            out.append(chunk[pos:m.start()])
            sent = m.group(0)
            pos = m.end()
            if FOREIGN_RE.search(sent):
                new = None
                if rewrite and used < max_rewrites:
                    used += 1
                    try:
                        cand = (rewrite(sent.strip()) or "").strip().split("\n")[0].strip()
                        if _good(cand):
                            lead = sent[:len(sent) - len(sent.lstrip())]
                            new = lead + cand
                    except Exception:
                        new = None
                sent = new if new is not None else strip_foreign(sent)
            out.append(sent)
        out.append(chunk[pos:])
        parts.append("".join(out))
    return "".join(parts), used


REWRITE_PROMPT = (
    "다음 문장에 중국어·일본어·태국어 글자가 잘못 섞였습니다. 뜻은 그대로 두고 자연스러운 한국어 문장 하나로만 다시 쓰세요. "
    "영어 기술 용어(React, Kafka 등)는 그대로 둡니다. 설명이나 따옴표 없이 고친 문장만 출력하세요.\n\n"
    "문장: {sentence}\n고친 문장:"
)
