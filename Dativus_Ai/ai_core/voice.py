"""Dati 목소리 (개인용). 서버의 목소리 컨테이너(dati-voice)에 글을 보내고 소리를 흘려 받는다.

- 목소리 컨테이너 API: GET /speak?text=<300자 이하>&emotion=<감정> → audio/wav 스트리밍
  (16bit 모노 32kHz, 길이 칸이 0xFFFFFFFF인 WAV 머리말 뒤에 PCM 조각), GET /health
- 쓸 수 있는 사람은 VOICE_ALLOWED_USERS(쉼표로 나눈 user_id)에 적힌 계정뿐이다.
  목소리는 Fish Audio 무료 음성으로 학습한 개인용이라 다른 사용자에게 들려주지 않는다.
- 목소리 모델·기준 음성은 공개 저장소에 넣지 않는다 (docs/voice-server.md).
- 한 번 만든 소리는 캐시에 저장해 다음에는 바로 돌려준다.
- VOICE_URL이 비어 있으면 꺼진 것으로 본다.
"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
from typing import AsyncIterator, Optional

MAX_TEXT = 300  # 목소리 컨테이너의 상한과 같다
EMOTIONS = ["평소", "신남", "다정", "슬픔", "화남", "걱정", "놀람", "얀데레"]
DEFAULT_EMOTION = "평소"

# Dati 인격·말투 이름 → 감정. 모르는 이름은 평소
_ALIAS = {
    "default": "평소", "normal": "평소", "기본": "평소",
    "happy": "신남", "excited": "신남",
    "gentle": "다정", "kind": "다정",
    "sad": "슬픔", "sadness": "슬픔",
    "angry": "화남",
    "worry": "걱정", "worried": "걱정",
    "surprise": "놀람", "surprised": "놀람",
    "yandere": "얀데레",
}


def allowed_users(raw: Optional[str] = None) -> set[str]:
    raw = os.getenv("VOICE_ALLOWED_USERS", "") if raw is None else raw
    return {u.strip() for u in raw.split(",") if u.strip()}


def is_allowed(user_id: str, raw: Optional[str] = None) -> bool:
    return bool(user_id) and user_id in allowed_users(raw)


def pick_emotion(tone: Optional[str]) -> str:
    t = (tone or "").strip()
    if t in EMOTIONS:
        return t
    return _ALIAS.get(t.lower(), DEFAULT_EMOTION)


def clean_text(text: str) -> str:
    text = " ".join((text or "").split())
    return text[:MAX_TEXT]


def cache_key(text: str, emotion: str) -> str:
    # 목소리를 다시 학습하면 VOICE_MODEL_TAG를 바꿔서 예전 소리를 안 쓰게 한다
    raw = f"{os.getenv('VOICE_MODEL_TAG', 'v1')}\n{emotion}\n{text}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def cache_dir() -> Path:
    return Path(os.getenv("VOICE_CACHE_DIR", "/app/data/voice_cache"))


def voice_url() -> str:
    return os.getenv("VOICE_URL", "").rstrip("/")


def status(user_id: str) -> dict:
    """Dati 메뉴용. 허락된 계정이 아니면 켜져 있어도 꺼진 것처럼 답한다."""
    if not is_allowed(user_id) or not voice_url():
        return {"enabled": False}
    return {"enabled": True, "emotions": EMOTIONS, "default": DEFAULT_EMOTION}


async def stream(text: str, emotion: str) -> AsyncIterator[bytes]:
    """캐시에 있으면 그대로, 없으면 목소리 컨테이너에서 흘려 받으면서 그대로 넘기고 다 받으면 캐시에 쓴다.
    중간에 끊기면 캐시에 쓰지 않는다."""
    f = cache_dir() / f"{cache_key(text, emotion)}.wav"
    if f.is_file():
        yield f.read_bytes()
        return

    import httpx

    chunks: list[bytes] = []
    timeout = httpx.Timeout(float(os.getenv("VOICE_TIMEOUT", "60")), connect=5.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream("GET", f"{voice_url()}/speak",
                                 params={"text": text, "emotion": emotion}) as r:
            if r.status_code != 200:
                detail = (await r.aread())[:300].decode("utf-8", "replace")
                raise RuntimeError(f"목소리 서버 {r.status_code}: {detail}")
            async for c in r.aiter_bytes():
                if c:
                    chunks.append(c)
                    yield c

    try:
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(".part")
        tmp.write_bytes(b"".join(chunks))
        tmp.replace(f)
    except OSError:
        pass
