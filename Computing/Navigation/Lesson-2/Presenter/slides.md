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

<!--
【开场】

大家好，今天这节课讨论 PolarBear 项目里和 ROS 2、C++ 以及行为树运行时有关的机制。

这不是一节只讲“行为树长什么样”的课。我们要回答的是：ROS 消息怎样进入树，C++ 节点怎样取得数据并返回状态，XML 又怎样依据这些状态组织机器人的行为。

今天先不深入 Nav2 Action 的 Goal、Feedback、Result 和 Cancel，那一部分由另一位讲师负责。我们也不会展开攻击点算法，而是先建立能读懂整个工程的主干。

【本节目标】讲完后，大家应能沿着一条消息，从 ROS Topic 一直追到 Blackboard、C++ 节点和 XML 分支。
-->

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

<!--
这页先给大家一张代码地图，不要求现在记住路径。之后每讲一个机制，我们都会回到这些文件。

[click] `src/pb2025_sentry_behavior_server.cpp` 是入口之一。Server 负责接收 ROS 消息，并把消息保存到行为树可以读取的位置。可以先把它理解成“数据搬运和运行管理层”。

[click] Blackboard 是共享数据区。它不是一个单独的本项目文件，而是 BehaviorTree.CPP 提供的机制。Server 把数据写进去，后面的节点按键名读取。

[click] `plugins/condition/is_status_ok.cpp` 是很适合新人阅读的 C++ 节点。它读取机器人状态，检查 HP、热量、弹量，然后只返回 SUCCESS 或 FAILURE。

[click] `behavior_trees/rmul_2025.xml` 负责组合节点：先检查谁、失败后尝试什么、输出接给谁。`params/sentry_behavior.yaml` 则放运行参数，例如 tick 频率。

【强调分工】XML 不直接订阅 ROS；Condition 不决定整场策略；Server 也不负责判断 HP 是否合格。每一层只负责自己的事情。
-->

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

<!--
这里先消除一个常见误会：今天讲的行为树，不是机器学习里用来分类的决策树。

决策树通常拿到一组固定特征，沿分支走一次，输出一个分类或数值。例如输入花瓣长度，最后判断是哪一种鸢尾花。

行为树服务的是持续变化的机器人环境。它会反复被执行，机器人当前的比赛阶段、HP 或目标状态一变化，下一轮就可能走到不同分支。

所以可以把两者分别记成：决策树做“一次推断”，行为树做“持续响应”。下一页我们给这种反复执行一个准确名字：tick。
-->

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

<!--
【定义】tick 是行为树运行时向节点发出的一次执行请求。节点收到 tick 后，检查当前情况、推进一点工作，再把自己的状态返回给父节点。

一次树的 tick 从根节点开始。根节点依照控制规则选择孩子；状态再从孩子逐层传回父节点，最后根节点也得到一个状态。

本项目在 `params/sentry_behavior.yaml` 中设置 `tick_frequency: 5`。5 Hz 表示服务器计划每秒从根节点发起约五轮 tick，也就是每轮相隔约 200 ms。它不是严格实时保证，也不代表树里的每一个节点都会被访问五次。

[click] 第一轮检查时，比赛尚未开始，相关条件让控制流走到停车分支。

[click] 约 200 ms 后又进行一轮。环境没有变化，所以仍然停车。这说明 tick 不是“只判断一次”。

[click] 比赛状态消息已经更新。新一轮从根节点重新检查后，可以进入比赛中的巡逻逻辑。

[click] 后续 HP 降低，下一轮又可能改走补给分支。行为树响应的是每次 tick 当下看到的数据。

【防止误解】一次 tick 不等于执行完整棵树，也不等于完成一次导航；Sequence 或 Fallback 可能提前停止向后访问，长时任务则会跨许多轮 tick 返回 RUNNING。tick 也不是 ROS Topic 消息，而是行为树运行时内部的函数调用与状态传播。
-->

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

<!--
【先定范围】这里的状态属于行为树节点，表示节点完成本次 tick 后交给父节点的执行结果。它不是 ROS 节点状态，也不是机器人 HP 等业务状态。

当前首先显示的 `IDLE` 是“还没有开始，或者已经复位”。新创建的节点通常从这里开始。

[click] `RUNNING` 是“事情尚未做完”。例如导航已经启动，但机器人还没到达。节点应尽快返回 RUNNING，让整棵树继续工作，下次 tick 再查询进展。

[click] `SUCCESS` 表示这个节点当前目标已经满足。C++ 中常写 `return BT::NodeStatus::SUCCESS;`，白话就是“结束当前函数，并向父节点报告成功”。

[click] `FAILURE` 表示当前条件或方案不成立。它不等于程序报错，更不等于进程崩溃；在 Fallback 中，它往往只是通知父节点“请尝试下一个方案”。

[click] `SKIPPED` 表示本轮按照节点规则跳过。它是 BehaviorTree.CPP 4 中需要认识的状态，本项目的 `TickAfterTimeout` 会涉及；第一遍先记住它既不是普通成功，也不是普通失败。

【转场】单个状态不难，真正容易混淆的是状态怎样变化，以及运行中的任务为什么需要 halt。
-->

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

<!--
先顺着左图讲：节点处于 IDLE，收到 tick 后开始一次执行。如果这次就能完成，直接返回 SUCCESS 或 FAILURE；如果任务还没结束，就返回 RUNNING。后续 tick 再继续检查或推进。

图中的终态不是机器人永远固定的状态。父节点或框架准备下一次执行时，会把终态复位；所以“节点曾经 SUCCESS”不代表今后永远 SUCCESS。

[click] Condition 通常只是读取输入并完成一次判断，所以一轮 tick 就返回 SUCCESS 或 FAILURE。它不应在函数里睡眠几秒等待条件变化，否则整棵树都会被堵住。

[click] 导航等长时任务不同。第一次 tick 可以启动任务并返回 RUNNING；第二、第三次 tick 查询进展；最终再返回 SUCCESS 或 FAILURE。这就是异步动作能够跨多轮 tick 工作的方式。

[click] 如果 Reactive 父节点发现更高优先级条件变化，会停止访问原来的分支，并 halt 仍处于 RUNNING 的孩子。halt 不能只把枚举改成 IDLE，还应清理副作用，例如取消导航 Goal、停止计时器或发布零速度。本项目 `PublishTwistAction::setHaltMessage()` 会准备全零速度。

【转场】接下来要看的是：父节点收到孩子状态后，究竟怎样决定控制流。
-->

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

<!--
Sequence 可以读作“顺序”。它像一张必须按顺序完成的清单，也很像逻辑中的“并且”：所有步骤都满足，整体才成功。

[click] 孩子返回 SUCCESS，Sequence 才允许进入下一个孩子。图里的比赛状态成功后，才会继续开小陀螺。

[click] 任何一个孩子返回 FAILURE，Sequence 立即返回 FAILURE，后面的孩子本轮不会收到 tick。不是程序崩了，而是整套前置步骤无法继续。

[click] 孩子返回 RUNNING，Sequence 把 RUNNING 向上返回并等待。普通 Sequence 通常会记住运行到哪个孩子，下一轮从那里继续；具体重启策略仍要看所用节点类型。

[click] 记忆口令：Sequence 害怕失败。一个失败就足以阻止后续清单。

【提问】如果“检查机器人状态”返回 FAILURE，后面的“发布正常目标”这一轮会不会执行？答案是不会。
-->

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

<!--
Fallback 也叫 Selector，可以理解为“当前方案不行，就尝试下一个”，对应口语里的“否则”。

[click] 孩子返回 SUCCESS，表示已经找到可行方案，Fallback 立即成功，不再尝试后面的孩子。

[click] 孩子返回 FAILURE，Fallback 不会立刻整体失败，而是继续尝试下一个方案。图里 `IsStatusOK` 失败，正好可以触发补给判断或补给目标。

[click] 孩子返回 RUNNING，说明当前方案还在执行，Fallback 先向上返回 RUNNING，暂时不会启动后面的备用方案。

[click] 记忆口令：Fallback 寻找成功。只要有一个方案成功，它就成功；全部失败时才失败。

【对比强调】同一个 FAILURE 放在 Sequence 中会中断清单，放在 Fallback 中却会启动备用分支。状态本身没有完整含义，必须结合父节点读。
-->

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

<!--
ReactiveSequence 仍然遵守 Sequence 的状态规则，但下一轮 tick 会重新从前面的高优先级条件开始检查，而不是只顾着继续后面的运行中动作。

[click] 先把“前面”圈出来。行为树里越靠前的安全条件或业务条件，通常优先级越高。

[click] 因此每次新 tick 都重新检查比赛状态、机器人状态等条件。它的“Reactive”不是一句模糊的“反应很快”，而是明确的重新检查策略。

[click] 假设机器人正在导航，这时比赛结束。下一轮前置 `IsGameStatus` 失败，后面的导航分支不再继续，原来运行中的动作可能被 halt。

【工程要求】凡是具有持续副作用的动作，都要认真实现 halt：停止速度、取消请求、关掉定时器。否则树虽然切走了，旧动作还可能继续影响机器人。
-->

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

<!--
先让大家只看左边，不要立刻给答案。题目是：Fallback 的第一个孩子 `IsStatusOK` 返回 FAILURE，第二个孩子 `PubNav2Goal` 返回 SUCCESS，Fallback 最终返回什么？

[click] 现在请大家回答，并说出理由。不要只猜颜色，要套用规则：Fallback 遇到 FAILURE 会尝试下一个孩子。

[click] 答案是 SUCCESS。第一个条件失败并不是代码错误，它只是让 Fallback 进入备用方案；第二个方案成功后，Fallback 立即成功。

【追问】如果把外层 Fallback 换成 Sequence，第一项返回 FAILURE 时第二项还会不会执行？不会。这个反例能帮助大家真正区分两种父节点。

【转场】状态规则已经建立。下面先看节点读取的数据怎样进入树；完整主树和 BT Lens 演示放到后面的综合应用部分。
-->

---
layout: section
---

# ROS 数据怎样供行为树使用

先看数据路径，再看少量代码

<!--
- 核心问题：`IsStatusOK` 使用的 HP 从哪里来。
- 本段主线：Topic、Server、Blackboard、行为树节点。
- 暂不展开：ROS 2 Action、DDS、线程调度。
-->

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

<!--
- 总览：Topic → Server → Blackboard → `IsStatusOK`。

[click] - Topic：ROS 中的数据通道；示例为 `referee/robot_status`。

[click] - Server：负责订阅与接收，不负责判断 HP。

[click] - Blackboard：按键名保存最新消息，供节点读取。

[click] - `IsStatusOK`：在收到 tick 时读取数据并返回状态。

- XML 的作用稍后补充：把节点端口接到 Blackboard 键。
-->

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

<!--
- 启动阶段：建立订阅；每种消息通常只订阅一次。
- 运行阶段：消息每次到达都更新 Blackboard。
- Server 的边界：负责接收与保存，不负责业务判断。
- 选讲：`SentryBehaviorServer` 继承 `BT::TreeExecutionServer`；基类负责树的加载与循环 tick。
-->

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

<!--
- 这一页只解释一次具体调用，不展开模板函数定义。

[click] - 尖括号中的类型：`RobotStatus` 消息。

[click] - 第一个字符串：ROS Topic 名。

[click] - 第二个字符串：Blackboard 键名。

- 必须区分 Topic 与键；两者不会自动互相转换。
- 选讲：项目使用函数模板复用不同消息类型的订阅代码。
-->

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

<!--
- 回调：消息到达时自动执行的函数。

[click] - `msg`：本次收到的消息；`SharedPtr` 负责管理消息对象。

[click] - `bb_key`：当前订阅对应的 Blackboard 键。

[click] - `set(bb_key, *msg)`：写入消息对象，覆盖该键的旧值。

- 主线只需掌握 `set` 的作用。
- 选讲：`[this, bb_key]` 是 lambda 捕获列表；`*msg` 是解引用；订阅对象还需保存在成员容器中以维持生命周期。
-->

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

<!--
- 表中只保留三组代表性映射；完整列表可查 `server.cpp`。
- 左列：ROS 通信使用的 Topic。
- 中列：Blackboard 存取使用的键。
- 右列：读取数据的行为树节点。
- 重点：键名大小写、下划线和数据类型必须一致。
- 可演示：在 `server.cpp` 与 `rmul_2025.xml` 中搜索 `referee_robotStatus`。
-->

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

<!--
这页要讲的是两类数据对旧消息的需求不同。视觉检测很快就会产生下一帧，所以少收到一张旧画面通常没有关系，更重要的是尽快取得新画面，项目因此使用 `SensorDataQoS`。Costmap 不需要保存一串历史地图，但 Behavior Server 晚启动时也不希望一直等到地图再次发布，所以使用 `KeepLast(1)` 让队列只保存最新一张，使用 `transient_local` 让晚加入的订阅者有机会取得发布端保留的最新地图，再使用 `reliable` 尽量可靠地传递。可以把这一组设置记成“只留一张，但尽量把这一张交给需要它的订阅者”。需要注意，晚加入取得旧消息还要求发布端提供兼容的 `transient_local` QoS。
-->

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

<!--
- 目的：区分“创建订阅”“消息回调”“行为树 tick”。

[click] - 程序启动阶段：建立订阅，通常只执行一次。

[click] - ROS 消息到达：回调更新 Blackboard，时间不固定。

[click] - 行为树执行阶段：约 5 Hz tick，读取当时的最新值。

- 重点：ROS 消息频率与行为树 tick 频率可以不同。
- 选讲：Server 生命周期回调和 `std::optional` 留到进阶内容。
-->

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

<!--
- 本页用于检查理解和控制课程难度。
- Topic：数据通道。

[click] - Server：订阅与写入。

[click] - 节点：读取与判断。

[click] - XML：把端口连接到 Blackboard 键。
-->

---
layout: section
---

# Blackboard 与端口

XML 与 C++ 的接线方式

<!--
- 前提：Server 已将 ROS 消息写入 Blackboard。
- 本段问题：XML 怎样把数据接到 C++ 节点。
- 类比：端口是节点的接口，XML 是接线，Blackboard 保存数据。
- 顺序：XML 写法 → 端口声明 → `getInput()` → 缺失处理 → `setOutput()`。
-->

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

<!--
这页只讲一个问题：XML 等号右边告诉行为树框架，C++ 端口的数据从哪里来。等号左边的 `hp_min`、`key_port` 和 `goal` 都是节点在 C++ 中声明的端口名，可以把端口理解为节点预留的“插孔”。`hp_min="200"` 表示把固定数字 200 直接交给 `hp_min` 端口；`key_port="{@referee_robotStatus}"` 中的花括号表示从 Blackboard 取值，`@` 表示从最上层的全局 Blackboard 取值，这里取得的是 Server 持续更新的最新机器人状态；`goal="{attack_pose}"` 没有 `@`，表示使用当前这棵树或当前子树中的 Blackboard 键，通常由前一个节点写入，再由后一个节点读取。讲解时可以逐行翻译成“hp_min 接 200”“key_port 接全局机器人状态”“goal 接树内的 attack_pose”。这一页先建立读法即可，类型转换、端口声明和 `getInput()` 会在后面几页继续说明。
-->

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

<!--
- 先把整句理解为“声明一个名为 `hp_min` 的输入端口”。

[click] - `<int>` 指定端口接收整数。

[click] - `"hp_min"` 是 XML 使用的端口名。

[click] - `300` 是默认值；XML 写出 `hp_min="200"` 时会覆盖它。

[click] - `providedPorts()` 集中列出节点端口，代码位于 `plugins/condition/is_status_ok.cpp`。
-->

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

<!--
- 先把整句理解为“从 `key_port` 读取一份 RobotStatus”。

[click] - `getInput` 表示读取输入端口。

[click] - `<RobotStatus>` 指定期望的数据类型。

[click] - `"key_port"` 指定要读取的端口名。

[click] - `auto msg` 保存读取结果；数据来自 Blackboard，ROS 订阅仍由 Server 负责。
-->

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

<!--
- 先看代码的两个出口：没有数据直接返回，读取成功后再比较血量。

[click] - `!msg` 表示没有取得可用数据，`return` 会立即结束本次 tick。

[click] - `msg->current_hp` 访问当前血量；`条件 ? A : B` 根据比较结果选择状态。

[click] - FAILURE 只报告本次条件不成立，父节点负责决定后续分支。
-->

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

<!--
- `CalculateAttackPose` 用 `setOutput()` 从输出端口写出位姿。

[click] - XML 将输出端口 `goal` 接到 Blackboard 键 `{attack_pose}`。

[click] - `PubNav2Goal` 从输入端口 `goal` 读取同一个键，不需要直接调用前一个节点。

[click] - 两个 XML 属性接到同一个键，就形成“一个节点写、另一个节点读”的关系。
-->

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

<!--
- Topic `referee/robot_status` 首先送来 RobotStatus 消息。

[click] - Server 把最新消息保存到全局 Blackboard 键 `referee_robotStatus`。

[click] - XML 将 `key_port` 接到这个键。

[click] - `IsStatusOK` 在 tick 时读取数据、比较阈值并返回节点状态。

[click] - Blackboard 在消息到达和行为树 tick 之间保存最新数据。
-->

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

<!--
- 本页用于逐条复述，不补充新概念。

[click] - Tick 从根节点发起一轮执行；Reactive 节点会重新检查高优先级条件。

[click] - 节点状态把本次结果报告给父节点，FAILURE 不表示程序崩溃。

[click] - Server 接收 ROS 消息并把最新数据写入 Blackboard。

[click] - XML 端口把 Blackboard 数据接到 C++ 节点；`getInput()` 只负责读取。

[click] - 下一部分先完整拆解 `IsStatusOK` 的头文件和 `.cpp`，再用其他节点补充不同的 C++ 写法。
-->

---
layout: section
---

# 源码案例：IsStatusOK

从 XML 标签到 C++ 判断函数

<!--
- 本章把前面学过的节点状态、Blackboard 和端口放回一份真实源码中。
- 目标是看懂一个条件节点怎样声明、创建、读取数据并返回状态。
-->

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

<!--
- 一个行为树节点通常需要结合头文件、实现文件和 XML 一起阅读。

[click] - `.hpp` 声明类有哪些成员，先回答“这个节点长什么样”。

[click] - `.cpp` 提供具体实现，回答“这个节点怎样工作”。

[click] - `rmul_2025.xml` 展示节点怎样实例化以及端口怎样填写。

[click] - 先从 XML 找标签，再按注册名定位 C++，阅读路径更清楚。
-->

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

<!--
- 这一行先回答类型关系：`IsStatusOKCondition` 是项目自己定义的条件节点。

[click] - `class` 用来定义一种新的对象类型。

[click] - `IsStatusOKCondition` 是 C++ 类名，不一定等于 XML 标签名。

[click] - `: public` 表示公开继承；它可以使用 `SimpleConditionNode` 提供的行为树能力。
-->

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

<!--
- 类声明把成员分成外部接口和内部实现。

[click] - `public` 中的构造函数和 `providedPorts()` 需要让框架调用。

[click] - `private` 中的检查函数和 logger 只服务于这个类自身。

[click] - 头文件告诉编译器“有什么”，`.cpp` 再说明“怎样做”。
-->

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

<!--
- 构造函数接收节点名字和框架准备的 NodeConfig。

[click] - 两个 `IsStatusOKCondition` 分别表示类名和构造函数名，`::` 表示它属于这个类。

[click] - 冒号后是初始化列表，它把 `name`、检查函数和 `config` 交给基类。

[click] - `std::bind(..., this)` 把当前对象的 `checkRobotStatus()` 包装成框架可以调用的函数。

[click] - 构造函数体为空不代表什么都没做，关键初始化已经在冒号后完成。
-->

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

<!--
- 第一步从输入端口取得最新 RobotStatus。

[click] - 没有可靠数据时直接返回 FAILURE。

[click] - 数据存在后，再从三个端口读取判断阈值。

[click] - 三个比较分别检查血量、热量和弹量。

[click] - 最后把比较结果合并成 SUCCESS 或 FAILURE。

[click] - 构造函数中的 `std::bind` 让每次 tick 最终调用这个函数。
-->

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

<!--
- 这段代码采用保守策略，没有 RobotStatus 就不把机器人判为状态正常。

[click] - `getInput<RobotStatus>()` 读取端口，结果由 `auto msg` 保存。

[click] - `!msg` 表示读取失败，`return` 会立即结束函数并报告 FAILURE。

[click] - 当前源码中的错误日志写在 `return` 后面，因此无法执行；应将日志移动到 `return` 前面。
-->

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

<!--
- 这里先准备三个整数变量，用来保存判断阈值。

[click] - 逗号可以在同一条语句中声明多个同类型变量。

[click] - 这种 `getInput` 写法把读取到的值写入第二个参数，不返回新的数值对象。

[click] - XML 可以覆盖 `providedPorts()` 中的默认阈值。
-->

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

<!--
- 三个判断互相独立，每个结果都是 true 或 false。

[click] - `>=` 表示大于或等于，血量达到下限即可通过。

[click] - `<=` 表示小于或等于，热量不能超过上限。

[click] - 弹量同样使用 `>=` 检查最低要求。

[click] - `const bool` 表示结果是布尔值，并且计算后不再修改。
-->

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

<!--
- 这一句把三个局部判断合并成节点最终状态。

[click] - `&&` 要求三个布尔值全部为 true。

[click] - 三目运算符根据总条件选择 SUCCESS 或 FAILURE。

[click] - `return` 只报告节点结果，父节点再按照 Sequence 或 Fallback 规则处理。

[click] - 对初学者可先把三目运算读成普通的 `if / else`。
-->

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

<!--
- `providedPorts()` 返回节点全部输入端口的类型、名字和默认值。

[click] - `key_port` 默认连接全局 Blackboard 中的 `referee_robotStatus`。

[click] - `hp_min`、`heat_max` 和 `ammo_min` 分别提供三个整数阈值。

[click] - XML 中的同名属性只覆盖当前节点实例，不会修改 C++ 默认值。
-->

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

<!--
- XML 为这一处 `IsStatusOK` 节点实例填写端口。

[click] - `hp_min="200"` 覆盖 C++ 中的默认值 300，因此血量达到 200 就通过。

[click] - `heat_max` 和 `ammo_min` 当前与默认值相同，写出来主要是让配置更直观。

[click] - `key_port` 接到 Server 持续更新的全局 RobotStatus。
-->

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

<!--
- 注册代码建立 C++ 类型与 XML 标签之间的对应关系。

[click] - `BT_REGISTER_NODES` 是 BehaviorTree.CPP 识别插件的入口宏。

[click] - 模板参数给出真正创建的 C++ 类型 `IsStatusOKCondition`。

[click] - 字符串 `"IsStatusOK"` 决定 XML 标签名，两者不必相同。

[click] - 工厂看到 `<IsStatusOK>` 后，才能创建对应的 C++ 对象。
-->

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

<!--
- 调用链从 XML 标签开始，而不是从手动调用 `checkRobotStatus()` 开始。

[click] - 工厂根据注册字符串创建对象，随后执行构造函数。

[click] - 构造函数用 `std::bind` 告诉框架 tick 时要调用哪个成员函数。

[click] - `checkRobotStatus()` 通过端口名发起读取。

[click] - 框架根据 XML 接线找到 Blackboard 中的最新 RobotStatus。

[click] - 节点返回状态后，本节点工作结束，控制权回到父节点。
-->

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

<!--
- 本页复述 `IsStatusOK` 的四个组成部分。

[click] - 头文件描述这个类具有什么结构。

[click] - 构造函数把框架的 tick 接到 `checkRobotStatus()`。

[click] - 检查函数读取 Blackboard 数据、比较阈值并报告状态。

[click] - 注册代码决定 XML 标签，XML 再为节点连接端口。

[click] - 下一部分用 `IsAttacked` 补充 `switch` 和输出端口，不再逐个展开其他 Condition 节点。
-->

---
layout: section
---

# 补充案例：IsAttacked

从 Condition 状态到 OutputPort

<!--
- `IsStatusOK` 展示了输入端口和节点状态，本章用 `IsAttacked` 补上输出端口。
- 主线只关注 `switch`、`setOutput()` 和 XML 接线。
-->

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

<!--
- 第一步与 `IsStatusOK` 相同，节点先读取最新 RobotStatus。

[click] - `is_hp_deduced` 和扣血原因共同判断这次是否为装甲板受击。

[click] - 受击后根据 `armor_id` 选择一个云台方向。

[click] - `setOutput()` 把计算结果写到输出端口，供后续节点读取。

[click] - 函数还会返回 NodeStatus；状态控制流程，输出端口传递数据。
-->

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

<!--
- `switch` 适合按照一个整数选择多种处理方式。

[click] - 括号中的 `armor_id` 是选择依据，程序只进入匹配的分支。

[click] - `case 0` 把方向设为 0；`break` 处理完后离开 switch。

[click] - `M_PI_2` 表示 π/2 弧度，其他装甲板采用同样写法。

[click] - `default` 处理无效编号；这里记录警告并离开 switch。
-->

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

<!--
- 这个节点既产生数据，也报告条件是否成立。

[click] - 第一个输出端口保存俯仰角，当前实现固定写入 0.0。

[click] - 第二个输出端口保存 switch 计算出的偏航角。

[click] - `return` 返回 SUCCESS 或 FAILURE；它不会代替输出端口保存角度。
-->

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

<!--
- 这段 XML 展示输出端口怎样交给后续节点。

[click] - `IsAttacked` 的两个端口把结果写入 `gimbal_yaw` 和 `gimbal_pitch`。

[click] - 后面的节点使用相同 Blackboard 键名读取这两个角度。

[click] - 两个 C++ 节点彼此不直接调用；XML 负责接线，Blackboard 保存中间数据。
-->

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

<!--
- 本页只复述 `IsAttacked` 相比 `IsStatusOK` 新增的机制。

[click] - `switch` 把装甲板编号映射成受击方向。

[click] - `setOutput()` 把方向写入 Blackboard，后续节点按键读取。

[click] - NodeStatus 与输出数据分开传递，分别服务于控制流和数据流。

[click] - 下一部分解释 XML 中的坐标文本怎样进入 PoseStamped 类型的端口。
-->

---
layout: section
---

# 自定义类型转换

<code>"x;y;yaw"</code> 怎样变成 PoseStamped

<!--
- XML 属性只能提供文本，但 C++ 端口要求明确类型。
- 本章只讲转换原因、主要步骤和调用时机，不展开模板与四元数的底层原理。
-->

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

<!--
- XML 中的 `goal` 属性首先是一段文本，当前内容表示 x、y 和 yaw。

[click] - 项目使用 `convertFromString<PoseStamped>()` 说明这段文本的解析方法。

[click] - 转换完成后，C++ 节点取得真正的 PoseStamped 对象。

[click] - 框架已经支持 int、double 等常见类型；项目需要为 PoseStamped 规定文本格式。
-->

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

<!--
- 这三行是在 BehaviorTree.CPP 的转换机制中登记 PoseStamped 的专用规则。

[click] - `template <>` 表示为特定类型提供特殊实现，正课不展开模板匹配过程。

[click] - 返回类型说明转换结果是 `geometry_msgs::msg::PoseStamped`。

[click] - `StringView key` 接收 XML 传来的文本；框架在需要该类型时选择此函数。
-->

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

<!--
- 转换函数第一步按分号拆开输入文本。

[click] - `splitString` 把每一段保存在 `parts` 中，随后可以按下标读取。

[click] - 7 段格式直接提供三维位置和四元数。

[click] - 3 段格式更适合手写导航点，只填写 x、y 和 yaw。

[click] - 片段数量不符合两种格式时抛出异常，避免静默生成错误位姿。
-->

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

<!--
- 这一页只追踪常用的三段格式，不讨论四元数数学推导。

[click] - 第三段 yaw 先转成 double，再由 `setRPY(0, 0, yaw)` 生成方向。

[click] - 第一段和第二段分别转换为 x、y；当前格式把 z 固定为 0。

[click] - `tf2::toMsg` 把计算结果写成 ROS 消息中的 orientation。

[click] - 函数最后返回完整 PoseStamped，端口系统继续把它交给节点。
-->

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

<!--
- 调用从 XML 的 `goal` 属性开始。

[click] - `PubNav2Goal` 请求读取一个 PoseStamped 类型的 `goal` 端口。

[click] - 框架同时知道原始内容是文本、目标端口需要 PoseStamped。

[click] - 端口系统因此选择项目提供的 PoseStamped 转换特化。

[click] - 转换结果回到 `getInput()`，随后由发布节点使用。

[click] - 关键点是间接调用：业务节点只写类型化 `getInput()`，转换由框架完成。
-->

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

<!--
- 本页复述自定义类型转换的边界。

[click] - XML 继续使用紧凑、便于修改的坐标文本。

[click] - `convertFromString` 负责解析团队约定的 `x;y;yaw` 格式。

[click] - 节点最终读取的是 PoseStamped，不需要自己拆字符串。

[click] - 下一部分把节点状态、Blackboard、端口和类型转换放回正式 XML 主树。
-->

---
layout: section
---

# 正式 XML 主树

<code>rmul_2025.xml</code> 的优先级与运行路径

<!--
- 前面分别讲了状态、数据和节点代码，现在把这些机制放回正式主树。
- 阅读目标是判断每个条件失败后，主树会停在哪里、执行什么补救行为。
-->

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

<!--
- XML 标签的层级直接对应行为树的父子结构。

[click] - `BehaviorTree` 的开始与结束标签确定树的范围，`ID` 是这棵树的注册名字。

[click] - 末尾的 `/>` 表示标签内部没有子节点；`SubTree` 按 ID 引用另一棵树。

[click] - 缩进方便人阅读，真正的父子关系由标签嵌套决定；属性负责填写端口和参数。
-->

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

<!--
- 主树先检查比赛状态，前置条件不成立时不会继续后面的正常任务。

[click] - 比赛允许继续后，主树发布小陀螺速度。

[click] - 随后检查机器人状态；异常时子树负责引导机器人补给。

[click] - 前面全部成功后，才会发布正常导航目标。

[click] - 阅读 ReactiveSequence 时先按从上到下的优先级理解，不必先记住全部标签细节。
-->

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

<!--
- `check_game_start` 先判断比赛阶段和剩余时间。

[click] - 条件成功时 Fallback 立即成功，不执行右侧的停车分支。

[click] - 条件失败时 Fallback 尝试第二个孩子，依次发布停止小陀螺和底盘速度的命令。

[click] - 停车命令执行成功后，外层 `ForceFailure` 仍让子树向主树报告 FAILURE。
-->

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

<!--
- 停止命令本身可能成功，这只表示消息已经发布。

[click] - `ForceFailure` 接收孩子状态，并把最终结果改成 FAILURE。

[click] - 主 ReactiveSequence 收到 FAILURE 后立即停止，不再开启小陀螺或发布正常目标。

[click] - 这里把“补救动作是否成功”和“业务流程能否继续”分成了两个问题。
-->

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

<!--
- `check_robot_status` 先执行前面已经拆解过的 `IsStatusOK`。

[click] - 状态正常时第一个孩子成功，外层 Fallback 立即成功。

[click] - 状态异常但已经位于补给区时，内部 RFID 条件成功，不重复发布补给目标。

[click] - 状态异常且不在补给区时，内部 Fallback 发布补给导航目标。

[click] - 外层 `ForceFailure` 让补救分支最终报告 FAILURE，主树因此不会继续发布正常目标。
-->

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

<!--
- 省略部分端口后，正式主树的控制骨架只有十行。

[click] - 最外层两个 Decorator 处理根节点的持续运行状态，后面单独解释。

[click] - `ReactiveSequence` 表示下一轮 tick 仍从前面的高优先级节点重新检查。

[click] - 比赛状态门通过后，主树才发布小陀螺速度。

[click] - 机器人状态门通过后，主树才发布坐标 `4.65;-3.5;0` 的正常导航目标。
-->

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

<!--
- 演示目标：把刚讲过的正式主树结构转换成逐步发生的 tick 事件。

- 默认参数下连续点击“下一步”，先观察节点进入、返回和状态向父节点传播。

- 将比赛阶段改为非 4 后重新开始，观察比赛状态门失败以及停车分支。

- 恢复比赛中，再把 HP 改为 100，观察机器人状态门怎样转向补给分支。

- 最后恢复正常状态，确认控制流能够到达小陀螺与正常导航目标。

- 左侧是场景参数，右侧是树、卡片或 IDE 展示；工具为教学做了简化，节点语义仍以项目 XML 和 C++ 为准。
-->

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

<!--
- 这张表用于收束 BT Lens 中的三次演示。

[click] - 没有 GameStatus 时，第一道状态门失败；树发布停车命令后停止向后执行。

[click] - 比赛中但 HP 低于阈值时，第二道状态门失败；树执行补给逻辑并阻止正常导航。

[click] - 两道状态门都成功时，控制流到达最后的正常目标。

[click] - 手推主树时先找第一个 FAILURE，再按照它的父节点规则判断后续路径。
-->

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

<!--
- 第 N 次 tick 中，所有条件正常，后面的长时动作可能处于 RUNNING。

[click] - 新一轮不会直接从运行中动作继续，而是重新检查前面的比赛和机器人状态。

[click] - 高优先级条件改变时，ReactiveSequence 停止后续分支，并可能 halt 原来运行中的动作。

[click] - `Reactive` 描述的是重新检查策略，与循环频率高低不是同一个概念。
-->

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

<!--
- 内部主序列的结果会先经过 `ForceSuccess`。

[click] - `ForceSuccess` 把孩子的 FAILURE 转成 SUCCESS，RUNNING 通常保持不变。

[click] - `KeepRunningUntilFailure` 在孩子成功时返回 RUNNING，使根节点保持运行。

[click] - 因此一次分支结束不会让整棵行为树退出，服务器仍会发起后续 tick。

[click] - 这两个 Decorator 服务于根节点生命周期，子树中的 `ForceFailure` 则负责阻断低优先级任务。
-->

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

<!--
- 阅读正式 XML 时不需要从第一行开始死记所有标签。

[click] - 先根据嵌套确定控制节点、子树和叶子节点的关系。

[click] - 再找比赛状态门和机器人状态门，沿 FAILURE 路径检查补救动作和停止位置。

[click] - 控制流清楚后，再核对 Blackboard 键、固定参数和导航目标等数据连接。

[click] - 下一部分比较发布一次的节点与跨多轮 tick 的状态型节点。
-->
