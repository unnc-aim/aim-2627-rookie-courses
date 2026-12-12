// AIMROBOTICS 导航游乐场 · 主控制器
import { AudioBank } from "./audio-bank.js";
import { ModelRegistry } from "./actors-3d.js";
import { NavWorld3D } from "./world-3d.js";
import { NavMap2DRenderer } from "./nav-map-2d.js";
import { StageRecorder } from "./recorder.js";

const MODE_DOCS = {
  tf: {
    cn: "EP.01 TF2 坐标树与漂移",
    en: "ROS2 TF2 Tree (map → odom → base_link → laser_link)",
    tagline: "导航的第一课：搞懂四层坐标树！为什么里程计会越跑越偏？雷达装歪 30° 会发生什么？",
    principles: [
      "真实导航是严格闭环控制：控制器看不到上帝视角的真车位置，只能读取 TF 推算出的估计位姿 est_pose 和雷达点云来打舵！",
      "关闭 map→odom 且轮子打滑时：右屏大脑以为自己正沿绿线直走并到达终点，左屏真车却不断偏航、彻底错过目标甚至撞真墙！",
      "雷达安装偏角标错 (+30°) 时：右屏导航地图里斜墙横切进正前方道路，导致真车在空旷走廊中途就被迫急停；只有外参校准 + map→odom 闭环才能纠偏到达终点！"
    ],
    howto: "点「▶ 自动演播(3幕)」看完整对比：纯里程计打滑漂移 → 雷达外参歪 30° 点云全斜 → 开启 map→odom 绿线闭环校正！也可拖动雷达偏角滑块实时观察点云歪斜。",
    rosTag: "ROS2 TF2 · static_transform_publisher / odom / AMCL map→odom",
    goals: ["体验纯里程计打滑漂移", "把雷达歪偏30°看斜墙", "开启map→odom精准闭环"],
    cast: [
      { name: "诗歌剧", role: "真车 base_link", color: "#5ca8e6" },
      { name: "东海帝王", role: "里程计推算虚影", color: "#ec7492" }
    ],
    code: `# ROS2 REP-105 标准导航 TF 坐标树（绝不能断链或成环！）:
map                  # 全局固定世界系（由 AMCL/SLAM 发布 map->odom）
 └── odom            # 短期连续无跳变（由底盘里程计发布 odom->base_link）
      └── base_link  # 机器人底盘几何中心
           └── laser_link  # 雷达静态外参 (x, y, z, roll, pitch, yaw)

# 排坑神指令: ros2 run tf2_tools view_frames  # 一键导出 TF 树 PDF!`
  },
  slam: {
    cn: "EP.02 SLAM 建图 & AMCL 定位",
    en: "Occupancy Grid SLAM & Monte Carlo Particle Filter (AMCL)",
    tagline: "先有鸡还是先有蛋？未知迷雾用激光雷达边走边建图 (SLAM)，有图后车子不动、用 360 颗粒子撒虚拟射线猜出我在哪 (AMCL)！",
    principles: [
      "SLAM 占据栅格建图：左屏现实世界迷宫一直存在；右屏导航地图从 100% 未知迷雾 (-1) 出发，靠 120 束激光射线边走边刷出白空地 (0) 与红墙 (100)。",
      "AMCL 原地全局重定位：重定位时车子原地不动！右屏在已知地图全图撒下 360 颗位姿粒子，每颗粒子发射 16 束金色虚拟射线与真车实测 16 束绿色激光逐束比对打分！",
      "几轮静态比对重采样后，假房间粒子被全部淘汰、真车位置原地锁定——就算被黄金船「绑架瞬移」到新房间，原地一扫码似然暴跌，立刻全局重撒粒子重新锁回！"
    ],
    howto: "在【🗺️ SLAM 建图】看左屏真迷宫 vs 右屏实时画图；切到【🎯 AMCL 定位】后帝王原地不动，点「🎯 原地全局重定位」或「👣 单步射线比对」看虚拟射线比对锁定，再试「🛸 绑架测试!」！",
    rosTag: "ROS2 · slam_toolbox (Online Async) & nav2_amcl (Particle Filter)",
    goals: ["SLAM 探索覆盖 >= 90%", "AMCL 粒子收敛锁定帝王", "触发黄金船绑架重定位"],
    cast: [
      { name: "诗歌剧", role: "SLAM 建图车", color: "#5ca8e6" },
      { name: "东海帝王", role: "AMCL 定位真车", color: "#ec7492" },
      { name: "黄金船", role: "绑架测试捣蛋鬼", color: "#ef5b6c" }
    ],
    code: `# 1. 建图 (SLAM Toolbox): 射线遍历更新占据概率
#    -1(未知迷雾) --射线穿过--> 0(空地) | --射线击中--> 100(墙)
ros2 launch slam_toolbox online_async_launch.py

# 2. 定位 (AMCL 粒子滤波三步循环):
#    Predict:  x_t = motion_model(x_{t-1}, odom_delta) + noise
#    Weight:   w_i = exp(-MSE(z_real, z_particle_i) / (2*sigma^2))
#    Resample: 按权重克隆高分粒子，淘汰低分假位置（似然骤降则注入随机粒子防绑架！）`
  },
  costmap: {
    cn: "EP.03 代价地图",
    en: "Layered Costmap 2D",
    tagline: "三层代价地图叠成 0~254 连续危险分热力图 + 288 点 2D 数字雷达点云实时标红动态障碍",
    principles: [
      "代价地图不是简单的“黑墙/白地”二值图！每个格子都有 0~254 连续代价分：0=空地，1~155=高代价减速/危险区（能走但很贵），254=致命硬障碍，-1=未知迷雾。",
      "三层独立叠加合成为 Master Costmap：静态墙层 (Static) + 橙色高代价危险区 (155) + 数字雷达动态障碍层 (Obstacle)。",
      "288 点 2D 平面数字雷达全帧同步打出墙体轮廓与遮挡阴影，扫到移动的黄金船瞬间标红 254，规划路径也会随小车前进实时缩短！"
    ],
    howto: "试着勾选/取消右侧【Layer 2 高代价区 (155)】：看路径如何瞬间从直线大改道绕开橙色泥潭！再用画笔涂高代价区/硬墙，或点「▶ 自动演播」看 3 幕完整对比。",
    rosTag: "ROS2 Nav2 · Layered Costmap (Static + CostZone + Obstacle)",
    goals: ["关高层直冲撞阿船", "开关高代价区看改道", "画笔涂高代价区/墙"],
    cast: [
      { name: "诗歌剧", role: "数字雷达本车", color: "#5ca8e6" },
      { name: "黄金船", role: "动态障碍物", color: "#ef5b6c" },
      { name: "东海帝王", role: "路过队友", color: "#ec7492" }
    ],
    code: `# Nav2 costmap_2d 分层代价地图叠加 (Master = max(layers))
plugins: ["static_layer", "cost_zone_layer", "obstacle_layer"]

# 连续代价值语义（uint8 0~254）
#   0      = FREE_SPACE         安全空地
#   1..155 = COST_ZONE / BUFFER 可通行但代价极高 -> 规划器主动绕开！
#  254     = LETHAL_OBSTACLE    硬墙 & 数字雷达点云标红的黄金船
#  255(-1) = NO_INFORMATION     未知迷雾区`
  },
  inflation: {
    cn: "EP.04 膨胀层",
    en: "Inflation Layer",
    tagline: "把车身半径借给墙！太薄会贴墙蹭车，太厚直接把窄门焊死",
    principles: [
      "小车有真实底盘宽度，不是一根针；只走 0 分贴墙抄近道必蹭烂车壳！",
      "核心魔法：把车身半径加到墙上（深紫 253 内切致命区），墙变胖一圈，车就能当质点算路。",
      "再向外铺一层蓝紫渐变安全缓坡（膨胀层），引导路线自觉走走廊正中央。"
    ],
    howto: "拖动【膨胀半径 / 衰减陡峭度】滑块：拉到 0 体验底盘真实刮墙翻车；调到 4.2 丝滑居中过 6 格窄门；点「把门焊死」让深紫禁区合体封门！",
    rosTag: "ROS2 Nav2 · nav2_costmap_2d::InflationLayer",
    goals: ["贴墙蹭车翻车", "拉满把门焊死", "黄金居中过门"],
    cast: [
      { name: "诗歌剧", role: "测试底盘车", color: "#5ca8e6" }
    ],
    code: `# Nav2 膨胀层最容易踩坑的 3 个参数
robot_radius: 0.35          # 真实底盘半径 -> 深紫致命禁区 (253)
inflation_radius: 0.65      # 安全缓冲半径 -> 设太大必把窄门焊死!
cost_scaling_factor: 3.0    # 衰减坡度 -> 越大贴墙扣分越陡

# 衰减公式直觉: cost = exp(-scaling * (dist - robot_radius))`
  },
  global: {
    cn: "EP.05 全局路径规划",
    en: "Global Planner (BFS → Dijkstra → A* → Theta* → Hybrid A*)",
    tagline: "严格按机器人学发展史逐代迭代：无权搜索 → 加代价权 → 加启发剪枝 → 突破45°任意角 → 车辆运动学曲率",
    principles: [
      "1959 BFS → 1959 Dijkstra (+g)：引入代价权重，首次绕开高代价泥潭拿到最优解；→ 1968 A* (+h)：叠加启发式，同等最优下搜索提速 4×！",
      "2007 Theta* (+LOS 视线直连)：突破 A* 锁死在 8 方向 45° 锯齿折线的瓶颈，直接拉直为更短的任意角度直线（ROS2 nav2_theta_star_planner）。",
      "2008 Hybrid A* (+连续航向与转弯半径)：在 (x,y,θ) 状态空间用真实圆弧基元搜索，消灭尖折角，输出阿克曼/实车可直接跟踪的平滑轨迹（ROS2 SmacPlannerHybrid）。"
    ],
    howto: "点「🧬 五代演进连播」在同一张图上从 1959 BFS 演到 2008 Hybrid A*（灰线保留上一代原始路径，右侧五代迭代榜逐行亮灯），或点任意两代同屏 PK！",
    rosTag: "ROS2 Nav2 · NavFn → SmacPlanner2D → ThetaStar → SmacPlannerHybrid",
    goals: ["体验 BFS→Dijkstra→A*", "体验 A*→Theta* 拉直", "体验 Hybrid A* 曲率圆弧"],
    cast: [
      { name: "东海帝王", role: "A* / Theta* 任意角", color: "#ec7492" },
      { name: "诗歌剧", role: "Dijkstra / Hybrid A*", color: "#5ca8e6" },
      { name: "黄金船", role: "1代 BFS 基线", color: "#94a3b8" }
    ],
    code: `# 机器人全局路径规划五代客观演进 (全部对应真实 ROS2 Nav2 插件!):
Gen 1 (1959) BFS:       FIFO 无权盲搜          # 慢(339格) + 踩泥(代价68) + 45°锯齿
Gen 2 (1959) Dijkstra:  f = g(n)              # +代价权重 -> 绕泥最优(代价20), 仍盲搜260格
Gen 3 (1968) A*:        f = g(n) + h(n)       # +启发剪枝 -> 提速4.1×(63格), 仍留9处45°锯齿
Gen 4 (2007) Theta*:    A* + LOS 视线直连      # 破8方向束缚 -> 任意角拉直且更短(19.3步!)
Gen 5 (2008) Hybrid A*: (x,y,θ) 圆弧运动基元   # 满足最小转弯半径 -> 0尖角连续曲率(<=6°)!`
  },
  local: {
    cn: "EP.06 局部路径规划",
    en: "Local Planner / Controller (LiDAR + DWA)",
    tagline: "4.5m 数字雷达实时发现进入视距的障碍物 → 喂给 DWA 17 条动态窗口弧线平滑绕障并输出 cmd_vel",
    principles: [
      "没有雷达就没有局部避障！2D 数字雷达只感知 4.5m 局部视距内且不被遮挡的物体：圈外/盲区内的黄金船呈灰色「未探测」，一走进雷达圈瞬间打红点锁定！",
      "全局绿线像高德地图（随小车前进实时剪短），但管不了动态老六；DWA 在当前速度动态窗口内撒出 17 条平滑预测弧线，撞进新发现的红点云立刻变红淘汰 ❌。",
      "剩下安全弧线按【贴近前方绿线 + 航向顺畅 + 安全距离 + 速度平稳】打分，选中金色最优弧发给电控 /cmd_vel！"
    ],
    howto: "点「▶ 出发躲阿船!」亲眼看前方两只黄金船从灰色「未进入雷达」→ 进入 4.5m 雷达圈瞬间脉冲锁红 → DWA 实时拐弯避让！也可关掉雷达体验盲撞。",
    rosTag: "ROS2 Nav2 · Digital LiDAR (4.5m FoV) → Local Costmap → DWA → /cmd_vel",
    goals: ["关雷达/避障看飞踢", "慢动作看点云+弧线", "亲手空投阿船挡路"],
    cast: [
      { name: "诗歌剧", role: "数字雷达+DWA", color: "#5ca8e6" },
      { name: "黄金船", role: "突发老六障碍", color: "#ef5b6c" }
    ],
    code: `# 真实 ROS2 局部规划闭环（每 50ms 执行一次）:
points = digital_lidar.scan_2d(range=4.5)      # 1. 仅发现视距内且无遮挡障碍！
local_costmap.update_rolling_window(points)    # 2. 更新随车滚动局部窗口
for (v, w) in dynamic_window(cur_v, cur_w):     # 3. 受加减速约束的速度窗口
    traj = simulate_arc(robot, v, w, T=1.08s)
    if hits_lidar_points(traj, points): continue  # 红线撞点云直接淘汰
    score = -w_path*err - w_head*|dYaw| - obs_penalty(clearance) + w_vel*v
publish("/cmd_vel", Twist(linear.x=best_v, angular.z=best_w))`
  },
  bt_recovery: {
    cn: "EP.07 行为树与脱困恢复",
    en: "Nav2 Behavior Tree & Recovery Behaviors (bt_navigator)",
    tagline: "导航闭环的最后一公里：幽灵残影卡死、死胡同贴墙、阿船堵门时，机器人怎么自己脱困不摆烂？",
    principles: [
      "真实 Nav2 不是死板的 while 循环，而是由 Behavior Tree（行为树）编排：主分支执行 ComputePath → FollowPath，一旦失败立刻切入 RecoveryFallback 脱困子树！",
      "四大经典恢复动作按轻量到激进依次尝试：① ClearEntireCostmap（清掉过期幽灵残影）→ ② BackUp（安全倒车退离死角）→ ③ Spin（原地旋转 360° 雷达重扫找出口）→ ④ Wait（礼让动态行人）。",
      "通过左下角实时行为树面板，可以亲眼看到每个节点在 IDLE / RUNNING / FAILURE / SUCCESS 之间的 Tick 流转！"
    ],
    howto: "点「▶ 自动演播(3幕)」看完整对比，或切换 3 个真实卡死剧本（幽灵残影 / 死胡同贴墙 / 阿船堵门），试着关掉【开启 BT 脱困恢复】对比直接报错 Aborted 的惨状！",
    rosTag: "ROS2 Nav2 · nav2_bt_navigator & nav2_behaviors (Clear / BackUp / Spin / Wait)",
    goals: ["关闭恢复看报错中止", "ClearCostmap 清除幽灵残影", "死胡同 BackUp+Spin 脱困"],
    cast: [
      { name: "诗歌剧", role: "bt_navigator 主车", color: "#5ca8e6" },
      { name: "黄金船", role: "堵门/残影制造者", color: "#ef5b6c" }
    ],
    code: `<!-- 真实 ROS2 Nav2 默认行为树骨架 (navigate_to_pose_w_replanning_and_recovery.xml) -->
<RecoveryNode number_of_retries="6" name="NavigateRecovery">
  <PipelineSequence name="NavigateWithReplanning">
    <ComputePathToPose goal="{goal}" path="{path}" />
    <FollowPath path="{path}" controller_id="FollowPath" />
  </PipelineSequence>
  <RoundRobin name="RecoveryActions">
    <ClearEntireCostmap service_name="local_costmap/clear_entirely_local_costmap"/>
    <BackUp backup_dist="0.30" backup_speed="0.15"/>
    <Spin spin_dist="1.57"/>
    <Wait wait_duration="3"/>
  </RoundRobin>
</RecoveryNode>`
  }
};

// 记录已解锁的小目标
const unlockedGoals = {
  tf: [false, false, false],
  slam: [false, false, false],
  costmap: [false, false, false],
  inflation: [false, false, false],
  global: [false, false, false],
  local: [false, false, false],
  bt_recovery: [false, false, false]
};

const audioBank = new AudioBank();
const modelRegistry = new ModelRegistry();

const webglEl = document.getElementById("webglContainer");
const hudEl = document.getElementById("hudOverlayCanvas");
const topBannerEl = document.getElementById("topBanner");
const introCardEl = document.getElementById("introCard");
const metricsRowEl = document.getElementById("metricsRow");
const goalsRowEl = document.getElementById("goalsRow");
const castChipsEl = document.getElementById("castChips");
const dynamicControlsEl = document.getElementById("dynamicControls");
const stageBottomBarEl = document.getElementById("stageBottomBar");
const rosCodeBoxEl = document.getElementById("rosCodeBox");
const modeTaglineEl = document.getElementById("modeTagline");
const recIndicatorEl = document.getElementById("recIndicator");
const toastEl = document.getElementById("toastBar");

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
}

let world = null;
let recorder = null;

function renderIntroAndStaticUI(mode) {
  const doc = MODE_DOCS[mode];
  document.getElementById("introTitle").textContent = doc.cn;
  document.getElementById("introEn").textContent = doc.en;
  document.getElementById("introPrinciples").innerHTML = doc.principles.map(p => `<li>${p}</li>`).join("");
  document.getElementById("introHowto").textContent = doc.howto;
  document.getElementById("introRosTag").textContent = doc.rosTag;
  modeTaglineEl.textContent = doc.tagline;
  rosCodeBoxEl.textContent = doc.code;

  castChipsEl.innerHTML = doc.cast.map(c => `
    <div class="cast-chip">
      <span class="cast-dot" style="background:${c.color}"></span>
      <div><strong>${c.name}</strong><span>${c.role}</span></div>
    </div>
  `).join("");

  renderGoals(mode);
  renderModeControls(mode);
  renderBottomBar(mode);
}

function renderGoals(mode) {
  const doc = MODE_DOCS[mode];
  const flags = unlockedGoals[mode];
  goalsRowEl.innerHTML = doc.goals.map((g, i) => `
    <span class="metric-pill ${flags[i] ? "goal-done" : ""}">${flags[i] ? "⭐" : "☆"} ${g}</span>
  `).join("");
}

function renderMetrics(metrics) {
  if (!metrics || !metrics.length) return;
  metricsRowEl.innerHTML = metrics.map(m => `
    <span class="metric-pill ${m.highlight ? "pink" : ""}">${m.label} <strong>${m.val}</strong></span>
  `).join("");
}

function renderBottomBar(mode) {
  const isDemo = !!(world && world.autoDemoRunning);
  const recBtnHtml = `<button class="pill-btn" id="btnRecordVideo">${recorder && recorder.isRecording() ? "⏹ 停止并导出" : "🎬 录成视频"}</button>`;
  if (mode === "tf") {
    stageBottomBarEl.innerHTML = `
      <button class="pill-btn primary" id="btnAutoDemo">${isDemo ? "⏹ 停止演播" : "▶ 自动演播(3幕)"}</button>
      <button class="pill-btn mint" id="btnTfRun">🚗 出发巡航</button>
      <button class="pill-btn" id="btnTfDrift">💥 纯里程计漂移</button>
      <button class="pill-btn" id="btnTfSkew">🌀 雷达装歪(+30°)</button>
      <button class="pill-btn" id="btnTfCalib">✅ 闭环校准</button>
      ${recBtnHtml}
    `;
    document.getElementById("btnTfRun").onclick = () => { world.stopAutoDemo(); world.startTfRun({ reset: true }); };
    document.getElementById("btnTfDrift").onclick = () => {
      world.stopAutoDemo();
      world.sim.slipEnabled = true; world.sim.localizationEnabled = false; world.sim.laserYawOffsetDeg = 0;
      renderModeControls("tf");
      world.startTfRun({ reset: true });
    };
    document.getElementById("btnTfSkew").onclick = () => {
      world.stopAutoDemo();
      world.sim.slipEnabled = false; world.sim.localizationEnabled = true; world.sim.laserYawOffsetDeg = 30;
      renderModeControls("tf");
      world.startTfRun({ reset: true });
    };
    document.getElementById("btnTfCalib").onclick = () => {
      world.stopAutoDemo();
      world.sim.slipEnabled = true; world.sim.localizationEnabled = true; world.sim.laserYawOffsetDeg = 0;
      renderModeControls("tf");
      world.startTfRun({ reset: true });
    };
  } else if (mode === "slam") {
    const isAmcl = world && world.sim && world.sim.subMode === "amcl";
    stageBottomBarEl.innerHTML = `
      <button class="pill-btn primary" id="btnAutoDemo">${isDemo ? "⏹ 停止演播" : "▶ 自动演播(3幕)"}</button>
      <button class="pill-btn ${!isAmcl ? "mint" : ""}" id="btnSlamTab">🗺️ SLAM建图</button>
      <button class="pill-btn ${isAmcl ? "mint" : ""}" id="btnAmclTab">🎯 AMCL定位</button>
      <button class="pill-btn" id="btnSlamGo">${isAmcl ? "🎯 原地全局重定位" : "▶ 自动探索建图"}</button>
      ${isAmcl ? `<button class="pill-btn" id="btnAmclStep">👣 单步射线比对</button><button class="pill-btn" id="btnAmclKidnap">🛸 绑架测试!</button>` : ""}
      ${recBtnHtml}
    `;
    document.getElementById("btnSlamTab").onclick = () => {
      world.stopAutoDemo(); world.setSlamSubMode("slam", true); renderBottomBar("slam"); renderModeControls("slam");
    };
    document.getElementById("btnAmclTab").onclick = () => {
      world.stopAutoDemo(); world.setSlamSubMode("amcl", true); renderBottomBar("slam"); renderModeControls("slam");
    };
    document.getElementById("btnSlamGo").onclick = () => { world.stopAutoDemo(); world.startSlamAutoRun(); };
    const stepBtn = document.getElementById("btnAmclStep");
    if (stepBtn) stepBtn.onclick = () => { world.stopAutoDemo(); world.stepAmclOnce(); };
    const kidBtn = document.getElementById("btnAmclKidnap");
    if (kidBtn) kidBtn.onclick = () => { world.stopAutoDemo(); world.triggerAmclKidnap(); };
  } else if (mode === "bt_recovery") {
    stageBottomBarEl.innerHTML = `
      <button class="pill-btn primary" id="btnAutoDemo">${isDemo ? "⏹ 停止演播" : "▶ 自动演播(3幕)"}</button>
      <button class="pill-btn mint" id="btnBtStart">▶ 运行当前剧本</button>
      <button class="pill-btn" id="btnBtGhost">👻 幽灵残影</button>
      <button class="pill-btn" id="btnBtDeadend">🚧 死胡同脱困</button>
      <button class="pill-btn" id="btnBtBlocker">🚀 阿船堵门</button>
      ${recBtnHtml}
    `;
    document.getElementById("btnBtStart").onclick = () => { world.stopAutoDemo(); world.setupBtScenario(world.sim.scenario, true); };
    document.getElementById("btnBtGhost").onclick = () => { world.stopAutoDemo(); world.setupBtScenario("ghost", true); renderModeControls("bt_recovery"); };
    document.getElementById("btnBtDeadend").onclick = () => { world.stopAutoDemo(); world.setupBtScenario("deadend", true); renderModeControls("bt_recovery"); };
    document.getElementById("btnBtBlocker").onclick = () => { world.stopAutoDemo(); world.setupBtScenario("blocker", true); renderModeControls("bt_recovery"); };
  } else if (mode === "costmap") {
    stageBottomBarEl.innerHTML = `
      <button class="pill-btn primary" id="btnAutoDemo">${isDemo ? "⏹ 停止演播" : "▶ 自动演播(3幕)"}</button>
      <button class="pill-btn" id="btnCostCrash">💥 关高层盲冲撞阿船</button>
      <button class="pill-btn mint" id="btnCostSafe">📡 开全图层+雷达跑</button>
      <button class="pill-btn" id="btnCostReset">🔄 重置</button>
      ${recBtnHtml}
    `;
    document.getElementById("btnCostCrash").onclick = () => {
      world.stopAutoDemo();
      world.startCostmapCrashDemo();
      renderModeControls("costmap");
    };
    document.getElementById("btnCostSafe").onclick = () => {
      world.stopAutoDemo();
      world.startCostmapSafeDemo();
      renderModeControls("costmap");
    };
    document.getElementById("btnCostReset").onclick = () => {
      world.switchMode("costmap");
    };
  } else if (mode === "inflation") {
    stageBottomBarEl.innerHTML = `
      <button class="pill-btn primary" id="btnAutoDemo">${isDemo ? "⏹ 停止演播" : "▶ 自动演播(3幕)"}</button>
      <button class="pill-btn mint" id="btnInfRun">🚗 出发跑一圈</button>
      <button class="pill-btn" id="btnInfZero">💥 贴墙蹭车(0)</button>
      <button class="pill-btn" id="btnInfGold">✨ 黄金居中(4.2)</button>
      <button class="pill-btn" id="btnInfBlock">⛔ 把门焊死(5.4)</button>
      ${recBtnHtml}
    `;
    document.getElementById("btnInfRun").onclick = () => { world.stopAutoDemo(); world.startInflationRun(); };
    document.getElementById("btnInfZero").onclick = () => {
      world.stopAutoDemo();
      world.sim.robotRadius = 0; world.sim.inflationRadius = 0;
      world.recomputeInflation(true);
      renderModeControls("inflation");
      world.startInflationRun();
    };
    document.getElementById("btnInfGold").onclick = () => {
      world.stopAutoDemo();
      world.sim.robotRadius = 1.25; world.sim.inflationRadius = 4.2; world.sim.costScaling = 0.85;
      world.recomputeInflation(true);
      renderModeControls("inflation");
      world.startInflationRun();
    };
    document.getElementById("btnInfBlock").onclick = () => {
      world.stopAutoDemo();
      world.sim.robotRadius = 3.1; world.sim.inflationRadius = 5.4; world.sim.costScaling = 0.5;
      world.recomputeInflation(true);
      renderModeControls("inflation");
      world.startInflationRun();
    };
  } else if (mode === "global") {
    stageBottomBarEl.innerHTML = `
      <button class="pill-btn primary" id="btnAutoDemo">${isDemo ? "⏹ 停止连播" : "🧬 五代演进连播"}</button>
      <button class="pill-btn mint" id="btnGlobalRace">▶ 运行当前</button>
      <button class="pill-btn" id="btnGlobal12">① BFS→Dij</button>
      <button class="pill-btn" id="btnGlobal23">② Dij→A*</button>
      <button class="pill-btn" id="btnGlobal34">③ A*→Theta*</button>
      <button class="pill-btn" id="btnGlobal45">④ Theta*→Hybrid</button>
      ${recBtnHtml}
    `;
    document.getElementById("btnGlobalRace").onclick = () => { world.stopAutoDemo(); world.startGlobalRace(false); };
    const jumpPK = (pkMode, defaultPreset) => {
      world.stopAutoDemo();
      world.initGlobalMode({ algoMode: pkMode, preset: defaultPreset || world.sim.preset, speed: world.sim.speed });
      world.resetCamera();
      renderModeControls("global");
      world.startGlobalRace(false);
    };
    document.getElementById("btnGlobal12").onclick = () => jumpPK("pk_12", "evolution");
    document.getElementById("btnGlobal23").onclick = () => jumpPK("pk_23", world.sim.preset);
    document.getElementById("btnGlobal34").onclick = () => jumpPK("pk_34", world.sim.preset);
    document.getElementById("btnGlobal45").onclick = () => jumpPK("pk_45", world.sim.preset);
  } else if (mode === "local") {
    const s = world.sim;
    stageBottomBarEl.innerHTML = `
      <button class="pill-btn primary" id="btnLocalGo">▶ 出发躲阿船!</button>
      <button class="pill-btn" id="btnAutoDemo">${isDemo ? "⏹ 停止演播" : "🎬 自动演播"}</button>
      <button class="pill-btn ${s && s.slowMo ? "active" : ""}" id="btnLocalSlow">🔍 慢动作看弧线</button>
      <button class="pill-btn" id="btnLocalCrash">💥 关雷达盲撞</button>
      <button class="pill-btn" id="btnLocalReset">🔄 重置</button>
      ${recBtnHtml}
    `;
    document.getElementById("btnLocalGo").onclick = () => {
      world.stopAutoDemo();
      world.sim.lidarEnabled = true;
      world.sim.localEnabled = true;
      world.resetLocalRace(true);
      renderModeControls("local");
    };
    document.getElementById("btnLocalSlow").onclick = () => {
      world.sim.slowMo = !world.sim.slowMo;
      if (world.sim.slowMo) world.unlockGoal(1);
      renderBottomBar("local");
      renderModeControls("local");
    };
    document.getElementById("btnLocalCrash").onclick = () => {
      world.stopAutoDemo();
      world.sim.lidarEnabled = false;
      world.sim.localEnabled = true;
      world.sim.slowMo = false;
      world.resetLocalRace(true);
      world.setBanner("已关闭 2D 数字雷达！没有雷达点云感知，局部规划根本看不见黄金船 → 马上撞飞！");
      renderBottomBar("local");
      renderModeControls("local");
    };
    document.getElementById("btnLocalReset").onclick = () => {
      world.stopAutoDemo();
      world.sim.lidarEnabled = true;
      world.sim.localEnabled = true;
      world.sim.slowMo = false;
      world.resetLocalRace(false);
      renderBottomBar("local");
      renderModeControls("local");
    };
  }

  const autoBtn = document.getElementById("btnAutoDemo");
  if (autoBtn) {
    autoBtn.onclick = () => {
      if (world.autoDemoRunning) {
        world.stopAutoDemo(true);
        audioBank.stopAll();
        showToast("⏹ 已停止自动演播");
        return;
      }
      introCardEl.classList.add("hidden");
      world.runAutoDemo();
    };
  }
  const recBtn = document.getElementById("btnRecordVideo");
  if (recBtn) {
    recBtn.onclick = () => toggleRecordCurrentMode();
  }
}

function renderModeControls(mode) {
  const s = world.sim;
  if (!s) return;

  if (mode === "tf") {
    dynamicControlsEl.innerHTML = `
      <label class="check-line"><span>开启轮子打滑 / 里程计累积漂移 (Wheel Slip)</span><input type="checkbox" id="tfSlip" ${s.slipEnabled ? "checked" : ""}></label>
      <label class="check-line"><span>开启 map→odom 定位闭环校正 (Localization TF)</span><input type="checkbox" id="tfLoc" ${s.localizationEnabled ? "checked" : ""}></label>
      <div class="slider-item" style="margin-top:8px;">
        <div class="slider-head"><span>雷达安装偏角 laser_link yaw</span><strong id="vTfYaw">${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°</strong></div>
        <input id="slTfYaw" type="range" min="-45" max="45" step="5" value="${s.laserYawOffsetDeg}" />
      </div>
      <div class="sub-btn-grid">
        <button class="sub-btn" id="tfZeroYaw">🎯 外参归零 (0°)</button>
        <button class="sub-btn" id="tfResetPos">🔄 重置起点</button>
      </div>
    `;
    document.getElementById("tfSlip").onchange = e => { s.slipEnabled = e.target.checked; };
    document.getElementById("tfLoc").onchange = e => {
      s.localizationEnabled = e.target.checked;
      world.syncTfVisuals(0, false);
      if (s.localizationEnabled) world.unlockGoal(2);
    };
    document.getElementById("slTfYaw").oninput = e => {
      s.laserYawOffsetDeg = parseInt(e.target.value, 10);
      document.getElementById("vTfYaw").textContent = `${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°`;
      world.syncTfVisuals(0, false);
      if (Math.abs(s.laserYawOffsetDeg) >= 15) world.unlockGoal(1);
    };
    document.getElementById("tfZeroYaw").onclick = () => {
      s.laserYawOffsetDeg = 0;
      renderModeControls("tf");
      world.syncTfVisuals(0, false);
    };
    document.getElementById("tfResetPos").onclick = () => { world.initTfMode(); renderModeControls("tf"); };
  } else if (mode === "slam") {
    const isAmcl = s.subMode === "amcl";
    dynamicControlsEl.innerHTML = `
      <div class="sub-btn-grid">
        <button class="sub-btn ${!isAmcl ? "active" : ""}" id="ctlSubSlam">🗺️ SLAM 实时建图</button>
        <button class="sub-btn ${isAmcl ? "active" : ""}" id="ctlSubAmcl">🎯 AMCL 粒子定位</button>
      </div>
      ${isAmcl ? `
        <div class="sub-btn-grid" style="margin-top:8px;">
          <button class="sub-btn" id="ctlAmclStep">👣 单步静态射线比对 (车不动)</button>
          <button class="sub-btn" id="ctlAmclScatter">🎲 全图重撒 360 粒子</button>
        </div>
        <div class="sub-btn-grid" style="margin-top:8px;">
          <button class="sub-btn" id="ctlAmclKidnap">🛸 黄金船绑架测试!</button>
          <button class="sub-btn" id="ctlAmclMove">🚶 定位后移动追踪</button>
        </div>
      ` : `
        <div class="sub-btn-grid" style="margin-top:8px;">
          <button class="sub-btn" id="ctlSlamExplore">▶ 自动巡航扫全图</button>
          <button class="sub-btn" id="ctlSlamReset">🧹 清空地图回 0% 迷雾</button>
        </div>
        <p style="font-size:11.5px; color:#7d686b; margin-top:8px; line-height:1.45;">
          💡 小技巧：也可以直接<b>左键点击 3D 灰色迷雾地板</b>，让诗歌剧开着数字雷达亲自过去扫描那片区域！
        </p>
      `}
    `;
    document.getElementById("ctlSubSlam").onclick = () => {
      world.stopAutoDemo(); world.setSlamSubMode("slam", true); renderBottomBar("slam"); renderModeControls("slam");
    };
    document.getElementById("ctlSubAmcl").onclick = () => {
      world.stopAutoDemo(); world.setSlamSubMode("amcl", true); renderBottomBar("slam"); renderModeControls("slam");
    };
    if (isAmcl) {
      document.getElementById("ctlAmclStep").onclick = () => { world.stopAutoDemo(); world.stepAmclOnce(); };
      document.getElementById("ctlAmclScatter").onclick = () => {
        world.stopAutoDemo(); s.running = false; s.amclStaticAuto = false;
        s.amcl.initGlobal(); s.amcl.lastRealBeams = s.amcl.measureBeams(s.robot.x, s.robot.y, s.robot.yaw);
        s.convergedNotified = false; s.amclStats = s.amcl.getStats(s.robot);
        world.syncSlamVisuals(0, false);
        audioBank.playSfx("radar_ping", { volume: 0.45 });
        world.setBanner("🎲 已全图重撒 360 颗粒子（车子原地不动）！点「👣 单步静态射线比对」或「🎯 原地全局重定位」观察收敛！");
      };
      document.getElementById("ctlAmclKidnap").onclick = () => { world.stopAutoDemo(); world.triggerAmclKidnap(); };
      const moveBtn = document.getElementById("ctlAmclMove");
      if (moveBtn) moveBtn.onclick = () => { world.stopAutoDemo(); world.startAmclMoveTrack(); };
    } else {
      document.getElementById("ctlSlamExplore").onclick = () => { world.stopAutoDemo(); world.startSlamAutoRun(); };
      document.getElementById("ctlSlamReset").onclick = () => { world.stopAutoDemo(); world.setSlamSubMode("slam", false); };
    }
  } else if (mode === "bt_recovery") {
    dynamicControlsEl.innerHTML = `
      <label class="check-line"><span>开启 Nav2 行为树脱困恢复 (Recovery Fallback)</span><input type="checkbox" id="btRecOn" ${s.recoveryEnabled ? "checked" : ""}></label>
      <div class="sub-btn-grid" style="margin-top:8px; grid-template-columns: 1fr 1fr 1fr;">
        <button class="sub-btn ${s.scenario === "ghost" ? "active" : ""}" data-bts="ghost">👻 幽灵残影</button>
        <button class="sub-btn ${s.scenario === "deadend" ? "active" : ""}" data-bts="deadend">🚧 死胡同</button>
        <button class="sub-btn ${s.scenario === "blocker" ? "active" : ""}" data-bts="blocker">🚀 阿船堵门</button>
      </div>
      <p style="font-size:11.5px; color:#7d686b; margin-top:8px; line-height:1.45;">
        🌲 观察左下角 <b>Nav2 Behavior Tree 实时面板</b>：当主分支 <code>FollowPath</code> 变红失败时，如何自动切入 <code>Clear → BackUp → Spin → Wait</code>！
      </p>
    `;
    document.getElementById("btRecOn").onchange = e => {
      s.recoveryEnabled = e.target.checked;
      world.syncBtVisuals(0, false);
    };
    dynamicControlsEl.querySelectorAll("[data-bts]").forEach(btn => {
      btn.onclick = () => {
        world.stopAutoDemo();
        world.setupBtScenario(btn.dataset.bts, true);
        renderModeControls("bt_recovery");
      };
    });
  } else if (mode === "costmap") {
    dynamicControlsEl.innerHTML = `
      <label class="check-line"><span>Layer 1 · 静态墙层 Static (254 / -1)</span><input type="checkbox" id="cStaticLayer" ${s.enableStaticLayer ? "checked" : ""}></label>
      <label class="check-line"><span>Layer 2 · 高代价区 Cost (155 减速区)</span><input type="checkbox" id="cDangerLayer" ${s.enableDangerLayer ? "checked" : ""}></label>
      <label class="check-line"><span>Layer 3 · 动态障碍层 Obstacle (雷达标红)</span><input type="checkbox" id="cDynLayer" ${s.enableDynamicLayer ? "checked" : ""}></label>
      <label class="check-line"><span>2D 平面数字雷达点云 (288 点)</span><input type="checkbox" id="cLidar" ${s.lidarEnabled ? "checked" : ""}></label>
      <label class="check-line"><span>显示格内代价值 (0 / 155 / 254 / -1)</span><input type="checkbox" id="cShowNum" ${s.showNumbers ? "checked" : ""}></label>
      <div class="sub-btn-grid" style="margin-top:8px; grid-template-columns: 1fr 1fr 1fr;">
        <button class="sub-btn ${s.brushMode === "danger" ? "active" : ""}" data-brush="danger">⚠️ 涂155</button>
        <button class="sub-btn ${s.brushMode === "wall" ? "active" : ""}" data-brush="wall">🧱 画硬墙</button>
        <button class="sub-btn ${s.brushMode === "erase" ? "active" : ""}" data-brush="erase">🧹 橡皮擦</button>
      </div>
      <div class="sub-btn-grid" style="margin-top:8px;">
        <button class="sub-btn" id="cAddGs">🚀 再放一只黄金船</button>
        <button class="sub-btn" id="cClearWalls">🧹 恢复默认场地</button>
      </div>
    `;
    document.getElementById("cStaticLayer").onchange = e => {
      s.enableStaticLayer = e.target.checked;
      world.rebuildCostmapStaticVisuals();
      world.planCostmapPath(false);
    };
    document.getElementById("cDangerLayer").onchange = e => {
      s.enableDangerLayer = e.target.checked;
      world.rebuildCostmapStaticVisuals();
      world.planCostmapPath(false);
      world.unlockGoal(1);
      world.setBanner(
        s.enableDangerLayer
          ? "✅ 开启高代价区 (Cost=155)：虽非硬墙但代价太高 → 规划路线主动绕行！"
          : "⚡ 关闭高代价区：只看黑白墙 → 规划路线瞬间抄中路直线捷径！"
      );
    };
    document.getElementById("cDynLayer").onchange = e => {
      s.enableDynamicLayer = e.target.checked;
      world.planCostmapPath(false);
    };
    document.getElementById("cLidar").onchange = e => { s.lidarEnabled = e.target.checked; };
    document.getElementById("cShowNum").onchange = e => { s.showNumbers = e.target.checked; };
    dynamicControlsEl.querySelectorAll("[data-brush]").forEach(btn => {
      btn.onclick = () => {
        s.brushMode = btn.dataset.brush;
        renderModeControls("costmap");
      };
    });
    document.getElementById("cAddGs").onclick = () => {
      world.addExtraCostmapGoldship();
    };
    document.getElementById("cClearWalls").onclick = () => world.switchMode("costmap");
  } else if (mode === "inflation") {
    dynamicControlsEl.innerHTML = `
      <div class="slider-item">
        <div class="slider-head"><span>膨胀安全半径 inflation_radius</span><strong id="vInfR">${s.inflationRadius.toFixed(1)} 格</strong></div>
        <input id="slInfR" type="range" min="0" max="6.5" step="0.1" value="${s.inflationRadius}" />
      </div>
      <div class="slider-item">
        <div class="slider-head"><span>车体半径 robot_radius (紫色致命区)</span><strong id="vRobR">${s.robotRadius.toFixed(2)} 格</strong></div>
        <input id="slRobR" type="range" min="0" max="3.5" step="0.05" value="${s.robotRadius}" />
      </div>
      <div class="slider-item">
        <div class="slider-head"><span>衰减陡峭度 cost_scaling</span><strong id="vScale">${s.costScaling.toFixed(2)}</strong></div>
        <input id="slScale" type="range" min="0.25" max="2.5" step="0.05" value="${s.costScaling}" />
      </div>
    `;
    const bind = (id, key, labelId, suffix, fix = 1) => {
      document.getElementById(id).oninput = e => {
        s[key] = parseFloat(e.target.value);
        document.getElementById(labelId).textContent = s[key].toFixed(fix) + suffix;
        world.recomputeInflation(false);
      };
    };
    bind("slInfR", "inflationRadius", "vInfR", " 格", 1);
    bind("slRobR", "robotRadius", "vRobR", " 格", 2);
    bind("slScale", "costScaling", "vScale", "", 2);
  } else if (mode === "global") {
    const rec = (world.globalEvoRecords && world.globalEvoRecords[s.preset]) || {};
    const evoRows = [
      { key: "bfs",          name: "1代 BFS (1959)",       formula: "FIFO",     delta: "无权图基线：不看代价、无启发盲搜、45°折线" },
      { key: "dijkstra",     name: "2代 Dijkstra (1959)",  formula: "f=g",      delta: "▲ 迭代① [+代价权重 g]：首次绕开高代价泥潭拿到最优" },
      { key: "astar",        name: "3代 A* (1968)",        formula: "g+h",      delta: "▲ 迭代② [+启发函数 h]：同等最优且探索格数骤降 4×" },
      { key: "theta_star",   name: "4代 Theta* (2007)",    formula: "+LOS",     delta: "▲ 迭代③ [+视线直连]：突破 45° 锯齿，任意角拉直更短" },
      { key: "hybrid_astar", name: "5代 Hybrid A* (2008)", formula: "(x,y,θ)",  delta: "🏆 迭代④ [+运动学曲率]：消灭尖角，实车圆弧可直接跟踪" }
    ];
    const ladderHtml = evoRows.map(row => {
      const r = rec[row.key];
      const isCur = s.algoMode === row.key;
      let statText = "点击实测 ▶";
      let statCls = "";
      if (r) {
        if (row.key === "bfs") {
          statText = `搜${r.explored} · 代价${r.cost.toFixed(0)}`;
          statCls = r.mudCells > 0 ? "bad" : "warn";
        } else if (row.key === "dijkstra") {
          statText = `搜${r.explored} · 代价${r.cost.toFixed(0)}`;
          statCls = "warn";
        } else if (row.key === "astar") {
          statText = `搜${r.explored} · ${r.turns}折点`;
          statCls = "warn";
        } else if (row.key === "theta_star") {
          statText = `${r.geom}步 · ${r.turns}折点`;
          statCls = "good";
        } else {
          statText = `0尖角 · 折角${r.maxDeg}°`;
          statCls = "good";
        }
      }
      return `
        <button class="evo-step ${isCur ? "active" : ""} ${row.key === "hybrid_astar" ? "best" : ""} ${r ? "done" : ""}" data-evo="${row.key}">
          <div class="evo-step-top">
            <span class="evo-step-name">${row.name} <span class="evo-formula">${row.formula}</span></span>
            <span class="evo-step-stats ${statCls}">${statText}</span>
          </div>
          <div class="evo-step-delta">${row.delta}</div>
        </button>
      `;
    }).join("");

    dynamicControlsEl.innerHTML = `
      <div class="evo-ladder" id="evoLadderBox">${ladderHtml}</div>
      <div class="sub-btn-grid">
        <button class="sub-btn ${s.algoMode === "pk_12" ? "active" : ""}" data-ga="pk_12">① BFS→Dij</button>
        <button class="sub-btn ${s.algoMode === "pk_23" ? "active" : ""}" data-ga="pk_23">② Dij→A*</button>
        <button class="sub-btn ${s.algoMode === "pk_34" ? "active" : ""}" data-ga="pk_34">③ A*→Theta*</button>
        <button class="sub-btn ${s.algoMode === "pk_45" ? "active" : ""}" data-ga="pk_45">④ Theta*→Hybrid</button>
      </div>
      <div class="sub-btn-grid" style="margin-top:8px; grid-template-columns: 1fr 1fr 1fr;">
        <button class="sub-btn ${s.preset === "evolution" ? "active" : ""}" data-gm="evolution">🧬 五代总考场</button>
        <button class="sub-btn ${s.preset === "angle_curve" ? "active" : ""}" data-gm="angle_curve">📐 任意角曲率</button>
        <button class="sub-btn ${s.preset === "u_trap" ? "active" : ""}" data-gm="u_trap">🧱 U型阻挡</button>
      </div>
      <div class="slider-item" style="margin-top:10px;">
        <div class="slider-head"><span>搜索水波演示速度</span><strong id="vGSpd">${s.speed.toFixed(1)}x</strong></div>
        <input id="slGSpd" type="range" min="0.8" max="5" step="0.2" value="${s.speed}" />
      </div>
    `;
    dynamicControlsEl.querySelectorAll("[data-evo]").forEach(btn => {
      btn.onclick = () => {
        world.stopAutoDemo();
        const keepGhost = !!(world.globalLastSinglePath && world.globalLastSinglePath.preset === s.preset && world.globalLastSinglePath.algo !== btn.dataset.evo);
        world.initGlobalMode({ algoMode: btn.dataset.evo, preset: s.preset, speed: s.speed, keepGhost });
        world.resetCamera();
        renderModeControls("global");
        world.startGlobalRace(keepGhost);
      };
    });
    dynamicControlsEl.querySelectorAll("[data-ga]").forEach(btn => {
      btn.onclick = () => {
        world.stopAutoDemo();
        world.initGlobalMode({ algoMode: btn.dataset.ga, preset: s.preset, speed: s.speed });
        world.resetCamera();
        renderModeControls("global");
        world.startGlobalRace(false);
      };
    });
    dynamicControlsEl.querySelectorAll("[data-gm]").forEach(btn => {
      btn.onclick = () => {
        world.stopAutoDemo();
        world.initGlobalMode({ algoMode: s.algoMode, preset: btn.dataset.gm, speed: s.speed });
        renderModeControls("global");
      };
    });
    document.getElementById("slGSpd").oninput = e => {
      s.speed = parseFloat(e.target.value);
      document.getElementById("vGSpd").textContent = s.speed.toFixed(1) + "x";
    };
  } else if (mode === "local") {
    dynamicControlsEl.innerHTML = `
      <label class="check-line"><span>开启 2D 数字雷达感知（局部点云+窗口）</span><input type="checkbox" id="lLidar" ${s.lidarEnabled ? "checked" : ""}></label>
      <label class="check-line"><span>开启 DWA 动态窗口避障（关闭则死跟绿线）</span><input type="checkbox" id="lEnable" ${s.localEnabled ? "checked" : ""}></label>
      <label class="check-line"><span>0.25x 慢动作特写（看清点云与 17 条弧线）</span><input type="checkbox" id="lSlow" ${s.slowMo ? "checked" : ""}></label>
      <div class="slider-item" style="margin-top:8px;">
        <div class="slider-head"><span>避障安全权重 w_obs</span><strong id="vWObs">${s.wObs.toFixed(1)}</strong></div>
        <input id="slWObs" type="range" min="0.6" max="5.5" step="0.1" value="${s.wObs}" />
      </div>
      <div class="slider-item">
        <div class="slider-head"><span>小车最大线速度 max_v</span><strong id="vMaxV">${s.maxV.toFixed(1)} m/s</strong></div>
        <input id="slMaxV" type="range" min="1.6" max="4.5" step="0.1" value="${s.maxV}" />
      </div>
      <div class="sub-btn-grid">
        <button class="sub-btn" id="lDropGs">🚀 空投野生阿船</button>
        <button class="sub-btn" id="lClearGs">🧹 清空障碍</button>
      </div>
    `;
    document.getElementById("lLidar").onchange = e => {
      s.lidarEnabled = e.target.checked;
      world.setBanner(
        s.lidarEnabled
          ? "✅ 已开启 2D 数字雷达！4.5m 局部滚动窗口只发现进入视距且不被遮挡的障碍！"
          : "⚠️ 已关闭数字雷达！没了雷达点云，局部规划看不见任何黄金船障碍！"
      );
      if (!s.running && !s.crashed) world.syncLocalLidarAndDWA(0, false);
    };
    document.getElementById("lEnable").onchange = e => {
      s.localEnabled = e.target.checked;
      if (!s.running && !s.crashed) world.syncLocalLidarAndDWA(0, false);
    };
    document.getElementById("lSlow").onchange = e => {
      s.slowMo = e.target.checked;
      if (s.slowMo) world.unlockGoal(1);
      renderBottomBar("local");
    };
    document.getElementById("slWObs").oninput = e => {
      s.wObs = parseFloat(e.target.value);
      document.getElementById("vWObs").textContent = s.wObs.toFixed(1);
    };
    document.getElementById("slMaxV").oninput = e => {
      s.maxV = parseFloat(e.target.value);
      document.getElementById("vMaxV").textContent = s.maxV.toFixed(1) + " m/s";
    };
    document.getElementById("lDropGs").onclick = () => {
      let rx = Math.max(-4.5, Math.min(5.2, s.robot.x + 3.2 + Math.random() * 1.6));
      let ry = (Math.random() - 0.5) * 3.0;
      if (Math.hypot(rx - s.robot.x, ry - s.robot.y) < 2.2) rx = Math.min(5.5, s.robot.x + 2.8);
      const ob = world.spawnGoldshipObstacle(rx, ry, (Math.random() > 0.5 ? 1 : -1) * 1.2, "空降黄金船!");
      ob.actor.say("🤪 空降拦路！", "#ef5b6c", 1.8);
      audioBank.playRoleVoice("goldship", "curious", { priority: 2, cooldownMs: 300 });
      world.unlockGoal(2);
      if (!s.running && !s.crashed) world.syncLocalLidarAndDWA(0, false);
    };
    document.getElementById("lClearGs").onclick = () => { world.clearLocalObstacles(); };
  }
}

function stopRecordingIfActive(showTip = true) {
  if (!recorder || !recorder.isRecording()) return false;
  world.recordingOverlay = false;
  world.stopAutoDemo();
  recorder.stop();
  recIndicatorEl.classList.remove("visible");
  renderBottomBar(world.mode);
  if (showTip) showToast("✅ 视频已停止并导出下载 (.webm，可直接插 PPT 或导入剪映)！");
  return true;
}

function toggleRecordCurrentMode() {
  audioBank.ensureContext();
  if (stopRecordingIfActive(true)) return;

  introCardEl.classList.add("hidden");
  world.recordingOverlay = true;
  const fname = `AIMROBOTICS-${world.mode}-3d-demo.webm`;
  const ok = recorder.start(fname);
  if (!ok) {
    showToast("❌ 当前浏览器不支持 MediaRecorder 录制");
    world.recordingOverlay = false;
    return;
  }
  recIndicatorEl.classList.add("visible");
  renderBottomBar(world.mode);
  showToast("🎬 开始录制当前章节自动演播（含真实音效），演完自动下载！");

  world.runAutoDemo(() => {
    if (recorder.isRecording()) {
      setTimeout(() => {
        if (recorder.isRecording()) {
          stopRecordingIfActive(false);
          showToast("✅ 本章科普视频已自动导出下载！");
        }
      }, 900);
    }
  });
}

// ==================== 启动初始化 ====================
async function bootstrap() {
  await modelRegistry.preloadSprites();
  const autoLoadedModels = await modelRegistry.autoLoadFolderModels();
  for (const [role, fname] of Object.entries(autoLoadedModels)) {
    const el = document.getElementById(`modelStatus-${role}`);
    if (el) el.textContent = `已加载 3D：${fname}`;
  }

  const loadedAudio = await audioBank.preloadAll();
  document.getElementById("audioCountBadge").textContent = `${loadedAudio.length} 条原声就绪`;

  world = new NavWorld3D(webglEl, hudEl, modelRegistry, audioBank, {
    onBanner: (txt) => { topBannerEl.textContent = txt; },
    onMetrics: (m) => renderMetrics(m),
    onStateUpdate: (summary) => {
      if (!world) return;
      const m = (summary && summary.mode) || world.mode;
      renderModeControls(m);
      renderBottomBar(m);
    },
    onEvoUpdate: () => {
      if (!world || world.mode !== "global") return;
      renderModeControls("global");
    },
    onGoalUnlock: (mode, idx) => {
      if (!unlockedGoals[mode][idx]) {
        unlockedGoals[mode][idx] = true;
        renderGoals(mode);
        showToast(`⭐ 解锁小目标：${MODE_DOCS[mode].goals[idx]}！`);
      }
    }
  });

  const navMapCanvasEl = document.getElementById("navMapCanvas");
  const navMapRenderer = new NavMap2DRenderer(navMapCanvasEl, {
    titleEl: document.getElementById("navMapTitle"),
    badgeEl: document.getElementById("navMapBadge"),
    legendEl: document.getElementById("navMapLegend"),
    diffEl: document.getElementById("navMapDiff")
  });
  world.setNavMapRenderer(
    navMapRenderer,
    document.getElementById("navMapHudCanvas"),
    document.getElementById("navMapHudWrap")
  );

  recorder = new StageRecorder(() => world.getWebglCanvas(), () => hudEl, audioBank, () => navMapCanvasEl);
  renderIntroAndStaticUI("tf");
  world.resetCamera(true);

  // 全局首次交互静默唤醒 AudioContext（避免浏览器自动播放拦截策略）
  const unlockAudio = () => audioBank.ensureContext();
  window.addEventListener("pointerdown", unlockAudio, { once: true });
  window.addEventListener("keydown", unlockAudio, { once: true });

  // 4 大模式卡片切换
  document.querySelectorAll(".mode-card").forEach(btn => {
    btn.onclick = () => {
      const m = btn.dataset.mode;
      stopRecordingIfActive(true);
      document.querySelectorAll(".mode-card").forEach(b => b.classList.toggle("active", b === btn));
      world.switchMode(m);
      renderIntroAndStaticUI(m);
      introCardEl.classList.remove("hidden");
    };
  });

  // 顶部/卡片按钮
  document.getElementById("btnHelpToggle").onclick = () => introCardEl.classList.toggle("hidden");
  document.getElementById("btnCardStart").onclick = () => {
    audioBank.ensureContext();
    introCardEl.classList.add("hidden");
    audioBank.playRoleVoice(world.getLeadRole(), "start", { priority: 3 });
  };
  document.getElementById("btnCardAutoDemo").onclick = () => {
    audioBank.ensureContext();
    introCardEl.classList.add("hidden");
    world.runAutoDemo();
  };
  document.getElementById("btnResetCam").onclick = () => world.resetCamera();
  const stagePaneEl = document.getElementById("stagePane");
  const btnToggleNavMap = document.getElementById("btnToggleNavMap");
  if (btnToggleNavMap && stagePaneEl) {
    btnToggleNavMap.onclick = () => {
      const nextOpen = stagePaneEl.classList.contains("single-view");
      stagePaneEl.classList.toggle("single-view", !nextOpen);
      btnToggleNavMap.classList.toggle("active", nextOpen);
      btnToggleNavMap.textContent = nextOpen ? "◫ 双地图: 开" : "◫ 双地图: 关";
      world.setDualMapOpen(nextOpen);
      showToast(nextOpen ? "🗺️ 已开启双屏对照（左现实 3D ｜ 右 RViz 导航地图）" : "🌍 已切换为全屏现实 3D 视角");
    };
  }

  // 音效板点击试听（独占语音通道：快速连点自动平滑淡出上一条，绝不叠音！）
  document.querySelectorAll(".sfx-chip").forEach(chip => {
    chip.onclick = () => {
      audioBank.play(chip.dataset.sfx, { cooldownMs: 0, priority: 5, force: true });
    };
  });

  // 设置模态框
  const modal = document.getElementById("settingsModal");
  document.getElementById("btnOpenSettings").onclick = () => modal.classList.add("open");
  document.getElementById("btnCloseSettings").onclick = () => modal.classList.remove("open");
  modal.onclick = e => { if (e.target === modal) modal.classList.remove("open"); };

  document.getElementById("volSlider").oninput = e => {
    const v = parseInt(e.target.value, 10);
    document.getElementById("volVal").textContent = `${v}%`;
    audioBank.setVolume(v / 100);
  };
  document.getElementById("chkSoundOn").onchange = e => audioBank.setEnabled(e.target.checked);
  document.getElementById("chkChassis").onchange = e => {
    modelRegistry.setUseCarChassis(e.target.checked);
    document.getElementById("chassisBadge").textContent = e.target.checked ? "战车模式" : "小马娘跑步";
  };

  // 上传真实 .glb / .vrm / .fbx 3D 角色模型
  document.querySelectorAll("[data-role-model]").forEach(inp => {
    inp.onchange = async e => {
      const file = e.target.files[0];
      if (!file) return;
      const role = inp.dataset.roleModel;
      const st = document.getElementById(`modelStatus-${role}`);
      st.textContent = "加载中...";
      try {
        const name = await modelRegistry.loadModelFromFile(role, file);
        st.textContent = `✅ 已加载：${name}`;
        showToast(`🎉 ${role} 真实 3D 模型加载成功！`);
      } catch (err) {
        console.error(err);
        st.textContent = "❌ 解析失败，请换 .glb/.vrm";
        showToast("模型加载失败，请确认文件为标准 .glb / .vrm / .fbx");
      }
    };
  });

  // 上传自定义 MP3 / WAV 音频
  document.getElementById("customAudioFile").onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const key = document.getElementById("customAudioKey").value;
    try {
      await audioBank.loadCustomFile(key, file);
      audioBank.play(key, { cooldownMs: 0, priority: 5, force: true });
      showToast(`🎵 已替换音效 [${key}] -> ${file.name}`);
    } catch (err) {
      showToast("❌ 音频解码失败，请上传标准 MP3/WAV");
    }
  };
}

bootstrap();
