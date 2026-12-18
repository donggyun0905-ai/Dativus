"""라우터 분류기 — bge-m3 벡터 위에 작은 선형 분류기 (numpy만, 순수 함수, 테스트 있음).

지금 시맨틱 라우팅은 부서별 예시 문장 중 '가장 비슷한 한 문장'의 점수(max-sim)로 고른다.
예시 한 문장에 우연히 닮으면 그 부서로 가고, 부서 전체의 경향은 보지 않는다.
여기서는 같은 예시 문장 벡터로 소프트맥스 회귀를 서버 시작 때 학습해(1초 안팎, 추측) 확률로 고른다.
개인 모드(LOCAL_ONLY)에서는 LLM 없이 이것이 부서를 정하므로, 3b 시간을 쓰지 않고 정확도를 올리는 자리다.

켜기: ROUTE_CLF=on (기본 off). 켜기 전에 서버에서 `python -m evalset.run router`로 max-sim과 비교한다.
"""
from __future__ import annotations

import os
from dataclasses import dataclass

import numpy as np


def on() -> bool:
    return os.getenv("ROUTE_CLF", "off").strip().lower() in ("on", "1", "true", "yes")


@dataclass
class Model:
    labels: list[str]
    W: np.ndarray      # (d, k)
    b: np.ndarray      # (k,)


def fit(vecs_by_label: dict[str, np.ndarray], *, l2: float = 1e-3, lr: float = 0.5,
        steps: int = 400, balance: bool = True) -> Model:
    """정규화된 벡터 → 소프트맥스 회귀 (전체 배치 경사 하강). balance면 부서별 예시 수 차이를 가중치로 맞춘다."""
    labels = sorted(vecs_by_label)
    X = np.vstack([np.asarray(vecs_by_label[l], dtype=np.float32) for l in labels])
    y = np.concatenate([np.full(len(vecs_by_label[l]), i) for i, l in enumerate(labels)])
    n, d = X.shape
    k = len(labels)
    Y = np.eye(k, dtype=np.float32)[y]
    counts = np.bincount(y, minlength=k).astype(np.float32)
    w = (n / (k * counts))[y] if balance else np.ones(n, dtype=np.float32)
    w = (w / w.sum()).astype(np.float32)[:, None]
    W = np.zeros((d, k), dtype=np.float32)
    b = np.zeros(k, dtype=np.float32)
    for _ in range(steps):
        P = _softmax(X @ W + b)
        G = (P - Y) * w
        W -= lr * (X.T @ G + l2 * W)
        b -= lr * G.sum(axis=0)
    return Model(labels, W, b)


def _softmax(z: np.ndarray) -> np.ndarray:
    z = z - z.max(axis=-1, keepdims=True)
    e = np.exp(z * 10.0)     # 정규화 벡터의 내적은 -1~1이라 온도를 낮춰 확률을 벌린다
    return e / e.sum(axis=-1, keepdims=True)


def proba(model: Model, qvec) -> dict[str, float]:
    p = _softmax(np.asarray(qvec, dtype=np.float32) @ model.W + model.b)
    return {l: float(p[i]) for i, l in enumerate(model.labels)}


def predict(model: Model, qvec) -> tuple[str, float]:
    p = proba(model, qvec)
    best = max(p, key=p.get)
    return best, p[best]


def max_sim(vecs_by_label: dict[str, np.ndarray], qvec) -> dict[str, float]:
    """지금 방식 (비교용)."""
    q = np.asarray(qvec, dtype=np.float32)
    return {l: float(np.max(np.asarray(v) @ q)) for l, v in vecs_by_label.items()}
