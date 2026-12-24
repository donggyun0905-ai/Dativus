"""학습 자료 고르기 — LoRA에 쓸 질문·답을 사람이 보고 고른다 (순수 함수, 테스트 있음). 저장은 database/training_store.py

자동으로 모으지 않는다. 학습한 파일에는 자료가 남고, 한 번 배운 비밀은 지울 수 없기 때문이다.
- 후보에서 빼는 것: 개인 기록·할 일 답, 코드가 쓴 답(비교·계획·ERD·안내…: 모델이 배울 것이 없다), 되묻기, 실패한 답
- 넣기 전에 비밀처럼 보이는 것을 찾아 막는다 (secrets). 이름·사정 같은 것은 코드가 못 알아보니 사람이 본다
"""
from __future__ import annotations

import json
import re

GOAL = 200
MAX_Q, MAX_A = 2000, 4000

_SECRETS = (
    ("이메일", re.compile(r"[\w.+-]+@[\w-]+\.[\w.]{2,}")),
    ("주민등록번호", re.compile(r"(?<!\d)\d{6}\s*-\s*[1-8]\d{6}(?!\d)")),
    ("카드 번호", re.compile(r"(?<!\d)(?:\d{4}[ -]){3}\d{4}(?!\d)")),
    ("전화번호", re.compile(r"(?<!\d)0\d{1,2}[ -.]?\d{3,4}[ -.]?\d{4}(?!\d)")),
    ("계좌 번호", re.compile(r"(?:계좌|입금)[^\n]{0,20}?\d[\d-]{8,}|(?<![\d-])(?!0\d{1,2}-)\d{3,6}-\d{2,6}-\d{4,8}(?![\d-])")),
    ("비밀번호·키", re.compile(r"(?:비밀\s*번호|비번|암호|password|passwd|pwd|secret|token|api[_ -]?key|토큰|인증\s*(?:번호|키))\s*(?:은|는|이|가)?\s*[:=은는이가]?\s*[\"'`]?(?=[^\s\"'`]*[\dA-Za-z])[^\s\"'`]{4,}", re.I)),
    ("비밀번호·키", re.compile(r"\b(?:sk|pk|ghp|gho|gsk|xox[abp]|glpat|AKIA|AIza|eyJ)[-_A-Za-z0-9]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY")),
    ("비밀번호·키", re.compile(r"(?<![\w/.-])(?=[A-Za-z0-9+/_-]*\d)(?=[A-Za-z0-9+/_-]*[A-Za-z])[A-Za-z0-9+/_-]{32,}={0,2}(?![\w/.-])")),
    ("IP 주소", re.compile(r"(?<![\d.])(?!127\.0\.0\.1|0\.0\.0\.0)(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")),
    ("집 주소", re.compile(r"[가-힣]{1,6}(?:시|도|구|군)\s+[가-힣0-9]{1,10}(?:로|길|동)\s*\d{1,4}")),
)


def secrets(*texts: str) -> list[str]:
    """비밀처럼 보이는 것의 종류 (값은 돌려주지 않는다)."""
    return list(dict.fromkeys(label for label, pat in _SECRETS if any(pat.search(t or "") for t in texts)))


_CREDIT_RE = re.compile(r"\n*^> 🪶 .*$", re.M)
_CITE_RE = re.compile(r"\s*\[(?:\d{1,2}|확인 필요)\]")
_NOT_ANSWER_RE = re.compile(r"^\s*(?:💬|⚠️|글을 함께 붙여 주세요|답을 한국어로 제대로|지금은 .{0,30}(?:못했어요|없어요))")


def clean_answer(text: str) -> str:
    """화면용 꼬리표(도우미 이름, 출처 번호)를 뗀다."""
    return _CITE_RE.sub("", _CREDIT_RE.sub("", text or "")).strip()


def usable(question: str, answer: str, own_path) -> bool:
    """own_path(질문): 전용 길(코드가 쓴 답)이 있는지."""
    from ai_core.private import is_private_turn
    q, a = (question or "").strip(), clean_answer(answer)
    return (len(q) >= 4 and 8 <= len(a) <= MAX_A and len(q) <= MAX_Q and not q.startswith("[skip]") and "[추가 정보:" not in q
            and not _NOT_ANSWER_RE.search(a) and not own_path(q) and not is_private_turn(q, a))


def pick(rows: list[dict], own_path, limit: int = 30) -> list[dict]:
    """후보 순서: 별로요(고쳐 주면 가장 도움이 된다) → 좋아요 → 나머지 최근 것. 같은 질문·답은 하나만."""
    seen, out = set(), []
    for r in rows:
        q, a = r["question"].strip(), clean_answer(r["answer"])
        if (q, a) in seen or not usable(q, r["answer"], own_path):
            continue
        seen.add((q, a))
        out.append({"id": r["id"], "question": q, "answer": a, "vote": r.get("vote"), "secrets": secrets(q, a)})
    rank = {False: 0, True: 1, None: 2}
    return sorted(out, key=lambda r: rank[r["vote"]])[:limit]


def check(question: str, answer: str, confirmed: bool) -> tuple[str, list[str]]:
    """(문제, 비밀 종류). 문제가 ''이면 넣어도 된다. confirmed: 사람이 '비밀이 아니에요'를 눌렀다."""
    q, a = (question or "").strip(), (answer or "").strip()
    if len(q) < 2 or len(a) < 2:
        return "질문과 답을 모두 적어 주세요.", []
    if len(q) > MAX_Q or len(a) > MAX_A:
        return f"너무 길어요. 질문은 {MAX_Q}자, 답은 {MAX_A}자까지예요.", []
    found = secrets(q, a)
    if found and not confirmed:
        return f"{', '.join(found)}처럼 보이는 것이 있어요. 지우거나 바꿔 주세요.", found
    return "", found


def to_jsonl(rows: list[dict], system: str) -> str:
    """학습 도구가 읽는 모양. 지시문과 '질문: ' 꼴을 실제 답할 때와 똑같이 맞춘다 (local_only.prompt)."""
    return "".join(json.dumps({"messages": [{"role": "system", "content": system}, {"role": "user", "content": f"질문: {r['question']}"},
                                            {"role": "assistant", "content": r["answer"]}]}, ensure_ascii=False) + "\n" for r in rows)
