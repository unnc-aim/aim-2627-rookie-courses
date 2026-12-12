# AIMROBOTICS 3D 导航游乐场（第0课配套）

本目录完整内置了第0课配套的 **3D 物理世界 + RViz2 机器人大脑视角** 双屏交互导航游乐场（覆盖 EP.01 TF2 坐标树至 EP.07 行为树脱困恢复全栈 7 幕）。

## 快速启动（任选其一，免安装依赖即可运行）

### 方式一：Python 零依赖启动（Ubuntu / macOS / Windows 通用）

```bash
cd Computing/Navigation/Lesson-0/Playground
python3 -m http.server 8765
```

浏览器打开 `http://127.0.0.1:8765/` 即可直接运行（联网状态下自动从 jsDelivr 加载 Three.js 依赖）。

### 方式二：Node.js 一键启动（支持本地离线模式）

```bash
cd Computing/Navigation/Lesson-0/Playground
node server.js
```

Windows 也可直接双击 `双击启动3D游乐场.bat`。若需在**无外网教室完全离线运行**，只需提前执行一次：

```bash
npm install
npm start
```

安装完成后，`server.js` 会自动检测本地 `node_modules` 并切换为 100% 离线加载。

## 常用交互提示

- **视角控制**：右键拖拽旋转 3D 视角，滚轮缩放，左键点击地板可按章节画墙 / 涂 `155` 高代价区 / 空投动态障碍。
- **双屏对照**：右上角 `◫ 双地图: 开/关` 一键切换「左 3D 现实 + 右 RViz2 导航图」或单屏 3D。
- **底盘外观与音效**：右上角 `⚙` 可切换「战车底盘模式 / 角色跑步模式」与音量控制。
- **导出课件视频**：每章底部 `🎬 录成视频` 可自动演完剧情并导出 `1280×720` `.webm` 音画同步视频。

[返回第0课首页](../README.md) · [返回导航组学习路线](../../README.md)
