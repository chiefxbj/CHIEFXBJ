import { TEMPLATE_GRID, FU_POS_TEMPLATES, FU_NEG_TEMPLATES } from './fu-templates.js';

/**
 * 预解码模板并完成零均值单位向量归一化，方便实时高速余弦/NCC 匹配
 */
function decodeAndNormalize(digitStr) {
  const n = digitStr.length;
  const arr = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = digitStr.charCodeAt(i) - 48;
    arr[i] = v;
    sum += v;
  }
  const mean = sum / n;
  let normSq = 0;
  for (let i = 0; i < n; i++) {
    arr[i] -= mean;
    normSq += arr[i] * arr[i];
  }
  const invNorm = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
  for (let i = 0; i < n; i++) arr[i] *= invNorm;
  return arr;
}

const POS_BANK = FU_POS_TEMPLATES.map((t) => ({
  name: t.name,
  inverted: t.inverted,
  vec: decodeAndNormalize(t.data),
}));

const NEG_BANK = FU_NEG_TEMPLATES.map((t) => ({
  char: t.char,
  vec: decodeAndNormalize(t.data),
}));

function dotProduct(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/**
 * 红底黑字通用「福」字实时检测器
 * 工作原理：
 * 1. 对视频帧缩放到 220px 宽，在 HSV 颜色空间检测“红色纸张”连通区域（兼容正贴与菱形斗方、兼容偏暖/偏暗室内光）
 * 2. 在红色区域内部利用局部对比度提取“深色/黑色墨迹”像素，得到文字紧凑包围盒
 * 3. 将提取的文字二值掩码做轻量平滑并归一化到 32x32，与多字体「福」字正/倒模板及负样本字库（春/喜/财/旺/吉/安/乐/满）做零均值归一化互相关（NCC）
 * 4. 当命中「福」字（或红纸黑字置信度过阈值）后，使用平滑滤波器输出稳定的归一化中心点、宽度、倾角与正/倒状态
 */
export class RedBlackFuDetector {
  constructor() {
    this.workCanvas = document.createElement('canvas');
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });
    this.grid = TEMPLATE_GRID;
    this.smooth = null;
    this.missCount = 0;
    this.hitStreak = 0;
    this.maxMiss = 7;
    this.looseRedBlackOnly = false; // 开启后只要是红底黑字方块即可触发（兼容狂草/极简手写）
  }

  reset() {
    this.smooth = null;
    this.missCount = 0;
    this.hitStreak = 0;
  }

  /**
   * 检测一帧视频/图片，返回：
   * null（未找到）或
   * {
   *   cx, cy,      // 归一化中心坐标 [0, 1]
   *   size,        // 归一化纸张边长（相对于画面宽度）
   *   paperW, paperH,
   *   inverted,    // 是否倒福
   *   score,       // 匹配相似度
   *   matchedFont, // 命中的参考字体名
   *   isLoose,     // 是否由红底黑字兜底命中
   * }
   */
  detect(videoOrImage) {
    const srcW = videoOrImage.videoWidth || videoOrImage.naturalWidth || videoOrImage.width;
    const srcH = videoOrImage.videoHeight || videoOrImage.naturalHeight || videoOrImage.height;
    if (!srcW || !srcH) return this._onMiss();

    const targetW = 220;
    const targetH = Math.max(120, Math.round((srcH / srcW) * targetW));
    if (this.workCanvas.width !== targetW || this.workCanvas.height !== targetH) {
      this.workCanvas.width = targetW;
      this.workCanvas.height = targetH;
    }

    this.workCtx.drawImage(videoOrImage, 0, 0, targetW, targetH);
    const { data } = this.workCtx.getImageData(0, 0, targetW, targetH);
    const total = targetW * targetH;

    // 1. 红色纸张掩码 + 亮度图
    const redMask = new Uint8Array(total);
    const lum = new Uint8Array(total);

    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const delta = maxC - minC;
      lum[i] = (r * 77 + g * 150 + b * 29) >> 8;

      // 宽松红色判断：R 主导、明显高于 G 和 B、有一定饱和度与亮度（兼容暗光与手机屏偏色）
      if (r >= 68 && r > g * 1.28 && r > b * 1.25 && delta >= 26) {
        const sat = maxC > 0 ? delta / maxC : 0;
        if (sat >= 0.28) {
          redMask[i] = 1;
        }
      }
    }

    // 2. 在 2x 下采样网格上查找最大红色连通域（速度快，同时天然填补细黑笔画裂缝）
    const gw = targetW >> 1;
    const gh = targetH >> 1;
    const coarseRed = new Uint8Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) {
      const y0 = gy * 2;
      for (let gx = 0; gx < gw; gx++) {
        const x0 = gx * 2;
        const idx = y0 * targetW + x0;
        // 2x2 块里只要有 1 个红像素，就算红块（顺带桥接细字笔画）
        if (
          redMask[idx] ||
          redMask[idx + 1] ||
          redMask[idx + targetW] ||
          redMask[idx + targetW + 1]
        ) {
          coarseRed[gy * gw + gx] = 1;
        }
      }
    }

    // 一次轻量形态学膨胀（半径 2）把被大黑字切开的红纸连成一个整体
    const dilated = new Uint8Array(gw * gh);
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        if (!coarseRed[gy * gw + gx]) continue;
        const yMin = Math.max(0, gy - 2);
        const yMax = Math.min(gh - 1, gy + 2);
        const xMin = Math.max(0, gx - 2);
        const xMax = Math.min(gw - 1, gx + 2);
        for (let yy = yMin; yy <= yMax; yy++) {
          const row = yy * gw;
          for (let xx = xMin; xx <= xMax; xx++) {
            dilated[row + xx] = 1;
          }
        }
      }
    }

    // BFS 找出候选红色区域（取面积前 3 个逐一检测）
    const visited = new Uint8Array(gw * gh);
    const queue = new Int32Array(gw * gh);
    const candidates = [];
    const minCoarseArea = Math.max(45, Math.floor(gw * gh * 0.012));

    for (let i = 0; i < gw * gh; i++) {
      if (!dilated[i] || visited[i]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      visited[i] = 1;
      let minX = gw,
        maxX = 0,
        minY = gh,
        maxY = 0;
      let area = 0;
      let trueRedCount = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % gw;
        const cy = (cur / gw) | 0;
        area++;
        if (coarseRed[cur]) trueRedCount++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0 && dilated[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx + 1 < gw && dilated[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > 0 && dilated[cur - gw] && !visited[cur - gw]) {
          visited[cur - gw] = 1;
          queue[tail++] = cur - gw;
        }
        if (cy + 1 < gh && dilated[cur + gw] && !visited[cur + gw]) {
          visited[cur + gw] = 1;
          queue[tail++] = cur + gw;
        }
      }

      if (area < minCoarseArea || trueRedCount < minCoarseArea * 0.45) continue;
      const bw = (maxX - minX + 1) * 2;
      const bh = (maxY - minY + 1) * 2;
      const aspect = bw / Math.max(bh, 1);
      // 斗方福字或菱形福字的高宽比通常在 0.48 ~ 2.0 之间（过滤掉细长红条/门框）
      if (aspect < 0.45 || aspect > 2.15) continue;

      candidates.push({
        x0: Math.max(0, minX * 2),
        y0: Math.max(0, minY * 2),
        x1: Math.min(targetW - 1, (maxX + 1) * 2),
        y1: Math.min(targetH - 1, (maxY + 1) * 2),
        area,
      });
    }

    candidates.sort((a, b) => b.area - a.area);
    const topCands = candidates.slice(0, 3);

    let bestResult = null;
    for (const cand of topCands) {
      const evaluated = this._evaluateCandidate(cand, data, redMask, lum, targetW, targetH);
      if (evaluated && (!bestResult || evaluated.score > bestResult.score)) {
        bestResult = evaluated;
      }
    }

    if (!bestResult) return this._onMiss();

    this.missCount = 0;
    this.hitStreak++;

    // 连续命中 2 帧再正式激活，防止偶然一帧误检闪现
    if (!this.smooth) {
      if (this.hitStreak < 2) return null;
      this.smooth = { ...bestResult };
    } else {
      const alpha = 0.34;
      this.smooth.cx += (bestResult.cx - this.smooth.cx) * alpha;
      this.smooth.cy += (bestResult.cy - this.smooth.cy) * alpha;
      this.smooth.size += (bestResult.size - this.smooth.size) * alpha;
      this.smooth.paperW += (bestResult.paperW - this.smooth.paperW) * alpha;
      this.smooth.paperH += (bestResult.paperH - this.smooth.paperH) * alpha;
      this.smooth.score = bestResult.score;
      this.smooth.inverted = bestResult.inverted;
      this.smooth.matchedFont = bestResult.matchedFont;
      this.smooth.isLoose = bestResult.isLoose;
    }

    return { ...this.smooth };
  }

  _onMiss() {
    this.hitStreak = 0;
    if (!this.smooth) return null;
    this.missCount++;
    if (this.missCount > this.maxMiss) {
      this.smooth = null;
      return null;
    }
    return { ...this.smooth };
  }

  _evaluateCandidate(cand, data, redMask, lum, W, H) {
    const bw = cand.x1 - cand.x0 + 1;
    const bh = cand.y1 - cand.y0 + 1;
    if (bw < 28 || bh < 28) return null;

    // 计算候选红纸区域内纯红像素的平均亮度与 R 通道均值，用于自适应黑字阈值
    let redLumSum = 0;
    let redRSum = 0;
    let redCnt = 0;
    for (let y = cand.y0; y <= cand.y1; y++) {
      const row = y * W;
      for (let x = cand.x0; x <= cand.x1; x++) {
        const idx = row + x;
        if (redMask[idx]) {
          redLumSum += lum[idx];
          redRSum += data[idx * 4];
          redCnt++;
        }
      }
    }
    if (redCnt < bw * bh * 0.18) return null;

    const avgRedLum = redLumSum / redCnt;
    const avgRedR = redRSum / redCnt;

    // 在略微收缩的内框里寻找黑字像素（避免把红纸外部的深色墙/桌边当成黑字！）
    const marginX = Math.max(2, Math.floor(bw * 0.08));
    const marginY = Math.max(2, Math.floor(bh * 0.08));
    const ix0 = cand.x0 + marginX;
    const ix1 = cand.x1 - marginX;
    const iy0 = cand.y0 + marginY;
    const iy1 = cand.y1 - marginY;
    if (ix1 <= ix0 + 8 || iy1 <= iy0 + 8) return null;

    // 为防止菱形斗方四个外角漏进黑色背景，逐行/逐列只保留位于红纸跨度内部（左红到右红、上红到下红之间）的黑像素
    const rowMinRed = new Int16Array(bh).fill(32767);
    const rowMaxRed = new Int16Array(bh).fill(-1);
    const colMinRed = new Int16Array(bw).fill(32767);
    const colMaxRed = new Int16Array(bw).fill(-1);

    for (let y = cand.y0; y <= cand.y1; y++) {
      const ly = y - cand.y0;
      const row = y * W;
      for (let x = cand.x0; x <= cand.x1; x++) {
        if (redMask[row + x]) {
          const lx = x - cand.x0;
          if (x < rowMinRed[ly]) rowMinRed[ly] = x;
          if (x > rowMaxRed[ly]) rowMaxRed[ly] = x;
          if (y < colMinRed[lx]) colMinRed[lx] = y;
          if (y > colMaxRed[lx]) colMaxRed[lx] = y;
        }
      }
    }

    // 自适应黑字阈值：明显暗于红纸且不偏红，或绝对较暗
    const lumThresh = Math.min(115, Math.max(48, avgRedLum * 0.72));
    const rThresh = Math.min(145, Math.max(58, avgRedR * 0.62));

    const inkMask = new Uint8Array(bw * bh);
    let inkCount = 0;
    let charMinX = cand.x1,
      charMaxX = cand.x0,
      charMinY = cand.y1,
      charMaxY = cand.y0;

    for (let y = iy0; y <= iy1; y++) {
      const ly = y - cand.y0;
      const rL = rowMinRed[ly];
      const rR = rowMaxRed[ly];
      if (rR <= rL) continue;
      const row = y * W;
      for (let x = Math.max(ix0, rL + 1); x <= Math.min(ix1, rR - 1); x++) {
        const lx = x - cand.x0;
        if (y <= colMinRed[lx] || y >= colMaxRed[lx]) continue;
        const idx = row + x;
        if (redMask[idx]) continue;

        const p = idx * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const l = lum[idx];

        // 黑色/深墨色像素判断
        const isDark = l < lumThresh && r < rThresh && r - Math.max(g, b) < 42;
        if (isDark) {
          inkMask[ly * bw + lx] = 1;
          inkCount++;
          if (x < charMinX) charMinX = x;
          if (x > charMaxX) charMaxX = x;
          if (y < charMinY) charMinY = y;
          if (y > charMaxY) charMaxY = y;
        }
      }
    }

    const innerArea = (ix1 - ix0 + 1) * (iy1 - iy0 + 1);
    const inkRatio = inkCount / Math.max(innerArea, 1);
    // 正常红纸黑福字的墨迹面积占比大概在 6% ~ 68%
    if (inkRatio < 0.05 || inkRatio > 0.72) return null;

    const cw = charMaxX - charMinX + 1;
    const ch = charMaxY - charMinY + 1;
    if (cw < 12 || ch < 12) return null;

    const charAspect = cw / ch;
    if (charAspect < 0.45 || charAspect > 2.0) return null;

    // 3. 将墨迹归一化采样到 32x32（保持纵横比居中 + 10% 边距，与训练模板生成逻辑一致）
    const G = this.grid;
    const rawGrid = new Float32Array(G * G);
    const side = Math.max(cw, ch);
    const pad = side * 0.1;
    const totalSide = side + pad * 2;
    const offsetX = charMinX - (totalSide - cw) / 2;
    const offsetY = charMinY - (totalSide - ch) / 2;

    for (let gy = 0; gy < G; gy++) {
      const sy0 = offsetY + (gy / G) * totalSide;
      const sy1 = offsetY + ((gy + 1) / G) * totalSide;
      const yStart = Math.max(charMinY, Math.floor(sy0));
      const yEnd = Math.min(charMaxY, Math.ceil(sy1) - 1);
      for (let gx = 0; gx < G; gx++) {
        const sx0 = offsetX + (gx / G) * totalSide;
        const sx1 = offsetX + ((gx + 1) / G) * totalSide;
        const xStart = Math.max(charMinX, Math.floor(sx0));
        const xEnd = Math.min(charMaxX, Math.ceil(sx1) - 1);

        let hits = 0;
        let samples = 0;
        for (let yy = yStart; yy <= yEnd; yy++) {
          const ly = yy - cand.y0;
          for (let xx = xStart; xx <= xEnd; xx++) {
            const lx = xx - cand.x0;
            if (inkMask[ly * bw + lx]) hits++;
            samples++;
          }
        }
        rawGrid[gy * G + gx] = samples > 0 ? hits / samples : 0;
      }
    }

    // 轻量 3x3 盒式模糊（提升对不同手写粗细和轻微透视歪斜的容错）
    const blurGrid = new Float32Array(G * G);
    let mean = 0;
    for (let gy = 0; gy < G; gy++) {
      for (let gx = 0; gx < G; gx++) {
        let acc = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= G) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= G) continue;
            acc += rawGrid[ny * G + nx];
            cnt++;
          }
        }
        const v = acc / cnt;
        blurGrid[gy * G + gx] = v;
        mean += v;
      }
    }
    mean /= G * G;

    let normSq = 0;
    for (let i = 0; i < blurGrid.length; i++) {
      blurGrid[i] -= mean;
      normSq += blurGrid[i] * blurGrid[i];
    }
    if (normSq < 1e-5) return null;
    const invNorm = 1 / Math.sqrt(normSq);
    for (let i = 0; i < blurGrid.length; i++) blurGrid[i] *= invNorm;

    // 4. 与正/倒「福」模板库 + 负样本字库对比
    let bestPosScore = -1;
    let bestPos = null;
    for (const tpl of POS_BANK) {
      const s = dotProduct(blurGrid, tpl.vec);
      if (s > bestPosScore) {
        bestPosScore = s;
        bestPos = tpl;
      }
    }

    let bestNegScore = -1;
    for (const neg of NEG_BANK) {
      const s = dotProduct(blurGrid, neg.vec);
      if (s > bestNegScore) bestNegScore = s;
    }

    // 左右半区墨迹分布特征（“福”字左“礻”右“畐”，右侧笔画密度通常大于左侧，倒福则相反）
    let leftInk = 0,
      rightInk = 0;
    const midX = (charMinX + charMaxX) / 2;
    for (let y = charMinY; y <= charMaxY; y++) {
      const ly = y - cand.y0;
      for (let x = charMinX; x <= charMaxX; x++) {
        if (inkMask[ly * bw + (x - cand.x0)]) {
          if (x < midX) leftInk++;
          else rightInk++;
        }
      }
    }
    const totalLR = leftInk + rightInk || 1;
    const lrRatio = Math.min(leftInk, rightInk) / totalLR; // 正常汉字左右都有笔画，极偏单侧的杂物过滤掉
    if (lrRatio < 0.16) return null;

    // 判定门槛：
    // - 精准模式：模板相似度 >= 0.34 且不明显弱于干扰字，或 >= 0.27 且高于干扰字
    // - 宽松手写模式（looseRedBlackOnly）：只要满足红底黑字几何与墨迹分布特征即命中（兼容狂草/涂鸦手写福）
    const marginVsNeg = bestPosScore - bestNegScore;
    const strictHit = bestPosScore >= 0.34 && marginVsNeg >= -0.02;
    const looseHit = bestPosScore >= 0.26 && marginVsNeg >= 0.02;
    const redBlackOnlyHit = this.looseRedBlackOnly && inkRatio >= 0.07 && inkRatio <= 0.65;

    if (!strictHit && !looseHit && !redBlackOnlyHit) return null;

    // 计算最终中心与尺寸（以红纸与字框的加权中心为准，稳定贴合）
    const paperCx = (cand.x0 + cand.x1) / 2 / W;
    const paperCy = (cand.y0 + cand.y1) / 2 / H;
    const charCx = (charMinX + charMaxX) / 2 / W;
    const charCy = (charMinY + charMaxY) / 2 / H;

    const cx = paperCx * 0.45 + charCx * 0.55;
    const cy = paperCy * 0.45 + charCy * 0.55;
    // 兼顾正放与菱形斗方尺寸，用纸张宽度和字框放大值的折中作为基准宽度
    const size = Math.max(bw * 0.85, Math.max(cw, ch) * 1.48) / W;

    return {
      cx,
      cy,
      size: Math.min(0.85, Math.max(0.14, size)),
      paperW: bw / W,
      paperH: bh / H,
      inverted: Boolean(bestPos && bestPos.inverted),
      score: bestPosScore,
      matchedFont: bestPos ? bestPos.name : 'general',
      isLoose: !strictHit,
    };
  }
}
