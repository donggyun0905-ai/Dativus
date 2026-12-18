from ai_core.review import tidy_answer


def test_star_ratings_become_words():
    t = tidy_answer("| 러닝 커브 | ★★★★☆ | ★★☆☆☆ |")
    assert t == "| 러닝 커브 | 높음 | 낮음 |"


def test_broken_recommend_line():
    assert tidy_answer("**추천:** • A안*") == "**추천:** A안"
    assert tidy_answer("- **추천**: *React* — 생태계가 큼") == "**추천:** React — 생태계가 큼"


def test_leaves_other_text():
    s = "> **요약:** 좋아요\n### React\n- **잘 맞는 경우:** 큰 팀\n추천할 만한 점이 많아요"
    assert tidy_answer(s) == s
