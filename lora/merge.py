"""학습한 LoRA를 지금 쓰는 모델 파일(GGUF)의 복사본에 합친다. 원래 파일은 읽기만 한다.

Ollama가 LoRA 붙이기(ADAPTER)와 양자화를 빼서(0.40.22에서 확인, 2026-12-24) 직접 한다.
LoRA가 건드리는 칸만 풀어서 더한 뒤 Q8_0으로 쓰고, 나머지는 원본 바이트 그대로 옮긴다.
  python merge.py 원본.gguf LoRA폴더 새파일.gguf
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import gguf
import numpy as np
from gguf.quants import dequantize, quantize

NAMES = {"self_attn.q_proj": "attn_q", "self_attn.k_proj": "attn_k", "self_attn.v_proj": "attn_v", "self_attn.o_proj": "attn_output",
         "mlp.gate_proj": "ffn_gate", "mlp.up_proj": "ffn_up", "mlp.down_proj": "ffn_down"}
Q8 = gguf.GGMLQuantizationType.Q8_0


def load_adapter(folder: Path) -> tuple[dict[str, tuple[np.ndarray, np.ndarray]], float]:
    """({'blk.0.attn_q.weight': (A, B)}, 곱할 값). peft가 저장한 폴더를 읽는다."""
    from safetensors.numpy import load_file
    cfg = json.loads((folder / "adapter_config.json").read_text(encoding="utf-8"))
    if cfg.get("peft_type") != "LORA" or cfg.get("use_dora") or cfg.get("modules_to_save") or cfg.get("bias", "none") != "none":
        raise SystemExit("이 도구는 보통 LoRA만 합칠 수 있어요 (DoRA·bias·modules_to_save는 안 돼요)")
    if cfg.get("rank_pattern") or cfg.get("alpha_pattern") or cfg.get("use_rslora"):
        raise SystemExit("층마다 다른 LoRA 설정은 합칠 수 없어요")
    pairs: dict[str, dict[str, np.ndarray]] = {}
    for key, value in load_file(str(folder / "adapter_model.safetensors")).items():
        name, _, part = key.removesuffix(".weight").rpartition(".lora_")
        layer, _, module = name.split(".layers.", 1)[1].partition(".")
        pairs.setdefault(f"blk.{int(layer)}.{NAMES[module]}.weight", {})[part] = value.astype(np.float32)
    if not pairs or any(set(p) != {"A", "B"} for p in pairs.values()):
        raise SystemExit("LoRA 파일이 온전하지 않아요")
    return {k: (p["A"], p["B"]) for k, p in pairs.items()}, cfg["lora_alpha"] / cfg["r"]


def merge(base: Path, adapter: Path, out: Path) -> dict:
    lora, scale = load_adapter(adapter)
    r = gguf.GGUFReader(str(base))
    arch = r.get_field("general.architecture").contents()
    missing = set(lora) - {t.name for t in r.tensors}
    if missing:
        raise SystemExit(f"원래 모델에 없는 칸이에요: {sorted(missing)[0]} (다른 모델로 학습했나요?)")
    w = gguf.GGUFWriter(str(out), arch=arch, endianess=r.endianess)
    for f in r.fields.values():
        if f.name == "general.architecture" or f.name.startswith("GGUF."):
            continue
        kind = f.types[0]
        w.add_key_value(f.name, f.contents(), kind, sub_type=f.types[-1] if kind == gguf.GGUFValueType.ARRAY else None)
    change = {}
    for t in r.tensors:
        if t.name in lora:
            a, b = lora[t.name]
            if (b.shape[0], a.shape[1]) != (int(t.shape[1]), int(t.shape[0])) or a.shape[0] != b.shape[1]:
                raise SystemExit(f"크기가 달라요: {t.name} (다른 모델로 학습했나요?)")
            if not (np.isfinite(a).all() and np.isfinite(b).all()):
                raise SystemExit("LoRA에 깨진 숫자가 있어요")
        kind = Q8 if t.name in lora else t.tensor_type
        shape = gguf.quant_shape_to_byte_shape(tuple(int(x) for x in reversed(t.shape)), kind) if t.name in lora else t.data.shape
        size = int(np.prod(shape)) if t.name in lora else t.n_bytes
        w.add_tensor_info(t.name, shape, np.dtype(np.uint8) if t.name in lora else t.data.dtype, size, kind)
    w.write_header_to_file()
    w.write_kv_data_to_file()
    w.write_ti_data_to_file()
    for t in r.tensors:                      # 한 칸씩 처리해서 메모리를 적게 쓴다
        if t.name in lora:
            a, b = lora[t.name]
            old = dequantize(t.data, t.tensor_type).astype(np.float32)
            delta = (b @ a) * scale
            change[t.name] = float(np.linalg.norm(delta) / (np.linalg.norm(old) or 1))
            w.write_tensor_data(quantize(old + delta, Q8))
        else:
            w.write_tensor_data(t.data, tensor_endianess=r.endianess)
    w.close()
    return {"tensors": len(r.tensors), "changed": len(lora), "largest_change": round(max(change.values()), 4), "size_mb": round(out.stat().st_size / 1e6)}


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    print(json.dumps(merge(*map(Path, sys.argv[1:])), ensure_ascii=False))
