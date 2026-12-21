import * as THREE from 'three';

const FONT_STACK =
  '"STXingkai", "华文行楷", "STKaiti", "华文楷体", "KaiTi", "楷体", "Kaiti SC", "SimSun", serif';

/**
 * 确定性伪随机数，保证洒金纹理每次重绘一致不闪烁
 */
function mulberry32(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 绘制洒金红纸底纹 + 双层古典金边框
 */
function paintPaperBackground(ctx, w, h, style, seed) {
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, style.bgTop);
  grad.addColorStop(0.5, style.bgTop);
  grad.addColorStop(1, style.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 宣纸纹理横竖微纤维
  const rng = mulberry32(seed);
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.fillStyle = '#3d0404';
  for (let i = 0; i < 160; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const rw = 6 + rng() * 28;
    const rh = 1 + rng() * 2;
    ctx.fillRect(x, y, rw, rh);
  }

  // 洒金箔片
  if (style.flecks) {
    const fleckCount = Math.floor((w * h) / 4200);
    for (let i = 0; i < fleckCount; i++) {
      const x = 16 + rng() * (w - 32);
      const y = 16 + rng() * (h - 32);
      const sz = 2 + rng() * 5.5;
      ctx.globalAlpha = 0.25 + rng() * 0.45;
      ctx.fillStyle = rng() > 0.5 ? '#ffe394' : '#e6b24c';
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rng() * Math.PI);
      ctx.fillRect(-sz / 2, -sz / 2, sz, sz * 0.75);
      ctx.restore();
    }
  }
  ctx.restore();

  // 双层烫金边框
  const m1 = 10;
  const m2 = 22;
  ctx.strokeStyle = style.border;
  ctx.lineWidth = 6;
  ctx.strokeRect(m1, m1, w - m1 * 2, h - m1 * 2);

  ctx.strokeStyle = style.borderInner;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(m2, m2, w - m2 * 2, h - m2 * 2);

  // 四角回纹装饰折线
  const cornerLen = 20;
  ctx.strokeStyle = style.border;
  ctx.lineWidth = 3;
  const corners = [
    [m2, m2, 1, 1],
    [w - m2, m2, -1, 1],
    [m2, h - m2, 1, -1],
    [w - m2, h - m2, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * cornerLen);
    ctx.lineTo(cx + dx * cornerLen, cy + dy * cornerLen);
    ctx.lineTo(cx + dx * cornerLen, cy);
    ctx.stroke();
  }
}

/**
 * 生成竖排春联（上联 / 下联）Canvas 纹理
 */
export function createVerticalCoupletTexture(text, style, seed = 101) {
  const chars = Array.from(text.trim());
  const w = 256;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  paintPaperBackground(ctx, w, h, style, seed);

  const paddingY = 64;
  const usableH = h - paddingY * 2;
  const step = usableH / Math.max(chars.length, 1);
  const fontSize = Math.min(132, Math.floor(step * 0.82));

  ctx.font = `700 ${fontSize}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  chars.forEach((ch, idx) => {
    const cx = w / 2;
    const cy = paddingY + step * (idx + 0.5);

    // 轻微阴影 + 描边提升层次
    ctx.save();
    ctx.shadowColor = 'rgba(40, 4, 2, 0.45)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 3;
    ctx.lineWidth = 5;
    ctx.strokeStyle = style.textStroke;
    ctx.strokeText(ch, cx, cy);
    ctx.fillStyle = style.text;
    ctx.fillText(ch, cx, cy);
    ctx.restore();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.encoding = THREE.sRGBEncoding;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 生成横批 Canvas 纹理
 * @param {boolean} traditionalRightToLeft 是否传统从右向左排版
 */
export function createBannerTexture(text, style, traditionalRightToLeft = true, seed = 303) {
  const chars = Array.from(text.trim());
  const ordered = traditionalRightToLeft ? [...chars].reverse() : chars;

  const w = 800;
  const h = 230;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  paintPaperBackground(ctx, w, h, style, seed);

  const paddingX = 68;
  const usableW = w - paddingX * 2;
  const step = usableW / Math.max(ordered.length, 1);
  const fontSize = Math.min(126, Math.floor(step * 0.78));

  ctx.font = `700 ${fontSize}px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ordered.forEach((ch, idx) => {
    const cx = paddingX + step * (idx + 0.5);
    const cy = h / 2 + 2;
    ctx.save();
    ctx.shadowColor = 'rgba(40, 4, 2, 0.45)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 3;
    ctx.lineWidth = 5;
    ctx.strokeStyle = style.textStroke;
    ctx.strokeText(ch, cx, cy);
    ctx.fillStyle = style.text;
    ctx.fillText(ch, cx, cy);
    ctx.restore();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.encoding = THREE.sRGBEncoding;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 创建福字识别成功后的金光外框 + 悬浮金粉粒子
 */
export function createFestiveHalo() {
  const group = new THREE.Group();

  // 金色细光环边框（微微浮于福字边缘）
  const pts = [
    new THREE.Vector3(-0.52, -0.52, 0.015),
    new THREE.Vector3(0.52, -0.52, 0.015),
    new THREE.Vector3(0.52, 0.52, 0.015),
    new THREE.Vector3(-0.52, 0.52, 0.015),
    new THREE.Vector3(-0.52, -0.52, 0.015),
  ];
  const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xffd97d,
    transparent: true,
    opacity: 0.85,
  });
  const borderLine = new THREE.Line(lineGeo, lineMat);
  group.add(borderLine);

  // 飘浮金粉粒子
  const count = 42;
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const rng = mulberry32(8888);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rng() - 0.5) * 2.8;
    positions[i * 3 + 1] = (rng() - 0.5) * 2.2;
    positions[i * 3 + 2] = 0.04 + rng() * 0.25;
    speeds[i] = 0.25 + rng() * 0.5;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0xffe28a,
    size: 0.045,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const particles = new THREE.Points(pGeo, pMat);
  particles.userData.speeds = speeds;
  group.add(particles);

  return { group, borderLine, particles };
}

/**
 * 构建整套 3D 春联组件（上联 + 下联 + 横批 + 卷轴木轴）
 */
export function createCoupletAssembly() {
  const root = new THREE.Group();

  // 竖联尺寸（以福字宽度 = 1.0 为基准）
  const stripW = 0.42;
  const stripH = 1.68;
  const bannerW = 1.38;
  const bannerH = 0.39;

  const makeStrip = () => {
    const g = new THREE.Group();
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(stripW, stripH),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide })
    );
    g.add(plane);

    // 顶部和底部深木金轴，更有挂轴质感
    const rodGeo = new THREE.CylinderGeometry(0.018, 0.018, stripW + 0.06, 12);
    rodGeo.rotateZ(Math.PI / 2);
    const rodMat = new THREE.MeshBasicMaterial({ color: 0xd9a441 });
    const topRod = new THREE.Mesh(rodGeo, rodMat);
    topRod.position.set(0, stripH / 2 + 0.01, 0.01);
    const bottomRod = new THREE.Mesh(rodGeo, rodMat);
    bottomRod.position.set(0, -stripH / 2 - 0.01, 0.01);
    g.add(topRod, bottomRod);

    return { group: g, mesh: plane };
  };

  const upperStrip = makeStrip();
  const lowerStrip = makeStrip();

  const bannerGroup = new THREE.Group();
  const bannerMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(bannerW, bannerH),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide })
  );
  bannerGroup.add(bannerMesh);

  const halo = createFestiveHalo();

  root.add(upperStrip.group, lowerStrip.group, bannerGroup, halo.group);

  return {
    root,
    upperStrip,
    lowerStrip,
    bannerGroup,
    bannerMesh,
    halo,
    updateLayout({ spread = 1.0, scale = 1.0, traditionalRightUpper = true }) {
      const sideX = 0.92 * spread;
      const bannerY = 0.88 + 0.14 * (spread - 1.0);

      // 传统贴法：面向门，右边是上联，左边是下联；可一键互换
      upperStrip.group.position.set(traditionalRightUpper ? sideX : -sideX, -0.02, 0.02);
      lowerStrip.group.position.set(traditionalRightUpper ? -sideX : sideX, -0.02, 0.02);
      bannerGroup.position.set(0, bannerY, 0.02);

      upperStrip.group.scale.setScalar(scale);
      lowerStrip.group.scale.setScalar(scale);
      bannerGroup.scale.setScalar(scale);
    },
    applyCouplet(couplet, style, traditionalRightUpper = true) {
      const disposeTex = (mesh) => {
        if (mesh.material.map) {
          mesh.material.map.dispose();
        }
      };
      disposeTex(upperStrip.mesh);
      disposeTex(lowerStrip.mesh);
      disposeTex(bannerMesh);

      upperStrip.mesh.material.map = createVerticalCoupletTexture(couplet.upper, style, 101);
      lowerStrip.mesh.material.map = createVerticalCoupletTexture(couplet.lower, style, 202);
      bannerMesh.material.map = createBannerTexture(couplet.banner, style, traditionalRightUpper, 303);

      upperStrip.mesh.material.needsUpdate = true;
      lowerStrip.mesh.material.needsUpdate = true;
      bannerMesh.material.needsUpdate = true;
    },
  };
}
