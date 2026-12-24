"""고른 학습 자료 저장 (PostgreSQL assistant_training). 사용자마다 따로. 뺀 것은 내용 없이 '다시 묻지 않기' 표시만 남긴다."""
from __future__ import annotations

import uuid

from database import pg

_DDL = """
CREATE TABLE IF NOT EXISTS assistant_training (
    user_id    TEXT        NOT NULL,
    id         UUID        NOT NULL,
    kept       BOOLEAN     NOT NULL,
    question   TEXT        NOT NULL DEFAULT '',
    answer     TEXT        NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
"""
MAX_KEPT = 3000


class Full(RuntimeError):
    """자료가 가득 찼다"""


def _cur():
    return pg.cursor(_DDL)


def undecided(user_id: str, limit: int = 400) -> list[dict]:
    """아직 정하지 않은 개인 공간의 질문·답 [{id, question, answer, vote}] — 최근 것부터. id는 질문 글의 번호."""
    with _cur() as cur:
        cur.execute("""
            SELECT u.id::text AS id, u.content AS question, a.content AS answer,
                   (SELECT f.is_positive FROM feedback_logs f WHERE f.user_id = %(u)s AND f.query = u.content AND f.answer = a.content
                    ORDER BY f.created_at DESC LIMIT 1) AS vote
            FROM chat_messages u
            JOIN LATERAL (SELECT m.content, m.sender_type FROM chat_messages m
                          WHERE m.session_id = u.session_id AND m.is_private AND m.id <> u.id AND m.created_at >= u.created_at
                          ORDER BY m.created_at, m.message_order LIMIT 1) a ON a.sender_type <> 'USER'
            WHERE u.user_id::text = %(u)s AND u.sender_type = 'USER' AND u.is_private
              AND NOT EXISTS (SELECT 1 FROM assistant_training t WHERE t.user_id = %(u)s AND t.id = u.id)
            ORDER BY u.created_at DESC LIMIT %(n)s""", {"u": user_id, "n": limit})
        return [dict(r) for r in cur.fetchall()]


def kept(user_id: str) -> list[dict]:
    with _cur() as cur:
        cur.execute("SELECT id::text AS id, question, answer FROM assistant_training WHERE user_id = %s AND kept ORDER BY updated_at DESC", (user_id,))
        return [dict(r) for r in cur.fetchall()]


def _mine(cur, user_id: str, item_id: str) -> bool:
    """내가 쓴 질문이거나 이미 내 자료인 번호인지."""
    cur.execute("SELECT 1 FROM chat_messages WHERE id = %s::uuid AND user_id::text = %s UNION ALL "
                "SELECT 1 FROM assistant_training WHERE id = %s::uuid AND user_id = %s LIMIT 1", (item_id, user_id, item_id, user_id))
    return cur.fetchone() is not None


_PUT = ("INSERT INTO assistant_training (user_id, id, kept, question, answer) VALUES (%s, %s::uuid, %s, %s, %s) "
        "ON CONFLICT (user_id, id) DO UPDATE SET kept = EXCLUDED.kept, question = EXCLUDED.question, answer = EXCLUDED.answer, updated_at = now()")


def keep(user_id: str, item_id: str | None, question: str, answer: str) -> str | None:
    """넣은 번호. 남의 번호면 None. item_id가 없으면 직접 쓴 것."""
    with _cur() as cur:
        if item_id and not _mine(cur, user_id, item_id):
            return None
        cur.execute("SELECT count(*) AS n FROM assistant_training WHERE user_id = %s AND kept", (user_id,))
        if cur.fetchone()["n"] >= MAX_KEPT:
            raise Full()
        item_id = item_id or str(uuid.uuid4())
        cur.execute(_PUT, (user_id, item_id, True, question, answer))
        return item_id


def drop(user_id: str, item_id: str) -> bool:
    with _cur() as cur:
        if not _mine(cur, user_id, item_id):
            return False
        cur.execute(_PUT, (user_id, item_id, False, "", ""))
        return True
