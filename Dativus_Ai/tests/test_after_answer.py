"""답이 끝난 뒤에 돌릴 일 — 모델 없이."""
import threading

from ai_core import after_answer as aa


def test_deferred_job_waits_for_flush():
    aa.flush()
    done = threading.Event()
    aa.defer(done.set)
    assert aa.pending() == 1 and not done.wait(0.2)   # 답이 끝나기 전에는 시작하지 않는다
    assert aa.flush() == 1
    assert done.wait(2) and aa.pending() == 0
    assert aa.flush() == 0


def test_job_starts_by_itself_when_no_flush(monkeypatch):
    aa.flush()
    monkeypatch.setattr(aa, "WAIT_SEC", 0.1)
    got = []
    done = threading.Event()
    aa.defer(lambda x: (got.append(x), done.set()), 7)
    assert done.wait(2) and got == [7] and aa.pending() == 0
    assert aa.flush() == 0   # 이미 시작한 일은 다시 돌리지 않는다
