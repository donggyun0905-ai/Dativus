# database/brain_bus.py
"""
Brain_Data 연결 통로 — 대화 한 턴을 Kafka 토픽으로 보낸다.

Dativus(판단·실행)와 Brain_Data(주의·기억 정리)는 레포를 따로 두고
Kafka 토픽 하나를 약속(계약)으로 삼아 연결한다.

메시지 형식은 Brain_Data의 `databrain.wire`와 같다 (ADR-0005):

    key   = workspace_id
    value = workspace_id \t event_id \t event_ms \t ingest_ms \t {본문 JSON}

event_ms는 대화 턴이 저장된 시각(에피소드 ts), ingest_ms는 Kafka로 보낸 시각이다.

PyFlink KafkaSource는 키·헤더를 못 읽으므로, 거르는 단계가 머리말만 읽고
판단할 수 있도록 값 앞에 머리말을 둔다. 본문 스키마는 `EPISODE_SCHEMA_VERSION`으로 관리한다.

환경 변수
- BRAIN_KAFKA_BOOTSTRAP : 비어 있으면 발행하지 않는다 (기본: 꺼짐)
- BRAIN_EPISODE_TOPIC   : 기본 "dativus.episodes"

발행 실패는 대화 응답을 절대 막지 않는다. 경고만 남기고 넘어간다.
"""
from __future__ import annotations

import json
import os
import threading
import time
import uuid
from typing import Any

SEP = "\t"
EPISODE_SCHEMA_VERSION = 1
DEFAULT_TOPIC = "dativus.episodes"

_lock = threading.Lock()
_producer = None
_producer_failed = False


def is_enabled() -> bool:
    return bool(os.getenv("BRAIN_KAFKA_BOOTSTRAP", "").strip())


def topic() -> str:
    return os.getenv("BRAIN_EPISODE_TOPIC", DEFAULT_TOPIC).strip() or DEFAULT_TOPIC


def encode(key_id: str, event_id: str, event_ms: int, ingest_ms: int, payload: dict[str, Any]) -> bytes:
    """databrain.wire.encode와 같은 형식 (머리말 5칸). 탭 문자는 머리말에 들어갈 수 없다."""
    k, e = str(key_id), str(event_id)
    if SEP in k or SEP in e:
        raise ValueError("key_id/event_id에 탭 문자가 들어갈 수 없음")
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return SEP.join((k, e, str(int(event_ms)), str(int(ingest_ms)), body)).encode("utf-8")


def build_episode_message(
    workspace_id: str,
    episode: dict,
    *,
    user_id: str = "",
    agent: str = "",
    event_id: str | None = None,
    ingest_ms: int | None = None,
) -> tuple[bytes, bytes]:
    """(key, value) 바이트 쌍을 만든다. 순수 함수라 브로커 없이 테스트할 수 있다."""
    event_id = event_id or uuid.uuid4().hex
    ingest_ms = int(time.time() * 1000) if ingest_ms is None else int(ingest_ms)
    payload = {
        "v": EPISODE_SCHEMA_VERSION,
        "workspace_id": workspace_id,
        "user_id": user_id,
        "agent": agent,
        "ts": episode.get("ts"),
        "user": episode.get("user", ""),
        "ai": episode.get("ai", ""),
    }
    ts = episode.get("ts")
    event_ms = int(float(ts) * 1000) if ts else ingest_ms
    return workspace_id.encode("utf-8"), encode(workspace_id, event_id, event_ms, ingest_ms, payload)


def _get_producer():
    """confluent_kafka Producer를 한 번만 만든다. 패키지가 없거나 실패하면 None."""
    global _producer, _producer_failed
    if _producer is not None or _producer_failed:
        return _producer
    with _lock:
        if _producer is not None or _producer_failed:
            return _producer
        try:
            from confluent_kafka import Producer  # 선택 의존성
            _producer = Producer({
                "bootstrap.servers": os.environ["BRAIN_KAFKA_BOOTSTRAP"],
                "linger.ms": 50,
                "enable.idempotence": True,
            })
        except Exception as e:  # 패키지 없음, 설정 오류 등
            _producer_failed = True
            print(f"🧠 [BrainBus] Kafka 발행기 생성 실패 → 발행 끔: {e}")
    return _producer


def publish_episode(workspace_id: str, episode: dict | None, *, user_id: str = "", agent: str = "") -> bool:
    """에피소드 1건을 발행한다. 보냈으면 True. 꺼져 있거나 실패하면 False."""
    if not episode or not workspace_id or not is_enabled():
        return False
    producer = _get_producer()
    if producer is None:
        return False
    try:
        key, value = build_episode_message(workspace_id, episode, user_id=user_id, agent=agent)
        producer.produce(topic(), key=key, value=value)
        producer.poll(0)
        return True
    except Exception as e:
        print(f"🧠 [BrainBus] 발행 실패 (응답에는 영향 없음): {e}")
        return False


# ── 창 찾기 2: 맨 앞 창·탭 사용 구간 ─────────────────────────────
# Dati가 "어느 창·탭을 몇 시부터 몇 시까지" 본 구간을 Brain_Data로 보낸다.
# 본문 스키마 (v=1):
#   {v, workspace_id, user_id, app, title, host, category, profile, browser, start_ms, end_ms}
# event_ms = end_ms (구간이 끝난 시각), event_id = 같은 구간이면 같은 값 (중복 제거용)
ACTIVITY_SCHEMA_VERSION = 1
DEFAULT_ACTIVITY_TOPIC = "dativus.activity"
ACTIVITY_CATEGORIES = {"work", "ai_chat", "video", "game", "other"}


def activity_topic() -> str:
    return os.getenv("BRAIN_ACTIVITY_TOPIC", DEFAULT_ACTIVITY_TOPIC).strip() or DEFAULT_ACTIVITY_TOPIC


def clean_segment(seg: dict) -> dict | None:
    """앱에서 온 구간을 다듬는다. 이상하면 None. 페이지 주소 전체나 본문은 받지 않는다."""
    try:
        start, end = int(seg.get("start_ms")), int(seg.get("end_ms"))
    except (TypeError, ValueError):
        return None
    if start <= 0 or end < start or end - start > 24 * 3600 * 1000:
        return None
    cat = str(seg.get("category") or "other")
    return {
        "app": str(seg.get("app") or "")[:80],
        "title": str(seg.get("title") or "")[:300],
        "host": str(seg.get("host") or "")[:120],
        "category": cat if cat in ACTIVITY_CATEGORIES else "other",
        "profile": str(seg.get("profile") or "")[:60],
        "browser": str(seg.get("browser") or "")[:30],
        "start_ms": start,
        "end_ms": end,
    }


def build_activity_message(workspace_id: str, seg: dict, *, user_id: str = "",
                           ingest_ms: int | None = None) -> tuple[bytes, bytes]:
    ingest_ms = int(time.time() * 1000) if ingest_ms is None else int(ingest_ms)
    # 같은 구간을 다시 보내도(재시도, 진행 중 구간의 중간 보고) 같은 event_id → Brain_Data가 마지막 것만 남긴다.
    # 탭 제목은 구간 중에 바뀔 수 있어(영상 넘김 등) 열쇠에서 뺀다
    event_id = uuid.uuid5(uuid.NAMESPACE_URL, f"{workspace_id}|{seg['app']}|{seg['start_ms']}").hex
    payload = {"v": ACTIVITY_SCHEMA_VERSION, "workspace_id": workspace_id, "user_id": user_id, **seg}
    return workspace_id.encode("utf-8"), encode(workspace_id, event_id, seg["end_ms"], ingest_ms, payload)


def publish_activity(workspace_id: str, segments: list[dict], *, user_id: str = "") -> int:
    """구간 여러 개를 발행한다. 보낸 개수. 꺼져 있으면 0."""
    if not workspace_id or not segments or not is_enabled():
        return 0
    producer = _get_producer()
    if producer is None:
        return 0
    sent = 0
    for seg in segments:
        try:
            key, value = build_activity_message(workspace_id, seg, user_id=user_id)
            producer.produce(activity_topic(), key=key, value=value)
            sent += 1
        except Exception as e:
            print(f"🧠 [BrainBus] 활동 발행 실패: {e}")
    producer.poll(0)
    return sent
