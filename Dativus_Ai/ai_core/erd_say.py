"""말로 ERD 고치기: "주문 표에 배송지 칸 추가해줘" → 할 일 목록 (순수 함수. 모델을 부르는 일만 밖에서 받는다).

무엇을(더하기·빼기·바꾸기·잇기) 어느 표에 하라는 것인지는 코드가 말에서 읽는다. 모델은 코드가 모르는 빈칸만 고른다:
새 칸의 영어 이름과 종류, 어느 표·칸인지 말로는 안 정해지는 것. 빈칸이 없으면 모델을 부르지 않는다.
결과는 바로 반영하지 않는다. 화면이 미리 보여 주고 사람이 "적용"을 누른다. 할 일의 모양은 erd_fix.py와 같다.
"""
from __future__ import annotations

import re
from typing import Callable

from ai_core import erd, sql_label, sql_plan
from ai_core.erd import snake

MAX_SAY = 500
KINDS = {"짧은 글": "VARCHAR(100)", "긴 글": "TEXT", "정수": "INT", "큰 정수": "BIGINT", "돈": "DECIMAL(12,2)", "소수": "DECIMAL(5,2)", "예·아니요": "BOOLEAN", "날짜": "DATE", "날짜와 시각": "TIMESTAMP"}
_JOSA = r"(?:들)?(?:을|를|이|가|은|는|의|에|에서|에는|에도|이랑|랑|와|과|하고|도|로|으로|에게|한테|만|이나|나)*"

# 흔한 칸: 말 → (이미 있는 칸을 찾을 모양, 새로 만들 때의 이름, 종류)
_COLS = {
    "이름": (r"^name$|^title$|_name$", "name", "짧은 글"), "제목": (r"^title$|^subject$|^name$", "title", "짧은 글"), "내용": (r"content|^body$|^text$", "content", "긴 글"), "설명": (r"desc", "description", "긴 글"), "메모": (r"memo|note", "memo", "긴 글"), "비고": (r"memo|note|remark", "note", "긴 글"),
    "이메일": (r"mail", "email", "짧은 글"), "전화번호": (r"phone|mobile|^tel", "phone", "짧은 글"), "연락처": (r"phone|mobile|^tel|contact", "phone", "짧은 글"), "휴대폰": (r"phone|mobile", "phone", "짧은 글"), "주소": (r"address|^addr", "address", "짧은 글"), "배송지": (r"ship\w*addr|deliver\w*addr", "shipping_address", "짧은 글"),
    "생일": (r"birth", "birth_date", "날짜"), "생년월일": (r"birth", "birth_date", "날짜"), "가격": (r"price", "price", "돈"), "단가": (r"unit_?price|price", "unit_price", "돈"), "금액": (r"amount|total|price", "amount", "돈"), "할인 금액": (r"discount", "discount_amount", "돈"), "총액": (r"total", "total_amount", "돈"),
    "재고": (r"stock|inventory", "stock", "정수"), "재고 수량": (r"stock|inventory", "stock", "정수"), "수량": (r"quantity|qty|count", "quantity", "정수"), "상태": (r"status|state", "status", "짧은 글"), "코드": (r"code", "code", "짧은 글"), "비밀번호": (r"password|passwd|pwd", "password_hash", "짧은 글"),
    "별점": (r"rating|score|star", "rating", "정수"), "평점": (r"rating|score", "rating", "소수"), "점수": (r"score|point", "score", "정수"), "순서": (r"order|seq|position", "sort_order", "정수"), "날짜": (r"date$|_on$", "date", "날짜"), "만든 날": (r"creat", "created_at", "날짜와 시각"), "만든 시각": (r"creat", "created_at", "날짜와 시각"),
    "수정한 시각": (r"updat|modif", "updated_at", "날짜와 시각"), "결제한 시각": (r"paid|pay\w*_at", "paid_at", "날짜와 시각"), "시작일": (r"start", "start_date", "날짜"), "종료일": (r"end", "end_date", "날짜"), "사진": (r"photo|image|img", "photo_url", "짧은 글"), "이미지": (r"photo|image|img", "image_url", "짧은 글"), "나이": (r"^age$", "birth_date", "날짜"),
}
_STOP = re.compile(r"어때|괜찮|뭐야|뭔가|무엇|왜\s|어떻게|알려\s*줘|설명해|추천\s*(?:해|좀|할)|SQL|쿼리|문제\s*(?:없|있)|맞아\?|맞나", re.I)
_TABLE = r"(?:표|테이블)"
_COLUMN = r"(?:칸|컬럼|칼럼|필드|열)"
_ADD, _DROP = r"추가|넣|만들|더해|더하|생성|달아|붙여|필요", r"빼|삭제|지워(?!지)|지우|없애|제거"
_TYPE_WORD = ((r"(?:VAR)?CHAR\s*\(\s*\d+\s*\)|DECIMAL\s*\(\s*\d+\s*,\s*\d+\s*\)|\b(?:BIGINT|INT|INTEGER|TEXT|BOOLEAN|DATE|TIMESTAMPTZ|TIMESTAMP|DATETIME|UUID|JSONB?|DECIMAL)\b", ""), (r"큰\s*정수", "큰 정수"), (r"정수|숫자", "정수"), (r"소수", "소수"), (r"긴\s*글", "긴 글"), (r"글자|문자|짧은\s*글", "짧은 글"),
              (r"날짜와?\s*시[각간]|시각|시간", "날짜와 시각"), (r"날짜", "날짜"), (r"예.?아니요|불리언|참.?거짓", "예·아니요"), (r"돈|금액\s*(?:타입|형식)", "돈"))


_NOT = r"지\s*(?:마|말|않아도)"
_CANT = ((r"기본\s*값|디폴트|default", "기본값은 표를 눌러 오른쪽 칸에서 바꿔 주세요."), (r"(?:제약|조건|규칙|인덱스|색인).*(?:빼|지워|없애|풀)", "걸어 둔 규칙이나 인덱스를 푸는 일은 아직 말로 못 해요. 왼쪽 SQL이나 오른쪽 칸에서 바꿔 주세요."), (r"여러\s*\S+에", "여러 개씩 이을 때는 사이에 표가 하나 더 있어야 해요. 예: “회원이랑 상품으로 찜 표 만들어줘”"))
NONE = "없음"
_PEOPLE = re.compile(r"^(?:tb?l?_)?(?:users?|members?|customers?|accounts?|students?|patients?)$", re.I)


# 새 표의 이름 (말 → 영어 하나). 여기와 sql_plan._WORD에 없으면 모델이 짓는다
_TABLES = {"신고": "report", "찜": "wishlist", "장바구니": "cart", "알림": "notification", "공지": "notice", "공지사항": "notice", "배송": "shipment", "배송지": "shipping_address", "주소": "address", "메시지": "message", "쪽지": "message", "태그": "tag", "후기": "review", "문의": "inquiry", "질문": "question", "답변": "answer", "답글": "reply",
           "일정": "schedule", "로그": "log", "기록": "record", "포인트": "point", "재고": "inventory", "출석": "attendance", "수강 신청": "enrollment", "강의실": "classroom", "사진": "photo", "이미지": "image", "파일": "file", "첨부 파일": "attachment", "등급": "grade", "권한": "permission", "역할": "role", "설정": "setting", "구독": "subscription", "팔로우": "follow", "친구": "friendship", "출판사": "publisher", "공급사": "supplier", "거래처": "partner", "이벤트": "event"}


_LIST = re.compile(r"(?:category|tag|grade|role|department|team|brand|genre|region|author|publisher|supplier|partner|company|branch|store|shop|room|classroom|warehouse|product|menu|course|subject|member|user|customer|student|teacher|employee)$")   # 이름이 있어야 말이 되는 표


def _plural(name: str) -> str:
    if erd._singular(name) != name or re.search(r"(?:s|ing|ed)$", name):
        return name
    return name[:-1] + "ies" if re.search(r"[^aeiou]y$", name) else name + "es" if re.search(r"(?:x|ch|sh|z)$", name) else name + "s"


def _tidy(name: str, kind: str) -> str:
    """모델이 지은 칸 이름을 규칙에 맞춘다: is_·has_는 예·아니요에만, _date와 _at은 종류를 따라"""
    if kind == "예·아니요":
        return name
    name = re.sub(r"^(?:is|has|have)_(?=[a-z])", "", name)
    if kind in ("날짜", "날짜와 시각"):
        stem = re.sub(r"(?:_(?:date|time|datetime|at|on|timestamp))+$", "", name) or name
        return stem + ("_date" if kind == "날짜" and stem != "date" else "" if kind == "날짜" else "_at")
    return name


class _No(Exception):
    """이 마디는 할 수 없다. 까닭을 사람에게 그대로 보여 준다"""


class _Say:
    def __init__(self, sql: str, picked: str):
        self.erd = erd.parse_ddl(sql)
        self.db = sql_plan.read(sql) or sql_plan.Db({t["name"]: {c["name"]: c["type"] for c in t["columns"]} for t in self.erd["tables"]}, {t["name"]: "" for t in self.erd["tables"]}, {})
        self.picked = picked if picked in self.db.cols else ""
        self.new: dict[str, dict] = {}            # 이번 말에서 만드는 표: 부른 말 → 할 일
        self.acts: list[dict] = []
        self.blanks: dict[str, tuple[str, dict]] = {}      # 모델이 채울 칸: 이름 → (물음, 모양)
        self.wait: list = []                      # 빈칸이 채워진 뒤에 할 일 [(fn(answers))]

    # ── 말에서 표와 칸 찾기 ──
    def tables(self, text: str) -> list[tuple[str, int, str]]:
        """[(표, 자리, 뒤에 붙은 조사)]. 이번에 새로 만드는 표는 '새:말'로 준다"""
        out = []
        for m in re.finditer(r"[A-Za-z_][A-Za-z0-9_]*|[가-힣]+", text):
            w = m.group()
            if w.isascii():
                hit = next((t for t in self.db.cols if t.lower() == w.lower()), "")
                rest = (re.match(r"[가-힣]*", text[m.end():]) or [""])[0]
            else:
                hit, rest = "", ""
                for noun in [*self.new, *sorted({*sql_plan._WORD, *self.db.labels}, key=len, reverse=True)]:
                    if w.startswith(noun) and re.fullmatch(_JOSA, w[len(noun):]):
                        hit, rest = (f"새:{noun}" if noun in self.new else sql_plan.known(noun, self.db)), w[len(noun):]
                        if hit:
                            break
                if not hit:
                    stem = re.sub(rf"{_JOSA}$", "", w)
                    hit, rest = next(((t, w[len(stem):]) for t in self.db.cols if t == stem or t == w), ("", ""))
            if hit and hit not in [o[0] for o in out]:
                out.append((hit, m.start(), rest))
        return out

    def column(self, table: str, text: str) -> str:
        """이 표의 칸 가운데 말에 나온 것. 영어로 적었으면 그것, 흔한 말이면 하나로 정해질 때만."""
        cols = list(self.db.cols.get(table, {}))
        for w in re.findall(r"[A-Za-z_][A-Za-z0-9_]*", text):
            if hit := next((c for c in cols if c.lower() == w.lower()), ""):
                return hit
        for word in sorted(_COLS, key=len, reverse=True):
            if word in text:
                hits = [c for c in cols if re.search(_COLS[word][0], snake(c)) and (table, c) not in self.db.links]
                exact = [c for c in hits if snake(c) == _COLS[word][1]]
                if len(exact or hits) == 1:
                    return (exact or hits)[0]
        return ""

    def ask(self, key: str, question: str, form: dict) -> str:
        self.blanks[key] = (question, form)
        return key



_SNAKE = {"type": "string", "pattern": "^[a-z][a-z0-9]*(_[a-z0-9]+){0,3}$", "maxLength": 30}


def _clauses(say: str) -> list[str]:
    parts = re.split(r"[.!?\n;]+\s*|(?<=만들)고\s+|(?<=추가하)고\s+|(?<=넣)고\s+|(?<=빼)고\s+|(?<=지우)고\s+|(?<=바꾸)고\s+|(?<=없애)고\s+|(?<=지 말)고\s+|(?<=야 하)고\s+|(?<=하)며\s+|(?<=필요하)고\s+|\s그리고\s", say)
    return [p.strip() for p in parts if p.strip()]


def _items(text: str) -> list[str]:
    """"전화번호랑 생일" → [전화번호, 생일]"""
    text = re.sub(rf"\s*(?:새로운|새로|새|하나씩|하나|좀|더|각각|{_COLUMN}(?:을|를|도|들을|들)?|정보(?:를|도)?)(?=\s|$)", " ", text)
    out = []
    for p in re.split(r"(?:이랑|랑|하고|와|과)\s+|\s*[,、]\s*|\s(?:및|그리고)\s", text):
        p = re.sub(r"(?:이|가|을|를|은|는|도)$", "", p.strip()).strip()
        if p and len(p) <= 40:
            out.append(p)
    return out[:8]


def _type_in(text: str) -> str:
    for pat, kind in _TYPE_WORD:
        if m := re.search(pat, text, re.I | re.A if not kind else re.I):
            return KINDS[kind] if kind else re.sub(r"\s+", "", m.group()).upper()
    return ""


def _new_column(s: _Say, phrase: str) -> Callable[[dict], tuple[str, str]]:
    """새 칸의 (영어 이름, 타입)을 내는 함수. 모르는 말이면 빈칸을 만든다"""
    written = re.search(r"[A-Za-z_][A-Za-z0-9_]*", re.sub(_TYPE_WORD[0][0], " ", phrase, flags=re.I | re.A))
    told = _type_in(phrase) if re.search(_TYPE_WORD[0][0], phrase, re.I | re.A) else ""
    if written:
        name = written.group()
        ty = told or erd.type_of(snake(name))
        return lambda a: (name, ty)
    if phrase in _COLS:
        _, name, kind = _COLS[phrase]
        return lambda a: (name, told or KINDS[kind])
    form = {"type": "object", "required": ["이름", "종류"], "properties": {"이름": _SNAKE, "종류": {"type": "string", "enum": [k for k in KINDS if k != "예·아니요"]}}}
    if re.search(r"여부$|했는지|인지", phrase):
        form["properties"]["종류"] = {"type": "string", "enum": ["예·아니요"]}
        form["properties"]["이름"] = {"type": "string", "pattern": "^(is|has)_[a-z0-9]+(_[a-z0-9]+){0,2}$", "maxLength": 30}
    elif re.search(r"(?:코드|이름|명|번호|사유|이유|주소|링크|제목|색|색상|언어|종류|유형|방법|방식)$", phrase):
        form["properties"]["종류"] = {"type": "string", "enum": ["짧은 글"]}
    elif re.search(r"시각$|시간$|일시$", phrase):
        form["properties"]["종류"] = {"type": "string", "enum": ["날짜와 시각"]}
    elif re.search(r"날짜$|일$|날$", phrase):
        form["properties"]["종류"] = {"type": "string", "enum": ["날짜"]}
    elif re.search(r"금액$|가격$|요금$|비용$|료$|비$", phrase):
        form["properties"]["종류"] = {"type": "string", "enum": ["돈"]}
    elif re.search(r"수$|개수$|횟수$|인원$|수량$|번째$", phrase):
        form["properties"]["종류"] = {"type": "string", "enum": ["정수"]}
    key = s.ask(f"{len(s.blanks) + 1}. {phrase}", f"'{phrase}'를 담을 칸", form)
    return lambda a: (_tidy(a[key]["이름"], a[key]["종류"]), told or KINDS[a[key]["종류"]])


def _read(s: _Say, clause: str, before: dict | None) -> dict | None:
    """한 마디를 읽어 할 일을 쌓는다. 돌려주는 것: 이 마디에서 새로 만든 표 (다음 마디 "별점이 있어야 해"가 붙을 곳)"""
    found = s.tables(clause)
    old = [t for t, *_ in found if not t.startswith("새:")]
    if re.search(_NOT, clause):
        return before
    if _GONE.search(clause):
        return _when_gone(s, clause, found)
    if re.search(r"다대다|N\s*:\s*[MN]|여러\s*(?:개|명|건)\S*.*여러\s*(?:개|명|건)", clause, re.I):
        return _many(s, old)
    for pat, why in _CANT:
        if re.search(pat, clause, re.I):
            raise _No(why)
    here = old[0] if old else s.picked if not found or re.search(r"여기|이\s*(?:표|테이블)", clause) else ""

    everywhere = re.search(rf"(?:모든|전체|각)\s*{_TABLE}", clause)

    def targets(what: str) -> list[str]:
        if everywhere or here or len(s.db.cols) == 1:
            return list(s.db.cols) if everywhere or not here else [here]
        raise _No(f"“{what}”을(를) 어느 표에 넣을까요? 표를 누르고 다시 말하거나 “주문 표에 {what} 칸 추가해줘”처럼 적어 주세요. 새 표라면 “{what} 표 추가해줘”라고 해 주세요.")

    def ref(name: str) -> Callable[[dict], str]:
        return (lambda a: s.new[name[2:]]["name"]) if name.startswith("새:") else (lambda a: name)

    def column(rest: str) -> Callable[[dict], tuple[str, str]]:
        t = here
        if t and (c := s.column(t, rest)):
            return lambda a: (t, c)
        if not t and len(hits := [(x, c) for x in s.db.cols if (c := s.column(x, rest))]) == 1:
            return lambda a: hits[0]
        if not t or not re.sub(rf"이거|이것|그거|저거|전부|모두|다|{_COLUMN}|(?:{_DROP}).*|{_JOSA}", "", rest).strip():
            raise _No("어느 표의 어느 칸인지 모르겠어요. 예: “상품에서 가격 칸 지워줘”")
        if len(hits) > 1 if (hits := [c for w, (pat, *_) in _COLS.items() if w in rest for c in s.db.cols[t] if re.search(pat, snake(c))]) else False:
            raise _No(f"`{t}`에 비슷한 칸이 여럿이에요 ({', '.join(dict.fromkeys(hits))}). 칸 이름을 그대로 적어 주세요.")
        keys = {c for x in s.erd["tables"] if x["name"] == t for c in [y["name"] for y in x["columns"] if y["pk"]]}
        key = s.ask(f"{len(s.blanks) + 1}. 어느 칸", f"'{rest.strip()}'에 맞는 칸. 맞는 것이 없으면 {NONE}", {"type": "string", "enum": [c for c in s.db.cols[t] if c not in keys] + [NONE]})
        return lambda a: (t, a[key])

    # 앞에서 만든 표에 붙는 말
    if before is not None and not re.search(rf"{_TABLE}(?:을|를|도)?\s*(?:{_ADD})", clause):
        if re.search(r"딸려|속해|속한|달려|달린|소속", clause):
            before["to"] += [t for t in old if t not in before["to"]]
            return before
        if m := re.match(r"(.+?)(?:이|가|은|는|을|를|도)?\s*(?:있어야|필요|들어가|있으면|넣|적|추가)", clause):
            if not (old and re.search(r"에\s", clause)):
                before["cols"] += [_new_column(s, p) for p in _items(m.group(1))]
                return before

    # 관계
    if len(found) >= 2 or (found and s.picked and re.search(r"이어|잇|연결|가리키", clause)):
        both = [t for t, *_ in found] if len(found) >= 2 else [s.picked, found[0][0]]
        if re.search(rf"(?:관계|연결|이어진|외래\s*키).*(?:끊|{_DROP})|끊어", clause):
            s.acts.append(lambda a: [{"op": "dropRelation", "id": i} for i in _between(s, both)])
            return None
        if re.search(r"이어|잇|연결|가리키|관계(?:를|도)?\s*(?:추가|맺|만들|걸)", clause):
            # 먼저 말한 표가 번호를 갖는다: "쿠폰을 회원에", "주문에 쿠폰". "회원을 주문이 가리키게"와 "회원이랑 주문"만 거꾸로다
            parent = next((t for t, _, j in found if j in ("을", "를") and re.search("가리키", clause)), "") or (both[0] if _PEOPLE.search(both[0]) and not _PEOPLE.search(both[1]) else both[1])
            child = next(t for t in both if t != parent)
            if any(x["from"] == child and x["to"] == parent and not x["guess"] for x in s.erd["relations"]):
                raise _No(f"`{child}`는 이미 `{parent}`를 가리키고 있어요.")
            kid, mom, spare = ref(child), ref(parent), _spare(s, child, parent)
            s.acts.append(lambda a: [{"op": "relation", "table": kid(a), "column": spare, "to": mom(a)}])
            return None

    if re.search(r"인덱스|색인|\bindex\b", clause, re.I):
        return _index(s, clause, here)

    # 새 표
    if m := re.match(rf"(?:.*?\s)?(\S+(?:\s\S+)?)\s*{_TABLE}(?:을|를|도)?\s*(?:하나\s*)?(?:새로\s*|더\s*|좀\s*)*(?:{_ADD})", clause):
        noun = m.group(1).strip()
        if " " in noun and (re.search(r"(?:으로|로|에|을|를|이랑|랑|와|과|에서)$", noun.split()[0]) or re.fullmatch(r"새|새로운|새로", noun.split()[0])):
            noun = noun.split()[1]
        if re.fullmatch(rf"새|새로운|새로|{_TABLE}|하나|이런|그", noun):
            raise _No("무슨 표인지 적어 주세요. 예: “리뷰 표 추가해줘. 별점이랑 내용이 있어야 해”")
        written = re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", noun)
        one = _TABLES.get(noun) or next(iter(sql_plan._WORD.get(noun, "").split()), "")
        solo = bool(s.db.cols) and all(erd._singular(snake(t)) == snake(t) for t in s.db.cols)      # 있는 표들이 단수면 단수로
        made = {"cols": [], "to": [], "name": noun if written else one if solo else _plural(one) if one else "", "solo": solo}
        s.new[noun] = made
        if re.search(r"딸린|속한|달린|(?:으로|로|을|를)\s+\S+(?:\s\S+)?\s*" + _TABLE, clause):
            made["to"] = [t for t in old if t != _known(s, noun)]
        key = "" if made["name"] else s.ask(f"{len(s.blanks) + 1}. 새 표", f"'{noun}' 표의 영어 이름 (복수형)", _SNAKE)
        s.acts.append(("table", noun, made, key))
        return made

    # 규칙 걸기
    tail = clause[found[0][1]:].split(None, 1)[-1] if found and " " in clause[found[0][1]:] else clause
    if re.search(r"겹치|중복|유일|유니크|UNIQUE", clause, re.I):
        at = column(tail)
        s.acts.append(lambda a: [{"op": "unique", "table": at(a)[0], "cols": [at(a)[1]]}])
        return None
    if re.search(r"꼭\s*(?:있|필요|적|넣)|필수|비(?:어|우|울)\S*\s*(?:있으면\s*)?(?:안|수\s*없)|NOT\s*NULL", clause, re.I):
        at = column(tail)
        s.acts.append(lambda a: [{"op": "notnull", "table": at(a)[0], "column": at(a)[1]}])
        return None

    # 빼기
    if re.search(_DROP, clause):
        if old and re.search(rf"{_TABLE}(?:을|를|은|는|도)?\s*(?:통째로\s*|아예\s*|좀\s*)*(?:{_DROP})", clause):
            s.acts.append(lambda a: [{"op": "dropTable", "table": t} for t in old])
            return None
        if old and re.fullmatch(rf"\s*(?:만|좀|아예|통째로|다|전부)?\s*(?:{_DROP}).*", re.sub(r"^[가-힣A-Za-z0-9_]+", "", clause[found[-1][1]:])):
            s.acts.append(lambda a: [{"op": "dropTable", "table": t} for t in old])       # "쿠폰 지워줘"
            return None
        rest = clause[found[0][1]:].split(None, 1)[-1] if found else clause
        names = [w for w in _items(re.split(_DROP, re.sub(rf"^{_TABLE}(?:에서|의)?\s*", "", rest))[0]) if w]
        for n in names or [rest]:
            at = column(n)
            s.acts.append(lambda a, at=at: [{"op": "dropColumn", "table": at(a)[0], "column": at(a)[1]}])
        return None

    # 바꾸기
    if re.search(r"바꿔|바꾸|변경|고쳐|늘려|줄여", clause):
        to = re.search(r"(\S+?)(?:으로|로)\s*(?:이름을\s*)?(?:바꿔|바꾸|변경|고쳐|늘려|줄여)", clause)
        ty = _type_in(to.group(1) if to else clause)
        if ty:
            at = column(tail.replace(to.group(0), " ") if to else tail)
            s.acts.append(lambda a: [{"op": "type", "table": at(a)[0], "column": at(a)[1], "type": ty}])
            return None
        if to:
            left = clause[:to.start(1)]
            new = to.group(1).strip("'\"“”‘’`")
            whole = re.search(rf"{_TABLE}\s*(?:의\s*)?이름", left) or not s.column(here, left.replace(here, " ", 1))
            if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", new):
                name = lambda a: new
            elif new in _COLS and not whole:
                name = lambda a: _COLS[new][1]
            else:
                key = s.ask(f"{len(s.blanks) + 1}. 새 이름", f"'{new}'의 영어 이름", _SNAKE)
                name = lambda a: a[key]
            if whole and here:
                s.acts.append(lambda a: [{"op": "renameTable", "table": here, "name": name(a)}])
            elif not whole:
                at = column(left.replace(here, " ", 1))
                s.acts.append(lambda a: [{"op": "rename", "table": at(a)[0], "column": at(a)[1], "name": name(a)}])
        return None

    # 칸 더하기
    if re.search(_ADD, clause):
        body = re.split(rf"(?:{_ADD})", clause)[0]
        if m := re.search(rf"(?:{_TABLE})?에(?:다가?|도|는)?\s+(.*)$", body):
            body = m.group(1)
        elif found:
            body = body[found[0][1]:].split(None, 1)[-1]
        for p in _items(body):
            if re.fullmatch(_TABLE, p):
                raise _No("무슨 표인지 적어 주세요. 예: “리뷰 표 추가해줘. 별점이랑 내용이 있어야 해”")
            where = targets(p)
            mom = _known(s, m.group(1)) if (m := re.fullmatch(r"([가-힣]+)\s*(?:번호|아이디|ID)", p, re.I)) else ""
            if mom and mom not in where:           # "쿠폰에 회원 번호" = 회원과 잇기
                s.acts.append(lambda a, mom=mom, where=where: [{"op": "relation", "table": t, "column": _spare(s, t, mom), "to": mom} for t in where])
                continue
            made = _new_column(s, p)
            s.acts.append(lambda a, made=made, where=where: [{"op": "add", "table": t, "column": made(a)[0], "type": made(a)[1]} for t in where])
    return None


_GONE = re.compile(r"(?:지우|지워지|삭제하|삭제되|없애|없어지|탈퇴하|탈퇴시키)(?:면|거나)|(?:못|안)\s*(?:지우|지워|삭제)|(?:지우|삭제하)지\s*못")


def _when_gone(s: _Say, clause: str, found: list) -> None:
    """"회원 지우면 주문도 같이 지워지게": 부모를 지울 때 자식을 어떻게 할지"""
    names = [t for t, *_ in found if not t.startswith("새:")]
    links = [r for r in s.erd["relations"] if not r["guess"] and r["from"] in names and r["to"] in names and r["from"] != r["to"]]
    if len(links) != 1:
        raise _No("어느 두 표의 이야기인지 모르겠어요. 이어져 있는 두 표를 적어 주세요. 예: “회원 지우면 주문도 같이 지워지게 해줘”" if not links else "두 표가 여러 번 이어져 있어요. 왼쪽 SQL에서 골라 ON DELETE를 적어 주세요.")
    r = links[0]
    how = "RESTRICT" if re.search(r"(?:못|안)\s*(?:지우|지워|삭제)|(?:지우|삭제하)지\s*못|막아", clause) else "SET NULL" if re.search(r"비워|비우|비게|NULL|남", clause, re.I) else "CASCADE"
    if how == "SET NULL" and next(c for t in s.erd["tables"] if t["name"] == r["from"] for c in t["columns"] if c["name"] == r["column"]).get("notnull"):
        raise _No(f"`{r['from']}.{r['column']}`는 비울 수 없는 칸이에요. 먼저 “꼭 있어야 함”을 풀어 주세요.")
    s.acts.append(lambda a: [{"op": "cascade", "id": f"{r['from']}.{r['column']}>{r['to']}", "how": how}])


def _many(s: _Say, two: list[str]) -> None:
    """다대다: 사이에 표를 하나 두고 양쪽을 가리킨다. 같은 짝은 한 번만"""
    if len(two) != 2:
        raise _No("서로 여러 개씩 이을 두 표를 적어 주세요. 예: “학생이랑 강의를 다대다로 이어줘”")
    a, b = sorted(two, key=lambda t: not _PEOPLE.search(t))
    plain = lambda t: all(re.search(r"_?id$|_at$|_date$", snake(c), re.I) for c in s.db.cols[t])      # 리뷰처럼 제 뜻이 있는 표는 잇기만 하는 표가 아니다
    done = [t for t in s.db.cols if {p for _, p in s.db.up(t)} >= {a, b} and plain(t) and not re.search(r"lesson|order|class|session", snake(t))]
    if done:
        raise _No(f"`{done[0]}` 표가 이미 `{a}`와 `{b}`를 잇고 있어요.")
    one = lambda t: erd._singular(snake(t))
    key = lambda t: next((c["name"] for x in s.erd["tables"] if x["name"] == t for c in x["columns"] if c["pk"]), "id")
    col = lambda t: key(t) if key(t).lower() != "id" and re.search(r"id$", key(t), re.I) else f"{one(t)}_id"
    name = f"{one(a)}_{one(b)}" if one(b) == snake(b) else f"{one(a)}_{snake(b)}"
    s.acts.append(lambda _: [{"op": "addTable", "name": name, "columns": [{"name": "created_at", "type": KINDS["날짜와 시각"]}]}, {"op": "relation", "table": name, "column": None, "to": a}, {"op": "relation", "table": name, "column": None, "to": b}, {"op": "unique", "table": name, "cols": [col(a), col(b)]}])


def _index(s: _Say, clause: str, here: str) -> None:
    t = here or (next(iter(s.db.cols)) if len(s.db.cols) == 1 else "")
    text = re.split(r"인덱스|색인|index", clause, flags=re.I)[0]
    if not t:
        hits = [x for x in s.db.cols if s.column(x, text)]
        t = hits[0] if len(hits) == 1 else ""
    if not t:
        raise _No("어느 표의 어느 칸인지 적어 주세요. 예: “주문의 상태에 인덱스 만들어줘”")
    cols, rest = [], re.sub(rf"\b{re.escape(t)}\b", " ", text)
    for p in re.split(r"(?:이랑|랑|와|과|하고|,)\s*|\s+", re.sub(r"별로?(?=\s|$)", "", rest)):
        hit = s.column(t, p) or next((c for c, to in s.db.up(t) if p and (mom := [x for x, *_ in s.tables(p)]) and to in mom), "")
        if not hit and re.search(r"날짜|시각|시간|날$", p):       # "주문한 날짜": 시각 칸이 하나뿐이면 그것
            when = [c for c, ty in s.db.cols[t].items() if re.match(r"TIMESTAMP|DATE", ty)]
            hit = when[0] if len(when) == 1 else ""
        if hit and hit not in cols:
            cols.append(hit)
    if not cols:
        raise _No(f"`{t}`의 어느 칸으로 찾을지 적어 주세요. 예: “주문의 상태에 인덱스 만들어줘”")
    name = f"ix_{snake(t)}_{'_'.join(snake(c) for c in cols)}"[:60]
    if cols in [x[:len(cols)] for x in next(x for x in s.erd["tables"] if x["name"] == t).get("indexes", [])]:
        raise _No(f"`{t}`에는 이미 그 칸의 인덱스가 있어요.")
    s.acts.append(lambda a: [{"op": "index", "table": t, "cols": cols, "name": name, "unique": False}])


def _known(s: _Say, noun: str) -> str:
    return sql_plan.known(noun, s.db)


def _spare(s: _Say, child: str, parent: str) -> str | None:
    """이미 있지만 아직 안 이어진 번호 칸 (`user_id`). 있으면 새로 만들지 않고 그것을 잇는다"""
    linked = {(r["from"], r["column"]) for r in s.erd["relations"] if not r["guess"]}
    return next((c for c in s.db.cols.get(child, {}) if snake(c) in (f"{erd._singular(snake(parent))}_id", f"{snake(parent)}_id") and (child, c) not in linked), None)


def _between(s: _Say, two: list[str]) -> list[str]:
    a, b = two[:2]
    return [f"{r['from']}.{r['column']}>{r['to']}" for r in s.erd["relations"] if not r["guess"] and {r["from"], r["to"]} == {a, b}]


SYSTEM = """데이터베이스 설계에서 비어 있는 이름을 채운다. JSON만 쓴다.
- 이름은 뜻이 드러나는 영어 소문자, 낱말 사이는 _. 표 이름은 복수형. 예: 배송지 → shipping_address, 수강 신청 표 → enrollments
- '~했는지 여부'는 is_나 has_로 시작한다. 시각은 _at, 날짜는 _date로 끝난다.
- 종류는 그 칸에 들어갈 값에 맞게 고른다."""


def plan(sql: str, say: str, picked: str, fill: Callable[[str, str, dict], str]) -> dict:
    """{acts, doing: [말], note}. acts가 비면 note에 까닭"""
    import json
    say = " ".join((say or "").split())[:MAX_SAY]
    empty = lambda note: {"acts": [], "doing": [], "note": note}
    s = _Say(sql, picked)
    say = sql_label.join(say, s.db)
    clauses = _clauses(say)
    edits = re.search(rf"{_ADD}|{_DROP}|바꿔|바꾸|변경|고쳐|이어|잇|연결|끊|가리키|{_GONE.pattern}|걸어|막아|필수|꼭|겹치|중복|유일|비어|비우|비울|늘려|줄여", say)
    if not edits or _STOP.search(say) and not re.search(rf"(?:{_ADD}|{_DROP}|바꿔|이어|끊어)\S*?\s*(?:줘|주세요)", say) or re.search(r"SQL|쿼리", say, re.I):
        return empty("여기서는 표와 칸을 고치는 말만 알아들어요. 예: “주문 표에 배송지 칸 추가해줘”, “쿠폰을 회원이랑 이어줘”")
    before, whys = None, []
    for c in clauses:
        try:
            before = _read(s, c, before)
        except _No as why:
            whys.append(str(why))
    if not s.acts:
        return empty(" ".join(dict.fromkeys(whys)) or "무엇을 고칠지 찾지 못했어요. 예: “주문 표에 배송지 칸 추가해줘”")
    answers: dict = {}
    if s.blanks:
        form = {"type": "object", "required": list(s.blanks), "properties": {k: f for k, (_, f) in s.blanks.items()}}
        have = "\n".join(f"{t}({', '.join(cs)})" for t, cs in list(s.db.cols.items())[:40])
        user = f"[있는 표]\n{have}\n[부탁] {say}\n[채울 것]\n" + "\n".join(f"{k}: {q}" for k, (q, _) in s.blanks.items())
        try:
            answers = json.loads(fill(SYSTEM, user, form))
            if not all(k in answers for k in s.blanks):
                raise ValueError
        except (ValueError, TypeError):
            return empty("이번에는 알아듣지 못했어요. 표와 칸의 이름을 조금 더 적어 주세요.")
    return _finish(s, answers, whys)


def _finish(s: _Say, answers: dict, whys: list[str]) -> dict:
    acts: list[dict] = []
    for x in s.acts:
        if not isinstance(x, tuple):
            continue
        _, noun, made, key = x
        made["name"] = made["name"] or (answers[key] if made["solo"] else _plural(answers[key]))
    for x in s.acts:
        if isinstance(x, tuple):
            made = x[2]
            cols = [c(answers) for c in made["cols"]] or ([("name", KINDS["짧은 글"])] if _LIST.search(erd._singular(snake(made["name"]))) else []) + [("created_at", KINDS["날짜와 시각"])]
            if not made["cols"]:                   # 말하지 않은 칸은 지어내지 않는다
                whys.append(f"`{made['name']}`에 어떤 칸이 필요한지 말하지 않아서 기본 칸만 넣었어요. “{noun} 표 추가해줘. ○○이랑 ○○이 있어야 해”처럼 말하면 함께 넣어요.")
            seen, keep = {"id"}, []
            for n, ty in cols:
                if n.lower() not in seen and not re.search(r"_id$", n):
                    seen.add(n.lower())
                    keep.append({"name": n, "type": ty})
            acts.append({"op": "addTable", "name": made["name"], "columns": keep})
            acts += [{"op": "relation", "table": made["name"], "column": None, "to": t} for t in made["to"]]
        else:
            acts += x(answers)
    camel = lambda t: any(re.search(r"[a-z][A-Z]", c) for c in s.db.cols.get(t, {}))
    out = []
    for a in acts:
        if a.get("column") == NONE or a.get("cols") == [NONE]:
            whys.append(f"`{a['table']}`에서 말한 칸을 찾지 못했어요. 칸 이름을 그대로 적어 주세요.")
            continue
        if a["op"] == "add":
            if camel(a["table"]):
                a["column"] = re.sub(r"_([a-z])", lambda m: m.group(1).upper(), a["column"])
            if a["column"].lower() in {c.lower() for c in s.db.cols.get(a["table"], {})}:
                whys.append(f"`{a['table']}`에는 `{a['column']}` 칸이 이미 있어요.")
                continue
        if a["op"] == "addTable" and a["name"].lower() in {t.lower() for t in s.db.cols}:
            return {"acts": [], "doing": [], "note": f"`{a['name']}` 표가 이미 있어요."}
        if a not in out:
            out.append(a)
    note = " ".join(dict.fromkeys(whys))
    if not out:
        return {"acts": [], "doing": [], "note": note or "무엇을 고칠지 찾지 못했어요. 예: “주문 표에 배송지 칸 추가해줘”"}
    return {"acts": out[:60], "doing": [_tell(a) for a in out[:60]], "note": note}


def _tell(a: dict) -> str:
    t, c = a.get("table", ""), a.get("column", "")
    return {
        "index": lambda: f"`{t}`에서 `{', '.join(a['cols'])}`(으)로 빨리 찾게 인덱스를 만들어요", "cascade": lambda: f"`{a['id'].split('>')[-1]}`를 지우면 `{a['id'].split('.')[0]}`의 줄은 " + {"CASCADE": "함께 지워져요. 되살릴 수 없으니 조심하세요", "SET NULL": "남고, 번호만 비워져요", "RESTRICT": "그대로 있고, 지우는 쪽이 막혀요"}[a["how"]],
        "add": lambda: f"`{t}`에 `{c}` ({a['type']}) 칸을 넣어요", "dropColumn": lambda: f"`{t}`에서 `{c}` 칸을 지워요", "dropTable": lambda: f"`{t}` 표를 통째로 지워요", "renameTable": lambda: f"`{t}` 표 이름을 `{a['name']}`로 바꿔요",
        "rename": lambda: f"`{t}.{c}` 이름을 `{a['name']}`로 바꿔요", "type": lambda: f"`{t}.{c}` 타입을 {a['type']}로 바꿔요", "unique": lambda: f"`{t}`의 `{', '.join(a.get('cols', []))}` 값이 겹치지 않게 해요", "notnull": lambda: f"`{t}.{c}` 값을 꼭 적게 해요",
        "relation": lambda: f"`{t}`에서 `{a['to']}`로 이어요 (번호 칸이 없으면 새로 생겨요)", "dropRelation": lambda: f"`{a['id'].split('.')[0]}`와 `{a['id'].split('>')[-1]}`의 관계를 끊어요 (칸은 남아요)",
        "addTable": lambda: f"`{a['name']}` 표를 새로 만들어요" + (f" (칸: {', '.join(x['name'] for x in a['columns'])})" if a["columns"] else ""),
    }[a["op"]]()
