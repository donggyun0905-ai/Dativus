import numpy as np

from ai_core import route_clf as rc


def _unit(v):
    v = np.asarray(v, dtype=np.float32)
    return v / np.linalg.norm(v)


def _blobs(seed=0):
    rng = np.random.default_rng(seed)
    centers = {"a": _unit(rng.normal(size=16)), "b": _unit(rng.normal(size=16)), "c": _unit(rng.normal(size=16))}
    data = {k: np.array([_unit(c + 0.35 * rng.normal(size=16)) for _ in range(n)])
            for (k, c), n in zip(centers.items(), (40, 8, 8))}
    return centers, data


def test_fit_separates_clusters_even_when_unbalanced():
    centers, data = _blobs()
    m = rc.fit(data)
    for k, c in centers.items():
        assert rc.predict(m, c)[0] == k


def test_proba_sums_to_one():
    _, data = _blobs(1)
    p = rc.proba(rc.fit(data), data["b"][0])
    assert abs(sum(p.values()) - 1) < 1e-5 and set(p) == {"a", "b", "c"}


def test_classifier_beats_single_outlier_example():
    """한 부서에 엉뚱한 예시 하나가 섞여 있어도 max-sim처럼 그 한 문장에 끌려가지 않는다."""
    centers, data = _blobs(2)
    stray = data["a"][0]
    data["b"] = np.vstack([data["b"], stray])     # b 부서 예시에 a처럼 생긴 문장 하나
    q = _unit(stray + 0.01)
    assert max(rc.max_sim(data, q), key=rc.max_sim(data, q).get) in ("a", "b")
    assert rc.predict(rc.fit(data), q)[0] == "a"


def test_off_by_default(monkeypatch):
    monkeypatch.delenv("ROUTE_CLF", raising=False)
    assert rc.on() is False
