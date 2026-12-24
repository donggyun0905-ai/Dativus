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


ZH = ("Kafka partition是Kafka主题的一个分区。每个分区是一个有序的、不可变的消息序列，消息会被追加到分区末尾。"
      "分区可以分布在不同的broker上，从而实现并行处理和水平扩展。")


def test_mostly_foreign_answer_is_translated_whole():
    ko = "Kafka partition은 Kafka 주제를 나눈 조각입니다. 각 조각은 순서가 있는 메시지 묶음입니다."
    calls = []
    out, n = ff.fix(ZH, rewrite=lambda s: calls.append(s) or "x", translate=lambda t: ko)
    assert out == ko and n == 1 and calls == []   # 문장별 고치기·글자 지우기로 조각을 남기지 않는다


def test_mostly_foreign_without_good_translation_gives_failed_message():
    assert ff.fix(ZH)[0] == ff.FAILED
    assert ff.fix(ZH, translate=lambda t: ZH)[0] == ff.FAILED
    assert ff.fix(ZH, translate=lambda t: 1 / 0)[0] == ff.FAILED


def test_few_foreign_words_still_use_sentence_rewrite():
    text = "Kafka가更适合할 것입니다. 나머지는 한국어 문장이고 충분히 깁니다. 또 한 문장 더 있습니다."
    assert not ff.mostly_foreign(text)
    out, n = ff.fix(text, rewrite=lambda s: "Kafka가 더 알맞습니다.", translate=lambda t: 1 / 0)
    assert out.startswith("Kafka가 더 알맞습니다.") and n == 1


def test_translated_answer_with_leftover_gets_sentence_fix():
    out, n = ff.fix(ZH, rewrite=lambda s: "Kafka가 더 알맞습니다.",
                    translate=lambda t: "첫 문장은 한국어로 잘 옮겼고 충분히 깁니다. Kafka가更适合.")
    assert not ff.has_foreign(out) and n == 2


def test_unfixable_whole_word_sentence_is_dropped_not_broken():
    text = "Kafka 파티션은 토픽을 나눈 단위입니다. 파티션이 많으면 处理速度更快합니다. 순서는 파티션 안에서만 지켜집니다."
    out, n = ff.fix(text, lambda s: "处理速度更快")
    assert n == 1 and "많으면 합니다" not in out
    assert out == "Kafka 파티션은 토픽을 나눈 단위입니다. 순서는 파티션 안에서만 지켜집니다."


def test_rewrite_echo_with_arrow_is_cut():
    out, _ = ff.fix("속도上有利합니다.", lambda s: "속도가 유리합니다. → 속도가 유리합니다.")
    assert out == "속도가 유리합니다."


def test_code_indent_kept_when_sentence_dropped():
    text = "설명입니다. 이건 更快합니다.\n```python\ndef f():\n    return 1\n```"
    out, _ = ff.fix(text, lambda s: "更快")
    assert "    return 1" in out and "更快" not in out


def test_rewrite_that_only_deletes_the_word_is_rejected():
    text = "set이 더 빠릅니다. set은 해시로 찾기 때문에 속도上有利합니다."
    out, _ = ff.fix(text, lambda s: "set은 해시로 찾기 때문에 속도합니다.")
    assert out == "set이 더 빠릅니다."


def test_many_mixed_sentences_are_translated_whole():
    text = " ".join(f"파티션 {i}번은 数据를 保存합니다." for i in range(5)) + " 나머지 설명은 한국어로 충분히 길게 씁니다."
    assert not ff.mostly_foreign(text)
    out, n = ff.fix(text, rewrite=lambda s: "x", translate=lambda t: "파티션은 데이터를 나눠 저장합니다.")
    assert out == "파티션은 데이터를 나눠 저장합니다." and n == 1


def test_echoed_instruction_is_never_shown():
    """12/24 m-neg-02: 답에 '고친 문장: 고친 문장 하나만 출력하세요.'가 나갔다."""
    src = "저는 实时 정보를 볼 수 없습니다. 파일을 다시 올려 주세요."
    for echo in ("고친 문장: 고친 문장 하나만 출력하세요.", "고친 문장 하나만 출력하세요.", "섞인 낱말만 같은 뜻의 한국어 낱말로 바꾸고 나머지는 그대로 두세요.", "네." * 80):
        out, _ = ff.fix(src, lambda s, e=echo: e)
        assert out.strip() == "파일을 다시 올려 주세요.", out
    out, _ = ff.fix(src, lambda s: "고친 문장: 저는 실시간 정보를 볼 수 없습니다.")
    assert out.startswith("저는 실시간 정보를 볼 수 없습니다.")
    long = "这是一个很长的中文回答没有韩文内容所以需要整个翻译成韩文才可以"
    assert ff.fix(long, None, translate=lambda t: "설명 없이 옮긴 글만 출력하세요.")[0] == ff.FAILED


def test_dot_names_keep_their_space():
    """12/24: "값은 .env로"가 "값은.env로"가 됐다."""
    assert ff.strip_foreign("값은 .env로 옮기고 .gitignore에 넣어요 .") == "값은 .env로 옮기고 .gitignore에 넣어요."
