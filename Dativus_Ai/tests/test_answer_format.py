from ai_core import answer_format as af


WIKI = ("파이썬은 1991년 귀도 반 로섬이 만든 언어입니다. 파이썬은 읽기 쉬운 문법을 가집니다. "
        "파이썬은 데이터 분석과 웹 개발에 널리 쓰입니다. 파이썬은 무료입니다.")


def test_repeated_topic_found_and_fixed():
    assert af.repeated_topic(WIKI) == "파이썬"
    assert "repeat_start" in af.check("general", WIKI)
    out = af.tidy(WIKI)
    assert out.startswith("파이썬은 1991년")
    assert out.count("파이썬은") == 1
    assert "읽기 쉬운 문법을 가집니다" in out
    assert af.check("general", out) == []


def test_two_same_starts_are_fine():
    t = "React는 UI 라이브러리입니다. React는 메타가 만들었습니다. 컴포넌트로 화면을 나눕니다."
    assert af.repeated_topic(t) is None
    assert af.tidy(t) == t


def test_repeated_topic_in_bullets():
    t = "정리:\n- Kafka는 로그 저장소다.\n- Kafka는 파티션으로 나뉜다.\n- Kafka는 빠르다."
    out = af.tidy(t)
    assert out.count("Kafka는") == 1
    assert "- 파티션으로 나뉜다." in out


def test_code_block_untouched():
    t = ("x는 숫자다. x는 정수다. x는 양수다.\n```python\nx는 = 1\n```")
    out = af.tidy(t)
    assert "x는 = 1" in out


def test_tail_removed():
    t = "도커 컴포즈는 여러 컨테이너를 한 파일로 띄웁니다.\n\n더 궁금한 점이 있으면 언제든지 물어보세요!"
    assert "tail" in af.check("general", t)
    assert af.tidy(t) == "도커 컴포즈는 여러 컨테이너를 한 파일로 띄웁니다."


def test_tail_in_same_line():
    t = "서울입니다. 도움이 되었으면 좋겠습니다."
    assert af.tidy(t) == "서울입니다."


def test_tail_only_answer_kept():
    t = "궁금한 점이 있으면 물어보세요."
    assert af.tidy(t) == t


def test_brief_one_line():
    q = "벡터 데이터베이스가 뭔지 한 줄로 알려줘"
    t = "벡터 데이터베이스는 임베딩을 저장하고 비슷한 것을 찾는 DB입니다. 검색 증강에 많이 씁니다. 예로 Milvus가 있습니다."
    assert af.wanted_lines(q) == 1
    assert "not_brief" in af.check("general", t, q)
    out = af.tidy(t, q)
    assert out == "벡터 데이터베이스는 임베딩을 저장하고 비슷한 것을 찾는 DB입니다."
    assert af.check("general", out, q) == []


def test_brief_three_lines():
    q = "도커 컴포즈 쓰는 이유를 세 줄로"
    t = "1. 여러 컨테이너를 한 번에 띄운다.\n2. 설정을 파일로 남긴다.\n3. 누구나 같은 환경을 만든다.\n4. 네트워크를 알아서 묶는다."
    assert af.tidy(t, q).count("\n") == 2
    assert af.wanted_lines("오늘 뭐 할까") is None


def test_template_and_placeholder():
    assert "template" in af.check("general", "### Step 1\n하세요")
    assert "template" in af.check("expert", "### A안\n- 좋음")
    assert "placeholder" in af.check("compare", "| 기준 | A |\n추천: (하나를 고르고 이유 한 문장)")


def test_empty_and_long():
    assert af.check("general", "  ") == ["empty"]
    assert "too_long" in af.check("general", "가" * 800)
    assert "too_many_paragraphs" in af.check("general", "a.\n\nb.\n\nc.\n\nd.")


def test_open_code_block():
    assert "open_code" in af.check("coding", "```python\nprint(1)")


def test_placeholder_ignores_code():
    t = "예시입니다.\n```jsx\n<p>Count is: {count}</p>\n```"
    assert af.check("coding", t) == []


def test_stray_closing_fence_removed():
    t = "```js\nconsole.log(1)\n```\n\n그래서 O(log n)입니다.\n```"
    out = af.tidy(t)
    assert out.endswith("O(log n)입니다.")
    assert af.check("coding", out) == []


def test_unclosed_fence_closed():
    out = af.tidy("코드:\n```python\nprint(1)")
    assert out.endswith("print(1)\n```")


def test_inline_fence_and_leak():
    t = "``` apt-get install docker.io -y ``` 이 명령어로 설치합니다. [이전 대화] ```"
    out = af.tidy(t)
    assert out == "`apt-get install docker.io -y` 이 명령어로 설치합니다."
    assert af.check("coding", out) == []


def test_thanks_reply_is_not_tail():
    assert af.check("general", "별 말씀을요, 다른 도움이 필요하면 언제든지 물어보세요.") == []
