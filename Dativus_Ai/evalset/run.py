"""Dativus 평가 세트 실행기.

    # 라우팅만 (supervisor 노드만 부른다. 빠르고 싸다)
    python -m evalset.run routing --repeats 3

    # 전체 파이프라인 (답변 규칙까지 채점. 느리다)
    python -m evalset.run full --repeats 1 [--only memory,grounding] [--judge] [--stream] [--pace 3]
    #   --stream: 서버처럼 글자를 흘려 받아 첫 글자 시간도 잰다 (main.py와 같은 TokenRelay)
    #   --pace N: 문항 사이 N초 쉰다 (Groq 무료 사용량 제한에 걸려 시간이 부풀지 않게. 쉬는 시간은 안 잰다)

    # 빠른 길 기준 고르기 (LLM 없이 임베딩만. 점수 차이 기준별 적용 비율·정확도)
    python -m evalset.run margins

    # 저장된 결과를 지금 문항 기준으로 다시 채점 (LLM 없음)
    python -m evalset.run rescore evalset/results/A.json [B.json ...]

    # 두 결과 비교 (나빠진 문항 / 좋아진 문항)
    python -m evalset.run compare evalset/results/A.json evalset/results/B.json

결과는 evalset/results/<시각>-<mode>.json 에 남는다 (git에 안 올라감).
평가 문항은 전부 지어낸 문장이다. 실제 사용자 대화·화면 글자는 넣지 않는다.
전체 모드는 시험용 워크스페이스(EVAL_WORKSPACE_ID)에 기억을 남길 수 있다.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from evalset import scoring  # noqa: E402
from ai_core import answer_format  # noqa: E402

RESULTS = Path(__file__).with_name("results")
WORKSPACE_ID = os.getenv("EVAL_WORKSPACE_ID", "eeeeeeee-0000-0000-0000-000000000001")
USER_ID = os.getenv("EVAL_USER_ID", "eeeeeeee-0000-0000-0000-000000000002")


def _git_sha() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"],
                                       text=True, stderr=subprocess.DEVNULL).strip()
    except Exception:
        return "unknown"


def _models() -> dict:
    keys = ("GROQ_FAST_MODEL", "GROQ_MAIN_MODEL", "LOCAL_LLM_MODEL")
    return {k: os.getenv(k, "") for k in keys}


def _select(cases: list[dict], only: str | None, mode: str) -> list[dict]:
    if only:
        wanted = set(only.split(","))
        cases = [c for c in cases if c["category"] in wanted or c["id"] in wanted]
    if mode == "routing":
        cases = [c for c in cases if {"agent", "agent_not"} & set(c["expect"])]
    return cases


def _route_once(case: dict) -> dict:
    from ai_core.nodes import supervisor_node
    from ai_core import metrics
    before = metrics.get_stats()["fallback_calls"]
    t0 = time.perf_counter()
    out = supervisor_node({"query": case["query"], "history": case.get("history", []), "force_agent": ""})
    dt = time.perf_counter() - t0
    pred = out.get("target_agent_name", "")
    return {"agent": pred, "latency": dt, "stage": out.get("route_stage") or "llm",
            "question": out.get("clarify_question", ""), "options": out.get("clarify_options", []),
            "fallback": bool(out.get("fallback_mode"))
            or metrics.get_stats()["fallback_calls"] > before}


def _seed_activity(cases: list[dict]) -> None:
    """activity 문항의 하루 요약을 문항 전용 시험 워크스페이스에 심는다 (Neo4j).
    실제 기록이 아니라 문항에 적힌 지어낸 요약이다."""
    seeded = [c for c in cases if "daily_activity" in c]
    if not seeded:
        return
    from database.graph_store import save_daily_activity
    from ai_core import quick
    today = quick.now().date()   # 앱과 같은 한국 날짜 (컨테이너는 UTC라 0~9시에 하루가 어긋났다, 12/20)
    for c in seeded:
        for day, text in scoring.seed_days(c, today):
            save_daily_activity(scoring.case_workspace(c, WORKSPACE_ID), day, text)
    print(f"하루 활동 요약 심음: {len(seeded)}문항")


def _full_once(case: dict, stream: bool = False) -> dict:
    from ai_core.router import langgraph_app, RECURSION_LIMIT
    inputs = {
        "query": case["query"],
        "history": case.get("history", []),
        "workspace_id": scoring.case_workspace(case, WORKSPACE_ID),
        "user_id": USER_ID,
        "is_private": True,
        "force_agent": "",
    }
    cfg = {"recursion_limit": RECURSION_LIMIT}
    t0 = time.perf_counter()
    first = None
    from ai_core import attribution
    srcs: list[dict] = []
    if stream:
        import asyncio
        res, first = asyncio.run(_stream_full(inputs, cfg, srcs))
    else:
        res = {}
        for update in langgraph_app.stream(inputs, config=cfg):
            _merge(res, update, srcs)
    dt = time.perf_counter() - t0
    agent = "clarify" if res.get("need_clarification") else res.get("target_agent_name", "")
    answer = res.get("final_answer") or res.get("clarify_question", "")
    out = {"agent": agent, "latency": dt, "answer": answer,
           "revisions": res.get("revision_count", 0) or 0,
           "fallback": bool(res.get("fallback_mode"))}
    if stream:
        out["first_token"] = first if first is not None else dt   # 바로 못 보내는 길은 다 만든 뒤 한 번에 나간다
        out["streamed"] = first is not None
    out["cites"] = _cites(answer, srcs, case["query"]) if answer and not res.get("need_clarification") else None
    return out


def _cites(answer: str, srcs: list[dict], query: str) -> dict:
    """문장마다 출처 (main.py와 같은 코드). 평가 시간에는 넣지 않는다."""
    from ai_core import attribution
    from ai_core.nodes import model
    r = attribution.attribute(answer, srcs, lambda t: model.encode(list(t), normalize_embeddings=True), query=query)
    return {**r["stats"], "sources": [s["kind"] for s in srcs],
            "flagged": [{"text": x["text"][:120], "missing": x["missing"], "cover": x.get("cover")}
                        for x in r["sentences"] if x["verdict"] == "check"]}


def _merge(state: dict, update: dict, srcs: list | None = None) -> None:
    from ai_core import attribution
    for node, out in (update or {}).items():
        if isinstance(out, dict):
            state.update(out)
            if srcs is not None:
                srcs.extend(attribution.from_node(node, out))


async def _stream_full(inputs: dict, cfg: dict, srcs: list | None = None) -> tuple[dict, float | None]:
    """main.py의 스트리밍과 같은 길: 바로 보낼 수 있으면 글자 조각(messages)을 받고,
    화면에 처음 보낼 글자가 나온 시각을 잰다. 바로 못 보내는 길은 첫 글자 = 완료."""
    from ai_core.router import langgraph_app
    from ai_core import live_stream as live
    state: dict = {}
    first = None
    t0 = time.perf_counter()
    if live.can_stream(inputs):
        relay = live.TokenRelay()
        async for mode, payload in langgraph_app.astream(inputs, config=cfg, stream_mode=live.STREAM_MODES):
            if mode == "updates":
                _merge(state, payload, srcs)
            elif (got := live.piece(mode, payload)) is not None and first is None and relay.add(*got):
                first = time.perf_counter() - t0
    else:
        async for update in langgraph_app.astream(inputs, config=cfg):
            _merge(state, update, srcs)
    return state, first


def _judge(case: dict, answer: str) -> dict | None:
    """criteria가 있는 문항만. 로컬 qwen으로 채점 (외부로 안 보냄)."""
    if not scoring.judge_wanted(case["expect"]):
        return None
    crit = case["expect"]["criteria"]
    import os
    from ai_core.nodes import local_llm
    judge = local_llm
    if os.getenv("EVAL_JUDGE_MODEL"):   # 재려는 로컬 모델이 작을 때, 채점은 더 큰 로컬 모델로
        from langchain_ollama import ChatOllama
        judge = ChatOllama(model=os.environ["EVAL_JUDGE_MODEL"], temperature=0, num_predict=400,
                           base_url=os.getenv("OLLAMA_BASE_URL", "http://localhost:11434"))
    prompt = (f"AI 답변이 기준을 지켰는지 판정하세요.\n[질문] {case['query']}\n"
              f"[답변] {answer[:1500]}\n[기준] {crit}\n"
              'JSON만 출력: {"pass": true 또는 false, "reason": "한 줄"}')
    raw = judge.invoke(prompt).content.strip()
    try:
        start, end = raw.index("{"), raw.rindex("}") + 1
        j = json.loads(raw[start:end])
        return {"pass": bool(j.get("pass")), "reason": str(j.get("reason", ""))[:200]}
    except Exception:
        return {"pass": None, "reason": "판정 불가: " + raw[:120]}


def run(mode: str, repeats: int, only: str | None, judge: bool, cases_path: str | None = None,
        stream: bool = False, pace: float = 0.0) -> Path:
    cases = _select(scoring.load_cases(cases_path or scoring.CASES_PATH), only, mode)
    problems = scoring.validate_cases(cases)
    if problems:
        raise SystemExit("평가 세트 형식 오류:\n" + "\n".join(problems))

    once = _route_once if mode == "routing" else (lambda c: _full_once(c, stream=stream))
    if mode == "full":
        _seed_activity(cases)
    runs: dict[str, list[dict]] = defaultdict(list)
    per_repeat = []
    for rep in range(repeats):
        pairs, lat, ttft, n_fb, errors, fmt = [], [], [], 0, 0, []
        for i, c in enumerate(cases):
            if pace and i:
                time.sleep(pace)
            try:
                r = once(c)
            except Exception as e:  # 실패를 삼키지 않고 기록한다
                errors += 1
                runs[c["id"]].append({"repeat": rep, "error": repr(e)[:300], "pass": False})
                print(f"  [{rep}] {c['id']} 오류: {e!r}"[:200])
                continue
            exp = c["expect"]
            r_ok = scoring.routing_ok(exp, r["agent"])
            if "agent" in exp:
                pairs.append((exp["agent"], r["agent"]))
            row = {"repeat": rep, **r, "routing_ok": r_ok}
            if mode == "full":
                rules = scoring.check_rules(r["answer"], exp)
                row["rules"] = rules
                kind = scoring.format_kind(r["agent"], c["query"])
                if kind:
                    row["format"] = answer_format.check(kind, r["answer"], c["query"])
                    fmt.append(not row["format"])
                if judge:
                    row["judge"] = _judge(c, r["answer"])
            checks = [v for v in (r_ok,) if v is not None]
            if mode == "full":
                checks.append(scoring.rules_pass(row["rules"]))
                if row.get("judge") and row["judge"]["pass"] is not None:
                    checks.append(row["judge"]["pass"])
            row["pass"] = all(checks) if checks else None
            runs[c["id"]].append(row)
            lat.append(r["latency"])
            if "first_token" in r:
                ttft.append(r["first_token"])
            n_fb += r["fallback"]
            mark = {True: "O", False: "X", None: "-"}[row["pass"]]
            ft = f" (첫 글자 {r['first_token']:.2f}s)" if "first_token" in r else ""
            bad = f" 형식:{','.join(row['format'])}" if row.get("format") else ""
            print(f"  [{rep}] {mark} {c['id']:<10} → {r['agent']:<18} {r['latency']:.2f}s{ft}{bad}")
        rep_pass = [rs[-1]["pass"] for rs in runs.values() if rs and rs[-1]["repeat"] == rep]
        graded = [p for p in rep_pass if p is not None]
        per_repeat.append({
            "routing": scoring.routing_report(pairs),
            "pass_rate": sum(graded) / len(graded) if graded else None,
            "latency_p50": scoring.percentile(lat, 0.5),
            "latency_p95": scoring.percentile(lat, 0.95),
            "first_token_p50": scoring.percentile(ttft, 0.5),
            "first_token_p95": scoring.percentile(ttft, 0.95),
            "fallback_rate": n_fb / len(lat) if lat else None,
            "cites": scoring.cite_report([rs[-1].get("cites") for rs in runs.values()
                                          if rs and rs[-1]["repeat"] == rep]),
            "errors": errors,
            "format_rate": sum(fmt) / len(fmt) if fmt else None,
        })

    verdicts = {cid: scoring.case_verdict(rs) for cid, rs in runs.items()}
    by_cat: dict[str, list[bool]] = defaultdict(list)
    for c in cases:
        if verdicts.get(c["id"]) is not None:
            by_cat[c["category"]].append(verdicts[c["id"]])

    summary = {
        "routing_accuracy": scoring.repeat_summary([p["routing"]["accuracy"] for p in per_repeat]),
        "routing_macro_f1": scoring.repeat_summary([p["routing"]["macro_f1"] for p in per_repeat]),
        "pass_rate": scoring.repeat_summary([p["pass_rate"] for p in per_repeat]),
        "latency_p50": scoring.repeat_summary([p["latency_p50"] for p in per_repeat]),
        "latency_p95": scoring.repeat_summary([p["latency_p95"] for p in per_repeat]),
        "first_token_p50": scoring.repeat_summary([p["first_token_p50"] for p in per_repeat]),
        "first_token_p95": scoring.repeat_summary([p["first_token_p95"] for p in per_repeat]),
        "fallback_rate": scoring.repeat_summary([p["fallback_rate"] for p in per_repeat]),
        "cite_rate": scoring.repeat_summary([p["cites"]["cite_rate"] for p in per_repeat]),
        "cite_match_rate": scoring.repeat_summary([p["cites"]["match_rate"] for p in per_repeat]),
        "cite_flagged": sum(p["cites"]["check"] for p in per_repeat),
        "format_rate": scoring.repeat_summary([p["format_rate"] for p in per_repeat]),
        "by_category": {k: sum(v) / len(v) for k, v in sorted(by_cat.items())},
        "errors": sum(p["errors"] for p in per_repeat),
    }
    out = {
        "meta": {"mode": mode, "repeats": repeats, "only": only, "judge": judge,
                 "stream": stream, "pace": pace, "local_only": os.getenv("LOCAL_ONLY", ""),
                 "git": _git_sha(), "models": _models(), "cases": len(cases),
                 "at": datetime.now().isoformat(timespec="seconds")},
        "summary": summary,
        "per_repeat": per_repeat,
        "verdicts": verdicts,
        "runs": runs,
    }
    RESULTS.mkdir(exist_ok=True)
    path = RESULTS / f"{datetime.now():%Y%m%d-%H%M%S}-{mode}.json"
    path.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    _print_summary(summary)
    print(f"\n결과: {path}")
    if summary["errors"]:
        print(f"⚠ 오류 {summary['errors']}건 — 이 결과로 판단하지 말 것")
    return path


def margins(cases_path: str | None = None) -> None:
    """ROUTE_FAST_MARGIN 고르기. 라우팅 기대(agent)가 있는 문항만, LLM 없이 bge-m3 점수만 쓴다.
    clarify 기대 문항은 뺀다 (빠른 길은 되묻기 검사 뒤에 있다)."""
    from ai_core.nodes import _semantic_score
    from ai_core.route_fast import rule_route, sweep
    rows = []
    for c in scoring.load_cases(cases_path or scoring.CASES_PATH):
        exp = c["expect"].get("agent")
        if exp in (None, "clarify"):
            continue
        hit = rule_route(c["query"])
        rows.append({"id": c["id"], "expected": exp, "rule": hit[0] if hit else None,
                     "scores": _semantic_score(c["query"])})
    print(f"문항 {len(rows)}개 (규칙으로 정해지는 것 {sum(1 for r in rows if r['rule'])}개)")
    print("기준   바로정함   그중정확도")
    table = sweep(rows, [0.0, 0.03, 0.05, 0.08, 0.10, 0.12, 0.15, 0.20, 0.25, 0.30, 9.9])
    for t in table:
        acc = "-" if t["accuracy"] is None else f"{t['accuracy'] * 100:.1f}%"
        print(f"{t['threshold']:<6} {t['decided']:>3}/{t['n']:<5} {acc}")
    print("\n틀린 문항 (기준 0.12):")
    for r in rows:
        if r["rule"]:
            continue
        ranked = sorted(r["scores"].items(), key=lambda kv: -kv[1])
        gap = ranked[0][1] - ranked[1][1]
        if gap >= 0.12 and ranked[0][0] != r["expected"]:
            print(f"  {r['id']}: 기대 {r['expected']} / 1등 {ranked[0][0]} (차이 {gap:.3f})")
    RESULTS.mkdir(exist_ok=True)
    path = RESULTS / f"{datetime.now():%Y%m%d-%H%M%S}-margins.json"
    path.write_text(json.dumps({"git": _git_sha(), "rows": rows, "sweep": table},
                               ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n결과: {path}")
    print("판단: 정확도가 LLM 라우팅 기준선 이상인 가장 작은 기준을 고른다 (적용 비율이 클수록 빨라진다).")


def router(cases_paths: list[str] | None = None) -> None:
    """라우터 비교: 지금 방식(max-sim 1등) vs 분류기(ai_core/route_clf.py). LLM 없음.
    분류기는 예시 문장(_AGENT_EXAMPLES)으로만 학습하고 평가 문항으로 잰다 (학습·평가 문장이 겹치지 않음).
    규칙으로 정해지는 문항(인사·계산·코드)과 되묻기·내 기록 기대 문항은 뺀다."""
    from ai_core import route_clf
    from ai_core.nodes import _AGENT_EXAMPLE_EMBEDDINGS, model as _emb
    from ai_core.route_fast import rule_route
    clf = route_clf.fit(_AGENT_EXAMPLE_EMBEDDINGS)
    paths = cases_paths or [str(scoring.CASES_PATH), str(Path(scoring.CASES_PATH).with_name("cases_route_holdout.jsonl"))]
    rows = []
    for path in paths:
        for c in scoring.load_cases(path):
            exp = c["expect"].get("agent")
            if exp not in _AGENT_EXAMPLE_EMBEDDINGS or rule_route(c["query"]):
                continue
            q = _emb.encode(c["query"], normalize_embeddings=True)
            ms = route_clf.max_sim(_AGENT_EXAMPLE_EMBEDDINGS, q)
            pick, prob = route_clf.predict(clf, q)
            rows.append({"id": c["id"], "query": c["query"], "expected": exp,
                         "maxsim": max(ms, key=ms.get), "clf": pick, "clf_p": round(prob, 3)})
    n = len(rows)
    ok_ms = sum(r["maxsim"] == r["expected"] for r in rows)
    ok_clf = sum(r["clf"] == r["expected"] for r in rows)
    print(f"문항 {n}개 (규칙·되묻기·내 기록 제외)")
    print(f"max-sim 1등: {ok_ms}/{n} ({ok_ms / n * 100:.1f}%)")
    print(f"분류기:      {ok_clf}/{n} ({ok_clf / n * 100:.1f}%)")
    for r in rows:
        if r["maxsim"] != r["expected"] or r["clf"] != r["expected"]:
            print(f"  {r['id']}: 기대 {r['expected']} / max-sim {r['maxsim']} / 분류기 {r['clf']}({r['clf_p']}) | {r['query'][:30]}")
    RESULTS.mkdir(exist_ok=True)
    out = RESULTS / f"{datetime.now():%Y%m%d-%H%M%S}-router.json"
    out.write_text(json.dumps({"git": _git_sha(), "rows": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\n결과: {out}")


def _fmt(s: dict, pct: bool = True) -> str:
    if s["median"] is None:
        return "판정 불가"
    f = (lambda v: f"{v * 100:.1f}%") if pct else (lambda v: f"{v:.2f}s")
    return f"{f(s['median'])} (범위 {f(s['min'])}~{f(s['max'])}, {s['n']}회)"


def _print_summary(s: dict) -> None:
    print("\n=== 요약 (중앙값과 범위) ===")
    print(f"라우팅 정확도 : {_fmt(s['routing_accuracy'])}")
    print(f"라우팅 macro F1: {_fmt(s['routing_macro_f1'])}")
    print(f"문항 통과율   : {_fmt(s['pass_rate'])}")
    print(f"지연 p50 / p95: {_fmt(s['latency_p50'], False)} / {_fmt(s['latency_p95'], False)}")
    if s.get("first_token_p50", {}).get("median") is not None:
        print(f"첫 글자 p50 / p95: {_fmt(s['first_token_p50'], False)} / {_fmt(s['first_token_p95'], False)}")
    if s.get("format_rate", {}).get("median") is not None:
        print(f"형식 검사 통과: {_fmt(s['format_rate'])}")
    print(f"로컬 폴백 비율: {_fmt(s['fallback_rate'])}")
    if s.get("cite_rate", {}).get("median") is not None:
        print(f"출처 붙은 사실 문장: {_fmt(s['cite_rate'])} · 출처와 맞는 문장: {_fmt(s['cite_match_rate'])}"
              f" · 확인 필요 {s['cite_flagged']}문장")
    for k, v in s["by_category"].items():
        print(f"  {k:<10} {v * 100:.0f}%")


def compare(a: str, b: str) -> None:
    A = json.loads(Path(a).read_text(encoding="utf-8"))
    B = json.loads(Path(b).read_text(encoding="utf-8"))
    diff = scoring.compare_runs(A["verdicts"], B["verdicts"])
    print(f"A {A['meta']['git']} → B {B['meta']['git']}")
    for key in ("routing_accuracy", "pass_rate", "latency_p50"):
        print(f"  {key}: {A['summary'][key]['median']} → {B['summary'][key]['median']}")
    print(f"  나빠진 문항 {len(diff['regressed'])}: {', '.join(diff['regressed']) or '-'}")
    print(f"  좋아진 문항 {len(diff['fixed'])}: {', '.join(diff['fixed']) or '-'}")


def model_check(a: str, b: str) -> bool:
    """학습한 모델(b)을 원래 모델(a) 대신 써도 되는지. lora/server.sh가 부른다."""
    A, B = (json.loads(Path(p).read_text(encoding="utf-8")) for p in (a, b))
    compare(a, b)
    ok, why = scoring.model_verdict(A, B)
    print("판정: 붙여도 됨" if ok else "판정: 붙이지 않는 게 좋음 — " + " / ".join(why))
    return ok


def rescore(paths: list[str], cases_path: str | None = None) -> None:
    """저장된 답을 지금 문항 기준(규칙·judge 켜고 끔)으로 다시 채점한다. LLM을 부르지 않는다.
    판정이 꺼진 문항은 저장된 판정 결과를 버린다. 문항 규칙을 고친 뒤 옛 결과와 비교할 때 쓴다."""
    cases = {c["id"]: c for c in scoring.load_cases(cases_path or scoring.CASES_PATH)}
    for path in paths:
        d = json.loads(Path(path).read_text(encoding="utf-8"))
        by_cat: dict[str, list[bool]] = defaultdict(list)
        for cid, rs in d["runs"].items():
            if cid not in cases or not rs or "answer" not in rs[0]:
                continue
            r, exp = rs[0], cases[cid]["expect"]
            rules = scoring.check_rules(r.get("answer") or "", exp)
            r_ok = scoring.routing_ok(exp, r["agent"])
            checks = [v for v in (r_ok,) if v is not None]
            checks.append(scoring.rules_pass(rules))
            j = r.get("judge") if scoring.judge_wanted(exp) else None
            if j and j.get("pass") is not None:
                checks.append(j["pass"])
            ok = all(checks)
            by_cat[cases[cid]["category"]].append(ok)
            if not ok:
                why = [k for k, v in rules.items() if not v] + (["judge"] if j and j.get("pass") is False else []) \
                    + (["route"] if r_ok is False else [])
                print(f"  X {cid:<10} {', '.join(why)}")
        allv = [v for vs in by_cat.values() for v in vs]
        print(f"{Path(path).name}: 통과 {sum(allv)}/{len(allv)} ({sum(allv) / len(allv) * 100:.1f}%)  "
              + "  ".join(f"{k} {sum(v)}/{len(v)}" for k, v in sorted(by_cat.items())))


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description="Dativus 평가 세트")
    sub = p.add_subparsers(dest="cmd", required=True)
    for m in ("routing", "full"):
        sp = sub.add_parser(m)
        sp.add_argument("--repeats", type=int, default=3 if m == "routing" else 1)
        sp.add_argument("--only", help="category 또는 id, 쉼표로 여러 개")
        sp.add_argument("--cases", help="다른 문항 파일 (예: evalset/cases_clarify.jsonl)")
        sp.add_argument("--judge", action="store_true", help="criteria 문항을 로컬 qwen으로 판정")
        if m == "full":
            sp.add_argument("--stream", action="store_true", help="글자를 흘려 받아 첫 글자 시간도 잰다")
            sp.add_argument("--pace", type=float, default=0.0, help="문항 사이 쉬는 초 (Groq 사용량 제한 피하기)")
    cp = sub.add_parser("compare")
    cp.add_argument("a")
    cp.add_argument("b")
    mc = sub.add_parser("model", help="학습한 모델을 붙여도 되는지 (원래 결과, 새 결과)")
    mc.add_argument("a")
    mc.add_argument("b")
    sub.add_parser("check", help="평가 세트 형식만 검사")
    rs = sub.add_parser("rescore", help="저장된 결과를 지금 문항 기준으로 다시 채점 — LLM 없음")
    rs.add_argument("paths", nargs="+")
    rs.add_argument("--cases")
    rp = sub.add_parser("router", help="라우터 비교: max-sim vs 분류기 — LLM 없음")
    rp.add_argument("--cases", nargs="*")
    mp = sub.add_parser("margins", help="빠른 길(ROUTE_FAST) 점수 차이 기준 고르기 — LLM 없음")
    mp.add_argument("--cases", help="다른 문항 파일 (예: evalset/cases_route_holdout.jsonl)")
    args = p.parse_args(argv)

    if args.cmd == "compare":
        compare(args.a, args.b)
    elif args.cmd == "model":
        sys.exit(0 if model_check(args.a, args.b) else 1)
    elif args.cmd == "rescore":
        rescore(args.paths, args.cases)
    elif args.cmd == "router":
        router(args.cases)
    elif args.cmd == "margins":
        margins(args.cases)
    elif args.cmd == "check":
        cases = scoring.load_cases()
        problems = scoring.validate_cases(cases)
        print("\n".join(problems) or f"OK — {len(cases)}문항")
        sys.exit(1 if problems else 0)
    else:
        run(args.cmd, args.repeats, args.only, args.judge, args.cases,
            stream=getattr(args, "stream", False), pace=getattr(args, "pace", 0.0))


if __name__ == "__main__":
    main()
