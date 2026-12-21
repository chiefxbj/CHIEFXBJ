# AR 识别福字自动搭配春联（WebAR 作业版）

基于 **MindAR.js + Three.js + HTML5 Canvas** 实现的纯前端 WebAR 项目：打开摄像头扫描「福」字图片后，自动在三维空间中按透视关系贴合渲染上联、下联与横批。

## 快速运行（两种方式）

1. **双击启动**：直接双击 `D:\AR\启动演示.bat`，会自动启动本地服务并打开浏览器访问 `http://localhost:8080`。
2. **命令行启动**：
   ```powershell
   cd D:\AR
   node server.js
   ```
   然后用浏览器打开 `http://localhost:8080`。

> **提示**：浏览器出于安全限制，必须在 `http://localhost:8080` 或 `HTTPS` 环境下才能调用摄像头，不能直接双击 `index.html`。

## 演示步骤

1. 准备识别目标：打印 `assets/fu-target.png`，或者直接把 `assets/fu-target.png` 发到手机/另一台电脑全屏显示。
2. 在页面点击 **「开启 AR 摄像头扫描」**，允许摄像头权限。
3. 将摄像头对准「福」字，识别成功后自动以卷轴展开动画贴出 3D 春联、横批与飘浮金粉特效。
4. 如果电脑没有摄像头，可直接点击 **「无摄像头 3D 模拟演示」**，拖拽画面即可自由旋转查看 3D 立体春联效果，方便截图写作业报告。

## 已实现功能

- **实时 AR 图像识别与 3D 透视贴合**：内置已编译好的 `assets/fu-target.mind` 特征文件（完全离线本地运行，无需外网 CDN）。
- **精选春联库**：内置 16 副春联，按「传统喜庆 / 学业顺利 / 趣味现代 / 招财纳福」分类，支持上一副、下一副、随机换联。
- **动态 Canvas 书法贴图**：实时渲染洒金红宣纸、双层烫金边框、行楷/楷体文字与 3D 挂轴。
- **自定义题字**：可手动输入任意上联、下联与横批，实时更新 3D 贴图。
- **贴法与样式调节**：
  - 3 种纸张配色（红底金字 / 红底黑字 / 洒金宣纸）
  - 一键切换贴法（传统右为上联 + 横批右→左 / 现代左为上联 + 横批左→右）
  - 间距与大小实时滑块调节
- **拍照保存**：一键将摄像头实景与 3D AR 春联合成为 PNG 图片下载。

## 目录结构

```text
D:\AR
├── index.html                  # 主页面与交互界面
├── server.js                   # 本地静态服务器
├── 启动演示.bat                 # Windows 一键启动脚本
├── assets/
│   ├── fu-target.png           # 演示用高纹理「福」字目标图
│   └── fu-target.mind          # 已离线编译的 MindAR 特征文件
├── js/
│   ├── app.js                  # AR 启动、无摄像头演示、交互与拍照合成
│   ├── couplets.js             # 春联词库与纸张样式配置
│   └── couplet-renderer.js     # Canvas 动态春联贴图与 Three.js 3D 组件
├── vendor/                     # 本地离线版 Three.js 与 MindAR 运行时
└── scripts/
    ├── generate_fu_target.py   # 重新生成福字图脚本
    └── compile_target.mjs      # 重新编译 .mind 特征文件脚本
```

## 如需更换自己的福字图

将新图片替换 `assets/fu-target.png`，然后在 `D:\AR` 目录执行：

```powershell
node scripts/compile_target.mjs
```

即可自动重新生成 `assets/fu-target.mind`。
