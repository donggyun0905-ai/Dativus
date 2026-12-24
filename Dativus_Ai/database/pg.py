"""AI 서버가 직접 쓰는 PostgreSQL 표 (할 일, 도우미 초안). 표는 처음 쓸 때 만든다."""
from __future__ import annotations

import os
import threading
from contextlib import contextmanager

import psycopg2
import psycopg2.extras

_ready: set[str] = set()
_lock = threading.Lock()


@contextmanager
def cursor(ddl: str = ""):
    """한 번의 거래. 오류가 나면 되돌린다. ddl은 프로세스마다 한 번만 돌린다."""
    conn = psycopg2.connect(dbname=os.getenv("DB_NAME", "dativus_db"), user=os.getenv("DB_USER", "postgres"),
                            password=os.getenv("DB_PASSWORD"), host=os.getenv("DB_HOST", "localhost"),
                            port=os.getenv("DB_PORT", "5432"), connect_timeout=5)
    try:
        if ddl and ddl not in _ready:
            with _lock, conn, conn.cursor() as cur:
                cur.execute(ddl)
            _ready.add(ddl)
        with conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            yield cur
    finally:
        conn.close()
