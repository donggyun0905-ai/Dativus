"""앱·사이트·활동 이름을 종류로 나누는 작은 사전 (모델 없음).

창 기록에는 종류가 work / video처럼 크게만 있고, 하루 요약에는 이름만 있다.
여기 없는 이름은 '모름'으로 두고, 답할 때 모른다고 밝힌다. 짐작해서 넣지 않는다.
"""
from __future__ import annotations

import re

# 이름에 이 말이 들어 있으면 그 종류. 위에서부터 보고, 한 이름이 여러 종류일 수 있다
NAME_WORDS: dict[str, tuple[str, ...]] = {
    "공부": ("공부", "강의", "인프런", "백준", "프로그래머스", "leetcode", "coursera", "udemy", "유데미", "학습", "시험", "자격증",
           "문제 풀이", "스터디", "노마드", "패스트캠퍼스", "edx", "codeforces", "boj",
           "inflearn", "acmicpc", "programmers", "강좌", "튜토리얼", "tutorial", "lecture"),
    "코딩": ("코딩", "vs code", "vscode", "visual studio", "code", "code.exe", "intellij", "인텔리", "idea64", "pycharm", "파이참", "cursor",
           "webstorm", "android studio", "xcode", "github", "깃허브", "gitlab", "stack overflow", "stackoverflow", "datagrip", "dbeaver",
           "터미널", "terminal", "powershell", "docker", "jupyter", "colab", "개발", "쿼리", "claude code", "goland", "clion", "postman"),
    "업무": ("업무", "jira", "지라", "confluence", "excel", "엑셀", "powerpoint", "파워포인트", "word", "hwp", "한글 문서", "notion", "노션",
           "figma", "피그마", "tableau", "태블로", "outlook", "gmail", "메일", "회의", "zoom", "teams", "slack", "슬랙", "linear", "asana",
           "trello", "google docs", "docs.google", "obsidian", "옵시디언", "문서", "디자인"),
    "영상": ("youtube", "유튜브", "netflix", "넷플릭스", "tving", "티빙", "wavve", "웨이브", "왓챠", "watcha", "disney", "디즈니",
           "치지직", "chzzk", "twitch", "트위치", "아프리카", "soop", "영화", "드라마", "영상", "쿠팡플레이", "laftel", "라프텔"),
    "게임": ("게임", "steam", "스팀", "리그 오브 레전드", "league of legends", "롤", "발로란트", "valorant", "메이플", "오버워치", "overwatch",
           "배틀그라운드", "pubg", "로스트아크", "minecraft", "마인크래프트", "nexon", "넥슨", "피파", "fc online", "서든", "던전앤파이터"),
    "SNS": ("instagram", "인스타", "facebook", "페이스북", "twitter", "트위터", "x.com", "tiktok", "틱톡", "threads", "스레드", "reddit"),
    "메신저": ("카카오톡", "카톡", "kakaotalk", "discord", "디스코드", "telegram", "텔레그램", "라인 메신저", "메신저"),
    "음악": ("spotify", "스포티파이", "melon", "멜론", "genie", "지니뮤직", "youtube music", "유튜브 뮤직", "벅스", "음악", "flo 음악"),
    "웹툰": ("웹툰", "webtoon", "만화", "레진", "카카오페이지"),
    "쇼핑": ("쿠팡", "coupang", "11번가", "gmarket", "g마켓", "쇼핑", "무신사", "올리브영", "스마트스토어", "당근"),
    "쉼": ("휴식", "쉼", "낮잠", "산책"),
}
WORK = frozenset({"코딩", "업무"})
STUDY = frozenset({"공부"})
FUN = frozenset({"영상", "게임", "SNS", "음악", "웹툰", "쇼핑", "쉼"})

# 질문에 이 말이 있으면 그 종류들을 묻는 것
_ASK: tuple[tuple[str, frozenset], ...] = (
    (r"공부|학습|스터디", STUDY),
    (r"코딩|개발|프로그래밍|코드", frozenset({"코딩"})),
    (r"영상|동영상|방송|드라마|영화", frozenset({"영상"})),
    (r"게임", frozenset({"게임"})),
    (r"SNS|sns|에스엔에스", frozenset({"SNS"})),
    (r"메신저|채팅", frozenset({"메신저"})),
    (r"음악|노래", frozenset({"음악"})),
    (r"웹툰|만화", frozenset({"웹툰"})),
    (r"쇼핑", frozenset({"쇼핑"})),
    (r"업무|(?<![가-힣\d])일(?:한|은|을|만)(?![가-힣])|일한|일은|일을|일\s*얼마|일\s*몇|작업", WORK),
    (r"(?<![가-힣])논(?![가-힣])|놀았|논\s*시간|쉰|쉬었|휴식|딴짓|여가", FUN),
)
# 같은 것을 부르는 다른 이름
_ALIASES = (("youtube", "유튜브", "유튭"), ("카카오톡", "카톡", "kakaotalk"), ("notion", "노션"), ("github", "깃허브", "깃헙"),
            ("instagram", "인스타그램", "인스타"), ("netflix", "넷플릭스", "넷플"), ("slack", "슬랙"), ("discord", "디스코드", "디코"),
            ("excel", "엑셀"), ("figma", "피그마"), ("vs code", "vscode", "브이에스코드", "비주얼 스튜디오 코드", "code", "code.exe"),
            ("intellij", "인텔리제이"), ("pycharm", "파이참"), ("chrome", "크롬"), ("naver", "네이버"), ("jira", "지라"),
            ("리그 오브 레전드", "롤", "league of legends"), ("steam", "스팀"), ("spotify", "스포티파이"), ("melon", "멜론"),
            ("twitch", "트위치"), ("tving", "티빙"), ("chzzk", "치지직"), ("facebook", "페이스북"), ("tableau", "태블로"))


def _has(text: str, word: str) -> bool:
    """영어 이름은 낱말 경계로 ('x.com'이 'netflix.com'에 걸리지 않게), 한글은 포함 여부로."""
    if word.isascii():
        return bool(re.search(r"(?<![a-z0-9])" + re.escape(word) + r"(?![a-z0-9])", text))
    if len(word) == 1:   # '롤'이 '컨트롤'에 걸리지 않게
        return bool(re.search(r"(?<![가-힣])" + word + r"(?:은|는|을|를|이|도|만)?(?![가-힣])", text))
    return word in text


def kinds_of(name: str) -> frozenset:
    n = (name or "").lower()
    found = {k for k, words in NAME_WORDS.items() if any(_has(n, w) for w in words)}
    if "쉼" in found:          # 'YouTube 휴식'은 공부·일이 아니다
        found -= STUDY | WORK
    if "음악" in found:        # 'YouTube Music'은 영상이 아니다
        found -= {"영상"}
    if "쇼핑" in found and "영상" in found:   # 쿠팡플레이
        found -= {"쇼핑"}
    return frozenset(found)


def asked_kinds(query: str) -> frozenset:
    """질문이 묻는 종류. 없으면 빈 집합."""
    out: set = set()
    for pat, kinds in _ASK:
        if re.search(pat, query or ""):
            out |= kinds
    return frozenset(out)


def named_items(query: str, names: list[str]) -> list[str]:
    """질문에 이름이 나온 항목 ('유튜브 몇 시간?' → YouTube)."""
    q = (query or "").lower()
    wanted = [a for a in _ALIASES if any(_has(q, w) for w in a)]
    out = []
    for name in names:
        n = name.lower()
        if any(any(_has(n, w) for w in a) for a in wanted):
            out.append(name)
        elif any(len(t) >= 2 and _has(q, t) for t in re.findall(r"[a-z][a-z0-9.+#]+", n)):
            out.append(name)
    return out
