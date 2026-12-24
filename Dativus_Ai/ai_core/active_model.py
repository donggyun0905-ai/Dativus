"""지금 쓰는 로컬 모델 이름. 학습한 모델을 붙였다 떼는 스위치 (lora/server.sh, 테스트 있음).

data/active_model 파일에 'dati-v1'처럼 적혀 있고 그 모델이 Ollama에 있으면 그것을, 아니면 LOCAL_LLM_MODEL을 쓴다.
파일이 이상하거나 모델이 없으면 늘 원래 모델로 돌아간다. 켤 때 한 번만 읽는다.
"""
from __future__ import annotations

import json
import os
import re
import time
import urllib.request
from functools import lru_cache
from pathlib import Path

FILE = Path(os.getenv("ACTIVE_MODEL_FILE", "data/active_model"))
_NAME = re.compile(r"dati-[a-z0-9][a-z0-9-]{0,24}")


def _installed(base_url: str, tries: int = 6, wait: float = 3.0) -> set[str]:
    """Ollama에 있는 모델들. 같이 켜지는 중일 수 있어 잠깐 기다려 본다."""
    for i in range(tries):
        try:
            with urllib.request.urlopen(f"{base_url.rstrip('/')}/api/tags", timeout=3) as r:
                return {m["name"].removesuffix(":latest") for m in json.load(r).get("models", [])}
        except (OSError, ValueError, KeyError):
            if i + 1 < tries:
                time.sleep(wait)
    return set()


@lru_cache(maxsize=1)
def name() -> str:
    base = os.getenv("LOCAL_LLM_MODEL", "qwen2.5:14b")
    try:
        want = FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return base
    if not _NAME.fullmatch(want):
        print(f"🎓 [학습 모델] {FILE}의 이름이 이상해서 원래 모델({base})을 씁니다")
        return base
    if want not in _installed(os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")):
        print(f"🎓 [학습 모델] {want}이 Ollama에 없어서 원래 모델({base})을 씁니다")
        return base
    print(f"🎓 [학습 모델] {want} 사용 (원래 모델 {base})")
    return want
