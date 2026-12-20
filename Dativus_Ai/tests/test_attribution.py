"""문장마다 출처 (ai_core/attribution.py) — 임베딩은 글자 겹침으로 흉내 낸다."""
import math
from types import SimpleNamespace

from ai_core import attribution as at


def fake_embed(texts):
    """글자 2-gram 빈도 벡터 (정규화). 비슷한 글이면 내적이 크다."""
    grams = sorted({t[i:i + 2] for t in texts for i in range(len(t) - 1)})
    idx = {g: i for i, g in enumerate(grams)}
    out = []
    for t in texts:
        v = [0.0] * len(grams)
        for i in range(len(t) - 1):
            v[idx[t[i:i + 2]]] += 1
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        out.append([x / n for x in v])
    return out


def test_sentences_skip_code_footer_and_table_rule():
    ans = "Kafka는 2011년에 공개됐어요. 분산 로그예요.\n```py\nprint(1)\n```\n| a | b |\n|---|---|\n> 📄 출처: x.pdf"
    s = at.sentences(ans)
    assert "Kafka는 2011년에 공개됐어요." in s
    assert "분산 로그예요." in s
    assert not any("print" in x or "출처" in x or "---" in x for x in s)
    assert "| a | b |" in s


def test_is_fact():
    assert at.is_fact("Kafka는 LinkedIn에서 만들었어요.")
    assert at.is_fact("회의는 3시에 시작해요.")
    assert not at.is_fact("좋은 질문이에요.")
    assert not at.is_fact("몇 시에 볼까요 3?")
    assert not at.is_fact("| 기준 | React | Vue |")
    assert not at.is_fact("1. React 장단점 — https://a.com/r/185de3f7")
    assert not at.is_fact("**추천:** React.")
    assert at.is_fact("**추천:** React. 컴포넌트를 재사용할 수 있다")
    assert at.is_fact("| Week 1-2 | SQL과 Python 기초 공부 | 2주 |")


def test_supported_sentence_gets_cite_and_ok():
    doc = at.source("doc", "kafka.pdf", "Apache Kafka는 LinkedIn에서 개발한 분산 이벤트 스트리밍 플랫폼이다. 2011년에 공개되었다.")
    r = at.attribute("Kafka는 LinkedIn에서 개발한 분산 이벤트 스트리밍 플랫폼이에요.", [doc], fake_embed)
    s = r["sentences"][0]
    assert s["cite"] == [1] and s["verdict"] == "ok"
    assert r["sources"][0]["label"] == "kafka.pdf"
    assert r["stats"] == {"fact": 1, "cited": 1, "ok": 1, "check": 0, "none": 0}


def test_number_not_in_source_is_check():
    doc = at.source("doc", "kafka.pdf", "Apache Kafka는 LinkedIn에서 개발한 분산 이벤트 스트리밍 플랫폼이다. 2011년에 공개되었다.")
    r = at.attribute("Kafka는 LinkedIn에서 개발한 분산 이벤트 스트리밍 플랫폼이에요. Apache Kafka는 2015년에 공개되었다.", [doc], fake_embed)
    last = r["sentences"][-1]
    assert last["verdict"] == "check" and "2015" in last["missing"]


def test_number_from_query_is_allowed():
    tool = at.source("tool", "코드 계산", "합계 1시간 55분")
    r = at.attribute("1시간 30분에 25분을 더하면 1시간 55분이에요.", [tool], fake_embed, query="1시간 30분 + 25분은?")
    assert r["sentences"][0]["missing"] == []


def test_no_sources_marks_none_and_event_is_summary():
    r = at.attribute("Kafka는 소설 작가 프란츠 카프카가 만든 프로그램이에요. 1924년에 나왔어요.", [], fake_embed)
    assert [s["verdict"] for s in r["sentences"]] == ["none", "none"]
    ev = at.event(r)
    assert ev == {"sentences": [], "sources": [], "unsourced": 2}


def test_event_none_for_small_talk():
    r = at.attribute("안녕하세요! 무엇을 도와드릴까요?", [], fake_embed)
    assert at.event(r) is None


def test_from_node_reads_search_tools_and_evidence():
    got = at.from_node("selective_search", {"search_context": "문서", "web_context": "웹"})
    assert [g["kind"] for g in got] == ["doc", "web"]
    msgs = [SimpleNamespace(name="rag_search", content="조각"), SimpleNamespace(name="web_search_tool", content="결과"),
            SimpleNamespace(name="graph_knowledge_query", content="기억"), SimpleNamespace(name="x", content="")]
    assert [g["kind"] for g in at.from_node("expert_tools", {"messages": msgs})] == ["doc", "web", "memory"]
    ev = at.from_node("general_agent", {"evidence": [{"kind": "link", "label": "제목", "text": "본문"}]})
    assert ev == [{"kind": "link", "label": "제목", "text": "본문"}]
    assert at.from_node("critic", None) == []
    assert [g["label"] for g in at.from_node("code_search", {"search_context": "예시"})] == ["코드 참고 문서"]
    assert [g["kind"] for g in at.from_node("conversation_memory", {"episodic_context": "지난 대화"})] == ["memory"]
    assert at.from_node("conversation_memory", {"episodic_context": "", "semantic_context": ""}) == []


def test_chunks_cover_long_text():
    text = "가" * 700
    cs = at._chunks(text)
    assert len(cs) >= 3 and all(len(c) <= at.CHUNK_CHARS for c in cs)


def test_many_chunks_keep_the_ones_sharing_words():
    filler = "\n".join(f"관계없는 문단 {i}번 내용입니다." for i in range(40))
    doc = at.source("link", "긴 글", filler + "\nApache Kafka는 LinkedIn에서 개발한 분산 이벤트 스트리밍 플랫폼이다.")
    r = at.attribute("Kafka는 LinkedIn에서 개발한 분산 이벤트 스트리밍 플랫폼이에요.", [doc], fake_embed)
    assert r["sentences"][0]["verdict"] == "ok"
    assert "LinkedIn" in r["sources"][0]["snippet"]


def test_unrelated_source_gives_none_not_check():
    mem = at.source("memory", "대화 기억", "사용자는 어제 점심 메뉴로 김치찌개를 골랐다.")
    r = at.attribute("ClickHouse는 오픈소스 컬럼형 데이터베이스예요.", [mem], fake_embed)
    assert r["sentences"][0]["verdict"] == "none" and r["sources"] == []
    assert at.event(r) == {"sentences": [], "sources": [], "unsourced": 1}


def test_answer_with_own_numbers_gets_no_extra_marks():
    """12/20: 코드가 [1]과 근거 목록을 단 비교 답에 출처 번호를 또 달아 '¹ [1] ²'처럼 겹쳤다."""
    ans = ("**PostgreSQL**\n- 장점: PostgreSQL은 확장 기능이 많습니다. [1]\n\n"
           "**추천:** PostgreSQL.\n\n근거 (웹 검색)\n1. 글 — https://x.example/a")
    res = at.attribute(ans, [{"kind": "web", "label": "웹", "text": "PostgreSQL은 확장 기능이 많습니다."}], fake_embed)
    assert res["sentences"] == [] and at.event(res) is None


def test_small_talk_does_not_cite_memory():
    """12/20: '안녕하세요.'에 상관없는 지난 대화가 '대화 기억' 출처로 붙었다."""
    res = at.attribute("안녕하세요.", [{"kind": "memory", "label": "대화 기억", "text": "사용자: 안녕 Dati: 안녕하세요."}], fake_embed)
    assert res["sentences"][0]["cite"] == []
