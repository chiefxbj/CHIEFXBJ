import * as THREE from 'three';
import { MindARThree } from 'mindar-image-three';
import { COUPLETS, CATEGORIES, PAPER_STYLES } from './couplets.js';
import { createCoupletAssembly } from './couplet-renderer.js';
import { RedBlackFuDetector } from './fu-detector.js';

const state = {
  mode: 'idle', // 'idle' | 'ar' | 'demo'
  category: '全部',
  coupletIndex: 0,
  styleIndex: 0,
  traditionalOrder: true, // true: 右上联左下联、横批从右向左
  spread: 1.0,
  scale: 1.0,
  targetFound: false,
  mindFound: false,
  generalFound: false,
  revealProgress: 0,
  lastDetectTime: 0,
};

// DOM 引用
const $ = (id) => document.getElementById(id);
const arContainer = $('ar-container');
const startScreen = $('start-screen');
const hud = $('hud');
const statusPill = $('status-pill');
const statusText = $('status-text');
const coupletPreviewText = $('couplet-preview-text');
const categoryRow = $('category-row');
const spreadRange = $('spread-range');
const scaleRange = $('scale-range');
const btnOrder = $('btn-order');
const btnStyle = $('btn-style');
const btnDetectMode = $('btn-detect-mode');
const btnCustomToggle = $('btn-custom-toggle');
const customModal = $('custom-modal');
const targetModal = $('target-modal');
const toastEl = $('toast');

let mindarThree = null;
let demoRenderer = null;
let demoScene = null;
let demoCamera = null;
let demoFuPlane = null;
let demoRafId = null;

// AR 模式下维护两套挂载点：MindAR 3D 特征锚点 + 通用红底黑字跟踪锚点
let mindAssembly = null;
let generalAssembly = null;
let generalGroup = null;
let demoAssembly = null;
let fuDetector = new RedBlackFuDetector();
let clock = new THREE.Clock();

// 拖拽旋转（仅无摄像头预览模式使用）
let isDragging = false;
let lastPtr = { x: 0, y: 0 };
let demoRot = { x: 0.08, y: -0.18 };

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

function getFilteredCouplets() {
  if (state.category === '全部') return COUPLETS;
  return COUPLETS.filter((c) => c.category === state.category);
}

function getCurrentCouplet() {
  if (state.customCouplet) return state.customCouplet;
  const list = getFilteredCouplets();
  return list[state.coupletIndex % list.length];
}

function getCurrentStyle() {
  return PAPER_STYLES[state.styleIndex % PAPER_STYLES.length];
}

function getAllAssemblies() {
  return [mindAssembly, generalAssembly, demoAssembly].filter(Boolean);
}

function refreshCoupletDisplay() {
  const c = getCurrentCouplet();
  const style = getCurrentStyle();
  coupletPreviewText.textContent = `【${c.banner}】 ${c.upper} / ${c.lower}`;
  btnStyle.textContent = `纸张：${style.name}`;
  btnOrder.textContent = state.traditionalOrder ? '贴法：右为上联' : '贴法：左为上联';

  for (const asm of getAllAssemblies()) {
    asm.applyCouplet(c, style, state.traditionalOrder);
    asm.updateLayout({
      spread: state.spread,
      scale: state.scale,
      traditionalRightUpper: state.traditionalOrder,
    });
  }
}

function triggerRevealAnimation() {
  state.revealProgress = 0.01;
}

function animateAssembly(asm, dt) {
  if (!asm) return;

  if (state.revealProgress > 0 && state.revealProgress < 1) {
    const t = state.revealProgress;
    const c1 = 1.4;
    const c3 = c1 + 1;
    const ease = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);

    asm.upperStrip.group.scale.set(state.scale, Math.max(0.05, state.scale * ease), state.scale);
    asm.lowerStrip.group.scale.set(state.scale, Math.max(0.05, state.scale * ease), state.scale);
    asm.bannerGroup.scale.set(Math.max(0.05, state.scale * ease), state.scale, state.scale);
  } else {
    asm.upperStrip.group.scale.setScalar(state.scale);
    asm.lowerStrip.group.scale.setScalar(state.scale);
    asm.bannerGroup.scale.setScalar(state.scale);
  }

  // 金粉粒子缓缓上升微动
  const particles = asm.halo.particles;
  const posAttr = particles.geometry.getAttribute('position');
  const speeds = particles.userData.speeds;
  for (let i = 0; i < speeds.length; i++) {
    let y = posAttr.getY(i) + speeds[i] * dt * 0.35;
    if (y > 1.2) y = -1.1;
    posAttr.setY(i, y);
  }
  posAttr.needsUpdate = true;

  // 金框呼吸光效
  const pulse = 0.55 + 0.35 * Math.sin(clock.elapsedTime * 3.2);
  asm.halo.borderLine.material.opacity = pulse;
}

function updateAnimations(dt) {
  if (state.revealProgress > 0 && state.revealProgress < 1) {
    state.revealProgress = Math.min(1, state.revealProgress + dt * 2.4);
  }
  for (const asm of getAllAssemblies()) {
    animateAssembly(asm, dt);
  }
}

function setStatus(found, text) {
  state.targetFound = found;
  statusPill.classList.toggle('found', found);
  statusText.textContent = text;
}

/**
 * 将通用检测器得到的视频归一化坐标 (cx, cy, size) 投影到 Three.js 透视相机平面，
 * 自动处理视频画面在屏幕中 object-fit: cover 的裁剪偏移，让春联准确贴在红底黑字福字周围。
 */
function placeGeneralGroupFromDetection(det, video, camera) {
  if (!generalGroup || !video || !camera) return;

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cw = arContainer.clientWidth || window.innerWidth;
  const ch = arContainer.clientHeight || window.innerHeight;
  if (!vw || !vh || !cw || !ch) return;

  // 计算 video 在容器中的实际绘制区域（对应 MindAR 设定的 CSS 居中裁切）
  const videoAspect = vw / vh;
  const containerAspect = cw / ch;
  let dispW, dispH, offsetX, offsetY;
  if (videoAspect > containerAspect) {
    dispH = ch;
    dispW = ch * videoAspect;
    offsetX = (cw - dispW) / 2;
    offsetY = 0;
  } else {
    dispW = cw;
    dispH = cw / videoAspect;
    offsetX = 0;
    offsetY = (ch - dispH) / 2;
  }

  // 视频归一化点 -> 屏幕像素 -> NDC [-1, 1]
  const screenX = offsetX + det.cx * dispW;
  const screenY = offsetY + det.cy * dispH;
  const ndcX = (screenX / cw) * 2 - 1;
  const ndcY = -(screenY / ch) * 2 + 1;

  // 放在相机前方固定深度 Z，通过逆投影得到精确的世界坐标与宽度
  const zDepth = 1000;
  const fovRad = THREE.MathUtils.degToRad(camera.fov || 45);
  const visHeight = 2 * zDepth * Math.tan(fovRad / 2);
  const visWidth = visHeight * (camera.aspect || cw / ch);

  const worldX = (ndcX * visWidth) / 2;
  const worldY = (ndcY * visHeight) / 2;
  const fuScreenW = det.size * dispW;
  const worldFuSize = (fuScreenW / cw) * visWidth;

  generalGroup.position.set(worldX, worldY, -zDepth);
  generalGroup.rotation.set(0, 0, 0);
  generalGroup.scale.setScalar(Math.max(10, worldFuSize));
}

/**
 * 启动真实摄像头 AR 模式（双引擎融合：MindAR 示例图精准 3D + 通用红底黑字「福」实时识别）
 */
async function startARMode() {
  const startBtn = $('btn-start-ar');
  startBtn.disabled = true;
  startBtn.textContent = '正在启动摄像头与双引擎识别...';

  try {
    state.mode = 'ar';
    state.mindFound = false;
    state.generalFound = false;
    fuDetector.reset();
    arContainer.innerHTML = '';

    mindarThree = new MindARThree({
      container: arContainer,
      imageTargetSrc: './assets/fu-target.mind',
      uiScanning: 'no',
      uiLoading: 'no',
      filterMinCF: 0.0005,
      filterBeta: 0.002,
      missTolerance: 8,
      warmupTolerance: 3,
    });

    const { renderer, scene, camera } = mindarThree;
    renderer.outputEncoding = THREE.sRGBEncoding;
    scene.add(new THREE.AmbientLight(0xffffff, 1.0));

    // 引擎 1：MindAR 3D 特征锚点（识别示例图，具备完整 6DoF 倾斜透视）
    const anchor = mindarThree.addAnchor(0);
    mindAssembly = createCoupletAssembly();
    anchor.group.add(mindAssembly.root);

    // 引擎 2：通用红底黑字「福」字实时锚点（可识别任意红纸黑字正/倒福）
    generalGroup = new THREE.Group();
    generalGroup.visible = false;
    generalAssembly = createCoupletAssembly();
    generalGroup.add(generalAssembly.root);
    scene.add(generalGroup);

    refreshCoupletDisplay();

    anchor.onTargetFound = () => {
      state.mindFound = true;
      state.generalFound = false;
      if (generalGroup) generalGroup.visible = false;
      setStatus(true, '精准 3D 识别到示例「福」字 · 春联已贴合');
      triggerRevealAnimation();
    };
    anchor.onTargetLost = () => {
      state.mindFound = false;
      if (!state.generalFound) {
        setStatus(false, '请对准任意红底黑字「福」字（正/倒均可）');
      }
    };

    await mindarThree.start();

    startScreen.classList.add('hidden');
    hud.classList.remove('hidden');
    setStatus(false, '请对准任意红底黑字「福」字（正/倒均可）');
    clock = new THREE.Clock();
    state.lastDetectTime = 0;

    renderer.setAnimationLoop((now) => {
      const dt = Math.min(clock.getDelta(), 0.05);

      // 当 MindAR 未命中示例图时，启用红底黑字通用识别（约 12 FPS，兼顾流畅与省电）
      if (!state.mindFound && now - state.lastDetectTime >= 80) {
        state.lastDetectTime = now;
        const video = arContainer.querySelector('video');
        if (video && video.readyState >= 2) {
          const det = fuDetector.detect(video);
          if (det) {
            const wasFound = state.generalFound;
            state.generalFound = true;
            generalGroup.visible = true;
            placeGeneralGroupFromDetection(det, video, camera);
            if (!wasFound) {
              triggerRevealAnimation();
            }
            const tag = det.inverted ? '倒福（福到了！）' : '红底黑字「福」字';
            setStatus(true, `已识别${tag} · 匹配度 ${Math.round(det.score * 100)}%`);
          } else {
            if (state.generalFound) {
              state.generalFound = false;
              generalGroup.visible = false;
              setStatus(false, '请对准任意红底黑字「福」字（正/倒均可）');
            }
          }
        }
      }

      updateAnimations(dt);
      renderer.render(scene, camera);
    });
  } catch (err) {
    console.error('AR 启动失败:', err);
    startBtn.disabled = false;
    startBtn.textContent = '开启 AR 摄像头扫描';
    state.mode = 'idle';
    let reason = err?.message || String(err);
    if (/NotAllowedError|Permission/i.test(reason)) {
      reason = '摄像头权限被拒绝，请在浏览器地址栏允许使用摄像头，或使用下方「3D 模拟演示模式」。';
    } else if (/NotFoundError|DevicesNotFound/i.test(reason)) {
      reason = '未检测到可用摄像头，可直接点击「无摄像头 3D 模拟演示」体验完整效果。';
    } else if (!window.isSecureContext) {
      reason = '浏览器要求 HTTPS 或 localhost 才能打开摄像头，请通过 HTTPS 链接访问。';
    }
    showToast(reason);
  }
}

/**
 * 无摄像头 3D 模拟演示模式
 */
function startDemoMode() {
  state.mode = 'demo';
  arContainer.innerHTML = '';

  const w = arContainer.clientWidth || window.innerWidth;
  const h = arContainer.clientHeight || window.innerHeight;

  demoRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  demoRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  demoRenderer.setSize(w, h);
  demoRenderer.outputEncoding = THREE.sRGBEncoding;
  demoRenderer.setClearColor(0x1f1412, 1);
  arContainer.appendChild(demoRenderer.domElement);

  demoScene = new THREE.Scene();
  demoCamera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
  const updateDemoCameraPos = (vw, vh) => {
    const aspect = vw / Math.max(vh, 1);
    // 竖屏手机时拉远相机，保证左右春联与横批完整落入画面
    const zDist = aspect < 1 ? Math.min(7.8, 4.3 / Math.max(aspect, 0.45)) : 4.35;
    demoCamera.position.set(0, -0.35, zDist);
    demoCamera.lookAt(0, -0.25, 0);
  };
  updateDemoCameraPos(w, h);

  demoScene.add(new THREE.AmbientLight(0xffffff, 1.0));

  const stageGroup = new THREE.Group();
  demoScene.add(stageGroup);

  const doorGeo = new THREE.PlaneGeometry(7.2, 5.6);
  const doorMat = new THREE.MeshBasicMaterial({ color: 0x241411 });
  const doorMesh = new THREE.Mesh(doorGeo, doorMat);
  doorMesh.position.set(0, 0, -0.05);
  stageGroup.add(doorMesh);

  const texLoader = new THREE.TextureLoader();
  const fuTex = texLoader.load('./assets/fu-target.png');
  fuTex.encoding = THREE.sRGBEncoding;
  demoFuPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.0, 1.0),
    new THREE.MeshBasicMaterial({ map: fuTex })
  );
  stageGroup.add(demoFuPlane);

  demoAssembly = createCoupletAssembly();
  stageGroup.add(demoAssembly.root);
  refreshCoupletDisplay();
  triggerRevealAnimation();

  const domEl = demoRenderer.domElement;
  domEl.style.cursor = 'grab';
  domEl.addEventListener('pointerdown', (e) => {
    isDragging = true;
    lastPtr = { x: e.clientX, y: e.clientY };
    domEl.style.cursor = 'grabbing';
  });
  window.addEventListener('pointermove', (e) => {
    if (!isDragging || state.mode !== 'demo') return;
    demoRot.y += (e.clientX - lastPtr.x) * 0.008;
    demoRot.x += (e.clientY - lastPtr.y) * 0.006;
    demoRot.x = Math.max(-0.6, Math.min(0.6, demoRot.x));
    demoRot.y = Math.max(-0.95, Math.min(0.95, demoRot.y));
    lastPtr = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', () => {
    isDragging = false;
    if (demoRenderer) demoRenderer.domElement.style.cursor = 'grab';
  });

  window.addEventListener('resize', () => {
    if (!demoRenderer || !demoCamera) return;
    const nw = arContainer.clientWidth || window.innerWidth;
    const nh = arContainer.clientHeight || window.innerHeight;
    demoCamera.aspect = nw / nh;
    demoCamera.updateProjectionMatrix();
    updateDemoCameraPos(nw, nh);
    demoRenderer.setSize(nw, nh);
  });

  startScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  setStatus(true, '3D 模拟演示模式（拖拽画面可旋转查看立体透视）');
  clock = new THREE.Clock();

  const animate = () => {
    demoRafId = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    stageGroup.rotation.x += (demoRot.x - stageGroup.rotation.x) * 0.12;
    stageGroup.rotation.y += (demoRot.y - stageGroup.rotation.y) * 0.12;
    updateAnimations(dt);
    demoRenderer.render(demoScene, demoCamera);
  };
  animate();
}

/**
 * 拍照保存（把视频流 + WebGL 3D 春联合成为一张 PNG 下载）
 */
function capturePhoto() {
  const outCanvas = document.createElement('canvas');
  const w = arContainer.clientWidth || window.innerWidth;
  const h = arContainer.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  outCanvas.width = Math.floor(w * dpr);
  outCanvas.height = Math.floor(h * dpr);
  const ctx = outCanvas.getContext('2d');

  if (state.mode === 'ar' && mindarThree) {
    const video = arContainer.querySelector('video');
    const glCanvas = mindarThree.renderer.domElement;

    mindarThree.renderer.render(mindarThree.scene, mindarThree.camera);

    if (video && video.videoWidth > 0) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const scale = Math.max(outCanvas.width / vw, outCanvas.height / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      ctx.drawImage(video, (outCanvas.width - dw) / 2, (outCanvas.height - dh) / 2, dw, dh);
    }
    ctx.drawImage(glCanvas, 0, 0, outCanvas.width, outCanvas.height);
  } else if (state.mode === 'demo' && demoRenderer) {
    demoRenderer.render(demoScene, demoCamera);
    ctx.drawImage(demoRenderer.domElement, 0, 0, outCanvas.width, outCanvas.height);
  }

  const c = getCurrentCouplet();
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(20, outCanvas.height - 76, 460, 56);
  ctx.fillStyle = '#ffe599';
  ctx.font = `600 ${Math.round(24 * (dpr / 1.5))}px sans-serif`;
  ctx.fillText(`AR 智能春联 · ${c.banner}`, 36, outCanvas.height - 40);

  const link = document.createElement('a');
  link.download = `AR春联-${c.banner}-${Date.now()}.png`;
  link.href = outCanvas.toDataURL('image/png');
  link.click();
  showToast('已保存 AR 合影图片');
}

function initUI() {
  categoryRow.innerHTML = '';
  CATEGORIES.forEach((cat) => {
    const btn = document.createElement('button');
    btn.className = 'chip' + (cat === state.category ? ' active' : '');
    btn.textContent = cat;
    btn.addEventListener('click', () => {
      state.category = cat;
      state.coupletIndex = 0;
      state.customCouplet = null;
      categoryRow.querySelectorAll('.chip').forEach((el) => el.classList.toggle('active', el === btn));
      refreshCoupletDisplay();
      triggerRevealAnimation();
    });
    categoryRow.appendChild(btn);
  });

  $('btn-start-ar').addEventListener('click', startARMode);
  $('btn-start-demo').addEventListener('click', startDemoMode);

  $('btn-prev').addEventListener('click', () => {
    state.customCouplet = null;
    const list = getFilteredCouplets();
    state.coupletIndex = (state.coupletIndex - 1 + list.length) % list.length;
    refreshCoupletDisplay();
    triggerRevealAnimation();
  });

  $('btn-next').addEventListener('click', () => {
    state.customCouplet = null;
    const list = getFilteredCouplets();
    state.coupletIndex = (state.coupletIndex + 1) % list.length;
    refreshCoupletDisplay();
    triggerRevealAnimation();
  });

  $('btn-random').addEventListener('click', () => {
    state.customCouplet = null;
    const list = getFilteredCouplets();
    let next = Math.floor(Math.random() * list.length);
    if (list.length > 1 && next === state.coupletIndex) next = (next + 1) % list.length;
    state.coupletIndex = next;
    refreshCoupletDisplay();
    triggerRevealAnimation();
    showToast(`已切换：${getCurrentCouplet().banner}`);
  });

  btnStyle.addEventListener('click', () => {
    state.styleIndex = (state.styleIndex + 1) % PAPER_STYLES.length;
    refreshCoupletDisplay();
  });

  btnOrder.addEventListener('click', () => {
    state.traditionalOrder = !state.traditionalOrder;
    refreshCoupletDisplay();
    showToast(state.traditionalOrder ? '已切换：传统右为上联（横批右→左）' : '已切换：现代左为上联（横批左→右）');
  });

  btnDetectMode.addEventListener('click', () => {
    fuDetector.looseRedBlackOnly = !fuDetector.looseRedBlackOnly;
    fuDetector.reset();
    btnDetectMode.textContent = fuDetector.looseRedBlackOnly ? '识别：红底黑字' : '识别：福字精准';
    showToast(
      fuDetector.looseRedBlackOnly
        ? '已切换：红底黑字宽松模式（兼容狂草/任意手写福）'
        : '已切换：福字精准模式（自动过滤春/喜/财等干扰字）'
    );
  });

  spreadRange.addEventListener('input', () => {
    state.spread = parseFloat(spreadRange.value);
    for (const asm of getAllAssemblies()) {
      asm.updateLayout({
        spread: state.spread,
        scale: state.scale,
        traditionalRightUpper: state.traditionalOrder,
      });
    }
  });

  scaleRange.addEventListener('input', () => {
    state.scale = parseFloat(scaleRange.value);
    for (const asm of getAllAssemblies()) {
      asm.updateLayout({
        spread: state.spread,
        scale: state.scale,
        traditionalRightUpper: state.traditionalOrder,
      });
    }
  });

  $('btn-capture').addEventListener('click', capturePhoto);

  btnCustomToggle.addEventListener('click', () => {
    const c = getCurrentCouplet();
    $('input-upper').value = c.upper;
    $('input-lower').value = c.lower;
    $('input-banner').value = c.banner;
    customModal.classList.remove('hidden');
  });
  $('btn-custom-cancel').addEventListener('click', () => customModal.classList.add('hidden'));
  $('btn-custom-apply').addEventListener('click', () => {
    const upper = $('input-upper').value.trim();
    const lower = $('input-lower').value.trim();
    const banner = $('input-banner').value.trim();
    if (!upper || !lower || !banner) {
      showToast('请把上联、下联、横批都填写完整');
      return;
    }
    state.customCouplet = { id: 'custom', category: '自定义', upper, lower, banner };
    customModal.classList.add('hidden');
    refreshCoupletDisplay();
    triggerRevealAnimation();
    showToast('已应用自定义春联');
  });

  $('btn-show-target').addEventListener('click', () => targetModal.classList.remove('hidden'));
  $('btn-show-target-hud').addEventListener('click', () => targetModal.classList.remove('hidden'));
  $('btn-target-close').addEventListener('click', () => targetModal.classList.add('hidden'));

  $('btn-back').addEventListener('click', () => {
    window.location.reload();
  });
}

initUI();

if (new URLSearchParams(window.location.search).get('demo') === '1') {
  startDemoMode();
}
