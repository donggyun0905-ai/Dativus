"""SQL 조립 — 모델은 "무엇을 무엇별로"의 빈칸만 고르고, SQL은 코드가 표의 관계를 따라 만든다 (순수 함수).

12/24: 3b에게 SQL을 통째로 쓰게 하면 24문제 중 7개만 맞았다. 필요 없는 표까지 모두 조인하고, 말하지 않은 조건을 지어냈다.
여기서는 조인 길·중복·기간·상위 N·"없는 것도 0으로"를 코드가 정한다. 모델이 고르는 이름은 있는 표와 칸 가운데서만 나온다(스키마 enum).
표현하지 못하는 부탁이면 None을 돌려주고, 부르는 쪽이 예전처럼 모델에게 쓰게 한다.
"""
from __future__ import annotations

import re
from typing import NamedTuple

from ai_core import erd, sql_label

NONE = "없음"
_TIME = re.compile(r"TIMESTAMP|DATE")
_NUM = re.compile(r"(?:BIG|SMALL|TINY)?INT|DEC|NUM|FLOAT|DOUBLE|REAL|SERIAL")


class Db(NamedTuple):
    cols: dict[str, dict[str, str]]          # 표 → {칸: 타입}
    keys: dict[str, str]                     # 표 → 기본 키
    links: dict[tuple[str, str], str]        # (자식 표, 칸) → 부모 표
    notes: dict[tuple[str, str], str] = {}   # (표, 칸) → 설명·정해진 값 (HOLD / SOLD)
    labels: dict[str, str] = {}              # ERD에 적힌 우리말 이름(붙여 씀) → 표
    tags: dict[str, list[tuple[str, str]]] = {}      # 우리말 이름 → [(표, 칸)]

    def up(self, table: str) -> list[tuple[str, str]]:
        """이 표가 가리키는 [(칸, 부모)]"""
        return [(c, p) for (t, c), p in self.links.items() if t == table]


def read(ddl: str) -> Db | None:
    e = erd.parse_ddl(ddl)
    cols = {t["name"]: {c["name"]: (c.get("type") or "").upper() for c in t["columns"]} for t in e["tables"]}
    pks = {t["name"]: [c["name"] for c in t["columns"] if c.get("pk")] for t in e["tables"]}
    keys = {t: ks[0] if len(ks) == 1 else "id" if "id" in cols[t] else "" for t, ks in pks.items()}      # 여러 칸을 묶은 키는 한 줄을 가리키는 칸이 없다
    links = {(r["from"], r["column"]): r["to"] for r in e["relations"] if r["to"] in cols and r["from"] != r["to"]}
    for t in cols:                           # start_station_id → stations 처럼 앞에 말이 붙은 것
        for c in cols[t]:
            if c.endswith("_id") and (t, c) not in links and (to := next((p for p in cols if p != t and re.search(rf"(?:^|_){re.escape(erd._singular(p))}_id$", c)), "")):
                links[(t, c)] = to
    links = {k: p for k, p in links.items() if keys[p]}
    notes = {(t["name"], c["name"]): f"{c.get('note', '')} {c.get('type', '') if (c.get('type') or '').startswith('ENUM') else ''}" for t in e["tables"] for c in t["columns"]}
    return Db(cols, keys, links, notes, *sql_label.labels(ddl, e)) if cols and any(keys.values()) else None


# 흔한 낱말은 모델에게 묻지 않고 표 이름과 맞춘다. 표 이름의 마지막 낱말만 본다 (member_device는 회원이 아니다)
_WORD = {"회원": "member user customer", "사용자": "user member", "이용자": "user member", "고객": "customer client user member", "손님": "customer client guest user member", "학생": "student", "선생님": "teacher", "교사": "teacher", "교수": "professor instructor", "강사": "instructor teacher",
         "환자": "patient", "의사": "doctor", "직원": "employee staff", "사원": "employee", "상품": "product item goods", "제품": "product", "주문": "order", "결제": "payment", "리뷰": "review", "댓글": "comment", "게시글": "post article", "글": "post article", "좋아요": "like",
         "가게": "store shop restaurant", "매장": "store shop", "식당": "restaurant", "지점": "branch store", "창고": "warehouse", "노선": "route line", "열차": "train", "기차": "train", "역": "station", "대여소": "station", "정류장": "stop station", "자전거": "bike bicycle", "차량": "vehicle car", "대여": "rental loan",
         "예약": "reservation booking appointment", "예매": "booking reservation ticket", "티켓": "ticket", "영화": "movie film", "극장": "theater cinema", "책": "book", "도서": "book", "저자": "author", "작가": "author", "과목": "subject course", "강의": "course lecture", "수강": "enrollment", "부서": "department", "팀": "team",
         "카테고리": "category", "분류": "category", "배달": "delivery", "라이더": "rider", "호텔": "hotel", "객실": "room", "방": "room", "쿠폰": "coupon", "회사": "company", "프로젝트": "project", "취소": "cancellation refund", "환불": "refund", "대기": "waitlist",
         "후기": "review", "수강생": "student", "구매자": "user member customer", "가입자": "user member", "신청": "enrollment application", "구매": "order purchase", "수업": "lesson class", "강좌": "course", "음식점": "restaurant store", "기사": "driver rider", "질문": "question", "답변": "answer", "문의": "inquiry ticket", "방문": "visit",
         "메시지": "message", "세션": "session", "접속": "session login", "광고": "ad campaign", "캠페인": "campaign", "클릭": "click", "노출": "impression", "재고": "inventory stock", "배송": "shipment delivery", "이벤트": "event", "로그": "log", "지원자": "applicant candidate", "계좌": "account", "거래": "transaction trade"}
# 상태를 말하는 낱말 → 상태 칸의 값
_STATE = {"확정": r"CONFIRM", "취소": r"CANCEL", "완료": r"COMPLET|DONE|FINISH", "승인": r"APPROV", "실패": r"FAIL", "만료": r"EXPIR", "환불": r"REFUND", "대기": r"PENDING|WAIT", "배송": r"SHIP|DELIVER", "반납": r"RETURN", "거절": r"REJECT|DENI", "판매": r"SOLD"}


def known(word: str, db: Db) -> str:
    """이 낱말이 가리키는 표. 딱 하나로 정해질 때만. ERD에 적힌 이름이 먼저다"""
    if word in db.labels:
        return db.labels[word]
    for en in _WORD.get(word, "").split():
        hit = [t for t in db.cols if re.fullmatch(rf"(?:tbl_|t_)?{en}", erd._singular(erd.snake(t)))]
        if len(hit) == 1:
            return hit[0]
    return ""


def mentioned(q: str, db: Db) -> list[str]:
    """부탁에 나온 낱말 가운데 표가 하나로 정해지는 것들 (나온 순서대로)."""
    out = []
    for token in re.findall(r"[가-힣]+", q.split("\n테이블")[0]):
        word = next((w for w in sorted({*_WORD, *db.labels}, key=len, reverse=True) if token.startswith(w)), "")
        if word and (t := known(word, db)):
            out.append(t)
    return list(dict.fromkeys(out))


def focus(q: str, db: Db) -> Db:
    """표가 많으면 부탁과 관계있는 것만 남긴다: 나온 표, 그 사이의 길, 바로 옆 표. 모델이 덜 헷갈리고 몇 배 빠르다."""
    seeds = mentioned(q, db)
    if len(db.cols) <= 12 or not seeds:
        return db
    keep = set(seeds)
    for a in seeds:
        for b in seeds:
            keep |= {s[1] for s in _path(db, a, b, True) or _path(db, a, b) or []}
    if len(keep) < 6:
        keep |= {t for (t, _), p in db.links.items() if p in seeds} | {p for (t, _), p in db.links.items() if t in seeds}
    said = q.split("\n테이블")[0].lower()
    keep |= {t for t in db.cols if re.search(rf"\b{re.escape(t.lower())}\b", said, re.A)}
    return Db({t: c for t, c in db.cols.items() if t in keep}, {t: k for t, k in db.keys.items() if t in keep}, {k: p for k, p in db.links.items() if k[0] in keep and p in keep}, {k: n for k, n in db.notes.items() if k[0] in keep}, {x: t for x, t in db.labels.items() if t in keep}, {x: l for x, ts in db.tags.items() if (l := [k for k in ts if k[0] in keep])})


def states(q: str) -> list[tuple[str, str]]:
    """"확정된 예약" → [(확정, CONFIRM)]"""
    return [(w, pat) for w, pat in _STATE.items() if re.search(rf"{w}(?:된|한|\s*상태|인)\s", q.split("\n테이블")[0])]


# ── 무엇을 부탁했나 (코드가 정하는 것) ───────────────────────

def intent(q: str) -> str:
    q = q.split("\n테이블")[0]
    zero = r"없는\s*\S+\s*(?:도|까지)|0(?:건|회|번|명)?\s*(?:으로|이라도)"
    if re.search(r"(?:별|마다)\s*(?:로\s*)?(?:가장\s*)?(?:마지막|최근|최신|가장\s*최근|처음|첫)", q) and re.search(r"(?:1|한)\s*(?:건|개|번)|하나|만\s*(?:뽑|골)", q):
        return "latest"
    if not re.search(zero, q) and re.search(r"한\s*번도|아무\s*\S+도|(?:기록|내역|댓글|리뷰|주문|결제|예약|신고|\S+)[이가]\s*(?:하나도\s*)?없는\s*\S+[을를]?\s*(?:찾|뽑|목록|구)|\S+\s*(?:하지|쓰지|사지|듣지|타지)\s*않은\s*(?:회원|사용자|학생|환자|고객|사람|\S+)[을를]?\s*(?:찾|뽑)", q) and not re.search(r"아직", q):
        return "missing"
    if re.search(r"횟수|건수|개수|편수|인원|매출|금액|수량|합계|총|평균|최고|최대|최소|가장\s*(?:높|낮|많|적|큰|작)|몇\s*(?:건|개|명|번)|(?:\S+)\s*수(?:를|와|랑|\s)|비율|\d+\s*(?:개|건|번|회|명|과목)\s*(?:이상|초과|이하|미만)", q):
        return "aggregate"
    return "list"


def _limit(q: str) -> int:
    q = q.split("\n테이블")[0]
    m = re.search(r"(?:상위|top|(?:가장\s*)?(?:많|높|큰|적|낮)\S*(?:\s*\S+){0,3}?)\s*(\d{1,3})\s*(?:명|개|건|곳|편|위|등)", q, re.I)
    if m and not re.match(r"\s*(?:이상|초과|이하|미만)", q[m.end():]):
        return int(m.group(1))
    return 1 if re.search(r"가장\s*(?:많|적)\S*\s*(?:\S+\s*){0,2}(?:한\s*명|하나)", q) else 0


def _having(q: str) -> tuple[str, int] | None:
    m = re.search(r"(\d+)\s*(?:개|건|번|회|명|과목|편|원)?\s*(이상|초과|이하|미만)", q.split("\n테이블")[0])
    return ({"이상": ">=", "초과": ">", "이하": "<=", "미만": "<"}[m.group(2)], int(m.group(1))) if m else None


_WORDS = (("평균", r"평균"), ("최대", r"최고|최대|가장\s*(?:높|큰|비싼|긴)"), ("최소", r"최저|최소|가장\s*(?:낮|작|싼|짧)"),
          ("합계", r"합계|총액|금액|매출|수량|총\s*\S*(?:비|료|요금|금|시간|점수)|\S+(?:비|료|요금)\s*(?:합|총)|비용"), ("개수", r"횟수|건수|개수|편수|명수|인원|빈도|몇\s*(?:건|개|명|번|편)|(?:^|\s|\S)수$"))
_PERIOD = r"(?:\d{4}\s*년\s*)?\d{1,2}\s*월(?:에|의)?|(?:최근|지난)\s*\d+\s*일(?:간|동안)?|(?:이번|지난|저번)\s*(?:달|주|해)(?:에|의)?|이달(?:에|의)?|올해|작년|어제|오늘"


def _head(q: str) -> str:
    """부탁의 첫 문장에서 무엇별 뒤, "…를 구하는" 앞."""
    q = re.split(r"\n|[.?!](?:\s|$)", q.split("\n테이블")[0])[0]
    q = re.sub(r"^.*?(?:에서|으로)\s+(?=\S*(?:별|마다))", "", q)
    q = re.sub(r"\S*(?:없는|0(?:건|회|번|명)?으로)\s*\S*(?:\s*(?:도|까지|나오\S*))*", " ", q) if re.search(r"없는\s*\S+도", q) else q
    return re.sub(_PERIOD, " ", q)


def wanted(q: str) -> list[tuple[str, str]]:
    """부탁한 숫자들 [(말, 계산)]. "진료 건수와 처방 금액 합계" → [(진료 건수, 개수), (처방 금액 합계, 합계)]"""
    text = re.split(r"(?:별|마다)(?:로)?\s+", _head(q))[-1]
    if m := re.search(r"(\S+?)[이가은는을를]?\s*가장\s*(많|적|높|낮)\S*\s*\S+", text):
        if not re.search(r"가장\s*(?:높|낮)\S*\s*(?:점수|금액|가격|값|별점|\S+(?:비|료))", text):
            return [(f"{m.group(1)} 수", "개수")]
    if m := re.search(r"가장\s*많이\s*(\S+)", text):
        return [(f"{m.group(1)} 횟수", "개수")]
    if _having(q) and (m := re.search(r"(\S+?)[을를이가]?\s*\d+\s*(?:개|건|번|회|명|과목|편)?\s*(?:이상|초과|이하|미만)", text)):
        return [(f"{m.group(1)} 수", "개수")]
    text = re.split(r"\s\S+[이가]\s*(?:높|많|낮|적|큰)\S*\s*순|(?:많|높|적|낮|큰)은\s*순|\s상위\s|\s최근\s*날짜|(?:을|를)?\s*(?:함께\s*|같이\s*|각각\s*)?(?:구하|구해|뽑|계산|보여|알려|SQL|쿼리|sql)", text)[0]
    out = []
    for part in re.split(r"(?<=\S)(?:와|과|랑|이랑|하고|,|및|\s그리고)\s+", text):
        part = re.sub(r"[을를]$", "", part.strip())
        if part and (kind := next((k for k, pat in _WORDS if re.search(pat, part)), "")):
            out.append((" ".join(part.split())[-30:], kind))
    return list(dict.fromkeys(out))[:4]


def _by(q: str) -> str:
    """"" 나누지 않음 · day 날짜별 · any 무엇별"""
    head = _head(q)
    if re.search(r"(?:날짜|일자|일|월|달|요일|시간)\s*별|(?:매일|매월|날마다|달마다)", head):
        return "day"
    return "any" if re.search(r"\S(?:별|마다)(?:로)?(?:\s|$)|가장\s*(?:많|적)|상위\s*\d|\d+\s*(?:개|건|번|회|명|과목|편)?\s*(?:이상|초과|이하|미만)", head) else ""


# ── 모델이 고를 빈칸 ─────────────────────────────────────────

def _choice(options, more=()) -> dict:
    return {"type": "string", "enum": [*options, *more]}


def schema(db: Db, kind: str, query: str = "", skip: str = "") -> dict:
    """skip: '무엇별'에서 뺄 표 (한 번 골랐는데 말이 안 됐던 것)."""
    tables = list(db.cols)
    every = [f"{t}.{c}" for t in tables for c in db.cols[t]]
    numbers = [f"{t}.{c}" for t in tables for c, ty in db.cols[t].items() if _NUM.match(ty) and c != db.keys[t] and (t, c) not in db.links]
    times = [f"{t}.{c}" for t in tables for c, ty in db.cols[t].items() if _TIME.search(ty)]
    plain = [f"{t}.{c}" for t in tables for c in db.cols[t] if c != db.keys[t] and (t, c) not in db.links]
    filters = {"type": "array", "maxItems": 2, "items": {"type": "object", "required": ["칸", "비교", "값"], "properties": {"칸": _choice(every), "비교": _choice(["=", "!=", ">", ">=", "<", "<=", "비어 있음", "비어 있지 않음"]), "값": {"type": "string", "maxLength": 40}}}}
    p: dict[str, dict]
    if kind == "aggregate":
        by = _by(query)
        said = re.search(r"([가-힣]+?)(?:별|마다)(?:로)?(?:\s|$)", _head(query))
        fixed = known(said.group(1), db) if said and by == "any" else ""
        tally = any(fn == "개수" for _, fn in wanted(query))      # "가게별 평균 별점"을 별점별로 나누지 않게
        groups = _choice([fixed]) if fixed and fixed != skip else _choice(times if by == "day" and times else [*(t for t in tables if t != skip), *(c for c in plain if c not in times and (tally or c not in numbers))]) if by else _choice([NONE])
        def counted(phrase: str) -> list[str]:
            """"취소 건수"의 취소처럼 표가 정해지는 말이고, 나누는 표에서 내려갈 수 있을 때만 그 표로 정한다."""
            t = next(iter(mentioned(phrase, db)), "")
            return [t] if t and t != fixed and (not by or fixed and _path(db, fixed, t, True)) else tables
        p = {"무엇별": groups, **{f"{i}. {said}": _choice(counted(said) if fn == "개수" else numbers or tables) for i, (said, fn) in enumerate(wanted(query), 1)}}
        if re.search(r"곱하|×|\*", query.split("\n테이블")[0]):
            p["곱할칸"] = _choice(numbers, [NONE])
        p |= {"기간칸": _choice(times, [NONE]), "조건": filters}
    elif kind == "missing":
        two = mentioned(query, db)
        pair = two if len(two) == 2 else tables
        p = {"찾을것": _choice(pair), "없는것": _choice(pair), "기간칸": _choice(times, [NONE])}
    elif kind == "latest":
        p = {"무엇별": _choice(tables), "뽑을것": _choice(tables), "시각칸": _choice(times, [NONE])}
    else:
        p = {"뽑을것": _choice(tables), "한일이있는": _choice(tables, [NONE]), "기간칸": _choice(times, [NONE]), "조건": filters}
    return {"type": "object", "required": list(p), "properties": p}


_HOW = {
    "aggregate": """무엇별: '회원별'이면 회원 표, '상태별'이면 상태 칸. '가장 많이 산 회원'은 회원 표.
번호 붙은 것: 그 숫자를 셀 표(횟수·건수·수) 또는 더하거나 평균 낼 숫자 칸. 이용·대여 횟수는 대여 표, 결제 금액은 결제의 금액 칸처럼 그 일이 적힌 표를 고른다.
기간칸: 부탁에 기간이 있을 때만. 조건: 부탁에 적힌 값만. 없으면 빈 목록.
예) '의사별 상담 수와 상담료 합계' 표 doctors(id,name), consults(id,doctor_id,fee) → {"무엇별":"doctors","1. 상담 수":"consults","2. 상담료 합계":"consults.fee","기간칸":"없음","조건":[]}
예) '지역별 가게 수' 표 shops(id,name,area) → {"무엇별":"shops.area","1. 가게 수":"shops","기간칸":"없음","조건":[]}""",
    "missing": """찾을것: 결과로 나올 표. 없는것: 하나도 달려 있지 않은 쪽의 표.
예) '상담을 한 번도 안 받은 손님' 표 clients, consults → {"찾을것":"clients","없는것":"consults","기간칸":"없음"}""",
    "latest": """무엇별: '손님별'의 표. 뽑을것: 한 건만 뽑을 표. 시각칸: 최근을 정하는 칸.
예) '손님별 마지막 상담 1건' → {"무엇별":"clients","뽑을것":"consults","시각칸":"consults.started_at"}""",
    "list": """뽑을것: 결과 줄이 될 표. 한일이있는: '이번 달에 상담한 손님'처럼 다른 표에 기록이 있어야 하면 그 표, 아니면 없음.
기간칸: 부탁에 기간이 있을 때만. 조건: 부탁에 적힌 값이나 '비어 있음'만. 없으면 빈 목록.
예) '이번 달에 상담한 손님 이름' → {"뽑을것":"clients","한일이있는":"consults","기간칸":"consults.started_at","조건":[]}""",
}


def prompt(query: str, db: Db, kind: str, span) -> tuple[str, str]:
    tables = "\n".join(f"{t}({', '.join(c + (f' → {db.links[(t, c)]}' if (t, c) in db.links else '') for c in cs)})" for t, cs in db.cols.items())
    said = re.sub(r"CREATE\s+TABLE[\s\S]*?\)\s*;", " ", query, flags=re.I).split("\n테이블")[0].strip()
    return "부탁을 읽고 빈칸을 채운다. 부탁에 없는 것은 넣지 않는다.\n" + _HOW[kind], f"[표]\n{tables}\n[기간] {span[0] if span else '없음'}\n[부탁] {said}"


# ── 조립 ──────────────────────────────────────────────────────

def _path(db: Db, a: str, b: str, down_only: bool = False) -> list[tuple[str, str, str, bool]] | None:
    """a에서 b까지 가장 짧은 길 [(지금 표, 다음 표, 잇는 칸, 내려가나)]. 내려가면 줄이 늘어날 수 있다."""
    seen, todo = {a}, [(a, [])]
    while todo:
        here, way = todo.pop(0)
        if here == b:
            return way
        steps = [(p, c, False) for c, p in db.up(here) if not down_only] + [(t, c, True) for (t, c), p in db.links.items() if p == here]
        for to, c, down in sorted(steps, key=lambda s: not s[2]):
            if to not in seen:
                seen.add(to)
                todo.append((to, [*way, (here, to, c, down)]))
    return None


def _aliases(db: Db) -> dict[str, str]:
    out: dict[str, str] = {}
    for t in db.cols:
        words = [w for w in t.lower().split("_") if w]
        for n in range(1, 8):
            a = "".join(w[:n] for w in words) if len(words) > 1 else words[0][:n]
            if a not in out.values() and a not in ("as", "or", "on", "in", "is", "by", "to", "do", "at", "if", "no", "of", "end", "all", "and", "not", "for", "row", "set", "key"):
                out[t] = a
                break
        else:
            out[t] = f"t{len(out) + 1}"
    return out


_LABEL = re.compile(r"^(?:name|title|username|nickname|이름|제목)$|_(?:name|title)$", re.I)


class _Build:
    def __init__(self, db: Db, query: str, span):
        self.db, self.q, self.span = db, query.split("\n테이블")[0], span
        self.a = _aliases(db)
        self.unsaid: list[str] = []              # 부탁에는 있는데 SQL에 못 넣은 조건

    def col(self, ref: str) -> str:
        t, c = ref.split(".", 1)
        return f"{self.a[t]}.{c}"

    def key(self, t: str) -> str:
        if not self.db.keys[t]:
            raise ValueError(t)                # 한 줄을 가리킬 칸이 없는 표: 조립하지 않는다
        return f"{self.a[t]}.{self.db.keys[t]}"

    def show(self, t: str) -> list[str]:
        label = next((c for c in self.db.cols[t] if _LABEL.search(c)), "")
        return [self.key(t)] + ([f"{self.a[t]}.{label}"] if label else [])

    def join(self, step, left: bool) -> str:
        here, to, c, down = step
        on = f"{self.a[to]}.{c} = {self.key(here)}" if down else f"{self.key(to)} = {self.a[here]}.{c}"
        return f"{'LEFT JOIN' if left else 'JOIN'} {to} {self.a[to]} ON {on}"

    def wheres(self, plan: dict, target: str) -> list[tuple[str, str]] | None:
        """[(표, 조건)]. 부탁에 없는 값을 지어낸 조건은 버린다."""
        out = []
        empty = re.search(r"\b(\w+)(?:이|가|은|는)?\s*(?:비어|null)", self.q, re.I | re.A)
        named = [f"{t}.{c}" for t, cs in self.db.cols.items() for c in cs if empty and c == empty.group(1)]
        if len(named) == 1:                    # "ended_at이 비어 있으면"이라고 적었으면 모델에게 묻지 않는다
            out.append((named[0].split(".")[0], f"{self.col(named[0])} IS NULL"))
        for f in plan.get("조건") or []:
            t, c = f["칸"].split(".", 1)
            if f["비교"].startswith("비어"):
                if named:
                    continue
                if re.search(r"비어|아직|않은|안\s|안된|없", self.q):
                    want_null = f["비교"] == "비어 있음"
                    out.append((t, f"{self.col(f['칸'])} IS {'' if want_null else 'NOT '}NULL"))
                continue
            v = str(f["값"]).strip().strip("'\"")
            if not v or v.lower() not in self.q.lower() or c == self.db.keys[t] or _TIME.search(self.db.cols[t][c]):
                continue
            if self.span and v in self.span[0] or (h := _having(self.q)) and v == str(h[1]) or v == str(_limit(self.q)):
                continue
            number = bool(_NUM.match(self.db.cols[t][c]))
            if number and not re.fullmatch(r"-?\d+(?:\.\d+)?", v):
                continue
            out.append((t, f"{self.col(f['칸'])} {f['비교']} " + (v if number else "'" + v.replace("'", "''") + "'")))
        for word, pat in states(self.q):       # "확정된" → 가장 가까운 상태 칸의 CONFIRMED
            fits = [(len(w), t, c, v.group(0)) for (t, c), note in self.db.notes.items() if re.search(r"status|state", erd.snake(c)) and (v := re.search(rf"\b\w*(?:{pat})\w*\b", note)) and (w := _path(self.db, target, t)) is not None]
            if any(re.search(pat, c, re.I) for _, c in out):
                continue
            if fits and sum(f[0] == min(fits)[0] for f in fits) == 1:
                _, t, c, v = min(fits)
                out.append((t, f"{self.a[t]}.{c} = '{v}'"))
            else:
                self.unsaid.append(word)
        if self.span:
            ref = plan.get("기간칸") or NONE
            if ref == NONE:                    # 기간을 말했는데 칸을 안 골랐으면, 시각 칸이 하나뿐일 때만 그것
                times = [f"{target}.{c}" for c, ty in self.db.cols[target].items() if _TIME.search(ty)]
                said = [r for r in times if r.split(".")[1] in self.q]
                if len(said or times) != 1:
                    return None
                ref = (said or times)[0]
            named = [f"{t}.{c}" for t, cs in self.db.cols.items() for c, ty in cs.items() if _TIME.search(ty) and re.search(rf"\b{re.escape(c)}\b", self.q, re.A)]
            if len(named) == 1:                # "paid_at 기준이야"라고 했으면 그 칸
                ref = named[0]
            out.append((ref.split(".")[0], f"{self.col(ref)} >= '{self.span[1]}' AND {self.col(ref)} < '{self.span[2]}'"))
        return out

    def when(self, t: str) -> str:
        """그 일이 일어난 때를 적은 칸. 끝난 때·고친 때는 아니다."""
        times = [c for c, ty in self.db.cols[t].items() if _TIME.search(ty) and not re.search(r"end|return|deliver|cancel|updat|delet|expire|birth", c)]
        return f"{t}.{times[0]}" if times else ""

    # 표 하나를 기준으로 조건 표들까지 올라가는 조인
    def reach(self, start: str, targets) -> list | None:
        steps, have = [], {start}
        for t in targets:
            if t in have:
                continue
            way = _path(self.db, start, t)
            if way is None:
                return None
            for s in way:
                if s[1] not in have:
                    if s[3]:                   # 내려가는 조인은 줄을 불린다
                        return None
                    have.add(s[1])
                    steps.append(s)
        return steps

    def aggregate(self, plan: dict) -> str | None:
        asked = wanted(self.q)
        plan = {**plan, "구할것": [{"계산": fn, "대상": plan.get(f"{i}. {said}") or "", "곱할칸": plan.get("곱할칸") or NONE} for i, (said, fn) in enumerate(asked, 1)]}
        by, zero = plan["무엇별"], bool(re.search(r"없는\s*\S+\s*(?:도|까지)|0(?:건|회|번|명)?\s*(?:으로|이라도)|빠짐없이", self.q))
        if by == NONE and re.search(r"\S별\s|마다", self.q):
            return None
        fn = {"개수": "COUNT", "합계": "SUM", "평균": "AVG", "최대": "MAX", "최소": "MIN"}
        parts, seen = [], set()
        for m in plan["구할것"]:
            t, _, c = m["대상"].partition(".")
            if m["계산"] != "개수" and not c or (m["계산"], m["대상"]) in seen or t == by:
                return None                    # 부탁한 숫자를 다 못 채우면 조립하지 않는다
            seen.add((m["계산"], m["대상"]))
            if m["계산"] == "개수":
                c = ""
            times = m["곱할칸"] if c and m["곱할칸"] not in (NONE, m["대상"]) and re.search(r"곱하|×|x|\*", self.q) else NONE
            if times != NONE and times.split(".")[0] != t:
                return None
            body = f"{self.a[t]}.{c}" + (f" * {self.col(times)}" if times != NONE else "") if c else ""
            name = {"개수": f"{erd._singular(t)}_count", "합계": (c if c.startswith("total") else f"total_{c}") if times == NONE else "total_amount", "평균": f"avg_{c}", "최대": f"max_{c}", "최소": f"min_{c}"}[m["계산"]]
            parts.append({"fn": fn[m["계산"]], "t": t, "body": body, "name": name})
        if not parts:
            return None
        if self.span:
            near = min((p["t"] for p in parts), key=lambda t: len(_path(self.db, by.split(".")[0], t) or []) if by != NONE else 0)
            plan["기간칸"] = self.when(near) or plan["기간칸"]       # 기간은 세는 일이 일어난 때로 (대여 횟수면 대여 시각)
        where = self.wheres(plan, parts[0]["t"])
        if where is None:
            return None
        whole = by in self.db.cols
        base = by if whole else by.split(".")[0] if by != NONE else parts[0]["t"]
        day = by != NONE and not whole and bool(_TIME.search(self.db.cols[base][by.split(".")[1]]))
        if by == NONE:
            heads = []
        elif whole:
            heads = self.show(by)
        elif day:
            unit = f"DATE({self.col(by)})" if not re.search(r"월별|달별|달마다", self.q) else f"DATE_TRUNC('month', {self.col(by)})"
            heads = [f"{unit} AS {'day' if unit.startswith('DATE(') else 'month'}"]
        else:
            heads = [self.col(by)]
        groups = [h.split(" AS ")[0] for h in heads]
        if by == NONE and len({p["t"] for p in parts}) > 1:
            return None
        ways = {p["t"]: (lambda w: _path(self.db, base, p["t"]) if w is None else w)(_path(self.db, base, p["t"], True)) for p in parts}      # 묶은 것 아래로 내려가는 길이 먼저
        for i, (said, _) in enumerate(asked):      # "받은 좋아요": 내가 누른 것이 아니라 내 글에 달린 것
            if re.search(r"받은|달린", said) and whole and len(ways[parts[i]["t"]] or []) == 1:
                via = [[*w, (o, parts[i]["t"], c, True)] for o in self.db.cols if o not in (base, parts[i]["t"]) and (w := _path(self.db, base, o)) and len(w) == 1 and w[0][3] for (t, c), p in self.db.links.items() if t == parts[i]["t"] and p == o]
                if len(via) == 1:
                    ways[parts[i]["t"]] = via[0]
        if any(w is None for w in ways.values()):
            return None
        longest = max(ways.values(), key=len)
        chain = all(w == longest[:len(w)] for w in ways.values()) and all(s[3] for s in longest)
        deepest = longest[-1][1] if longest else base
        simple = chain and all(p["fn"] in ("COUNT", "MAX", "MIN") or p["t"] == deepest for p in parts)
        on_way = [base, *(s[1] for s in longest)]
        if simple:
            extra = []
            for t, _ in where:
                if t not in on_way:
                    more = self.reach(deepest, [t])
                    if more is None:
                        return None
                    extra += [s for s in more if s not in extra and s[1] not in on_way]
            first = min((len(ways[p["t"]]) for p in parts), default=0)      # 가장 얕은 것까지는 있어야 하고, 더 깊은 것은 없어도 된다
            picks = []
            for p in parts:
                many = p["t"] != deepest or extra and any(s[3] for s in extra)
                picks.append(f"COUNT({'DISTINCT ' if many else ''}{self.key(p['t']) if many or self.db.keys[p['t']] else self.a[p['t']] + '.' + ways[p['t']][-1][2]}) AS {p['name']}" if p["fn"] == "COUNT" and (longest or by != NONE) else f"COUNT(*) AS {p['name']}" if p["fn"] == "COUNT" else f"{'COALESCE(' if zero else ''}{p['fn']}({p['body']}){', 0)' if zero else ''} AS {p['name']}")
            lines = [f"FROM {base} {self.a[base]}"]
            for i, s in enumerate(longest):
                left = zero or i >= first
                conds = [c for t, c in where if t == s[1]] if left else []
                lines.append(self.join(s, left) + "".join(f"\n  AND {c}" for c in conds))
            lines += [self.join(s, zero) for s in extra]
            inner = {s[1] for i, s in enumerate(longest) if zero or i >= first}
            if zero and any(t not in on_way for t, _ in where):
                return None
            rest = [c for t, c in where if t not in inner]
        else:
            # 갈래가 여럿이면 갈래마다 따로 묶은 뒤 잇는다
            if not whole:
                return None
            picks, lines, rest = [], [f"FROM {base} {self.a[base]}"], [c for t, c in where if t == base]
            for i, t in enumerate(dict.fromkeys(p["t"] for p in parts)):
                mine = [p for p in parts if p["t"] == t]
                way = ways[t]
                if not way or not all(s[3] for s in way):
                    return None
                up, sub = list(reversed(way[1:])), f"{self.a[t]}_sum"
                have = {t, *(s[1] for s in way)}
                conds = [c for w, c in where if w in have]
                if any(w not in have and w != base for w, _ in where):
                    return None
                link = f"{self.a[way[0][1]]}.{way[0][2]}"
                sel = [f"{link} AS {way[0][2]}", *(f"{p['fn']}({p['body'] or '*'}) AS {p['name']}" for p in mine)]
                text = "SELECT " + ", ".join(sel) + f"\n  FROM {t} {self.a[t]}" + "".join(f"\n  JOIN {s[0]} {self.a[s[0]]} ON {self.key(s[0])} = {self.a[s[1]]}.{s[2]}" for s in up)
                text += (f"\n  WHERE {' AND '.join(conds)}" if conds else "") + f"\n  GROUP BY {link}"
                lines.append(f"{'JOIN' if i == 0 and not zero else 'LEFT JOIN'} (\n  {text}\n) {sub} ON {sub}.{way[0][2]} = {self.key(base)}")
                picks += [f"COALESCE({sub}.{p['name']}, 0) AS {p['name']}" if p["fn"] in ("COUNT", "SUM") else f"{sub}.{p['name']}" for p in mine]
            groups = []
        sql = "SELECT " + ", ".join([*heads, *picks]) + "\n" + "\n".join(lines) + (f"\nWHERE {' AND '.join(rest)}" if rest else "")
        if groups:
            sql += f"\nGROUP BY {', '.join(groups)}"
        n, have = _limit(self.q), _having(self.q)
        if have and groups:
            sql += f"\nHAVING {picks[0].rsplit(' AS ', 1)[0]} {have[0]} {have[1]}"
        low = re.search(r"적은\s*순|낮은\s*순|오름차순|가장\s*(?:적|낮)", self.q)
        sort_by = parts[0]["name"]
        for p in parts:                         # "매출이 높은 순"처럼 정렬할 것을 말했으면 그것
            if re.search(r"(?:매출|금액|합계|총액)\S*\s*(?:이|가)?\s*(?:높|많|큰)", self.q) and p["fn"] == "SUM":
                sort_by = p["name"]
        if day and not n:
            sql += f"\nORDER BY {heads[0].rsplit(' AS ', 1)[1]}{' DESC' if re.search('최근|최신|내림', self.q) else ''}"
        elif by != NONE and (n or re.search(r"순(?:으로|서)|가장\s*(?:많|적|높|낮)", self.q)) and not (parts[0]["fn"] in ("MAX", "MIN") and not n):
            sql += f"\nORDER BY {sort_by}{'' if low else ' DESC'}{', ' + groups[0] if groups and n else ''}"
        return sql + (f"\nLIMIT {n}" if n else "")

    def _linked(self, a: str, b: str) -> str | None:
        """a의 한 행에 b가 달려 있나를 보는 EXISTS 안쪽 (FROM … WHERE …)."""
        way = _path(self.db, a, b)
        if not way or not all(s[3] for s in way):
            return None
        up = list(reversed(way[1:]))
        return f"SELECT 1 FROM {b} {self.a[b]}" + "".join(f" JOIN {s[0]} {self.a[s[0]]} ON {self.key(s[0])} = {self.a[s[1]]}.{s[2]}" for s in up) + f" WHERE {self.a[way[0][1]]}.{way[0][2]} = {self.key(a)}"

    def missing(self, plan: dict) -> str | None:
        who, what = plan["찾을것"], plan["없는것"]
        if _path(self.db, who, what) and not self._linked(who, what) and self._linked(what, who):
            who, what = what, who               # 거꾸로 골랐으면 바로잡는다: 달린 쪽이 없는 것
            plan["찾을것"], plan["없는것"] = who, what
        inner, where = self._linked(who, what), self.wheres(plan, what)
        if who == what or inner is None or where is None or any(t != what for t, _ in where):
            return None
        return f"SELECT {', '.join(self.show(who))}\nFROM {who} {self.a[who]}\nWHERE NOT EXISTS (\n  {inner}{''.join(f' AND {c}' for _, c in where)}\n)"

    def latest(self, plan: dict) -> str | None:
        per, what = plan["무엇별"], plan["뽑을것"]
        link = next((c for c, p in self.db.up(what) if p == per), "")
        if not link:
            return None
        when = plan["시각칸"]
        if when == NONE or when.split(".")[0] != what:
            when = next((f"{what}.{c}" for c, ty in self.db.cols[what].items() if _TIME.search(ty)), "")
        down = "" if re.search(r"처음|첫", self.q) else " DESC"
        cols = ", ".join(self.db.cols[what])
        order = ", ".join(f"{c}{down}" for c in ([when.split(".")[1]] if when else []) + [k for k in [self.db.keys[what]] if k])
        return f"SELECT {cols}\nFROM (\n  SELECT {cols}, ROW_NUMBER() OVER (PARTITION BY {link} ORDER BY {order}) AS rn\n  FROM {what}\n) ranked\nWHERE rn = 1"

    def list(self, plan: dict) -> str | None:
        what, did = plan["뽑을것"], plan["한일이있는"]
        if did != NONE and (did == what or not self._linked(what, did)):
            did = NONE
        where = self.wheres(plan, did if did != NONE else what)
        if where is None:
            return None
        name_only = re.search(r"이름(?:만|을|\s)|제목(?:만|을|\s)", self.q) and re.search(r"중복\s*(?:없|제거)", self.q)
        cols = [self.show(what)[-1]] if name_only else [f"{self.a[what]}.{c}" for c in self.db.cols[what]]
        others = {t for t, _ in where} - {what}
        if did != NONE and did != what:
            others.add(did)
        conds = [c for t, c in where if t == what]
        if others:
            to = did if did != NONE and did != what else next(iter(others))
            inner = self._linked(what, to)
            if inner is None or others - {to}:
                return None
            conds.append(f"EXISTS (\n  {inner}{''.join(f' AND {c}' for t, c in where if t == to)}\n)")
        if not conds:
            return None                          # 조건을 하나도 못 읽었으면 전체를 내지 않는다
        return f"SELECT {'DISTINCT ' if name_only else ''}{', '.join(cols)}\nFROM {what} {self.a[what]}\nWHERE {' AND '.join(conds)}"


def reading(query: str, kind: str, plan: dict) -> str:
    """부탁을 어떻게 읽었나 (잘못 골랐으면 사람이 알아채게)."""
    if kind == "aggregate":
        got = [f"{said} = `{plan.get(f'{i}. {said}')}`{'의 건수' if fn == '개수' else f' {fn}'}" for i, (said, fn) in enumerate(wanted(query), 1)]
        return ", ".join(([f"`{plan['무엇별']}`별"] if plan["무엇별"] != NONE else []) + got)
    if kind == "missing":
        return f"`{plan['없는것']}`가 하나도 없는 `{plan['찾을것']}`"
    if kind == "latest":
        return f"`{plan['무엇별']}`마다 `{plan['뽑을것']}` 한 건"
    return f"`{plan['뽑을것']}` 목록"


def build(query: str, db: Db, kind: str, plan: dict, span) -> str | None:
    """고른 빈칸 → SQL. 이 틀로 표현하지 못하면 None."""
    try:
        b = _Build(db, query, span)
        sql = getattr(b, kind)(plan)
        plan["못넣음"] = list(dict.fromkeys(b.unsaid))
        return sql
    except (KeyError, ValueError, AttributeError, TypeError):
        return None
