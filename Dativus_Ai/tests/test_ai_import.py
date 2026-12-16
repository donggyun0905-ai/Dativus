import io
import json
import zipfile

import pytest

from ai_core import ai_import as ai


def chatgpt_export():
    # 두 번째 답을 고쳐 써서 가지가 둘인 대화. current_node 쪽 가지만 남아야 한다.
    mapping = {
        "root": {"id": "root", "message": None, "parent": None, "children": ["sys"]},
        "sys": {"id": "sys", "parent": "root", "children": ["u1"],
                "message": {"author": {"role": "system"}, "content": {"content_type": "text", "parts": [""]},
                            "metadata": {"is_visually_hidden_from_conversation": True}}},
        "u1": {"id": "u1", "parent": "sys", "children": ["a1"],
               "message": {"author": {"role": "user"}, "create_time": 1700000000.0,
                           "content": {"content_type": "text", "parts": ["저는 부산에 살아요. 파이썬 질문 있어요"]}}},
        "a1": {"id": "a1", "parent": "u1", "children": ["u2old", "u2"],
               "message": {"author": {"role": "assistant"}, "create_time": 1700000001.0,
                           "content": {"content_type": "text", "parts": ["네, 말씀하세요."]}}},
        "u2old": {"id": "u2old", "parent": "a1", "children": [],
                  "message": {"author": {"role": "user"}, "create_time": 1700000002.0,
                              "content": {"content_type": "text", "parts": ["옛 질문"]}}},
        "u2": {"id": "u2", "parent": "a1", "children": ["tool", "a2"],
               "message": {"author": {"role": "user"}, "create_time": 1700000003.0,
                           "content": {"content_type": "multimodal_text",
                                       "parts": [{"content_type": "image_asset_pointer"}, "이 그림 뭐예요?"]}}},
        "tool": {"id": "tool", "parent": "u2", "children": [],
                 "message": {"author": {"role": "tool"}, "content": {"content_type": "execution_output", "text": "x"}}},
        "a2": {"id": "a2", "parent": "u2", "children": [],
               "message": {"author": {"role": "assistant"}, "create_time": 1700000004.0,
                           "content": {"content_type": "code", "text": "print(1)"}}},
    }
    return [{"title": "파이썬 질문", "create_time": 1700000000.0, "conversation_id": "c-1",
             "current_node": "a2", "mapping": mapping}]


def claude_export():
    return [
        {"uuid": "k-1", "name": "여행 계획", "created_at": "2025-03-01T10:00:00.000000Z",
         "chat_messages": [
             {"sender": "human", "text": "", "created_at": "2025-03-01T10:00:00Z",
              "content": [{"type": "text", "text": "나는 매운 음식을 싫어해"}]},
             {"sender": "human", "text": "그리고 3월에 도쿄 가", "created_at": "2025-03-01T10:00:05Z"},
             {"sender": "assistant", "text": "좋아요, 덜 매운 곳 위주로 볼게요.", "created_at": "2025-03-01T10:00:09Z"},
         ]},
        {"uuid": "k-2", "name": "빈 대화", "created_at": "2025-03-02T10:00:00Z", "chat_messages": []},
    ]


def as_zip(data, inner="conversations.json"):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(inner, json.dumps(data, ensure_ascii=False))
        z.writestr("user.json", "{}")
    return buf.getvalue()


def test_chatgpt_keeps_only_the_visible_branch_and_text():
    convs = ai.load_export("x.zip", as_zip(chatgpt_export()))
    assert len(convs) == 1
    c = convs[0]
    assert c.source == "chatgpt" and c.title == "파이썬 질문"
    assert [t.text for t in c.turns] == ["저는 부산에 살아요. 파이썬 질문 있어요", "네, 말씀하세요.", "이 그림 뭐예요?"]
    ex = c.exchanges()
    assert len(ex) == 2 and ex[1][1] is None   # 코드 답은 버려서 두 번째 질문엔 답이 없다


def test_claude_merges_back_to_back_user_lines_and_drops_empty():
    convs = ai.load_export("conversations.json", json.dumps(claude_export()).encode())
    assert [c.conv_id for c in convs] == ["k-1"]
    ex = convs[0].exchanges()
    assert len(ex) == 1
    assert ex[0][0].text == "나는 매운 음식을 싫어해\n그리고 3월에 도쿄 가"
    assert ex[0][1].text.startswith("좋아요")


def test_rejects_other_files():
    with pytest.raises(ai.ImportFormatError):
        ai.load_export("a.json", b'[{"foo": 1}]')
    with pytest.raises(ai.ImportFormatError):
        ai.load_export("a.zip", as_zip([], inner="other.json"))
    with pytest.raises(ai.ImportFormatError):
        ai.load_export("a.json", b"not json")


def test_chunks_have_header_and_stable_ids():
    c = ai.load_export("c.json", json.dumps(claude_export()).encode())[0]
    parts = ai.chunks(c)
    assert parts[0].startswith("[Claude와 나눈 대화 · 2025-03-01] 여행 계획")
    assert ai.chunk_id("ws", c, 0) == ai.chunk_id("ws", c, 0) != ai.chunk_id("ws2", c, 0)
    long = ai.Conversation("claude", "k", "t", None,
                           [ai.Turn("user", "가" * 5000), ai.Turn("ai", "나" * 50)])
    assert all(len(p) <= ai.CHUNK_CHARS * 2 + 100 for p in ai.chunks(long))


def test_run_import_stores_publishes_and_extracts():
    convs = ai.load_export("c.json", json.dumps(claude_export()).encode())
    stored, published, seen = [], [], []

    def store(ids, docs, metas):
        stored.extend(zip(ids, docs, metas))

    def publish(ep, agent):
        published.append((ep, agent)); return True

    def facts(eps):
        seen.extend(eps); return 2

    st = ai.run_import("ws-1", convs, store_chunks=store, publish=publish, extract_facts=facts)
    assert (st.conversations, st.exchanges, st.chunks, st.published, st.facts) == (1, 1, 1, 1, 2)
    assert stored[0][2]["file_name"] == "import:claude" and stored[0][2]["workspace_id"] == "ws-1"
    assert published[0][1] == "import_claude"
    assert seen[0]["kind"] == "core"   # '나는 …싫어해'는 자기 이야기


def test_fact_episodes_skip_code_and_long_pastes():
    c = ai.Conversation("chatgpt", "x", "t", 1.0, [
        ai.Turn("user", "```python\nprint(1)\n```"), ai.Turn("ai", "ok"),
        ai.Turn("user", "가" * 700), ai.Turn("ai", "ok"),
        ai.Turn("user", "회사에서 데이터 엔지니어로 일해요"), ai.Turn("ai", "멋져요"),
    ])
    eps = ai.fact_episodes([c], 10)
    assert [e["user"] for e in eps] == ["회사에서 데이터 엔지니어로 일해요"]
