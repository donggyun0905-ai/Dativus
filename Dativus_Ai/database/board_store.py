"""대시보드의 저장 (PostgreSQL board_docs). 카드의 설정만 담는다. SQL은 화면이 만들고 서버는 돌리지 않는다. 모든 조회·수정에 user_id가 들어간다."""
from __future__ import annotations

import json

from database import pg

MAX_DOCS = 100

_DDL = """
CREATE TABLE IF NOT EXISTS board_docs (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    TEXT        NOT NULL,
    title      TEXT        NOT NULL,
    source     TEXT        NOT NULL,
    doc        JSONB       NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS board_docs_mine ON board_docs (user_id, updated_at DESC);
"""
_FULL = "id::text AS id, title, source, doc"


class Full(RuntimeError):
    """저장한 대시보드가 너무 많다"""


def listing(user_id: str) -> list[dict]:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT id::text AS id, title, source, jsonb_array_length(doc->'cards') AS cards FROM board_docs WHERE user_id = %s ORDER BY updated_at DESC", (user_id,))
        return [dict(r) for r in cur.fetchall()]


def get(user_id: str, board_id: str) -> dict | None:
    with pg.cursor(_DDL) as cur:
        cur.execute(f"SELECT {_FULL} FROM board_docs WHERE user_id = %s AND id = %s", (user_id, board_id))
        row = cur.fetchone()
        return dict(row) if row else None


def create(user_id: str, title: str, source: str, doc: dict) -> dict:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT count(*) AS n FROM board_docs WHERE user_id = %s", (user_id,))
        if cur.fetchone()["n"] >= MAX_DOCS:
            raise Full
        cur.execute(f"INSERT INTO board_docs (user_id, title, source, doc) VALUES (%s, %s, %s, %s::jsonb) RETURNING {_FULL}", (user_id, title, source, json.dumps(doc, ensure_ascii=False)))
        return dict(cur.fetchone())


def save(user_id: str, board_id: str, title: str, source: str, doc: dict) -> bool:
    with pg.cursor(_DDL) as cur:
        cur.execute("UPDATE board_docs SET title = %s, source = %s, doc = %s::jsonb, updated_at = now() WHERE user_id = %s AND id = %s", (title, source, json.dumps(doc, ensure_ascii=False), user_id, board_id))
        return cur.rowcount > 0


def drop(user_id: str, board_id: str) -> bool:
    with pg.cursor(_DDL) as cur:
        cur.execute("DELETE FROM board_docs WHERE user_id = %s AND id = %s", (user_id, board_id))
        return cur.rowcount > 0
