// AIMROBOTICS 3D 导航游乐场 · 新增 3 大 ROS2 Nav2 核心链路章节（全几何零穿模 + 零标签堆叠版）：
// EP.01 TF2 坐标树与漂移 (tf) | EP.02 SLAM 实时建图与 AMCL 粒子滤波定位 (slam) | EP.07 行为树与脱困恢复 (bt_recovery)
import * as THREE from "three";
import { Actor3D } from "./actors-3d.js";
import {
  COST_FREE,
  COST_LETHAL,
  COST_UNKNOWN,
  createGrid,
  castGridRay,
  minDistanceToWalls,
  updateSlamGrid,
  AMCLParticleFilter,
  computeTFChain,
  StepPlanner,
  resamplePolyline,
  smoothPath
} from "./algo-core.js";

const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();

function makeLabelSprite(text, bgHex = "#ffffff", borderHex = "#ec7492", textHex = "#3b2d2f") {
  const c = document.createElement("canvas");
  c.width = 300;
  c.height = 72;
  const ctx = c.getContext("2d");
  ctx.fillStyle = bgHex;
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(10, 10, 280, 52, 26);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = textHex;
  ctx.font = "900 22px Consolas, 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 150, 37);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(1.85, 0.44, 1);
  sp.renderOrder = 22;
  return sp;
}

function updateLabelSprite(sprite, text, bgHex = "#ffffff", borderHex = "#ec7492", textHex = "#3b2d2f") {
  if (!sprite || !sprite.material) return;
  const next = makeLabelSprite(text, bgHex, borderHex, textHex);
  if (sprite.material.map) sprite.material.map.dispose();
  sprite.material.map = next.material.map;
  sprite.material.needsUpdate = true;
  next.material.dispose();
}

// 构造精致 3D RGB 坐标轴小构件（X红 / Y绿 / Z蓝 + 可选坐标系标签牌）
function createAxisGizmo(label = "", borderHex = "#ec7492", scale = 1.0, labelY = 1.05) {
  const g = new THREE.Group();
  const makeArrow = (dir, len, colorHex) => {
    const grp = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032 * scale, 0.032 * scale, len * 0.78, 8),
      new THREE.MeshBasicMaterial({ color: colorHex })
    );
    shaft.position.y = len * 0.39;
    const head = new THREE.Mesh(
      new THREE.ConeGeometry(0.078 * scale, len * 0.28, 10),
      new THREE.MeshBasicMaterial({ color: colorHex })
    );
    head.position.y = len * 0.88;
    grp.add(shaft, head);
    if (dir === "x") grp.rotation.z = -Math.PI / 2;
    else if (dir === "z") grp.rotation.x = Math.PI / 2;
    return grp;
  };
  g.add(makeArrow("x", 0.95 * scale, 0xf43f5e)); // X 前向（珊瑚红）
  g.add(makeArrow("z", 0.85 * scale, 0x10b981)); // Y 侧向（薄荷绿，3D 地面对应 Z）
  g.add(makeArrow("y", 0.78 * scale, 0x3b82f6)); // Z 朝上（天空蓝）
  const originDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.08 * scale, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0x3b2d2f })
  );
  g.add(originDot);
  let sp = null;
  if (label) {
    sp = makeLabelSprite(label, "#ffffff", borderHex);
    sp.position.set(0, labelY * scale, 0);
    g.add(sp);
  }
  g.userData.labelSprite = sp;
  return g;
}

function makeLineSegment(colorHex, dashed = false) {
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.16, 0),
    new THREE.Vector3(0.01, 0.16, 0)
  ]);
  const mat = dashed
    ? new THREE.LineDashedMaterial({ color: colorHex, dashSize: 0.25, gapSize: 0.16, transparent: true, opacity: 0.92 })
    : new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.95 });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  line.renderOrder = 10;
  return line;
}

function updateLineSegment(line, p1, p2) {
  const arr = line.geometry.attributes.position.array;
  arr[0] = p1.x; arr[1] = p1.y; arr[2] = p1.z;
  arr[3] = p2.x; arr[4] = p2.y; arr[5] = p2.z;
  line.geometry.attributes.position.needsUpdate = true;
  if (line.material.isLineDashedMaterial) line.computeLineDistances();
}

// 为任何栅格地图自动生成带近墙温和软缓冲的代价图，确保角色沿走廊正中央行走、绝不擦墙角穿模！
function buildWallBufferedCostGrid(wallGrid, nearCost = 48, midCost = 14) {
  const rows = wallGrid.length;
  const cols = wallGrid[0].length;
  const out = wallGrid.map(row => row.slice());
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (wallGrid[r][c] >= COST_LETHAL) continue;
      let minD = 99;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && wallGrid[rr][cc] >= COST_LETHAL) {
            const d = Math.hypot(dr, dc);
            if (d < minD) minD = d;
          }
        }
      }
      if (minD <= 1.45) out[r][c] = Math.max(out[r][c], nearCost);
      else if (minD <= 2.25) out[r][c] = Math.max(out[r][c], midCost);
    }
  }
  return out;
}

// 使用带离墙缓冲的 A* 串联多段巡航航点 + 离墙安全推回校验，数学保证 100% 零穿墙！
function buildSafeChainedRoute(wallGrid, waypoints, stepSpacing = 0.28, minClearCells = 0.85) {
  const rows = wallGrid.length;
  const cols = wallGrid[0].length;
  const costGrid = buildWallBufferedCostGrid(wallGrid, 52, 16);
  const full = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const s = { r: Math.max(1, Math.min(rows - 2, Math.floor(waypoints[i].y))), c: Math.max(1, Math.min(cols - 2, Math.floor(waypoints[i].x))) };
    const g = { r: Math.max(1, Math.min(rows - 2, Math.floor(waypoints[i + 1].y))), c: Math.max(1, Math.min(cols - 2, Math.floor(waypoints[i + 1].x))) };
    const pl = new StepPlanner(costGrid, s, g, { algo: "astar", useCost: true, costWeight: 1.0 });
    pl.solveAll();
    if (!pl.found || pl.path.length < 2) continue;
    const seg = smoothPath(pl.path, 2);
    for (let k = (full.length > 0 ? 1 : 0); k < seg.length; k++) {
      full.push(seg[k]);
    }
  }
  const dense = resamplePolyline(full, stepSpacing);
  // 离墙法向保护推回（防止圆角平滑轻微内切靠近墙角）
  for (let i = 0; i < dense.length; i++) {
    const p = dense[i];
    const d0 = minDistanceToWalls(p.x, p.y, wallGrid);
    if (d0 < minClearCells) {
      let pushX = 0, pushY = 0;
      const cr = Math.floor(p.y), cc = Math.floor(p.x);
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const rr = cr + dr, ccc = cc + dc;
          if (rr >= 0 && rr < rows && ccc >= 0 && ccc < cols && wallGrid[rr][ccc] >= COST_LETHAL) {
            const dx = p.x - (ccc + 0.5), dy = p.y - (rr + 0.5);
            const d = Math.hypot(dx, dy);
            if (d > 1e-4 && d < 1.8) {
              const w = (1.8 - d) / d;
              pushX += dx * w;
              pushY += dy * w;
            }
          }
        }
      }
      const plen = Math.hypot(pushX, pushY);
      if (plen > 1e-4) {
        const shift = minClearCells - d0 + 0.06;
        p.x += (pushX / plen) * shift;
        p.y += (pushY / plen) * shift;
      }
    }
  }
  return dense;
}

// SLAM 真实乐观规划器：严格只读机器人已扫描的 knownGrid（绝不偷看 trueGrid！），未知迷雾(-1)乐观可通，已扫出红墙(254)避障居中！
function planSlamOnKnownGrid(knownGrid, startPose, goalPos, stepSpacing = 0.28) {
  const rows = knownGrid.length;
  const cols = knownGrid[0].length;
  const costGrid = createGrid(rows, cols, COST_FREE);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (knownGrid[r][c] >= COST_LETHAL) {
        costGrid[r][c] = COST_LETHAL;
      } else if (knownGrid[r][c] === COST_UNKNOWN) {
        costGrid[r][c] = 18; // 未知迷雾允许乐观探索，但略微偏好已知安全通道
      }
    }
  }
  // 仅对“已经雷达扫出的墙体”施加近墙居中缓冲代价，绝不偷看未探测的墙！
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (costGrid[r][c] >= COST_LETHAL) continue;
      let minD = 99;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && knownGrid[rr][cc] >= COST_LETHAL) {
            const d = Math.hypot(dr, dc);
            if (d < minD) minD = d;
          }
        }
      }
      if (minD <= 1.42) costGrid[r][c] = Math.max(costGrid[r][c], 72);
      else if (minD <= 2.2) costGrid[r][c] = Math.max(costGrid[r][c], 26);
    }
  }

  const sc = Math.max(1, Math.min(cols - 2, Math.floor(startPose.x)));
  const sr = Math.max(1, Math.min(rows - 2, Math.floor(startPose.y)));
  const gc = Math.max(1, Math.min(cols - 2, Math.floor(goalPos.x)));
  const gr = Math.max(1, Math.min(rows - 2, Math.floor(goalPos.y)));
  costGrid[sr][sc] = COST_FREE;
  if (costGrid[gr][gc] >= COST_LETHAL) return { found: false, route: [] };

  const pl = new StepPlanner(costGrid, { r: sr, c: sc }, { r: gr, c: gc }, { algo: "astar", useCost: true, costWeight: 1.0 });
  pl.solveAll();
  if (!pl.found || pl.path.length < 2) return { found: false, route: [] };
  const rawPts = [{ x: startPose.x, y: startPose.y }, ...smoothPath(pl.path.slice(1), 2)];
  const dense = resamplePolyline(rawPts, stepSpacing);
  // 温和推离已知墙体边缘，防止平滑拐角擦边
  for (let i = 1; i < dense.length; i++) {
    const p = dense[i];
    const d0 = minDistanceToWalls(p.x, p.y, knownGrid);
    if (d0 < 0.85) {
      let pushX = 0, pushY = 0;
      const cr = Math.floor(p.y), cc = Math.floor(p.x);
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const rr = cr + dr, ccc = cc + dc;
          if (rr >= 0 && rr < rows && ccc >= 0 && ccc < cols && knownGrid[rr][ccc] >= COST_LETHAL) {
            const dx = p.x - (ccc + 0.5), dy = p.y - (rr + 0.5);
            const d = Math.hypot(dx, dy);
            if (d > 1e-4 && d < 1.8) {
              const w = (1.8 - d) / d;
              pushX += dx * w;
              pushY += dy * w;
            }
          }
        }
      }
      const plen = Math.hypot(pushX, pushY);
      if (plen > 1e-4) {
        const shift = 0.85 - d0 + 0.05;
        p.x += (pushX / plen) * shift;
        p.y += (pushY / plen) * shift;
      }
    }
  }
  return { found: true, route: dense };
}

// 检查当前路径前方是否刚被新扫描出的墙体（knownGrid）挡住或擦边
function isRouteBlockedOnGrid(route, fromIdx, grid, minClear = 0.78) {
  if (!route || route.length < 2) return true;
  const startI = Math.max(0, Math.floor(fromIdx));
  for (let i = startI; i < route.length; i++) {
    const p = route[i];
    const r = Math.floor(p.y), c = Math.floor(p.x);
    if (r < 0 || r >= grid.length || c < 0 || c >= grid[0].length) return true;
    if (grid[r][c] >= COST_LETHAL) return true;
    if (minDistanceToWalls(p.x, p.y, grid) < minClear) return true;
  }
  return false;
}

// 构造全走廊 >= 3 格宽（>= 2.34m）的非对称地标迷宫（用于 SLAM 实时建图 + AMCL 粒子收敛，零穿模！）
function buildSlamLandmarkMaze(ROWS = 14, COLS = 18) {
  const g = createGrid(ROWS, COLS, COST_FREE);
  for (let c = 0; c < COLS; c++) { g[0][c] = COST_LETHAL; g[ROWS - 1][c] = COST_LETHAL; }
  for (let r = 0; r < ROWS; r++) { g[r][0] = COST_LETHAL; g[r][COLS - 1] = COST_LETHAL; }
  // 4 处非对称室内隔墙，每条通道均保留 >= 3 格宽净空，彻底杜绝角色擦墙！
  for (let r = 1; r <= 5; r++) g[r][5] = COST_LETHAL;        // 上左隔墙（下方 r=6..8 留 3 格宽！）
  for (let c = 9; c <= 13; c++) g[4][c] = COST_LETHAL;       // 上右横墙（右侧 c=14..16 留 3 格宽！）
  for (let r = 8; r <= 12; r++) g[r][11] = COST_LETHAL;      // 下右隔墙（上方 r=5..7 留 3 格宽！）
  for (let c = 2; c <= 6; c++) g[9][c] = COST_LETHAL;        // 下左横墙（右侧 c=7..10 留 4 格宽，下方 r=10..12 留 3 格宽！）
  // 外墙非对称凸起地标，帮助 AMCL 快速消除几何对称歧义且不阻塞任何通道
  g[2][16] = COST_LETHAL;
  g[12][2] = COST_LETHAL;
  return g;
}

export function installExtraNavModes(NavWorld3D, helpers) {
  const {
    DynamicPathRibbon,
    LidarPointCloud3D,
    createGoalFlag,
    buildWallInstancedGroup,
    buildRemainingWorldPts,
    disposeObject3D
  } = helpers;

  const P = NavWorld3D.prototype;

  // =========================================================================
  // 新增模式 A：EP.01 TF2 坐标树与漂移 (tf) —— 零穿墙、半透明全息虚影、零标签重叠！
  // =========================================================================
  P.initTfMode = function () {
    this.clearSceneObjects();
    const COLS = 20, ROWS = 13, CELL = 0.78;
    const W = COLS * CELL, H = ROWS * CELL;
    const toWX = gx => (gx - COLS / 2) * CELL;
    const toWZ = gy => (gy - ROWS / 2) * CELL;

    const wallGrid = createGrid(ROWS, COLS, COST_FREE);
    for (let c = 0; c < COLS; c++) { wallGrid[0][c] = COST_LETHAL; wallGrid[ROWS - 1][c] = COST_LETHAL; }
    for (let r = 0; r < ROWS; r++) { wallGrid[r][0] = COST_LETHAL; wallGrid[r][COLS - 1] = COST_LETHAL; }
    // 3 处标志性参考墙柱：精心布置在外围，既为激光偏角提供清晰参照，又给真车与漂移虚影留足 >= 1.5 格净空！
    for (let r = 1; r <= 2; r++) { wallGrid[r][7] = COST_LETHAL; wallGrid[r][8] = COST_LETHAL; }
    for (let r = 1; r <= 3; r++) wallGrid[r][15] = COST_LETHAL;
    for (let r = 10; r <= 11; r++) wallGrid[r][6] = COST_LETHAL;

    this.floorHitPlane = this.addStagePlatform(W, H, 0, 0, COLS, ROWS);
    this.modeGroup.add(buildWallInstancedGroup(wallGrid, CELL, 0, 0.65, 0x8ac5f2));

    // 目标旗帜
    const goalCell = { r: 6.2, c: 17.4 };
    const flag = createGoalFlag();
    flag.position.set(toWX(goalCell.c), 0, toWZ(goalCell.r));
    this.modeGroup.add(flag);

    // 4 个实时 3D 坐标系轴组（精心错开标签高度与显隐逻辑，绝不互相遮挡堆叠！）
    const mapGizmo = createAxisGizmo("map = odom (重合)", "#059669", 0.90, 1.15);
    mapGizmo.position.set(toWX(2.2), 0.05, toWZ(6.2));
    this.modeGroup.add(mapGizmo);

    const odomGizmo = createAxisGizmo("odom (里程计系)", "#3b82f6", 0.84, 1.52);
    odomGizmo.position.set(toWX(2.2), 0.05, toWZ(6.2));
    if (odomGizmo.userData.labelSprite) odomGizmo.userData.labelSprite.visible = false;
    this.modeGroup.add(odomGizmo);

    // 脚下 base_link 与前缘 laser_link 坐标轴（与真实雷达光学平面 y=0.56 齐平，绝不浮在脸上！）
    const baseGizmo = createAxisGizmo("", "#ec7492", 0.68);
    this.modeGroup.add(baseGizmo);

    const laserGizmo = createAxisGizmo("laser_link (歪了!)", "#f59e0b", 0.56, 1.35);
    if (laserGizmo.userData.labelSprite) {
      laserGizmo.userData.labelSprite.position.set(1.25, 0.72, 0);
      laserGizmo.userData.labelSprite.visible = false;
    }
    this.modeGroup.add(laserGizmo);

    // TF 坐标链连线：map->odom (绿) 与 odom->base_link (蓝虚线)
    const linkMapOdom = makeLineSegment(0x10b981, false);
    const linkOdomBase = makeLineSegment(0x3b82f6, true);
    this.modeGroup.add(linkMapOdom, linkOdomBase);

    // 里程计推算位置的地面发光蓝圈（在漂移刚开始、全息角色尚未分离前就能一眼看到漂移起步！）
    const odomFloorRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.58, 32),
      new THREE.MeshBasicMaterial({ color: 0x3b82f6, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
    );
    odomFloorRing.rotation.x = -Math.PI / 2;
    odomFloorRing.position.y = 0.045;
    odomFloorRing.visible = false;
    this.modeGroup.add(odomFloorRing);

    // 真实路径丝带（粉红） vs 纯里程计误以为的路径丝带（天蓝）
    const trueRibbon = new DynamicPathRibbon(0xec7492, { halfWidth: 0.09, y: 0.14 });
    const odomRibbon = new DynamicPathRibbon(0x3b82f6, { halfWidth: 0.08, y: 0.12 });
    odomRibbon.mat.opacity = 0.72;
    this.modeGroup.add(trueRibbon.mesh, odomRibbon.mesh);

    // 真实激光点云（雷达装歪时变警报红橙并明显斜出真实 3D 墙体！）
    const lidarCloud = new LidarPointCloud3D(144, { rangeRings: [2.6, 4.8] });
    this.modeGroup.add(lidarCloud.group);

    // 主角：诗歌剧（真实世界中的机器人 base_link，前缘精准安装实体 3D 固态雷达！）
    const mambo = this.registerActor(new Actor3D("mambo", this.registry, {
      roleTag: "诗歌剧 · 真实 base_link",
      showLidar: true,
      scale: 0.90,
      collisionRadius: 0.45
    }));
    mambo.group.userData.isActorRoot = true;
    this.modeGroup.add(mambo.group);

    // 半透明蓝光全息虚影：东海帝王（直观展示“关闭 map→odom 时系统误以为车在哪”，绝不和真车混为一谈！）
    const odomGhost = this.registerActor(new Actor3D("teio", this.registry, {
      roleTag: "全息虚影 · odom推算位姿",
      scale: 0.84,
      collisionRadius: 0.40,
      hologram: true
    }));
    odomGhost.group.userData.isActorRoot = true;
    odomGhost.group.visible = false;
    this.modeGroup.add(odomGhost.group);

    // 宽阔中央直道参考规划路线（规划器在 map 里画出的目标线：控制器只能靠 TF 估计位姿去跟踪它，绝不偷看真车位姿！）
    const waypoints = [
      { x: 2.5, y: 6.2 },
      { x: 6.5, y: 6.2 },
      { x: 11.5, y: 6.2 },
      { x: 17.2, y: 6.2 }
    ];
    const densePath = resamplePolyline(waypoints, 0.25);

    // 地面规划参考线（浅薄荷绿丝带：标出机器人“想去”的路线，对比漂移后真车实际跑偏的粉红轨迹！）
    const planRibbon = new DynamicPathRibbon(0x10b981, { halfWidth: 0.06, y: 0.10 });
    planRibbon.mat.opacity = 0.45;
    planRibbon.updatePoints(densePath.map(p => ({ x: toWX(p.x), z: toWZ(p.y) })));
    this.modeGroup.add(planRibbon.mesh);

    const scanObstacleGrid = createGrid(ROWS, COLS, COST_FREE);
    const tfBaseCostGrid = buildWallBufferedCostGrid(wallGrid, 36, 12);

    this.sim = {
      COLS, ROWS, CELL, wallGrid, tfBaseCostGrid, scanObstacleGrid, goalCell, densePath,
      activePlan: densePath.slice(),
      scanObsCount: 0,
      replanTimer: 0,
      mapOriginCell: { x: 2.2, y: 6.2 },
      mambo, odomGhost, odomFloorRing,
      mapGizmo, odomGizmo, baseGizmo, laserGizmo,
      linkMapOdom, linkOdomBase, planRibbon, trueRibbon, odomRibbon, lidarCloud,
      slipEnabled: true,
      localizationEnabled: false,
      laserYawOffsetDeg: 0,
      lastMapLabelState: "merged",
      lastLaserLabelDeg: 0,
      running: false,
      finished: false,
      stopReason: null, // null | "success" | "odom_missed_goal" | "odom_wall_crash" | "laser_skew" | "laser_skew_crash"
      yawTrim: 0,
      truePose: { x: 2.5, y: 6.2, yaw: 0 },
      odomPose: { x: 2.5, y: 6.2, yaw: 0 },
      trueTrail: [{ x: toWX(2.5), z: toWZ(6.2) }],
      odomTrail: [{ x: toWX(2.5), z: toWZ(6.2) }],
      tfState: null
    };

    this.syncTfVisuals(0, true);
    this.setBanner("EP.01 TF2 真实闭环导航：控制器只能看 TF 推算位置与雷达点云实时生成的代价障碍！关闭 map→odom 会跑偏，装歪雷达会生成斜墙障碍逼迫绕行/撞墙！");
  };

  // EP.01 TF 核心：把 RViz 投影出的激光点云真实写入动态障碍栅格，并在「静态图 + 点云障碍」上实时 A* 重规划！
  P.rebuildTfScanCostmapAndPlan = function (tf) {
    const s = this.sim;
    if (!s || this.mode !== "tf" || !tf) return true;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    const laserRad = (s.laserYawOffsetDeg * Math.PI) / 180;
    const est = tf.estBase;

    // 1. 静态预览或雷达外参已归零时重置动态障碍格；运行中若雷达装歪则像真实 ROS2 Costmap 一样持续累积刷出斜墙重影障碍！
    const accumulateSkew = s.running && Math.abs(s.laserYawOffsetDeg) >= 8;
    if (!accumulateSkew) {
      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          s.scanObstacleGrid[r][c] = COST_FREE;
        }
      }
    }

    const markDynamic = Math.abs(s.laserYawOffsetDeg) >= 5 || (!s.localizationEnabled && tf.driftDist > 0.45);
    if (markDynamic) {
      for (let i = 0; i < 120; i++) {
        const localA = (i / 120) * Math.PI * 2;
        const hit = castGridRay(s.wallGrid, s.truePose.x, s.truePose.y, s.truePose.yaw + localA, 7.6, 0.18);
        if (!hit.hitCell) continue;
        const projA = est.yaw + localA + laserRad;
        const gx = est.x + Math.cos(projA) * hit.dist;
        const gy = est.y + Math.sin(projA) * hit.dist;
        const r = Math.floor(gy);
        const c = Math.floor(gx);
        if (r > 0 && r < s.ROWS - 1 && c > 0 && c < s.COLS - 1 && s.wallGrid[r][c] < COST_LETHAL) {
          if (Math.hypot(gx - est.x, gy - est.y) >= 0.85) {
            s.scanObstacleGrid[r][c] = COST_LETHAL;
          }
        }
      }
    }
    let obsCount = 0;
    for (let r = 1; r < s.ROWS - 1; r++) {
      for (let c = 1; c < s.COLS - 1; c++) {
        if (s.scanObstacleGrid[r][c] >= COST_LETHAL) obsCount++;
      }
    }
    s.scanObsCount = obsCount;

    // 2. 合并静态地图 + 点云动态障碍（含车体 1 格内切不可通行膨胀，杜绝规划器从斜墙 1 格缝里硬挤穿模！），用真实 A* 实时规划！
    const useDynamicPlan = Math.abs(s.laserYawOffsetDeg) >= 8 && obsCount > 0;
    if (!useDynamicPlan) {
      s.activePlan = s.densePath.slice();
      s.planRibbon.updatePoints(s.activePlan.map(p => ({ x: toWX(p.x), z: toWZ(p.y) })));
      return true;
    }

    const combined = s.tfBaseCostGrid.map(row => row.slice());
    for (let r = 1; r < s.ROWS - 1; r++) {
      for (let c = 1; c < s.COLS - 1; c++) {
        if (s.scanObstacleGrid[r][c] >= COST_LETHAL) {
          combined[r][c] = COST_LETHAL;
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              const rr = r + dr, cc = c + dc;
              if (rr > 0 && rr < s.ROWS - 1 && cc > 0 && cc < s.COLS - 1 && combined[rr][cc] < COST_LETHAL) {
                // 四邻域为车体内切半径（不可通行），对角为高代价软缓冲
                if (Math.abs(dr) + Math.abs(dc) === 1) {
                  combined[rr][cc] = COST_LETHAL;
                } else {
                  combined[rr][cc] = Math.max(combined[rr][cc], 150);
                }
              }
            }
          }
        }
      }
    }

    const sr = Math.max(1, Math.min(s.ROWS - 2, Math.floor(est.y)));
    const sc = Math.max(1, Math.min(s.COLS - 2, Math.floor(est.x)));
    const gr = Math.max(1, Math.min(s.ROWS - 2, Math.floor(s.goalCell.r)));
    const gc = Math.max(1, Math.min(s.COLS - 2, Math.floor(s.goalCell.c)));
    combined[sr][sc] = COST_FREE;
    combined[gr][gc] = COST_FREE;

    const pl = new StepPlanner(combined, { r: sr, c: sc }, { r: gr, c: gc }, { algo: "astar", useCost: true, costWeight: 1.0 });
    pl.solveAll();
    if (pl.found && pl.path.length >= 2) {
      const pts = [{ x: est.x, y: est.y }, ...smoothPath(pl.path.slice(1), 2)];
      s.activePlan = resamplePolyline(pts, 0.25);
      s.planRibbon.updatePoints(s.activePlan.map(p => ({ x: toWX(p.x), z: toWZ(p.y) })));
      return true;
    } else {
      s.activePlan = [];
      s.planRibbon.clear();
      return false;
    }
  };

  P.startTfRun = function ({ reset = true } = {}) {
    const s = this.sim;
    if (!s || this.mode !== "tf") return;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    if (reset) {
      s.finished = false;
      s.stopReason = null;
      s.replanTimer = 0;
      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          s.scanObstacleGrid[r][c] = COST_FREE;
        }
      }
      s.scanObsCount = 0;
      s.yawTrim = 0;
      s.truePose = { x: 2.5, y: 6.2, yaw: 0 };
      s.odomPose = { x: 2.5, y: 6.2, yaw: 0 };
      s.trueTrail = [{ x: toWX(2.5), z: toWZ(6.2) }];
      s.odomTrail = [{ x: toWX(2.5), z: toWZ(6.2) }];
      s.activePlan = s.densePath.slice();
      s.mambo.setStuck(false);
      s.mambo.setExpression("normal");
      s.odomGhost.setExpression("normal");
    }
    s.running = true;
    this.audio.playRoleVoice("mambo", "start", { priority: 3 });
    if (Math.abs(s.laserYawOffsetDeg) >= 8) {
      s.mambo.say(`⚠️ 雷达歪了 ${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°！`, "#f59e0b", 2.0);
      this.setBanner(`⚠️ 雷达安装偏角 = ${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°：看右屏！歪斜点云在地图上实时刷出斜墙障碍，规划路线被迫弯曲绕避假墙！`);
    } else if (!s.localizationEnabled && s.slipEnabled) {
      this.setBanner("⚠️ 关闭 map→odom 且轮子打滑：看右屏大脑以为自己在沿绿线直走终点，左屏真车却实际越跑越偏、彻底错过目标！");
    } else {
      this.setBanner("✅ 开启 map→odom 闭环校正（轮子依然打滑！）：定位实时修正 TF，控制器不断打舵纠正，左屏真车稳稳抵达终点！");
    }
    this.syncTfVisuals(0, true);
  };

  P.syncTfVisuals = function (dt, snap = false) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    const laserRad = (s.laserYawOffsetDeg * Math.PI) / 180;
    const tf = computeTFChain(s.truePose, s.odomPose, {
      localizationEnabled: s.localizationEnabled,
      laserYawOffsetRad: laserRad
    });
    s.tfState = tf;

    const rx = toWX(s.truePose.x);
    const rz = toWZ(s.truePose.y);
    s.mambo.setPose(rx, rz, Math.PI / 2 - s.truePose.yaw, s.running ? 3.0 : 0, snap);
    s.mambo.update(dt);

    // 双地图模式开启时：左屏 3D 保持 100% 纯净现实世界（只有真车诗歌剧，点云贴真墙），把漂移蓝影和错位红点云交给右屏 RViz 导航地图呈现，绝不令人费解！
    const dual = !!this.dualMapOpen;
    const estX = toWX(tf.estBase.x);
    const estZ = toWZ(tf.estBase.y);
    const showGhost = !dual && !s.localizationEnabled && tf.driftDist >= 0.95;
    s.odomGhost.group.visible = showGhost;
    s.odomFloorRing.visible = !dual && !s.localizationEnabled && tf.driftDist > 0.12 && !showGhost;
    if (s.odomFloorRing.visible) {
      s.odomFloorRing.position.set(estX, 0.045, estZ);
    }
    if (showGhost) {
      s.odomGhost.setPose(estX, estZ, Math.PI / 2 - tf.estBase.yaw, s.running ? 3.0 : 0, snap);
      s.odomGhost.update(dt);
    }

    // 双地图模式开启时：左屏 3D 保持 100% 纯净现实世界（不让虚拟 odom 坐标轴和连线在真实地板上乱爬！把 TF 补偿矢量交给右屏 RViz 清晰呈现！）
    const mapX = toWX(s.mapOriginCell.x), mapZ = toWZ(s.mapOriginCell.y);
    const odomOffX = s.localizationEnabled ? (s.truePose.x - s.odomPose.x) * s.CELL : 0;
    const odomOffZ = s.localizationEnabled ? (s.truePose.y - s.odomPose.y) * s.CELL : 0;
    const sepMeters = Math.hypot(odomOffX, odomOffZ);
    s.odomGizmo.position.set(mapX + odomOffX, 0.05, mapZ + odomOffZ);
    s.odomGizmo.visible = !dual;
    s.linkMapOdom.visible = !dual;
    s.linkOdomBase.visible = !dual;

    const separated = !dual && s.localizationEnabled && sepMeters > 0.65;
    if (s.odomGizmo.userData.labelSprite) {
      s.odomGizmo.userData.labelSprite.visible = separated;
    }
    const desiredMapState = dual ? "real_origin" : (separated ? "split" : "merged");
    if (desiredMapState !== s.lastMapLabelState && s.mapGizmo.userData.labelSprite) {
      s.lastMapLabelState = desiredMapState;
      updateLabelSprite(
        s.mapGizmo.userData.labelSprite,
        dual ? "map (起点原点)" : (separated ? "map (世界原点)" : "map = odom (重合)"),
        "#ffffff",
        "#10b981"
      );
    }

    s.baseGizmo.position.set(rx, 0.06, rz);
    s.baseGizmo.rotation.y = -s.truePose.yaw;

    s.laserGizmo.position.set(rx, 0.56, rz);
    s.laserGizmo.rotation.y = -(s.truePose.yaw + laserRad);
    const skewed = Math.abs(s.laserYawOffsetDeg) >= 5;
    if (s.laserGizmo.userData.labelSprite) {
      s.laserGizmo.userData.labelSprite.visible = skewed;
      if (skewed && s.lastLaserLabelDeg !== s.laserYawOffsetDeg) {
        s.lastLaserLabelDeg = s.laserYawOffsetDeg;
        updateLabelSprite(
          s.laserGizmo.userData.labelSprite,
          `laser_link (${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°)`,
          "#fffbeb",
          "#f59e0b",
          "#b45309"
        );
      }
    }

    // 静态预览或调滑块时立即更新右屏点云动态障碍与实时规划弯路！
    if (!s.running) {
      this.rebuildTfScanCostmapAndPlan(tf);
    }

    updateLineSegment(
      s.linkMapOdom,
      { x: mapX, y: 0.18, z: mapZ },
      { x: mapX + odomOffX, y: 0.18, z: mapZ + odomOffZ }
    );
    updateLineSegment(
      s.linkOdomBase,
      { x: mapX + odomOffX, y: 0.16, z: mapZ + odomOffZ },
      { x: estX, y: 0.16, z: estZ }
    );

    s.trueRibbon.updatePoints(s.trueTrail);
    if (!dual && !s.localizationEnabled && s.odomTrail.length >= 2) {
      s.odomRibbon.updatePoints(s.odomTrail);
    } else {
      s.odomRibbon.clear();
    }

    // 左屏现实 3D 激光点云：双地图开启时投射真实物理测距（贴紧真实墙体），让观众与右屏 RViz 中飘离/斜歪的错位点云形成震撼对比！
    const pts = [];
    for (let i = 0; i < 144; i++) {
      const localA = (i / 144) * Math.PI * 2;
      const trueA = s.truePose.yaw + localA;
      const hit = castGridRay(s.wallGrid, s.truePose.x, s.truePose.y, trueA, 6.2, 0.18);
      if (dual) {
        pts.push({
          angle: trueA,
          dist: hit.dist,
          x: hit.hitX,
          y: hit.hitY,
          hitType: hit.hitCell ? "wall" : "range"
        });
      } else {
        const projA = tf.estBase.yaw + localA + laserRad;
        pts.push({
          angle: projA,
          dist: hit.dist,
          x: tf.estBase.x + Math.cos(projA) * hit.dist,
          y: tf.estBase.y + Math.sin(projA) * hit.dist,
          hitType: skewed ? "dynamic" : (hit.hitCell ? "wall" : "range")
        });
      }
    }
    s.lidarCloud.update(dt, dual ? rx : estX, dual ? rz : estZ, pts, toWX, toWZ, true);

    this.hudMetrics = [
      { label: "里程计累积漂移", val: `${(tf.driftDist * s.CELL).toFixed(2)} m`, highlight: tf.driftDist > 0.6 },
      { label: "map→odom 校正", val: s.localizationEnabled ? "✅ 已闭环 (0误差)" : "⛔ 未开启", highlight: !s.localizationEnabled },
      { label: "雷达外参偏角", val: `${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°`, highlight: skewed }
    ];
  };

  P.updateTf = function (dt) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    if (s.running && !s.finished) {
      // 1. 真正闭环控制：控制器只能读取当前 TF 估计位姿 estPose 与「静态图 + 点云实时障碍」上算出的 activePlan！
      const laserRad = (s.laserYawOffsetDeg * Math.PI) / 180;
      const tfNow = computeTFChain(s.truePose, s.odomPose, {
        localizationEnabled: s.localizationEnabled,
        laserYawOffsetRad: laserRad
      });
      s.tfState = tfNow;
      const estPose = tfNow.estBase;

      // 每 0.14s 根据当前雷达点云重新标障并 A* 重规划（雷达装歪时会实时画出绕避斜墙的弯曲路径！）
      s.replanTimer -= dt;
      if (s.replanTimer <= 0) {
        s.replanTimer = 0.14;
        const hasPath = this.rebuildTfScanCostmapAndPlan(tfNow);
        if (!hasPath && Math.abs(s.laserYawOffsetDeg) >= 8) {
          s.running = false;
          s.finished = true;
          s.stopReason = "laser_skew";
          this.shake(0.32);
          s.mambo.triggerBonk("⛔ 点云斜墙封死走廊！NO PATH！");
          this.audio.playSfxThenVoice("error", "mambo", "alert", { sfxVolume: 0.56, voiceDelayMs: 180, priority: 4 });
          this.setBanner(`⛔ 雷达装歪 (${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°) 把侧墙点云刷成横穿走廊的障碍！导航图彻底 NO PATH 被迫急停！`);
          this.unlockGoal(1);
          this.syncTfVisuals(dt, false);
          return;
        }
      }

      // 沿当前实时规划曲线 s.activePlan 取 1.9 格前瞻点（不再傻走死直线！）
      let lookX = s.goalCell.c;
      let lookY = s.goalCell.r;
      if (s.activePlan && s.activePlan.length >= 2) {
        let bestI = 0, bestD = Infinity;
        for (let i = 0; i < s.activePlan.length; i++) {
          const d = Math.hypot(s.activePlan[i].x - estPose.x, s.activePlan[i].y - estPose.y);
          if (d < bestD) { bestD = d; bestI = i; }
        }
        let targetI = bestI;
        while (targetI < s.activePlan.length - 1 &&
          Math.hypot(s.activePlan[targetI].x - estPose.x, s.activePlan[targetI].y - estPose.y) < 1.9) {
          targetI++;
        }
        lookX = s.activePlan[targetI].x;
        lookY = s.activePlan[targetI].y;
      }

      const desiredYaw = Math.atan2(lookY - estPose.y, lookX - estPose.x);
      let yawErr = desiredYaw - estPose.yaw;
      while (yawErr > Math.PI) yawErr -= Math.PI * 2;
      while (yawErr < -Math.PI) yawErr += Math.PI * 2;

      const vCmd = Math.abs(yawErr) > 0.75 ? 1.85 : 3.2; // cells/s，急转绕障时自然降速
      // 开启 map->odom 闭环校正时使用真实 PI 航向纠偏：平滑抵消持续打滑偏矩，让真车走得笔直自然、精准冲线！
      let wCmd;
      if (s.localizationEnabled && Math.abs(s.laserYawOffsetDeg) < 8) {
        const cte = estPose.y - s.goalCell.r;
        s.yawTrim = Math.max(-0.55, Math.min(0.55, (s.yawTrim || 0) + (yawErr - cte * 0.22) * dt * 2.4));
        wCmd = Math.max(-2.6, Math.min(2.6, yawErr * 4.4 - cte * 0.55 + s.yawTrim));
      } else {
        wCmd = Math.max(-2.6, Math.min(2.6, yawErr * 3.8));
      }

      // 2. 若雷达装歪且当前前方正前扇区已被斜墙点云紧贴封死（避无可避），立即触发导航刹停！
      if (Math.abs(s.laserYawOffsetDeg) >= 10 && s.truePose.x > 4.6) {
        let frontBlockedPts = 0;
        for (let i = 0; i < 48; i++) {
          const localA = (i / 48) * Math.PI * 2;
          const hit = castGridRay(s.wallGrid, s.truePose.x, s.truePose.y, s.truePose.yaw + localA, 6.2, 0.20);
          if (!hit.hitCell) continue;
          let perceivedA = localA + laserRad;
          while (perceivedA > Math.PI) perceivedA -= Math.PI * 2;
          while (perceivedA < -Math.PI) perceivedA += Math.PI * 2;
          if (Math.abs(perceivedA) < 0.36 && hit.dist < 2.8) {
            frontBlockedPts++;
          }
        }
        if (frontBlockedPts >= 3) {
          s.running = false;
          s.finished = true;
          s.stopReason = "laser_skew";
          this.shake(0.32);
          s.mambo.triggerBonk("⛔ 斜墙点云堵死前路！被迫刹停！");
          this.audio.playSfxThenVoice("error", "mambo", "alert", { sfxVolume: 0.56, voiceDelayMs: 180, priority: 4 });
          this.setBanner(`⛔ 雷达装歪 (${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°) 实时刷出的斜墙障碍越绕越近，最终在空走廊中被迫急停！`);
          this.unlockGoal(1);
          this.syncTfVisuals(dt, false);
          return;
        }
      }

      // 3. 轮速编码器（odomPose）只知道控制器下发的 (vCmd, wCmd)，感知不到真实地面打滑！
      s.odomPose.yaw += wCmd * dt;
      s.odomPose.x += Math.cos(s.odomPose.yaw) * vCmd * dt;
      s.odomPose.y += Math.sin(s.odomPose.yaw) * vCmd * dt;

      // 4. 物理世界真车（truePose）受真实轮子打滑影响：车头持续向南(+Y)轻微偏漂！
      const slipW = s.slipEnabled ? 0.036 * vCmd : 0;
      const slipScale = s.slipEnabled ? 0.95 : 1.0;
      s.truePose.yaw += (wCmd + slipW) * dt;
      const nextTX = s.truePose.x + Math.cos(s.truePose.yaw) * (vCmd * slipScale) * dt;
      const nextTY = s.truePose.y + Math.sin(s.truePose.yaw) * (vCmd * slipScale) * dt;

      // 真实物理墙碰撞检测：区分「纯里程计漂移撞墙」与「躲避歪雷达假斜墙结果撞上现实真墙」！
      if (minDistanceToWalls(nextTX, nextTY, s.wallGrid) < 0.72) {
        s.running = false;
        s.finished = true;
        const isSkewCrash = Math.abs(s.laserYawOffsetDeg) >= 8;
        s.stopReason = isSkewCrash ? "laser_skew_crash" : "odom_wall_crash";
        this.shake(0.45);
        if (isSkewCrash) {
          s.mambo.triggerBonk("💥 躲假斜墙结果撞真墙啦！");
          this.audio.playSfxThenVoice("bonk", "mambo", "bonk", { sfxVolume: 0.72, voiceDelayMs: 140, priority: 4 });
          this.setBanner(`💥 雷达歪 ${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}° 惨案：规划器为躲避右屏点云生成的“假斜墙”拼命拐弯，结果一头撞上左屏现实真墙！`);
          this.unlockGoal(1);
        } else {
          s.mambo.triggerBonk("💥 漂移撞真墙啦！大脑还以为在路中！");
          this.audio.playSfxThenVoice("bonk", "mambo", "bonk", { sfxVolume: 0.72, voiceDelayMs: 140, priority: 4 });
          this.setBanner("💥 纯里程计漂移惨剧：右屏大脑以为车在沿绿线直走，左屏真车却已经一头撞上真实围墙！");
          this.unlockGoal(0);
        }
        this.syncTfVisuals(dt, false);
        return;
      }

      s.truePose.x = nextTX;
      s.truePose.y = nextTY;

      const lastT = s.trueTrail[s.trueTrail.length - 1];
      if (!lastT || Math.hypot(toWX(s.truePose.x) - lastT.x, toWZ(s.truePose.y) - lastT.z) >= 0.16) {
        s.trueTrail.push({ x: toWX(s.truePose.x), z: toWZ(s.truePose.y) });
        s.odomTrail.push({ x: toWX(s.odomPose.x), z: toWZ(s.odomPose.y) });
        if (s.trueTrail.length > 360) s.trueTrail.shift();
        if (s.odomTrail.length > 360) s.odomTrail.shift();
      }

      // 5. 终点判定：控制器只看它以为的位置 estPose 是否到达终点！
      const estDistGoal = Math.hypot(estPose.x - s.goalCell.c, estPose.y - s.goalCell.r);
      if (estDistGoal < 0.55) {
        s.running = false;
        s.finished = true;
        const trueMissMeters = Math.hypot(s.truePose.x - s.goalCell.c, s.truePose.y - s.goalCell.r) * s.CELL;
        if (trueMissMeters > 0.85) {
          // 经典里程计开环翻车：RViz 认为到达终点停下，而现实真车足足跑偏了两米多！
          s.stopReason = "odom_missed_goal";
          this.shake(0.35);
          s.mambo.triggerBonk(`😵 大脑以为到了！现实跑偏 ${trueMissMeters.toFixed(1)}m！`);
          this.audio.playSfxThenVoice("bonk", "mambo", "bonk", { sfxVolume: 0.75, voiceDelayMs: 140, priority: 4 });
          this.setBanner(`💥 里程计漂移翻车！右屏导航地图以为已经到达终点旗帜，左屏现实真车却跑偏了 ${trueMissMeters.toFixed(2)}m、根本没到目标！`);
          this.unlockGoal(0);
        } else {
          s.stopReason = "success";
          s.mambo.triggerHappy("✨ 闭环纠偏成功！真车精准冲线！");
          this.particles.burst(toWX(s.goalCell.c), 1.0, toWZ(s.goalCell.r), { count: 34 });
          this.audio.playSfxThenVoice("victory", "mambo", "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.0, voiceDelayMs: 220, priority: 4 });
          this.setBanner("🎉 TF 闭环胜利！即便轮子一直在打滑，绿色 map→odom 实时反馈让控制器持续纠偏，现实真车精准抵达终点！");
          this.unlockGoal(2);
        }
      }
    }

    this.syncTfVisuals(dt, false);
  };

  // =========================================================================
  // 新增模式 B：EP.02 SLAM 实时建图 & AMCL 粒子滤波定位 (slam) —— 全 A* 缓冲区路径，100% 零穿墙！
  // =========================================================================
  P.initSlamMode = function (subMode = "slam") {
    this.clearSceneObjects();
    const ROWS = 14, COLS = 18, CELL = 0.78;
    const W = COLS * CELL, H = ROWS * CELL;
    const toWX = gx => (gx - COLS / 2) * CELL;
    const toWZ = gy => (gy - ROWS / 2) * CELL;

    const trueGrid = buildSlamLandmarkMaze(ROWS, COLS);
    const knownGrid = createGrid(ROWS, COLS, COST_UNKNOWN);

    this.floorHitPlane = this.addStagePlatform(W, H, 0, 0, COLS, ROWS);

    // 真实墙体（SLAM 模式下淡透明幽灵轮廓提示真实世界；AMCL 模式下清晰实体墙）
    const trueWallsGroup = buildWallInstancedGroup(trueGrid, CELL, 0, 0.68, 0xf28fa8);
    const ghostWallsGroup = buildWallInstancedGroup(trueGrid, CELL, 0, 0.62, 0xcbd5e1);
    ghostWallsGroup.traverse(o => {
      if (o.isMesh && o.material) {
        o.material = o.material.clone();
        o.material.transparent = true;
        o.material.opacity = 0.14;
      }
    });
    this.modeGroup.add(trueWallsGroup, ghostWallsGroup);

    // SLAM 未知迷雾 InstancedMesh（灰色未知格 -1）+ 已建出实体墙 InstancedMesh（粉色立体墙 254）
    const fogGeo = new THREE.BoxGeometry(CELL * 0.96, 0.055, CELL * 0.96);
    const fogMat = new THREE.MeshStandardMaterial({ color: 0xb8c2d0, roughness: 0.85, transparent: true, opacity: 0.76 });
    const fogInst = new THREE.InstancedMesh(fogGeo, fogMat, ROWS * COLS);
    fogInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const mappedWallGeo = new THREE.BoxGeometry(CELL * 0.94, 0.66, CELL * 0.94);
    const mappedWallMat = new THREE.MeshStandardMaterial({ color: 0xec7492, roughness: 0.48 });
    const mappedWallInst = new THREE.InstancedMesh(mappedWallGeo, mappedWallMat, ROWS * COLS);
    mappedWallInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.modeGroup.add(fogInst, mappedWallInst);

    // AMCL 360 颗 3D 方向粒子锥（仅单屏3D时显示在3D舞台，双地图时专职在右屏 RViz 显示！）
    const amcl = new AMCLParticleFilter(trueGrid, { count: 360, beamCount: 16, maxRange: 7.8, sigmaHit: 0.82 });
    const pGeo = new THREE.ConeGeometry(0.14, 0.42, 6);
    pGeo.rotateX(Math.PI / 2);
    const pMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 });
    const particleInst = new THREE.InstancedMesh(pGeo, pMat, amcl.count);
    particleInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.modeGroup.add(particleInst);

    // AMCL 粒子收敛估计光圈 + 明确文字牌（未收敛时指明绿圈含义，收敛重合后自动收起不遮挡帝王！）
    const estRingGroup = new THREE.Group();
    const estRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.62, 28),
      new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
    );
    estRing.rotation.x = -Math.PI / 2;
    estRing.position.y = 0.065;
    const estLabel = makeLabelSprite("🎯 AMCL 估计位置", "#ecfdf5", "#10b981", "#047857");
    estLabel.position.set(0, 0.95, 0);
    estLabel.scale.set(1.65, 0.38, 1);
    estRingGroup.add(estRing, estLabel);
    this.modeGroup.add(estRingGroup);

    const lidarCloud = new LidarPointCloud3D(120, { rangeRings: [2.6, 4.9] });
    this.modeGroup.add(lidarCloud.group);

    const pathRibbon = new DynamicPathRibbon(0x10b981, { halfWidth: 0.08, y: 0.14 });
    this.modeGroup.add(pathRibbon.mesh);

    const mambo = this.registerActor(new Actor3D("mambo", this.registry, { roleTag: "诗歌剧 · SLAM建图车", showLidar: true, scale: 0.88, collisionRadius: 0.44 }));
    const teio = this.registerActor(new Actor3D("teio", this.registry, { roleTag: "帝王 · AMCL真车", showLidar: true, scale: 0.88, collisionRadius: 0.44 }));
    const goldship = this.registerActor(new Actor3D("goldship", this.registry, { roleTag: "黄金船 · 绑架捣蛋鬼", scale: 0.86, collisionRadius: 0.44 }));
    mambo.group.userData.isActorRoot = true;
    teio.group.userData.isActorRoot = true;
    goldship.group.userData.isActorRoot = true;
    goldship.group.visible = false;
    this.modeGroup.add(mambo.group, teio.group, goldship.group);

    // 用带离墙缓冲的 A* 串联全部房间巡航点，数学保证 100% 沿走廊正中央走、绝对不穿任何一道墙！
    const slamWaypoints = [
      { x: 2.5, y: 2.5 },
      { x: 2.5, y: 7.2 },
      { x: 7.2, y: 7.2 },
      { x: 7.2, y: 2.5 },
      { x: 14.5, y: 2.5 },
      { x: 15.2, y: 6.5 },
      { x: 14.5, y: 11.2 },
      { x: 9.0, y: 6.5 },
      { x: 8.8, y: 11.2 },
      { x: 4.5, y: 11.2 }
    ];
    const amclWaypoints = [
      { x: 2.5, y: 2.5 },
      { x: 2.5, y: 7.2 },
      { x: 7.2, y: 7.2 },
      { x: 7.2, y: 2.5 },
      { x: 14.5, y: 2.5 },
      { x: 15.2, y: 6.5 },
      { x: 14.5, y: 11.2 },
      { x: 9.0, y: 6.5 },
      { x: 2.5, y: 7.2 }
    ];
    const slamRoute = buildSafeChainedRoute(trueGrid, slamWaypoints, 0.28, 0.90);
    const amclRoute = buildSafeChainedRoute(trueGrid, amclWaypoints, 0.28, 0.90);

    const slamTargets = [
      { x: 7.4, y: 2.5 },
      { x: 14.5, y: 2.5 },
      { x: 14.5, y: 11.2 },
      { x: 8.8, y: 11.2 },
      { x: 3.5, y: 11.2 },
      { x: 2.5, y: 7.2 }
    ];

    this.sim = {
      ROWS, COLS, CELL, trueGrid, knownGrid, amcl,
      subMode,
      trueWallsGroup, ghostWallsGroup, fogInst, mappedWallInst, particleInst, estRingGroup, estRing, estLabel, lidarCloud, pathRibbon,
      mambo, teio, goldship,
      slamRoute, amclRoute,
      slamTargets,
      slamTargetIdx: 0,
      slamCurrentTarget: null,
      slamAutoExplore: false,
      slamLastPoints: [],
      activeRoute: [],
      routeProg: 0,
      running: false,
      amclStaticAuto: false,
      amclStaticTimer: 0,
      amclSessionSteps: 0,
      amclKidnapCursor: 0,
      convergedNotified: false,
      slamDoneNotified: false,
      goldshipHideTimer: 0,
      robot: { x: 2.5, y: 2.5, yaw: Math.PI / 2 },
      amclAccumDist: 0,
      amclLastPose: { x: 2.5, y: 2.5, yaw: Math.PI / 2 },
      slamStats: { coveragePct: 0, freeCount: 0, wallCount: 0, unknownCount: ROWS * COLS },
      amclStats: amcl.getStats({ x: 2.5, y: 2.5, yaw: Math.PI / 2 })
    };

    this.setSlamSubMode(subMode, false);
  };

  P.setSlamSubMode = function (subMode, speak = true) {
    const s = this.sim;
    if (!s || this.mode !== "slam") return;
    s.subMode = subMode;
    s.running = false;
    s.slamAutoExplore = false;
    s.slamCurrentTarget = null;
    s.amclStaticAuto = false;
    s.amclStaticTimer = 0;
    s.amclSessionSteps = 0;
    s.convergedNotified = false;
    s.slamDoneNotified = false;
    s.goldship.group.visible = false;
    s.pathRibbon.clear();

    const isSlam = subMode === "slam";
    const dual = !!this.dualMapOpen;
    // 双地图模式下：左屏 3D 永远是干净完整的真实物理迷宫（不再用灰雾盖住真墙或用 320 粒子糊满地面），右屏 RViz 专职展示机器人正在构建的地图与粒子云！
    s.trueWallsGroup.visible = dual ? true : !isSlam;
    s.ghostWallsGroup.visible = dual ? false : isSlam;
    s.fogInst.visible = dual ? false : isSlam;
    s.mappedWallInst.visible = dual ? false : isSlam;
    s.particleInst.visible = dual ? false : !isSlam;
    s.estRingGroup.visible = dual ? false : !isSlam;
    s.mambo.group.visible = isSlam;
    s.teio.group.visible = !isSlam;

    if (isSlam) {
      s.robot = { x: 2.5, y: 2.5, yaw: Math.PI / 2 };
      s.knownGrid = createGrid(s.ROWS, s.COLS, COST_UNKNOWN);
      s.activeRoute = [];
      s.slamCurrentTarget = null;
      s.slamTargetIdx = 0;
      s.routeProg = 0;
      const res = updateSlamGrid(s.knownGrid, s.trueGrid, s.robot.x, s.robot.y, { rayCount: 120, maxRange: 6.2 });
      s.slamStats = res;
      s.slamLastPoints = res.points;
      this.syncSlamVisuals(0, true, res.points);
      this.setBanner("【SLAM 实时建图】只看已扫描地图导航！雷达点云扫到墙立刻标红建障并动态重规划绕行——点「▶ 自动探索建图」或点迷雾地板体验！");
      if (speak) this.audio.playRoleVoice("mambo", "curious", { priority: 2 });
    } else {
      s.robot = { x: 2.5, y: 2.5, yaw: Math.PI / 2 };
      s.amclLastPose = { ...s.robot };
      s.amclAccumDist = 0;
      s.amcl.initGlobal();
      // 立刻采一次真车实测 16 束雷达用于 RViz 展示（车子原地静止不动！）
      s.amcl.lastRealBeams = s.amcl.measureBeams(s.robot.x, s.robot.y, s.robot.yaw);
      s.amclStats = s.amcl.getStats(s.robot);
      s.activeRoute = s.amclRoute.slice();
      s.routeProg = 0;
      this.syncSlamVisuals(0, true);
      this.setBanner("【AMCL 静止全局重定位】帝王原地不动！点「▶ 静止全局重定位」或「👣 单步射线比对」，看 360 颗粒子如何发射虚拟射线与真车雷达比对并原地锁定！");
      if (speak) this.audio.playRoleVoice("teio", "curious", { priority: 2 });
    }
  };

  P.startSlamAutoRun = function () {
    const s = this.sim;
    if (!s || this.mode !== "slam") return;
    if (s.subMode === "slam") {
      if (s.slamStats.coveragePct >= 92) {
        s.knownGrid = createGrid(s.ROWS, s.COLS, COST_UNKNOWN);
        s.robot = { x: 2.5, y: 2.5, yaw: Math.PI / 2 };
        s.slamDoneNotified = false;
        const initRes = updateSlamGrid(s.knownGrid, s.trueGrid, s.robot.x, s.robot.y, { rayCount: 120, maxRange: 6.2 });
        s.slamStats = initRes;
        s.slamLastPoints = initRes.points;
      }
      s.slamAutoExplore = true;
      s.slamTargetIdx = 0;
      s.slamCurrentTarget = s.slamTargets[0];
      const planned = planSlamOnKnownGrid(s.knownGrid, s.robot, s.slamCurrentTarget, 0.28);
      s.activeRoute = planned.found ? planned.route : [];
      s.routeProg = 0;
      s.running = s.activeRoute.length >= 2;
      this.audio.playRoleVoice("mambo", "start", { priority: 3 });
      this.setBanner("🗺️ SLAM 实时建图探索中！只依据已扫描地图规划：激光点云每次扫出新红墙，右屏绿线立刻实时重规划绕行！");
    } else {
      // AMCL 重定位：车子原地静止不动！按节奏自动执行多轮「全局粒子虚拟射线 vs 真车实测射线比对 + 重采样」！
      if (s.convergedNotified) {
        s.amcl.initGlobal();
        s.amcl.lastRealBeams = s.amcl.measureBeams(s.robot.x, s.robot.y, s.robot.yaw);
        s.convergedNotified = false;
      }
      s.running = false;
      s.amclStaticAuto = true;
      s.amclSessionSteps = 0;
      s.amclStaticTimer = 0.08; // 马上执行第 1 轮比对
      this.audio.playRoleVoice("teio", "start", { priority: 3 });
      this.setBanner("🎯 AMCL 原地静止全局重定位中！帝王纹丝不动，右屏 360 颗粒子逐轮发射虚拟射线与真车雷达比对、淘汰假位置！");
    }
  };

  // 可选：定位收敛后让帝王小步巡航，演示 AMCL 运动追踪阶段（与静止重定位清晰区分！）
  P.startAmclMoveTrack = function () {
    const s = this.sim;
    if (!s || this.mode !== "slam" || s.subMode !== "amcl") return;
    s.amclStaticAuto = false;
    s.activeRoute = s.amclRoute.slice();
    let bestI = 0, bestD = Infinity;
    for (let i = 0; i < s.activeRoute.length; i++) {
      const d = Math.hypot(s.activeRoute[i].x - s.robot.x, s.activeRoute[i].y - s.robot.y);
      if (d < bestD) { bestD = d; bestI = i; }
    }
    s.routeProg = bestI;
    s.running = true;
    this.audio.playRoleVoice("teio", "start", { priority: 3 });
    this.setBanner("🚶 AMCL 运动追踪演示：定位锁定后边走边做「运动预测 + 雷达观测更新」，粒子云紧跟真车移动！");
  };

  P.stepAmclOnce = function () {
    const s = this.sim;
    if (!s || this.mode !== "slam" || s.subMode !== "amcl") return;
    // 车子完全不动！纯做一轮全局粒子虚拟射线比对打分 + 低方差重采样！
    s.running = false;
    s.amclStats = s.amcl.stepStatic(s.robot);
    this.audio.playSfx("radar_ping", { volume: 0.48, cooldownMs: 180, maxDuration: 0.55 });
    this.syncSlamVisuals(0.016, false);
    this.setBanner(`👣 原地静态射线比对 第 ${s.amcl.stepCount} 轮（车未动！）：离散度 σ = ${s.amclStats.spread.toFixed(2)} 格，定位误差 = ${(s.amclStats.posError * s.CELL).toFixed(2)}m！`);
    if (s.amclStats.converged && !s.convergedNotified) {
      s.convergedNotified = true;
      s.amclStaticAuto = false;
      s.teio.triggerHappy(`🎯 原地重定位锁定！(误差 ${(s.amclStats.posError * s.CELL).toFixed(2)}m)`);
      this.particles.burst((s.robot.x - s.COLS / 2) * s.CELL, 1.0, (s.robot.y - s.ROWS / 2) * s.CELL, { count: 32 });
      this.audio.playSfxThenVoice("victory", "teio", "happy", { sfxVolume: 0.5, sfxMaxDuration: 2.0, voiceDelayMs: 220, priority: 4 });
      this.setBanner(`🎉 帝王寸步未移！仅靠 ${s.amcl.stepCount} 轮全局虚拟射线与真车雷达比对，360 颗粒子就原地锁定真车！试试「🛸 绑架测试!」吧！`);
      this.unlockGoal(1);
    }
  };

  P.triggerAmclKidnap = function () {
    const s = this.sim;
    if (!s || this.mode !== "slam") return;
    if (s.subMode !== "amcl") this.setSlamSubMode("amcl", false);
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    // 黄金船把帝王瞬移到陌生房间后，帝王原地站住不动，立刻触发静止全局重定位！
    const spots = [
      { x: 14.5, y: 2.5, yaw: Math.PI / 2 },
      { x: 14.5, y: 11.2, yaw: Math.PI },
      { x: 4.5, y: 11.2, yaw: 0 },
      { x: 2.5, y: 2.5, yaw: Math.PI / 2 }
    ];
    let far = spots[s.amclKidnapCursor % spots.length];
    for (let k = 0; k < spots.length; k++) {
      const cand = spots[(s.amclKidnapCursor + k) % spots.length];
      if (Math.hypot(cand.x - s.robot.x, cand.y - s.robot.y) > 6.5) {
        far = cand;
        s.amclKidnapCursor = (s.amclKidnapCursor + k + 1) % spots.length;
        break;
      }
    }
    s.robot = { x: far.x, y: far.y, yaw: far.yaw };
    s.amclLastPose = { ...s.robot };
    s.running = false;
    s.convergedNotified = false;
    s.amclStaticAuto = true;
    s.amclSessionSteps = 0; // 重置本轮绑架自动比对配额（彻底修复连续绑架超过10步就停住不收敛的bug！）
    s.amclStaticTimer = 0.65;

    const offsets = [[1.65, 0], [-1.65, 0], [0, 1.65], [0, -1.65]];
    let gsX = far.x - 1.65, gsY = far.y, bestClear = -1;
    for (const [ox, oy] of offsets) {
      const cx = far.x + ox, cy = far.y + oy;
      const cl = minDistanceToWalls(cx, cy, s.trueGrid);
      if (cl > bestClear) { bestClear = cl; gsX = cx; gsY = cy; }
    }
    s.goldship.group.visible = true;
    s.goldship.setPose(toWX(gsX), toWZ(gsY), Math.atan2(far.x - gsX, far.y - gsY), 0, true);
    s.goldship.say("😈 绑架瞬移！站着别动猜你在哪！", "#ef5b6c", 2.3, { offsetX: gsX >= far.x ? 0.75 : -0.75, offsetY: 0.25 });
    s.goldshipHideTimer = 2.6;
    s.teio.say("❓ 原地扫码重定位！", "#ec7492", 2.3, { offsetX: gsX >= far.x ? -0.75 : 0.75 });
    this.particles.burst(toWX(far.x), 0.9, toWZ(far.y), { count: 28, colors: [0xef5b6c, 0xf7c948, 0xec7492] });
    this.shake(0.35);
    this.audio.playRoleVoice("goldship", "taunt", { priority: 4, maxDuration: 1.8 });
    // 第 1 轮立刻比对：旧粒子簇似然暴跌 -> 触发 55% 全图随机撒点，随后几轮静止比对自动锁回新房间！
    s.amclStats = s.amcl.stepStatic(s.robot);
    this.unlockGoal(2);
    this.setBanner("🛸 机器人绑架测试！帝王在新房间原地不动 → 旧粒子簇射线完全对不上(似然暴跌) → AMCL 自动全图重撒粒子并原地重新锁定！");
    this.syncSlamVisuals(0, true);
  };

  P.syncSlamVisuals = function (dt, snap = false, overridePts = null) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    const isSlam = s.subMode === "slam";
    const dual = !!this.dualMapOpen;
    s.trueWallsGroup.visible = dual ? true : !isSlam;
    s.ghostWallsGroup.visible = dual ? false : isSlam;
    s.fogInst.visible = dual ? false : isSlam;
    s.mappedWallInst.visible = dual ? false : isSlam;
    s.particleInst.visible = dual ? false : !isSlam;
    s.estRingGroup.visible = dual ? false : !isSlam;

    if (isSlam) {
      let idx = 0;
      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          const v = s.knownGrid[r][c];
          const wx = toWX(c + 0.5);
          const wz = toWZ(r + 0.5);
          if (v === COST_UNKNOWN) {
            _dummy.position.set(wx, 0.028, wz);
            _dummy.scale.set(1, 1, 1);
            _dummy.rotation.set(0, 0, 0);
            _dummy.updateMatrix();
            s.fogInst.setMatrixAt(idx, _dummy.matrix);

            _dummy.position.set(0, -10, 0);
            _dummy.scale.set(0.001, 0.001, 0.001);
            _dummy.updateMatrix();
            s.mappedWallInst.setMatrixAt(idx, _dummy.matrix);
          } else if (v >= COST_LETHAL) {
            _dummy.position.set(0, -10, 0);
            _dummy.scale.set(0.001, 0.001, 0.001);
            _dummy.updateMatrix();
            s.fogInst.setMatrixAt(idx, _dummy.matrix);

            _dummy.position.set(wx, 0.33, wz);
            _dummy.scale.set(1, 1, 1);
            _dummy.rotation.set(0, 0, 0);
            _dummy.updateMatrix();
            s.mappedWallInst.setMatrixAt(idx, _dummy.matrix);
          } else {
            _dummy.position.set(0, -10, 0);
            _dummy.scale.set(0.001, 0.001, 0.001);
            _dummy.updateMatrix();
            s.fogInst.setMatrixAt(idx, _dummy.matrix);
            s.mappedWallInst.setMatrixAt(idx, _dummy.matrix);
          }
          idx++;
        }
      }
      s.fogInst.instanceMatrix.needsUpdate = true;
      s.mappedWallInst.instanceMatrix.needsUpdate = true;

      s.mambo.setPose(toWX(s.robot.x), toWZ(s.robot.y), Math.PI / 2 - s.robot.yaw, s.running ? 3.2 : 0, snap);
      s.mambo.update(dt);

      const pts = overridePts || updateSlamGrid(s.knownGrid, s.trueGrid, s.robot.x, s.robot.y, { rayCount: 120, maxRange: 6.2 }).points;
      s.lidarCloud.update(dt, toWX(s.robot.x), toWZ(s.robot.y), pts, toWX, toWZ, false);

      this.hudMetrics = [
        { label: "SLAM 建图覆盖", val: `${s.slamStats.coveragePct}%`, highlight: s.slamStats.coveragePct >= 85 },
        { label: "已建墙 / 空地", val: `${s.slamStats.wallCount} / ${s.slamStats.freeCount}` },
        { label: "未知迷雾 (-1)", val: `${s.slamStats.unknownCount} 格` }
      ];
    } else {
      const particles = s.amcl.particles;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const lik = Math.max(0, Math.min(1, p.rawLik));
        const sc = 0.58 + lik * 0.72;
        _dummy.position.set(toWX(p.x), 0.14 + lik * 0.08, toWZ(p.y));
        _dummy.rotation.set(0, Math.PI / 2 - p.yaw, 0);
        _dummy.scale.set(sc, sc, sc);
        _dummy.updateMatrix();
        s.particleInst.setMatrixAt(i, _dummy.matrix);
        _tmpColor.setHSL(0.58 - lik * 0.62, 0.78, 0.72 - lik * 0.14);
        s.particleInst.setColorAt(i, _tmpColor);
      }
      s.particleInst.instanceMatrix.needsUpdate = true;
      if (s.particleInst.instanceColor) s.particleInst.instanceColor.needsUpdate = true;

      const st = s.amclStats || s.amcl.getStats(s.robot);
      s.estRingGroup.position.set(toWX(st.estX), 0, toWZ(st.estY));
      s.estRing.scale.setScalar(Math.max(0.85, Math.min(2.1, 0.8 + st.spread * 0.24)));
      // 绿圈离帝王 >= 1.2 格时显示说明牌，重合锁定时收起说明牌避免和帝王头顶名牌重叠！
      s.estLabel.visible = st.posError >= 1.25;

      s.teio.setPose(toWX(s.robot.x), toWZ(s.robot.y), Math.PI / 2 - s.robot.yaw, s.running ? 3.0 : 0, snap);
      s.teio.update(dt);

      const pts = [];
      for (let i = 0; i < 120; i++) {
        const a = s.robot.yaw + (i / 120) * Math.PI * 2;
        const hit = castGridRay(s.trueGrid, s.robot.x, s.robot.y, a, 6.8, 0.18);
        pts.push({ angle: a, dist: hit.dist, x: hit.hitX, y: hit.hitY, hitType: hit.hitCell ? "wall" : "range" });
      }
      s.lidarCloud.update(dt, toWX(s.robot.x), toWZ(s.robot.y), pts, toWX, toWZ, false);

      this.hudMetrics = [
        { label: "AMCL 重采样", val: `第 ${s.amcl.stepCount} 步` },
        { label: "粒子离散度 σ", val: `${st.spread.toFixed(2)} 格`, highlight: st.converged },
        { label: "定位误差", val: `${(st.posError * s.CELL).toFixed(2)} m ${st.converged ? "✅" : ""}`, highlight: st.converged }
      ];
    }

    if (s.goldshipHideTimer > 0) {
      s.goldshipHideTimer -= dt;
      s.goldship.update(dt);
      if (s.goldshipHideTimer <= 0) s.goldship.group.visible = false;
    }
  };

  P.updateSlam = function (dt) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    let freshPts = null;

    // AMCL 原地静止自动重定位节拍器（车子不动，每 0.65s 自动跑一轮全局射线比对 + 重采样，按本轮会话步数 amclSessionSteps 计数，绝不因历史步数提前停机！）
    if (s.subMode === "amcl" && s.amclStaticAuto && !s.running) {
      s.amclStaticTimer -= dt;
      if (s.amclStaticTimer <= 0) {
        s.amclStaticTimer = 0.65;
        s.amclSessionSteps = (s.amclSessionSteps || 0) + 1;
        this.stepAmclOnce();
        if (s.amclSessionSteps >= 12 && !s.convergedNotified) {
          s.amclStaticAuto = false;
        }
      }
    }

    if (s.running && s.activeRoute.length > 1) {
      const rate = s.subMode === "slam" ? 13.0 : 8.2;
      s.routeProg += dt * rate;
      if (s.subMode === "amcl" && s.routeProg >= s.activeRoute.length - 1) {
        s.routeProg = 0;
      }
      const idx = Math.min(s.activeRoute.length - 1, Math.floor(s.routeProg));
      const nIdx = Math.min(s.activeRoute.length - 1, idx + 1);
      const frac = s.routeProg - idx;
      const p0 = s.activeRoute[idx], p1 = s.activeRoute[nIdx];
      const nx = p0.x + (p1.x - p0.x) * frac;
      const ny = p0.y + (p1.y - p0.y) * frac;
      const stepD = Math.hypot(nx - s.robot.x, ny - s.robot.y);
      const nyaw = Math.hypot(p1.x - p0.x, p1.y - p0.y) > 1e-3 ? Math.atan2(p1.y - p0.y, p1.x - p0.x) : s.robot.yaw;

      // 物理安全防护：SLAM 乐观穿雾时若临近真实墙体，先扫码标障并立刻在 knownGrid 重规划，绝不穿墙！
      if (s.subMode === "slam" && minDistanceToWalls(nx, ny, s.trueGrid) < 0.72) {
        const emRes = updateSlamGrid(s.knownGrid, s.trueGrid, s.robot.x, s.robot.y, { rayCount: 120, maxRange: 6.2 });
        s.slamStats = emRes;
        s.slamLastPoints = emRes.points;
        freshPts = emRes.points;
        if (s.slamCurrentTarget) {
          const re = planSlamOnKnownGrid(s.knownGrid, s.robot, s.slamCurrentTarget, 0.28);
          if (re.found) {
            s.activeRoute = re.route;
            s.routeProg = 0;
          } else {
            s.running = false;
          }
        }
      } else {
        s.robot.x = nx;
        s.robot.y = ny;
        s.robot.yaw = nyaw;
      }

      s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.robot.x), toWZ(s.robot.y), s.activeRoute, s.routeProg, toWX, toWZ));

      if (s.subMode === "slam") {
        const res = updateSlamGrid(s.knownGrid, s.trueGrid, s.robot.x, s.robot.y, { rayCount: 120, maxRange: 6.2 });
        s.slamStats = res;
        s.slamLastPoints = res.points;
        freshPts = res.points;
        if (res.newlyWall >= 2) {
          this.audio.playSfx("radar_ping", { volume: 0.30, cooldownMs: 850, maxDuration: 0.45 });
        }

        // 实时障碍感知重规划：一旦激光点云在 knownGrid 里新扫出墙体挡住当前乐观路线，立即在 knownGrid 重规划绕行！
        if (s.slamCurrentTarget && res.newlyWall > 0 && isRouteBlockedOnGrid(s.activeRoute, s.routeProg, s.knownGrid, 0.80)) {
          const replanned = planSlamOnKnownGrid(s.knownGrid, s.robot, s.slamCurrentTarget, 0.28);
          if (replanned.found) {
            s.activeRoute = replanned.route;
            s.routeProg = 0;
            s.mambo.say("🧱 扫出新墙！实时重规划绕行！", "#059669", 1.5);
            this.setBanner("🧱 雷达点云刚扫出新障碍墙并写入右屏地图 → 规划器立即在已建地图上重规划绕开新墙！");
          }
        }

        const reachedTarget = idx >= s.activeRoute.length - 1 ||
          (s.slamCurrentTarget && Math.hypot(s.robot.x - s.slamCurrentTarget.x, s.robot.y - s.slamCurrentTarget.y) < 0.72);

        if (res.coveragePct >= 95 && !s.slamDoneNotified) {
          s.running = false;
          s.slamAutoExplore = false;
          s.activeRoute = [];
          s.slamCurrentTarget = null;
          s.pathRibbon.clear();
          s.slamDoneNotified = true;
          s.mambo.triggerHappy(`🗺️ SLAM 建图完成 (${res.coveragePct}%)！`);
          this.particles.burst(toWX(s.robot.x), 1.0, toWZ(s.robot.y), { count: 32 });
          this.audio.playSfxThenVoice("victory", "mambo", "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.0, voiceDelayMs: 220, priority: 4 });
          this.setBanner(`🎉 SLAM 建图完成！覆盖率 ${res.coveragePct}% → 点击「🎯 AMCL定位」体验车子不动、用 360 颗粒子全局射线比对找回自己！`);
          this.unlockGoal(0);
        } else if (reachedTarget) {
          if (s.slamAutoExplore) {
            s.slamTargetIdx++;
            if (s.slamTargetIdx < s.slamTargets.length) {
              s.slamCurrentTarget = s.slamTargets[s.slamTargetIdx];
              const nextPlan = planSlamOnKnownGrid(s.knownGrid, s.robot, s.slamCurrentTarget, 0.28);
              if (nextPlan.found) {
                s.activeRoute = nextPlan.route;
                s.routeProg = 0;
              } else {
                s.running = false;
                s.slamAutoExplore = false;
                s.pathRibbon.clear();
              }
            } else {
              s.running = false;
              s.slamAutoExplore = false;
              s.activeRoute = [];
              s.slamCurrentTarget = null;
              s.pathRibbon.clear();
              if (!s.slamDoneNotified) {
                s.slamDoneNotified = true;
                s.mambo.triggerHappy(`🗺️ SLAM 建图完成 (${res.coveragePct}%)！`);
                this.particles.burst(toWX(s.robot.x), 1.0, toWZ(s.robot.y), { count: 32 });
                this.audio.playSfxThenVoice("victory", "mambo", "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.0, voiceDelayMs: 220, priority: 4 });
                this.setBanner(`🎉 SLAM 建图完成！覆盖率 ${res.coveragePct}% → 点击「🎯 AMCL定位」体验车子不动、用 360 颗粒子全局射线比对找回自己！`);
                this.unlockGoal(0);
              }
            }
          } else {
            s.running = false;
            s.activeRoute = [];
            s.slamCurrentTarget = null;
            s.pathRibbon.clear();
            s.mambo.say(`✅ 已抵达探索点 (覆盖 ${res.coveragePct}%)`, "#10b981", 1.8);
          }
        }
      } else {
        s.amclAccumDist += stepD;
        if (s.amclAccumDist >= 0.92) {
          const ds = Math.hypot(s.robot.x - s.amclLastPose.x, s.robot.y - s.amclLastPose.y);
          let dYaw = s.robot.yaw - s.amclLastPose.yaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          s.amclStats = s.amcl.step(s.robot, ds, dYaw);
          s.amclLastPose = { ...s.robot };
          s.amclAccumDist = 0;
          this.audio.playSfx("radar_ping", { volume: 0.34, cooldownMs: 420, maxDuration: 0.45 });
          if (s.amclStats.converged && !s.convergedNotified) {
            s.convergedNotified = true;
            s.running = false;
            s.pathRibbon.clear();
            s.teio.triggerHappy(`🎯 AMCL 收敛成功! 误差 ${(s.amclStats.posError * s.CELL).toFixed(2)}m`);
            this.particles.burst(toWX(nx), 1.0, toWZ(ny), { count: 34 });
            this.audio.playSfxThenVoice("victory", "teio", "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.0, voiceDelayMs: 220, priority: 4 });
            this.setBanner(`🎉 AMCL 仅用 ${s.amcl.stepCount} 轮重采样就从 360 颗全图粒子收敛锁定帝王！快试试「🛸 绑架测试!」看它重新找回自己！`);
            this.unlockGoal(1);
          }
        }
      }
    }

    this.syncSlamVisuals(dt, false, freshPts);
  };

  // =========================================================================
  // 新增模式 C：EP.07 行为树与脱困恢复 (bt_recovery) —— 走廊居中规划 + 黄金船两段真实走路让道！
  // =========================================================================
  P.initBtRecoveryMode = function (scenario = "ghost") {
    this.clearSceneObjects();
    const COLS = 20, ROWS = 13, CELL = 0.78;
    const W = COLS * CELL, H = ROWS * CELL;
    const toWX = gx => (gx - COLS / 2) * CELL;
    const toWZ = gy => (gy - ROWS / 2) * CELL;

    this.floorHitPlane = this.addStagePlatform(W, H, 0, 0, COLS, ROWS);

    const wallContainer = new THREE.Group();
    const ghostContainer = new THREE.Group();
    this.modeGroup.add(wallContainer, ghostContainer);

    const pathRibbon = new DynamicPathRibbon(0x10b981, { halfWidth: 0.10, y: 0.16 });
    this.modeGroup.add(pathRibbon.mesh);

    const lidarCloud = new LidarPointCloud3D(144, { rangeRings: [2.6, 4.8] });
    this.modeGroup.add(lidarCloud.group);

    const goalCell = { r: 6, c: 17 };
    const flag = createGoalFlag();
    flag.position.set(toWX(goalCell.c + 0.5), 0, toWZ(goalCell.r + 0.5));
    this.modeGroup.add(flag);

    const mambo = this.registerActor(new Actor3D("mambo", this.registry, {
      roleTag: "诗歌剧 · bt_navigator",
      showLidar: true,
      scale: 0.90,
      collisionRadius: 0.46
    }));
    const goldship = this.registerActor(new Actor3D("goldship", this.registry, {
      roleTag: "黄金船 · 堵门测试员",
      scale: 0.88,
      collisionRadius: 0.50
    }));
    mambo.group.userData.isActorRoot = true;
    goldship.group.userData.isActorRoot = true;
    this.modeGroup.add(mambo.group, goldship.group);

    this.sim = {
      COLS, ROWS, CELL, goalCell,
      scenario,
      recoveryEnabled: true,
      wallContainer, ghostContainer, pathRibbon, lidarCloud,
      mambo, goldship,
      staticGrid: createGrid(ROWS, COLS, COST_FREE),
      ghostCells: [],
      blockerActive: false,
      gsPos: { x: 10.5, y: 6.5, yaw: Math.PI },
      gsSpeed: 0,
      robot: { x: 2.5, y: 6.5, yaw: 0 },
      phase: "idle",
      phaseTimer: 0,
      drivePts: [],
      driveProg: 0,
      spinStartYaw: 0,
      backupStart: { x: 0, y: 0 },
      backupTarget: { x: 0, y: 0 },
      btNodes: {
        root: "IDLE", compute: "IDLE", follow: "IDLE",
        clear: "IDLE", backup: "IDLE", spin: "IDLE", wait: "IDLE"
      }
    };

    this.setupBtScenario(scenario, false);
  };

  P.setupBtScenario = function (scenario = "ghost", autoRun = false) {
    const s = this.sim;
    if (!s || this.mode !== "bt_recovery") return;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    s.scenario = scenario;
    s.phase = "idle";
    s.phaseTimer = 0;
    s.drivePts = [];
    s.driveProg = 0;
    s.gsSpeed = 0;
    s.robot = { x: 2.5, y: 6.5, yaw: 0 };
    s.mambo.setStuck(false);
    s.mambo.setExpression("normal");
    s.pathRibbon.clear();
    s.btNodes = { root: "IDLE", compute: "IDLE", follow: "IDLE", clear: "IDLE", backup: "IDLE", spin: "IDLE", wait: "IDLE" };

    const g = createGrid(s.ROWS, s.COLS, COST_FREE);
    for (let c = 0; c < s.COLS; c++) { g[0][c] = COST_LETHAL; g[s.ROWS - 1][c] = COST_LETHAL; }
    for (let r = 0; r < s.ROWS; r++) { g[r][0] = COST_LETHAL; g[r][s.COLS - 1] = COST_LETHAL; }

    s.ghostCells = [];
    s.blockerActive = false;

    if (scenario === "ghost") {
      for (let r = 1; r <= 4; r++) g[r][10] = COST_LETHAL;
      for (let r = 8; r <= 11; r++) g[r][10] = COST_LETHAL;
      s.ghostCells = [{ r: 5, c: 10 }, { r: 6, c: 10 }, { r: 7, c: 10 }];
      s.goldship.group.visible = true;
      s.gsPos = { x: 14.0, y: 2.8, yaw: Math.PI * 0.75 };
      s.goldship.say("👻 我刚路过留的旧地图残影！", "#ef5b6c", 2.8);
      this.setBanner("【场景① 幽灵残影卡死】黄金船早走远了，但代价地图门口残留 3 格过期红块(254) → 看行为树触发 ClearCostmap 清障复活！");
    } else if (scenario === "deadend") {
      for (let c = 6; c <= 12; c++) g[1][c] = COST_LETHAL;
      for (let c = 6; c <= 12; c++) g[5][c] = COST_LETHAL;
      for (let r = 1; r <= 5; r++) g[r][12] = COST_LETHAL;
      for (let r = 6; r <= 7; r++) g[r][10] = COST_LETHAL;
      s.robot = { x: 3.0, y: 3.5, yaw: 0 };
      s.goldship.group.visible = true;
      s.gsPos = { x: 14.4, y: 3.5, yaw: Math.PI };
      s.goldship.say("🚧 前方死胡同封死啦！", "#ef5b6c", 2.8);
      this.setBanner("【场景② 死胡同卡死】诗歌剧一头扎进上方窄死胡同贴墙卡死 → 看行为树依次执行 BackUp 倒车 → Spin 360° 扫码 → 居中绕行！");
    } else {
      for (let r = 1; r <= 4; r++) g[r][10] = COST_LETHAL;
      for (let r = 8; r <= 11; r++) g[r][10] = COST_LETHAL;
      s.blockerActive = true;
      s.goldship.group.visible = true;
      s.gsPos = { x: 10.5, y: 6.5, yaw: Math.PI };
      s.goldship.say("😈 唯一窄门被我占啦！", "#ef5b6c", 2.4);
      this.setBanner("【场景③ 阿船堵门僵持】黄金船真的挡在唯一窄门！ClearCostmap 清不掉真障碍 → 行为树自动转入 Wait 礼让等待，等阿船走开续跑！");
    }

    s.staticGrid = g;
    this.rebuildBtVisualMeshes();
    s.mambo.setPose(toWX(s.robot.x), toWZ(s.robot.y), Math.PI / 2 - s.robot.yaw, 0, true);
    s.goldship.setPose(toWX(s.gsPos.x), toWZ(s.gsPos.y), Math.PI / 2 - s.gsPos.yaw, 0, true);
    this.syncBtVisuals(0, true);

    if (autoRun) this.startBtRun();
  };

  P.rebuildBtVisualMeshes = function () {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    while (s.wallContainer.children.length > 0) {
      const ch = s.wallContainer.children[0];
      s.wallContainer.remove(ch);
      disposeObject3D(ch);
    }
    while (s.ghostContainer.children.length > 0) {
      const ch = s.ghostContainer.children[0];
      s.ghostContainer.remove(ch);
      disposeObject3D(ch);
    }
    s.wallContainer.add(buildWallInstancedGroup(s.staticGrid, s.CELL, 0, 0.68, 0xa78bfa));

    if (s.ghostCells.length) {
      const dual = !!this.dualMapOpen;
      if (dual) {
        // 双地图模式：左屏现实世界门口保持物理空旷（仅留极淡地面虚框提示“此处现实为空”），而右屏 RViz 赫然显示 3 格鲜红幽灵墙 254！
        const floorHint = new THREE.Mesh(
          new THREE.PlaneGeometry(s.CELL * 1.15, s.CELL * 3.0),
          new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.14, side: THREE.DoubleSide })
        );
        floorHint.rotation.x = -Math.PI / 2;
        floorHint.position.set(toWX(10.5), 0.03, toWZ(6.5));
        s.ghostContainer.add(floorHint);
        const sp = makeLabelSprite("✨ 现实门口为空 (看右屏残影!)", "#ecfdf5", "#10b981", "#047857");
        sp.position.set(toWX(10.5), 1.05, toWZ(6.5));
        sp.scale.set(2.35, 0.44, 1);
        s.ghostContainer.add(sp);
      } else {
        s.ghostCells.forEach(gc => {
          const m = new THREE.Mesh(
            new THREE.BoxGeometry(s.CELL * 0.9, 0.40, s.CELL * 0.9),
            new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0x991b1b, emissiveIntensity: 0.35, transparent: true, opacity: 0.58 })
          );
          m.position.set(toWX(gc.c + 0.5), 0.20, toWZ(gc.r + 0.5));
          s.ghostContainer.add(m);
        });
        const sp = makeLabelSprite("👻 过期残影 254(已空)", "#fff1f2", "#f43f5e", "#be123c");
        sp.position.set(toWX(10.5), 1.12, toWZ(6.5));
        sp.scale.set(2.05, 0.44, 1);
        s.ghostContainer.add(sp);
      }
    }
  };

  P.planBtPath = function (includeGhosts = true, includeBlocker = true) {
    const s = this.sim;
    const base = s.staticGrid.map(row => row.slice());
    if (includeGhosts) {
      s.ghostCells.forEach(gc => { base[gc.r][gc.c] = COST_LETHAL; });
    }
    if (includeBlocker && s.blockerActive) {
      for (let r = 5; r <= 7; r++) base[r][10] = COST_LETHAL;
    }
    // 使用近墙软缓冲代价图规划，让诗歌剧自然走走廊正中央（离墙 >= 1.0 格），绝不蹭墙角！
    const buffered = buildWallBufferedCostGrid(base, 54, 16);
    const start = { r: Math.max(1, Math.min(s.ROWS - 2, Math.floor(s.robot.y))), c: Math.max(1, Math.min(s.COLS - 2, Math.floor(s.robot.x))) };
    const pl = new StepPlanner(buffered, start, s.goalCell, { algo: "astar", useCost: true, costWeight: 1.0 });
    pl.step(1400);
    if (!pl.found) return [];
    const smoothed = smoothPath(pl.path, 2);
    const dense = resamplePolyline(smoothed, 0.24);
    // 离墙安全推回
    for (let i = 0; i < dense.length; i++) {
      const p = dense[i];
      const d0 = minDistanceToWalls(p.x, p.y, base);
      if (d0 < 0.88) {
        let px = 0, py = 0;
        const cr = Math.floor(p.y), cc = Math.floor(p.x);
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const rr = cr + dr, ccc = cc + dc;
            if (rr >= 0 && rr < s.ROWS && ccc >= 0 && ccc < s.COLS && base[rr][ccc] >= COST_LETHAL) {
              const dx = p.x - (ccc + 0.5), dy = p.y - (rr + 0.5);
              const d = Math.hypot(dx, dy);
              if (d > 1e-4 && d < 1.8) { px += (dx / d) * (1.8 - d); py += (dy / d) * (1.8 - d); }
            }
          }
        }
        const plen = Math.hypot(px, py);
        if (plen > 1e-4) { p.x += (px / plen) * (0.92 - d0); p.y += (py / plen) * (0.92 - d0); }
      }
    }
    return dense;
  };

  P.startBtRun = function () {
    const s = this.sim;
    if (!s || this.mode !== "bt_recovery") return;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    s.mambo.setStuck(false);
    s.mambo.setExpression("normal");
    s.btNodes = { root: "RUNNING", compute: "RUNNING", follow: "IDLE", clear: "IDLE", backup: "IDLE", spin: "IDLE", wait: "IDLE" };
    this.audio.playRoleVoice("mambo", "start", { priority: 3 });

    if (s.scenario === "ghost") {
      s.drivePts = resamplePolyline([{ x: s.robot.x, y: s.robot.y }, { x: 7.4, y: 6.5 }], 0.24);
    } else if (s.scenario === "deadend") {
      s.drivePts = resamplePolyline([{ x: s.robot.x, y: s.robot.y }, { x: 10.2, y: 3.5 }], 0.24);
    } else {
      s.drivePts = resamplePolyline([{ x: s.robot.x, y: s.robot.y }, { x: 8.1, y: 6.5 }], 0.24);
    }
    s.driveProg = 0;
    s.phase = "drive_to_stuck";
    s.pathRibbon.setColor(0xf59e0b);
    s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.robot.x), toWZ(s.robot.y), s.drivePts, 0, toWX, toWZ));
  };

  P.syncBtVisuals = function (dt, snap = false) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    const moving = s.phase === "drive_to_stuck" || s.phase === "drive_goal" || s.phase === "backup" || s.phase === "spin";
    s.mambo.setPose(toWX(s.robot.x), toWZ(s.robot.y), Math.PI / 2 - s.robot.yaw, moving ? 3.0 : 0, snap);
    s.mambo.update(dt);
    if (s.goldship.group.visible) {
      s.goldship.setPose(toWX(s.gsPos.x), toWZ(s.gsPos.y), Math.PI / 2 - s.gsPos.yaw, s.gsSpeed, snap);
      s.goldship.update(dt);
    }

    const pts = [];
    for (let i = 0; i < 144; i++) {
      const a = s.robot.yaw + (i / 144) * Math.PI * 2;
      const hit = castGridRay(s.staticGrid, s.robot.x, s.robot.y, a, 6.2, 0.16);
      let d = hit.dist, hx = hit.hitX, hy = hit.hitY, ht = hit.hitCell ? "wall" : "range";
      if (s.blockerActive) {
        const dx = Math.cos(a), dy = Math.sin(a);
        const fx = s.robot.x - s.gsPos.x, fy = s.robot.y - s.gsPos.y;
        const b = 2 * (fx * dx + fy * dy);
        const c = fx * fx + fy * fy - 0.72 * 0.72;
        const disc = b * b - 4 * c;
        if (disc >= 0) {
          const t = (-b - Math.sqrt(disc)) * 0.5;
          if (t > 0.2 && t < d) { d = t; hx = s.robot.x + dx * t; hy = s.robot.y + dy * t; ht = "dynamic"; }
        }
      }
      pts.push({ angle: a, dist: d, x: hx, y: hy, hitType: ht });
    }
    s.lidarCloud.update(dt, toWX(s.robot.x), toWZ(s.robot.y), pts, toWX, toWZ, true);

    const phaseLabels = {
      idle: "待命",
      drive_to_stuck: "FollowPath 前进中",
      stuck_pause: "❌ 触发卡死检测!",
      clear_costmap: "🧹 ClearCostmap 清障",
      backup: "⏪ BackUp 安全倒车",
      spin: "🌀 Spin 360° 重扫",
      wait: "⏳ Wait 礼让等待",
      drive_goal: "✅ Replan 恢复冲线",
      done: "🎉 脱困成功!",
      failed: "⛔ 导航彻底中止!"
    };
    this.hudMetrics = [
      { label: "BT 状态", val: phaseLabels[s.phase] || s.phase, highlight: s.phase !== "idle" },
      { label: "恢复行为", val: s.recoveryEnabled ? "✅ 已启用" : "⛔ 已关闭", highlight: !s.recoveryEnabled },
      { label: "当前剧本", val: s.scenario === "ghost" ? "幽灵残影" : (s.scenario === "deadend" ? "死胡同脱困" : "阿船堵门") }
    ];
  };

  P.updateBtRecovery = function (dt) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    s.gsSpeed = 0;

    if (s.phase === "drive_to_stuck" || s.phase === "drive_goal") {
      s.driveProg += dt * 15.0;
      const idx = Math.min(s.drivePts.length - 1, Math.floor(s.driveProg));
      const nIdx = Math.min(s.drivePts.length - 1, idx + 1);
      const f = s.driveProg - idx;
      const p0 = s.drivePts[idx], p1 = s.drivePts[nIdx];
      s.robot.x = p0.x + (p1.x - p0.x) * f;
      s.robot.y = p0.y + (p1.y - p0.y) * f;
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 1e-3) {
        s.robot.yaw = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      }
      s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.robot.x), toWZ(s.robot.y), s.drivePts, s.driveProg, toWX, toWZ));

      if (idx >= s.drivePts.length - 1) {
        if (s.phase === "drive_to_stuck") {
          s.pathRibbon.clear();
          s.btNodes.compute = s.scenario === "ghost" ? "FAILURE" : "SUCCESS";
          s.btNodes.follow = "FAILURE";
          if (!s.recoveryEnabled) {
            s.phase = "failed";
            s.btNodes.root = "FAILURE";
            s.mambo.setStuck(true, "⛔ 无恢复行为！导航报错中止！");
            this.shake(0.45);
            this.audio.playSfxThenVoice("error", "mambo", "alert", { sfxVolume: 0.56, voiceDelayMs: 180, priority: 4 });
            this.setBanner("⛔ 已关闭 BT 恢复行为：一旦遇到幽灵残影或死胡同，导航直接永久报错 Aborted！快勾选【开启 BT 脱困恢复】对比！");
            this.unlockGoal(0);
          } else {
            s.phase = "stuck_pause";
            s.phaseTimer = 1.05;
            s.mambo.say("⚠️ 前方卡死！触发行为树 Fallback 脱困！", "#f59e0b", 1.5, { offsetX: -0.65 });
            this.audio.playSfx("mood_down", { volume: 0.65 });
            if (s.scenario === "blocker") {
              s.goldship.say("😈 借过？等我伸个懒腰！", "#ef5b6c", 2.0, { offsetX: 0.75 });
            }
          }
        } else {
          s.phase = "done";
          s.pathRibbon.clear();
          s.btNodes.root = "SUCCESS";
          s.btNodes.compute = "SUCCESS";
          s.btNodes.follow = "SUCCESS";
          s.mambo.triggerHappy("🎉 BT 行为树自动脱困冲线！");
          this.particles.burst(toWX(s.goalCell.c + 0.5), 1.0, toWZ(s.goalCell.r + 0.5), { count: 36 });
          this.audio.playSfxThenVoice("victory", "mambo", "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.0, voiceDelayMs: 220, priority: 4 });
          this.setBanner("🎉 脱困成功！这就是真实 ROS2 Nav2 用 Behavior Tree 编排恢复动作的核心威力！");
          this.unlockGoal(s.scenario === "deadend" ? 2 : 1);
        }
      }
    } else if (s.phase === "stuck_pause") {
      s.phaseTimer -= dt;
      if (s.phaseTimer <= 0) {
        if (s.scenario === "ghost") {
          s.phase = "clear_costmap";
          s.phaseTimer = 1.3;
          s.btNodes.clear = "RUNNING";
          s.mambo.say("🧹 BT: 执行 ClearEntireCostmap!", "#7c3aed", 1.6);
          this.setBanner("🧹 行为树触发【1. ClearEntireCostmap】：清空过期局部代价地图，抹掉门口虚假红点残影！");
          this.audio.playSfx("radar_ping", { volume: 0.6 });
        } else if (s.scenario === "deadend") {
          s.phase = "backup";
          s.phaseTimer = 0;
          s.backupStart = { x: s.robot.x, y: s.robot.y };
          s.backupTarget = { x: 3.8, y: 3.5 };
          s.btNodes.clear = "SUCCESS";
          s.btNodes.backup = "RUNNING";
          s.mambo.say("⏪ BT: 执行 BackUp 安全倒车退出死胡同!", "#3b82f6", 1.8);
          this.setBanner("⏪ 行为树触发【2. BackUp 倒车恢复】：先退出狭窄死胡同，给自己腾出转向空间！");
          this.audio.playRoleVoice("mambo", "alert", { priority: 3 });
        } else {
          s.phase = "clear_costmap";
          s.phaseTimer = 1.1;
          s.btNodes.clear = "RUNNING";
          s.mambo.say("🧹 BT: 先试 ClearCostmap...咦阿船还在!", "#7c3aed", 1.5, { offsetX: -0.65 });
          this.setBanner("🧹 行为树先尝试【1. ClearCostmap】——但雷达再次扫到黄金船，说明是真障碍不是残影！");
          this.audio.playSfx("radar_ping", { volume: 0.55 });
        }
      }
    } else if (s.phase === "clear_costmap") {
      s.phaseTimer -= dt;
      if (s.phaseTimer <= 0) {
        s.btNodes.clear = "SUCCESS";
        if (s.scenario === "ghost") {
          s.ghostCells.forEach(gc => {
            this.particles.burst(toWX(gc.c + 0.5), 0.4, toWZ(gc.r + 0.5), { count: 14, colors: [0xa78bfa, 0x38bdf8, 0xffffff] });
          });
          s.ghostCells = [];
          this.rebuildBtVisualMeshes();
          s.drivePts = this.planBtPath(true, true);
          s.driveProg = 0;
          s.phase = "drive_goal";
          s.btNodes.compute = "SUCCESS";
          s.btNodes.follow = "RUNNING";
          s.pathRibbon.setColor(0x10b981);
          s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.robot.x), toWZ(s.robot.y), s.drivePts, 0, toWX, toWZ));
          s.mambo.say("✨ 幽灵残影清除！重规划成功出发！", "#10b981", 1.8);
          this.setBanner("✨ 幽灵残影已清除 → ComputePathToPose 重新算通绿线 → FollowPath 丝滑穿过窄门！");
          this.audio.playRoleVoice("mambo", "start", { priority: 3 });
        } else {
          s.phase = "wait";
          s.phaseTimer = 2.6;
          s.btNodes.wait = "RUNNING";
          s.mambo.say("⏳ BT: 切入 Wait 礼让等待...", "#0ea5e9", 2.2, { offsetX: -0.65 });
          this.setBanner("⏳ 行为树自动转入【4. Wait 礼让等待】：不硬撞、不乱转，静待动态挡路黄金船走开！");
          this.audio.playRoleVoice("mambo", "curious", { priority: 2 });
        }
      }
    } else if (s.phase === "backup") {
      s.phaseTimer += dt * 0.62;
      const t = Math.min(1, s.phaseTimer);
      s.robot.x = s.backupStart.x + (s.backupTarget.x - s.backupStart.x) * t;
      s.robot.y = s.backupStart.y + (s.backupTarget.y - s.backupStart.y) * t;
      if (t >= 1) {
        s.btNodes.backup = "SUCCESS";
        s.btNodes.spin = "RUNNING";
        s.phase = "spin";
        s.phaseTimer = 0;
        s.spinStartYaw = s.robot.yaw;
        s.mambo.say("🌀 BT: 执行 Spin 360° 全向重扫地图！", "#ec7492", 1.8);
        this.setBanner("🌀 行为树触发【3. Spin 原地旋转 360°】：激光雷达重新环扫四周，发现下方畅通绕行通道！");
        this.audio.playSfx("radar_ping", { volume: 0.55 });
      }
    } else if (s.phase === "spin") {
      s.phaseTimer += dt * 0.72;
      const t = Math.min(1, s.phaseTimer);
      s.robot.yaw = s.spinStartYaw + t * Math.PI * 2;
      if (t >= 1) {
        s.btNodes.spin = "SUCCESS";
        s.drivePts = this.planBtPath(true, true);
        s.driveProg = 0;
        s.phase = "drive_goal";
        s.btNodes.compute = "SUCCESS";
        s.btNodes.follow = "RUNNING";
        s.pathRibbon.setColor(0x10b981);
        s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.robot.x), toWZ(s.robot.y), s.drivePts, 0, toWX, toWZ));
        s.mambo.say("🗺️ 找到下方绕行路啦！重新出发！", "#10b981", 1.8);
        this.setBanner("🗺️ Spin 重扫完成 → 重新规划出下方居中绕行绿线 → FollowPath 优雅脱离死胡同冲向终点！");
        this.audio.playRoleVoice("mambo", "start", { priority: 3 });
      }
    } else if (s.phase === "wait") {
      s.phaseTimer -= dt;
      // 两段式真实跑步让路：先正东走出窄门至 x=13.5（绝不斜穿门框墙！），再正北走到 y=2.8 旁观！
      if (s.phaseTimer < 1.5 && s.blockerActive) {
        if (s.gsPos.x < 13.5) {
          s.gsPos.x = Math.min(13.5, s.gsPos.x + dt * 4.4);
          s.gsPos.yaw = 0;
          s.gsSpeed = 3.2;
        } else if (s.gsPos.y > 2.8) {
          s.gsPos.y = Math.max(2.8, s.gsPos.y - dt * 4.6);
          s.gsPos.yaw = -Math.PI / 2;
          s.gsSpeed = 3.2;
        } else {
          s.blockerActive = false;
          s.gsPos.yaw = Math.PI * 0.75;
          s.gsSpeed = 0;
          s.goldship.say("👋 行吧让给你过！", "#ef5b6c", 1.8);
          this.audio.playRoleVoice("goldship", "curious", { priority: 2 });
        }
      }
      if (s.phaseTimer <= 0 && !s.blockerActive) {
        s.btNodes.wait = "SUCCESS";
        s.drivePts = this.planBtPath(true, true);
        s.driveProg = 0;
        s.phase = "drive_goal";
        s.btNodes.compute = "SUCCESS";
        s.btNodes.follow = "RUNNING";
        s.pathRibbon.setColor(0x10b981);
        s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.robot.x), toWZ(s.robot.y), s.drivePts, 0, toWX, toWZ));
        s.mambo.say("✅ 道路清空！恢复 FollowPath 通过！", "#10b981", 1.8);
        this.setBanner("✅ Wait 结束且雷达确认窄门清空 → 行为树无缝切回 FollowPath 冲向终点！");
        this.audio.playRoleVoice("mambo", "start", { priority: 3 });
      }
    }

    this.syncBtVisuals(dt, false);
  };

  // =========================================================================
  // 2D HUD 专属叠加卡片：双地图开启时停靠右屏 RViz 下方，单3D时停靠左下角，绝不遮挡按钮栏！
  // =========================================================================
  P.renderExtraHudOverlay = function (ctx, w, h, docked = false) {
    if (this.mode === "tf" && this.sim && this.sim.tfState) {
      const s = this.sim;
      const tf = s.tfState;
      const pw = docked ? w - 4 : 334;
      const ph = docked ? h - 4 : 122;
      const px = docked ? 2 : 18;
      const py = docked ? 2 : h - ph - 128;
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.strokeStyle = s.localizationEnabled && Math.abs(s.laserYawOffsetDeg) < 5 ? "#86efac" : "#fda4af";
      ctx.lineWidth = 2.2;
      this.roundRect(ctx, px, py, pw, ph, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#3b2d2f";
      ctx.font = "900 12.5px 'Microsoft YaHei', sans-serif";
      ctx.fillText("🌳 ROS2 /tf 实时坐标变换链", px + 14, py + 24);

      const rows = [
        { k: "map → odom", v: s.localizationEnabled ? `实时拉回 Δ=${(tf.driftDist * s.CELL).toFixed(2)}m ✅` : "Identity (未校正!)", col: s.localizationEnabled ? "#059669" : "#ef4444" },
        { k: "odom → base_link", v: `(${(tf.odomToBase.x * s.CELL).toFixed(2)}, ${(tf.odomToBase.y * s.CELL).toFixed(2)})m · 漂移 ${(tf.driftDist * s.CELL).toFixed(2)}m`, col: "#2563eb" },
        { k: "base → laser_link", v: `yaw = ${s.laserYawOffsetDeg >= 0 ? "+" : ""}${s.laserYawOffsetDeg}° ${Math.abs(s.laserYawOffsetDeg) >= 5 ? "⚠️歪了!" : "✅对齐"}`, col: Math.abs(s.laserYawOffsetDeg) >= 5 ? "#d97706" : "#059669" }
      ];
      rows.forEach((r, i) => {
        const y = py + 52 + i * 28;
        ctx.fillStyle = "#6b5559";
        ctx.font = "800 11.2px Consolas, monospace";
        ctx.fillText(r.k, px + 14, y);
        ctx.fillStyle = r.col;
        ctx.font = "800 11.2px Consolas, 'Microsoft YaHei', sans-serif";
        ctx.fillText(r.v, px + 132, y);
      });
      ctx.restore();
    } else if (this.mode === "bt_recovery" && this.sim && this.sim.btNodes) {
      const n = this.sim.btNodes;
      const pw = docked ? w - 4 : 336;
      const ph = docked ? h - 4 : 134;
      const px = docked ? 2 : 18;
      const py = docked ? 2 : h - ph - 128;
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.strokeStyle = "#e9d5ff";
      ctx.lineWidth = 2.2;
      this.roundRect(ctx, px, py, pw, ph, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#5b21b6";
      ctx.font = "900 12.5px 'Microsoft YaHei', sans-serif";
      ctx.fillText("🌲 Nav2 Behavior Tree 实时 Tick 状态", px + 14, py + 23);

      const drawNode = (x, y, bw, bh, label, status) => {
        const pal = {
          IDLE:    { bg: "#f8fafc", bd: "#cbd5e1", fg: "#64748b" },
          RUNNING: { bg: "#dbeafe", bd: "#3b82f6", fg: "#1d4ed8" },
          SUCCESS: { bg: "#dcfce7", bd: "#10b981", fg: "#047857" },
          FAILURE: { bg: "#ffe4e6", bd: "#f43f5e", fg: "#be123c" }
        }[status || "IDLE"];
        ctx.fillStyle = pal.bg;
        ctx.strokeStyle = pal.bd;
        ctx.lineWidth = status === "RUNNING" ? 2.5 : 1.6;
        this.roundRect(ctx, x, y, bw, bh, 8);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = pal.fg;
        ctx.font = "800 10.5px 'Microsoft YaHei', sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, x + bw / 2, y + bh / 2 + 0.5);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
      };

      const innerW = pw - 28;
      const halfW = (innerW - 10) / 2;
      drawNode(px + 14, py + 35, halfW, 25, `主分支: ComputePath`, n.compute);
      drawNode(px + 14 + halfW + 10, py + 35, halfW, 25, `主分支: FollowPath`, n.follow);

      ctx.fillStyle = "#7c3aed";
      ctx.font = "800 10.5px 'Microsoft YaHei', sans-serif";
      ctx.fillText("↳ 失败自动进入 RecoveryFallback 脱困序列：", px + 14, py + 78);

      const qW = (innerW - 18) / 4;
      drawNode(px + 14, py + 88, qW, 34, "🧹Clear", n.clear);
      drawNode(px + 14 + (qW + 6) * 1, py + 88, qW, 34, "⏪BackUp", n.backup);
      drawNode(px + 14 + (qW + 6) * 2, py + 88, qW, 34, "🌀Spin", n.spin);
      drawNode(px + 14 + (qW + 6) * 3, py + 88, qW, 34, "⏳Wait", n.wait);
      ctx.restore();
    }
  };

  // =========================================================================
  // 点击 3D 地板互动扩展（SLAM 点击指路严格只在已知地图 knownGrid 上规划，扫到新墙当场重规划绕行！）
  // =========================================================================
  P.handleExtraStageClick = function (pt) {
    if (this.mode === "slam" && this.sim && this.sim.subMode === "slam") {
      const s = this.sim;
      const c = Math.floor(pt.x / s.CELL + s.COLS / 2);
      const r = Math.floor(pt.z / s.CELL + s.ROWS / 2);
      if (r > 0 && r < s.ROWS - 1 && c > 0 && c < s.COLS - 1 && s.knownGrid[r][c] < COST_LETHAL) {
        const target = { x: c + 0.5, y: r + 0.5 };
        const planned = planSlamOnKnownGrid(s.knownGrid, s.robot, target, 0.28);
        if (planned.found && planned.route.length >= 2) {
          s.slamAutoExplore = false;
          s.slamCurrentTarget = target;
          s.activeRoute = planned.route;
          s.routeProg = 0;
          s.running = true;
          this.audio.playRoleVoice("mambo", "start", { priority: 2 });
          this.setBanner(`🗺️ 手动指路 (${c},${r})：先在当前已建地图上规划路径，路上点云一旦扫出未知新墙将当场标障并绕行！`);
        }
      }
      return true;
    }
    return false;
  };
}
