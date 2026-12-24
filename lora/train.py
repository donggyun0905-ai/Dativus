"""Dati에게 말하는 법을 가르친다 (LoRA). GPU가 있는 PC에서 돌린다. 설명은 README.md

원래 모델은 바꾸지 않고 작은 덧붙임 파일만 만든다. 자료 일부를 빼 두었다가 나아졌는지 재고, 나아지지 않으면 결과를 내지 않는다.
  python train.py --data dati-training-2026-12-24.jsonl --name v1
"""
from __future__ import annotations

import argparse
import json
import math
import random
import re
import sys
import time
import zipfile
from pathlib import Path

BASE = "Qwen/Qwen2.5-3B-Instruct"
REVISION = {"Qwen/Qwen2.5-3B-Instruct": "aa8e72537993ba99e69dfaafa59ed015b17504d1",
            "Qwen/Qwen2.5-0.5B-Instruct": "7ae557604adf67be50417f59c2c2f167def9a775"}
MIN_REAL, MIN_PRACTICE = 100, 10
MAX_TOKENS = 1024
# 배운 것과 상관없는 질문: 원래 하던 말을 잊지 않았는지 눈으로 볼 수 있게 결과에 같이 적는다
COMMON = ["안녕", "대한민국의 수도는 어디야?", "파이썬에서 리스트를 뒤집는 코드 알려줘", "오늘 좀 피곤하네", "물이 끓는 온도는?"]


def load(path: Path) -> list[dict]:
    """[{messages}] — 모양이 다른 줄은 멈추고 알려 준다. 같은 질문·답은 한 번만."""
    rows, seen = [], set()
    for n, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip():
            continue
        try:
            m = json.loads(line)["messages"]
            ok = [x["role"] for x in m] == ["system", "user", "assistant"] and all(isinstance(x["content"], str) and x["content"].strip() for x in m)
        except (ValueError, KeyError, TypeError):
            ok = False
        if not ok:
            raise SystemExit(f"{path.name} {n}번째 줄의 모양이 달라요. '학습 자료 고르기' 화면에서 받은 파일인지 확인해 주세요.")
        key = (m[1]["content"].strip(), m[2]["content"].strip())
        if key not in seen:
            seen.add(key)
            rows.append({"messages": m})
    return rows


def split(rows: list[dict], seed: int = 7) -> tuple[list[dict], list[dict]]:
    """(배울 것, 재는 데 쓸 것). 같은 질문이 양쪽에 들어가지 않게 질문으로 나눈다."""
    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(re.sub(r"\W", "", r["messages"][1]["content"]).lower(), []).append(r)
    keys = sorted(groups)
    random.Random(seed).shuffle(keys)
    k = max(3, round(len(keys) * 0.1))
    return [r for g in keys[k:] for r in groups[g]], [r for g in keys[:k] for r in groups[g]]


def encode(tok, messages: list[dict]) -> tuple[list[int], list[int]] | None:
    """(토큰, 정답). 답 부분만 정답으로 센다. 너무 길면 None."""
    text = tok.apply_chat_template(messages, tokenize=False)
    head = tok.apply_chat_template(messages[:-1], tokenize=False, add_generation_prompt=True)
    assert text.startswith(head)
    a = tok(head, add_special_tokens=False)["input_ids"]
    b = tok(text[len(head):].rstrip("\n"), add_special_tokens=False)["input_ids"]     # 답 + 끝 표시(<|im_end|>)까지 배운다
    return (a + b, [-100] * len(a) + b) if len(a) + len(b) <= MAX_TOKENS else None


def main() -> None:
    p = argparse.ArgumentParser(description="Dati LoRA 학습")
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--name", required=True, help="영어 소문자·숫자·- (예: v1)")
    p.add_argument("--out", type=Path, default=Path(__file__).parent / "out")
    p.add_argument("--base", default=BASE)
    p.add_argument("--epochs", type=int, default=4)
    p.add_argument("--lr", type=float, default=2e-4)
    p.add_argument("--practice", action="store_true", help="적은 자료로 끝까지 되는지만 보는 연습")
    p.add_argument("--cpu", action="store_true", help=argparse.SUPPRESS)
    a = p.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,24}", a.name):
        raise SystemExit("--name은 영어 소문자, 숫자, -만 쓸 수 있어요. 예: v1")
    rows = load(a.data)
    need = MIN_PRACTICE if a.practice else MIN_REAL
    if len(rows) < need:
        raise SystemExit(f"자료가 {len(rows)}개예요. {need}개는 있어야 해요." + ("" if a.practice else " 과정만 확인하려면 -Practice를 붙이세요."))
    dest = a.out / a.name
    if (dest / f"dati-{a.name}.zip").exists():
        raise SystemExit(f"{a.name}은 이미 있어요. 다른 이름을 써 주세요.")

    import torch
    from peft import LoraConfig, get_peft_model
    from transformers import AutoModelForCausalLM, AutoTokenizer

    if not a.cpu:
        if not torch.cuda.is_available():
            raise SystemExit("그래픽카드를 찾지 못했어요. setup.ps1을 다시 돌려 주세요.")
        free = torch.cuda.mem_get_info()[0] / 1e9
        print(f"그래픽카드: {torch.cuda.get_device_name(0)}, 비어 있는 메모리 {free:.1f}GB")
        if free < 9:
            raise SystemExit("그래픽카드 메모리가 9GB는 비어 있어야 해요. 게임, 영상 편집기, Dati 목소리, Ollama를 끄고 다시 해 주세요.")
    device = "cpu" if a.cpu else "cuda"
    torch.manual_seed(7)
    rev = REVISION.get(a.base)
    tok = AutoTokenizer.from_pretrained(a.base, revision=rev)
    model = AutoModelForCausalLM.from_pretrained(a.base, revision=rev, dtype=torch.float32 if a.cpu else torch.bfloat16).to(device)

    train, held = split(rows)
    enc = lambda rs: [e for e in (encode(tok, r["messages"]) for r in rs) if e]
    tr, ev = enc(train), enc(held)
    long = len(rows) - len(tr) - len(ev)
    print(f"자료 {len(rows)}개 → 배울 것 {len(tr)}개, 재는 데 쓸 것 {len(ev)}개" + (f", 너무 길어 뺀 것 {long}개" if long else ""))
    if len(tr) < 5 or not ev:
        raise SystemExit("쓸 수 있는 자료가 모자라요.")

    @torch.no_grad()
    def loss_of(data) -> float:
        model.eval()
        total = n = 0
        for ids, lab in data:
            k = sum(x != -100 for x in lab)
            total += model(input_ids=torch.tensor([ids], device=device), labels=torch.tensor([lab], device=device)).loss.item() * k
            n += k
        return total / n

    @torch.no_grad()
    def say(messages: list[dict]) -> str:
        model.eval()
        x = tok(tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True), return_tensors="pt", add_special_tokens=False).to(device)
        y = model.generate(**x, max_new_tokens=220, do_sample=False, temperature=None, top_p=None, top_k=None, pad_token_id=tok.pad_token_id)
        return tok.decode(y[0][x["input_ids"].shape[1]:], skip_special_tokens=True).strip()

    system = rows[0]["messages"][0]
    asks = [r["messages"][:2] for r in held[:6]] + [[system, {"role": "user", "content": f"질문: {q}"}] for q in COMMON]
    want = [r["messages"][2]["content"] for r in held[:6]] + [None] * len(COMMON)
    print("배우기 전 답을 적어 두는 중…")
    before_loss, before = loss_of(ev), [say(m) for m in asks]

    model = get_peft_model(model, LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM",
                                             target_modules=["q_proj", "k_proj", "v_proj", "o_proj"]))
    model.enable_input_require_grads()
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.config.use_cache = False
    params = [q for q in model.parameters() if q.requires_grad]
    for q in params:
        q.data = q.data.float()          # LoRA 쪽은 정밀하게 셈한다
    opt = torch.optim.AdamW(params, lr=a.lr, weight_decay=0.01)
    accum, steps = 4, max(1, math.ceil(len(tr) / 4)) * a.epochs
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / max(1, steps // 10)) * 0.5 * (1 + math.cos(math.pi * min(1, s / steps))))
    best, best_state, log, t0 = before_loss, None, [], time.time()
    for ep in range(1, a.epochs + 1):
        model.train()
        order = random.Random(ep).sample(range(len(tr)), len(tr))
        for i, j in enumerate(order, 1):
            ids, lab = tr[j]
            with torch.autocast(device, dtype=torch.bfloat16, enabled=not a.cpu):
                loss = model(input_ids=torch.tensor([ids], device=device), labels=torch.tensor([lab], device=device)).loss
            if not torch.isfinite(loss):
                raise SystemExit("학습 중에 숫자가 깨졌어요. -Lr 1e-4로 낮춰서 다시 해 보세요.")
            (loss / accum).backward()
            if i % accum == 0 or i == len(order):
                torch.nn.utils.clip_grad_norm_(params, 1.0)
                opt.step(), sched.step(), opt.zero_grad(set_to_none=True)
        now = loss_of(ev)
        log.append(round(now, 4))
        print(f"{ep}/{a.epochs}번째: 처음 보는 자료의 오차 {now:.3f} (배우기 전 {before_loss:.3f}) · {(time.time() - t0) / 60:.1f}분")
        if now < best:
            best, best_state = now, {k: v.detach().cpu().clone() for k, v in model.state_dict().items() if "lora_" in k}
        elif best_state is not None:
            print("더 배우면 자료를 외우기만 해서 여기서 멈춰요.")
            break
    if best_state is None:
        raise SystemExit("배운 뒤가 더 나빠서 결과를 내지 않았어요. 자료를 더 모으거나 -Lr 1e-4로 해 보세요.")
    model.load_state_dict(best_state, strict=False)
    model.config.use_cache = True
    after = [say(m) for m in asks]

    dest.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(dest), safe_serialization=True)
    info = {"name": a.name, "base": a.base, "practice": a.practice, "rows": len(rows), "loss_before": round(before_loss, 4), "loss_after": round(best, 4),
            "epochs": log, "minutes": round((time.time() - t0) / 60, 1)}
    (dest / "info.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = [f"# {a.name} 학습 결과", "", f"처음 보는 자료의 오차: {before_loss:.3f} → {best:.3f} (낮을수록 고른 답에 가까움)", ""]
    for m, w, b, c in zip(asks, want, before, after):
        lines += [f"## {m[1]['content'].removeprefix('질문: ')}", "", *(["**고른 답**", "", w, ""] if w else []), "**배우기 전**", "", b, "", "**배운 뒤**", "", c, ""]
    (dest / "결과.md").write_text("\n".join(lines), encoding="utf-8")
    pack = dest / f"dati-{a.name}.zip"
    with zipfile.ZipFile(pack, "w", zipfile.ZIP_DEFLATED) as z:       # 결과.md(질문·답)는 넣지 않는다
        for f in ("adapter_config.json", "adapter_model.safetensors", "info.json"):
            z.write(dest / f, f)
    print(f"\n끝! 전과 뒤의 답을 견줘 보세요: {dest / '결과.md'}\n마음에 들면 이 파일을 서버로 보내면 돼요: {pack} ({pack.stat().st_size / 1e6:.0f}MB)")


if __name__ == "__main__":
    sys.exit(main())
