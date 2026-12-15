"""
Brain_Data 연결 통로(brain_bus)와 기억 인터페이스(memory) 테스트.
브로커 없이 실행된다. Kafka 발행기는 가짜 객체로 바꿔 끼운다.
"""
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch


class TestWireFormat(unittest.TestCase):
    """Brain_Data databrain.wire와 같은 머리말 형식인지 확인."""

    def test_build_episode_message_matches_databrain_wire(self):
        from database.brain_bus import build_episode_message, SEP
        ep = {"ts": 1.5, "user": "안녕", "ai": "반가워요"}
        key, value = build_episode_message("ws-1", ep, user_id="u-9", agent="general_agent",
                                           event_id="e-1", ingest_ms=1234)
        self.assertEqual(key, b"ws-1")
        # databrain.wire.peek과 같은 방식으로 머리말만 읽기
        k, e, ev, ts, body = value.decode("utf-8").split(SEP, 4)
        self.assertEqual((k, e, ev, ts), ("ws-1", "e-1", "1500", "1234"))
        payload = json.loads(body)
        self.assertEqual(payload["v"], 1)
        self.assertEqual(payload["user"], "안녕")
        self.assertEqual(payload["ai"], "반가워요")
        self.assertEqual(payload["agent"], "general_agent")
        self.assertEqual(payload["user_id"], "u-9")

    def test_tab_in_key_rejected(self):
        from database.brain_bus import encode
        with self.assertRaises(ValueError):
            encode("ws\t1", "e", 0, 0, {})


class TestPublish(unittest.TestCase):

    def setUp(self):
        import database.brain_bus as bb
        self.bb = bb
        bb._producer, bb._producer_failed = None, False

    def tearDown(self):
        self.bb._producer, self.bb._producer_failed = None, False

    def test_disabled_by_default(self):
        with patch.dict("os.environ", {"BRAIN_KAFKA_BOOTSTRAP": ""}):
            self.assertFalse(self.bb.publish_episode("ws", {"user": "a", "ai": "b"}))

    def test_publishes_when_enabled(self):
        fake = MagicMock()
        self.bb._producer = fake
        with patch.dict("os.environ", {"BRAIN_KAFKA_BOOTSTRAP": "kafka:9092",
                                       "BRAIN_EPISODE_TOPIC": "test.episodes"}):
            ok = self.bb.publish_episode("ws", {"ts": 1, "user": "a", "ai": "b"})
        self.assertTrue(ok)
        topic = fake.produce.call_args.args[0]
        self.assertEqual(topic, "test.episodes")
        self.assertEqual(fake.produce.call_args.kwargs["key"], b"ws")

    def test_failure_never_raises(self):
        fake = MagicMock()
        fake.produce.side_effect = RuntimeError("broker down")
        self.bb._producer = fake
        with patch.dict("os.environ", {"BRAIN_KAFKA_BOOTSTRAP": "kafka:9092"}):
            self.assertFalse(self.bb.publish_episode("ws", {"user": "a", "ai": "b"}))

    def test_none_episode_skipped(self):
        with patch.dict("os.environ", {"BRAIN_KAFKA_BOOTSTRAP": "kafka:9092"}):
            self.assertFalse(self.bb.publish_episode("ws", None))


class TestMemoryInterface(unittest.TestCase):

    def setUp(self):
        self._tmpdir = tempfile.mkdtemp()
        import database.memory_store as ms
        self._original_dir = ms._EPISODIC_DIR
        ms._EPISODIC_DIR = Path(self._tmpdir)

    def tearDown(self):
        import database.memory_store as ms
        ms._EPISODIC_DIR = self._original_dir
        shutil.rmtree(self._tmpdir, ignore_errors=True)

    def _history(self, i=0):
        return [{"role": "user", "content": f"질문{i}"}, {"role": "assistant", "content": f"답{i}"}]

    def test_record_turn_saves_and_publishes(self):
        import database.memory as mem
        with patch.object(mem.brain_bus, "publish_episode") as pub:
            ep = mem.record_turn("ws-r", self._history(), consolidate=False, agent="general_agent")
        self.assertEqual(ep["user"], "질문0")
        pub.assert_called_once()
        self.assertEqual(pub.call_args.kwargs["agent"], "general_agent")

    def test_record_turn_without_pair_does_not_publish(self):
        import database.memory as mem
        with patch.object(mem.brain_bus, "publish_episode") as pub:
            ep = mem.record_turn("ws-r", [{"role": "user", "content": "질문만"}])
        self.assertIsNone(ep)
        pub.assert_not_called()

    def test_consolidates_at_threshold_inline(self):
        import database.memory as mem
        from database.memory_store import CONSOLIDATE_THRESHOLD
        with patch.object(mem, "consolidate_to_semantic") as cons, \
             patch.object(mem.brain_bus, "publish_episode"), \
             patch.dict("os.environ", {"MEMORY_CONSOLIDATION": "inline"}):
            for i in range(CONSOLIDATE_THRESHOLD):
                mem.record_turn("ws-c", self._history(i), consolidate=False)
            self.assertTrue(mem.maybe_consolidate("ws-c", MagicMock(), background=False))
        cons.assert_called_once()

    def test_sleep_mode_skips_inline_consolidation(self):
        import database.memory as mem
        from database.memory_store import CONSOLIDATE_THRESHOLD
        with patch.object(mem, "consolidate_to_semantic") as cons, \
             patch.object(mem.brain_bus, "publish_episode"), \
             patch.dict("os.environ", {"MEMORY_CONSOLIDATION": "sleep"}):
            for i in range(CONSOLIDATE_THRESHOLD):
                mem.record_turn("ws-s", self._history(i), consolidate=False)
            self.assertFalse(mem.maybe_consolidate("ws-s", MagicMock(), background=False))
        cons.assert_not_called()

    def test_record_exchange_saves_current_turn_with_its_agent(self):
        import database.memory as mem
        from database.memory_store import load_recent_episodes
        with patch.object(mem.brain_bus, "publish_episode") as pub:
            ep = mem.record_exchange("ws-x", "카프카 파티션이 뭐야?", "어떤 맥락인지 알려 주세요.",
                                     agent="clarify", consolidate=False)
        self.assertEqual(ep["user"], "카프카 파티션이 뭐야?")
        self.assertEqual(pub.call_args.kwargs["agent"], "clarify")
        self.assertEqual(len(load_recent_episodes("ws-x")), 1)

    def test_record_exchange_skips_empty_answer(self):
        import database.memory as mem
        with patch.object(mem.brain_bus, "publish_episode") as pub:
            self.assertIsNone(mem.record_exchange("ws-x", "질문", "   "))
        pub.assert_not_called()

    def test_record_exchange_checks_consolidation_every_turn(self):
        import database.memory as mem
        from database.memory_store import CONSOLIDATE_THRESHOLD
        with patch.object(mem.brain_bus, "publish_episode"), \
             patch.object(mem, "maybe_consolidate") as mc:
            for i in range(CONSOLIDATE_THRESHOLD):
                mem.record_exchange("ws-t", f"q{i}", f"a{i}", MagicMock())
        self.assertEqual(mc.call_count, CONSOLIDATE_THRESHOLD)

    def test_recall_empty_workspace(self):
        import database.memory as mem
        self.assertEqual(mem.recall(""), ("", ""))


class TestSleepConsolidation(unittest.TestCase):

    def test_format_marks_core(self):
        from database.memory import format_sleep_episodes
        text = format_sleep_episodes([{"kind": "core", "user": "나는 비건이야", "ai": "기억할게요"},
                                      {"kind": "casual", "user": "날씨?", "ai": "맑아요"}])
        self.assertIn("[핵심] 사용자: 나는 비건이야", text)
        self.assertIn("\n사용자: 날씨?", text)

    def test_chunks_and_skips_throttle(self):
        import database.memory as mem
        eps = [{"ts_ms": i, "kind": "casual", "user": f"q{i}", "ai": f"a{i}"} for i in range(45)]
        with patch.object(mem, "consolidate_to_semantic", return_value=2) as cons:
            result = mem.consolidate_sleep("ws", eps, MagicMock(), chunk=20)
        self.assertEqual(result, {"chunks": 3, "facts": 6})
        for call in cons.call_args_list:
            self.assertFalse(call.kwargs["throttle"])

    def test_empty_is_noop(self):
        import database.memory as mem
        self.assertEqual(mem.consolidate_sleep("ws", [], MagicMock()), {"chunks": 0, "facts": 0})

    def test_unthrottled_ignores_recent_run(self):
        import time
        from database.graph_store import consolidate_to_semantic, _last_consolidate
        ws = "ws-sleep-throttle"
        _last_consolidate[ws] = time.time()            # 방금 낮 통합이 돈 상태
        llm = MagicMock()
        llm.invoke.return_value.content = '{"facts": [{"fact_type": "user_preference", "content": "비건"}]}'
        with patch("database.graph_store.save_semantic_fact") as save:
            n = consolidate_to_semantic(ws, "텍스트", llm, throttle=False)
        self.assertEqual(n, 1)
        save.assert_called_once()


class TestConsolidationQuality(unittest.TestCase):

    def test_prompt_restricts_to_user_lines_and_shows_existing(self):
        from database import graph_store as gs
        llm = MagicMock()
        llm.invoke.return_value.content = '{"facts": []}'
        with patch.object(gs, "load_semantic_facts", return_value="[user_preference] 사용자는 짧은 답변을 선호한다"):
            gs.consolidate_to_semantic("ws-q", "사용자: 안녕", llm, throttle=False)
        prompt = llm.invoke.call_args.args[0]
        self.assertIn("'사용자:'로 시작하는 줄", prompt)
        self.assertIn("사용자 이름은", prompt)
        self.assertIn("사용자는 짧은 답변을 선호한다", prompt)

    def test_same_meaning_fact_is_not_saved_twice(self):
        from database import graph_store as gs
        llm = MagicMock()
        llm.invoke.return_value.content = (
            '{"facts": [{"fact_type": "user_preference", "content": "사용자는 짧은 답변을 선호한다."},'
            ' {"fact_type": "user_identity", "content": "사용자 이름은 동균이다"}]}')
        with patch.object(gs, "load_semantic_facts", return_value="[user_preference] 사용자는 짧은 답변을 선호합니다"), \
             patch.object(gs, "save_semantic_fact") as save:
            n = gs.consolidate_to_semantic("ws-d", "사용자: 내 이름은 동균이야", llm, throttle=False)
        self.assertEqual(n, 1)
        self.assertEqual(save.call_args.args[1], "user_identity")


class TestSemanticRelevance(unittest.TestCase):
    """2026-12-12 PC 실측 유사도(bge-m3)로 고정한 테스트."""
    ROWS = [{"ft": "user_identity", "content": "사용자 이름은 동균이다"},
            {"ft": "user_identity", "content": "사용자는 고양이 두 마리를 키운다"},
            {"ft": "user_identity", "content": "사용자는 매운 음식을 못 먹는다"},
            {"ft": "user_preference", "content": "사용자는 세 줄 이내 답변을 원한다"}]

    def _run(self, sims, **kw):
        import numpy as np
        from database import graph_store as gs
        session = MagicMock()
        session.run.return_value.data.return_value = self.ROWS
        driver = MagicMock()
        driver.session.return_value.__enter__.return_value = session
        model = MagicMock()
        # 질문 벡터 e0, 사실 벡터 = (유사도, 나머지) → 내적이 곧 유사도
        model.encode.side_effect = lambda x, **k: (np.array([1.0, 0.0]) if isinstance(x, str)
                                                   else np.array([[v, 0.5] for v in sims]))
        with patch.object(gs, "_get_driver", return_value=driver):
            return gs.load_semantic_facts_for_query("ws", "q", model, limit=6, **kw)

    def test_small_talk_drops_unrelated_facts_keeps_name(self):
        out = self._run([0.57, 0.52, 0.42, 0.46], min_margin=0.07)      # "날씨 좋다"
        self.assertIn("이름은 동균", out)
        self.assertNotIn("고양이", out)
        out = self._run([0.50, 0.48, 0.40, 0.41], min_margin=0.07)      # "오늘 하루 수고했어"
        self.assertNotIn("고양이", out)

    def test_related_fact_kept(self):
        out = self._run([0.33, 0.40, 0.49, 0.41], min_margin=0.07)      # "저녁 뭐 먹을까?"
        self.assertIn("매운 음식", out)
        self.assertNotIn("고양이", out)
        out = self._run([0.40, 0.66, 0.37, 0.37], min_margin=0.07)      # "내가 키우는 동물이 뭐였지?"
        self.assertIn("고양이", out)

    def test_without_threshold_all_returned(self):
        self.assertIn("세 줄", self._run([0.1, 0.1, 0.1, 0.1]))


if __name__ == "__main__":
    unittest.main()


class TestActivity(unittest.TestCase):
    """창 찾기 2: 활동 구간 메시지."""

    def test_clean_segment(self):
        from database.brain_bus import clean_segment
        ok = clean_segment({"app": "msedge.exe", "title": "Claude", "host": "claude.ai", "category": "ai_chat",
                            "start_ms": 1000, "end_ms": 61000, "url": "https://claude.ai/chat/secret", "text": "본문"})
        self.assertEqual(ok["category"], "ai_chat")
        self.assertNotIn("url", ok)
        self.assertNotIn("text", ok)
        self.assertIsNone(clean_segment({"start_ms": 5, "end_ms": 1}))
        self.assertIsNone(clean_segment({"start_ms": "x", "end_ms": 1}))
        self.assertEqual(clean_segment({"start_ms": 1, "end_ms": 2, "category": "hack"})["category"], "other")

    def test_activity_message_and_stable_id(self):
        from database.brain_bus import build_activity_message, clean_segment, SEP
        seg = clean_segment({"app": "Code.exe", "title": "App.jsx", "start_ms": 1000, "end_ms": 9000})
        later = clean_segment({"app": "Code.exe", "title": "App.jsx ●", "start_ms": 1000, "end_ms": 99000})
        _, v1 = build_activity_message("ws-1", seg, user_id="u", ingest_ms=10)
        _, v2 = build_activity_message("ws-1", later, user_id="u", ingest_ms=20)
        k, e1, ev, ts, body = v1.decode().split(SEP, 4)
        e2 = v2.decode().split(SEP, 4)[1]
        self.assertEqual((k, ev, ts), ("ws-1", "9000", "10"))
        self.assertEqual(e1, e2, "재시도·중간 보고(제목이 바뀌어도)에 같은 event_id")
        self.assertEqual(json.loads(body)["title"], "App.jsx")

    def test_publish_activity_uses_topic(self):
        from database import brain_bus
        fake = MagicMock()
        with patch.dict("os.environ", {"BRAIN_KAFKA_BOOTSTRAP": "x:9092"}), \
             patch.object(brain_bus, "_get_producer", return_value=fake):
            seg = brain_bus.clean_segment({"app": "a", "start_ms": 1, "end_ms": 2})
            self.assertEqual(brain_bus.publish_activity("ws", [seg, seg]), 2)
        self.assertEqual(fake.produce.call_args[0][0], "dativus.activity")
