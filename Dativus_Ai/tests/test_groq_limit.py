import pytest

from ai_core import groq_limit as gl
from ai_core import web_search

DAY = ("Error code: 429 - {'error': {'message': 'Rate limit reached for model `m` on requests per day (RPD): "
       "Limit 100, Used 100, Requested 1. Please try again in 14m24s.', 'code': 'rate_limit_exceeded'}}")
MINUTE = DAY.replace("requests per day (RPD)", "tokens per minute (TPM)").replace("14m24s", "2.5s")


@pytest.fixture(autouse=True)
def _clean():
    gl.reset()
    yield
    gl.reset()


def test_daily_and_minute_limits_are_told_apart():
    assert gl.is_daily(DAY) and not gl.is_daily(MINUTE) and not gl.is_daily("connection error per day")
    assert not gl.note("m", MINUTE) and not gl.spent("m")


def test_daily_limit_is_remembered_per_model_until_it_ends():
    assert gl.note("m", DAY, now=1000)
    assert gl.spent("m", now=1000 + 863) and not gl.spent("m", now=1000 + 865)
    assert not gl.spent("other", now=1001)


@pytest.mark.parametrize("text,sec", [("try again in 1h2m3s", 3600), ("try again in 1m26.4s", 86.4), ("try again in 5s", 60),
                                      ("try again in 450ms", 600), ("", 600)])
def test_wait_seconds(text, sec):
    assert gl.wait_seconds(text) == pytest.approx(sec)


def test_short_reply_always_says_the_limit_is_spent():
    assert gl.short_reply("파이썬은 언어예요.").startswith(gl.NOTICE) and "언어예요" in gl.short_reply("파이썬은 언어예요.")
    for bad in ("", "申し訳ありません", "I don't know", "这是한국어"):
        assert gl.short_reply(bad) == f"{gl.NOTICE}\n\n{gl.ASK_LATER}"


def test_search_results_keep_commas_and_drop_duplicates():
    rows = [{"title": "A", "href": "https://a.com", "body": "September 9, 2026 - 본문"},
            {"title": "A", "href": "https://a.com", "body": "중복"},
            {"title": "B", "href": "/go/v1/xxx", "body": "주소가 반쪽"}, {"title": "", "href": "https://c.com", "body": ""}]
    assert web_search.format_results(rows) == "- A: September 9, 2026 - 본문 (https://a.com)\n- B: 주소가 반쪽"
    assert web_search.format_results([]) == "" and web_search.format_results(None) == ""
