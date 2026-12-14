"""Dati 목소리 (개인용). 서버에서 돌아가는 GPT-SoVITS api_v2에 글을 보내고 소리를 흘려 받는다.

- 쓸 수 있는 사람은 VOICE_ALLOWED_USERS(쉼표로 나눈 user_id)에 적힌 계정뿐이다.
  목소리는 Fish Audio 무료 음성으로 학습한 개인용이라 다른 사용자에게 들려주지 않는다.
- 감정(tone)마다 기준 음성과 그 대사를 tones.json에 적는다. 이 파일과 목소리 파일은
  공개 저장소에 넣지 않고 서버의 목소리 폴더에만 둔다 (docs/voice-server.md).
- 한 번 만든 소리는 캐시에 저장해 다음에는 바로 돌려준다.
- VOICE_URL이나 tones.json이 없으면 꺼진 것으로 본다.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import AsyncIterator, Optional

MAX_TEXT = 300  # 한 번에 읽을 글자 수 상한. Dati 말풍선은 짧다


def allowed_users(raw: Optional[str] = None) -> set[str]:
    raw = os.getenv("VOICE_ALLOWED_USERS", "") if raw is None else raw
    return {u.strip() for u in raw.split(",") if u.strip()}


def is_allowed(user_id: str, raw: Optional[str] = None) -> bool:
    return bool(user_id) and user_id in allowed_users(raw)


def load_tones(path: Optional[str] = None) -> dict:
    """tones.json 예시:
    {"params": {"streaming_mode": true, "media_type": "wav"},
     "tones": {"평소": {"ref_audio_path": "/srv/voice/ref/normal.mp3", "prompt_text": "찾았어. ..."}, ...}}
    params는 모든 요청에 더해지는 api_v2 설정이다 (속도 설정을 서버에서 바꿀 수 있게)."""
    p = Path(path or os.getenv("VOICE_TONES_FILE", "/app/voice/tones.json"))
    if not p.is_file():
        return {}
    data = json.loads(p.read_text(encoding="utf-8"))
    tones = data.get("tones") or {}
    if not isinstance(tones, dict) or not tones:
        return {}
    return {"params": data.get("params") or {}, "tones": tones, "default": data.get("default") or next(iter(tones))}


def clean_text(text: str) -> str:
    text = " ".join((text or "").split())
    return text[:MAX_TEXT]


def pick_tone(cfg: dict, tone: Optional[str]) -> str:
    tones = cfg.get("tones") or {}
    return tone if tone in tones else cfg.get("default", "")


def build_request(cfg: dict, text: str, tone: Optional[str]) -> dict:
    """GPT-SoVITS api_v2 POST /tts 본문."""
    name = pick_tone(cfg, tone)
    t = cfg["tones"][name]
    body = {
        "text": text,
        "text_lang": t.get("text_lang", "ko"),
        "ref_audio_path": t["ref_audio_path"],
        "prompt_text": t.get("prompt_text", ""),
        "prompt_lang": t.get("prompt_lang", "ko"),
        "text_split_method": "cut5",
        "media_type": "wav",
        "streaming_mode": True,
    }
    body.update(cfg.get("params") or {})
    body.update(t.get("params") or {})
    return body


def cache_key(body: dict) -> str:
    """같은 글·같은 감정·같은 설정이면 같은 키 (설정이 바뀌면 새로 만든다)."""
    raw = json.dumps(body, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def cache_dir() -> Path:
    return Path(os.getenv("VOICE_CACHE_DIR", "/app/data/voice_cache"))


def voice_url() -> str:
    return os.getenv("VOICE_URL", "").rstrip("/")


def status(user_id: str) -> dict:
    """Dati 메뉴용. 허락된 계정이 아니면 켜져 있어도 꺼진 것처럼 답한다."""
    if not is_allowed(user_id):
        return {"enabled": False}
    cfg = load_tones()
    if not voice_url() or not cfg:
        return {"enabled": False}
    return {"enabled": True, "tones": list(cfg["tones"].keys()), "default": cfg["default"]}


async def stream(body: dict) -> AsyncIterator[bytes]:
    """캐시에 있으면 그대로, 없으면 api_v2에서 흘려 받으면서 그대로 넘기고 다 받으면 캐시에 쓴다.
    중간에 끊기면 캐시에 쓰지 않는다."""
    key = cache_key(body)
    d = cache_dir()
    f = d / f"{key}.wav"
    if f.is_file():
        yield f.read_bytes()
        return

    import httpx

    chunks: list[bytes] = []
    timeout = httpx.Timeout(float(os.getenv("VOICE_TIMEOUT", "60")), connect=5.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        async with client.stream("POST", f"{voice_url()}/tts", json=body) as r:
            if r.status_code != 200:
                detail = (await r.aread())[:300].decode("utf-8", "replace")
                raise RuntimeError(f"목소리 서버 {r.status_code}: {detail}")
            async for c in r.aiter_bytes():
                if c:
                    chunks.append(c)
                    yield c

    try:
        d.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(".part")
        tmp.write_bytes(b"".join(chunks))
        tmp.replace(f)
    except OSError:
        pass
