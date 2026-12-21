/**
 * 离线将 assets/fu-target.png 编译为 MindAR 所需的 assets/fu-target.mind
 * 无需 node-canvas 原生编译：用 Python PIL 解码成原始 RGBA 字节，再调用 MindAR CompilerBase。
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { CompilerBase } from '../node_modules/mind-ar/src/image-target/compiler-base.js';
import { buildTrackingImageList } from '../node_modules/mind-ar/src/image-target/image-list.js';
import { extractTrackingFeatures } from '../node_modules/mind-ar/src/image-target/tracker/extract-utils.js';
import '../node_modules/mind-ar/src/image-target/detector/kernels/cpu/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const IMG_PATH = path.join(ROOT, 'assets', 'fu-target.png');
const OUT_PATH = path.join(ROOT, 'assets', 'fu-target.mind');

function loadImageRGBA(imagePath, maxSize = 640) {
  const pyCode = `
import sys, json, base64
from PIL import Image
img = Image.open(sys.argv[1]).convert('RGBA')
max_sz = int(sys.argv[2])
if max(img.size) > max_sz:
    img.thumbnail((max_sz, max_sz), Image.LANCZOS)
w, h = img.size
raw = base64.b64encode(img.tobytes()).decode('ascii')
print(json.dumps({'width': w, 'height': h, 'rgba_b64': raw}))
`;
  const stdout = execFileSync('python', ['-c', pyCode, imagePath, String(maxSize)], {
    maxBuffer: 50 * 1024 * 1024,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(stdout);
  const bytes = Uint8Array.from(Buffer.from(parsed.rgba_b64, 'base64'));
  return { width: parsed.width, height: parsed.height, data: bytes };
}

class PureJsCompiler extends CompilerBase {
  createProcessCanvas(img) {
    return {
      getContext() {
        return {
          drawImage() {},
          getImageData() {
            return { data: img.data, width: img.width, height: img.height };
          },
        };
      },
    };
  }

  compileTrack({ progressCallback, targetImages, basePercent }) {
    return new Promise((resolve) => {
      const percentPerImage = (100 - basePercent) / targetImages.length;
      let percent = 0;
      const list = [];
      for (let i = 0; i < targetImages.length; i++) {
        const targetImage = targetImages[i];
        const imageList = buildTrackingImageList(targetImage);
        const percentPerAction = percentPerImage / imageList.length;
        const trackingData = extractTrackingFeatures(imageList, () => {
          percent += percentPerAction;
          progressCallback(basePercent + percent);
        });
        list.push(trackingData);
      }
      resolve(list);
    });
  }
}

async function main() {
  console.log('读取福字识别图:', IMG_PATH);
  const img = loadImageRGBA(IMG_PATH, 640);
  console.log(`图片尺寸: ${img.width}x${img.height}`);

  const compiler = new PureJsCompiler();
  await compiler.compileImageTargets([img], (progress) => {
    process.stdout.write(`\r编译进度: ${progress.toFixed(1)}%`);
  });
  console.log('\n导出特征文件...');
  const buffer = compiler.exportData();
  fs.writeFileSync(OUT_PATH, Buffer.from(buffer));
  console.log(`成功生成: ${OUT_PATH} (${(buffer.byteLength / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error('编译失败:', err);
  process.exit(1);
});
