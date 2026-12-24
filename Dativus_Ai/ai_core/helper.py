"""비서 담당: 할 일·알림·브리핑을 말과 저장소에 잇는다 (모델 없음). 말 알아듣기는 todos.py, 저장은 database/todo_store.py."""
from __future__ import annotations

from ai_core import briefing, local_only, own_helpers, quick, todos
from database import todo_store as store

DOWN = "지금은 할 일 목록을 열지 못했어요. 잠시 뒤 다시 말해 주세요."


def wants(query: str, user_id: str) -> bool:
    """비서가 맡을 말인지. '1번 끝', '보고서 끝냈어'는 맞는 할 일이 있을 때만 (다른 이야기일 수 있다)."""
    if briefing.is_briefing(query) or own_helpers.asked_job(query) is not None:
        return True
    p = todos.parse(query, quick.now())
    if not p:
        return False
    if p["action"] not in ("done", "remove", "done_text"):
        return True
    try:
        return _target(store.open_items(user_id), p) is not None if user_id else False
    except Exception as e:
        print(f"🗒️ [비서] 할 일 읽기 실패: {type(e).__name__}")
        return False


def _target(rows: list[dict], p: dict) -> dict | None:
    if p["action"] == "done_text":
        return todos.match_text(rows, p["text"])
    return rows[p["nth"] - 1] if 1 <= p["nth"] <= len(rows) else None


def answer(query: str, user_id: str, is_private: bool, workspace_id: str = "") -> str:
    if not is_private:                  # 팀 채널의 답은 팀원 모두에게 간다
        return todos.TEAM_NOTICE
    now = quick.now()
    if (job := own_helpers.asked_job(query)) is not None:
        return ask_helper(user_id, job)
    if briefing.is_briefing(query):
        return briefing.text(brief(workspace_id, user_id))
    p = todos.parse(query, now) or {"action": "list", "range": ""}
    if p["action"] == "error":
        return p["text"]
    if not user_id:
        return "로그인한 뒤에 쓸 수 있어요."
    try:
        if p["action"] == "add":
            store.add(user_id, p["text"], p["at"], p["timed"], p["repeat"])
            return todos.added(p, now)
        rows = store.open_items(user_id)
        if p["action"] == "list":
            return todos.listing(rows, p["range"], now)
        t = _target(rows, p)
        if not t:
            return "그 번호의 할 일이 없어요. “할 일 보여줘”로 번호를 확인해 주세요."
        if p["action"] == "remove":
            store.remove(user_id, t["id"])
            return f"지웠어요: {t['text']}"
        store.finish(user_id, t["id"], now)
        left = len(rows) - (0 if t["repeat"] else 1)
        tail = "다음 알림은 그대로 있어요." if t["repeat"] else (f"남은 할 일은 {left}개예요." if left else "할 일을 모두 끝냈어요!")
        return f"끝! **{t['text']}** — {tail}"
    except store.Full:
        return f"할 일이 {store.MAX_OPEN}개로 가득 찼어요. 끝낸 일을 먼저 정리해 주세요."
    except Exception as e:
        print(f"🗒️ [비서] 저장소 오류: {type(e).__name__}")
        return DOWN


def brief(workspace_id: str, user_id: str) -> dict:
    return briefing.make(workspace_id, user_id, quick.now(), store.open_items)


# ── 도우미 (own_helpers.py, helper_lab.py) ───────────────────

def ask_helper(user_id: str, job: str) -> str:
    from ai_core import helper_lab
    from database import draft_store
    if not job:
        return own_helpers.ASK_JOB
    if not local_only.on():
        return "도우미 만들기는 로컬 모델만 쓰는 개인 모드에서 할 수 있어요."
    if not user_id:
        return "로그인한 뒤에 쓸 수 있어요."
    try:
        if not draft_store.queue(user_id, asked=True, job=job):
            return "만들고 있는 도우미가 이미 여러 개예요. 끝나면 다시 말해 주세요."
    except Exception as e:
        print(f"🧑‍🔬 [도우미] 줄 세우기 실패: {type(e).__name__}")
        return "지금은 도우미를 만들 수 없어요. 잠시 뒤 다시 말해 주세요."
    helper_lab.wake()
    return (f"**{job}** 도우미를 만들어 볼게요. 예시 질문으로 시험해서 통과하면 왼쪽 ‘커스텀 에이전트’ 칸에 보여 드려요. "
            "보통 1~3분 걸리고, 켜기를 눌러야 쓰기 시작해요.")


def helper_drafts(user_id: str) -> list[dict]:
    from database import draft_store
    out = []
    for d in draft_store.visible(user_id):
        r = d["result"] or {}
        out.append({"id": d["id"], "status": d["status"], "asked": d["asked"], "job": r.get("job") or d["job"],
                    **{k: r.get(k) for k in ("name", "style", "description", "threshold", "numbers", "sample", "why")},
                    "examples": (r.get("examples") or [])[:3]})
    return out


def decide_helper(user_id: str, draft_id: int, on: bool) -> bool:
    from database import draft_store
    return draft_store.decide(user_id, draft_id, on)


# ── 학습 자료 고르기 (training_data.py) ───────────────────────

def _own_path(q: str) -> bool:
    from ai_core import nodes
    return nodes.has_own_path(q) or wants(q, "")


def training(user_id: str) -> dict:
    from ai_core import training_data as td
    from database import training_store
    todo, kept = td.pick(training_store.undecided(user_id), _own_path), training_store.kept(user_id)
    return {"goal": td.GOAL, "candidates": todo, "kept": kept}


def keep_training(user_id: str, item_id: str | None, question: str, answer: str, confirmed: bool) -> dict:
    """{id} 또는 {problem, secrets}. 없는 번호면 {}."""
    from ai_core import training_data as td
    from database import training_store
    problem, found = td.check(question, answer, confirmed)
    if problem:
        return {"problem": problem, "secrets": found}
    try:
        saved = training_store.keep(user_id, item_id, question.strip(), answer.strip())
    except training_store.Full:
        return {"problem": f"자료가 {training_store.MAX_KEPT}개로 가득 찼어요.", "secrets": []}
    return {"id": saved} if saved else {}


def drop_training(user_id: str, item_id: str) -> bool:
    from database import training_store
    return training_store.drop(user_id, item_id)


def export_training(user_id: str) -> str:
    from ai_core import training_data as td
    from database import training_store
    return td.to_jsonl(training_store.kept(user_id), local_only._BASE)


# ── 화면(할 일 칸)용 ──────────────────────────────────────────

def _view(t: dict, now) -> dict:
    return {"id": t["id"], "text": t["text"], "when": todos.when_text(t["at"], t["timed"], t["repeat"], now),
            "late": todos.is_late(t, now), "timed": t["timed"], "repeat": bool(t["repeat"])}


def items(user_id: str) -> list[dict]:
    now = quick.now()
    return [_view(t, now) for t in store.open_items(user_id)]


def add_from_box(user_id: str, text: str) -> dict:
    """할 일 칸에 적은 말. '내일 3시 회의'면 시각까지, 아니면 글만."""
    now = quick.now()
    text = " ".join((text or "").split())[:todos.MAX_TEXT]
    if not text:
        raise ValueError("할 일을 적어 주세요.")
    p = todos.parse(f"할 일: {text}", now) or {"action": "add", "text": text, "at": None, "timed": False, "repeat": ""}
    if p["action"] != "add":
        raise ValueError(p.get("text") or "알아듣지 못했어요.")
    try:
        return _view(store.add(user_id, p["text"], p["at"], p["timed"], p["repeat"]), now)
    except store.Full:
        raise ValueError(f"할 일이 {store.MAX_OPEN}개로 가득 찼어요.")


def _from_ms(ms: float, now):
    import datetime as dt
    return dt.datetime.fromtimestamp(ms / 1000, tz=now.tzinfo)


def sync_list(user_id: str) -> dict:
    """데스크톱용 목록. at은 1970년부터의 밀리초. owner로 계정이 바뀐 것을 알아본다 (번호 자체는 안 준다)."""
    import hashlib
    return {"owner": hashlib.sha256(user_id.encode()).hexdigest()[:16],
            "items": [{"id": t["id"], "text": t["text"], "at": int(t["at"].timestamp() * 1000) if t["at"] else None,
                       "timed": t["timed"], "repeat": t["repeat"], "rang": bool(t.get("rang"))} for t in store.open_items(user_id)]}


def sync_add(user_id: str, key: str, text: str, at_ms: float | None) -> dict:
    """데스크톱이 이미 알아들은 할 일. 글을 다시 풀이하지 않는다."""
    now = quick.now()
    text = " ".join((text or "").split())[:todos.MAX_TEXT]
    if not text or not key:
        raise ValueError("할 일을 적어 주세요.")
    try:
        t = store.add(user_id, text, _from_ms(at_ms, now) if at_ms else None, bool(at_ms), "", key=key[:80])
    except store.Full:
        raise ValueError(f"할 일이 {store.MAX_OPEN}개로 가득 찼어요.")
    except (OverflowError, OSError):
        raise ValueError("없는 시각이에요.")
    return {"id": t["id"]}


def sync_rang(user_id: str, todo_id: int, at_ms: float) -> bool:
    now = quick.now()
    return store.rang(user_id, todo_id, _from_ms(at_ms, now), now)


def due(user_id: str) -> list[dict]:
    now = quick.now()
    return [_view(t, now) for t in store.claim_due(user_id, now)]


def finish(user_id: str, todo_id: int) -> bool:
    return store.finish(user_id, todo_id, quick.now()) is not None


def remove(user_id: str, todo_id: int) -> bool:
    return store.remove(user_id, todo_id) is not None
