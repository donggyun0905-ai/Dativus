"""Dati 화면 도우미: 오류 설명 / 긴 글 요약 / 복사한 글 정리.

화면·탭·복사한 글은 개인 정보일 수 있으므로 **로컬 모델(Ollama qwen)로만** 처리한다.
Groq 등 외부 LLM은 이 모듈에서 절대 부르지 않는다. 받은 글은 로그에 남기지 않는다.
"""
from __future__ import annotations

import re

MAX_INPUT = 6000          # 로컬 모델 문맥·속도를 생각한 상한 (글자). 넘으면 앞뒤만 남긴다
TASKS = ("error", "summary", "rewrite")
REWRITE_STYLES = {
    "요약": "핵심만 3~5문장으로 줄여 주세요.",
    "영어": "자연스러운 영어로 번역해 주세요. 번역문만 출력하세요.",
    "한국어": "자연스러운 한국어로 번역해 주세요. 번역문만 출력하세요.",
    "일본어": "자연스러운 일본어로 번역해 주세요. 번역문만 출력하세요.",
    "존댓말": "뜻은 그대로 두고 정중한 존댓말로 바꿔 주세요. 바꾼 글만 출력하세요.",
    "반말": "뜻은 그대로 두고 친근한 반말로 바꿔 주세요. 바꾼 글만 출력하세요.",
    "업무용": "뜻은 그대로 두고 회사 메신저·메일에 맞는 간결한 업무 말투로 바꿔 주세요. 바꾼 글만 출력하세요.",
    "맞춤법": "맞춤법과 띄어쓰기만 고쳐 주세요. 고친 글만 출력하세요.",
}


class AssistError(ValueError):
    """요청이 잘못됨 (400)"""


def clip(text: str, limit: int = MAX_INPUT) -> str:
    """너무 길면 앞 2/3와 뒤 1/3만 남긴다 (오류 로그는 끝부분이 중요해서 뒤도 남김)"""
    text = (text or "").replace("\r\n", "\n").strip()
    text = re.sub(r"\n{3,}", "\n\n", text)
    if len(text) <= limit:
        return text
    head = limit * 2 // 3
    tail = limit - head
    return text[:head] + "\n...(중간 생략)...\n" + text[-tail:]


def build_prompt(task: str, text: str, style: str = "") -> str:
    if task not in TASKS:
        raise AssistError(f"task는 {', '.join(TASKS)} 중 하나")
    body = clip(text)
    if not body:
        raise AssistError("글이 비어 있어요")
    if task == "error":
        return (
            "당신은 친절한 개발 도우미입니다. 아래는 사용자의 화면에 뜬 오류 메시지입니다.\n"
            "한국어로 짧게 답하세요. 형식:\n"
            "1) 무슨 오류인지 한두 문장\n2) 흔한 원인 1~3개\n3) 먼저 해 볼 것 1~3개 (명령이나 코드가 있으면 짧게)\n"
            "확실하지 않으면 추측이라고 말하세요. 오류 글에 없는 파일 이름이나 값을 지어내지 마세요.\n\n"
            f"[오류]\n{body}"
        )
    if task == "summary":
        return (
            "아래 글을 한국어로 세 줄 요약하세요. 각 줄은 '- '로 시작하고 한 문장입니다.\n"
            "글에 없는 내용은 넣지 마세요.\n\n"
            f"[글]\n{body}"
        )
    instr = REWRITE_STYLES.get(style)
    if not instr:
        raise AssistError(f"style은 {', '.join(REWRITE_STYLES)} 중 하나")
    return f"아래 글을 다음처럼 바꾸세요: {instr}\n\n[글]\n{body}"


def clean_output(text: str) -> str:
    """모델이 붙이는 군더더기(코드 펜스로 전체를 감싼 것, '[글]' 같은 머리말) 정리"""
    t = (text or "").strip()
    m = re.fullmatch(r"```[a-zA-Z]*\n(.*)\n```", t, flags=re.S)
    if m:
        t = m.group(1).strip()
    t = re.sub(r"^\[(결과|답|글|번역)\]\s*", "", t)
    return t


# 같은 한국어 안에서 말투만 바꾸는 것: 숫자·시각이 그대로여야 한다
SAME_LANG_STYLES = {"존댓말", "반말", "업무용", "맞춤법"}
_HOUR_WORDS = {"한": 1, "두": 2, "세": 3, "네": 4, "다섯": 5, "여섯": 6, "일곱": 7, "여덟": 8,
               "아홉": 9, "열": 10, "열한": 11, "열두": 12}
_HOUR_RE = re.compile(r"(열한|열두|다섯|여섯|일곱|여덟|아홉|한|두|세|네|열)\s*시(?![작간험키])")


def numbers_in(text: str) -> list[int]:
    """글 속 숫자와 '세 시' 같은 시각 말. 오후 14시처럼 24시 표기는 12를 빼서 같은 시각으로 본다"""
    t = text or ""
    nums = [int(n) for n in re.findall(r"\d+", t)]
    nums += [_HOUR_WORDS[w] for w in _HOUR_RE.findall(t)]
    return sorted(n - 12 if 13 <= n <= 23 and re.search(rf"{n}\s*시", t) else n for n in nums)


def numbers_changed(src: str, out: str) -> bool:
    return numbers_in(src) != numbers_in(out)


def run(task: str, text: str, style: str, llm) -> dict:
    """llm: 로컬 모델 (ChatOllama). 외부 모델을 넘기지 말 것.
    말투만 바꾸는 작업에서 숫자·시각이 바뀌면 한 번 다시 시키고, 그래도 다르면 check_numbers=True"""
    prompt = build_prompt(task, text, style)
    result = clean_output(str(getattr(llm.invoke(prompt), "content", "")))
    check = False
    if task == "rewrite" and style in SAME_LANG_STYLES and numbers_changed(text, result):
        retry = clean_output(str(getattr(llm.invoke(prompt), "content", "")))
        if not numbers_changed(text, retry):
            result = retry
        else:
            check = True
    return {"task": task, "style": style or None, "result": result,
            "clipped": len((text or "").strip()) > MAX_INPUT, "check_numbers": check}
