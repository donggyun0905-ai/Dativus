"""할 일 저장 (PostgreSQL assistant_todos). 표는 처음 쓸 때 만든다. 모든 조회·수정에 user_id가 들어간다."""
from __future__ import annotations

import datetime as dt
import os
import threading
from contextlib import contextmanager

import psycopg2
import psycopg2.extras

MAX_OPEN = 200
_ready = False
_lock = threading.Lock()

_DDL = """
CREATE TABLE IF NOT EXISTS assistant_todos (
    id          BIGSERIAL PRIMARY KEY,
    user_id     TEXT        NOT NULL,
    text        TEXT        NOT NULL,
    due_at      TIMESTAMPTZ,
    timed       BOOLEAN     NOT NULL DEFAULT FALSE,
    repeat_rule TEXT        NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    notified_at TIMESTAMPTZ,
    done_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assistant_todos_open ON assistant_todos (user_id, due_at) WHERE done_at IS NULL;
"""
_COLS = "id, text, due_at AS at, timed, repeat_rule AS repeat"
_ORDER = "ORDER BY due_at NULLS LAST, id"


class Full(RuntimeError):
    """열린 할 일이 너무 많다"""


@contextmanager
def _cursor():
    global _ready
    conn = psycopg2.connect(dbname=os.getenv("DB_NAME", "dativus_db"), user=os.getenv("DB_USER", "postgres"),
                            password=os.getenv("DB_PASSWORD"), host=os.getenv("DB_HOST", "localhost"),
                            port=os.getenv("DB_PORT", "5432"), connect_timeout=5)
    try:
        with conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            if not _ready:
                with _lock:
                    cur.execute(_DDL)
                    _ready = True
            yield cur
    finally:
        conn.close()


def add(user_id: str, text: str, at: dt.datetime | None = None, timed: bool = False, repeat: str = "") -> dict:
    with _cursor() as cur:
        cur.execute("SELECT count(*) AS n FROM assistant_todos WHERE user_id = %s AND done_at IS NULL", (user_id,))
        if cur.fetchone()["n"] >= MAX_OPEN:
            raise Full()
        cur.execute(f"INSERT INTO assistant_todos (user_id, text, due_at, timed, repeat_rule) VALUES (%s, %s, %s, %s, %s) RETURNING {_COLS}",
                    (user_id, text, at, timed, repeat))
        return dict(cur.fetchone())


def open_items(user_id: str) -> list[dict]:
    with _cursor() as cur:
        cur.execute(f"SELECT {_COLS} FROM assistant_todos WHERE user_id = %s AND done_at IS NULL {_ORDER}", (user_id,))
        return [dict(r) for r in cur.fetchall()]


def finish(user_id: str, todo_id: int, now: dt.datetime) -> dict | None:
    """끝냄. 반복하는 일은 지우지 않고 다음 시각으로 넘긴다."""
    from ai_core.todos import next_time
    with _cursor() as cur:
        cur.execute(f"SELECT {_COLS} FROM assistant_todos WHERE id = %s AND user_id = %s AND done_at IS NULL FOR UPDATE", (todo_id, user_id))
        row = cur.fetchone()
        if not row:
            return None
        if row["repeat"] and row["at"]:
            cur.execute("UPDATE assistant_todos SET due_at = %s WHERE id = %s",
                        (next_time(row["at"].astimezone(now.tzinfo), row["repeat"], now), todo_id))
        else:
            cur.execute("UPDATE assistant_todos SET done_at = now() WHERE id = %s", (todo_id,))
        return dict(row)


def remove(user_id: str, todo_id: int) -> dict | None:
    with _cursor() as cur:
        cur.execute(f"DELETE FROM assistant_todos WHERE id = %s AND user_id = %s RETURNING {_COLS}", (todo_id, user_id))
        row = cur.fetchone()
        return dict(row) if row else None


def claim_due(user_id: str, now: dt.datetime) -> list[dict]:
    """시각이 된 알림을 한 번만 꺼낸다 (탭을 여러 개 열어도 한 곳에서만 울리게). 반복은 다음 시각으로 넘긴다."""
    from ai_core.todos import next_time
    with _cursor() as cur:
        cur.execute(f"SELECT {_COLS} FROM assistant_todos WHERE user_id = %s AND done_at IS NULL AND timed AND due_at <= %s "
                    f"AND notified_at IS NULL {_ORDER} LIMIT 20 FOR UPDATE SKIP LOCKED", (user_id, now))
        rows = [dict(r) for r in cur.fetchall()]
        for r in rows:
            if r["repeat"]:
                cur.execute("UPDATE assistant_todos SET due_at = %s WHERE id = %s",
                            (next_time(r["at"].astimezone(now.tzinfo), r["repeat"], now), r["id"]))
            else:
                cur.execute("UPDATE assistant_todos SET notified_at = now() WHERE id = %s", (r["id"],))
        return rows
