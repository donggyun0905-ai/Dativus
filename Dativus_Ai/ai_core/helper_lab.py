"""도우미 시험실: 초안을 만들고(칸은 코드가), 도우미 없이/있이 답을 견줘 보고, 통과한 것만 권한다.

- 뒤에서 한 번에 하나씩, 사용자가 대화하는 동안에는 멈춘다 (모델 자리가 하나뿐이다)
- 개인 모드(로컬 모델)에서만 돈다. 지난 질문을 밖으로 보내지 않는다
- 여기서는 아무것도 켜지 않는다. 켜는 것은 화면에서 사람이 누를 때 (agents 표에 저장)
"""
from __future__ import annotations

import json
import threading
import time

from ai_core import code_check, local_only, own_helpers

IDLE_ASKED, IDLE_SCAN = 5, 600     # 초. 부탁받은 것은 답이 끝나면 곧, 스스로 찾는 일은 10분 조용할 때
SCAN_EVERY = 24 * 3600
ON_TOPIC = 0.5                     # 질문과 답의 비슷함. 이만하면 질문 낱말을 되풀이하지 않았어도 벗어난 것이 아니다
OFFER_EVERY_DAYS = 7               # 먼저 권하는 것은 일주일에 하나까지
_busy = 0
_last = 0.0                        # 마지막 대화 시각. 켠 직후에는 바로 찾지 않게 start()가 지금으로 둔다
_guard = threading.Lock()
_wake = threading.Event()


class chatting:
    """대화 한 번을 감싼다: with helper_lab.chatting(): …"""

    def __enter__(self):
        global _busy
        with _guard:
            _busy += 1

    def __exit__(self, *exc):
        global _busy, _last
        with _guard:
            _busy -= 1
            _last = time.time()


def idle_for() -> float:
    return 0.0 if _busy else time.time() - _last


def _wait_idle(sec: float) -> None:
    while idle_for() < sec:
        time.sleep(1)


def wake() -> None:
    _wake.set()


# ── 한 건 만들기 ──────────────────────────────────────────────

def neutral_questions() -> list[str]:
    """상관없는 질문 묶음 = 평가 세트의 질문들."""
    from evalset import scoring
    import pathlib
    out = set()
    for p in sorted(pathlib.Path(scoring.__file__).parent.glob("cases*.jsonl")):
        out |= {json.loads(ln)["query"] for ln in p.read_text(encoding="utf-8").splitlines() if ln.strip()}
    return sorted(out)


def build(job: str, questions: list[str], asked: bool, *, answer, encode, neutral: list[str]) -> tuple[bool, dict]:
    """(통과, 결과). answer(question, rule) → str, encode(list) → 벡터.
    되풀이된 질문은 그 질문으로, 말로 부탁받은 일은 종류별 글감으로 시험한다."""
    spec = own_helpers.make_spec(job, questions)
    examples = questions[:6] or own_helpers.exam(job)
    if not spec:
        return False, {"why": "맡길 수 없는 일", "examples": examples}
    rule = own_helpers.rule_text(spec)
    near = (encode(neutral) @ encode(examples).T).max(axis=1)
    far = [n for n, s in zip(neutral, near) if s < 0.85]         # 평가 세트에 같은 질문이 있으면 뺀다
    th = own_helpers.threshold(examples, far, encode)
    runs = []
    for q in examples[:3]:
        base, helped = answer(q, ""), answer(q, rule)
        checked = code_check.check(helped) if code_check.enabled() else {"errors": []}     # 코드가 든 답은 샌드박스에서 돌려 본다
        v = encode([q, base or "-", helped or "-"])
        runs.append({"question": q, "base": base, "helper": helped, "code_ok": not checked["errors"],
                     "on_topic": float(v[0] @ v[2]) >= min(ON_TOPIC, float(v[0] @ v[1]) - 0.15)})
    ok, why, nums = own_helpers.verdict(spec, runs, th, asked)
    score = lambda r, k: sum(own_helpers.measure(spec, r[k], r["question"]).values())
    best = max(runs, key=lambda r: score(r, "helper") - score(r, "base"))
    return ok, {"name": spec["name"], "job": spec["job"], "style": " · ".join([spec["kind"], spec["length"], spec["shape"]]),
                "description": own_helpers.to_text(spec, examples), "threshold": th[0], "examples": examples, "numbers": nums, "why": why,
                "sample": {k: best[k][:600] for k in ("question", "base", "helper")}}


def _run_one(row: dict) -> None:
    from ai_core import nodes

    def answer(q: str, rule: str) -> str:
        _wait_idle(IDLE_ASKED)
        return nodes._local_answer("general", q, show=False, helper=rule)

    t0 = time.time()
    try:
        ok, result = build(row["job"], row["questions"], row["asked"], answer=answer, encode=nodes.encode_texts, neutral=neutral_questions())
    except Exception as e:  # noqa: BLE001
        print(f"🧑‍🔬 [도우미] 시험 중 오류: {type(e).__name__}")
        ok, result = False, {"why": "시험 중 오류"}
    from database import draft_store
    draft_store.finish(row["id"], ok, result)
    print(f"🧑‍🔬 [도우미] {'통과 → 권함' if ok else '버림: ' + result.get('why', '')} ({time.time() - t0:.0f}초) {result.get('numbers', '')}")


# ── 되풀이된 질문 찾기 (하루 한 번) ───────────────────────────

def worth_helping(q: str) -> bool:
    """이미 전용 길이 있는 질문(할 일·기록·비교·계획·ERD·추천·링크·날짜)과 되물을 질문은 뺀다."""
    from ai_core import clarify, helper, nodes
    q = q.strip()
    return 6 <= len(q) <= 400 and not nodes.has_own_path(q) and not helper.wants(q, "") and not clarify.needs_clarify(q, 0)


def scan_user(user_id: str) -> bool:
    """되풀이된 질문이 있으면 하나만 줄 세운다."""
    from ai_core import nodes
    from database import draft_store
    days = draft_store.last_offer_days(user_id)
    if days is not None and days < OFFER_EVERY_DAYS:
        return False
    rows = [r for r in draft_store.recent_questions(user_id) if worth_helping(r["text"])]
    past = draft_store.past_examples(user_id)
    for group in own_helpers.clusters(rows, nodes.encode_texts):
        texts = list(dict.fromkeys(m["text"][:300] for m in group))
        if len(texts) < own_helpers.MIN_SAME:
            continue
        if past and float(own_helpers.alike(texts[:3], past, nodes.encode_texts).max()) >= own_helpers.SIM_SAME:
            continue
        return draft_store.queue(user_id, asked=False, questions=texts[:6])
    return False


def _loop() -> None:
    from database import draft_store
    scanned = 0.0
    while True:
        _wake.wait(30)
        _wake.clear()
        try:
            while row := draft_store.take():
                _run_one(row)
            if time.time() - scanned > SCAN_EVERY and idle_for() > IDLE_SCAN:
                scanned = time.time()
                found = sum(scan_user(u) for u in draft_store.active_users())
                print(f"🧑‍🔬 [도우미] 되풀이된 질문 살펴봄: 새 초안 {found}개")
        except Exception as e:  # noqa: BLE001 - DB가 잠깐 안 되어도 다음 번에
            print(f"🧑‍🔬 [도우미] 쉬어 감: {type(e).__name__}")
            time.sleep(60)


def start() -> None:
    global _last
    if not local_only.on():
        return
    _last = time.time()
    threading.Thread(target=_loop, name="helper-lab", daemon=True).start()
