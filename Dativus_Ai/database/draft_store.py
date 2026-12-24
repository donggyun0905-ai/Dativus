"""도우미 초안 저장 (PostgreSQL assistant_helper_drafts). 사용자마다 따로, 켠 도우미는 agents 표에 있다.

status: queued(만들 차례) → ready(권함) → on(켬) / dismissed(괜찮아요), 시험에서 떨어지면 failed
"""
from __future__ import annotations

import json

from database import pg

_DDL = """
CREATE TABLE IF NOT EXISTS assistant_helper_drafts (
    id         BIGSERIAL PRIMARY KEY,
    user_id    TEXT        NOT NULL,
    status     TEXT        NOT NULL,
    asked      BOOLEAN     NOT NULL DEFAULT FALSE,
    job        TEXT        NOT NULL DEFAULT '',
    questions  JSONB       NOT NULL DEFAULT '[]',
    result     JSONB       NOT NULL DEFAULT '{}',
    tries      INT         NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_helper_drafts_user ON assistant_helper_drafts (user_id, status);
"""
MAX_QUEUED = 3


def _cur():
    return pg.cursor(_DDL)


def queue(user_id: str, *, asked: bool, job: str = "", questions: list[str] = ()) -> bool:
    """줄 세우기. 이미 많이 기다리고 있으면 False."""
    with _cur() as cur:
        cur.execute("SELECT count(*) AS n FROM assistant_helper_drafts WHERE user_id = %s AND status = 'queued'", (user_id,))
        if cur.fetchone()["n"] >= MAX_QUEUED:
            return False
        cur.execute("INSERT INTO assistant_helper_drafts (user_id, status, asked, job, questions) VALUES (%s, 'queued', %s, %s, %s)",
                    (user_id, asked, job, json.dumps(list(questions), ensure_ascii=False)))
        return True


def take() -> dict | None:
    """다음에 만들 것 하나. 세 번 시도해도 끝나지 않은 것(중간에 서버가 꺼짐)은 그만둔다. 부탁받은 것 먼저."""
    with _cur() as cur:
        cur.execute("UPDATE assistant_helper_drafts SET status = 'failed', result = '{\"why\": \"시험을 끝내지 못함\"}', updated_at = now() "
                    "WHERE status = 'queued' AND tries >= 3")
        cur.execute("UPDATE assistant_helper_drafts SET tries = tries + 1, updated_at = now() WHERE id = "
                    "(SELECT id FROM assistant_helper_drafts WHERE status = 'queued' ORDER BY asked DESC, id LIMIT 1 FOR UPDATE SKIP LOCKED) "
                    "RETURNING id, user_id, asked, job, questions")
        row = cur.fetchone()
        return dict(row) if row else None


def finish(draft_id: int, ok: bool, result: dict) -> None:
    with _cur() as cur:
        cur.execute("UPDATE assistant_helper_drafts SET status = %s, result = %s, updated_at = now() WHERE id = %s AND status = 'queued'",
                    ("ready" if ok else "failed", json.dumps(result, ensure_ascii=False), draft_id))


def visible(user_id: str) -> list[dict]:
    """화면에 보일 것: 만드는 중, 권하는 것, 부탁했는데 떨어진 것(하루 동안)."""
    with _cur() as cur:
        cur.execute("SELECT id, status, asked, job, result FROM assistant_helper_drafts WHERE user_id = %s AND "
                    "(status = 'ready' OR (asked AND (status = 'queued' OR (status = 'failed' AND updated_at > now() - interval '1 day')))) "
                    "ORDER BY id DESC LIMIT 5", (user_id,))
        return [dict(r) for r in cur.fetchall()]


def decide(user_id: str, draft_id: int, on: bool) -> bool:
    with _cur() as cur:
        cur.execute("UPDATE assistant_helper_drafts SET status = %s, updated_at = now() WHERE id = %s AND user_id = %s "
                    "AND (status = 'ready' OR (status = 'failed' AND NOT %s))", ("on" if on else "dismissed", draft_id, user_id, on))
        return cur.rowcount == 1


def past_examples(user_id: str) -> list[str]:
    """전에 다룬 질문들 (켰든 거절했든 떨어졌든). 같은 것을 다시 권하지 않는다."""
    with _cur() as cur:
        cur.execute("SELECT questions, result FROM assistant_helper_drafts WHERE user_id = %s", (user_id,))
        return [q for r in cur.fetchall() for q in [*(r["questions"] or []), *((r["result"] or {}).get("examples") or [])]]


def last_offer_days(user_id: str) -> float | None:
    """먼저 권한 지 며칠 됐는지. 없으면 None."""
    with _cur() as cur:
        cur.execute("SELECT extract(epoch FROM now() - max(created_at)) / 86400 AS d FROM assistant_helper_drafts WHERE user_id = %s AND NOT asked", (user_id,))
        d = cur.fetchone()["d"]
        return float(d) if d is not None else None


def recent_questions(user_id: str, days: int = 60, limit: int = 300) -> list[dict]:
    """그 사용자가 AI에게 한 말 [{text, day}] — 최근 것부터. 팀원끼리의 대화방 글은 뺀다."""
    with _cur() as cur:
        cur.execute("SELECT content AS text, created_at::date::text AS day FROM chat_messages WHERE user_id::text = %s AND sender_type = 'USER' "
                    "AND is_private AND created_at > now() - %s * interval '1 day' ORDER BY created_at DESC LIMIT %s", (user_id, days, limit))
        return [dict(r) for r in cur.fetchall()]


def active_users(days: int = 2) -> list[str]:
    with _cur() as cur:
        cur.execute("SELECT DISTINCT user_id::text AS u FROM chat_messages WHERE user_id IS NOT NULL AND sender_type = 'USER' "
                    "AND created_at > now() - %s * interval '1 day'", (days,))
        return [r["u"] for r in cur.fetchall()]
