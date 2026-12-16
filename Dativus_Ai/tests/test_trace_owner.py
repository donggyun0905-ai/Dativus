"""질문 기록은 물어본 사람에게만 보인다."""
from ai_core import tracer


def test_내_기록만_보인다(tmp_path, monkeypatch):
    monkeypatch.setattr(tracer, "_TRACE_DIR", tmp_path)
    for tid, user in (("a", "u1"), ("b", "u2"), ("c", "")):
        tracer.start_trace(tid, "ws", f"{user} 질문", user)
        tracer.finish_and_save(tid, total_ms=1)
    assert [r["trace_id"] for r in tracer.load_recent_traces(50, "u1")] == ["a"]
    assert tracer.load_recent_traces(50, "") == []          # 주인이 안 적힌 옛 기록은 아무에게도
    assert len(tracer.load_recent_traces(50)) == 3
