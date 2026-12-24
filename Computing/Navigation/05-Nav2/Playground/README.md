# AIMROBOTICS 3D 导航游乐场（Nav2 全景导论配套）

本目录完整内置了本课配套的 **3D 物理世界 + RViz2 机器人大脑视角** 双屏交互导航游乐场（已内置 Three.js / VRM 运行库、全部 3D 骨骼模型与 40 条音效，**拷到任意电脑免 `npm install`、免外网 100% 离线即开即玩**）。

## 快速启动（任选其一，100% 离线免安装）

### 方式一：Windows 一键双击（自动适配 Node.js 或 Python）

直接双击本目录里的 `双击启动3D游乐场.bat`（无需 Node.js，只要电脑装了 Node.js 或 Python 任一环境即可自动启动并弹出浏览器）。

### 方式二：Python 命令行启动（Ubuntu / macOS / Windows 通用）

```bash
cd Computing/Navigation/05-Nav2/Playground
python3 -m http.server 8765
```

浏览器打开 `http://127.0.0.1:8765/` 即可离线运行。

### 方式三：Node.js 命令行启动

```bash
cd Computing/Navigation/05-Nav2/Playground
node server.js
```

*(提示：由于浏览器安全策略禁止 `file://` 协议加载 ES Module 与 3D 模型，请勿直接双击 `index.html`，务必使用上述本地 HTTP 服务启动。)*

## 常用交互提示

- **视角控制**：右键拖拽旋转 3D 视角，滚轮缩放，左键点击地板可按章节画墙 / 涂 `155` 高代价区 / 空投动态障碍。
- **双屏对照**：右上角 `◫ 双地图: 开/关` 一键切换「左 3D 现实 + 右 RViz2 导航图」或单屏 3D。
- **底盘外观与音效**：右上角 `⚙` 可切换「战车底盘模式 / 角色跑步模式」与音量控制。
- **导出课件视频**：每章底部 `🎬 录成视频` 可自动演完剧情并导出 `1280×720` `.webm` 音画同步视频。

[返回课程首页](../README.md) · [返回导航组学习路线](../../README.md)
