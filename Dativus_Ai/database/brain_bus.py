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
