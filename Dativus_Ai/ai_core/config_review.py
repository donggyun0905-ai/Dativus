"""설정 봐주기 — docker-compose, Kafka 설정, ClickHouse 테이블을 붙여 넣으면 언제 탈이 나는지 짚는다 (모델 없음, 순수 함수, 테스트 있음).

**붙여 넣은 비밀값은 어디에도 되풀이하지 않는다.** 답과 캔버스에는 칸 이름만 쓴다.
ClickHouse 테이블의 규칙은 clickhouse_review.py.
"""
from __future__ import annotations

import re
from typing import NamedTuple

import yaml

from ai_core import clickhouse_review
from ai_core.erd_review import _ICON, LEVELS

SHOW = 4
MAX_LEN = 60000


class Finding(NamedTuple):
    level: str
    stage: str     # 서비스·테이블·파일 이름
    what: str
    when: str
    fix: str
    why: str


_ASK = re.compile(r"봐\s*줘|봐\s*줄|봐\s*주|검토|리뷰|점검|문제|괜찮|어때|빠진|빠뜨|놓친|맞아|맞나|맞을까|위험|안전|보안|개선|고칠|이상")
_NOT = re.compile(r"오류|에러|error|exception|안\s*(?:돼|되|떠|켜|뜨)|설명해|무슨\s*뜻|바꿔\s*줘|변환|만들어|짜\s*줘|작성|추가해|번역|요약", re.I)
_YAML_TOP = re.compile(r"^(?:name|version|services|volumes|networks|configs|secrets|x-[\w-]+)\s*:", re.M)
_KAFKA_LINE = re.compile(r"^\s*[\"']?((?:[a-z]+\.)+[a-z]+(?:\.[a-z]+)*|acks|retries)[\"']?\s*[=:]\s*[\"']?([^\s\"',#]*)[\"']?\s*,?\s*(?:#.*)?$", re.M)
_KAFKA_KEYS = re.compile(r"^(?:broker\.id|node\.id|process\.roles|log\.[\w.]+|retention\.\w+|bootstrap\.servers|group\.id|enable\.auto\.commit|auto\.offset\.reset|acks|min\.insync\.replicas|replication\.factor|default\.replication\.factor|"
                         r"num\.partitions|cleanup\.policy|unclean\.leader\.election\.enable|enable\.idempotence|advertised\.listeners|listeners|offsets\.topic\.replication\.factor|auto\.create\.topics\.enable|max\.poll\.\w+(?:\.ms)?|linger\.ms|batch\.size|"
                         r"transaction\.state\.log\.\w+(?:\.\w+)*|isolation\.level|delivery\.timeout\.ms|controller\.quorum\.voters|zookeeper\.connect|sasl\.[\w.]+)$")


# ── 말에서 설정 꺼내기 ────────────────────────────────────────

def split(query: str) -> tuple[str, str, str]:
    """(종류, 설정 글, 앞뒤의 말). 종류: compose | kafka | clickhouse | "" """
    q = query or ""
    if len(q) > MAX_LEN:
        return "", "", q
    fences = re.findall(r"```[ \t]*[\w.-]*[ \t]*\n([\s\S]*?)```", q)
    said = re.sub(r"```[\s\S]*?```", " ", q) if fences else ""
    body = "\n".join(fences) if fences else q
    if clickhouse_review.has_table(body):
        if fences:
            return "clickhouse", body, said
        m = re.search(r"\bCREATE\s+(?:TABLE|DATABASE|MATERIALIZED)\b", body, re.I)
        tail = re.search(r";(?=[^;]*[가-힣][^;]*$)(?![\s\S]*\b(?:CREATE|SELECT|SETTINGS)\b)|\n[ \t]*(?=[가-힣])(?![\s\S]*\bCREATE\b)", body, re.I)
        end = tail.end() if tail else len(body)
        return "clickhouse", body[m.start():end], f"{body[:m.start()]} {body[end:]}"
    if re.search(r"^services\s*:", body, re.M):
        m = _YAML_TOP.search(body)
        lines = body[m.start():].split("\n")
        end = next((i for i, l in enumerate(lines) if re.match(r"[가-힣]", l)), len(lines))
        return "compose", "\n".join(lines[:end]), said if fences else f"{body[:m.start()]} {' '.join(lines[end:])}"
    hits = [m for m in _KAFKA_LINE.finditer(body) if _KAFKA_KEYS.match(m.group(1))]
    if len(hits) >= 2:
        return "kafka", body[hits[0].start():hits[-1].end()], said if fences else f"{body[:hits[0].start()]} {body[hits[-1].end():]}"
    return "", "", q


def is_config(query: str) -> bool:
    kind, body, said = split(query)
    said = re.sub(r"^\s*(?:#|--).*$", " ", said, flags=re.M)      # 파일 머리의 주석은 말이 아니다
    if not kind or _NOT.search(said) or re.search(r"\bERD\b|이알디|관계도|그려|다이어그램", said, re.I) or kind != "compose" and re.search(r"^\s*(?:def|class|import|from)\s+\w", body, re.M):
        return False
    if re.sub(r"[\s;`:.,#\-]+", "", said) and not _ASK.search(said) and not re.search(r"설계|구조", said):
        return False
    return kind != "compose" or bool(_services(_load(body)))


# ── docker-compose ───────────────────────────────────────────

class _Loader(yaml.SafeLoader):
    """compose의 `!override`·`!reset` 같은 표시는 안의 값만 읽는다."""


def _tagged(loader, _suffix, node):
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node, deep=True)
    return loader.construct_sequence(node, deep=True) if isinstance(node, yaml.SequenceNode) else loader.construct_scalar(node)


_Loader.add_multi_constructor("!", _tagged)


def _load(text: str) -> dict:
    if len(re.findall(r"<<\s*:|[\[,:\-]\s*\*\w", text)) > 40:      # 별칭을 겹겹이 불려 메모리를 채우는 글은 읽지 않는다
        return {}
    try:
        data = yaml.load(text, Loader=_Loader)  # noqa: S506 — SafeLoader를 이어받았다
    except (yaml.YAMLError, ValueError, TypeError, RecursionError):
        return {}
    return data if isinstance(data, dict) else {}


def _services(data: dict) -> dict[str, dict]:
    s = data.get("services")
    return {str(k): v for k, v in s.items() if isinstance(v, dict)} if isinstance(s, dict) else {}


# 이미지 → (이름, 자료가 있는 자리, 밖에서 붙는 포트, 종류). 종류: db | cache | queue | admin
_IMAGES = (
    (r"(?:^|/)(?:postgres|postgis|pgvector|timescaledb)\b", "PostgreSQL", "/var/lib/postgresql/data", {5432}, "db"), (r"(?:^|/)(?:mysql|mariadb)\b", "MySQL", "/var/lib/mysql", {3306}, "db"),
    (r"(?:^|/)mongo\b", "MongoDB", "/data/db", {27017}, "db"), (r"oracle", "Oracle", "/opt/oracle/oradata", {1521}, "db"),
    (r"clickhouse", "ClickHouse", "/var/lib/clickhouse", {8123, 9000}, "db"), (r"(?:^|/)neo4j\b", "Neo4j", "/data", {7474, 7687}, "db"),
    (r"elasticsearch|opensearch(?!-dash)", "Elasticsearch", "/usr/share/elasticsearch/data", {9200}, "db"), (r"(?:^|/)minio\b", "MinIO", "/data", {9000, 9001}, "db"),
    (r"(?:^|/)(?:redis|valkey)\b(?!.*exporter)", "Redis", "/data", {6379}, "cache"), (r"(?:kafka|cp-server|redpanda)(?!.*(?:exporter|ui|connect|rest|init))", "Kafka", "", {9092, 9093, 9094, 29092}, "queue"),
    (r"rabbitmq", "RabbitMQ", "/var/lib/rabbitmq", {5672, 15672}, "queue"), (r"grafana/grafana", "Grafana", "/var/lib/grafana", {3000}, "admin"),
    (r"prom/prometheus", "Prometheus", "/prometheus", {9090}, "admin"), (r"flink", "Flink", "", {8081}, "admin"), (r"airflow", "Airflow", "", {8080}, "admin"),
    (r"kafka-ui|kafdrop|akhq", "Kafka 화면", "", {8080, 9000}, "admin"), (r"adminer|phpmyadmin|pgadmin|mongo-express", "DB 관리 화면", "", {80, 8080, 8081}, "admin"), (r"superset", "Superset", "", {8088}, "admin"),
    (r"docker-socket-proxy|portainer", "Docker 관리", "", {2375, 9000, 9443}, "admin"), (r"ollama", "Ollama", "/root/.ollama", {11434}, "admin"),
)
_SECRET = re.compile(r"PASSWORD|PASSWD|SECRET|TOKEN(?!S|_ALGO)|API_?KEY|PRIVATE_KEY|ACCESS_KEY|_AUTH$|CREDENTIALS|JWT_KEY|FERNET", re.I)
_NOT_SECRET = re.compile(r"_FILE$|_PATH$|ALGORITHM|EXPIR|_TTL|_URL$|_USER(?:NAME)?$|ENABLED?$|ALLOW_EMPTY|_LENGTH|_HOURS|_MINUTES|_ID$", re.I)
_WEAK = re.compile(r"^(?:change[-_ ]?me\w*|password\d*|passw0rd|secret|admin\d*|root\d*|test\d*|1234\d*|qwer\w*|postgres|mysql|example|minioadmin|guest|default|0000)$", re.I)


def _env(svc: dict) -> dict[str, str]:
    e = svc.get("environment") or {}
    if isinstance(e, dict):
        return {str(k): "" if v is None else str(v).lower() if isinstance(v, bool) else str(v) for k, v in e.items()}
    return {k: v for k, _, v in (str(x).partition("=") for x in e if isinstance(x, (str, int)))} if isinstance(e, list) else {}


def _list(v) -> list:
    return v if isinstance(v, list) else list(v) if isinstance(v, dict) else [] if v is None else [v]


def _known(svc: dict) -> tuple[str, str, set, str]:
    image = str(svc.get("image") or "")
    name = image.split("@")[0]
    return next(((n, d, p, k) for pat, n, d, p, k in _IMAGES if re.search(pat, name, re.I)), ("", "", set(), ""))


def _tag(image: str) -> str:
    last = re.sub(r"\$\{[^:}]+:-([^}]*)\}", r"\1", image).split("@")[0].rsplit("/", 1)[-1]
    return last.partition(":")[2]


def _major(tag: str) -> int:
    m = re.match(r"v?(\d+)", tag)
    return int(m.group(1)) if m else 0


def _ports(svc: dict) -> list[tuple[str, str, int]]:
    """(여는 주소, 바깥 포트, 안쪽 포트). 바깥으로 안 여는 것(안쪽 포트만)도 든다."""
    out = []
    for p in _list(svc.get("ports")):
        if isinstance(p, dict):
            ip, host, inner = str(p.get("host_ip") or ""), str(p.get("published") or ""), str(p.get("target") or "")
        else:
            s = re.sub(r"\$\{[^:}]+:?-([^}]*)\}", r"\1", str(p)).split("/")[0]
            m = re.match(r"^(?:(\[[^\]]+\]|[\d.]+|[a-z]\w*|\$\{?\w+\}?):)?(?:([\d\-]*|\$\{?\w+\}?):)?([\d\-]+)$", s)
            if not m:
                continue
            ip, host, inner = m.group(1) or "", m.group(2) or "", m.group(3)
            if ip.isdigit() and not host:
                ip, host = "", ip
        if (n := inner.split("-")[0]).isdigit():
            out.append((ip, host, int(n)))
    return out


def _mounts(svc: dict) -> list[tuple[str, str]]:
    """(밖, 안)"""
    out = []
    for v in _list(svc.get("volumes")):
        if isinstance(v, dict):
            out.append((str(v.get("source") or ""), str(v.get("target") or "")))
        else:
            s = re.sub(r"\$\{([^}]*)\}", lambda m: "VAR", str(v))
            parts = s.split(":")
            out.append((parts[0], parts[1]) if len(parts) > 1 else ("", parts[0]))
    return out


def _bytes(v) -> float:
    m = re.match(r"^\s*([\d.]+)\s*([kmgt]?)i?b?\s*$", str(v or ""), re.I)
    return float(m.group(1)) * {"": 1, "k": 2**10, "m": 2**20, "g": 2**30, "t": 2**40}[m.group(2).lower()] if m else 0


def _limit(svc: dict) -> float:
    deploy = svc.get("deploy") if isinstance(svc.get("deploy"), dict) else {}
    res = deploy.get("resources") if isinstance(deploy.get("resources"), dict) else {}
    lim = res.get("limits") if isinstance(res.get("limits"), dict) else {}
    raw = svc.get("mem_limit") or lim.get("memory") or ""
    return _bytes(re.sub(r"\$\{[^:}]+:?-([^}]*)\}", r"\1", str(raw))) or (-1 if raw else 0)      # -1: 변수라 크기를 모름


def _command(svc: dict) -> str:
    return " ".join(str(x) for k in ("entrypoint", "command") for x in _list(svc.get(k)))


def _once(name: str, svc: dict, all_: dict[str, dict]) -> bool:
    """한 번 돌고 끝나는 서비스인가."""
    done = any(isinstance(o.get("depends_on"), dict) and isinstance(d := o["depends_on"].get(name), dict) and d.get("condition") == "service_completed_successfully" for o in all_.values())
    return done or bool(re.search(r"(?:^|[-_])(?:init|migrat\w*|seed|setup|test|tools?|bench|loadtest|k6)(?:$|[-_])", name)) or "tools" in _list(svc.get("profiles")) or str(svc.get("restart")) == "no"


def _names(xs) -> str:
    xs = list(xs)
    return ", ".join(f"`{x}`" for x in xs[:4]) + (f" 외 {len(xs) - 4}개" if len(xs) > 4 else "")


def compose(text: str) -> list[Finding]:
    data = _load(text)
    svcs = _services(data)
    out: list[Finding] = []

    def add(level, stage, what, when, fix, why):
        out.append(Finding(level, stage, what, when, fix, why))

    def together(level, hit, what, when, fix, why):
        """같은 문제가 여러 서비스에 있으면 한 줄로."""
        if hit:
            add(level, hit[0], what, f"{_names(hit)} — {when}" if len(hit) > 1 else when, fix, why)

    overlay = not any(s.get("image") or s.get("build") for s in svcs.values()) or any(not (s.get("image") or s.get("build")) for s in svcs.values())

    # 비밀값
    plain, weak, fallback, trust = [], [], [], []
    for n, s in svcs.items():
        env = _env(s)
        for k, v in env.items():
            if re.search(r"ALLOW_EMPTY_(?:ROOT_)?PASSWORD", k) and v.lower() in ("yes", "true", "1") or k == "POSTGRES_HOST_AUTH_METHOD" and v == "trust":
                trust.append((n, k))
            url = re.search(r"://[^:/@\s]*:([^@\s]+)@", v)
            value = url.group(1) if url else v
            if not url and (not _SECRET.search(k) or _NOT_SECRET.search(k)) or not value or value.lower() in ("none", "true", "false"):
                continue
            value = value.partition("/")[2] if k == "NEO4J_AUTH" else value
            if m := re.fullmatch(r"\$\{\w+:?-(.+)\}", value):
                fallback.append((n, k))
            elif "$" not in value and value:
                (weak if _WEAK.match(value) or value.lower() == n.lower() or value.lower() == env.get(re.sub(r"PASSWORD$", "USER", k), "\0").lower() else plain).append((n, k))
        if re.search(r"--requirepass[ =]+(?!\$)\S", _command(s)):
            plain.append((n, "--requirepass"))
    where = lambda xs: ", ".join(f"`{n}`의 `{k}`" for n, k in xs[:3]) + (f" 외 {len(xs) - 3}개" if len(xs) > 3 else "")
    if weak:
        add("위험", weak[0][0], "누구나 짐작할 비밀번호예요", f"{where(weak)}가 흔한 말이나 계정 이름과 같아요. 포트가 한 번이라도 밖에 열리면 자동으로 돌아다니는 프로그램이 몇 분 안에 들어와요.", "openssl rand -base64 24 로 만든 값을 .env에 적고, 여기에는 ${이름} 으로 쓰기", "연습용이라도 습관이 그대로 실제 서버로 가요. 내 PC 안에서만 쓰는 것이면 급하지 않아요.")
    if plain:
        add("위험", plain[0][0], "비밀값이 파일에 그대로 적혀 있어요", f"{where(plain)}. 이 파일을 GitHub에 올리는 순간 누구나 보고, 나중에 지워도 기록에 남아요.", "값은 .env로 옮기고 ${이름} 으로 쓰기. .env는 .gitignore에 넣기", "이미 올린 적이 있거나 여기에 붙여 넣은 값이 진짜라면, 대화 기록에도 남았으니 새 값으로 바꾸는 게 안전해요. (답에는 값을 적지 않았어요)")
    if fallback:
        add("주의", fallback[0][0], "비밀값을 빠뜨려도 그냥 켜져요", f"{where(fallback)}는 .env가 없으면 파일에 적힌 기본값으로 시작해요. 새 서버에 옮기다 .env를 잊어도 아무도 몰라요.", "${이름:?비밀번호를 .env에 적으세요} — 비어 있으면 시작하지 않아요", "비밀값은 조용히 넘어가는 것보다 크게 실패하는 게 나아요.")
    if trust:
        add("위험", trust[0][0], "비밀번호 없이 들어갈 수 있어요", f"{where(trust)} 설정이라 이 DB에 닿기만 하면 누구나 관리자예요.", "이 줄을 지우고 비밀번호를 정하기", "처음 띄울 때 편하려고 쓰는 설정이에요. 남겨 두기 쉬워요.")

    # 열린 포트
    db_open, admin_open, taken = [], [], {}
    for n, s in svcs.items():
        name, _, ports, kind = _known(s)
        for ip, host, inner in _ports(s):
            if host and host.isdigit():
                taken.setdefault((ip if ip not in ("0.0.0.0",) else "", host), []).append((n, frozenset(map(str, _list(s.get("profiles"))))))
            if ip.startswith(("127.", "localhost", "[::1]")) or ip and not re.match(r"0\.0\.0\.0|\[::\]", ip):
                continue
            if inner in ports:
                (db_open if kind in ("db", "cache", "queue") else admin_open).append((n, host or str(inner)))
    if db_open:
        add("위험", db_open[0][0], "DB·큐가 밖에서 바로 보여요", ", ".join(f"`{n}`의 {p}" for n, p in db_open[:4]) + " 포트가 이 컴퓨터의 모든 주소로 열려요. 공유기나 클라우드에서 포트가 열려 있으면 인터넷에서 바로 접속을 시도할 수 있어요.",
            f"\"127.0.0.1:{db_open[0][1]}:{db_open[0][1]}\" 처럼 앞에 127.0.0.1을 붙이기. 컨테이너끼리만 쓰면 ports를 지우기", "Docker가 여는 포트는 ufw 방화벽 규칙을 건너뛰어요. 막았다고 생각해도 열려 있어요. 같은 compose 안에서는 ports 없이도 서비스 이름으로 통해요.")
    if admin_open:
        add("주의", admin_open[0][0], "관리 화면이 밖에 열려 있어요", ", ".join(f"`{n}`의 {p}" for n, p in admin_open[:4]) + " 화면은 비밀번호가 없거나 처음 값 그대로인 경우가 많아요. 같은 네트워크의 누구나 작업을 지우거나 올릴 수 있어요.",
            f"\"127.0.0.1:{admin_open[0][1]}:…\" 로 묶고, 밖에서 볼 때는 VPN이나 로그인 있는 프록시를 거치기", "Flink처럼 프로그램을 올려 실행하는 화면은 열려 있으면 서버를 통째로 내주는 것과 같아요.")
    for (ip, host), who in taken.items():
        clash = next(((a, b) for i, (a, pa) in enumerate(who) for b, pb in who[i + 1:] if a != b and (not pa or not pb or pa & pb)), None)
        if clash:
            add("위험", clash[1], f"{host} 포트를 둘이 쓰려고 해요", f"`{clash[0]}`가 먼저 {host}을 잡으면 `{clash[1]}`은 'port is already allocated'로 시작하지 못해요.", f"둘 중 하나의 앞쪽 숫자를 바꾸기 (예: \"{int(host) + 1}:…\")", "앞쪽은 이 컴퓨터의 포트, 뒤쪽은 컨테이너 안의 포트예요. 뒤쪽은 겹쳐도 돼요.")

    # 사라지는 자료
    lost, off, soft = [], [], []
    for n, s in svcs.items():
        name, home, _, kind = _known(s)
        if not name or not s.get("image") or _once(n, s, svcs):
            continue
        env, inside = _env(s), [m[1].rstrip("/") for m in _mounts(s)]
        if name == "Kafka":
            if re.search(r"redpanda", str(s["image"])):
                home = "/var/lib/redpanda/data"
            else:
                home = env.get("KAFKA_LOG_DIRS") or (("/tmp/kafka-logs" if env else "/tmp/kraft-combined-logs") if "apache/kafka" in str(s["image"])     # 2026-12-24 4.1.0으로 확인
                                                   else "/bitnami/kafka" if "bitnami" in str(s["image"]) else "/var/lib/kafka/data")
        if name == "PostgreSQL":
            home = env.get("PGDATA") or ("/var/lib/postgresql" if _major(_tag(str(s["image"]))) >= 18 else home)
        if name == "MinIO" and (m := re.search(r"server\s+(/\S+)", _command(s))):
            home = m.group(1)
        if not home or any(home == i or home.startswith(i + "/") for i in inside if i):
            continue
        near = [i for i in inside if i and not re.search(r"initdb|\.(?:ya?ml|xml|conf|sql|js|cfg|ini|sh)$|/etc/|/scripts|config|provisioning|dashboards", i)]
        if name in ("Redis", "Grafana", "Prometheus", "Ollama"):
            soft.append((n, home))
        else:
            (off if near else lost).append((n, home, near))
    if lost:
        add("위험", lost[0][0], "컨테이너를 지우면 자료도 사라져요", f"{_names(n for n, *_ in lost)}에 자료를 둘 볼륨이 없어요. 설정을 고치려고 `docker compose down` 하고 다시 켜면 빈 DB로 시작해요.", f"volumes:\n  - {lost[0][0]}-data:{lost[0][1]}\n# 맨 아래 volumes: 에도 {lost[0][0]}-data: 적기", "컨테이너 안에 쓴 것은 컨테이너와 함께 버려져요. 볼륨은 따로 남아요. 다만 `down -v`는 볼륨까지 지워요.")
    if off:
        n, home, near = off[0]
        add("위험", n, "볼륨이 엉뚱한 자리에 붙어 있어요", f"`{n}`는 자료를 `{home}`에 쓰는데 볼륨은 `{near[0]}`에 있어요. 잘 저장되는 것처럼 보이다가 컨테이너를 다시 만들면 비어 있어요.", f"볼륨의 뒤쪽을 {home} 로 맞추기" + (" (또는 KAFKA_LOG_DIRS를 볼륨 자리로 바꾸기)" if "kafka" in home else ""), "이미지마다, 때로는 버전마다 자료를 두는 자리가 달라요. 한번 넣고 down·up 해서 남아 있는지 보면 확실해요.")
    if soft:
        together("주의", [n for n, _ in soft], "다시 만들면 처음 상태로 돌아가요", "볼륨이 없어서 만들어 둔 화면·지표·캐시가 `down` 뒤에 사라져요.", f"volumes: [\"{soft[0][0]}-data:{soft[0][1]}\"]", "다시 채울 수 있는 것만 들어 있으면 괜찮아요.")

    # 권한
    sock = [n for n, s in svcs.items() if not re.search(r"socket-?proxy", str(s.get("image"))) and any("docker.sock" in o for o, _ in _mounts(s))]
    together("위험", sock, "이 컨테이너가 서버 전체를 다룰 수 있어요", "docker.sock을 넘기면, 이 컨테이너가 뚫렸을 때 서버의 모든 파일을 읽고 지우는 컨테이너를 새로 만들 수 있어요. `:ro`를 붙여도 막지 못해요.", "읽기만 허락하는 중간 프록시(docker-socket-proxy)를 두고 그쪽에만 연결하기", "`:ro`는 소켓 파일을 못 지우게 할 뿐, 소켓으로 보내는 명령은 그대로 통해요. 이미 믿는 관리 도구뿐이면 그 화면을 밖에 열지 않는 것이 중요해요.")
    together("위험", [n for n, s in svcs.items() if s.get("privileged") is True], "모든 권한을 가진 컨테이너예요", "privileged면 컨테이너의 벽이 거의 없어요. 안의 프로그램 하나가 뚫리면 서버 전체가 뚫려요.", "privileged를 지우고 필요한 것만 cap_add나 devices로 주기", "대부분은 장치 하나나 권한 하나면 충분해요.")

    # Kafka
    for n, s in svcs.items():
        if _known(s)[0] != "Kafka":
            continue
        env = _env(s)
        props = {k[6:].lower().replace("_", "."): v for k, v in env.items() if k.startswith("KAFKA_")}
        one = sum(_known(o)[0] == "Kafka" for o in svcs.values()) == 1
        apps = [o for o in svcs if o != n and not _once(o, svcs[o], svcs)]
        ad = props.get("advertised.listeners", "")
        if ad and apps and all(re.search(r"//(?:localhost|127\.0\.0\.1):", a) for a in ad.split(",")):
            add("위험", n, "다른 컨테이너가 Kafka에 못 붙어요", f"`{apps[0]}`가 처음에는 연결되지만, Kafka가 '앞으로는 localhost로 오라'고 알려 줘서 자기 자신에게 접속하다 실패해요. 연결 오류가 끝없이 나와요.", f"KAFKA_ADVERTISED_LISTENERS: INTERNAL://{n}:9092,EXTERNAL://localhost:29092", "advertised는 '나를 이 주소로 찾아와'라고 알려 주는 명함이에요. 컨테이너용과 내 PC용 명함을 따로 둬야 해요.")
        if one and props and not overlay and "bitnami" not in str(s.get("image")) and "redpanda" not in str(s.get("image")) and props.get("offsets.topic.replication.factor") is None:
            add("위험", n, "읽는 쪽이 멈춰 있을 수 있어요", "브로커가 하나인데 읽은 위치를 적는 내부 토픽은 기본으로 복제본 3개를 원해요. 그 토픽을 못 만들어서, 보내기는 되는데 컨슈머 그룹은 아무것도 못 받아요.", "KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1\nKAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: 1\nKAFKA_TRANSACTION_STATE_LOG_MIN_ISR: 1", "복제본 수는 브로커 수보다 클 수 없어요. 브로커가 셋 이상이면 3으로 두세요.")
        if props.get("zookeeper.connect") and re.search(r"apache/kafka|cp-", str(s.get("image"))):
            old = _major(_tag(str(s["image"]))) >= (4 if "apache/kafka" in str(s["image"]) else 8)
            add("위험" if old else "제안", n, "ZooKeeper 방식은 Kafka 4부터 없어졌어요", "이 버전은 ZooKeeper를 몰라서 시작하지 못해요." if old else "지금은 돌아가지만 4.0으로 올리는 순간 시작하지 못해요. 새로 만든다면 ZooKeeper 컨테이너가 짐이에요.", "KAFKA_PROCESS_ROLES: broker,controller 로 시작하는 KRaft 설정 쓰기", "KRaft는 Kafka가 스스로 관리 정보를 맡는 방식이라 컨테이너가 하나 줄어요.")
        out.extend(f._replace(stage=n) for f in kafka_props(props, broker_only=True, one=one))

    # 메모리
    heavy = []
    for n, s in svcs.items():
        lim, blob = _limit(s), " ".join([*_env(s).values(), _command(s)])
        want = max([_bytes(m) for m in re.findall(r"-Xmx(\d+[kmgKMG])", blob)] + [_bytes(m) for m in re.findall(r"memory\.process\.size:\s*(\d+\w*)", blob)] or [0])
        if lim > 0 and want >= lim:
            add("위험", n, "프로그램이 상한보다 많이 쓰려고 해요", f"메모리 상한은 {lim / 2**20:,.0f}MB인데 프로그램에는 {want / 2**20:,.0f}MB까지 쓰라고 했어요. 바빠지면 아무 말 없이 강제로 꺼지고(137 종료) 되살아나기를 되풀이해요.", "프로그램 쪽 크기를 상한의 60~75%로 줄이거나 상한을 올리기", "자바는 -Xmx로 정한 것 말고도 메모리를 더 써요. 그래서 여유가 있어야 해요.")
        if not lim and not _once(n, s, svcs):
            heavy.append(n)
    if heavy and not overlay:
        big = [n for n in heavy if _known(svcs[n])[0] in ("Kafka", "ClickHouse", "Elasticsearch", "Neo4j", "Oracle", "MongoDB", "Flink", "Airflow", "Ollama")]
        together("주의" if big else "제안", big or heavy, "하나가 메모리를 다 먹을 수 있어요", "상한이 없어서 큰 조회 하나에 메모리를 모두 쓰면, 리눅스가 엉뚱한 프로그램(다른 DB나 SSH)을 골라 꺼 버려요.", "mem_limit: 1g  # docker stats로 평소 쓰는 양을 보고 1.5배쯤", "상한을 두면 문제가 난 컨테이너만 다시 켜져요.")

    # 켜지는 순서와 되살아나기
    unready, unchecked = [], []
    for n, s in svcs.items():
        dep = s.get("depends_on")
        for d in _list(dep):
            d = str(d)
            cond = dep[d].get("condition") if isinstance(dep, dict) and isinstance(dep.get(d), dict) else ""
            if d in svcs and not _once(n, s, svcs) and _known(svcs[d])[3] in ("db", "queue") and cond not in ("service_healthy", "service_completed_successfully"):
                unready.append((n, d))
            if d in svcs and cond == "service_healthy" and not svcs[d].get("healthcheck") and svcs[d].get("image") and not overlay:
                unchecked.append((n, d))
    if unready:
        n, d = unready[0]
        add("주의", n, "준비가 덜 된 DB에 접속해요", f"`{d}`가 켜지기만 하면 `{n}`도 바로 시작해요. 그런데 {_known(svcs[d])[0]}가 접속을 받기까지는 몇 초에서 수십 초가 걸려서, 서버를 껐다 켠 날에만 실패해요.", f"{d}에 healthcheck를 넣고\ndepends_on:\n  {d}:\n    condition: service_healthy", "depends_on만 쓰면 '컨테이너가 켜졌나'만 보고 '일할 준비가 됐나'는 안 봐요. 앱이 스스로 다시 접속하면 괜찮아요.")
    if unchecked:
        n, d = unchecked[0]
        add("주의", d, "건강 확인 방법이 없어요", f"`{n}`는 `{d}`가 healthy가 되기를 기다리는데 `{d}`에 healthcheck가 없어요. 이미지 안에도 없으면 시작하지 못해요.", "healthcheck:\n  test: [\"CMD-SHELL\", \"접속을 확인하는 명령\"]\n  interval: 10s", "이미지에 이미 들어 있는 것도 있어요. `docker inspect`로 볼 수 있어요.")
    if not overlay:
        together("주의", [n for n, s in svcs.items() if not s.get("restart") and not (isinstance(s.get("deploy"), dict) and s["deploy"].get("restart_policy")) and not _once(n, s, svcs)], "꺼지면 그대로 꺼져 있어요", "새벽에 정전되거나 서버가 다시 켜지면 직접 켤 때까지 멈춰 있어요. 프로그램이 한 번 죽어도 마찬가지예요.", "restart: unless-stopped", "일부러 끈 것은 꺼진 채로 두고, 죽은 것만 되살려요. 내 PC에서 필요할 때만 켜는 것이면 없는 게 맞아요.")

    # 판올림
    loose = [n for n, s in svcs.items() if s.get("image") and not s.get("build") and "@sha256" not in str(s["image"]) and "$" not in _tag(str(s["image"])) and _tag(str(s["image"])) in ("", "latest")]
    together("주의", loose, "어느 날 다른 버전으로 바뀌어요", "버전을 안 적으면 다시 받을 때마다 그날의 최신이에요. DB가 한 단계 큰 버전으로 바뀌면 예전 자료를 못 읽고 시작하지 못해요.", "image: 이름:16-alpine 처럼 적기 (지금 쓰는 버전은 docker compose images)", "내 PC와 서버가 서로 다른 버전일 수도 있어요. 적어 두면 언제 받아도 같아요.")

    # 적어야 하는 이름
    named = {o for s in svcs.values() for o, i in _mounts(s) if o and i and re.fullmatch(r"[A-Za-z0-9][\w.-]*", o) and o != "VAR"}
    top = data.get("volumes") if isinstance(data.get("volumes"), dict) else {}
    if miss := sorted(named - set(map(str, top))):
        who = next(n for n, s in svcs.items() if any(o == miss[0] for o, _ in _mounts(s)))
        add("주의" if overlay else "위험", who, "볼륨 이름을 아래에 안 적었어요", f"맨 아래 `volumes:`에 {_names(miss)} 줄이 없어서 'undefined volume' 오류가 나고 하나도 켜지지 않아요.", "volumes:\n" + "\n".join(f"  {m}:" for m in miss[:3]), "다른 compose 파일과 겹쳐 쓰는데 거기에 적혀 있으면 괜찮아요.")
    if svcs and not overlay and not any(s.get("logging") for s in svcs.values()) and len(svcs) >= 2:
        add("제안", next(iter(svcs)), "로그가 끝없이 쌓여요", "기본 설정은 로그 파일을 자르지 않아요. 같은 오류를 1초에 열 번 찍는 프로그램 하나가 몇 주 만에 디스크를 채워요.", "logging:\n  driver: json-file\n  options: { max-size: \"10m\", max-file: \"3\" }", "/etc/docker/daemon.json에 한 번 적으면 모든 컨테이너에 걸려요. 이미 했으면 넘어가세요.")
    if data.get("version"):
        add("제안", next(iter(svcs), ""), "version 줄은 이제 쓰지 않아요", "해가 되지는 않지만 켤 때마다 경고가 나와요.", "맨 위의 version: 줄 지우기", "요즘 docker compose는 이 줄을 읽지 않아요.")
    return _sorted(out)


def _sorted(found: list) -> list:
    return sorted(found, key=lambda f: LEVELS.index(f.level))


# ── Kafka 설정 ────────────────────────────────────────────────

def _props(text: str) -> dict[str, str]:
    return {m.group(1): m.group(2) for m in _KAFKA_LINE.finditer(text)}


def kafka_props(p: dict[str, str], broker_only: bool = False, one: bool = False) -> list[Finding]:
    """server.properties·토픽·보내는 쪽·읽는 쪽 설정. one: 브로커가 하나뿐임을 안다."""
    out: list[Finding] = []
    get = lambda *ks: next((p[k].lower() for k in ks if k in p), "")
    num = lambda *ks: int(v) if re.fullmatch(r"-?\d+", v := get(*ks)) else None

    def add(level, what, when, fix, why):
        out.append(Finding(level, "Kafka 설정", what, when, fix, why))

    rf, isr = num("default.replication.factor", "replication.factor"), num("min.insync.replicas")
    if get("unclean.leader.election.enable") == "true":
        add("위험", "저장했다고 한 자료가 사라질 수 있어요", "대장 브로커가 죽었을 때 덜 따라온 복제본이 대장이 되면, 그 사이에 받은 메시지는 없던 일이 돼요.", "unclean.leader.election.enable=false", "멈추는 것보다 조금 잃는 게 나은 자료(클릭 로그 등)에만 켜요.")
    if (dirs := get("log.dirs", "log.dir")).startswith("/tmp"):
        add("위험", "다시 켜면 토픽이 비어 있을 수 있어요", "/tmp는 서버를 다시 켤 때 비워지기도 하고, 컨테이너라면 지울 때 같이 사라져요.", "log.dirs=/var/lib/kafka/data (볼륨을 붙인 자리)", "이름은 log지만 메시지 자료 전체가 여기 있어요." + ("" if dirs else ""))
    if rf and isr and rf > 1 and isr >= rf:
        add("위험", "브로커 하나만 꺼져도 저장이 멈춰요", f"복제본 {rf}개가 모두 있어야 받겠다는 뜻이라, 하나를 업데이트하려고 끄는 동안 acks=all로 보내는 쪽이 전부 실패해요.", f"min.insync.replicas={rf - 1}", "3개 복제에 2개 확인이 흔한 조합이에요. 하나가 꺼져도 받고, 받은 것은 잃지 않아요.")
    if rf == 1 and not one and not broker_only:
        add("주의", "복제본이 없어요", "그 디스크 하나가 고장 나면 토픽이 통째로 사라져요.", "브로커가 3대면 replication.factor=3, min.insync.replicas=2", "브로커가 하나뿐인 연습 환경이면 1이 맞아요.")
    if rf and rf >= 3 and (isr or 1) == 1:
        add("주의", "복제가 끝나기 전에 '저장됨'이라고 해요", "복제본 두 개가 뒤처진 순간에 대장이 고장 나면, 보낸 쪽은 성공으로 아는데 자료는 없어요.", "min.insync.replicas=2 와 보내는 쪽 acks=all", "acks=all은 '지금 따라오고 있는 복제본 모두'라는 뜻이라, 최소 수를 안 정하면 하나만으로도 성공이 돼요.")
    if get("acks", "producer.acks") in ("0", "1"):
        v = get("acks", "producer.acks")
        add("위험" if v == "0" else "주의", "보낸 메시지가 조용히 없어질 수 있어요", "받았는지 확인하지 않고 넘어가요. 브로커가 잠깐 끊기면 그동안 보낸 것이 오류도 없이 사라져요." if v == "0" else "대장 하나만 받으면 성공으로 봐요. 복제하기 전에 대장이 죽으면 그 메시지는 없어요.", "acks=all", "조금 느려지지만 linger.ms로 묶어 보내면 거의 차이가 없어요.")
    if get("enable.idempotence") == "false":
        add("주의", "다시 보낼 때 두 번 들어가요", "응답만 늦게 온 것을 실패로 알고 다시 보내면, 같은 메시지가 토픽에 두 개가 돼요.", "enable.idempotence=true (acks=all과 함께)", "메시지에 번호를 붙여서 브로커가 같은 것을 걸러 줘요.")
    if get("enable.auto.commit") == "true":
        add("주의", "처리 못 한 메시지를 읽은 것으로 쳐요", "몇 초마다 저절로 '여기까지 읽었다'를 적어요. 받아 놓고 저장하기 전에 죽으면 그 메시지는 건너뛰어요.", "enable.auto.commit=false 로 두고, 저장이 끝난 뒤에 직접 커밋하기", "그러면 대신 두 번 처리될 수 있으니, 저장은 여러 번 해도 같게(멱등) 만들어야 해요.")
    if get("auto.offset.reset") == "latest":
        add("제안", "처음 켤 때 그 전의 메시지는 안 읽어요", "새 컨슈머 그룹으로 켜면 이미 쌓인 것은 지나치고 지금부터만 읽어요. 읽은 위치 기록이 지워졌을 때도 그 사이가 통째로 빠져요.", "빠지면 안 되는 자료는 auto.offset.reset=earliest", "실시간 화면처럼 지금 것만 필요하면 latest가 맞아요.")
    if get("auto.create.topics.enable") == "true":
        add("주의", "오타가 새 토픽이 돼요", "`orders`를 `order`로 잘못 적어도 오류 없이 새 토픽이 생겨서, 보내는 쪽은 잘 되는데 읽는 쪽엔 아무것도 안 와요.", "auto.create.topics.enable=false 로 두고 토픽은 스크립트로 만들기", "저절로 생긴 토픽은 파티션 수와 복제본도 기본값이라 나중에 고치기 번거로워요.")
    ms = num("retention.ms", "log.retention.ms")
    hours = ms / 3600000 if ms and ms > 0 else num("log.retention.hours")
    if hours and 0 < hours < 72 and "compact" not in get("cleanup.policy", "log.cleanup.policy"):
        add("주의", "주말 사이에 자료가 지워질 수 있어요", f"보관이 {hours:g}시간이에요. 금요일 밤에 읽는 쪽이 멈추고 월요일에 알면, 못 읽은 자료가 이미 없어요.", "log.retention.hours=168 (디스크가 모자라면 retention.bytes도 함께)", "Kafka는 읽었는지와 상관없이 시간이 되면 지워요.")
    if (ms == -1 or num("log.retention.hours") == -1) and num("retention.bytes", "log.retention.bytes") in (None, -1):
        add("주의", "디스크가 찰 때까지 쌓여요", "지우지 않는 설정이라 언젠가 디스크가 차고, 그때는 브로커가 통째로 멈춰요.", "보관 기간이나 retention.bytes 중 하나는 정하기", "오래 두려면 S3 같은 데로 옮기고 Kafka에는 며칠 치만 두는 게 보통이에요.")
    if not broker_only:
        if any(re.search(r"password|secret|jaas", k) and v and "$" not in v for k, v in p.items()):
            add("위험", "비밀값이 파일에 그대로 적혀 있어요", "이 파일을 저장소에 올리면 누구나 볼 수 있고, 지워도 기록에 남아요.", "환경 변수나 따로 둔 비밀 파일에서 읽기", "진짜 값을 여기에 붙여 넣었다면 대화 기록에도 남았으니 바꾸는 게 안전해요. (답에는 값을 적지 않았어요)")
        if p.get("zookeeper.connect"):
            add("제안", "ZooKeeper 방식은 Kafka 4부터 없어졌어요", "지금은 돌아가도 4.0으로 올리면 시작하지 못해요.", "process.roles와 controller.quorum.voters로 시작하는 KRaft 설정으로 옮기기", "새로 만드는 것이면 처음부터 KRaft로 하는 게 편해요.")
    return _sorted(out)


# ── 답 ────────────────────────────────────────────────────────

_WHAT = {"compose": "docker-compose", "kafka": "Kafka 설정", "clickhouse": "ClickHouse 테이블"}


def review(query: str) -> tuple[str, list[Finding]]:
    kind, body, _ = split(query)
    if kind == "compose":
        return kind, compose(body)
    if kind == "kafka":
        return kind, kafka_props(_props(body))
    return kind, [Finding(*f) for f in clickhouse_review.review(body)] if kind else []


def answer(query: str) -> str:
    kind, found = review(query)
    if not kind or kind == "compose" and not _services(_load(split(query)[1])):
        return "설정을 끝까지 읽지 못했어요. 들여쓰기가 틀렸거나 중간이 잘렸을 수 있어요. 파일 내용을 통째로 다시 붙여 넣어 주세요. (비밀번호는 지우고 붙여 넣는 게 안전해요)"
    if not found:
        return f"**살펴본 결과** ({_WHAT[kind]}) — 자주 탈이 나는 설정은 보이지 않아요. 한번 내렸다가 다시 켜서 자료가 남아 있는지 보면 더 확실해요."
    count = {k: sum(f.level == k for f in found) for k in LEVELS}
    lines = [f"**살펴본 결과** ({_WHAT[kind]}) — " + ", ".join(f"{_ICON[k]} {k} {n}개" for k, n in count.items() if n), ""]
    for i, f in enumerate(found[:SHOW], 1):
        code = "\n" in f.fix or re.match(r"[\w.\-\"]+\s*[=:]", f.fix) and not re.search(r"[가-힣]", f.fix)
        lines += [f"**{i}. {_ICON[f.level]} {f.what}** ({f.stage})", "", f.when, "", f"이렇게:\n```\n{f.fix}\n```" if code else f"이렇게: {f.fix}", "", f"왜 그런가: {f.why}", ""]
    if len(found) > SHOW:
        lines.append(f"그 밖에 {len(found) - SHOW}개는 오른쪽 캔버스에서 볼 수 있어요. 일부러 그렇게 한 것이면 넘어가도 돼요.")
    return "\n".join(lines).strip()


def dashboard(query: str) -> dict:
    kind, found = review(query)
    if not found:
        return {}
    if kind == "compose":
        boxes = [{"name": n, "role": _known(s)[0] or ("직접 만든 것" if s.get("build") else str(s.get("image") or "").split("@")[0].rsplit("/", 1)[-1].split(":")[0] or "덧붙임")} for n, s in _services(_load(split(query)[1])).items()]
    else:
        boxes = [{"name": n, "role": _WHAT[kind]} for n in dict.fromkeys(f.stage for f in found)]
    title = f"{_WHAT[kind]} 점검"
    return {"title": title, "description": "", "charts": [{"id": "config", "chartType": "flow", "title": title, "data": [], "arrows": False, "issueTitle": "고치면 좋은 것",
            "stages": boxes, "issues": [{k: v.replace("`", "") for k, v in f._asdict().items()} for f in found], "done": []}]}
