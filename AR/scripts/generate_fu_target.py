"""
生成高纹理、易识别的「福」字 AR 识别目标图（assets/fu-target.png）
包含：大红宣纸质感、烫金回纹边框、四角祥云角花、行楷大福字与印章，
保证丰富的角点与局部纹理特征，让 MindAR 识别更快更稳定。
"""
import math
import os
import random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT_PATH = r"D:\AR\assets\fu-target.png"
SIZE = 1024


def find_font(candidates, size):
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    raise FileNotFoundError(f"未找到可用中文字体: {candidates}")


def draw_paper_texture(img):
    """添加柔和的暗红宣纸质感与细碎洒金点，增加自然纹理特征"""
    w, h = img.size
    draw = ImageDraw.Draw(img)
    rng = random.Random(2026)

    # 径向微渐变（中心偏亮红，四角略深）
    cx, cy = w / 2, h / 2
    max_d = math.hypot(cx, cy)
    px = img.load()
    for y in range(0, h, 2):
        for x in range(0, w, 2):
            d = math.hypot(x - cx, y - cy) / max_d
            r = int(max(130, min(215, 198 - 42 * (d ** 1.6))))
            g = int(max(14, min(42, 32 - 14 * d)))
            b = int(max(14, min(38, 28 - 12 * d)))
            px[x, y] = (r, g, b)
            if x + 1 < w:
                px[x + 1, y] = (r, g, b)
            if y + 1 < h:
                px[x, y + 1] = (r, g, b)
            if x + 1 < w and y + 1 < h:
                px[x + 1, y + 1] = (r, g, b)

    # 暗纹祥云圆环底纹（提升非重复局部特征）
    for i in range(16):
        angle = i * (2 * math.pi / 16)
        rx = cx + math.cos(angle) * 355
        ry = cy + math.sin(angle) * 355
        rad = 26 + (i % 3) * 8
        draw.ellipse((rx - rad, ry - rad, rx + rad, ry + rad), outline=(165, 22, 22), width=3)

    # 细碎金箔点（位置固定随机，帮助特征提取器稳定匹配）
    for _ in range(420):
        x = rng.randint(60, w - 60)
        y = rng.randint(60, h - 60)
        sz = rng.choice([2, 3, 4, 5, 7])
        gold = rng.choice([(245, 212, 120), (230, 185, 80), (255, 228, 150), (212, 160, 56)])
        pts = [
            (x, y - sz),
            (x + sz * 0.8, y),
            (x, y + sz),
            (x - sz * 0.8, y),
        ]
        draw.polygon(pts, fill=gold)


def draw_traditional_border(draw, size):
    """绘制双层烫金回纹边框 + 四角传统云纹角花 + 四边吉祥小纹样"""
    gold = (242, 204, 108)
    gold_dark = (188, 136, 42)
    gold_light = (255, 232, 160)

    # 外框与内框
    draw.rectangle((28, 28, size - 28, size - 28), outline=gold, width=10)
    draw.rectangle((46, 46, size - 46, size - 46), outline=gold_dark, width=4)
    draw.rectangle((72, 72, size - 72, size - 72), outline=gold, width=6)
    draw.rectangle((86, 86, size - 86, size - 86), outline=gold_light, width=2)

    # 四边中式回纹锯齿单元
    step = 48
    for pos in range(110, size - 130, step):
        # 上边
        draw.line([(pos, 52), (pos + 26, 52), (pos + 26, 66), (pos + 10, 66), (pos + 10, 58), (pos + 18, 58)],
                  fill=gold_light, width=3)
        # 下边
        y0 = size - 52
        draw.line([(pos, y0), (pos + 26, y0), (pos + 26, y0 - 14), (pos + 10, y0 - 14), (pos + 10, y0 - 6), (pos + 18, y0 - 6)],
                  fill=gold_light, width=3)
        # 左边
        draw.line([(52, pos), (52, pos + 26), (66, pos + 26), (66, pos + 10), (58, pos + 10), (58, pos + 18)],
                  fill=gold_light, width=3)
        # 右边
        x0 = size - 52
        draw.line([(x0, pos), (x0, pos + 26), (x0 - 14, pos + 26), (x0 - 14, pos + 10), (x0 - 6, pos + 10), (x0 - 6, pos + 18)],
                  fill=gold_light, width=3)

    # 四角不同细微装饰（打破完全四重对称，帮助识别方向不混淆！）
    corners = [
        (115, 115, 1, 1, "春"),
        (size - 115, 115, -1, 1, "吉"),
        (115, size - 115, 1, -1, "祥"),
        (size - 115, size - 115, -1, -1, "安"),
    ]
    small_font = find_font([r"C:\Windows\Fonts\STXINGKA.TTF", r"C:\Windows\Fonts\simkai.ttf"], 54)
    for cx, cy, sx, sy, ch in corners:
        # 圆形徽章
        r = 46
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(155, 18, 20), outline=gold, width=4)
        draw.ellipse((cx - r + 7, cy - r + 7, cx + r - 7, cy + r - 7), outline=gold_light, width=2)
        bbox = draw.textbbox((0, 0), ch, font=small_font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        draw.text((cx - tw / 2 - bbox[0], cy - th / 2 - bbox[1]), ch, font=small_font, fill=gold_light)

        # 角部放射折线
        draw.line([(cx + sx * 52, cy), (cx + sx * 105, cy), (cx + sx * 105, cy + sy * 22)], fill=gold, width=4)
        draw.line([(cx, cy + sy * 52), (cx, cy + sy * 105), (cx + sx * 22, cy + sy * 105)], fill=gold, width=4)

    # 内菱形暗金框（增强透视几何线条）
    mid = size // 2
    d = 368
    diamond = [(mid, mid - d), (mid + d, mid), (mid, mid + d), (mid - d, mid)]
    draw.polygon(diamond, outline=gold, width=5)
    d2 = 354
    diamond2 = [(mid, mid - d2), (mid + d2, mid), (mid, mid + d2), (mid - d2, mid)]
    draw.polygon(diamond2, outline=gold_dark, width=2)


def main():
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    img = Image.new("RGB", (SIZE, SIZE), (186, 26, 26))
    draw_paper_texture(img)
    draw = ImageDraw.Draw(img)

    draw_traditional_border(draw, SIZE)

    # 主字「福」：采用华文行楷，立体金边 + 浓墨黑字（强对比度最利于特征提取）
    fu_font = find_font([
        r"C:\Windows\Fonts\STXINGKA.TTF",
        r"C:\Windows\Fonts\STKAITI.TTF",
        r"C:\Windows\Fonts\simkai.ttf",
    ], 560)

    text = "福"
    bbox = draw.textbbox((0, 0), text, font=fu_font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (SIZE - tw) / 2 - bbox[0]
    ty = (SIZE - th) / 2 - bbox[1] - 10

    # 外层淡金描边（增加笔画边缘梯度）
    for ox in (-6, -4, 0, 4, 6):
        for oy in (-6, -4, 0, 4, 6):
            if ox == 0 and oy == 0:
                continue
            draw.text((tx + ox, ty + oy), text, font=fu_font, fill=(248, 214, 118))

    # 主墨色福字
    draw.text((tx, ty), text, font=fu_font, fill=(24, 16, 14))

    # 右下小朱文印章「纳福」（非对称标志，进一步提升方向锁定稳定性）
    seal_x, seal_y, seal_w, seal_h = 786, 650, 68, 128
    draw.rounded_rectangle((seal_x, seal_y, seal_x + seal_w, seal_y + seal_h),
                           radius=8, fill=(242, 204, 108), outline=(120, 20, 16), width=4)
    seal_font = find_font([r"C:\Windows\Fonts\SIMLI.TTF", r"C:\Windows\Fonts\simkai.ttf"], 42)
    for idx, ch in enumerate("纳福"):
        sb = draw.textbbox((0, 0), ch, font=seal_font)
        sw, sh = sb[2] - sb[0], sb[3] - sb[1]
        draw.text((seal_x + (seal_w - sw) / 2 - sb[0], seal_y + 12 + idx * 54 - sb[1]),
                  ch, font=seal_font, fill=(165, 20, 20))

    # 顶部小楷题字
    top_font = find_font([r"C:\Windows\Fonts\SIMLI.TTF", r"C:\Windows\Fonts\simkai.ttf"], 36)
    subtitle = "迎 春 纳 福"
    sb = draw.textbbox((0, 0), subtitle, font=top_font)
    draw.text(((SIZE - (sb[2] - sb[0])) / 2 - sb[0], 102 - sb[1]),
              subtitle, font=top_font, fill=(250, 222, 138))

    img.save(OUT_PATH, "PNG")
    print(f"已生成福字识别图: {OUT_PATH} ({img.size[0]}x{img.size[1]})")


if __name__ == "__main__":
    main()
