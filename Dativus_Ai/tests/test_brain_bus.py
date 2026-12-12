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
        k, e, ts, body = value.decode("utf-8").split(SEP, 3)
        self.assertEqual((k, e, ts), ("ws-1", "e-1", "1234"))
        payload = json.loads(body)
        self.assertEqual(payload["v"], 1)
        self.assertEqual(payload["user"], "안녕")
        self.assertEqual(payload["ai"], "반가워요")
        self.assertEqual(payload["agent"], "general_agent")
        self.assertEqual(payload["user_id"], "u-9")

    def test_tab_in_key_rejected(self):
        from database.brain_bus import encode
        with self.assertRaises(ValueError):
            encode("ws\t1", "e", 0, {})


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

    def test_recall_empty_workspace(self):
        import database.memory as mem
        self.assertEqual(mem.recall(""), ("", ""))


if __name__ == "__main__":
    unittest.main()
