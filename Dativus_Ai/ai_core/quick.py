"""날짜·시각·계산은 코드가 바로 답한다 (모델 없음, 테스트 있음).

AI는 오늘 날짜를 모르고, 작은 모델은 37×43도 틀리거나 답을 빠뜨렸다 (2026-12-16 평가).
질문 전체가 날짜·계산일 때만 답하고, 조금이라도 다른 말이 섞이면 None을 돌려 원래 길로 보낸다.
"""
from __future__ import annotations

import ast
import datetime as dt
import operator
import re
from fractions import Fraction

WEEK = "월화수목금토일"


def now() -> dt.datetime:
    from ai_core.work_dashboard import _tzinfo
    return dt.datetime.now(_tzinfo())


def _clock(t: dt.datetime) -> str:
    h = t.hour % 12 or 12
    return f"{'오전' if t.hour < 12 else '오후'} {h}시" + (f" {t.minute}분" if t.minute else "")


def _day(d: dt.date, year: bool = False) -> str:
    return (f"{d.year}년 " if year else "") + f"{d.month}월 {d.day}일 {WEEK[d.weekday()]}요일"


def now_line(t: dt.datetime | None = None) -> str:
    """모든 부서의 지시문에 붙이는 한 줄."""
    t = t or now()
    return f"오늘은 {_day(t.date(), True)}이고, 지금은 {_clock(t)}입니다 (한국 시간)."


# ── 날짜 ─────────────────────────────────────────────────
_REL = {"그저께": -2, "그제": -2, "어제": -1, "오늘": 0, "내일": 1, "모레": 2, "글피": 3}
_NAMED = {"크리스마스": (12, 25), "성탄절": (12, 25), "새해": (1, 1), "신정": (1, 1), "연말": (12, 31)}
_END = r"(?:\s*(?:이야|야|이지|지|이에요|예요|인가요|인가|이니|니|이었어|였어|이었지|였지|알려\s*줘|알려줘요|말해\s*줘|좀))*\s*[?.!~]*$"
_WHAT_DAY = r"(?:며칠|몇\s*일|무슨\s*요일|몇\s*월\s*며칠|날짜)"
_MD = r"(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일"


def _date_of(m_year, month, day, today: dt.date, future: bool) -> dt.date | None:
    try:
        d = dt.date(int(m_year) if m_year else today.year, int(month), int(day))
        if future and not m_year and d < today:
            d = d.replace(year=today.year + 1)
        return d
    except ValueError:
        return None


def _dates(q: str, t: dt.datetime) -> str | None:
    today = t.date()
    if re.fullmatch(r"(?:지금|현재)\s*(?:은\s*)?(?:몇\s*시|시간|시각)" + _END, q) or re.fullmatch(r"몇\s*시" + _END, q):
        return f"지금은 {_clock(t)}이에요."
    m = re.fullmatch("(" + "|".join(_REL) + r")\s*(?:은|는|이)?\s*" + _WHAT_DAY + _END, q)
    if m:
        d = today + dt.timedelta(days=_REL[m.group(1)])
        return f"{m.group(1)}{'는' if m.group(1)[-1] in '제레께피' else '은'} {_day(d)}이에요."
    m = re.fullmatch(r"(\d{1,4})\s*일\s*(뒤|후|전)\s*(?:은|는|이|가)?\s*" + _WHAT_DAY + _END, q)
    if m:
        d = today + dt.timedelta(days=int(m.group(1)) * (-1 if m.group(2) == "전" else 1))
        return f"오늘부터 {m.group(1)}일 {m.group(2)}은 {_day(d, d.year != today.year)}이에요."
    m = re.fullmatch(_MD + r"\s*(?:은|는|이)?\s*무슨\s*요일" + _END, q)
    if m:
        d = _date_of(*m.groups(), today, False)
        return f"{_day(d, d.year != today.year)}이에요." if d else None
    m = re.fullmatch(r"(?:" + _MD + "|(" + "|".join(_NAMED) + r"))\s*까지\s*(?:얼마나|며칠|몇\s*일)\s*(?:이나\s*)?남았(?:어|지|나|니|어요|나요|을까)?\s*[?.!~]*", q)
    if m:
        d = _date_of(None, *_NAMED[m.group(4)], today, True) if m.group(4) else _date_of(*m.groups()[:3], today, True)
        if not d:
            return None
        n = (d - today).days
        if n < 0:
            return f"{_day(d, True)}은 {-n}일 전에 지났어요."
        return f"{_day(d, d.year != today.year)}까지 {n}일 남았어요." if n else "바로 오늘이에요."
    return None


# ── 계산 ─────────────────────────────────────────────────
_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.Pow: operator.pow,
        ast.Mod: operator.mod, ast.FloorDiv: operator.floordiv}
_WORDS = ((r"곱하기", "*"), (r"나누기", "/"), (r"더하기", "+"), (r"빼기", "-"), (r"[×✕]", "*"), (r"÷", "/"), (r"−", "-"), (r"\^", "**"))
_CALC_END = re.compile(r"\s*(?:=|은|는|이|가|을|를)?\s*(?:얼마|몇|계산|답)?\s*(?:이야|야|이지|지|이에요|예요|에요|인가요|해\s*줘|해줘요|알려\s*줘)?\s*[?.!~]*$")


class _TooBig(ValueError):
    pass


def _value(node) -> Fraction:
    if isinstance(node, ast.Expression):
        return _value(node.body)
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        return Fraction(str(node.value))      # 0.1 + 0.2 = 0.3
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        v = _value(node.operand)
        return -v if isinstance(node.op, ast.USub) else v
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        a, b = _value(node.left), _value(node.right)
        if isinstance(node.op, ast.Pow) and (b.denominator != 1 or abs(b) > 64 or abs(a) > 10**6):
            raise _TooBig
        v = Fraction(_OPS[type(node.op)](a, b))
        if abs(v) > 10**30:
            raise _TooBig
        return v
    raise ValueError("숫자와 사칙연산만")


def _number(v: Fraction) -> str:
    if v.denominator == 1:
        return f"{v.numerator:,}"
    text = f"{float(v):,.6f}".rstrip("0").rstrip(".")
    return text if Fraction(text.replace(",", "")) == v else "약 " + f"{float(v):,.4f}".rstrip("0").rstrip(".")


def _ye(number: str) -> str:
    """2·4·5·9로 끝나면 '예요' (이예요/사예요), 나머지는 '이에요'."""
    return "예요." if number[-1] in "2459" else "이에요."


def _calc(q: str) -> str | None:
    m = re.fullmatch(r"([\d,.]+)\s*의\s*([\d.]+)\s*(?:%|퍼센트|프로)" + _CALC_END.pattern, q)
    if m:
        expr = f"{m.group(1)}*{m.group(2)}/100"
    elif m := re.fullmatch(r"([\d,.]+)\s*의\s*(\d+)\s*제곱" + _CALC_END.pattern, q):
        expr = f"{m.group(1)}**{m.group(2)}"
    else:
        expr = q
        for pat, op in _WORDS:
            expr = re.sub(pat, op, expr)
        expr = _CALC_END.sub("", expr)
    shown = expr
    expr = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", expr).strip()
    if len(expr) > 80 or not re.fullmatch(r"[\d\s.+\-*/%()]+", expr) or not re.search(r"\d\s*\)*\s*[+\-*/%]", expr):
        return None
    # 날짜·전화번호 모양(2026-12-16, 010-1234-5678)과 앞에 0이 붙은 수는 계산이 아니다
    if re.fullmatch(r"\d+(?:-\d+){2,}", expr) or re.search(r"(?<![\d.])0\d", expr):
        return None
    try:
        v = _value(ast.parse(expr, mode="eval"))
    except ZeroDivisionError:
        return "0으로 나눌 수 없어요."
    except (ValueError, SyntaxError, OverflowError, RecursionError, MemoryError):
        return None
    if re.search(r"의\s*[\d.]+\s*(?:%|퍼센트|프로)|제곱", q):
        return _number(v) + _ye(_number(v))
    shown = re.sub(r"\s*(\*\*|[*/+\-%])\s*", r" \1 ", shown.strip()).replace("**", "^").replace("*", "×").replace("/", "÷")
    return f"{shown.strip()} = {_number(v)}{_ye(_number(v))}"


def is_calc(query: str) -> bool:
    return _calc((query or "").strip()) is not None


def answer(query: str, t: dt.datetime | None = None) -> str | None:
    q = (query or "").strip()
    if not q or len(q) > 100:
        return None
    return _dates(q, t or now()) or _calc(q)
