"""비서 담당: 할 일·알림·브리핑을 말과 저장소에 잇는다 (모델 없음). 말 알아듣기는 todos.py, 저장은 database/todo_store.py."""
from __future__ import annotations

from ai_core import briefing, quick, todos
from database import todo_store as store

DOWN = "지금은 할 일 목록을 열지 못했어요. 잠시 뒤 다시 말해 주세요."


def wants(query: str, user_id: str) -> bool:
    """비서가 맡을 말인지. '1번 끝', '보고서 끝냈어'는 맞는 할 일이 있을 때만 (다른 이야기일 수 있다)."""
    if briefing.is_briefing(query):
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


def due(user_id: str) -> list[dict]:
    now = quick.now()
    return [_view(t, now) for t in store.claim_due(user_id, now)]


def finish(user_id: str, todo_id: int) -> bool:
    return store.finish(user_id, todo_id, quick.now()) is not None


def remove(user_id: str, todo_id: int) -> bool:
    return store.remove(user_id, todo_id) is not None
