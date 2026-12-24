# Navigation2 全景导论——机器人自主导航闭环

面向已经完成 [Python](../../01-Python/README.md)、[Linux](../../02-Linux/README.md)、[C++](../../03-Cpp/README.md) 与 [ROS 2 Jazzy 入门](../../04-ROS2/README.md) 的导航组新成员。建议课时：120 分钟（含互动实验与 5 分钟中场休息）。

在正式深入坐标变换矩阵、概率滤波与运动控制推导之前，本课通过 **「左屏 3D 现实物理世界 + 右屏 RViz2 机器人大脑视角」双屏交互游乐场**，带你亲手跑通 ROS 2 Navigation2（Nav2）全栈 7 大核心模块的数据流、数学直觉与实车高频故障排查。

> **系统环境约定**：Ubuntu 24.04 + ROS 2 Jazzy（与 `04-ROS2` 保持一致）。

## 课程材料

- [完整讲义 Markdown](Lecture.md)
- [3D 导航游乐场（内置完整 3D 模型与音效）](Playground/README.md)

讲义完整收录 7 大模块的原理拆解、双屏交互实验步骤、核心公式与工程排坑速查。

## 配套交互实验平台

- **3D 导航游乐场（已完整内置于本课目录）**：见 [`Playground/`](Playground/README.md)（已内置离线 Three.js 运行库、全部 3D 模型与 40 条音效，免 `npm install` 免外网，双击 `双击启动3D游乐场.bat` 或运行 `python3 server.py` / `node server.js` 即可运行）

## 课前 ROS 2 Jazzy 环境准备（选配，供后续实机/仿真使用）

课堂交互环节只需浏览器即可参与；如需在 Ubuntu 24.04 下进行 Nav2 与 SLAM Toolbox 实操，可提前安装：

```bash
sudo apt update
sudo apt install ros-jazzy-navigation2 ros-jazzy-nav2-bringup ros-jazzy-slam-toolbox ros-jazzy-tf2-tools
```

## 学习顺序与大纲映射

| 小节 | 游乐场章节 | 主题内容 | 对应导航组路线模块 | 建议时长 |
| --- | --- | --- | --- | --- |
| 0.1 | 总览 | 自主导航四问与 ROS 2 Nav2 通信拓扑 | 第一阶段：Navigation2 导航栈 | 5 min |
| 0.2 | EP.01 | TF2 坐标树、REP-105 规范与外参标定 | C1 坐标系统与变换 | 15 min |
| 0.3 | EP.02 | 占据栅格 SLAM 建图与 AMCL 粒子滤波定位 | C2 概率论基础、D1 定位与建图 | 22 min |
| 0.4 | EP.03 & EP.04 | 分层代价地图、膨胀势能场与战术代价区 | D2 路径规划、E13 战术路径规划 | 13 min |
| 0.5 | EP.05 | 全局路径规划五代演进（1959–2008） | C3 图论基础、D21 全局路径规划 | 24 min |
| 0.6 | EP.06 | 有限视距感知、DWA 局部规划与底盘运动学 | D22 局部路径规划、D31 运动学建模 | 12 min |
| 0.7 | EP.07 | 行为树（Behavior Tree）调度与容错脱困恢复 | E2 自主决策（行为树 / 状态机） | 10 min |
| 0.8 | 工程实战 | 实车排坑 Top 6、`nav2_params.yaml` 导读与作业 | E3 性能优化、专业考核项目准备 | 14 min |

[3D 导航游乐场](Playground/README.md) · [下一门课：行为树决策](../07-BehaviorTree/README.md) · [返回导航组学习路线](../README.md) · [返回 Computing 方向](../../README.md)
