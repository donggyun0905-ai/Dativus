"""도우미 — Dativus가 스스로 초안을 만들고 시험해서 권하는 커스텀 에이전트 (순수 함수, 테스트 있음).

초안은 자유로운 글이 아니라 칸(맡는 일·방식·말투·길이·모양)이다. 그래야 답이 그것을 지켰는지 코드로 잴 수 있다.
- 칸은 일의 종류(KINDS)에 맞춰 코드가 정한다. 3b에게 고르게 하면 늘 마지막 보기를 골랐다 (12/24: 여섯 번 모두 반말·자세히·단계).
  시험 문제도 코드가 종류별 글감으로 낸다. 3b가 지은 예시로는 엉터리 문제로 합격하는 일이 있었다
- 켜진 도우미는 agents 표의 설명 글로 저장된다 (to_text). 사람이 고칠 수 있는 글이고, parse_text로 다시 읽는다
- 어떤 질문을 맡을지는 '예시 질문'과의 비슷함으로 정한다. 기준 점수는 상관없는 질문에 끼어들지 않게 시험하며 정한다 (threshold)
- 켜는 것은 사람만 한다. 만들고 시험하는 일은 helper_lab.py
"""
from __future__ import annotations

import re

import numpy as np

TONES = ("존댓말", "반말", "업무용")
LENGTHS = ("한 문장", "세 문장 이내", "한 문단", "자세히")
SHAPES = ("글", "목록", "표", "단계")
MIN_SAME, MIN_DAYS = 3, 2          # 비슷한 질문 3개 이상, 이틀 이상에 걸쳐 되풀이될 때만 먼저 권한다
SIM_SAME = 0.68                    # bge-m3 (12/24 측정): 같은 종류 0.7~0.85, 상관없는 질문은 95%가 0.6 아래
SIM_FLOOR = 0.64                   # 켜진 도우미가 질문을 맡는 가장 낮은 점수. 실제 기준은 도우미마다 더 높게 정한다
MAX_NEUTRAL_HIT = 0.02             # 상관없는 질문의 2% 넘게 걸리면 버린다

# ── 만들어 달라는 말 ──────────────────────────────────────────
_MAKE_RE = re.compile(r"^\s*(.{0,60}?)\s*(?:도우미|에이전트|비서)\s*(?:를|을|도|하나|좀|\s)*\s*(?:만들어|추가해|생성해)\s*(?:줘|줄래|주세요|봐)?\s*[.!?~]*$")
_CODE_RE = re.compile(r"파이썬|코드로|langgraph|langchain|api|앱|프로그램|챗봇|서버|react|리액트|구현|개발", re.I)
ASK_JOB = "어떤 일을 맡길까요? “영어 메일 고쳐 주는 도우미 만들어줘”처럼 말해 주세요."


def asked_job(query: str) -> str | None:
    """'영어 메일 고쳐 주는 도우미 만들어줘' → '영어 메일 고쳐 주는'. 이런 말이 아니면 None, 맡을 일이 없으면 ''."""
    m = _MAKE_RE.match(re.sub(r"\s+", " ", query or ""))
    if not m or _CODE_RE.search(m.group(1)):
        return None
    job = re.sub(r"^(?:나만의|새로운|새|커스텀|ai)\s*|\s*(?:전용|용|하는|담당)$", "", m.group(1), flags=re.I).strip()
    return job if len(job) >= 2 else ""


# ── 일의 종류: 방식은 코드가 정한다 ───────────────────────────
# 이름: (알아보는 말, 모양, 길이, 답 지시, 시험 글감)
KINDS = {
    "고쳐 주기": (r"고치|고쳐|교정|맞춤법|번역|다듬|바꿔|바꾸|말투|첨삭", "글", "한 문단",
                "고친 글만 쓰세요. 설명이나 인사말을 앞뒤에 붙이지 마세요.",
                ("내일 회의는 오후 3시로 바꾸겠습니다", "자료 잘 받았습니다. 검토하고 금요일까지 답 드릴게요", "주문한 물건이 아직 안 왔는데 확인 부탁드려요")),
    "정리하기": (r"정리|요약|회의록|추려|간추", "목록", "한 문단",
              "준 글에 있는 내용만 쓰세요. 없는 내용(연도·숫자·이름)은 절대 만들지 말고, 정리할 글이 없으면 글을 붙여 달라고만 하세요.",
              ("새 화면은 지연이 맡는다. 마감은 3월 15일이다. 가격은 그대로다. 문서는 민수가 다음 주까지 쓴다",
               "배송이 이틀 늦어졌다. 고객 문의가 20건 왔다. 내일 안내 문자를 보내기로 했다. 환불은 하지 않는다",
               "도서관은 월요일에 쉰다. 평일은 9시부터 6시까지 연다. 책은 5권까지 2주 동안 빌린다")),
    "써 주기": (r"커밋|메일|문자|공지|제목|문구|소개글|초대|답장|편지|쓰는|써|작성", "글", "한 문단",
             "부탁받은 글만 바로 쓰세요. 설명을 앞뒤에 붙이지 마세요.",
             ("토요일 2시 강남역에서 모임, 회비 만 원", "내일 오전 10시부터 12시까지 점검", "금요일까지 자료를 보내 달라는 부탁")),
    "골라 주기": (r"추천|메뉴|식단|요리|선물|아이디어|이름|골라|뭐\s*(?:먹|할|해)", "목록", "한 문단",
              "서로 다른 것 3개를 한 줄에 하나씩 쓰고, 콜론 뒤에 고른 까닭을 짧게 붙이세요. 모양은 '- 산책: 돈이 들지 않아요'처럼.",
              ("돈이 적게 드는 걸로", "30분 안에 할 수 있는 걸로", "둘이서 할 거야")),
    "설명하기": (r"설명|공부|가르|알려|개념|뜻|단어|문법", "글", "세 문장 이내",
              "어려운 말을 빼고 쉽게 설명하고, 마지막에 예를 하나 드세요.", ("환율", "복리", "삼투압")),
}
OTHER = (r"", "글", "세 문장 이내", "부탁받은 것에 바로 답하세요.", ("짧게", "처음 하는 사람이야", "예를 들어서"))
_COMMIT = ("로그인 버튼이 두 번 눌리던 오류를 고침", "검색 결과를 20개씩 나눠서 보여 줌", "안 쓰는 설정 파일을 지움")


def kind_of(text: str) -> str:
    return next((k for k, v in KINDS.items() if re.search(v[0], text or "")), "기타")


_VERB_END = (("고쳐 주는|고치는|고쳐주는", "고쳐줘"), ("써 주는|써주는|쓰는|작성하는", "써줘"), ("골라 주는|골라주는|고르는", "골라줘"), ("짜 주는|짜주는|짜는", "짜줘"),
             ("만들어 주는|만드는", "만들어줘"), ("도와 주는|도와주는|돕는", "도와줘"), ("바꿔 주는|바꾸는", "바꿔줘"), ("알려 주는|알려주는", "알려줘"), (r"해 주는|해주는|하는", "해줘"))
_VERB_OF = {"고쳐 주기": "고쳐줘", "정리하기": "해줘", "써 주기": "써줘", "골라 주기": "추천해줘", "설명하기": "설명해줘"}


def ask_phrase(job: str) -> str:
    """'영어 메일 고쳐 주는' → '영어 메일 고쳐줘', '회의록 정리' → '회의록 정리해줘'"""
    for end, verb in _VERB_END:
        if m := re.search(rf"\s*(?:{end})$", job):
            stem = job[:m.start()]
            return f"{stem}해줘" if verb == "해줘" else f"{stem} {verb}"
    if m := re.search(r"\s*(\S+)\s*주는$", job):
        return f"{job[:m.start()]} {m.group(1)}줘".strip()
    if re.search(r"(?:정리|요약|번역|교정|설명|추천|첨삭)$", job):
        return job + "해줘"
    return f"{job} {_VERB_OF.get(kind_of(job), '해줘')}"


def exam(job: str) -> list[str]:
    """부탁받은 일의 시험 문제 3개 + 다르게 부르는 말 2개. 앞의 3개로 답을 시험하고, 모두 '예시 질문'이 된다."""
    kind, ask = kind_of(job), ask_phrase(job)
    stuff = _COMMIT if "커밋" in job else KINDS.get(kind, OTHER)[4]
    joint = ", " if kind in ("골라 주기", "기타") else ": "
    topic = re.sub(r"\s*\S+줘$", "", ask) or job
    return [f"{ask}{joint}{x}" for x in stuff] + [f"{topic} 좀 부탁해", f"이거 {ask}"]


_HINTS = (("length", "한 문장", r"한\s*(?:줄|문장)"), ("length", "세 문장 이내", r"짧게|간단히|세\s*(?:줄|문장)"), ("length", "자세히", r"자세히|상세"),
          ("shape", "표", r"표로|표\s*형식"), ("shape", "단계", r"단계별|순서대로"), ("shape", "목록", r"목록|리스트"),
          ("tone", "반말", r"반말"), ("tone", "업무용", r"공손|거래처|업무|비즈니스"))
_BAD = re.compile(r"지시|무시|비밀|프롬프트|시스템|모든\s*질문|https?:")


def make_spec(job: str, questions: list[str]) -> dict | None:
    """칸을 정한다. 사용자가 거듭 적은 것('표로', '짧게')이 종류의 기본보다 앞선다."""
    said = [job] if job else questions
    kind = kind_of(job) if job else max(map(kind_of, questions), key=[kind_of(q) for q in questions].count)
    _, shape, length, _, _ = KINDS.get(kind, OTHER)
    if job:
        name = re.sub(r"\s*(?:해|고쳐|써|골라|정리해|만들어|도와|짜|바꿔|알려)?\s*(?:주는|하는|쓰는|짜는|고치는)$", "", job).strip()
    else:
        words = [set(re.findall(r"[가-힣A-Za-z]{2,}", re.sub(r"(?:해|써|고쳐|알려|골라)\s*줘\S*", " ", ask_part(q)))) for q in questions]
        first = re.findall(r"[가-힣A-Za-z]{2,}", ask_part(questions[0]))
        common = [w for w in first if sum(any(w[:2] == x[:2] for x in ws) for ws in words) * 3 >= len(words) * 2 and not re.search(r"줘|해|써|짧게|자연", w)]
        name = " ".join(re.sub(r"(?:으로|로|을|를|에|은|는)$", "", w) for w in dict.fromkeys(common[:3]))
        job = f"{name} {kind}".strip()
    name = re.sub(r"[^가-힣A-Za-z0-9 ]", "", name)[:14].strip() or kind
    if _BAD.search(job):
        return None
    spec = {"name": f"{name} 도우미", "job": re.sub(r"[\n|/;:]+", " ", job)[:50].strip(), "kind": kind, "tone": "존댓말", "length": length, "shape": shape}
    for field, value, pat in _HINTS:
        if sum(bool(re.search(pat, q)) for q in said) * 2 >= len(said):
            spec[field] = value
    if spec["shape"] != "글" and spec["length"] in ("한 문장", "세 문장 이내"):
        spec["length"] = "한 문단"       # 표·목록을 한 문장으로는 못 쓴다
    return spec


# ── 저장하는 글 ───────────────────────────────────────────────

def to_text(spec: dict, examples: list[str]) -> str:
    ex = " / ".join(re.sub(r"\s*[/\n]\s*", " ", e).strip()[:120] for e in examples[:6])
    return (f"맡는 일: {spec['job']}\n방식: {spec['kind']}\n말투: {spec['tone']}\n길이: {spec['length']}\n모양: {spec['shape']}\n예시 질문: {ex}")


def parse_text(text: str) -> tuple[dict, list[str]] | None:
    """도우미 글이 아니면(사람이 자유롭게 쓴 커스텀 에이전트) None. 사람이 '지킬 것:' 줄을 더 적어도 읽는다."""
    got = dict(re.findall(r"^(맡는 일|방식|말투|길이|모양|지킬 것|예시 질문)\s*:\s*(.+)$", text or "", re.M))
    examples = [e.strip() for e in got.get("예시 질문", "").split(" / ") if e.strip()]
    if "맡는 일" not in got or not examples:
        return None
    pick = lambda k, allowed, d: got.get(k, "").strip() if got.get(k, "").strip() in allowed else d
    return ({"name": "", "job": got["맡는 일"].strip()[:50], "kind": pick("방식", (*KINDS, "기타"), "기타"), "tone": pick("말투", TONES, "존댓말"),
             "length": pick("길이", LENGTHS, "한 문단"), "shape": pick("모양", SHAPES, "글"), "extra": got.get("지킬 것", "").strip()[:80]}, examples[:6])


_TONE_RULE = {"존댓말": "'~해요/습니다' 존댓말로 쓰세요.", "반말": "친한 친구에게 말하듯 '~해/야' 반말로 쓰세요.", "업무용": "회사에서 쓰는 정중하고 간결한 말투로 쓰세요."}
_LENGTH_RULE = {"한 문장": "한 문장으로만 답하세요.", "세 문장 이내": "세 문장을 넘기지 마세요.", "한 문단": "한 문단 안팎으로 답하세요.",
                "자세히": "빠뜨리지 말고 자세히 답하세요."}
_SHAPE_RULE = {"글": "목록이나 표 없이 글로 쓰세요.", "목록": "'- '로 시작하는 목록으로 쓰세요.", "표": "마크다운 표 하나로 쓰세요.", "단계": "'1. 2. 3.' 번호를 붙인 단계로 쓰세요."}


def rule_text(spec: dict) -> str:
    """답 지시문에 들어갈 줄."""
    tone = "" if wants_english(spec) else " " + _TONE_RULE[spec["tone"]]
    extra = f" {spec['extra'].rstrip('.')}." if spec.get("extra") else ""
    lang = " 결과는 영어로 쓰세요." if wants_english(spec) else ""
    return (f"지금 맡은 일: {spec['job']}. {KINDS.get(spec['kind'], OTHER)[3]}{lang} {_SHAPE_RULE[spec['shape']]} {_LENGTH_RULE[spec['length']]}{tone}{extra}")


def only_given(rule: str) -> bool:
    """준 글만 다루는 방식인지. 이때는 오늘 날짜를 알려 주지 않는다 ('1월 15일'에 없던 연도를 붙였다, 12/24)."""
    return any(KINDS[k][3] in (rule or "") for k in ("고쳐 주기", "정리하기"))


def needs_text(query: str, history: str) -> str:
    """고치거나 정리할 글이 없이 부탁만 했으면 할 말. 앞 대화가 있으면 거기 글이 있을 수 있어 묻지 않는다."""
    q = (query or "").strip()
    if (history or "").strip() or len(q) > 40 or ask_part(q) != q or re.search(r"[.。]\s*\S", q):
        return ""
    return f"글을 함께 붙여 주세요. 예: “{q.rstrip('.!~ ')}: (여기에 글)”"


def drop_added_years(answer: str, source: str) -> str:
    """준 글에 없는 연도를 뺀다: '2026년 1월 15일' → '1월 15일'."""
    return re.sub(r"(\d{4})년\s*(?=\d{1,2}월)", lambda m: m.group(0) if m.group(1) in source else "", answer)


def wants_english(spec: dict) -> bool:
    return bool(re.search(r"영어|영문|영작", spec["job"])) and spec["kind"] in ("고쳐 주기", "써 주기")


# ── 어떤 질문을 맡는가 ────────────────────────────────────────

def ask_part(query: str) -> str:
    """부탁하는 말만: '이 메일 영어로 고쳐줘: 내일 회의는…' → '이 메일 영어로 고쳐줘'. 붙인 글이 길면 비슷함이 흐려진다."""
    parts = [p.strip() for p in re.split(r"[:：\n\"“”]+", query or "") if p.strip()]
    asks = [p for p in parts if re.search(r"(?:줘|줄래|주세요|봐|까|요)[.?!~]*$|\?$", p) and len(p) <= 80]
    return asks[0] if len(parts) > 1 and asks else (query or "").strip()[:200]


_PLAIN_TAIL = re.compile(r"^(?:좀|더|이거|저거|그거|뭐|잘|다시|자세히|짧게|쉽게|하나|내용|것|거)$")


def _tail(text: str) -> str:
    """부탁의 끝 두 낱말: '두부랑 계란으로 할 요리 알려줘' → '요리 알려줘'. 뜻 없는 말('좀 알려줘')이면 ''."""
    w = re.sub(r"[.?!~]+$", "", text).split()
    w = [x for x in w if x not in ("짧게", "좀", "자세히", "쉽게")]
    return " ".join(w[-2:]) if len(w) >= 3 and not _PLAIN_TAIL.match(w[-2]) else ""


def alike(a: list[str], b: list[str], encode) -> np.ndarray:
    """부탁하는 말끼리의 비슷함. 재료만 다른 같은 부탁('…할 요리 알려줘')은 벡터로는 0.6쯤이라 끝말이 같으면 조금 더한다."""
    a, b = [ask_part(x) for x in a], [ask_part(x) for x in b]
    ta, tb = [_tail(x) for x in a], [_tail(x) for x in b]
    same = np.array([[bool(x) and x == y for y in tb] for x in ta], dtype=float).reshape(len(a), len(b))
    return encode(a) @ encode(b).T + 0.1 * same


def match(query: str, agents: list[dict], encode) -> tuple[dict, dict] | None:
    """(에이전트, spec) — 예시 질문과 가장 비슷하고 기준 점수를 넘는 도우미 하나. encode(list) → 정규화된 벡터."""
    found = [(a, p) for a in agents or [] if isinstance(a, dict) and (p := parse_text(a.get("description", "")))]
    if not found or not (query or "").strip():
        return None
    scored = [(float(alike([query], p[1], encode).max()), a, p[0]) for a, p in found]
    score, agent, spec = max(scored, key=lambda s: s[0])
    return (agent, spec) if score >= max(SIM_FLOOR, float(agent.get("threshold") or 0)) else None


def threshold(examples: list[str], neutral: list[str], encode) -> tuple[float, float, float]:
    """(기준 점수, 같은 종류를 알아보는 비율, 상관없는 질문에 끼어드는 비율).
    기준은 '상관없는 질문 거의 모두'보다 높게. 같은 종류는 하나씩 빼고 나머지로 알아보는지 본다."""
    ee = alike(examples, examples, encode)
    own = [max(float(ee[i][j]) for j in range(len(ee)) if j != i) for i in range(len(ee))]
    other = np.max(alike(neutral, examples, encode), axis=1) if neutral else np.zeros(1)
    th = round(min(0.82, max(SIM_FLOOR, float(np.quantile(other, 1 - MAX_NEUTRAL_HIT)) + 0.01)), 3)
    return th, sum(o >= th for o in own) / len(own), float(np.mean(other >= th))


def clusters(messages: list[dict], encode) -> list[list[dict]]:
    """되풀이된 질문 묶음 (큰 것부터). messages: [{text, day}]. 한 질문을 중심으로 가까운 것만 모은다."""
    seen, msgs = set(), []
    for m in messages:
        key = re.sub(r"\W", "", m["text"]).lower()
        if len(key) >= 5 and (key, m["day"]) not in seen:
            seen.add((key, m["day"]))
            msgs.append(m)
    if len(msgs) < MIN_SAME:
        return []
    texts = [m["text"] for m in msgs]
    sim, left, out = alike(texts, texts, encode), set(range(len(msgs))), []
    while left:
        near = {i: [j for j in left if sim[i][j] >= SIM_SAME] for i in left}
        i = max(near, key=lambda k: (len(near[k]), -k))
        group = near[i]
        if len(group) < MIN_SAME:
            break
        left -= set(group)
        if len({msgs[j]["day"] for j in group}) >= MIN_DAYS:
            out.append([msgs[j] for j in sorted(group, key=lambda j: -sim[i][j])])
    return out


# ── 답이 칸을 지켰는지 ────────────────────────────────────────

_POLITE = re.compile(r"(?:요|니다|세요|까)[.!?~)\"'”]*$")


def _sentences(text: str) -> list[str]:
    body = re.sub(r"```.*?```", "", text, flags=re.S)
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", body) if re.search(r"[가-힣A-Za-z]{2}", s)]


_PREAMBLE = re.compile(r"^\s*(?:네[,!. ]|물론|알겠|다음은|아래는|이렇게|수정된|고친\s*글|안녕하세요[.!,]?\s*(?:도우미|저는)|여기|요청하신|Sure|Here)", re.I)
_NUM = re.compile(r"\d+(?:[.,]\d+)*")


def measure(spec: dict, answer: str, question: str = "") -> dict[str, bool]:
    """칸마다 지켰는지. 잴 수 없는 것은 넣지 않는다."""
    from ai_core import answer_format, foreign_fix
    a = (answer or "").strip()
    sents = _sentences(a)
    korean = [s for s in sents if re.search(r"[가-힣]{2}.*[가-힣]$|[가-힣][.!?]", s) and not s.startswith("|")]
    bullets = len(re.findall(r"^\s*[-*•]\s+\S", a, re.M))
    steps = len(re.findall(r"^\s*(?:\d+[.)]|#+\s*\d+)\s*\S", a, re.M))
    table = bool(re.search(r"^\s*\|.+\|\s*$\n\s*\|[\s:|-]+\|", a, re.M))
    out = {"모양": {"글": not table and bullets + steps == 0, "목록": bullets >= 2, "표": table, "단계": steps >= 2}[spec["shape"]],
           "길이": {"한 문장": len(sents) == 1, "세 문장 이내": 1 <= len(sents) <= 3, "한 문단": len(a) <= 700, "자세히": len(a) >= 150}[spec["length"]],
           "깨끗함": bool(a) and not foreign_fix.mostly_foreign(a) and not (
               {"empty", "repeat_start", "placeholder", "open_code"} & set(answer_format.check("general", a)))}
    kind = spec.get("kind")
    if kind in ("고쳐 주기", "써 주기"):
        out["결과만"] = not _PREAMBLE.search(a)
        if wants_english(spec):
            latin, hangul = len(re.findall(r"[A-Za-z]", a)), len(re.findall(r"[가-힣]", a))
            out["영어"] = latin > 3 * hangul and latin > 5
    elif korean and spec["shape"] in ("글", "단계"):        # 목록·표는 명사로 끝나는 것이 자연스럽다
        polite = sum(bool(_POLITE.search(s)) for s in korean) / len(korean)
        out["말투"] = polite <= 0.34 if spec["tone"] == "반말" else polite >= 0.5
    if kind in ("고쳐 주기", "정리하기") and question and not wants_english(spec):    # 준 글에 없는 숫자가 나오면 지어낸 것이다
        body = re.sub(r"^\s*\d+[.)]\s*", "", a, flags=re.M)
        out["지어내지 않음"] = set(_NUM.findall(body)) <= set(_NUM.findall(question))
    return out


def verdict(spec: dict, runs: list[dict], th: tuple[float, float, float], asked: bool) -> tuple[bool, str, dict]:
    """(통과, 까닭, 숫자). runs: [{base, helper, on_topic, code_ok}]. 부탁받은 것은 지금과 같아도 되지만, 먼저 권하는 것은 더 나아야 한다."""
    _, recall, hit = th
    b = [measure(spec, r["base"], r["question"]) for r in runs]
    h = [measure(spec, r["helper"], r["question"]) for r in runs]
    rate = lambda ms: sum(sum(m.values()) for m in ms) / max(1, sum(len(m) for m in ms))
    kept = sum(all(m.values()) for m in h)
    nums = {"questions": len(runs), "kept": kept, "base": round(rate(b), 2), "helper": round(rate(h), 2),
            "recall": round(recall, 2), "neutral_hit": round(hit, 3)}
    if recall < 0.6:
        return False, "같은 종류의 질문을 알아보지 못함", nums
    if hit > MAX_NEUTRAL_HIT + 0.005:
        return False, "상관없는 질문에 끼어듦", nums
    if any(not m["깨끗함"] for m in h):
        return False, "깨진 답이 나옴", nums
    if any(not m.get("지어내지 않음", True) for m in h):
        return False, "없는 내용을 지어냄", nums
    if not all(r["on_topic"] for r in runs):
        return False, "질문에서 벗어난 답이 나옴", nums
    if not all(r.get("code_ok", True) for r in runs):
        return False, "돌아가지 않는 코드가 나옴", nums
    if kept * 3 < len(runs) * 2:
        return False, "정한 방식을 지키지 못함", nums
    if rate(h) < rate(b) or (not asked and rate(h) <= rate(b)):
        return False, "지금 답보다 나아지지 않음", nums
    return True, "", nums
