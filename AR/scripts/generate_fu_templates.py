"""
生成多字体「福」字及常见干扰字（春、喜、财、旺、吉、乐、安、满）的 32x32 紧凑形状模板，
输出为 js/fu-templates.js，供浏览器端红底黑字通用「福」字识别器做零依赖归一化相关性匹配。
"""
import json
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT_JS = r"D:\AR\js\fu-templates.js"
GRID = 32

FONTS = [
    ("xingkai", r"C:\Windows\Fonts\STXINGKA.TTF"),
    ("stkaiti", r"C:\Windows\Fonts\STKAITI.TTF"),
    ("simkai", r"C:\Windows\Fonts\simkai.ttf"),
    ("simli", r"C:\Windows\Fonts\SIMLI.TTF"),
    ("simhei", r"C:\Windows\Fonts\simhei.ttf"),
    ("simsun", r"C:\Windows\Fonts\simsun.ttc"),
    ("msyhbd", r"C:\Windows\Fonts\msyhbd.ttc"),
    ("fzstk", r"C:\Windows\Fonts\FZSTK.TTF"),
    ("fzytk", r"C:\Windows\Fonts\FZYTK.TTF"),
]

NEG_CHARS = ["春", "喜", "财", "旺", "吉", "安", "乐", "满"]


def render_char_grid(ch, font_path, rotate_deg=0, blur=1.0):
    size = 192
    img = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(font_path, 132)
    bbox = draw.textbbox((0, 0), ch, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    tx = (size - tw) / 2 - bbox[0]
    ty = (size - th) / 2 - bbox[1]
    draw.text((tx, ty), ch, font=font, fill=255)

    if rotate_deg != 0:
        img = img.rotate(rotate_deg, resample=Image.BICUBIC, fillcolor=0)

    # 裁剪到紧密包围盒并居中放入正方形画布（与运行时前端归一化完全一致）
    arr = np.array(img, dtype=np.float32)
    ys, xs = np.where(arr > 40)
    if len(xs) == 0:
        return None
    x0, x1 = xs.min(), xs.max() + 1
    y0, y1 = ys.min(), ys.max() + 1
    crop = img.crop((x0, y0, x1, y1))
    cw, ch_h = crop.size
    side = max(cw, ch_h)
    pad = int(side * 0.1)
    canvas_side = side + pad * 2
    sq = Image.new("L", (canvas_side, canvas_side), 0)
    sq.paste(crop, ((canvas_side - cw) // 2, (canvas_side - ch_h) // 2))
    if blur > 0:
        sq = sq.filter(ImageFilter.GaussianBlur(radius=blur))
    small = sq.resize((GRID, GRID), Image.BILINEAR)
    vec = np.array(small, dtype=np.float32) / 255.0
    # 量化成 0..9 的单字符压缩串，体积极小且精度足够
    digits = "".join(str(min(9, int(round(v * 9)))) for v in vec.flatten())
    return digits


def main():
    pos_templates = []
    for name, fpath in FONTS:
        if not os.path.exists(fpath):
            continue
        # 正福 + 倒福（180°）
        d_up = render_char_grid("福", fpath, rotate_deg=0, blur=1.2)
        if d_up:
            pos_templates.append({"name": name, "inverted": False, "data": d_up})
        d_inv = render_char_grid("福", fpath, rotate_deg=180, blur=1.2)
        if d_inv:
            pos_templates.append({"name": name + "_inv", "inverted": True, "data": d_inv})

    # 负样本：取 4 种主流字体（行楷、楷体、黑体、隶书），避免误把“春/喜/财”等红纸黑字认成福
    neg_fonts = [f for f in FONTS if f[0] in ("xingkai", "simkai", "simhei", "simli")]
    neg_templates = []
    for ch in NEG_CHARS:
        for name, fpath in neg_fonts:
            if not os.path.exists(fpath):
                continue
            d = render_char_grid(ch, fpath, rotate_deg=0, blur=1.2)
            if d:
                neg_templates.append({"char": ch, "name": name, "data": d})

    js_content = (
        "// 自动生成：多字体「福」字与干扰字 32x32 形状模板（供通用红底黑字识别使用）\n"
        f"export const TEMPLATE_GRID = {GRID};\n"
        f"export const FU_POS_TEMPLATES = {json.dumps(pos_templates, ensure_ascii=False)};\n"
        f"export const FU_NEG_TEMPLATES = {json.dumps(neg_templates, ensure_ascii=False)};\n"
    )
    os.makedirs(os.path.dirname(OUT_JS), exist_ok=True)
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write(js_content)
    print(f"已生成 {OUT_JS}: 正样本 {len(pos_templates)} 个, 负样本 {len(neg_templates)} 个, 大小 {os.path.getsize(OUT_JS)/1024:.1f} KB")


if __name__ == "__main__":
    main()
