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
            chunk = re.sub(r" +([.,!?])(?![A-Za-z0-9])", r"\1", chunk)      # ` .env`, ` .5`의 점은 문장부호가 아니다
            chunk = re.sub(r",\s*\.", ".", chunk)          # "있습니다.," / ",。" 지운 자리
            chunk = re.sub(r"\.\s*,", ".", chunk)
        parts.append(chunk)
    return "".join(parts)


# 한자·가나가 두 글자 이상 이어지면 낱말 하나가 통째로 바뀐 것: 글자만 지우면 "많으면 합니다"처럼 깨진다 (12/20 실측).
# 태국 문자는 대개 낱말 중간에 한두 글자 새는 것("라이브러ีย")이라 지워도 읽힌다.
_WORD_RE = re.compile(r"[぀-ヿ㐀-䶿一-鿿豈-﫿]{2,}")


def _fallback(sentence: str) -> str:
    """다시 쓰기에 실패한 문장: 낱말이 통째로 섞였으면 문장째 빼고, 아니면 글자만 지운다."""
    return "" if _WORD_RE.search(sentence) else strip_foreign(sentence)


def _good(sentence: str) -> bool:
    return bool(sentence.strip()) and not FOREIGN_RE.search(sentence) and bool(re.search(r"[가-힣]", sentence))


# 모델이 고친 문장 대신 지시문을 따라 말한 것 (12/24 m-neg-02: "고친 문장: 고친 문장 하나만 출력하세요.")
_ECHO_RE = re.compile(r"출력하세요|섞인 낱말|섞였습니다|같은 뜻의 한국어|나머지는 그대로|설명 없이|옮긴 글|뜻은 그대로 두고")


def _reply(raw: str, source: str) -> str:
    """모델 답에서 고친 문장만. 지시문을 따라 말했거나 길이가 원래와 동떨어지면 ''."""
    cand = (raw or "").strip().split("\n")[0].split(" →")[0]
    cand = re.sub(r"^\s*(?:고친\s*문장|답|결과)\s*[:：]\s*", "", cand).strip()
    if _ECHO_RE.search(cand) or not 0.4 * len(source) <= len(cand) <= 2.5 * len(source) + 10:
        return ""
    return cand


def _counts(text: str) -> tuple[int, int]:
    """(외국 글자 수, 한글 글자 수) — 코드 밖만."""
    plain = _CODE_RE.sub("", text or "")
    return len(FOREIGN_RE.findall(plain)), len(re.findall(r"[가-힣]", plain))


def mostly_foreign(text: str) -> bool:
    """답의 대부분이 외국 글자인가 (문장 몇 개 고치는 걸로는 안 되는 경우).
    12/20: 모델이 영어 질문에 중국어로 답 → 세 문장만 다시 쓰고 나머지 글자를 지워 "Kafka partitionKafka,.."가 됐다."""
    foreign, hangul = _counts(text)
    return foreign >= 20 and foreign >= hangul


def fix(text: str, rewrite: Callable[[str], str] | None = None, max_rewrites: int = MAX_REWRITES,
        translate: Callable[[str], str] | None = None) -> tuple[str, int]:
    """(고친 답, 모델 호출 수). 외국 문자가 없으면 그대로.

    답의 대부분이 외국 글자면 translate(답 전체) -> 한국어 답으로 한 번에 옮긴다. 옮긴 답도 대부분 외국 글자면
    글자를 지워 봐야 조각만 남으므로 FAILED 문장을 돌려준다.
    rewrite(문장) -> 한국어 문장. 결과에 또 외국 문자가 있거나 한글이 없으면 버리고 글자만 지운다.
    rewrite가 없거나 상한을 넘으면 글자만 지운다.
    """
    if not has_foreign(text):
        return text, 0
    used = 0
    # 섞인 문장이 다시 쓸 수 있는 수보다 많으면 문장째 빠지는 게 많아진다 → 답 전체를 옮긴다
    # (12/20 p-kor-01: 두 문장만 고치고 나머지가 빠져 질문과 상관없는 한 문장만 남음)
    mixed = sum(1 for is_code, chunk in _split_code(text) if not is_code
                for m in _SENT_RE.finditer(chunk) if FOREIGN_RE.search(m.group(0)))
    if mostly_foreign(text) or (translate and mixed > max_rewrites):
        cand = ""
        if translate:
            used += 1
            try:
                cand = (translate(text) or "").strip()
            except Exception:
                cand = ""
        cand = re.sub(r"^\s*옮긴\s*글\s*[:：]\s*", "", cand)
        if not cand or _ECHO_RE.search(cand) or mostly_foreign(cand) or not re.search(r"[가-힣]", cand):
            return FAILED, used
        text = cand
        if not has_foreign(text):
            return text, used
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
                        cand = _reply(rewrite(sent.strip()), sent.strip())
                        squash = lambda x: re.sub(r"\W", "", x)
                        # 섞인 낱말을 지우기만 한 답("속도上有利합니다" → "속도합니다")은 고친 게 아니다
                        if _good(cand) and squash(cand) != squash(strip_foreign(sent)):
                            lead = sent[:len(sent) - len(sent.lstrip())]
                            new = lead + cand
                    except Exception:
                        new = None
                sent = new if new is not None else _fallback(sent)
            out.append(sent)
        out.append(chunk[pos:])
        parts.append("".join(out))
    fixed = "".join(parts)
    if not re.search(r"[가-힣]", fixed):   # 문장을 빼다 남은 게 없으면 글자만 지운 쪽
        fixed = strip_foreign(text)
    return fixed, used


FAILED = "답을 한국어로 제대로 만들지 못했어요. 같은 질문을 한 번 더 보내 주시면 다시 써 볼게요."

TRANSLATE_PROMPT = (
    "다음 글을 뜻은 그대로 두고 자연스러운 한국어로 옮기세요. 영어 기술 용어(Kafka 등)와 줄 나눔·목록 모양은 그대로 둡니다. "
    "설명 없이 옮긴 글만 출력하세요.\n\n글:\n{text}\n\n옮긴 글:"
)

# 예를 든 쪽이 3b에서 훨씬 잘 고친다 (12/20 실측 6문장: 예 없는 지시 1/3, 이 프롬프트 5/6)
REWRITE_PROMPT = (
    "한국어 문장 속에 중국어나 일본어 낱말이 섞였습니다. 섞인 낱말만 같은 뜻의 한국어 낱말로 바꾸고 나머지는 그대로 두세요.\n"
    "예) 이 방법이 더 简单합니다. → 이 방법이 더 간단합니다.\n"
    "예) 메모리를 节省할 수 있습니다. → 메모리를 아낄 수 있습니다.\n"
    "고친 문장 하나만 출력하세요.\n{sentence} →"
)
