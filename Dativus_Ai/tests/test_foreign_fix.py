from ai_core import foreign_fix as ff


def test_no_foreign_passes_through():
    assert ff.fix("React는 UI 라이브러리예요.") == ("React는 UI 라이브러리예요.", 0)


def test_rewrites_only_the_mixed_sentence():
    text = "Kafka는 스트리밍에 강해요. 실시간 로그 수집에는 Kafka가更适合할 것입니다. 끝."
    seen = []
    def rw(s):
        seen.append(s)
        return "실시간 로그 수집에는 Kafka가 더 적합할 것입니다."
    out, n = ff.fix(text, rw)
    assert n == 1
    assert seen == ["실시간 로그 수집에는 Kafka가更适合할 것입니다."]
    assert out == "Kafka는 스트리밍에 강해요. 실시간 로그 수집에는 Kafka가 더 적합할 것입니다. 끝."


def test_bad_rewrite_falls_back_to_strip():
    out, n = ff.fix("JavaScript 라이브러ีย입니다.", lambda s: "还是中文")
    assert n == 1
    assert not ff.has_foreign(out)
    assert "라이브러" in out


def test_rewrite_error_falls_back_to_strip():
    def boom(s):
        raise RuntimeError("ollama down")
    out, _ = ff.fix("우승國はまだ決定されていません。", boom)
    assert not ff.has_foreign(out)


def test_code_is_left_alone():
    text = "예시예요.\n```python\nprint('你好')\n```\n`'漢'`도 그대로."
    assert ff.fix(text, lambda s: "x") == (text, 0)


def test_rewrite_limit_then_strip():
    text = "\n".join(f"{i}번 문장更好。" for i in range(5))
    calls = []
    out, n = ff.fix(text, lambda s: calls.append(s) or f"{len(calls)}번 문장이 더 좋아요.", max_rewrites=2)
    assert n == 2 and len(calls) == 2
    assert not ff.has_foreign(out)
    assert out.count("\n") == 4


def test_strip_tidies_spaces_and_punct():
    assert ff.strip_foreign("좋아요 更 좋아요 。") == "좋아요 좋아요."


def test_strip_leaves_no_dangling_comma_period():
    assert ff.strip_foreign("처리될 수 있습니다，。") == "처리될 수 있습니다."
    assert ff.strip_foreign("있습니다.,更") == "있습니다."
