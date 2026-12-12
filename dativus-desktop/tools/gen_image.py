"""Gemini 이미지 생성/편집 한 번 호출.

    python tools/gen_image.py <prompt.txt> <out.png> [참고이미지 ...]

키는 환경변수 GOOGLE_API_KEY 또는 레포 루트 .env 의 GOOGLE_API_KEY 에서 읽는다.
환경변수 AR(비율, 기본 9:16), SZ(1K|2K|4K, 기본 2K), MODEL 로 바꿀 수 있다.
"""
import base64, json, os, sys, urllib.request
from pathlib import Path


def api_key():
    if os.environ.get('GOOGLE_API_KEY'):
        return os.environ['GOOGLE_API_KEY']
    for p in [Path(__file__).resolve().parents[2] / '.env', Path.cwd() / '.env']:
        if p.exists():
            for line in p.read_text(encoding='utf-8').splitlines():
                if line.strip().startswith('GOOGLE_API_KEY='):
                    return line.split('=', 1)[1].strip().strip('"\'')
    sys.exit('GOOGLE_API_KEY 가 없습니다 (.env 확인)')


def main():
    prompt, out, *refs = sys.argv[1:]
    model = os.environ.get('MODEL', 'gemini-3-pro-image')
    parts = [{'text': Path(prompt).read_text(encoding='utf-8')}]
    for r in refs:
        mime = 'image/jpeg' if r.lower().endswith(('.jpg', '.jpeg')) else 'image/png'
        parts.append({'inline_data': {'mime_type': mime, 'data': base64.b64encode(Path(r).read_bytes()).decode()}})
    body = {'contents': [{'parts': parts}],
            'generationConfig': {'responseModalities': ['TEXT', 'IMAGE'],
                                 'imageConfig': {'aspectRatio': os.environ.get('AR', '9:16'),
                                                 'imageSize': os.environ.get('SZ', '2K')}}}
    req = urllib.request.Request(
        f'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
        data=json.dumps(body).encode(),
        headers={'Content-Type': 'application/json', 'x-goog-api-key': api_key()})
    d = json.load(urllib.request.urlopen(req, timeout=300))
    for p in d['candidates'][0]['content']['parts']:
        x = p.get('inlineData') or p.get('inline_data')
        if x:
            Path(out).write_bytes(base64.b64decode(x['data']))
            print('saved', out)
            return
    sys.exit('이미지가 오지 않았습니다: ' + json.dumps(d)[:300])


if __name__ == '__main__':
    main()
