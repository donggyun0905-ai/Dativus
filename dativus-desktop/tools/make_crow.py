"""까마귀 마스코트: 검은 배경 그림 한 장(1024x1024)을 따로 움직일 조각으로 나눈다.

    py -3.12 tools/make_crow.py <원본.png>      (numpy, opencv-python 필요)

결과: public/character/crow/{wing,body,head,jaw,beak,blink,happy}.webp (모두 같은 크기, 겹치면 원본과 같다)
움직임은 src/character/CrowCanvas.jsx. 아래 좌표는 이 그림 한 장에 맞춘 값이라 그림을 바꾸면 다시 재야 한다.
"""
import sys
from pathlib import Path

import cv2
import numpy as np

BOX = (205, 290, 790, 965)   # 원본에서 쓰는 네모 (날개가 움직일 여유 포함). CrowCanvas.jsx와 같게
OUT = 0.8                    # 화면에서 0.4배로 그리므로 2배 선명하게
SS = 4                       # 선과 경계를 부드럽게 그리기 위한 확대

WING_EDGE = [(340, 596), (358, 604), (377, 616), (389, 626), (379, 640), (364, 652), (377, 656), (361, 697), (368, 698), (359, 738), (361, 765)]
HEAD_LOW = [(330, 560), (336, 592), (358, 603), (384, 621), (412, 633), (445, 642), (480, 645), (540, 645), (592, 638), (622, 629), (650, 622), (664, 616), (690, 606)]
BEAK = [(418, 560), (424, 579), (431, 578), (444, 571), (462, 566.5), (500, 566), (516, 559), (523, 557), (531, 558), (528, 548), (505, 540), (486, 514), (470, 506), (452, 508), (428, 524), (419, 545)]
JAW = [(442, 566), (443, 580), (447, 598), (455, 605), (470, 604), (490, 598), (508, 584), (519, 567), (525, 555), (500, 558), (462, 560)]
EYES = [((407.5, 500.5), (31, 40)), ((570, 511.5), (43, 44))]   # 가운데, 반지름


def shape(points, blur=0.0):
    m = np.zeros((1024 * SS, 1024 * SS), np.uint8)
    cv2.fillPoly(m, [np.round(np.array(points, float) * SS).astype(np.int32)], 255)
    m = cv2.resize(m, (1024, 1024), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    return cv2.GaussianBlur(m, (0, 0), blur) if blur else m


def fill(img, hole, known):
    """hole을 둘레의 색으로 매끈하게 메운다 (known이 0인 곳의 색은 쓰지 않는다)"""
    ys, xs = np.where(hole)
    x0, x1, y0, y1 = xs.min() - 14, xs.max() + 15, ys.min() - 14, ys.max() + 15
    part, use = img[y0:y1, x0:x1].copy(), (known & ~hole)[y0:y1, x0:x1]
    near = cv2.dilate(hole.astype(np.uint8), np.ones((15, 15)))[y0:y1, x0:x1] > 0
    v = np.where(use[..., None], part, part[use & near].mean(0))
    for _ in range(2500):
        v = np.where(use[..., None], part, cv2.blur(v, (3, 3)))
    grain = np.random.default_rng(1).normal(0, 1.6, v.shape[:2])
    out = img.copy()
    out[y0:y1, x0:x1] = np.where(hole[y0:y1, x0:x1, None], v + cv2.GaussianBlur(grain, (0, 0), 0.8)[..., None], part)
    return out


def arc(center, w, h, up):
    """감은 눈 한 줄 (가운데가 굵다). up이면 웃는 눈(∩)"""
    m = np.zeros((1024 * SS, 1024 * SS), np.uint8)
    for t in np.linspace(-1, 1, 160):
        y = h * (1 - t * t) * (-1 if up else 1)
        cv2.circle(m, (round((center[0] + w * t) * SS), round((center[1] + y) * SS)), round((2.6 + 2.6 * (1 - t * t)) * SS), 255, -1)
    return cv2.resize(m, (1024, 1024), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def main(src):
    img = cv2.imdecode(np.fromfile(src, np.uint8), cv2.IMREAD_COLOR).astype(np.float32)
    assert img.shape[:2] == (1024, 1024), img.shape
    # 배경: 가장자리와 이어진 거의 검은 곳. 새만 남긴다 (오른쪽 아래 반짝이 표시는 새가 아니라 빠진다)
    _, lab, st, _ = cv2.connectedComponentsWithStats((img.max(2) > 8).astype(np.uint8))
    bird = lab == 1 + np.argmax(st[1:, 4])
    _, holes = cv2.connectedComponents((~bird).astype(np.uint8), connectivity=4)
    solid = (holes != holes[0, 0]).astype(np.float32)
    alpha = np.clip((cv2.GaussianBlur(solid, (0, 0), 2.6) - 0.5) * 3.2 + 0.5, 0, 1)   # 울퉁불퉁한 테두리를 매끈하게

    wing_zone = shape([(200, 480), (330, 480), (334, 590)] + WING_EDGE + [(361, 800), (200, 800)])
    head_zone = shape([(300, 290), (330, 560)] + HEAD_LOW[1:] + [(740, 600), (740, 290)], 0.6)
    # 목은 털이 이어져서 흐리게 겹친다. 바깥 테두리 쪽은 또렷하게
    xs = np.arange(1024, dtype=np.float32)[None]
    soft = np.clip((xs - 400) / 40, 0, 1) * np.clip((640 - xs) / 40, 0, 1)
    head_zone = head_zone * (1 - soft) + shape([(300, 290), (330, 560)] + HEAD_LOW[1:] + [(740, 600), (740, 290)], 5) * soft
    head_a = alpha * head_zone * (1 - wing_zone)

    # 몸: 머리 밑에도 조금 남겨 머리가 움직여도 틈이 안 보이게
    under = shape([(392, 600), (640, 600), (645, 626), (700, 640), (800, 800), (800, 1000), (340, 1000), (340, 760)] + WING_EDGE[::-1][1:8])
    body_a = alpha * under * (1 - wing_zone)

    # 날개: 어깨 쪽을 몸 뒤로 늘려 돌려도 떨어져 보이지 않게
    joint = shape([(350, 630), (372, 622), (400, 632), (404, 700), (392, 730), (355, 730)], 1.2)
    tone = img[640:720, 335:355].reshape(-1, 3).mean(0)
    wing_a = np.maximum(alpha * wing_zone, joint)
    wing = img * wing_zone[..., None] + tone * (1 - wing_zone[..., None])

    beak, jaw = shape(BEAK), shape(JAW)
    jaw_a = jaw * (1 - 0 * beak)
    eye = [cv2.ellipse(np.zeros((1024, 1024), np.uint8), tuple(round(v) for v in c), tuple(round(v) + 3 for v in r), 0, 0, 360, 255, -1) > 0 for c, r in EYES]
    mouth = cv2.dilate(((beak + jaw) > 0).astype(np.uint8), np.ones((7, 7))) > 0
    fur = (solid > 0) & ~mouth & ~eye[0] & ~eye[1]
    face = fill(img, mouth, fur)              # 부리 없는 얼굴
    lid = face
    for e in eye:
        lid = fill(lid, e, (solid > 0) & ~e)

    ink = np.array([30, 24, 22], np.float32)
    def eyes_closed(up):
        a = np.maximum(*[cv2.GaussianBlur(e.astype(np.float32), (0, 0), 1.2) for e in eye])
        line = np.maximum(arc((407, 510 if up else 506), 23, 15 if up else 11, up), arc((570, 522 if up else 517), 32, 19 if up else 13, up))
        return lid * (1 - line[..., None]) + ink * line[..., None], a

    blink, happy = eyes_closed(False), eyes_closed(True)
    parts = {'wing': (wing, wing_a), 'body': (img, body_a), 'head': (face, head_a), 'jaw': (img, jaw_a), 'beak': (img, beak),
             'blink': blink, 'happy': happy}

    out = Path(__file__).resolve().parent.parent / 'public' / 'character' / 'crow'
    out.mkdir(parents=True, exist_ok=True)
    x0, y0, x1, y1 = BOX
    size = (round((x1 - x0) * OUT), round((y1 - y0) * OUT))
    for name, (rgb, a) in parts.items():
        pre = np.dstack([rgb * a[..., None], a * 255])[y0:y1, x0:x1]      # 곱해서 줄여야 가장자리에 검은 테가 안 생긴다
        pre = cv2.resize(pre, size, interpolation=cv2.INTER_AREA)
        aa = np.maximum(pre[..., 3:] / 255, 1e-4)
        rgba = np.dstack([np.clip(pre[..., :3] / aa, 0, 255), pre[..., 3]]).round().astype(np.uint8)
        ok, buf = cv2.imencode('.webp', rgba, [cv2.IMWRITE_WEBP_QUALITY, 92])
        assert ok
        buf.tofile(out / f'{name}.webp')
        print(name, size, len(buf) // 1024, 'KB')


if __name__ == '__main__':
    main(sys.argv[1])
