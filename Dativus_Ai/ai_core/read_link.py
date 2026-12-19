"""링크 읽기 — 사용자가 준 웹 주소의 본문을 가져온다 (본문 고르기는 trafilatura).

서버가 대신 여는 것이라 집 안쪽 주소(공유기, Neo4j, 다른 컨테이너)를 열어 주지 않도록 막는다.
- http/https, 기본 포트만. 주소에 아이디·비밀번호가 있으면 거절
- 이름이 가리키는 IP가 하나라도 공개 주소가 아니면 거절하고, 확인한 바로 그 IP로 접속한다 (확인 뒤 바꿔치기 방지)
- 다른 주소로 넘기면(리다이렉트) 처음부터 다시 확인한다
본문은 남이 쓴 글이다. 프롬프트에는 '자료'로만 넣는다 (nodes.py).
"""
from __future__ import annotations

import http.client
import ipaddress
import re
import socket
import ssl
import time
import zlib
from urllib.parse import quote, urljoin, urlsplit

MAX_BYTES = 2_000_000
MAX_CHARS = 12_000         # 모델에는 고른 문장만 가므로(link_digest) 고를 거리를 넉넉히
TIMEOUT = 8
MAX_REDIRECTS = 3
_URL_RE = re.compile(r"https?://[^\s<>\"'`)\]}]+", re.IGNORECASE)
# 링크 뒤에 붙은 말이 '읽어 달라'거나 '이 글에 대한 질문'이면 읽는다 (12/20: "호환성은 어떻게 돼?"가 안 잡혀 모델 지식으로 답함)
_READ_RE = re.compile(r"요약|읽|정리|내용|핵심|알려|설명|번역|무슨\s*(?:글|말|얘기)|뭐라|뭐야|봐\s*줘|어때|소개"
                      r"|어떻게|어떤|무엇|뭐|왜|언제|누가|누구|몇|얼마|있어|있나|인가|맞아|차이|\?")
_TROUBLE_RE = re.compile(r"에러|오류|error|exception|접속|안\s*(?:돼|되|열)|curl|fetch\(|requests\.|axios|코드", re.IGNORECASE)


class CannotRead(Exception):
    """읽지 못한 까닭 (사용자에게 그대로 보여 준다)."""


def link_to_read(query: str) -> str | None:
    """읽어 달라는 링크. 오류 상담이나 코드 속 주소는 아니다."""
    q = query or ""
    m = _URL_RE.search(q)
    if not m:
        return None
    url = m.group(0).rstrip(".,;:!?~")
    rest = (q[:m.start()] + " " + q[m.end():]).strip(" .,()[]")
    if _TROUBLE_RE.search(rest) or (rest and not _READ_RE.search(rest)):
        return None
    host = (urlsplit(url).hostname or "").lower()
    if not host or "." not in host:
        return None
    try:
        return url if is_public_ip(str(ipaddress.ip_address(host))) else None
    except ValueError:
        return url


def is_public_ip(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip.split("%")[0])
    except ValueError:
        return False
    if isinstance(a, ipaddress.IPv6Address):
        if a.ipv4_mapped:
            a = a.ipv4_mapped
        elif a in ipaddress.ip_network("64:ff9b::/96") or a.sixtofour or a.teredo:   # 안에 IPv4가 숨은 주소
            return False
    return a.is_global and not a.is_multicast


def check_url(url: str) -> str:
    """열어도 되는 주소면 접속할 IP를, 아니면 CannotRead."""
    try:
        u = urlsplit(url)
        port = u.port
    except ValueError:
        raise CannotRead("주소 모양이 올바르지 않아요.") from None
    if u.scheme not in ("http", "https") or not u.hostname:
        raise CannotRead("http나 https 주소만 읽을 수 있어요.")
    if u.username or u.password or port not in (None, 80, 443):
        raise CannotRead("이 주소는 안전을 위해 열지 않아요.")
    try:
        ips = {r[4][0] for r in socket.getaddrinfo(u.hostname, port or (443 if u.scheme == "https" else 80), type=socket.SOCK_STREAM)}
    except OSError:
        raise CannotRead("주소를 찾지 못했어요. 철자를 확인해 주세요.") from None
    if not ips or not all(is_public_ip(i) for i in ips):
        raise CannotRead("집이나 회사 안쪽 주소는 열지 않아요.")
    return sorted(ips, key=lambda i: ":" in i)[0]      # IPv4 먼저


def _get_once(url: str, ip: str) -> tuple[int, dict, bytes]:
    u = urlsplit(url)
    https = u.scheme == "https"
    port = u.port or (443 if https else 80)
    sock = socket.create_connection((ip, port), timeout=TIMEOUT)
    try:
        if https:
            sock = ssl.create_default_context().wrap_socket(sock, server_hostname=u.hostname)
        conn = http.client.HTTPConnection(u.hostname, port, timeout=TIMEOUT)
        conn.sock = sock
        path = quote(u.path or "/", safe="/%:@!$&'()*+,;=~-._") + ("?" + quote(u.query, safe="/%:@!$&'()*+,;=~-._?") if u.query else "")
        conn.request("GET", path, headers={"User-Agent": "Mozilla/5.0 (compatible; DativusReader/1.0)", "Accept": "text/html,text/plain;q=0.9",
                                           "Accept-Language": "ko,en;q=0.8", "Accept-Encoding": "gzip", "Connection": "close"})
        r = conn.getresponse()
        headers = {k.lower(): v for k, v in r.getheaders()}
        body, start = b"", time.monotonic()
        while r.status == 200 and len(body) < MAX_BYTES:
            chunk = r.read(65536)
            if not chunk:
                break
            body += chunk
            if time.monotonic() - start > TIMEOUT * 2:
                raise CannotRead("페이지가 너무 느려서 읽다가 멈췄어요.")
        if headers.get("content-encoding", "").lower() == "gzip":
            body = zlib.decompressobj(31).decompress(body, MAX_BYTES)   # 풀었을 때 커지는 것도 막는다
        return r.status, headers, body
    finally:
        sock.close()


def fetch(url: str) -> tuple[str, dict, bytes]:
    for _ in range(MAX_REDIRECTS + 1):
        ip = check_url(url)
        try:
            status, headers, body = _get_once(url, ip)
        except (OSError, http.client.HTTPException, zlib.error) as e:
            raise CannotRead(f"페이지를 열지 못했어요 ({type(e).__name__}).") from None
        if status in (301, 302, 303, 307, 308) and headers.get("location"):
            url = urljoin(url, headers["location"])
            continue
        if status in (401, 403):
            raise CannotRead("로그인이 필요하거나 자동으로 읽는 것을 막아 둔 페이지예요.")
        if status != 200:
            raise CannotRead(f"페이지가 오류를 돌려줬어요 ({status}).")
        return url, headers, body
    raise CannotRead("주소가 계속 다른 곳으로 넘어가서 멈췄어요.")


def read(url: str) -> dict:
    """{title, text, url, cut}. 못 읽으면 CannotRead."""
    final, headers, body = fetch(url)
    kind = headers.get("content-type", "").lower()
    if kind and not re.search(r"text/html|xhtml|text/plain", kind):
        raise CannotRead("글이 아닌 파일이라 읽지 못했어요. PDF는 파일로 올려 주세요.")
    import trafilatura
    if "text/plain" in kind:
        title, text = "", body.decode("utf-8", "replace")
    else:
        text = trafilatura.extract(body, url=final, include_comments=False, include_tables=True) or ""
        meta = trafilatura.extract_metadata(body, default_url=final)
        title = (getattr(meta, "title", "") or "") if meta else ""
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) < 80:
        raise CannotRead("본문을 찾지 못했어요. 로그인하거나 화면에서 따로 불러오는 페이지일 수 있어요.")
    return {"title": title.strip()[:150], "text": text[:MAX_CHARS], "url": final, "cut": len(text) > MAX_CHARS}
