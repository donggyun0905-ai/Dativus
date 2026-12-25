"""ERD 편집 화면의 저장 (PostgreSQL erd_docs). 원본은 SQL 글이고 layout은 표의 자리뿐이다. 모든 조회·수정에 user_id가 들어간다."""
from __future__ import annotations

import json

from database import pg

MAX_DOCS = 100

_DDL = """
CREATE TABLE IF NOT EXISTS erd_docs (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    TEXT        NOT NULL,
    title      TEXT        NOT NULL,
    sql        TEXT        NOT NULL DEFAULT '',
    layout     JSONB       NOT NULL DEFAULT '{}',
    version    INT         NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE erd_docs ADD COLUMN IF NOT EXISTS ignored JSONB NOT NULL DEFAULT '[]';
ALTER TABLE erd_docs ADD COLUMN IF NOT EXISTS extra JSONB NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS erd_docs_mine ON erd_docs (user_id, updated_at DESC);
"""
_FULL = "id::text AS id, title, sql, layout, ignored, extra, version, extract(epoch FROM updated_at) AS at"


class Full(RuntimeError):
    """저장한 ERD가 너무 많다"""


def listing(user_id: str) -> list[dict]:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT id::text AS id, title, (SELECT count(*) FROM regexp_matches(sql, 'create\\s+table', 'gi')) AS tables, extract(epoch FROM updated_at) AS at "
                    "FROM erd_docs WHERE user_id = %s ORDER BY updated_at DESC", (user_id,))
        return [{**r, "at": float(r["at"])} for r in cur.fetchall()]


def create(user_id: str, title: str, sql: str, layout: dict, ignored: list[str] = (), extra: dict | None = None) -> dict:
    with pg.cursor(_DDL) as cur:
        cur.execute("SELECT count(*) AS n FROM erd_docs WHERE user_id = %s", (user_id,))
        if cur.fetchone()["n"] >= MAX_DOCS:
            raise Full()
        cur.execute(f"INSERT INTO erd_docs (user_id, title, sql, layout, ignored, extra) VALUES (%s, %s, %s, %s, %s, %s) RETURNING {_FULL}", (user_id, title, sql, json.dumps(layout), json.dumps(list(ignored)), json.dumps(extra or {})))
        return _row(cur.fetchone())


def get(user_id: str, doc_id: str) -> dict | None:
    with pg.cursor(_DDL) as cur:
        cur.execute(f"SELECT {_FULL} FROM erd_docs WHERE id = %s AND user_id = %s", (doc_id, user_id))
        return _row(cur.fetchone())


def save(user_id: str, doc_id: str, title: str, sql: str, layout: dict, ignored: list[str], version: int, extra: dict | None = None) -> dict | None:
    """extra가 없으면 있던 것을 그대로 둔다. version은 화면이 마지막으로 본 번호. 그사이 다른 창에서 고쳤으면 덮지 않고 {conflict: 지금 것}을 돌려준다."""
    with pg.cursor(_DDL) as cur:
        cur.execute(f"UPDATE erd_docs SET title = %s, sql = %s, layout = %s, ignored = %s, extra = COALESCE(%s, extra), version = version + 1, updated_at = now() WHERE id = %s AND user_id = %s AND version = %s RETURNING {_FULL}",
                    (title, sql, json.dumps(layout), json.dumps(ignored), json.dumps(extra) if extra is not None else None, doc_id, user_id, version))
        if row := cur.fetchone():
            return _row(row)
        cur.execute(f"SELECT {_FULL} FROM erd_docs WHERE id = %s AND user_id = %s", (doc_id, user_id))
        now = _row(cur.fetchone())
        return {"conflict": now} if now else None


def remove(user_id: str, doc_id: str) -> bool:
    with pg.cursor(_DDL) as cur:
        cur.execute("DELETE FROM erd_docs WHERE id = %s AND user_id = %s", (doc_id, user_id))
        return cur.rowcount == 1


def _row(row) -> dict | None:
    return {**row, "at": float(row["at"])} if row else None
