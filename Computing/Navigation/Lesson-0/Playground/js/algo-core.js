// 四大机器人导航核心算法真实数学引擎（多层 Costmap + 288 点数字固态激光雷达点云 + 真实碰撞 + DWA）

export const COST_FREE = 0;
export const COST_DANGER_ZONE = 155; // 高代价危险/减速区（非致命可通行，但代价极高，规划器会主动绕开！）
export const COST_INSCRIBED = 253;
export const COST_LETHAL = 254;
export const COST_UNKNOWN = -1;

export function createGrid(rows, cols, fill = COST_FREE) {
  return Array.from({ length: rows }, () => Array(cols).fill(fill));
}

export function cloneGrid(grid) {
  return grid.map(r => r.slice());
}

// 1. 合成真实 ROS2 分层代价地图（Master Costmap = StaticLayer + DangerCostLayer + ObstacleLayer + 轻度近墙梯度）
export function composeLayeredCostmap(staticGrid, dangerGrid, dynamicHits, {
  enableStatic = true,
  enableDanger = true,
  enableDynamic = true,
  enableSoftBuffer = true
} = {}) {
  const rows = staticGrid.length;
  const cols = staticGrid[0].length;
  const master = createGrid(rows, cols, COST_FREE);
  const lethalCells = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let cost = COST_FREE;
      if (enableStatic) {
        if (staticGrid[r][c] === COST_LETHAL) {
          cost = COST_LETHAL;
        } else if (staticGrid[r][c] === COST_UNKNOWN) {
          cost = COST_UNKNOWN;
        }
      }
      if (enableDanger && cost !== COST_LETHAL && cost !== COST_UNKNOWN) {
        const dz = dangerGrid[r][c];
        if (dz > cost) cost = dz;
      }
      if (enableDynamic && dynamicHits && dynamicHits.has(`${r},${c}`)) {
        cost = COST_LETHAL;
      }
      master[r][c] = cost;
      if (cost === COST_LETHAL) lethalCells.push([r, c]);
    }
  }

  // 在硬墙与动态障碍物紧邻 1.55 格范围叠一层温和的近障代价渐变（防止路径贴墙角穿模，同时体现连续 0~254 代价梯度）
  if (enableSoftBuffer && lethalCells.length > 0) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (master[r][c] === COST_LETHAL || master[r][c] === COST_UNKNOWN) continue;
        let minD = 99;
        for (let i = 0; i < lethalCells.length; i++) {
          const d = Math.hypot(r - lethalCells[i][0], c - lethalCells[i][1]);
          if (d < minD) minD = d;
        }
        if (minD <= 1.55) {
          const soft = Math.round(125 * Math.exp(-1.05 * (minD - 0.85)));
          if (soft > master[r][c]) master[r][c] = Math.min(140, soft);
        }
      }
    }
  }
  return master;
}

// 2. 计算真实 Nav2 风格高密度膨胀层（Euclidean Distance Transform + 指数衰减）
export function computeInflationGrid(baseGrid, { robotRadius = 1.25, inflationRadius = 4.2, costScaling = 0.85 } = {}) {
  const rows = baseGrid.length;
  const cols = baseGrid[0].length;
  const out = createGrid(rows, cols, COST_FREE);

  const obstacles = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (baseGrid[r][c] === COST_LETHAL) {
        obstacles.push([r, c]);
        out[r][c] = COST_LETHAL;
      } else if (baseGrid[r][c] === COST_UNKNOWN) {
        out[r][c] = COST_UNKNOWN;
      }
    }
  }
  if (inflationRadius <= 0.01 && robotRadius <= 0.01) return out;

  const maxR = Math.max(robotRadius, inflationRadius);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (baseGrid[r][c] === COST_LETHAL || baseGrid[r][c] === COST_UNKNOWN) continue;
      let minDist = Infinity;
      for (let i = 0; i < obstacles.length; i++) {
        const dr = r - obstacles[i][0];
        const dc = c - obstacles[i][1];
        const d = Math.hypot(dr, dc);
        if (d < minDist) minDist = d;
      }
      if (minDist <= robotRadius) {
        out[r][c] = COST_INSCRIBED;
      } else if (minDist <= maxR) {
        const factor = Math.exp(-costScaling * (minDist - robotRadius));
        const val = Math.round((COST_INSCRIBED - 1) * factor);
        out[r][c] = Math.max(1, Math.min(252, val));
      } else {
        out[r][c] = COST_FREE;
      }
    }
  }
  return out;
}

// 真实圆体 vs 栅格静态墙 AABB 碰撞检测
export function minDistanceToWalls(gx, gy, baseGrid) {
  const rows = baseGrid.length;
  const cols = baseGrid[0].length;
  let minD = Infinity;
  const minR = Math.max(0, Math.floor(gy) - 3);
  const maxR = Math.min(rows - 1, Math.floor(gy) + 3);
  const minC = Math.max(0, Math.floor(gx) - 3);
  const maxC = Math.min(cols - 1, Math.floor(gx) + 3);
  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      if (baseGrid[r][c] !== COST_LETHAL) continue;
      const cx = Math.max(c, Math.min(gx, c + 1));
      const cy = Math.max(r, Math.min(gy, r + 1));
      const d = Math.hypot(gx - cx, gy - cy);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

// 3. 高精度 2D 平面数字固态激光雷达点云扫描（288 束全帧同步有限量程扫描 + 二分表面精定位 + 真实遮挡盲区 + 实时发现）
export function scanLidarPointCloud(originX, originY, staticGrid, dynamicEntities, {
  rayCount = 288,
  maxRange = 8.4,
  jitter = 0.010,
  frameTick = 0
} = {}) {
  const rows = staticGrid.length;
  const cols = staticGrid[0].length;
  const points = []; // { angle, x, y, dist, hitType: 'wall'|'dynamic'|'border'|'range' }
  const dynamicHits = new Set();
  const detectedEntities = new Set();
  const clearedCells = new Set();

  const checkHit = (rx, ry) => {
    const c = Math.floor(rx);
    const r = Math.floor(ry);
    if (r < 0 || r >= rows || c < 0 || c >= cols) return { type: "border", r, c };
    if (staticGrid[r][c] === COST_LETHAL) return { type: "wall", r, c };
    for (let k = 0; k < dynamicEntities.length; k++) {
      const e = dynamicEntities[k];
      const er = e.radius || 0.72;
      if (Math.hypot(rx - e.x, ry - e.y) <= er) {
        return { type: "dynamic", r, c, entity: e };
      }
    }
    return null;
  };

  for (let i = 0; i < rayCount; i++) {
    const angle = (i / rayCount) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let hitDist = maxRange;
    let hitInfo = null;
    const stepSize = 0.14;
    let prevStep = 0.30;

    for (let step = 0.30; step <= maxRange; step += stepSize) {
      const rx = originX + dx * step;
      const ry = originY + dy * step;
      const hit = checkHit(rx, ry);
      if (hit) {
        // 3 次二分精定位，取 lo（墙面/障碍外表面紧贴处），绝不埋进墙体内部！
        let lo = prevStep;
        let hi = step;
        for (let b = 0; b < 3; b++) {
          const mid = (lo + hi) * 0.5;
          if (checkHit(originX + dx * mid, originY + dy * mid)) hi = mid;
          else lo = mid;
        }
        hitDist = Math.max(0.22, lo - 0.04);
        hitInfo = hit;
        break;
      }
      const c = Math.floor(rx);
      const r = Math.floor(ry);
      clearedCells.add(`${r},${c}`);
      prevStep = step;
    }

    if (hitInfo) {
      if (hitInfo.type === "dynamic") {
        dynamicHits.add(`${hitInfo.r},${hitInfo.c}`);
        const e = hitInfo.entity;
        if (e) detectedEntities.add(e);
        const ec = Math.floor(e.x), erow = Math.floor(e.y);
        if (erow >= 0 && erow < rows && ec >= 0 && ec < cols) dynamicHits.add(`${erow},${ec}`);
      }
      // 模拟数字雷达极微小的 15Hz 量化测距噪点（整帧同步刷新，无机械旋转滞后）
      const noise = Math.sin(i * 19.7 + frameTick * 3.1) * jitter;
      const d = Math.max(0.2, hitDist + noise);
      points.push({
        angle,
        dist: d,
        x: originX + dx * d,
        y: originY + dy * d,
        hitType: hitInfo.type
      });
    } else {
      // 超出雷达最大感知半径且无遮挡：返回 range 边界点用于绘制真实圆形可视扫描域（但不画实体回波点！）
      points.push({
        angle,
        dist: maxRange,
        x: originX + dx * maxRange,
        y: originY + dy * maxRange,
        hitType: "range"
      });
    }
  }
  return { points, dynamicHits, detectedEntities, clearedCells };
}

// 辅助：Theta* 视线直连检测（8方位离墙安全包络采样 LOS：既保证任意角直连，又绝不切墙角穿模或偷穿泥潭！）
function hasCleanLineOfSight(grid, r0, c0, r1, c1) {
  const rows = grid.length, cols = grid[0].length;
  const passable = (r, c) => r >= 0 && r < rows && c >= 0 && c < cols && grid[r][c] >= 0 && grid[r][c] < COST_INSCRIBED;
  const x0 = c0 + 0.5, y0 = r0 + 0.5;
  const x1 = c1 + 0.5, y1 = r1 + 0.5;
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(6, Math.ceil(dist * 7));
  const maxAllowed = Math.max(grid[r0][c0], grid[r1][c1], 10);
  const eps = 0.44;
  const diag = 0.34;
  const wallSafe = (px, py) => {
    const cr = Math.floor(py), cc = Math.floor(px);
    return passable(cr, cc) &&
      passable(Math.floor(py + eps), Math.floor(px)) &&
      passable(Math.floor(py - eps), Math.floor(px)) &&
      passable(Math.floor(py), Math.floor(px + eps)) &&
      passable(Math.floor(py), Math.floor(px - eps)) &&
      passable(Math.floor(py + diag), Math.floor(px + diag)) &&
      passable(Math.floor(py + diag), Math.floor(px - diag)) &&
      passable(Math.floor(py - diag), Math.floor(px + diag)) &&
      passable(Math.floor(py - diag), Math.floor(px - diag));
  };
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    const r = Math.floor(y), c = Math.floor(x);
    if (!wallSafe(x, y) || grid[r][c] > maxAllowed) return false;
  }
  return true;
}

function evalSegmentCost(grid, x0, y0, x1, y1, useCost = true, costWeight = 1.0) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  if (!useCost || dist < 1e-6) return dist;
  const rows = grid.length, cols = grid[0].length;
  const samples = Math.max(2, Math.ceil(dist * 3));
  let cSum = 0;
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const r = Math.max(0, Math.min(rows - 1, Math.floor(y0 + (y1 - y0) * t)));
    const c = Math.max(0, Math.min(cols - 1, Math.floor(x0 + (x1 - x0) * t)));
    cSum += (grid[r][c] / 28.0) * costWeight;
  }
  return dist + (cSum / samples) * dist;
}

// 将折线按等距重采样为匀速行驶点列（严格保留原始折角与曲率特征，绝不篡改算法真实输出线型！）
export function resamplePolyline(pts, spacing = 0.24) {
  if (!pts || pts.length < 2) return pts || [];
  const out = [{ x: pts[0].x, y: pts[0].y, yaw: pts[0].yaw }];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(segLen / spacing));
    const segYaw = Math.atan2(b.y - a.y, b.x - a.x);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const yaw = (a.yaw !== undefined && b.yaw !== undefined)
        ? a.yaw + ((((b.yaw - a.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * t)
        : segYaw;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, yaw });
    }
  }
  return out;
}

// 4. 全局路径规划五代客观演进引擎：
//    1代 BFS (1959) -> 2代 Dijkstra (1959, +代价g) -> 3代 A* (1968, +启发h)
//    -> 4代 Theta* (2007, +视线直连任意角) -> 5代 Hybrid A* (2008, +连续运动学 (x,y,θ) 转弯半径圆弧)
export class StepPlanner {
  constructor(costGrid, start, goal, { algo = "astar", useCost = true, costWeight = 1.0, allowDiagonal = true, startYaw = 0 } = {}) {
    this.grid = costGrid;
    this.rows = costGrid.length;
    this.cols = costGrid[0].length;
    this.start = { r: Math.floor(start.r), c: Math.floor(start.c) };
    this.goal = { r: Math.floor(goal.r), c: Math.floor(goal.c) };
    this.algo = algo;
    this.useCost = useCost;
    this.costWeight = costWeight;
    this.allowDiagonal = allowDiagonal;
    this.startYaw = startYaw;

    this.key = (r, c) => `${r},${c}`;
    this.gScore = new Map();
    this.cameFrom = new Map();
    this.closed = new Set();
    this.discovered = new Set();
    this.openList = [];

    this.done = false;
    this.found = false;
    this.path = [];
    this.visitedOrder = [];
    this.exploredArcs = []; // Hybrid A* 连续运动学搜索树弧段（供 3D 舞台实时画出真实车轮弧线树！）
    this.exploredCount = 0;
    this.geomLength = 0;
    this.totalPathCost = 0;
    this.mudCells = 0;
    this.turnCount = 0;
    this.maxCornerDeg = 0;

    if (this.isPassable(this.start.r, this.start.c) && this.isPassable(this.goal.r, this.goal.c)) {
      if (this.algo === "hybrid_astar") {
        this.initHybridAstar();
      } else {
        const sk = this.key(this.start.r, this.start.c);
        this.gScore.set(sk, 0);
        this.discovered.add(sk);
        this.openList.push({
          r: this.start.r,
          c: this.start.c,
          f: algo === "bfs" ? 0 : this.heuristic(this.start.r, this.start.c),
          g: 0
        });
      }
    } else {
      this.done = true;
      this.found = false;
    }
  }

  initHybridAstar() {
    // 预计算带障碍 2D Dijkstra 启发场（Dolgov et al. 2008 / ROS2 SmacPlannerHybrid 标准 Holonomic-with-Obstacles 启发式！）
    this.hGrid = createGrid(this.rows, this.cols, Infinity);
    const hq = [{ r: this.goal.r, c: this.goal.c, d: 0 }];
    this.hGrid[this.goal.r][this.goal.c] = 0;
    const dirs = [[-1,0,1],[1,0,1],[0,-1,1],[0,1,1],[-1,-1,1.414],[-1,1,1.414],[1,-1,1.414],[1,1,1.414]];
    while (hq.length > 0) {
      let bi = 0;
      for (let i = 1; i < hq.length; i++) if (hq[i].d < hq[bi].d) bi = i;
      const cur = hq.splice(bi, 1)[0];
      if (cur.d > this.hGrid[cur.r][cur.c]) continue;
      for (const [dr, dc, step] of dirs) {
        const nr = cur.r + dr, nc = cur.c + dc;
        if (!this.isPassable(nr, nc)) continue;
        if (dr !== 0 && dc !== 0 && (!this.isPassable(cur.r + dr, cur.c) || !this.isPassable(cur.r, cur.c + dc))) continue;
        const cc = this.useCost ? (this.grid[nr][nc] / 28.0) * this.costWeight : 0;
        const nd = cur.d + step + cc;
        if (nd < this.hGrid[nr][nc]) {
          this.hGrid[nr][nc] = nd;
          hq.push({ r: nr, c: nc, d: nd });
        }
      }
    }

    const sx = this.start.c + 0.5, sy = this.start.r + 0.5;
    this.hybridYawBins = 24;
    this.hybridStepLen = 1.05;
    this.hybridSubSteps = 5;
    this.hybridActions = [
      { dir: 1, kappa: -0.50 },
      { dir: 1, kappa: -0.25 },
      { dir: 1, kappa: 0.00 },
      { dir: 1, kappa: 0.25 },
      { dir: 1, kappa: 0.50 },
      { dir: -1, kappa: -0.45 },
      { dir: -1, kappa: 0.45 }
    ];
    const sk = this.hybridBin(sx, sy, this.startYaw);
    this.gScore.set(sk, 0);
    this.openList.push({
      x: sx, y: sy, yaw: this.startYaw,
      g: 0, f: this.hybridHeuristic(sx, sy),
      parent: null, arc: [{ x: sx, y: sy, yaw: this.startYaw }],
      steer: 0, dir: 1
    });
  }

  hybridBin(x, y, yaw) {
    const r = Math.floor(y), c = Math.floor(x);
    const a = ((yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const yb = Math.floor((a / (Math.PI * 2)) * this.hybridYawBins) % this.hybridYawBins;
    return `${r},${c},${yb}`;
  }

  hybridHeuristic(x, y) {
    const r = Math.max(0, Math.min(this.rows - 1, Math.floor(y)));
    const c = Math.max(0, Math.min(this.cols - 1, Math.floor(x)));
    const hd = this.hGrid[r][c];
    return Number.isFinite(hd) ? hd : Math.hypot(x - (this.goal.c + 0.5), y - (this.goal.r + 0.5));
  }

  heuristic(r, c) {
    return Math.hypot(r - this.goal.r, c - this.goal.c);
  }

  isPassable(r, c) {
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return false;
    const v = this.grid[r][c];
    return v >= 0 && v < COST_INSCRIBED;
  }

  stepHybridOne() {
    if (this.openList.length === 0 || this.exploredCount >= 2600) {
      this.done = true;
      this.found = false;
      return;
    }
    let bestIdx = 0;
    for (let i = 1; i < this.openList.length; i++) {
      if (this.openList[i].f < this.openList[bestIdx].f) bestIdx = i;
    }
    const cur = this.openList.splice(bestIdx, 1)[0];
    const ck = this.hybridBin(cur.x, cur.y, cur.yaw);
    if (this.closed.has(ck)) return;

    this.closed.add(ck);
    this.exploredCount++;
    this.visitedOrder.push({ r: Math.max(0, Math.min(this.rows - 1, Math.floor(cur.y))), c: Math.max(0, Math.min(this.cols - 1, Math.floor(cur.x))), g: cur.g });
    if (cur.arc.length >= 2) this.exploredArcs.push(cur.arc);

    const gx = this.goal.c + 0.5, gy = this.goal.r + 0.5;
    if (Math.hypot(cur.x - gx, cur.y - gy) <= 0.95) {
      this.done = true;
      this.found = true;
      const chain = [];
      let n = cur;
      while (n) { chain.push(n); n = n.parent; }
      chain.reverse();
      const pts = [];
      for (const node of chain) {
        for (let i = pts.length ? 1 : 0; i < node.arc.length; i++) {
          const p = node.arc[i];
          pts.push({ x: p.x, y: p.y, yaw: p.yaw, r: Math.floor(p.y), c: Math.floor(p.x) });
        }
      }
      this.path = pts;
      this.computePathStats();
      return;
    }

    const ds = this.hybridStepLen / this.hybridSubSteps;
    for (const { dir, kappa } of this.hybridActions) {
      let x = cur.x, y = cur.y, yaw = cur.yaw;
      const arc = [{ x, y, yaw }];
      let ok = true;
      let terrainCost = 0;
      for (let s = 0; s < this.hybridSubSteps; s++) {
        yaw += dir * kappa * ds;
        x += dir * Math.cos(yaw) * ds;
        y += dir * Math.sin(yaw) * ds;
        const r = Math.floor(y), c = Math.floor(x);
        if (!this.isPassable(r, c)) { ok = false; break; }
        // 8方位连续包络防切墙角碰撞检测（确保圆弧轨迹与 3D 墙体零穿模！）
        const m = 0.45, dm = 0.34;
        if (!this.isPassable(Math.floor(y + m), Math.floor(x)) || !this.isPassable(Math.floor(y - m), Math.floor(x)) ||
            !this.isPassable(Math.floor(y), Math.floor(x + m)) || !this.isPassable(Math.floor(y), Math.floor(x - m)) ||
            !this.isPassable(Math.floor(y + dm), Math.floor(x + dm)) || !this.isPassable(Math.floor(y + dm), Math.floor(x - dm)) ||
            !this.isPassable(Math.floor(y - dm), Math.floor(x + dm)) || !this.isPassable(Math.floor(y - dm), Math.floor(x - dm))) {
          ok = false; break;
        }
        if (this.useCost) terrainCost += (this.grid[r][c] / 28.0) * this.costWeight * ds;
        arc.push({ x, y, yaw });
      }
      if (!ok) continue;
      const nk = this.hybridBin(x, y, yaw);
      if (this.closed.has(nk)) continue;
      const revPen = dir < 0 ? 1.85 : 1.0;
      const switchPen = dir !== cur.dir ? 1.2 : 0;
      const pen = Math.abs(kappa) * 0.16 + Math.abs(kappa - cur.steer) * 0.18 + switchPen;
      const tentG = cur.g + this.hybridStepLen * revPen + terrainCost + pen;
      const oldG = this.gScore.has(nk) ? this.gScore.get(nk) : Infinity;
      if (tentG < oldG) {
        this.gScore.set(nk, tentG);
        this.openList.push({
          x, y, yaw,
          g: tentG,
          f: tentG + this.hybridHeuristic(x, y) * 1.05,
          parent: cur,
          arc,
          steer: kappa,
          dir
        });
      }
    }
  }

  step(iterations = 1) {
    for (let it = 0; it < iterations; it++) {
      if (this.done) return;
      if (this.algo === "hybrid_astar") {
        this.stepHybridOne();
        continue;
      }
      if (this.openList.length === 0) {
        this.done = true;
        this.found = false;
        return;
      }
      let cur;
      if (this.algo === "bfs") {
        cur = this.openList.shift();
      } else {
        let bestIdx = 0;
        for (let i = 1; i < this.openList.length; i++) {
          if (this.openList[i].f < this.openList[bestIdx].f) bestIdx = i;
        }
        cur = this.openList.splice(bestIdx, 1)[0];
      }
      const ck = this.key(cur.r, cur.c);
      if (this.closed.has(ck)) continue;

      this.closed.add(ck);
      this.exploredCount++;
      this.visitedOrder.push({ r: cur.r, c: cur.c, g: cur.g });

      if (cur.r === this.goal.r && cur.c === this.goal.c) {
        this.done = true;
        this.found = true;
        this.reconstructPath();
        return;
      }

      const dirs = this.allowDiagonal
        ? [[-1,0,1],[1,0,1],[0,-1,1],[0,1,1],[-1,-1,1.414],[-1,1,1.414],[1,-1,1.414],[1,1,1.414]]
        : [[-1,0,1],[1,0,1],[0,-1,1],[0,1,1]];
      const curParent = this.cameFrom.get(ck) || null;

      for (const [dr, dc, baseStep] of dirs) {
        const nr = cur.r + dr;
        const nc = cur.c + dc;
        if (!this.isPassable(nr, nc)) continue;
        if (dr !== 0 && dc !== 0 && (!this.isPassable(cur.r + dr, cur.c) || !this.isPassable(cur.r, cur.c + dc))) {
          continue;
        }
        const nk = this.key(nr, nc);
        if (this.closed.has(nk)) continue;

        if (this.algo === "bfs") {
          if (!this.discovered.has(nk)) {
            this.discovered.add(nk);
            this.cameFrom.set(nk, cur);
            this.openList.push({ r: nr, c: nc, f: 0, g: cur.g + 1 });
          }
        } else if (this.algo === "greedy") {
          if (!this.discovered.has(nk)) {
            this.discovered.add(nk);
            this.cameFrom.set(nk, cur);
            this.openList.push({ r: nr, c: nc, f: this.heuristic(nr, nc), g: 0 });
          }
        } else if (this.algo === "theta_star") {
          // 4代 Theta* (Any-Angle A*, Daniel et al. 2010 / ROS2 nav2_theta_star_planner):
          // 扩展时做视线直连检测 (LOS)，若 parent(cur) 与邻居之间无遮挡且不跨高代价区，直接连任意角度直线！
          const cellCost = this.useCost ? (this.grid[nr][nc] / 28.0) * this.costWeight : 0;
          let bestParent = cur;
          let tentG = cur.g + baseStep + cellCost;
          if (curParent && hasCleanLineOfSight(this.grid, curParent.r, curParent.c, nr, nc)) {
            const pKey = this.key(curParent.r, curParent.c);
            const pG = this.gScore.get(pKey) || 0;
            const losG = pG + evalSegmentCost(this.grid, curParent.c + 0.5, curParent.r + 0.5, nc + 0.5, nr + 0.5, this.useCost, this.costWeight);
            if (losG < tentG) {
              bestParent = curParent;
              tentG = losG;
            }
          }
          const oldG = this.gScore.has(nk) ? this.gScore.get(nk) : Infinity;
          if (tentG < oldG) {
            this.cameFrom.set(nk, bestParent);
            this.gScore.set(nk, tentG);
            this.openList.push({ r: nr, c: nc, f: tentG + this.heuristic(nr, nc), g: tentG });
          }
        } else {
          const cellCost = this.useCost ? (this.grid[nr][nc] / 28.0) * this.costWeight : 0;
          const tentG = cur.g + baseStep + cellCost;
          const oldG = this.gScore.has(nk) ? this.gScore.get(nk) : Infinity;

          if (tentG < oldG) {
            this.cameFrom.set(nk, cur);
            this.gScore.set(nk, tentG);
            const h = this.heuristic(nr, nc);
            const f = this.algo === "astar" ? tentG + h : tentG;
            this.openList.push({ r: nr, c: nc, f, g: tentG });
          }
        }
      }
    }
  }

  solveAll() {
    let guard = 0;
    while (!this.done && guard < 20000) {
      this.step(30);
      guard++;
    }
    return this;
  }

  reconstructPath() {
    const res = [];
    let cur = { r: this.goal.r, c: this.goal.c };
    while (cur) {
      res.push({ x: cur.c + 0.5, y: cur.r + 0.5, r: cur.r, c: cur.c });
      cur = this.cameFrom.get(this.key(cur.r, cur.c));
    }
    res.reverse();
    this.path = res;
    this.computePathStats();
  }

  computePathStats() {
    const res = this.path;
    let geomLen = 0;
    let trueCost = 0;
    let turns = 0;
    let maxCornerDeg = 0;
    const seenMud = new Set();
    for (let i = 1; i < res.length; i++) {
      const a = res[i - 1], b = res[i];
      const step = Math.hypot(b.x - a.x, b.y - a.y);
      geomLen += step;
      trueCost += evalSegmentCost(this.grid, a.x, a.y, b.x, b.y, this.useCost, this.costWeight);
      const samples = Math.max(1, Math.ceil(step * 2));
      for (let s = 1; s <= samples; s++) {
        const rr = Math.max(0, Math.min(this.rows - 1, Math.floor(a.y + (b.y - a.y) * (s / samples))));
        const cc = Math.max(0, Math.min(this.cols - 1, Math.floor(a.x + (b.x - a.x) * (s / samples))));
        if (this.grid[rr][cc] >= 120 && this.grid[rr][cc] < COST_INSCRIBED) seenMud.add(`${rr},${cc}`);
      }
      if (i >= 2) {
        const p0 = res[i - 2], p1 = res[i - 1], p2 = res[i];
        const a1 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        const a2 = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        let da = Math.abs(a2 - a1);
        if (da > Math.PI) da = Math.PI * 2 - da;
        const deg = (da * 180) / Math.PI;
        if (deg > maxCornerDeg) maxCornerDeg = deg;
        if (deg > 18) turns++;
      }
    }
    this.geomLength = geomLen;
    this.totalPathCost = trueCost;
    this.mudCells = seenMud.size;
    this.turnCount = turns;
    this.maxCornerDeg = Math.round(maxCornerDeg);
  }
}

export function smoothPath(points, passes = 2) {
  if (!points || points.length < 3) return points || [];
  let pts = points.map(p => ({ x: p.x, y: p.y }));
  for (let p = 0; p < passes; p++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      next.push({ x: a.x * 0.72 + b.x * 0.28, y: a.y * 0.72 + b.y * 0.28 });
      next.push({ x: a.x * 0.28 + b.x * 0.72, y: a.y * 0.28 + b.y * 0.72 });
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

// 4.5 局部赛道连续空间 2D 数字固态激光雷达解析扫描（精确射线-圆与射线-护栏求交 + 真实遮挡阴影！）
export function scanLocalLidar2D(robot, obstacles, bounds, {
  rayCount = 180,
  maxRange = 7.6,
  jitter = 0.012,
  frameTick = 0
} = {}) {
  const ox = robot.x;
  const oy = robot.y;
  const points = [];
  const dynamicPoints = [];
  const detectedSet = new Set();

  for (let i = 0; i < rayCount; i++) {
    const angle = (i / rayCount) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let bestDist = maxRange;
    let hitType = "range";
    let hitObs = null;

    // 1. 与赛道四周边墙/护栏解析求交
    if (Math.abs(dx) > 1e-6) {
      const tx1 = (bounds.minX - ox) / dx;
      const tx2 = (bounds.maxX - ox) / dx;
      if (tx1 > 0.2 && tx1 < bestDist) { bestDist = tx1; hitType = "border"; }
      if (tx2 > 0.2 && tx2 < bestDist) { bestDist = tx2; hitType = "border"; }
    }
    if (Math.abs(dy) > 1e-6) {
      const ty1 = (bounds.minY - oy) / dy;
      const ty2 = (bounds.maxY - oy) / dy;
      if (ty1 > 0.2 && ty1 < bestDist) { bestDist = ty1; hitType = "wall"; }
      if (ty2 > 0.2 && ty2 < bestDist) { bestDist = ty2; hitType = "wall"; }
    }

    // 2. 与所有动态黄金船圆体解析求交（距离更近则遮挡后方障碍物和护栏！）
    for (let k = 0; k < obstacles.length; k++) {
      const ob = obstacles[k];
      const r = ob.radius || 0.65;
      const fx = ox - ob.x;
      const fy = oy - ob.y;
      const b = 2 * (fx * dx + fy * dy);
      const c = fx * fx + fy * fy - r * r;
      const disc = b * b - 4 * c;
      if (disc >= 0) {
        const t = (-b - Math.sqrt(disc)) * 0.5;
        if (t > 0.15 && t < bestDist) {
          bestDist = t;
          hitType = "dynamic";
          hitObs = ob;
        }
      }
    }

    const noise = hitType === "range" ? 0 : Math.sin(i * 17.3 + frameTick * 2.9) * jitter;
    const d = Math.max(0.2, bestDist + noise);
    const px = ox + dx * d;
    const py = oy + dy * d;
    const pt = { angle, dist: d, x: px, y: py, hitType };
    points.push(pt);
    if (hitType === "dynamic") {
      dynamicPoints.push(pt);
      if (hitObs) detectedSet.add(hitObs);
    }
  }

  return {
    points,
    dynamicPoints,
    detectedObstacles: Array.from(detectedSet)
  };
}

// 5. 真·动态窗口局部路径规划器（基于数字激光雷达实测点云 + 动态加速度窗口 + 平滑连续避障）
export function evaluateDWA(robot, globalPath, lidarData, bounds, params = {}) {
  const {
    maxV = 3.3,
    minV = 0.75,
    maxW = 2.0,
    maxAccV = 4.2,
    maxAccW = 6.2,
    controlDt = 0.12,
    simSteps = 12,
    stepDt = 0.09,       // 1.08s 预测时域（最大弧长 ~3.5m，绝不超调局部目标点！）
    robotRadius = 0.58,
    safetyMargin = 1.15, // 超出 1.15m 安全余量不再无意义远离全局线！
    wObs = 2.8,
    wPath = 2.4,
    wHeading = 1.65,
    wVel = 1.1,
    wSmooth = 0.28,
    lidarEnabled = true
  } = params;

  // 支持两种传参兼容：新版传入 { dynamicPoints, detectedObstacles }，旧测试也可直接传数组 obstacles
  const isLegacyArr = Array.isArray(lidarData);
  const dynamicPoints = !lidarEnabled ? [] : (isLegacyArr ? [] : (lidarData && lidarData.dynamicPoints) || []);
  const sensedObstacles = !lidarEnabled ? [] : (isLegacyArr ? lidarData : (lidarData && lidarData.detectedObstacles) || []);

  // 1. 找到全局路径最近点，并在 >= 最大预测弧长前方取前瞻目标点（防止直行弧线超调导致原地打转！）
  let closestIdx = 0;
  let minD = Infinity;
  for (let i = 0; i < globalPath.length; i++) {
    const d = Math.hypot(globalPath[i].x - robot.x, globalPath[i].y - robot.y);
    if (d < minD) { minD = d; closestIdx = i; }
  }
  const maxArcLen = maxV * simSteps * stepDt;
  let lookIdx = closestIdx;
  let accum = 0;
  const desiredLook = Math.max(3.6, maxArcLen + 0.55);
  while (lookIdx < globalPath.length - 1 && accum < desiredLook) {
    accum += Math.hypot(
      globalPath[lookIdx + 1].x - globalPath[lookIdx].x,
      globalPath[lookIdx + 1].y - globalPath[lookIdx].y
    );
    lookIdx++;
  }
  const targetPt = globalPath[lookIdx] || globalPath[globalPath.length - 1];
  const finalGoal = globalPath[globalPath.length - 1];
  const distToFinal = Math.hypot(finalGoal.x - robot.x, finalGoal.y - robot.y);

  // 2. 构造真实动态窗口（受当前速度 robot.v / robot.w 和加减速能力限制，绝不瞬间左右抽搐！）
  const curV = Number.isFinite(robot.v) && robot.v > 0.1 ? robot.v : maxV * 0.72;
  const curW = Number.isFinite(robot.w) ? robot.w : 0;
  const wWinMin = Math.max(-maxW, curW - maxAccW * controlDt * 2.2);
  const wWinMax = Math.min(maxW, curW + maxAccW * controlDt * 2.2);
  const vCruise = Math.min(maxV, Math.max(minV, Math.min(curV + maxAccV * controlDt * 2.0, distToFinal < 2.2 ? maxV * 0.75 : maxV)));
  const vSlow = Math.max(minV, vCruise * 0.58);

  // 均匀撒出 17 条整齐对称的扇形速度采样（13 条主巡航扇面 + 4 条低速紧弯避障扇面）
  const pairs = [];
  const fanCount = 13;
  for (let i = 0; i < fanCount; i++) {
    const frac = i / (fanCount - 1); // 0 .. 1
    const w = -1.65 + frac * 3.30;
    const clampedW = Math.max(wWinMin, Math.min(wWinMax, w));
    const speedScale = 1.0 - Math.min(0.32, Math.abs(clampedW) * 0.16);
    pairs.push([Math.max(minV, vCruise * speedScale), clampedW]);
  }
  // 4 条低速大舵角紧急闪避弧线（同样严格受动态窗口角加速度约束，杜绝瞬跳抽搐！）
  const clampW = val => Math.max(wWinMin, Math.min(wWinMax, val));
  pairs.push([vSlow, clampW(-1.85)]);
  pairs.push([vSlow, clampW(1.85)]);
  pairs.push([Math.max(minV, vSlow * 0.85), clampW(-1.25)]);
  pairs.push([Math.max(minV, vSlow * 0.85), clampW(1.25)]);

  // 对激光点云做轻度降采样（最多 ~48 个代表点）保证 60fps 极速评估
  const ptStride = Math.max(1, Math.floor(dynamicPoints.length / 48));

  const candidates = [];
  let best = null;

  for (const [v, w] of pairs) {
    let x = robot.x;
    let y = robot.y;
    let yaw = robot.yaw;
    const pts = [{ x, y }];
    let collided = false;
    let minObsDist = 99;
    let avgPathErr = 0;

    for (let s = 1; s <= simSteps; s++) {
      yaw += w * stepDt;
      x += Math.cos(yaw) * v * stepDt;
      y += Math.sin(yaw) * v * stepDt;
      pts.push({ x, y });

      // 轨迹已抵达终点旗圈内：直接截断视为完美冲线（不再飞出终点撞东墙！）
      if (Math.hypot(x - finalGoal.x, y - finalGoal.y) < 0.55) {
        break;
      }

      // A. 检查上下赛道护栏边界
      const wallClear = Math.min(
        y - (bounds.minY + robotRadius),
        (bounds.maxY - robotRadius) - y,
        x - (bounds.minX + robotRadius),
        (bounds.maxX - robotRadius) - x
      );
      if (wallClear < minObsDist) minObsDist = wallClear;
      if (wallClear <= 0.06) {
        collided = true;
        minObsDist = 0;
        break;
      }

      // B. 直接基于数字激光雷达实测动态点云做碰撞与安全距检测！
      for (let pi = 0; pi < dynamicPoints.length; pi += ptStride) {
        const lp = dynamicPoints[pi];
        const dPt = Math.hypot(x - lp.x, y - lp.y) - robotRadius;
        if (dPt < minObsDist) minObsDist = dPt;
        if (dPt <= 0.16) {
          collided = true;
          break;
        }
      }
      if (collided) break;

      // C. 对“已被数字雷达扫到”的动态障碍物做短时运动外推（防迎面横穿的黄金船！）
      const predT = stepDt * s * 0.82;
      for (let oi = 0; oi < sensedObstacles.length; oi++) {
        const ob = sensedObstacles[oi];
        let ox = ob.x + (ob.vx || 0) * predT;
        let oy = ob.y + (ob.vy || 0) * predT;
        if (ob.maxY !== undefined && oy > ob.maxY) oy = ob.maxY - (oy - ob.maxY);
        if (ob.minY !== undefined && oy < ob.minY) oy = ob.minY + (ob.minY - oy);
        const clearance = Math.hypot(x - ox, y - oy) - (robotRadius + (ob.radius || 0.65));
        if (clearance < minObsDist) minObsDist = clearance;
        if (clearance <= 0.18) {
          collided = true;
          break;
        }
      }
      if (collided) break;

      // 累计轨迹中段到全局绿线的贴合误差（每 3 步采样一次）
      if (s % 3 === 0) {
        let stepLineD = Infinity;
        for (let gi = closestIdx; gi <= Math.min(globalPath.length - 1, closestIdx + 16); gi++) {
          const gd = Math.hypot(x - globalPath[gi].x, y - globalPath[gi].y);
          if (gd < stepLineD) stepLineD = gd;
        }
        avgPathErr += stepLineD;
      }
    }

    const endPt = pts[pts.length - 1];
    const distToTarget = Math.hypot(endPt.x - targetPt.x, endPt.y - targetPt.y);

    // 航向对齐评分：轨迹末端朝向是否顺着指向前瞻目标点（防止倒车/扭头画圈！）
    const desiredHeading = Math.atan2(targetPt.y - endPt.y, targetPt.x - endPt.x);
    let headErr = desiredHeading - yaw;
    while (headErr > Math.PI) headErr -= Math.PI * 2;
    while (headErr < -Math.PI) headErr += Math.PI * 2;

    // 仅在安全余量 (< safetyMargin) 内施加平滑排斥扣分；远离障碍后不再为了刷高分乱跑偏！
    const obsPenalty = minObsDist < safetyMargin
      ? Math.pow(safetyMargin - Math.max(0, minObsDist), 2) * (wObs * 1.45)
      : 0;

    // 贴近前瞻点 + 中段贴合全局绿线 + 顺向朝向 + 速度激励 + 转向平滑连续
    const pathScore = -distToTarget * wPath - (avgPathErr / 4) * 1.05;
    const headingScore = -Math.abs(headErr) * wHeading;
    const velScore = (v / Math.max(0.5, maxV)) * wVel;
    const smoothPenalty = Math.abs(w - curW) * wSmooth + Math.abs(w) * 0.12;
    const totalScore = collided ? -999 : (pathScore + headingScore + velScore - obsPenalty - smoothPenalty);

    const cand = { v, w, pts, collided, minObsDist, score: totalScore, isBest: false };
    candidates.push(cand);
    if (!collided && (!best || cand.score > best.score)) {
      best = cand;
    }
  }

  if (best) {
    best.isBest = true;
  } else {
    // 若所有前向弧线都被堵死，原地向更开阔的一侧平稳转向脱困
    const turnDir = robot.y > 0 ? -1 : 1;
    best = { v: 0.25, w: 1.65 * turnDir, pts: [{ x: robot.x, y: robot.y }], collided: false, score: 0, isBest: true };
  }

  return {
    candidates,
    best,
    targetPt,
    closestIdx,
    sensedCount: sensedObstacles.length,
    cmdVel: { vx: best.v, vy: 0, wz: best.w }
  };
}

// =========================================================================
// 6. 栅格射线投射（用于 SLAM 实时建图、AMCL 粒子雷达似然模型、TF 激光偏角演示）
// =========================================================================
export function castGridRay(grid, ox, oy, angle, maxRange = 7.0, step = 0.14) {
  const rows = grid.length;
  const cols = grid[0].length;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const traversed = [];
  let prevKey = "";

  for (let d = 0.22; d <= maxRange; d += step) {
    const x = ox + dx * d;
    const y = oy + dy * d;
    const c = Math.floor(x);
    const r = Math.floor(y);
    if (r < 0 || r >= rows || c < 0 || c >= cols) {
      return { dist: d, hitX: x, hitY: y, hitCell: null, traversed, hitWall: true };
    }
    const key = `${r},${c}`;
    if (grid[r][c] >= COST_INSCRIBED) {
      return { dist: d, hitX: x, hitY: y, hitCell: { r, c }, traversed, hitWall: true };
    }
    if (key !== prevKey) {
      prevKey = key;
      traversed.push({ r, c });
    }
  }
  return {
    dist: maxRange,
    hitX: ox + dx * maxRange,
    hitY: oy + dy * maxRange,
    hitCell: null,
    traversed,
    hitWall: false
  };
}

// =========================================================================
// 7. SLAM 2D 占据栅格建图更新器（Unknown -1 -> Free 0 / Occupied 254）
// =========================================================================
export function updateSlamGrid(knownGrid, trueGrid, rx, ry, {
  rayCount = 120,
  maxRange = 6.5
} = {}) {
  const rows = trueGrid.length;
  const cols = trueGrid[0].length;
  let newlyFree = 0;
  let newlyWall = 0;
  const points = [];

  // 机器人当前立足格自动标空
  const sr = Math.max(0, Math.min(rows - 1, Math.floor(ry)));
  const sc = Math.max(0, Math.min(cols - 1, Math.floor(rx)));
  if (knownGrid[sr][sc] === COST_UNKNOWN) {
    knownGrid[sr][sc] = COST_FREE;
    newlyFree++;
  }

  for (let i = 0; i < rayCount; i++) {
    const angle = (i / rayCount) * Math.PI * 2;
    const res = castGridRay(trueGrid, rx, ry, angle, maxRange, 0.16);
    for (let k = 0; k < res.traversed.length; k++) {
      const cell = res.traversed[k];
      if (knownGrid[cell.r][cell.c] === COST_UNKNOWN) {
        knownGrid[cell.r][cell.c] = COST_FREE;
        newlyFree++;
      }
    }
    if (res.hitCell) {
      const { r, c } = res.hitCell;
      if (knownGrid[r][c] !== COST_LETHAL) {
        knownGrid[r][c] = COST_LETHAL;
        newlyWall++;
      }
    }
    points.push({
      angle,
      dist: res.dist,
      x: res.hitX,
      y: res.hitY,
      hitType: res.hitCell ? "wall" : (res.hitWall ? "border" : "range")
    });
  }

  let freeCount = 0;
  let wallCount = 0;
  let unknownCount = 0;
  let totalReachable = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (trueGrid[r][c] < COST_INSCRIBED) totalReachable++;
      if (knownGrid[r][c] === COST_UNKNOWN) unknownCount++;
      else if (knownGrid[r][c] >= COST_INSCRIBED) wallCount++;
      else freeCount++;
    }
  }
  const coveragePct = totalReachable > 0 ? Math.min(100, Math.round((freeCount / totalReachable) * 100)) : 0;

  return {
    points,
    newlyFree,
    newlyWall,
    freeCount,
    wallCount,
    unknownCount,
    coveragePct
  };
}

// =========================================================================
// 8. AMCL 蒙特卡洛粒子滤波定位器（预测 Motion -> 激光似然打分 Weight -> 低方差重采样 Resample）
// =========================================================================
function randn() {
  // Box-Muller 标准正态采样
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class AMCLParticleFilter {
  constructor(trueGrid, {
    count = 360,
    beamCount = 16,
    maxRange = 7.8,
    sigmaHit = 0.82
  } = {}) {
    this.grid = trueGrid;
    this.rows = trueGrid.length;
    this.cols = trueGrid[0].length;
    this.count = count;
    this.beamCount = beamCount;
    this.maxRange = maxRange;
    this.sigmaHit = sigmaHit;
    this.particles = [];
    this.stepCount = 0;
    this.lastAvgLik = 0;
    this.lastMaxLik = 0;
    this.lastRealBeams = null;
    this.lastProbeParticles = [];
    this.freeCells = [];

    for (let r = 1; r < this.rows - 1; r++) {
      for (let c = 1; c < this.cols - 1; c++) {
        if (trueGrid[r][c] < COST_INSCRIBED) {
          this.freeCells.push({ r, c });
        }
      }
    }
    this.initGlobal();
  }

  sampleRandomParticle() {
    const cell = this.freeCells[Math.floor(Math.random() * this.freeCells.length)] || { r: 2, c: 2 };
    return {
      x: cell.c + 0.25 + Math.random() * 0.5,
      y: cell.r + 0.25 + Math.random() * 0.5,
      yaw: (Math.random() - 0.5) * Math.PI * 2,
      weight: 1 / this.count,
      rawLik: 0.1
    };
  }

  initGlobal() {
    this.particles = [];
    const nFree = Math.max(1, this.freeCells.length);
    for (let i = 0; i < this.count; i++) {
      // 分层铺满全图 + 黄金角全向朝向均匀分布（绝不扎堆单一朝向！）
      const cell = this.freeCells[i % nFree] || { r: 2, c: 2 };
      const yaw = wrapAngle((i * 2.399963229728653) + (Math.random() - 0.5) * 0.35);
      this.particles.push({
        x: cell.c + 0.2 + Math.random() * 0.6,
        y: cell.r + 0.2 + Math.random() * 0.6,
        yaw,
        weight: 1 / this.count,
        rawLik: 0.1
      });
    }
    this.stepCount = 0;
    this.annealRoundsLeft = 2;
    this.lastAvgLik = 0;
    this.lastMaxLik = 0;
    this.lastProbeParticles = [];
  }

  isFreePoint(x, y) {
    const c = Math.floor(x);
    const r = Math.floor(y);
    if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return false;
    return this.grid[r][c] < COST_INSCRIBED;
  }

  measureBeams(x, y, yaw) {
    const out = new Float32Array(this.beamCount);
    for (let i = 0; i < this.beamCount; i++) {
      const a = yaw + (i / this.beamCount) * Math.PI * 2;
      out[i] = castGridRay(this.grid, x, y, a, this.maxRange, 0.22).dist;
    }
    return out;
  }

  // 核心雷达观测打分（被静止重定位 stepStatic 与运动追踪 step 共用）
  // 支持退火带宽 sigmaScale 与全局搜索期 16-扇区循环旋转匹配（纯雷达比对，零偷看真值！）
  scoreParticlesAgainstScan(truePose, { alignYaw = false, sigmaScale = 1.0 } = {}) {
    const zReal = this.measureBeams(truePose.x, truePose.y, truePose.yaw);
    this.lastRealBeams = zReal;
    const effSigma = this.sigmaHit * sigmaScale;
    const denom = 2 * effSigma * effSigma;
    const beamStep = (Math.PI * 2) / this.beamCount;
    let sumW = 0;
    let sumRaw = 0;
    let maxLik = 0;

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!this.isFreePoint(p.x, p.y)) {
        p.rawLik = 1e-5;
        p.weight = 1e-5;
        sumW += p.weight;
        continue;
      }
      const zPred = this.measureBeams(p.x, p.y, p.yaw);
      let bestMse = Infinity;
      let bestShift = 0;

      if (alignYaw) {
        // 利用 360° 雷达环扫的循环移位不变性：无需额外射线即可一次评估该坐标下全部 16 个朝向假设！
        for (let shift = 0; shift < this.beamCount; shift++) {
          let mse = 0;
          for (let b = 0; b < this.beamCount; b++) {
            const diff = zReal[b] - zPred[(b + shift) % this.beamCount];
            mse += diff * diff;
          }
          mse /= this.beamCount;
          if (mse < bestMse) {
            bestMse = mse;
            bestShift = shift;
          }
        }
        if (bestShift !== 0) {
          p.yaw = wrapAngle(p.yaw + bestShift * beamStep);
        }
      } else {
        let mse = 0;
        for (let b = 0; b < this.beamCount; b++) {
          const diff = zReal[b] - zPred[b];
          mse += diff * diff;
        }
        bestMse = mse / this.beamCount;
      }

      const lik = Math.exp(-bestMse / denom);
      p.rawLik = lik;
      p.weight = (sigmaScale > 1.05 ? lik * lik : lik * lik * lik) + 1e-5;
      sumW += p.weight;
      sumRaw += lik;
      if (lik > maxLik) maxLik = lik;
    }

    this.lastAvgLik = sumRaw / Math.max(1, this.particles.length);
    this.lastMaxLik = maxLik;
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].weight /= Math.max(1e-9, sumW);
    }

    // 挑出第 1 名最高似然粒子 + 第 2 名空间分离的竞争候选粒子，供 RViz 画出“全局撒射线与真车比对”！
    const sorted = this.particles.slice().sort((a, b) => b.rawLik - a.rawLik);
    const probes = [];
    if (sorted.length > 0) {
      probes.push(sorted[0]);
      const runnerUp = sorted.find(
        p => Math.hypot(p.x - sorted[0].x, p.y - sorted[0].y) > 2.2 && p.rawLik > 0.14
      ) || sorted[1];
      if (runnerUp && runnerUp !== sorted[0]) probes.push(runnerUp);
    }
    this.lastProbeParticles = probes.map(p => ({
      x: p.x,
      y: p.y,
      yaw: p.yaw,
      lik: p.rawLik,
      beams: this.measureBeams(p.x, p.y, p.yaw)
    }));
  }

  /**
   * 静止原地全局重定位（车子完全不动！纯靠全图粒子发射虚拟射线与真车实测激光逐束比对打分 + 退火重采样！）
   * 若被绑架到陌生房间导致最高似然骤降 (maxLik < 0.36)，立刻分层全图重撒粒子并在原地重新锁定！
   */
  stepStatic(truePose) {
    this.stepCount++;
    // 退火带宽：全局搜索或绑架重撒的前 2 轮略宽松保留多个候选房间，第 3 轮起收紧实现平滑可见的 4~5 步锁定！
    const annealLeft = this.annealRoundsLeft || 0;
    const preSigmaScale = annealLeft >= 2 ? 1.38 : (annealLeft === 1 ? 1.12 : 1.0);
    this.scoreParticlesAgainstScan(truePose, {
      alignYaw: annealLeft > 0 || this.lastMaxLik < 0.55,
      sigmaScale: preSigmaScale
    });

    // 真·Augmented MCL 绑架检测：既看最高似然是否骤降，也看整体粒子簇平均似然是否坍塌（防止单颗随机杂点掩盖绑架！）
    // 同时若已过退火期仍无法拿到高匹配 (<0.68)，说明陷入对称假角落，自动全局重撒脱困！
    const avgCollapsed = this.lastAvgLik < 0.16 && this.lastMaxLik < 0.80;
    const falseLock = annealLeft === 0 && this.lastMaxLik < 0.68;
    const kidnapped = this.lastMaxLik < 0.52 || avgCollapsed || falseLock;
    if (kidnapped) {
      this.annealRoundsLeft = 2;
    } else if (this.annealRoundsLeft > 0) {
      this.annealRoundsLeft--;
    }
    const postSigmaScale = kidnapped ? 1.32 : preSigmaScale;
    const injectCount = kidnapped
      ? Math.round(this.count * 0.80)
      : (this.lastAvgLik < 0.35 ? Math.round(this.count * 0.08) : Math.round(this.count * 0.01));
    const jitterPos = kidnapped ? 0.28 : (this.lastAvgLik < 0.52 ? 0.24 : 0.09);
    const jitterYaw = kidnapped ? 0.26 : (this.lastAvgLik < 0.52 ? 0.18 : 0.06);

    const next = [];
    const nFree = Math.max(1, this.freeCells.length);
    const randOffset = Math.floor(Math.random() * nFree);
    for (let k = 0; k < injectCount; k++) {
      const cell = this.freeCells[(k + randOffset) % nFree] || { r: 2, c: 2 };
      next.push({
        x: cell.c + 0.2 + Math.random() * 0.6,
        y: cell.r + 0.2 + Math.random() * 0.6,
        yaw: wrapAngle(k * 2.399963229728653 + (Math.random() - 0.5) * 0.4),
        weight: 1 / this.count,
        rawLik: 0.1
      });
    }

    const keepCount = this.count - injectCount;
    const r0 = Math.random() / Math.max(1, keepCount);
    let cAcc = this.particles[0].weight;
    let idx = 0;

    for (let m = 0; m < keepCount; m++) {
      const u = r0 + m / Math.max(1, keepCount);
      while (u > cAcc && idx < this.particles.length - 1) {
        idx++;
        cAcc += this.particles[idx].weight;
      }
      const src = this.particles[idx];
      const jx = src.x + randn() * jitterPos;
      const jy = src.y + randn() * jitterPos;
      const freeBoth = this.isFreePoint(jx, jy);
      next.push({
        x: freeBoth ? jx : src.x,
        y: freeBoth ? jy : src.y,
        yaw: wrapAngle(src.yaw + randn() * jitterYaw),
        weight: src.weight,
        rawLik: src.rawLik
      });
    }
    this.particles = next;
    // 重采样后立即用新粒子打一次分（若刚触发绑架全图重撒，则做一次全向循环比对迅速发现新房间！）
    this.scoreParticlesAgainstScan(truePose, {
      alignYaw: kidnapped || annealLeft > 0,
      sigmaScale: postSigmaScale
    });
    return this.getStats(truePose);
  }

  // 运动追踪模式 AMCL 迭代：运动预测 -> 雷达似然打分 -> 低方差重采样
  step(truePose, ds, dYaw, {
    motionNoise = 0.14,
    rotNoise = 0.10
  } = {}) {
    this.stepCount++;

    // 1. Motion Update (Predict)：按控制增量推动全部粒子并叠加合理里程计噪声
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const nyaw = wrapAngle(p.yaw + dYaw + randn() * rotNoise);
      const stepDist = ds + randn() * motionNoise;
      const nx = p.x + Math.cos(nyaw) * stepDist;
      const ny = p.y + Math.sin(nyaw) * stepDist;
      p.yaw = nyaw;
      if (this.isFreePoint(nx, ny)) {
        p.x = nx;
        p.y = ny;
      } else {
        p.x = Math.max(0.5, Math.min(this.cols - 0.5, nx));
        p.y = Math.max(0.5, Math.min(this.rows - 0.5, ny));
      }
    }

    // 2. Sensor Likelihood Update (Weight)
    this.scoreParticlesAgainstScan(truePose);

    // 3. Augmented Low-Variance Resampling
    const injectRate = this.lastMaxLik < 0.30 ? 0.45 : (this.lastAvgLik < 0.28 ? 0.06 : 0.01);
    const next = [];
    const r0 = Math.random() / this.count;
    let cAcc = this.particles[0].weight;
    let idx = 0;

    for (let m = 0; m < this.count; m++) {
      if (Math.random() < injectRate) {
        next.push(this.sampleRandomParticle());
        continue;
      }
      const u = r0 + m / this.count;
      while (u > cAcc && idx < this.particles.length - 1) {
        idx++;
        cAcc += this.particles[idx].weight;
      }
      const src = this.particles[idx];
      const jitterPos = this.lastAvgLik < 0.35 ? 0.22 : 0.09;
      const jitterYaw = this.lastAvgLik < 0.35 ? 0.20 : 0.07;
      const jx = src.x + randn() * jitterPos;
      const jy = src.y + randn() * jitterPos;
      const freeBoth = this.isFreePoint(jx, jy);
      next.push({
        x: freeBoth ? jx : src.x,
        y: freeBoth ? jy : src.y,
        yaw: wrapAngle(src.yaw + randn() * jitterYaw),
        weight: src.weight,
        rawLik: src.rawLik
      });
    }
    this.particles = next;
    return this.getStats(truePose);
  }

  getStats(truePose) {
    // 以高似然主簇加权估计位姿（避免少量防绑架随机注入粒子把估计值拉偏！）
    let wSum = 0, mx = 0, my = 0, cosS = 0, sinS = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const w = p.rawLik * p.rawLik + 1e-4;
      wSum += w;
      mx += p.x * w;
      my += p.y * w;
      cosS += Math.cos(p.yaw) * w;
      sinS += Math.sin(p.yaw) * w;
    }
    const estX = mx / Math.max(1e-6, wSum);
    const estY = my / Math.max(1e-6, wSum);
    const estYaw = Math.atan2(sinS, cosS);

    let varAcc = 0;
    let varW = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const w = p.rawLik * p.rawLik + 1e-4;
      varW += w;
      varAcc += w * ((p.x - estX) ** 2 + (p.y - estY) ** 2);
    }
    const spread = Math.sqrt(varAcc / Math.max(1e-6, varW));
    const posError = Math.hypot(estX - truePose.x, estY - truePose.y);
    return {
      estX,
      estY,
      estYaw,
      posError,
      spread,
      avgLik: this.lastAvgLik,
      converged: spread < 1.2 && posError < 0.9
    };
  }
}

// =========================================================================
// 9. ROS2 TF2 坐标链 SE(2) 计算器（map -> odom -> base_link -> laser_link）
// =========================================================================
export function computeTFChain(truePose, odomPose, {
  localizationEnabled = true,
  laserYawOffsetRad = 0
} = {}) {
  let mapToOdom = { x: 0, y: 0, yaw: 0 };
  let estBase = { x: odomPose.x, y: odomPose.y, yaw: odomPose.yaw };

  if (localizationEnabled) {
    // 精确 SE(2) 闭环补偿：T_map_odom = T_true * inv(T_odom_base)，保证 odom->base_link 连续而 map->base_link 零漂移！
    const dyaw = wrapAngle(truePose.yaw - odomPose.yaw);
    const c = Math.cos(dyaw);
    const s = Math.sin(dyaw);
    const ox = truePose.x - (c * odomPose.x - s * odomPose.y);
    const oy = truePose.y - (s * odomPose.x + c * odomPose.y);
    mapToOdom = { x: ox, y: oy, yaw: dyaw };
    estBase = { x: truePose.x, y: truePose.y, yaw: truePose.yaw };
  }

  const driftDist = Math.hypot(truePose.x - odomPose.x, truePose.y - odomPose.y);
  const driftYawDeg = Math.round((Math.abs(wrapAngle(truePose.yaw - odomPose.yaw)) * 180) / Math.PI);
  const posErr = Math.hypot(truePose.x - estBase.x, truePose.y - estBase.y);

  return {
    mapOrigin: { x: 0, y: 0, yaw: 0 },
    mapToOdom,
    odomToBase: { x: odomPose.x, y: odomPose.y, yaw: odomPose.yaw },
    estBase,
    baseToLaser: { x: 0, y: 0, yaw: laserYawOffsetRad },
    driftDist,
    driftYawDeg,
    posErr
  };
}
