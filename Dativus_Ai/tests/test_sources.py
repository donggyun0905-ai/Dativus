from ai_core import sources


def _r(docs, metas, dists):
    return {"documents": [docs], "metadatas": [metas], "distances": [dists]}


def test_tag_only_close_chunks():
    r = _r(["가까운 조각", "먼 조각", "가져온 대화"],
           [{"file_name": "회의록.pdf", "page": 3}, {"file_name": "규정.txt"}, {"file_name": "import:chatgpt"}],
           [0.3, 0.8, 0.2])
    out = sources.tag_result(r)
    assert out[0] == "[문서: 회의록.pdf · 3쪽]\n가까운 조각"
    assert out[1] == "먼 조각"
    assert out[2] == "가져온 대화"


def test_used_needs_shared_words():
    ctx = ("[서브쿼리: 예산]\n[문서: 예산안.pdf · 2쪽]\n2027년 마케팅 예산은 1500만원이며 인스타그램 광고에 집중한다\n"
           "[문서: 휴가규정.txt]\n연차는 입사 1년 뒤부터 15일 부여한다")
    answer = "> **요약:** 2027년 마케팅 예산 1500만원을 인스타그램 광고에 쓰는 안을 권합니다."
    assert sources.used(answer, [ctx]) == ["예산안.pdf · 2쪽"]
    assert sources.used("오늘 날씨가 좋네요", [ctx]) == []


def test_footer():
    assert sources.footer([]) == ""
    assert sources.footer(["a.pdf", "b.txt"]) == "\n\n> 📄 출처: a.pdf, b.txt"


def test_missing_distances_means_no_tag():
    r = {"documents": [["조각"]], "metadatas": [[{"file_name": "a.pdf"}]]}
    assert sources.tag_result(r) == ["조각"]
