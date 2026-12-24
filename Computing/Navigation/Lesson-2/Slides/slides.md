---
theme: academic
colorSchema: light
layout: cover
title: PolarBear ROS 2 与 C++ 机制
info: |
  PolarBear 项目中的 C++、行为树运行时、Blackboard、插件与 ROS 数据流。
coverAuthor: ''
coverDate: ''
themeConfig:
  paginationX: r
  paginationY: t
  paginationPagesDisabled: [1, 63]
mdc: true
lineNumbers: true
drawings:
  persist: false
---

# PolarBear ROS 2 与 C++ 机制

## 从行为树运行时到节点、插件与数据流

<div class="mt-10 text-sm opacity-65">
pb2025_sentry_behavior · BehaviorTree.CPP 4.6.2 · ROS 2 Humble
</div>

---
layout: default
---

# 代码地图

<div class="grid grid-cols-[1fr_1.25fr] gap-14 mt-8">

<div>

```text
src/
  pb2025_sentry_behavior_server.cpp

plugins/condition/
  is_status_ok.cpp

include/pb2025_sentry_behavior/
  custom_types.hpp

behavior_trees/
  rmul_2025.xml

params/
  sentry_behavior.yaml
```

</div>

<div class="text-xl leading-10 pt-3">

<div v-click><b>Server</b> 接收 ROS 消息</div>
<div v-click><b>Blackboard</b> 保存最新数据</div>
<div v-click><b>C++ 节点</b> 完成一次判断</div>
<div v-click><b>XML</b> 决定失败后走哪条分支</div>

</div>
</div>

---
layout: default
---

# 行为树与决策树

<div class="grid grid-cols-2 gap-16 mt-12">

<div>

## 决策树

- 输入一组特征
- 沿分支运行一次
- 输出分类或数值

<div class="mt-10 text-center text-5xl font-serif opacity-45">一次推断</div>

</div>

<div>

## 行为树

- 根节点周期性收到 tick
- 每个节点报告当前状态
- 环境变化后可以切换行为

<div class="mt-10 text-center text-5xl font-serif text-pb-accent">持续响应</div>

</div>
</div>

---
layout: default
---

# Tick

<div class="grid grid-cols-[0.7fr_1.3fr] gap-14 mt-8 items-center">

<div class="text-center">
  <div class="text-8xl font-serif text-pb-accent">5 Hz</div>
  <div class="mt-3 text-xl opacity-65">约每 200 ms 一次</div>
</div>

<div class="tick-list">
  <div v-click><b>第 1 次</b><span>比赛未开始，停车</span></div>
  <div v-click><b>第 2 次</b><span>仍未开始，继续停车</span></div>
  <div v-click><b>第 3 次</b><span>比赛开始，发布巡逻目标</span></div>
  <div v-click><b>第 4 次</b><span>HP 降低，改去补给区</span></div>
</div>

</div>

<div class="source-note">配置位置：params/sentry_behavior.yaml</div>

---
layout: default
---

# 节点状态

<div class="grid grid-cols-2 gap-x-16 gap-y-8 mt-10">
  <div class="state-row idle">
    <span>IDLE</span><p>还没开始，或已经复位</p>
  </div>
  <div v-click class="state-row running">
    <span>RUNNING</span><p>还没做完，下次继续</p>
  </div>
  <div v-click class="state-row success">
    <span>SUCCESS</span><p>当前目标已经满足</p>
  </div>
  <div v-click class="state-row failure">
    <span>FAILURE</span><p>当前方案不成立</p>
  </div>
  <div v-click class="state-row skipped col-span-2 max-w-[48%]">
    <span>SKIPPED</span><p>本次按规则跳过</p>
  </div>
</div>

---
layout: default
---

# 状态转换与 halt

<div class="grid grid-cols-[1.15fr_0.85fr] gap-14 mt-8 items-center">

<div>

```mermaid
flowchart LR
  A[IDLE] -->|tick| B{本次完成?}
  B -->|是| C[SUCCESS 或 FAILURE]
  B -->|否| D[RUNNING]
  D -->|下一次 tick| B
  D -->|halt| A
```

<div class="mt-3 text-center text-sm opacity-60">终态在下一次执行前由父节点或框架复位为 IDLE</div>

</div>

<div class="text-xl leading-9">
  <p v-click><b>Condition</b> 通常一次 tick 就返回 SUCCESS 或 FAILURE</p>
  <p v-click class="mt-5"><b>长时任务</b> 可以连续返回 RUNNING</p>
  <p v-click class="mt-5"><b>halt</b> 用于中止运行中的孩子，并清理导航、定时器或速度指令</p>
</div>

</div>

---
layout: default
---

# Sequence

<div class="mt-5 text-xl opacity-70">按顺序完成一张清单</div>

```mermaid
flowchart LR
  A[检查比赛状态] --> B[开启小陀螺] --> C[检查机器人状态] --> D[发布正常目标]
```

<div class="grid grid-cols-3 gap-10 mt-8 status-logic">
  <div v-click><b class="text-pb-success">SUCCESS</b><span>继续下一个孩子</span></div>
  <div v-click><b class="text-pb-danger">FAILURE</b><span>立即停止并失败</span></div>
  <div v-click><b class="text-pb-running">RUNNING</b><span>先等待，下次继续</span></div>
</div>

<div v-click class="mt-10 text-center text-2xl font-serif">Sequence 害怕失败</div>

---
layout: default
---

# Fallback

<div class="mt-5 text-xl opacity-70">当前方案失败时，尝试下一个方案</div>

```mermaid
flowchart LR
  A{状态正常?} -->|SUCCESS| B[结束选择]
  A -->|FAILURE| C{已经在补给区?}
  C -->|FAILURE| D[发布补给目标]
```

<div class="grid grid-cols-3 gap-10 mt-8 status-logic">
  <div v-click><b class="text-pb-success">SUCCESS</b><span>找到方案，立即成功</span></div>
  <div v-click><b class="text-pb-danger">FAILURE</b><span>尝试下一个孩子</span></div>
  <div v-click><b class="text-pb-running">RUNNING</b><span>先等待，下次继续</span></div>
</div>

<div v-click class="mt-10 text-center text-2xl font-serif">Fallback 寻找成功</div>

---
layout: default
---

# ReactiveSequence

<div class="grid grid-cols-[1.25fr_0.75fr] gap-16 mt-9">

<div>

```text
每一个新 tick

① 重新检查比赛状态
② 重新发布小陀螺指令
③ 重新检查机器人状态
④ 继续或切换后续行为
```

</div>

<div class="pt-3">
  <div v-click class="text-6xl font-serif text-pb-accent">前面</div>
  <div v-click class="mt-2 text-2xl">通常代表更高优先级</div>
  <div v-click class="mt-10 leading-8 opacity-70">前置条件变化时，后面的运行中动作可能被 halt</div>
</div>
</div>

---
layout: default
---

# 状态传播练习

<div class="grid grid-cols-[1fr_0.9fr] gap-16 mt-7">

<div>

```text
Fallback
├── IsStatusOK       = FAILURE
└── PubNav2Goal      = SUCCESS
```

<div v-click class="mt-10 text-2xl">Fallback 最终返回什么？</div>

</div>

<div v-click class="answer-block">
  <div class="text-5xl font-serif text-pb-success">SUCCESS</div>
  <p class="mt-4">第一个方案失败后，第二个方案成功</p>
</div>
</div>

---
layout: section
---

# ROS 数据怎样供行为树使用

先看数据路径，再看少量代码

---
layout: default
---

# 一条数据经过四个位置

```mermaid
flowchart LR
  A[ROS Topic<br/>robot_status] --> B[Server<br/>接收消息]
  B --> C[(Blackboard<br/>保存最新值)]
  C --> D[IsStatusOK<br/>读取并判断]
```

<div class="mt-10 grid grid-cols-2 gap-x-16 gap-y-5 text-lg">
  <div v-click><b>Topic</b> 传递机器人状态</div>
  <div v-click><b>Server</b> 接收新消息</div>
  <div v-click><b>Blackboard</b> 保存最新数据</div>
  <div v-click><b>行为树节点</b> 在 tick 时读取</div>
</div>

---
layout: default
---

# Server 只做两件相关的事

<div class="grid grid-cols-2 gap-16 mt-12">

<div>

## 启动时

```cpp
subscribe<RobotStatus>(...);
```

<p class="mt-6 text-xl opacity-70">建立 ROS 订阅</p>

</div>

<div>

## 消息到达时

```cpp
globalBlackboard()->set(...);
```

<p class="mt-6 text-xl opacity-70">更新 Blackboard</p>

</div>
</div>

<div class="mt-12 text-center text-2xl font-serif">接收并保存，不在这里判断 HP</div>

<div class="source-note">文件：src/pb2025_sentry_behavior_server.cpp</div>

---
layout: default
---

# 一次具体的订阅

```cpp
subscribe<pb_rm_interfaces::msg::RobotStatus>(
  "referee/robot_status",
  "referee_robotStatus");
```

<div class="mt-10 code-explain">
  <div v-click><code>RobotStatus</code><span>这条消息里保存什么数据</span></div>
  <div v-click><code>referee/robot_status</code><span>从哪个 ROS Topic 接收</span></div>
  <div v-click><code>referee_robotStatus</code><span>写入 Blackboard 时使用的键</span></div>
</div>

<div class="mt-8 text-lg opacity-65">Topic 名与 Blackboard 键名是两套名字</div>

<div class="source-note">文件：src/pb2025_sentry_behavior_server.cpp</div>

---
layout: default
---

# 回调的核心是更新最新值

<div class="mt-7 text-xl opacity-70">ROS 收到消息后调用回调函数</div>

```cpp
[this, bb_key](const typename T::SharedPtr msg) {
  globalBlackboard()->set(bb_key, *msg);
}
```

<div class="mt-10 numbered-flow">
  <div v-click><b>1</b><span><code>msg</code> 是刚收到的消息</span></div>
  <div v-click><b>2</b><span><code>bb_key</code> 指定保存位置</span></div>
  <div v-click><b>3</b><span><code>set</code> 用新消息更新 Blackboard</span></div>
</div>

---
layout: default
---

# Topic 与 Blackboard 键

| ROS Topic | Global Blackboard Key | 使用节点 |
|---|---|---|
| `referee/game_status` | `referee_gameStatus` | `IsGameStatus` |
| `referee/robot_status` | `referee_robotStatus` | `IsStatusOK`, `IsAttacked` |
| `detector/armors` | `detector_armors` | `IsDetectEnemy` |

<div class="mt-10 text-xl font-serif text-pb-danger">两端必须使用相同键名和数据类型</div>

---
layout: default
---

# 视觉消息与 Costmap 的不同需求

<div class="grid grid-cols-2 gap-16 mt-10">

<div>

## 视觉消息

<div class="mt-10 text-5xl font-serif text-pb-accent">新帧优先</div>

<p class="mt-6 text-xl opacity-70">旧画面可以放弃，下一帧很快到来</p>

<p class="mt-8 font-mono text-base">SensorDataQoS</p>

</div>

<div>

## 全局 Costmap

<div class="mt-10 text-5xl font-serif text-pb-accent">只留最新一张</div>

<div class="mt-5 text-lg leading-8 opacity-70">
  <p>不保存整段历史</p>
  <p>晚启动时也希望取得当前地图</p>
</div>

<p class="mt-6 font-mono text-base">KeepLast(1) + transient_local + reliable</p>

</div>
</div>

<div class="mt-9 text-sm opacity-55">晚加入获取历史数据，需要发布端提供兼容的 transient_local QoS</div>

---
layout: default
---

# 三个不同的时间点

```mermaid
flowchart LR
  A[程序启动] --> B[建立订阅]
  C[消息到达] --> D[更新 Blackboard]
  E[每次 tick] --> F[读取最新数据]
```

<div class="mt-10 grid grid-cols-3 gap-10 text-center text-lg">
  <div v-click><b class="text-pb-accent">一次</b><p class="mt-3 opacity-70">创建订阅</p></div>
  <div v-click><b class="text-pb-accent">随时</b><p class="mt-3 opacity-70">接收消息</p></div>
  <div v-click><b class="text-pb-accent">约 5 Hz</b><p class="mt-3 opacity-70">行为树读取</p></div>
</div>

---
layout: default
---

# 这一部分需要掌握的内容

<div class="mt-10 text-2xl leading-12">
  <div><b>Topic</b> 负责传递 ROS 消息</div>
  <div v-click><b>Server</b> 接收消息并写入 Blackboard</div>
  <div v-click><b>节点</b> 在 tick 时读取最新数据</div>
  <div v-click><b>XML</b> 在下一部分完成端口接线</div>
</div>

---
layout: section
---

# Blackboard 与端口

XML 与 C++ 的接线方式

---
layout: default
---

# XML 端口的数据来源

<div class="mt-4 text-center text-xl opacity-65">
  等号左边是 <b>端口名</b>，右边说明 <b>数据从哪里来</b>
</div>

<div class="mt-9 grid grid-cols-[1.25fr_1fr] gap-x-12 gap-y-7 items-center text-lg">

<code class="text-xl">hp_min="200"</code>
<div><b class="text-pb-accent">固定值</b><span class="ml-5 opacity-70">hp_min 直接取 200</span></div>

<code class="text-xl">key_port="&#123;@referee_robotStatus&#125;"</code>
<div><b class="text-pb-accent">全局 Blackboard</b><span class="ml-5 opacity-70">读取 Server 保存的最新状态</span></div>

<code class="text-xl">goal="&#123;attack_pose&#125;"</code>
<div><b class="text-pb-accent">当前树的 Blackboard</b><span class="ml-5 opacity-70">接收其他节点写入的结果</span></div>

</div>

<div class="mt-11 border-t border-current/15 pt-6 text-xl font-serif">
  阅读方法：把 <code>端口="内容"</code> 读成“这个端口接到什么数据”
</div>

---
layout: default
---

# C++ 声明端口的三个信息

```cpp
BT::InputPort<int>("hp_min", 300)
```

<div class="mt-11 grid grid-cols-3 gap-12 text-lg">
  <div v-click="1" class="border-t-3 border-current/15 pt-5"><code class="text-xl">int</code><p class="mt-4 opacity-70">端口接收的数据类型</p></div>
  <div v-click="2" class="border-t-3 border-current/15 pt-5"><code class="text-xl">"hp_min"</code><p class="mt-4 opacity-70">XML 使用的端口名</p></div>
  <div v-click="3" class="border-t-3 border-current/15 pt-5"><code class="text-xl">300</code><p class="mt-4 opacity-70">XML 未填写时的默认值</p></div>
</div>

<div v-click="4" class="mt-12 text-xl font-serif"><code>providedPorts()</code> 集中列出节点提供的所有端口</div>

<div class="source-note">文件：plugins/condition/is_status_ok.cpp · providedPorts()</div>

---
layout: default
---

# getInput 按端口名取值

```cpp
auto msg = getInput<RobotStatus>("key_port");
```

<div class="mt-10 grid grid-cols-3 gap-12 text-lg">
  <div v-click="1" class="border-t-3 border-current/15 pt-5"><code class="text-xl">getInput</code><p class="mt-4 opacity-70">读取输入端口</p></div>
  <div v-click="2" class="border-t-3 border-current/15 pt-5"><code class="text-xl">&lt;RobotStatus&gt;</code><p class="mt-4 opacity-70">要求的数据类型</p></div>
  <div v-click="3" class="border-t-3 border-current/15 pt-5"><code class="text-xl">"key_port"</code><p class="mt-4 opacity-70">要读取的端口名</p></div>
</div>

<div v-click="4" class="mt-11 text-xl font-serif"><code>auto msg</code> 保存读取结果，其中可能有数据，也可能有错误</div>

<div v-click="4" class="mt-5 text-lg opacity-65"><code>getInput()</code> 沿 XML 接线读取 Blackboard，不创建 ROS 订阅</div>

---
layout: default
---

# 没有数据时，节点返回 FAILURE

```cpp
auto msg = getInput<pb_rm_interfaces::msg::RobotStatus>(
  "key_port");
if (!msg) {
  return BT::NodeStatus::FAILURE;
}

const bool is_hp_ok = msg->current_hp >= hp_min;
return is_hp_ok ? BT::NodeStatus::SUCCESS
                : BT::NodeStatus::FAILURE;
```

<div class="mt-7 grid grid-cols-2 gap-14 text-lg">
  <div v-click="1"><b class="text-pb-danger">没有数据</b><p class="mt-3 opacity-70"><code>!msg</code> 成立，立即返回 FAILURE</p></div>
  <div v-click="2"><b class="text-pb-success">读取成功</b><p class="mt-3 opacity-70">比较血量，再返回 SUCCESS 或 FAILURE</p></div>
</div>

<div v-click="3" class="mt-9 text-xl font-serif">FAILURE 表示本次条件不成立，父节点再决定后续分支</div>

---
layout: default
---

# 节点通过 Blackboard 传递结果

<div class="grid grid-cols-[1fr_auto_.75fr_auto_1fr] gap-6 items-center mt-11 text-center">

<div class="flow-node">
  <div class="font-mono text-sm opacity-55">CalculateAttackPose</div>
  <div class="mt-3 text-xl">setOutput("goal", pose)</div>
</div>

<div v-click="1" class="text-4xl text-pb-accent">›</div>

<div v-click="1">
  <div class="font-mono text-sm opacity-55">Blackboard</div>
  <div class="mt-3 text-xl text-pb-accent">attack_pose</div>
</div>

<div v-click="2" class="text-4xl text-pb-accent">›</div>

<div v-click="2" class="flow-node">
  <div class="font-mono text-sm opacity-55">PubNav2Goal</div>
  <div class="mt-3 text-xl">getInput("goal")</div>
</div>

</div>

<div v-click="3" class="mt-7 border px-6 py-3 font-mono text-base leading-7" style="border-color: var(--pb-line); background: #f5f7f4;">
  <div>&lt;CalculateAttackPose goal="&#123;attack_pose&#125;" ... /&gt;</div>
  <div>&lt;PubNav2Goal goal="&#123;attack_pose&#125;" ... /&gt;</div>
</div>

<div v-click="3" class="mt-7 text-center text-xl font-serif">两个端口连接同一个键，因此一个节点写，另一个节点读</div>

<div class="source-note">文件：plugins/action/calculate_attack_pose.cpp · pub_nav2_goal.cpp</div>

---
layout: default
---

# RobotStatus 从消息到判断结果

<div class="mt-10 grid grid-cols-[4rem_1fr] gap-x-6 gap-y-6 items-center text-xl">
  <div class="font-mono text-pb-accent">01</div><div>Topic <code>referee/robot_status</code> 收到消息</div>
  <div v-click="1" class="font-mono text-pb-accent">02</div><div v-click="1">Server 写入全局键 <code>referee_robotStatus</code></div>
  <div v-click="2" class="font-mono text-pb-accent">03</div><div v-click="2">XML 把 <code>key_port</code> 接到这个键</div>
  <div v-click="3" class="font-mono text-pb-accent">04</div><div v-click="3"><code>IsStatusOK</code> 读取、比较并返回状态</div>
</div>

<div v-click="4" class="mt-7 text-xl font-serif">Blackboard 保存最新数据，节点在 tick 时使用它</div>

---
layout: center
class: text-center
---

# 本节四个结论

<div class="mt-10 text-2xl leading-12 text-left inline-block">
  <div v-click="1"><b class="text-pb-accent">Tick</b> 从根节点发起一轮执行</div>
  <div v-click="2"><b class="text-pb-accent">节点状态</b> 向父节点报告本次结果</div>
  <div v-click="3"><b class="text-pb-accent">Server</b> 把最新 ROS 数据写入 Blackboard</div>
  <div v-click="4"><b class="text-pb-accent">XML 端口</b> 把 Blackboard 数据接到 C++ 节点</div>
</div>

<div v-click="5" class="mt-14 text-lg opacity-60">
下一部分：从 IsStatusOK 开始，逐个拆解 C++ 节点文件
</div>

<style>
:root {
  --pb-ink: #17201d;
  --pb-accent: #557a45;
  --pb-soft: #edf0ed;
  --pb-line: #cfd8d1;
  --pb-success: #26734d;
  --pb-running: #2c6f9e;
  --pb-danger: #a13d43;
}

.slidev-layout {
  color: var(--pb-ink);
  background: #fbfcfa;
  font-family: "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif;
  padding: 2.55rem 3.5rem;
}

.slidev-layout h1,
.slidev-layout h2,
.font-serif {
  font-family: "STSong", "Songti SC", "Noto Serif CJK SC", serif;
}

.slidev-layout h1 {
  color: var(--pb-ink);
  font-weight: 650;
  letter-spacing: -0.02em;
}

.slidev-layout h2 {
  color: var(--pb-accent);
}

.slidev-layout code {
  font-family: "SFMono-Regular", Menlo, Consolas, monospace;
}

.slidev-layout pre {
  border: 1px solid var(--pb-line);
  box-shadow: none;
}

.text-pb-ink { color: var(--pb-ink); }
.text-pb-accent { color: var(--pb-accent); }
.text-pb-success { color: var(--pb-success); }
.text-pb-running { color: var(--pb-running); }
.text-pb-danger { color: var(--pb-danger); }

.tick-list {
  display: grid;
  gap: 1rem;
}

.tick-list > div {
  display: grid;
  grid-template-columns: 7rem 1fr;
  align-items: baseline;
  border-bottom: 1px solid var(--pb-line);
  padding: 0.75rem 0;
  font-size: 1.15rem;
}

.tick-list b {
  color: var(--pb-accent);
  font-family: "SFMono-Regular", Menlo, monospace;
}

.state-row {
  display: grid;
  grid-template-columns: 10rem 1fr;
  align-items: center;
  border-left: 5px solid;
  padding: 0.9rem 1.2rem;
  background: #f5f7f4;
}

.state-row span {
  font-family: "SFMono-Regular", Menlo, monospace;
  font-weight: 700;
}

.state-row p { margin: 0; opacity: 0.75; }
.state-row.idle { border-color: #9ca3af; }
.state-row.running { border-color: var(--pb-running); }
.state-row.success { border-color: var(--pb-success); }
.state-row.failure { border-color: var(--pb-danger); }
.state-row.skipped { border-color: #64748b; }

.status-logic > div {
  border-top: 3px solid var(--pb-line);
  padding-top: 1rem;
}

.status-logic b,
.status-logic span {
  display: block;
}

.status-logic span { margin-top: 0.5rem; opacity: 0.7; }

.answer-block {
  border-left: 4px solid var(--pb-success);
  padding: 1.5rem 0 1.5rem 2rem;
}

.demo-steps {
  display: grid;
  gap: 1.05rem;
  font-size: 1.05rem;
}

.demo-steps li::marker {
  color: var(--pb-accent);
  font-family: "SFMono-Regular", Menlo, monospace;
  font-weight: 700;
}

.code-explain {
  display: grid;
  gap: 0.65rem;
}

.code-explain > div {
  display: grid;
  grid-template-columns: 18rem 1fr;
  align-items: baseline;
  border-bottom: 1px solid var(--pb-line);
  padding: 0.45rem 0;
}

.code-explain code { color: var(--pb-accent); }

.numbered-flow {
  display: grid;
  gap: 0.65rem;
}

.numbered-flow > div {
  display: grid;
  grid-template-columns: 3rem 1fr;
  align-items: center;
}

.numbered-flow b {
  color: var(--pb-accent);
  font-family: "SFMono-Regular", Menlo, monospace;
}

.flow-node {
  border-top: 4px solid var(--pb-accent);
  background: #f1f4f0;
  padding: 1.5rem;
  min-height: 8rem;
}

.journey {
  display: grid;
  gap: 0.65rem;
}

.journey > div {
  display: grid;
  grid-template-columns: 4rem 1fr;
  align-items: center;
  border-bottom: 1px solid var(--pb-line);
  padding: 0.55rem 0;
  font-size: 1.05rem;
}

.journey b {
  color: var(--pb-accent);
  font-family: "SFMono-Regular", Menlo, monospace;
}

.source-note {
  position: absolute;
  left: 3.5rem;
  bottom: 1.4rem;
  color: #6b756f;
  font-size: 0.72rem;
}

.mermaid {
  display: flex;
  justify-content: center;
  margin-top: 2rem;
}

.slidev-layout table {
  font-size: 0.95rem;
}

.slidev-layout th {
  color: var(--pb-accent);
  font-weight: 700;
}
</style>

---
layout: section
---

# 源码案例：IsStatusOK

从 XML 标签到 C++ 判断函数

---
layout: default
---

# 一个节点涉及三个文件

<div class="mt-9 grid gap-7 text-lg">
  <div v-click="1"><code class="text-base">include/.../condition/is_status_ok.hpp</code><p class="mt-2 opacity-70">声明类的结构和对外接口</p></div>
  <div v-click="2"><code class="text-base">plugins/condition/is_status_ok.cpp</code><p class="mt-2 opacity-70">实现构造、判断、端口和注册</p></div>
  <div v-click="3"><code class="text-base">behavior_trees/rmul_2025.xml</code><p class="mt-2 opacity-70">使用 XML 标签并填写端口</p></div>
</div>

<div v-click="4" class="mt-9 text-xl font-serif">阅读顺序：先看 XML 怎样使用，再回到 C++ 找声明和实现</div>

---
layout: default
---

# 类声明说明这个节点是什么

```cpp {all|1|1|2}
class IsStatusOKCondition
  : public BT::SimpleConditionNode
{
  // 成员声明
};
```

<div class="mt-9 code-explain">
  <div v-click="1"><code>class</code><span>定义一个新的 C++ 类型</span></div>
  <div v-click="2"><code>IsStatusOKCondition</code><span>项目中的类名</span></div>
  <div v-click="3"><code>public SimpleConditionNode</code><span>继承框架提供的简单条件节点</span></div>
</div>

<div class="source-note">文件：include/pb2025_sentry_behavior/plugins/condition/is_status_ok.hpp</div>

---
layout: default
---

# public 与 private 划分使用范围

```cpp {all|1-5|7-9|all}
public:
  IsStatusOKCondition(
    const std::string & name,
    const BT::NodeConfig & config);
  static BT::PortsList providedPorts();

private:
  BT::NodeStatus checkRobotStatus();
  rclcpp::Logger logger_;
```

<div class="mt-6 grid grid-cols-2 gap-14 text-lg">
  <div v-click="1"><b class="text-pb-accent">public</b><p class="mt-3 opacity-70">框架可以构造节点并查询端口</p></div>
  <div v-click="2"><b class="text-pb-accent">private</b><p class="mt-3 opacity-70">检查函数和 logger 只供类内部使用</p></div>
</div>

<div v-click="3" class="mt-7 text-lg opacity-65">头文件主要写声明，函数的具体代码放在 <code>.cpp</code></div>

---
layout: default
---

# 构造函数把检查函数交给框架

```cpp {all|1-3|4-7|6|8-9}
IsStatusOKCondition::IsStatusOKCondition(
  const std::string & name,
  const BT::NodeConfig & config)
: BT::SimpleConditionNode(
    name,
    std::bind(&IsStatusOKCondition::checkRobotStatus, this),
    config)
{
}
```

<div class="mt-5 grid grid-cols-3 gap-10 text-base">
  <div v-click="1"><b class="text-pb-accent">Class::Class</b><p class="mt-2 opacity-70">在类外实现构造函数</p></div>
  <div v-click="2"><b class="text-pb-accent">初始化列表</b><p class="mt-2 opacity-70">先构造 SimpleConditionNode</p></div>
  <div v-click="3"><b class="text-pb-accent">std::bind</b><p class="mt-2 opacity-70">把 tick 接到 checkRobotStatus()</p></div>
</div>

<div v-click="4" class="mt-5 text-lg opacity-65">函数体为空，因为初始化工作已经在冒号后完成</div>

<div class="source-note">文件：plugins/condition/is_status_ok.cpp · IsStatusOKCondition()</div>

---
layout: default
---

# checkRobotStatus() 的五步

<div class="numbered-flow mt-10 text-lg">
  <div><b>01</b><span>从 <code>key_port</code> 读取 RobotStatus</span></div>
  <div v-click="1"><b>02</b><span>没有消息时返回 FAILURE</span></div>
  <div v-click="2"><b>03</b><span>读取 HP、热量和弹量阈值</span></div>
  <div v-click="3"><b>04</b><span>把实际状态与阈值分别比较</span></div>
  <div v-click="4"><b>05</b><span>综合三个结果并返回节点状态</span></div>
</div>

<div v-click="5" class="mt-10 text-xl font-serif">这个函数就是 IsStatusOK 每次被 tick 时执行的核心判断</div>

---
layout: default
---

# 没有 RobotStatus 时提前返回

```cpp {all|1-2|4-5|6}
auto msg = getInput<pb_rm_interfaces::msg::RobotStatus>(
  "key_port");

if (!msg) {
  return BT::NodeStatus::FAILURE;
  RCLCPP_ERROR(logger_, "RobotStatus message is not available");
}
```

<div class="mt-7 code-explain">
  <div v-click="1"><code>getInput</code><span>沿端口接线读取 RobotStatus</span></div>
  <div v-click="2"><code>if (!msg)</code><span>没有可用数据时立即结束本次 tick</span></div>
  <div v-click="3"><code>return 后的日志</code><span class="text-pb-danger">永远不会执行</span></div>
</div>

<div class="source-note">文件：plugins/condition/is_status_ok.cpp · checkRobotStatus()</div>

---
layout: default
---

# getInput 的另一种写法

```cpp {all|1|3-5|all}
int hp_min, heat_max, ammo_min;

getInput("hp_min", hp_min);
getInput("heat_max", heat_max);
getInput("ammo_min", ammo_min);
```

<div class="mt-8 code-explain">
  <div v-click="1"><code>int a, b, c</code><span>一次声明三个整数变量</span></div>
  <div v-click="2"><code>getInput("名字", 变量)</code><span>把读取结果写入第二个参数</span></div>
  <div v-click="3"><code>端口值</code><span>优先使用 XML，未填写则使用默认值</span></div>
</div>

---
layout: default
---

# 三个布尔值分别检查三项条件

```cpp {all|1-2|3-4|5-6|1,3,5}
const bool is_hp_ok =
  msg->current_hp >= hp_min;
const bool is_heat_ok =
  msg->shooter_17mm_1_barrel_heat <= heat_max;
const bool is_ammo_ok =
  msg->projectile_allowance_17mm >= ammo_min;
```

<div class="mt-6 grid grid-cols-3 gap-10 text-base">
  <div v-click="1"><b class="text-pb-accent">血量</b><p class="mt-2 opacity-70">当前 HP 不低于下限</p></div>
  <div v-click="2"><b class="text-pb-accent">热量</b><p class="mt-2 opacity-70">枪管热量不高于上限</p></div>
  <div v-click="3"><b class="text-pb-accent">弹量</b><p class="mt-2 opacity-70">允许发射量不低于下限</p></div>
</div>

<div v-click="4" class="mt-6 text-lg opacity-65"><code>const bool</code> 保存不会再修改的真或假</div>

---
layout: default
---

# 三项都满足才返回 SUCCESS

```cpp {all|1|2-3|1-3|all}
return (is_hp_ok && is_heat_ok && is_ammo_ok)
  ? BT::NodeStatus::SUCCESS
  : BT::NodeStatus::FAILURE;
```

<div class="mt-9 code-explain">
  <div v-click="1"><code>&amp;&amp;</code><span>逻辑“并且”，三项必须全部为真</span></div>
  <div v-click="2"><code>条件 ? A : B</code><span>条件为真选择 A，否则选择 B</span></div>
  <div v-click="3"><code>return</code><span>把最终状态交回父节点</span></div>
</div>

<div v-click="4" class="mt-8 text-lg opacity-65">这条三目运算可以改写成普通的 <code>if / else</code>，含义不变</div>

---
layout: default
---

# providedPorts() 是接口清单

```cpp {all|2-3|4-6|2-6}
return {
  BT::InputPort<pb_rm_interfaces::msg::RobotStatus>(
    "key_port", "{@referee_robotStatus}", "..."),
  BT::InputPort<int>("hp_min", 300, "..."),
  BT::InputPort<int>("heat_max", 350, "..."),
  BT::InputPort<int>("ammo_min", 0, "...")
};
```

<div class="mt-6 code-explain">
  <div v-click="1"><code>key_port</code><span>默认连接全局 RobotStatus</span></div>
  <div v-click="2"><code>三个 int 端口</code><span>提供 HP、热量和弹量默认阈值</span></div>
  <div v-click="3"><code>XML 同名属性</code><span>可以覆盖这里的默认值</span></div>
</div>

<div class="source-note">文件：plugins/condition/is_status_ok.cpp · providedPorts()</div>

---
layout: default
---

# XML 覆盖默认阈值

```xml {all|2|3-4|5}
<IsStatusOK
  hp_min="200"
  heat_max="350"
  ammo_min="0"
  key_port="{@referee_robotStatus}" />
```

<div class="mt-8 code-explain">
  <div v-click="1"><code>hp_min="200"</code><span>把 C++ 默认值 300 改为 200</span></div>
  <div v-click="2"><code>heat_max / ammo_min</code><span>与默认值相同，也可以省略</span></div>
  <div v-click="3"><code>key_port</code><span>连接 Server 更新的全局数据</span></div>
</div>

<div class="source-note">文件：behavior_trees/rmul_2025.xml · check_robot_status</div>

---
layout: default
---

# 注册决定 XML 标签名

```cpp {all|1|3-5|5|all}
BT_REGISTER_NODES(factory)
{
  factory.registerNodeType<
    pb2025_sentry_behavior::IsStatusOKCondition>(
      "IsStatusOK");
}
```

<div class="mt-7 code-explain">
  <div v-click="1"><code>BT_REGISTER_NODES</code><span>提供动态库的注册入口</span></div>
  <div v-click="2"><code>registerNodeType&lt;C++ 类型&gt;</code><span>把类加入节点工厂</span></div>
  <div v-click="3"><code>"IsStatusOK"</code><span>规定 XML 使用的标签名</span></div>
</div>

<div v-click="4" class="mt-7 text-xl font-serif">XML 写 <code>&lt;IsStatusOK ... /&gt;</code>，而不是 C++ 类名</div>

---
layout: default
---

# 从 XML 到 Blackboard 的调用链

<div class="mt-6 grid grid-cols-[4rem_1fr] gap-x-6 gap-y-3 items-center text-base">
  <div class="font-mono text-pb-accent">01</div><div>XML 出现 <code>&lt;IsStatusOK&gt;</code></div>
  <div v-click="1" class="font-mono text-pb-accent">02</div><div v-click="1">节点工厂按字符串查找注册项并创建对象</div>
  <div v-click="1" class="font-mono text-pb-accent">03</div><div v-click="1">进入 <code>IsStatusOKCondition</code> 构造函数</div>
  <div v-click="2" class="font-mono text-pb-accent">04</div><div v-click="2"><code>std::bind</code> 将 tick 接到 <code>checkRobotStatus()</code></div>
  <div v-click="3" class="font-mono text-pb-accent">05</div><div v-click="3">检查函数通过 <code>getInput("key_port")</code> 读取端口</div>
  <div v-click="4" class="font-mono text-pb-accent">06</div><div v-click="4">BehaviorTree.CPP 沿 XML 接线访问 Blackboard</div>
</div>

<div v-click="5" class="mt-7 text-xl font-serif">检查函数返回 NodeStatus，父节点继续处理控制流</div>

---
layout: center
class: text-center
---

# IsStatusOK 源码阅读结论

<div class="mt-10 text-2xl leading-12 text-left inline-block">
  <div v-click="1"><b class="text-pb-accent">头文件</b> 声明类、接口和内部成员</div>
  <div v-click="2"><b class="text-pb-accent">构造函数</b> 把 tick 连接到检查函数</div>
  <div v-click="3"><b class="text-pb-accent">检查函数</b> 读取数据并返回节点状态</div>
  <div v-click="4"><b class="text-pb-accent">注册与 XML</b> 决定标签名和端口配置</div>
</div>

<div v-click="5" class="mt-14 text-lg opacity-60">下一部分：IsAttacked 如何把判断结果交给后续节点</div>

---
layout: section
---

# 补充案例：IsAttacked

从 Condition 状态到 OutputPort

---
layout: default
---

# IsAttacked 多做了一步

<div class="numbered-flow mt-8 text-lg">
  <div><b>01</b><span>从 <code>key_port</code> 读取 RobotStatus</span></div>
  <div v-click="1"><b>02</b><span>判断是否因装甲板受击而扣血</span></div>
  <div v-click="2"><b>03</b><span>根据 <code>armor_id</code> 计算受击方向</span></div>
  <div v-click="3"><b>04</b><span>把俯仰角和偏航角写入输出端口</span></div>
  <div v-click="4"><b>05</b><span>另外返回 SUCCESS 或 FAILURE</span></div>
</div>

<div v-click="4" class="mt-8 text-xl font-serif">输出数据与返回节点状态，是两条不同的结果通道</div>

---
layout: default
---

# switch 把装甲板编号映射为角度

```cpp {all|1|2-4|5-7|8-10}
switch (msg->armor_id) {
  case 0:
    hit_armor_pose = 0.0;
    break;
  case 1:
    hit_armor_pose = M_PI_2;
    break;
  default:
    RCLCPP_WARN(logger_, "Invalid armor id");
    break;
}
```

<div class="mt-5 code-explain">
  <div v-click="1"><code>switch</code><span>读取 armor_id，并选择匹配的分支</span></div>
  <div v-click="2"><code>case 0</code><span>0 号装甲板对应 0 弧度</span></div>
  <div v-click="3"><code>case 1</code><span>1 号装甲板对应 π/2 弧度</span></div>
  <div v-click="4"><code>default</code><span>没有匹配编号时记录警告</span></div>
</div>

<div class="source-note">文件：plugins/condition/is_attacked.cpp · checkIsAttacked()</div>

---
layout: default
---

# setOutput 写入两个输出端口

```cpp {all|1|2|3}
setOutput("gimbal_pitch", 0.0);
setOutput("gimbal_yaw", hit_armor_pose);
return is_attacked ? BT::NodeStatus::SUCCESS
                   : BT::NodeStatus::FAILURE;
```

<div class="mt-7 code-explain">
  <div v-click="1"><code>gimbal_pitch</code><span>写入固定俯仰角 0.0</span></div>
  <div v-click="2"><code>gimbal_yaw</code><span>写入 switch 计算出的受击方向</span></div>
  <div v-click="3"><code>return</code><span>另外向父节点报告条件状态</span></div>
</div>

<div v-click="3" class="mt-7 text-xl font-serif"><code>setOutput()</code> 传数据，<code>return</code> 控制行为树流程</div>

---
layout: default
---

# XML 用同名键接住输出

```xml {all|1-3|5-7|2-3,6-7}
<IsAttacked
  gimbal_yaw="{gimbal_yaw}"
  gimbal_pitch="{gimbal_pitch}" />

<PublishGimbalAbsolute
  gimbal_yaw="{gimbal_yaw}"
  gimbal_pitch="{gimbal_pitch}" />
```

<div class="mt-6 code-explain">
  <div v-click="1"><code>IsAttacked</code><span>把两个输出写入 Blackboard 键</span></div>
  <div v-click="2"><code>PublishGimbalAbsolute</code><span>从相同键名读取角度</span></div>
  <div v-click="3"><code>{...}</code><span>表示端口连接 Blackboard，而不是固定文本</span></div>
</div>

<div v-click="3" class="mt-6 text-lg opacity-65"><code>IsAttacked</code> 不直接调用后一个节点，数据连接由 XML 与 Blackboard 完成</div>

<div class="source-note">文件：behavior_trees/dev_rm.xml · test_attacked_feedback</div>

---
layout: center
class: text-center
---

# IsAttacked 补齐了输出方向

<div class="mt-10 text-2xl leading-12 text-left inline-block">
  <div v-click="1"><b class="text-pb-accent">switch</b> 根据 armor_id 选择角度</div>
  <div v-click="2"><b class="text-pb-accent">setOutput()</b> 把角度写入 Blackboard</div>
  <div v-click="3"><b class="text-pb-accent">NodeStatus</b> 继续向父节点报告条件结果</div>
</div>

<div v-click="4" class="mt-12 text-lg opacity-60">下一部分：XML 文本怎样变成 PoseStamped</div>

---
layout: section
---

# 自定义类型转换

<code>"x;y;yaw"</code> 怎样变成 PoseStamped

---
layout: default
---

# XML 文本与 C++ 类型之间需要转换

<div class="mt-14 grid grid-cols-[.9fr_auto_1.4fr_auto_.9fr] gap-6 items-center text-center">
  <div>
    <div class="font-mono text-2xl">"4.65;-3.5;0"</div>
    <div class="mt-4 text-lg opacity-60">XML 属性文本</div>
  </div>
  <div v-click="1" class="text-4xl opacity-30">→</div>
  <div v-click="1">
    <div class="font-mono text-base whitespace-nowrap text-pb-accent">convertFromString&lt;PoseStamped&gt;()</div>
    <div class="mt-4 text-lg opacity-60">项目定义的转换规则</div>
  </div>
  <div v-click="2" class="text-4xl opacity-30">→</div>
  <div v-click="2">
    <div class="font-mono text-2xl">PoseStamped</div>
    <div class="mt-4 text-lg opacity-60">C++ 端口需要的类型</div>
  </div>
</div>

<div v-click="3" class="mt-16 text-xl font-serif text-center">BehaviorTree.CPP 会转换常见类型，自定义消息格式需要项目补充规则</div>

---
layout: default
---

# 模板特化声明专用转换规则

```cpp {all|1|2|3}
template <>
geometry_msgs::msg::PoseStamped
convertFromString(StringView key)
```

<div class="mt-9 code-explain">
  <div v-click="1"><code>template &lt;&gt;</code><span>为某一种目标类型提供特殊版本</span></div>
  <div v-click="2"><code>PoseStamped</code><span>这个版本最终生成的类型</span></div>
  <div v-click="3"><code>StringView key</code><span>框架传入的原始文本</span></div>
</div>

<div v-click="3" class="mt-8 text-lg opacity-65">先记住用途：需要 PoseStamped 时，框架可以选择这个转换函数</div>

<div class="source-note">文件：include/pb2025_sentry_behavior/custom_types.hpp</div>

---
layout: default
---

# 先按分号拆分，再选择格式

```cpp {all|1|2-3|4-5|6-8}
auto parts = BT::splitString(key, ';');
if (parts.size() == 7) {
  // x; y; z; qx; qy; qz; qw
} else if (parts.size() == 3) {
  // x; y; yaw
} else {
  throw RuntimeError("Invalid input");
}
```

<div class="mt-5 code-explain">
  <div v-click="1"><code>splitString</code><span>用分号把文本切成多个片段</span></div>
  <div v-click="2"><code>7 段</code><span>位置加完整四元数</span></div>
  <div v-click="3"><code>3 段</code><span>位置加一个 yaw 角</span></div>
  <div v-click="4"><code>其他数量</code><span>格式无效，抛出异常</span></div>
</div>

---
layout: default
---

# x、y、yaw 生成 PoseStamped

```cpp {all|1-2|3-5|6|7}
auto goal_yaw = convertFromString<double>(parts[2]);
quaternion.setRPY(0, 0, goal_yaw);
output.pose.position.x = convertFromString<double>(parts[0]);
output.pose.position.y = convertFromString<double>(parts[1]);
output.pose.position.z = 0.0;
output.pose.orientation = tf2::toMsg(quaternion);
return output;
```

<div class="mt-5 code-explain">
  <div v-click="1"><code>parts[2]</code><span>把 yaw 文本转成数字，再生成四元数</span></div>
  <div v-click="2"><code>parts[0] / parts[1]</code><span>分别写入位置 x 和 y</span></div>
  <div v-click="3"><code>toMsg</code><span>把 tf2 四元数写入 ROS 消息</span></div>
  <div v-click="4"><code>return output</code><span>交回完整 PoseStamped</span></div>
</div>

---
layout: default
---

# 端口系统间接调用转换函数

<div class="mt-6 grid grid-cols-[4rem_1fr] gap-x-6 gap-y-4 items-center text-base">
  <div class="font-mono text-pb-accent">01</div><div>XML 写 <code>goal="4.65;-3.5;0"</code></div>
  <div v-click="1" class="font-mono text-pb-accent">02</div><div v-click="1"><code>PubNav2Goal</code> 调用 <code>getInput&lt;PoseStamped&gt;("goal")</code></div>
  <div v-click="2" class="font-mono text-pb-accent">03</div><div v-click="2">端口系统发现输入是文本，而目标类型是 PoseStamped</div>
  <div v-click="3" class="font-mono text-pb-accent">04</div><div v-click="3">框架选择 <code>convertFromString&lt;PoseStamped&gt;()</code></div>
  <div v-click="4" class="font-mono text-pb-accent">05</div><div v-click="4">转换结果交给 <code>PubNav2Goal</code> 使用</div>
</div>

<div v-click="5" class="mt-8 text-xl font-serif">节点没有手动调用转换函数，类型化的 <code>getInput()</code> 触发了转换</div>

<div class="source-note">调用位置：plugins/action/pub_nav2_goal.cpp · setMessage()</div>

---
layout: center
class: text-center
---

# 数据进入节点前已经完成类型转换

<div class="mt-10 text-2xl leading-12 text-left inline-block">
  <div v-click="1"><b class="text-pb-accent">XML</b> 提供便于填写的文本</div>
  <div v-click="2"><b class="text-pb-accent">convertFromString</b> 解析项目约定的格式</div>
  <div v-click="3"><b class="text-pb-accent">getInput&lt;PoseStamped&gt;</b> 得到强类型对象</div>
</div>

<div v-click="4" class="mt-12 text-lg opacity-60">下一部分：回到 rmul_2025.xml，逐层阅读正式主树</div>

---
layout: section
---

# 正式 XML 主树

<code>rmul_2025.xml</code> 的优先级与运行路径

---
layout: default
---

# XML 层级就是节点的父子关系

```xml {all|1,3|2|1-3}
<BehaviorTree ID="rmul_2025">
  <SubTree ID="check_game_start"/>
</BehaviorTree>
```

<div class="mt-10 code-explain">
  <div v-click="1"><code>BehaviorTree</code><span>开始标签和结束标签包住整棵树</span></div>
  <div v-click="2"><code>&lt;SubTree .../&gt;</code><span>引用另一棵已经定义的子树</span></div>
  <div v-click="3"><code>缩进与嵌套</code><span>内部标签是外部标签的孩子</span></div>
</div>

<div v-click="3" class="mt-9 text-xl font-serif">属性填写节点名字和端口，标签嵌套决定控制关系</div>

<div class="source-note">文件：behavior_trees/rmul_2025.xml</div>

---
layout: default
---

# 主树按优先级从上到下执行

<div class="numbered-flow mt-8 text-lg">
  <div><b>01</b><span><code>check_game_start</code>：比赛是否允许继续</span></div>
  <div v-click="1"><b>02</b><span><code>PublishSpinSpeed(7)</code>：开启小陀螺</span></div>
  <div v-click="2"><b>03</b><span><code>check_robot_status</code>：是否需要补给</span></div>
  <div v-click="3"><b>04</b><span><code>PubNav2Goal</code>：发布正常导航目标</span></div>
</div>

<div v-click="4" class="mt-10 text-2xl font-serif text-center">ReactiveSequence 中越靠前的节点，通常优先级越高</div>

---
layout: default
---

# check_game_start 是比赛状态门

<div class="grid grid-cols-[1fr_1.05fr] gap-14 mt-7">

```text
Fallback
├── IsGameStatus
└── ForceFailure
    └── Sequence
        ├── PublishSpinSpeed(0)
        └── PublishTwist(0, 0, 0)
```

<div class="pt-3 text-lg leading-9">
  <div v-click="1"><b class="text-pb-success">比赛进行中</b><p class="opacity-70">IsGameStatus 返回 SUCCESS，子树通过</p></div>
  <div v-click="2" class="mt-6"><b class="text-pb-danger">比赛不允许继续</b><p class="opacity-70">Fallback 转去发布停止命令</p></div>
  <div v-click="3" class="mt-6"><b>停止后仍返回 FAILURE</b><p class="opacity-70">阻止主树执行后续正常任务</p></div>
</div>

</div>

---
layout: default
---

# ForceFailure 把补救动作变成一道门

<div class="mt-16 grid grid-cols-[1fr_auto_1fr_auto_1fr] gap-7 items-center text-center">
  <div>
    <div class="text-2xl">停止命令已发布</div>
    <div class="mt-4 font-mono text-pb-success">SUCCESS</div>
  </div>
  <div v-click="1" class="text-4xl opacity-30">→</div>
  <div v-click="1">
    <div class="text-2xl">ForceFailure</div>
    <div class="mt-4 opacity-60">改写孩子的最终结果</div>
  </div>
  <div v-click="2" class="text-4xl opacity-30">→</div>
  <div v-click="2">
    <div class="text-2xl">子树报告失败</div>
    <div class="mt-4 font-mono text-pb-danger">FAILURE</div>
  </div>
</div>

<div v-click="3" class="mt-16 text-xl font-serif text-center">动作执行成功，不代表允许主树继续向后执行</div>

---
layout: default
---

# check_robot_status 是补给状态门

<div class="grid grid-cols-[1fr_1.05fr] gap-14 mt-7">

```text
Fallback
├── IsStatusOK
└── ForceFailure
    └── Fallback
        ├── IsRfidDetected
        └── PubNav2Goal(补给点)
```

<div class="pt-2 text-lg leading-8">
  <div v-click="1"><b class="text-pb-success">状态正常</b><p class="mt-1 opacity-70">IsStatusOK 成功，子树直接通过</p></div>
  <div v-click="2" class="mt-5"><b>已经在补给区</b><p class="mt-1 opacity-70">RFID 条件成功，不再发布补给目标</p></div>
  <div v-click="3" class="mt-5"><b class="text-pb-danger">不在补给区</b><p class="mt-1 opacity-70">发布坐标为 0;0;0 的补给目标</p></div>
  <div v-click="4" class="mt-5"><b>补救后仍报告 FAILURE</b><p class="mt-1 opacity-70">阻止后面的正常导航目标</p></div>
</div>

</div>

---
layout: default
---

# 正式主树只有四个优先级步骤

```xml {all|1-2,9-10|3,8|4-5|6-7}
<KeepRunningUntilFailure>
  <ForceSuccess>
    <ReactiveSequence>
      <SubTree ID="check_game_start"/>
      <PublishSpinSpeed spin_speed="7.0"/>
      <SubTree ID="check_robot_status"/>
      <PubNav2Goal goal="4.65;-3.5;0"/>
    </ReactiveSequence>
  </ForceSuccess>
</KeepRunningUntilFailure>
```

<div class="mt-5 code-explain">
  <div v-click="1"><code>两个外层 Decorator</code><span>让整棵树持续运行</span></div>
  <div v-click="2"><code>ReactiveSequence</code><span>每轮重新检查前置条件</span></div>
  <div v-click="3"><code>比赛检查与小陀螺</code><span>先确认比赛允许继续</span></div>
  <div v-click="4"><code>状态检查与正常目标</code><span>补给需求优先于正常导航</span></div>
</div>

---
layout: default
class: p-0
hideInToc: true
---

<div class="absolute inset-0 bg-[#edf0ed]">
  <iframe
    src="http://localhost:3000"
    title="BT Lens 行为树单步实验室"
    class="h-full w-full border-0"
  ></iframe>
  <a
    href="http://localhost:3000"
    target="_blank"
    class="absolute bottom-3 right-4 rounded bg-[#14201d] px-4 py-2 text-sm text-white no-underline shadow"
  >在新标签中打开 BT Lens</a>
</div>

---
layout: default
---

# 三种场景停在不同位置

<table class="mt-10 w-full text-base">
  <thead>
    <tr><th>场景</th><th>关键状态</th><th>本轮结果</th></tr>
  </thead>
  <tbody>
    <tr v-click="1"><td>没有 GameStatus</td><td><code>IsGameStatus = FAILURE</code></td><td>发布停止命令，停在第一道门</td></tr>
    <tr v-click="2"><td>比赛中，HP = 100</td><td><code>IsStatusOK = FAILURE</code></td><td>前往补给，不发布正常目标</td></tr>
    <tr v-click="3"><td>比赛中，状态正常</td><td>两棵检查子树均成功</td><td>开启小陀螺并发布正常目标</td></tr>
  </tbody>
</table>

<div v-click="4" class="mt-12 text-xl font-serif text-center">找到第一个不能通过的状态门，就能判断本轮会停在哪里</div>

---
layout: default
---

# ReactiveSequence 每轮重新检查优先级

<div class="grid grid-cols-[1fr_auto_1fr] gap-10 mt-12 items-center">
  <div class="border-t-3 border-current/15 pt-6">
    <div class="font-mono text-sm opacity-55">第 N 次 tick</div>
    <div class="mt-5 text-xl">比赛中，状态正常</div>
    <div class="mt-3 text-lg opacity-65">导航节点可能正在 RUNNING</div>
  </div>
  <div v-click="1" class="text-5xl opacity-30">→</div>
  <div v-click="1" class="border-t-3 border-current/15 pt-6">
    <div class="font-mono text-sm opacity-55">第 N + 1 次 tick</div>
    <div class="mt-5 text-xl">比赛已经结束</div>
    <div class="mt-3 text-lg opacity-65">重新从 check_game_start 开始</div>
  </div>
</div>

<div v-click="2" class="mt-12 text-xl text-center">前置条件失败后，后面的运行中动作可能被 halt</div>
<div v-click="3" class="mt-7 text-xl font-serif text-center">Reactive 表示重新检查，不只是执行速度快</div>

---
layout: default
---

# 两个外层 Decorator 让主树持续运行

<div class="numbered-flow mt-9 text-lg">
  <div><b>01</b><span>内部 ReactiveSequence 可能返回 FAILURE、RUNNING 或 SUCCESS</span></div>
  <div v-click="1"><b>02</b><span><code>ForceSuccess</code> 把 FAILURE 改成 SUCCESS</span></div>
  <div v-click="2"><b>03</b><span><code>KeepRunningUntilFailure</code> 把孩子的 SUCCESS 变成 RUNNING</span></div>
  <div v-click="3"><b>04</b><span>主树继续等待下一轮 tick，而不是完成后退出</span></div>
</div>

<div v-click="4" class="mt-10 text-xl font-serif text-center">组合后的根节点面向整场比赛持续工作</div>

---
layout: center
class: text-center
---

# 正式主树的阅读方法

<div class="mt-9 text-2xl leading-12 text-left inline-block">
  <div v-click="1"><b class="text-pb-accent">先看层级</b>，确定父节点和执行顺序</div>
  <div v-click="2"><b class="text-pb-accent">再找状态门</b>，判断 FAILURE 会阻断什么</div>
  <div v-click="3"><b class="text-pb-accent">最后看数据</b>，确认端口连接与目标参数</div>
</div>

<div v-click="4" class="mt-12 text-lg opacity-60">下一部分：发布一次与持续运行的 C++ 节点</div>
