// 압축 없이 묶기만 하는 zip. 엑셀(.xlsx)은 XML 몇 개를 묶은 zip이라 이것이면 충분하다.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [{name, text}] → Uint8Array */
export function zip(files) {
  const enc = new TextEncoder(), parts = [], index = [];
  let at = 0;
  const push = (b, list = parts) => { list.push(b); return b.length; };
  const record = (sig, fields) => { const b = new DataView(new ArrayBuffer(4 + fields.reduce((n, [w]) => n + w, 0))); b.setUint32(0, sig, true); let o = 4; for (const [w, v] of fields) { if (w === 2) b.setUint16(o, v, true); else b.setUint32(o, v, true); o += w; } return new Uint8Array(b.buffer); };
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
    const common = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x21], [4, crc], [4, data.length], [4, data.length], [2, name.length], [2, 0]];      // 0x0800: 이름은 UTF-8, 0x21: 1980-01-01
    push(record(0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), index);
    push(name, index);
    at += push(record(0x04034b50, common)) + push(name) + push(data);
  }
  const size = index.reduce((n, b) => n + b.length, 0);
  const all = [...parts, ...index, record(0x06054b50, [[2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]])];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of all) { out.set(b, o); o += b.length; }
  return out;
}
