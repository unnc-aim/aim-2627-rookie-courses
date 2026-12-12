// AIMROBOTICS 导航游乐场 · 机器人大脑视角：RViz2 风格 2D 实时导航地图渲染器（全 7 幕实时同步）
// 核心教学理念：左侧明亮 3D = 现实物理世界（上帝视角）；右侧深色 RViz = 机器人传感器与算法真正“看到”的导航地图！
import {
  COST_FREE,
  COST_DANGER_ZONE,
  COST_INSCRIBED,
  COST_LETHAL,
  COST_UNKNOWN,
  castGridRay
} from "./algo-core.js";

function drawPoseArrow(ctx, x, y, yaw, radius, fillColor, strokeColor = "#ffffff") {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(yaw);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = strokeColor;
  ctx.stroke();

  // 朝向前向指针三角
  ctx.beginPath();
  ctx.moveTo(radius * 1.45, 0);
  ctx.lineTo(radius * 0.35, -radius * 0.62);
  ctx.lineTo(radius * 0.35, radius * 0.62);
  ctx.closePath();
  ctx.fillStyle = strokeColor;
  ctx.fill();
  ctx.restore();
}

function drawFlag2D(ctx, x, y, r = 7) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(16, 185, 129, 0.28)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#10b981";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, 3, 0, Math.PI * 2);
  ctx.fillStyle = "#34d399";
  ctx.fill();
  ctx.restore();
}

function drawGridBg(ctx, ox, oy, mw, mh, cols, rows) {
  ctx.fillStyle = "#171d27";
  ctx.fillRect(ox, oy, mw, mh);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.13)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    const x = ox + (c / cols) * mw;
    ctx.moveTo(x, oy);
    ctx.lineTo(x, oy + mh);
  }
  for (let r = 0; r <= rows; r++) {
    const y = oy + (r / rows) * mh;
    ctx.moveTo(ox, y);
    ctx.lineTo(ox + mw, y);
  }
  ctx.stroke();
}

export class NavMap2DRenderer {
  constructor(canvas, { badgeEl, legendEl, diffEl, titleEl } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.badgeEl = badgeEl || null;
    this.legendEl = legendEl || null;
    this.diffEl = diffEl || null;
    this.titleEl = titleEl || null;
    this._lastMetaKey = "";
  }

  syncCanvasSize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width || 360));
    const h = Math.max(180, Math.round(rect.height || 240));
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  updateMeta(title, badge, badgeKind, legendItems, diffHtml) {
    const key = `${title}|${badge}|${badgeKind}|${diffHtml}`;
    if (key === this._lastMetaKey) return;
    this._lastMetaKey = key;
    if (this.titleEl) this.titleEl.textContent = title;
    if (this.badgeEl) {
      this.badgeEl.textContent = badge;
      this.badgeEl.className = `navmap-pill ${badgeKind || ""}`;
    }
    if (this.legendEl) {
      this.legendEl.innerHTML = legendItems.map(it =>
        `<span class="nm-leg"><i style="background:${it.color};${it.border ? `border:1px solid ${it.border}` : ""}"></i>${it.label}</span>`
      ).join("");
    }
    if (this.diffEl) {
      this.diffEl.innerHTML = diffHtml;
    }
  }

  fitBox(w, h, cols, rows, pad = 12) {
    const availW = w - pad * 2;
    const availH = h - pad * 2;
    const scale = Math.min(availW / cols, availH / rows);
    const mw = cols * scale;
    const mh = rows * scale;
    const ox = (w - mw) * 0.5;
    const oy = (h - mh) * 0.5;
    return { ox, oy, mw, mh, cell: scale };
  }

  render(world) {
    if (!world || !world.sim || !this.canvas) return;
    const { w, h } = this.syncCanvasSize();
    const ctx = this.ctx;

    ctx.fillStyle = "#11161f";
    ctx.fillRect(0, 0, w, h);

    const m = world.mode;
    if (m === "tf") this.renderTf(ctx, w, h, world.sim);
    else if (m === "slam") this.renderSlam(ctx, w, h, world.sim);
    else if (m === "costmap") this.renderCostmap(ctx, w, h, world.sim);
    else if (m === "inflation") this.renderInflation(ctx, w, h, world.sim);
    else if (m === "global") this.renderGlobal(ctx, w, h, world.sim);
    else if (m === "local") this.renderLocal(ctx, w, h, world.sim);
    else if (m === "bt_recovery") this.renderBtRecovery(ctx, w, h, world.sim);
  }

  // =========================================================================
  // EP.01 TF2 坐标树：RViz 中看到静态底图 vs 里程计漂移与雷达外参错位！
  // =========================================================================
  renderTf(ctx, w, h, s) {
    const { ox, oy, mw, mh, cell } = this.fitBox(w, h, s.COLS, s.ROWS);
    drawGridBg(ctx, ox, oy, mw, mh, s.COLS, s.ROWS);

    // 1. 静态底图墙（深灰白墙块，象征已知 map 地图）
    for (let r = 0; r < s.ROWS; r++) {
      for (let c = 0; c < s.COLS; c++) {
        if (s.wallGrid[r][c] >= COST_LETHAL) {
          ctx.fillStyle = "#334155";
          ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
          ctx.strokeStyle = "#64748b";
          ctx.lineWidth = 0.8;
          ctx.strokeRect(ox + c * cell + 0.5, oy + r * cell + 0.5, cell - 1, cell - 1);
        }
      }
    }

    // 1.5 绘制「由激光点云实时写入 Costmap 的动态障碍格 + 1格安全膨胀」：雷达装歪/飘移时清清楚楚看到地图上长出斜墙障碍！
    if (s.scanObstacleGrid && s.scanObsCount > 0) {
      for (let r = 1; r < s.ROWS - 1; r++) {
        for (let c = 1; c < s.COLS - 1; c++) {
          if (s.scanObstacleGrid[r][c] >= COST_LETHAL) {
            // 1 格浅橙膨胀晕
            ctx.fillStyle = "rgba(245, 158, 11, 0.16)";
            for (let dr = -1; dr <= 1; dr++) {
              for (let dc = -1; dc <= 1; dc++) {
                const rr = r + dr, cc = c + dc;
                if (rr > 0 && rr < s.ROWS - 1 && cc > 0 && cc < s.COLS - 1 && s.wallGrid[rr][cc] < COST_LETHAL && s.scanObstacleGrid[rr][cc] < COST_LETHAL) {
                  ctx.fillRect(ox + cc * cell, oy + rr * cell, cell, cell);
                }
              }
            }
          }
        }
      }
      for (let r = 1; r < s.ROWS - 1; r++) {
        for (let c = 1; c < s.COLS - 1; c++) {
          if (s.scanObstacleGrid[r][c] >= COST_LETHAL) {
            ctx.fillStyle = "rgba(244, 63, 94, 0.72)";
            ctx.fillRect(ox + c * cell + 1, oy + r * cell + 1, cell - 2, cell - 2);
            ctx.strokeStyle = "#fda4af";
            ctx.lineWidth = 1.0;
            ctx.strokeRect(ox + c * cell + 1, oy + r * cell + 1, cell - 2, cell - 2);
          }
        }
      }
    }

    drawFlag2D(ctx, ox + s.goalCell.c * cell, oy + s.goalCell.r * cell, 6);

    // 绘制规划器在当前 Costmap（静态墙 + 点云实时障碍）上动态重规划出的绿色路径！
    const planLine = (s.activePlan && s.activePlan.length >= 2) ? s.activePlan : s.densePath;
    if (planLine && planLine.length >= 2) {
      ctx.save();
      ctx.strokeStyle = Math.abs(s.laserYawOffsetDeg) >= 8 ? "rgba(52, 211, 153, 0.92)" : "rgba(16, 185, 129, 0.52)";
      ctx.lineWidth = Math.abs(s.laserYawOffsetDeg) >= 8 ? 2.5 : 2.0;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      planLine.forEach((p, i) => {
        if (i === 0) ctx.moveTo(ox + p.x * cell, oy + p.y * cell);
        else ctx.lineTo(ox + p.x * cell, oy + p.y * cell);
      });
      ctx.stroke();
      ctx.restore();
    }

    const tf = s.tfState;
    if (!tf) return;
    const laserRad = (s.laserYawOffsetDeg * Math.PI) / 180;
    const skewed = Math.abs(s.laserYawOffsetDeg) >= 5;
    const drifted = !s.localizationEnabled && tf.driftDist > 0.35;

    // 2. map 原点、原始轮速里程计位置 (raw odom) 与 绿色 map->odom 实时拉回箭头！
    const mapX = ox + s.mapOriginCell.x * cell;
    const mapY = oy + s.mapOriginCell.y * cell;
    const estX = ox + tf.estBase.x * cell;
    const estY = oy + tf.estBase.y * cell;
    const odomCurX = ox + s.odomPose.x * cell;
    const odomCurY = oy + s.odomPose.y * cell;
    const realX = ox + s.truePose.x * cell;
    const realY = oy + s.truePose.y * cell;

    // 3. 轨迹对比：
    //    - 闭环校准开启时：画天蓝虚线(原始轮速 odom 仍在飘走) + 亮绿实线(经 map->odom 校正后的平滑直行轨迹) + 亮绿拉回箭头！
    //    - 关闭校准(纯漂移)时：画天蓝实线(系统误以为直走的轨迹) + 淡粉虚线(现实真车实际跑偏轨迹)！
    if (s.localizationEnabled) {
      if (s.odomTrail && s.odomTrail.length >= 2 && tf.driftDist > 0.18) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "rgba(56, 189, 248, 0.78)";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        s.odomTrail.forEach((p, i) => {
          const gx = p.x / s.CELL + s.COLS / 2;
          const gy = p.z / s.CELL + s.ROWS / 2;
          if (i === 0) ctx.moveTo(ox + gx * cell, oy + gy * cell);
          else ctx.lineTo(ox + gx * cell, oy + gy * cell);
        });
        ctx.stroke();
        ctx.restore();
      }
      if (s.trueTrail && s.trueTrail.length >= 2) {
        ctx.strokeStyle = "#10b981";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        s.trueTrail.forEach((p, i) => {
          const gx = p.x / s.CELL + s.COLS / 2;
          const gy = p.z / s.CELL + s.ROWS / 2;
          if (i === 0) ctx.moveTo(ox + gx * cell, oy + gy * cell);
          else ctx.lineTo(ox + gx * cell, oy + gy * cell);
        });
        ctx.stroke();
      }
      // 醒目绿色纠偏箭头：从飘偏的 raw odom 位置直接指向校准后的绿车位置，一眼看懂 map->odom 实时拉回！
      const corrPx = Math.hypot(estX - odomCurX, estY - odomCurY);
      if (corrPx > 7) {
        ctx.save();
        ctx.strokeStyle = "#34d399";
        ctx.fillStyle = "#34d399";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(odomCurX, odomCurY);
        ctx.lineTo(estX, estY);
        ctx.stroke();
        const ang = Math.atan2(estY - odomCurY, estX - odomCurX);
        const ax = estX - Math.cos(ang) * 9;
        const ay = estY - Math.sin(ang) * 9;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - Math.cos(ang - 0.45) * 7, ay - Math.sin(ang - 0.45) * 7);
        ctx.lineTo(ax - Math.cos(ang + 0.45) * 7, ay - Math.sin(ang + 0.45) * 7);
        ctx.closePath();
        ctx.fill();
        // 空心蓝圈标注 raw odom（未校正前轮速计以为自己在这）
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(odomCurX, odomCurY, 5.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "#7dd3fc";
        ctx.font = "700 9.5px 'Microsoft YaHei', sans-serif";
        const odomLabelX = Math.max(ox + 6, Math.min(ox + mw - 86, odomCurX - 42));
        ctx.fillText("raw odom(仍在飘)", odomLabelX, Math.max(oy + 12, odomCurY - 9));
        ctx.fillStyle = "#6ee7b7";
        const midX = (odomCurX + estX) * 0.5;
        const midY = (odomCurY + estY) * 0.5 + 3;
        if (midX > ox + mw * 0.62) {
          ctx.textAlign = "right";
          ctx.fillText("map→odom拉回", midX - 7, midY);
          ctx.textAlign = "left";
        } else {
          ctx.fillText("map→odom拉回", midX + 7, midY);
        }
        ctx.restore();
      }
    } else {
      if (s.trueTrail && s.trueTrail.length >= 2) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = "rgba(236, 116, 146, 0.55)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        s.trueTrail.forEach((p, i) => {
          const gx = p.x / s.CELL + s.COLS / 2;
          const gy = p.z / s.CELL + s.ROWS / 2;
          if (i === 0) ctx.moveTo(ox + gx * cell, oy + gy * cell);
          else ctx.lineTo(ox + gx * cell, oy + gy * cell);
        });
        ctx.stroke();
        ctx.restore();
      }
      if (s.odomTrail && s.odomTrail.length >= 2) {
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        s.odomTrail.forEach((p, i) => {
          const gx = p.x / s.CELL + s.COLS / 2;
          const gy = p.z / s.CELL + s.ROWS / 2;
          if (i === 0) ctx.moveTo(ox + gx * cell, oy + gy * cell);
          else ctx.lineTo(ox + gx * cell, oy + gy * cell);
        });
        ctx.stroke();
      }
    }

    // 4. RViz 中按当前 TF 投影出的激光点云：未校正或雷达装歪时，点云明显脱离灰墙浮在半空！
    ctx.fillStyle = (skewed || drifted) ? "#fb7185" : "#34d399";
    for (let i = 0; i < 120; i++) {
      const localA = (i / 120) * Math.PI * 2;
      const hit = castGridRay(s.wallGrid, s.truePose.x, s.truePose.y, s.truePose.yaw + localA, 6.2, 0.18);
      if (!hit.hitCell) continue;
      const projA = tf.estBase.yaw + localA + laserRad;
      const px = ox + (tf.estBase.x + Math.cos(projA) * hit.dist) * cell;
      const py = oy + (tf.estBase.y + Math.sin(projA) * hit.dist) * cell;
      ctx.fillRect(px - 1.7, py - 1.7, 3.4, 3.4);
    }

    // map 世界原点标注
    ctx.fillStyle = "#10b981";
    ctx.beginPath(); ctx.arc(mapX, mapY, 4, 0, Math.PI * 2); ctx.fill();
    ctx.font = "700 10px Consolas, monospace";
    ctx.fillText("map", mapX + 6, mapY - 4);

    // 真实位置淡粉参考圈 + RViz 估计位置主箭头
    if (drifted) {
      ctx.strokeStyle = "rgba(236, 116, 146, 0.7)";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(realX, realY, 7, 0, Math.PI * 2); ctx.stroke();
    }
    drawPoseArrow(ctx, estX, estY, tf.estBase.yaw, 7, s.localizationEnabled ? "#10b981" : "#38bdf8");

    const statusBadge = s.stopReason === "laser_skew"
      ? `⛔ 点云斜墙封路 (${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°)`
      : (s.stopReason === "laser_skew_crash"
        ? `💥 躲假斜墙撞真墙!`
        : (s.stopReason === "odom_missed_goal"
          ? `⚠️ 大脑以为到达 · 现实偏 ${(tf.driftDist * s.CELL).toFixed(1)}m`
          : (s.stopReason === "odom_wall_crash"
            ? "💥 真车漂移撞墙!"
            : (skewed
              ? `⚠️ 点云建障 ${s.scanObsCount || 0}格 (${s.laserYawOffsetDeg > 0 ? "+" : ""}${s.laserYawOffsetDeg}°)`
              : (drifted ? `⚠️ 里程计漂移 ${(tf.driftDist * s.CELL).toFixed(2)}m` : (s.localizationEnabled && tf.driftDist > 0.2 ? `✅ 闭环拉回 ${(tf.driftDist * s.CELL).toFixed(2)}m` : "✅ 闭环对齐"))))));
    const diffMsg = s.stopReason === "laser_skew_crash"
      ? `<b>歪雷达致命惨案！</b>右屏导航地图因雷达歪 <b>${s.laserYawOffsetDeg}°</b> 随点云长出斜墙障碍 → 规划绿线拼命弯曲躲避假墙，结果把左屏真车拐进了现实真墙！`
      : (s.stopReason === "laser_skew"
        ? `<b>左屏现实</b>前方明明空旷；但<b>右屏导航地图</b>随歪斜点云不断刷出红块斜墙障碍，规划绿线绕无可绕最终 NO PATH 刹停！`
        : (s.stopReason === "odom_missed_goal" || s.stopReason === "odom_wall_crash"
          ? `<b>真正的闭环翻车！</b>右屏导航地图里蓝车以为自己沿着绿线直奔终点，但因关闭 <code>map→odom</code> 没纠偏，<b>左屏真车实际越走越偏，根本到不了旗帜！</b>`
          : (skewed
            ? `<b>点云实时建障中！</b>右屏导航地图把歪斜 <b>${s.laserYawOffsetDeg}°</b> 的激光点云直接标成了红块障碍，绿线正在被迫弯曲绕避假斜墙！`
            : (drifted
              ? `<b>左屏现实</b>轮子打滑正在偏南；但<b>右屏大脑</b>没开 <code>map→odom</code> 以为自己在直走绿线，完全不打舵纠偏！`
              : `<b>真·闭环校准</b>：看右屏蓝虚线——底层轮速计 <code>raw odom</code> 仍在打滑飘偏；但<b>绿色 <code>map→odom</code> 箭头实时把估计位姿拉回真车</b>，控制器稳稳把左屏真车开成直线直达终点！`))));
    this.updateMeta(
      "🗺️ 导航地图 · RViz (/tf + Costmap)",
      statusBadge,
      (skewed || drifted) ? "warn" : "ok",
      [
        { color: "#475569", label: "静态底图墙" },
        { color: "#f43f5e", label: "点云生成障碍" },
        { color: "#34d399", label: "实时重规划路" },
        { color: "#38bdf8", label: "odom 推算位姿" }
      ],
      diffMsg
    );
  }

  // =========================================================================
  // EP.02 SLAM 实时建图 & AMCL 粒子滤波定位：彻底分离真实房间 vs 机器人脑海地图！
  // =========================================================================
  renderSlam(ctx, w, h, s) {
    const { ox, oy, mw, mh, cell } = this.fitBox(w, h, s.COLS, s.ROWS);

    if (s.subMode === "slam") {
      // 标准 ROS OccupancyGrid 配色：未知 -1 = 深灰 #334155；空地 0 = 明亮浅白 #e2e8f0；占墙 100 = 珊瑚红/深黑 #f43f5e
      ctx.fillStyle = "#2b3445";
      ctx.fillRect(ox, oy, mw, mh);

      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          const v = s.knownGrid[r][c];
          if (v === COST_UNKNOWN) {
            ctx.fillStyle = "#334155";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.4, cell - 0.4);
          } else if (v >= COST_LETHAL) {
            ctx.fillStyle = "#f43f5e";
            ctx.fillRect(ox + c * cell + 0.5, oy + r * cell + 0.5, cell - 1.0, cell - 1.0);
            ctx.strokeStyle = "#fda4af";
            ctx.lineWidth = 0.8;
            ctx.strokeRect(ox + c * cell + 0.5, oy + r * cell + 0.5, cell - 1.0, cell - 1.0);
          } else {
            ctx.fillStyle = "#f1f5f9";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.4, cell - 0.4);
          }
        }
      }

      // 绘制当前在 knownGrid 上实时规划出的绿色探索路线 + 当前目标点（扫出新墙时可见绿线立刻拐弯重规划！）
      if (s.activeRoute && s.activeRoute.length >= 2) {
        ctx.save();
        ctx.strokeStyle = "#10b981";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        const startI = Math.max(0, Math.floor(s.routeProg || 0));
        ctx.moveTo(ox + s.robot.x * cell, oy + s.robot.y * cell);
        for (let i = startI; i < s.activeRoute.length; i++) {
          ctx.lineTo(ox + s.activeRoute[i].x * cell, oy + s.activeRoute[i].y * cell);
        }
        ctx.stroke();
        ctx.restore();
      }
      if (s.slamCurrentTarget) {
        drawFlag2D(ctx, ox + s.slamCurrentTarget.x * cell, oy + s.slamCurrentTarget.y * cell, 5.5);
      }

      // 实时绘制激光扫描射线 + 击中墙体边缘的发光点云（直观展示“点云打到哪，红墙障碍就长到哪”！）
      const rx = ox + s.robot.x * cell;
      const ry = oy + s.robot.y * cell;
      ctx.strokeStyle = "rgba(16, 185, 129, 0.24)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * Math.PI * 2;
        const hit = castGridRay(s.trueGrid, s.robot.x, s.robot.y, a, 6.2, 0.18);
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(ox + hit.hitX * cell, oy + hit.hitY * cell);
        ctx.stroke();
        if (hit.hitCell) {
          ctx.fillStyle = "#fde047";
          ctx.fillRect(ox + hit.hitX * cell - 1.8, oy + hit.hitY * cell - 1.8, 3.6, 3.6);
        }
      }
      drawPoseArrow(ctx, rx, ry, s.robot.yaw, 6.5, "#3b82f6");

      this.updateMeta(
        "🗺️ 导航地图 · SLAM 实时点云建图",
        `已建图 ${s.slamStats.coveragePct}% · 墙 ${s.slamStats.wallCount}格`,
        s.slamStats.coveragePct >= 90 ? "ok" : "info",
        [
          { color: "#334155", label: "未知迷雾 (-1)" },
          { color: "#f1f5f9", border: "#94a3b8", label: "已探空地 (0)" },
          { color: "#f43f5e", label: "点云建出红墙" },
          { color: "#fde047", label: "实时命中点云" }
        ],
        `<b>真·未知探索</b>：右屏只看已扫描地图导航！黄色点云每击中一道未知真墙，立刻刷出红墙障碍并让绿色路径实时重规划绕行！`
      );
    } else {
      // AMCL 粒子滤波视图：已知底图 + 320 颗带朝向粒子箭头 + 绿圈 AMCL 估计位姿！
      drawGridBg(ctx, ox, oy, mw, mh, s.COLS, s.ROWS);
      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          if (s.trueGrid[r][c] >= COST_LETHAL) {
            ctx.fillStyle = "#334155";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
          } else {
            ctx.fillStyle = "#1e2636";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.5, cell - 0.5);
          }
        }
      }

      // 绘制 1) 候选高分粒子发出的 16 束金色虚拟比对射线 & 2) 静止真车的 16 束薄荷绿实测雷达射线！
      if (s.amcl.lastProbeParticles && s.amcl.lastProbeParticles.length) {
        s.amcl.lastProbeParticles.forEach((probe, idx) => {
          const px = ox + probe.x * cell;
          const py = oy + probe.y * cell;
          ctx.save();
          ctx.strokeStyle = idx === 0 ? "rgba(251, 191, 36, 0.42)" : "rgba(244, 114, 182, 0.25)";
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1.2;
          for (let b = 0; b < probe.beams.length; b++) {
            const a = probe.yaw + (b / probe.beams.length) * Math.PI * 2;
            const d = probe.beams[b];
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(ox + (probe.x + Math.cos(a) * d) * cell, oy + (probe.y + Math.sin(a) * d) * cell);
            ctx.stroke();
          }
          ctx.restore();
        });
      }

      // 360 颗带朝向粒子
      const particles = s.amcl.particles;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const px = ox + p.x * cell;
        const py = oy + p.y * cell;
        const lik = Math.max(0, Math.min(1, p.rawLik));
        const len = 5 + lik * 6;
        ctx.strokeStyle = lik > 0.55 ? "#fb7185" : (lik > 0.28 ? "#f59e0b" : "rgba(56, 189, 248, 0.72)");
        ctx.lineWidth = lik > 0.55 ? 2.0 : 1.2;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(p.yaw) * len, py + Math.sin(p.yaw) * len);
        ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillRect(px - 1.3, py - 1.3, 2.6, 2.6);
      }

      // 绿圈 AMCL 加权估计位置
      const st = s.amclStats || s.amcl.getStats(s.robot);
      const ex = ox + st.estX * cell;
      const ey = oy + st.estY * cell;
      ctx.strokeStyle = "#10b981";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(8, Math.min(30, st.spread * cell * 0.55)), 0, Math.PI * 2);
      ctx.stroke();
      drawPoseArrow(ctx, ex, ey, st.estYaw, 6, "#10b981");

      // 真车实测 16 束薄荷绿射线指纹（静止比对基准）+ 淡粉虚线真车参考圈
      const tx = ox + s.robot.x * cell;
      const ty = oy + s.robot.y * cell;
      if (s.amcl.lastRealBeams) {
        ctx.strokeStyle = "rgba(52, 211, 153, 0.48)";
        ctx.lineWidth = 1.1;
        for (let b = 0; b < s.amcl.lastRealBeams.length; b++) {
          const a = s.robot.yaw + (b / s.amcl.lastRealBeams.length) * Math.PI * 2;
          const d = s.amcl.lastRealBeams[b];
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(ox + (s.robot.x + Math.cos(a) * d) * cell, oy + (s.robot.y + Math.sin(a) * d) * cell);
          ctx.stroke();
        }
      }
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "#f472b6";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(tx, ty, 7.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      const errM = (st.posError * s.CELL).toFixed(2);
      this.updateMeta(
        "🗺️ 导航地图 · AMCL 原地全局射线比对 (360粒子)",
        st.converged ? `✅ 原地锁定 (${errM}m)` : `比对 #${s.amcl.stepCount} · 误差 ${errM}m`,
        st.converged ? "ok" : "warn",
        [
          { color: "#34d399", label: "真车实测16射线" },
          { color: "#fbbf24", label: "粒子虚拟比对射线" },
          { color: "#fb7185", label: "高匹配粒子" },
          { color: "#10b981", label: "AMCL估计" }
        ],
        st.converged
          ? `<b>静止原地锁定成功！</b>左屏帝王纹丝未动，右屏靠 360 颗粒子发射虚拟射线逐束比对真车实测激光，直接淘汰所有假房间！`
          : `<b>原地全局重定位中！</b>左屏帝王站着不动；右屏每颗粒子发射 16 束金色虚拟射线与绿线真车激光比对，越像权重越高！`
      );
    }
  }

  // =========================================================================
  // EP.03 多层代价地图：RViz 只显示开启图层 & 雷达实际扫到的障碍（墙后/圈外隐身！）
  // =========================================================================
  renderCostmap(ctx, w, h, s) {
    const { ox, oy, mw, mh, cell } = this.fitBox(w, h, s.COLS, s.ROWS);
    drawGridBg(ctx, ox, oy, mw, mh, s.COLS, s.ROWS);

    const grid = s.masterGrid;
    if (grid) {
      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          const isStaticWall = s.enableStaticLayer && s.staticGrid[r][c] === COST_LETHAL;
          const isUnknown = s.enableStaticLayer && s.staticGrid[r][c] === COST_UNKNOWN;
          const isDyn = s.enableDynamicLayer && s.dynamicHits && s.dynamicHits.has(`${r},${c}`) && !isStaticWall;
          const v = grid[r][c];
          if (isUnknown) {
            ctx.fillStyle = "#475569";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.4, cell - 0.4);
          } else if (isStaticWall) {
            ctx.fillStyle = "#e2e8f0";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.4, cell - 0.4);
          } else if (isDyn) {
            ctx.fillStyle = "#ff1744";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.4, cell - 0.4);
          } else if (s.enableDangerLayer && s.dangerGrid[r][c] >= 120) {
            ctx.fillStyle = "rgba(245, 158, 11, 0.78)";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.4, cell - 0.4);
          } else if (v > 0 && v < COST_LETHAL) {
            const t = Math.min(1, v / 120);
            ctx.fillStyle = `rgba(56, 189, 248, ${(0.14 + t * 0.35).toFixed(2)})`;
            ctx.fillRect(ox + c * cell, oy + r * cell, cell - 0.4, cell - 0.4);
          }
        }
      }
    }

    // 8.4 格雷达视距圈
    const rx = ox + s.carX * cell;
    const ry = oy + s.carY * cell;
    if (s.lidarEnabled) {
      ctx.save();
      ctx.strokeStyle = "rgba(16, 185, 129, 0.55)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rx, ry, s.lidarRangeCells * cell, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 规划路径
    if (s.safePath && s.safePath.length >= 2) {
      ctx.strokeStyle = s.enableDangerLayer ? "#34d399" : "#fbbf24";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      s.safePath.forEach((p, i) => {
        if (i === 0) ctx.moveTo(ox + p.x * cell, oy + p.y * cell);
        else ctx.lineTo(ox + p.x * cell, oy + p.y * cell);
      });
      ctx.stroke();
    }

    drawFlag2D(ctx, ox + (s.goalCell.c + 0.5) * cell, oy + (s.goalCell.r + 0.5) * cell, 6);
    drawPoseArrow(ctx, rx, ry, s.carYaw, 6, "#38bdf8");

    const unseen = s.dynAgents.length - s.detectedDynCount;
    const diffMsg = !s.lidarEnabled || !s.enableDynamicLayer
      ? `<b>左屏现实</b>有 ${s.dynAgents.length} 只移动角色；但<b>右屏导航地图</b>关了雷达动态层 → 它们在地图上<b>完全隐身</b>，必撞！`
      : (unseen > 0
        ? `<b>关键对照！</b>左屏有 ${s.dynAgents.length} 只动态角色，但右屏导航地图<b>只标红了进雷达圈且无遮挡的 ${s.detectedDynCount} 只</b>（其余 ${unseen} 只在地图上还不存在）！`
        : `<b>全部发现！</b>动态角色走出遮挡进入 8.4 格雷达圈，右屏导航地图已全部实时标红 <code>254</code>！`);
    this.updateMeta(
      "🗺️ 导航地图 · Master Costmap 2D (0~254)",
      s.lidarEnabled ? `雷达可见 ${s.detectedDynCount}/${s.dynAgents.length}` : "⛔ 雷达已关",
      (!s.lidarEnabled || !s.enableDynamicLayer) ? "warn" : "ok",
      [
        { color: "#e2e8f0", label: "静态墙 254" },
        { color: "#f59e0b", label: "高代价 155" },
        { color: "#ff1744", label: "雷达标红 254" },
        { color: "#475569", label: "未知 -1" }
      ],
      diffMsg
    );
  }

  // =========================================================================
  // EP.04 膨胀层：经典 RViz 紫红内切禁区 (253) + 蓝紫势能渐变坡！
  // =========================================================================
  renderInflation(ctx, w, h, s) {
    const { ox, oy, mw, mh, cell } = this.fitBox(w, h, s.COLS, s.ROWS);
    drawGridBg(ctx, ox, oy, mw, mh, s.COLS, s.ROWS);

    if (s.costGrid) {
      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          const v = s.costGrid[r][c];
          if (v === COST_LETHAL) {
            ctx.fillStyle = "#f8fafc";
            ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
          } else if (v >= COST_INSCRIBED) {
            ctx.fillStyle = "#d946ef"; // RViz 经典深紫内切致命区 253
            ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
          } else if (v > 0) {
            const t = v / 252;
            const hue = 200 + t * 88;
            ctx.fillStyle = `hsla(${hue}, 82%, ${42 + t * 18}%, ${(0.35 + t * 0.55).toFixed(2)})`;
            ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
          }
        }
      }
    }

    if (s.path && s.path.length >= 2) {
      ctx.strokeStyle = s.inflationRadius <= 0.15 ? "#fb7185" : "#fbbf24";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      s.path.forEach((p, i) => {
        if (i === 0) ctx.moveTo(ox + p.x * cell, oy + p.y * cell);
        else ctx.lineTo(ox + p.x * cell, oy + p.y * cell);
      });
      ctx.stroke();
    }

    if (s.doorBlocked) {
      ctx.fillStyle = "rgba(244, 63, 94, 0.88)";
      ctx.fillRect(ox + 12.2 * cell, oy + 7.4 * cell, 4.6 * cell, 2.2 * cell);
      ctx.fillStyle = "#ffffff";
      ctx.font = "900 11px 'Microsoft YaHei', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("⛔ 门已焊死!", ox + 14.5 * cell, oy + 8.9 * cell);
      ctx.textAlign = "left";
    }

    const curIdx = Math.min(Math.max(0, (s.path ? s.path.length : 1) - 1), Math.floor(s.progress || 0));
    const cp = (s.path && s.path[curIdx]) || { x: s.startCell.c + 0.5, y: s.startCell.r + 0.5 };
    drawFlag2D(ctx, ox + (s.goalCell.c + 0.5) * cell, oy + (s.goalCell.r + 0.5) * cell, 5.5);
    // 在膨胀地图里，机器人被等效成 1 个质点小圆！
    drawPoseArrow(ctx, ox + cp.x * cell, oy + cp.y * cell, 0, 4.5, "#38bdf8");

    const diffMsg = s.doorBlocked
      ? `<b>左屏现实</b>里 6 格窄门明明还开着；但<b>右屏导航地图</b>紫色内切禁区(253)已在门中央合体封死 → 规划器报 <code>NO PATH</code>！`
      : (s.inflationRadius <= 0.15
        ? `<b>膨胀 = 0</b>：右屏把车当无宽度质点紧贴白墙抄近道 → 切回<b>左屏现实</b>看真实底盘蓝圈直接刮墙！`
        : `<b>把车身半径借给墙！</b>左屏墙没变胖，右屏墙向外长出紫红禁区+渐变缓坡 → 规划路线自动贴走廊正中央！`);
    this.updateMeta(
      "🗺️ 导航地图 · InflationLayer 势能场",
      s.doorBlocked ? "⛔ 窄门被紫区焊死" : (s.inflationRadius <= 0.15 ? "⚠️ 零膨胀必刮墙" : "✅ 黄金居中坡"),
      s.doorBlocked || s.inflationRadius <= 0.15 ? "warn" : "ok",
      [
        { color: "#f8fafc", label: "实墙 254" },
        { color: "#d946ef", label: "致命内切 253" },
        { color: "#38bdf8", label: "安全缓坡 1~252" }
      ],
      diffMsg
    );
  }

  // =========================================================================
  // EP.05 全局路径规划五代演进：高清晰度 2D 搜索波前 + 灰线参照 + 真实线型几何！
  // =========================================================================
  renderGlobal(ctx, w, h, s) {
    const boards = s.boards || [];
    if (!boards.length) return;
    const isDual = boards.length === 2;
    const drawOne = (b, bx, by, bw, bh) => {
      const { ox, oy, mw, mh, cell } = this.fitBox(bw, bh, s.COLS, s.ROWS, 8);
      const gx0 = bx + ox, gy0 = by + oy;
      drawGridBg(ctx, gx0, gy0, mw, mh, s.COLS, s.ROWS);

      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          const v = s.baseGrid[r][c];
          if (v >= COST_LETHAL) {
            ctx.fillStyle = "#e2e8f0";
            ctx.fillRect(gx0 + c * cell, gy0 + r * cell, cell, cell);
          } else if (v >= 120) {
            ctx.fillStyle = "rgba(245, 158, 11, 0.55)";
            ctx.fillRect(gx0 + c * cell, gy0 + r * cell, cell, cell);
          }
          const sc = b.waveScales[r * s.COLS + c];
          if (sc > 0.05 && v < COST_LETHAL) {
            ctx.fillStyle = b.algo === "bfs" ? "rgba(148,163,184,0.38)"
              : (b.algo === "dijkstra" ? "rgba(56,189,248,0.38)"
              : (b.algo === "astar" ? "rgba(244,143,177,0.42)"
              : (b.algo === "theta_star" ? "rgba(52,211,153,0.40)" : "rgba(167,139,250,0.28)")));
            ctx.fillRect(gx0 + c * cell + 0.5, gy0 + r * cell + 0.5, cell - 1, cell - 1);
          }
        }
      }

      // Hybrid A* 连续曲率圆弧搜索树
      if (b.algo === "hybrid_astar" && b.planner && b.planner.exploredArcs) {
        ctx.strokeStyle = "rgba(167, 139, 250, 0.52)";
        ctx.lineWidth = 1;
        const limit = Math.min(b.shownArcCount || 0, b.planner.exploredArcs.length);
        for (let i = 0; i < limit; i++) {
          const arc = b.planner.exploredArcs[i];
          ctx.beginPath();
          arc.forEach((p, k) => {
            if (k === 0) ctx.moveTo(gx0 + p.x * cell, gy0 + p.y * cell);
            else ctx.lineTo(gx0 + p.x * cell, gy0 + p.y * cell);
          });
          ctx.stroke();
        }
      }

      // 最终规划路径（严格原始线型：一眼看出 45° 锯齿 vs 任意角直线 vs 平滑圆弧！）
      if (b.pathShown && b.planner && b.planner.path && b.planner.path.length >= 2) {
        ctx.strokeStyle = `#${b.pathColor.toString(16).padStart(6, "0")}`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        b.planner.path.forEach((p, i) => {
          if (i === 0) ctx.moveTo(gx0 + p.x * cell, gy0 + p.y * cell);
          else ctx.lineTo(gx0 + p.x * cell, gy0 + p.y * cell);
        });
        ctx.stroke();
      }

      drawFlag2D(ctx, gx0 + (s.goal.c + 0.5) * cell, gy0 + (s.goal.r + 0.5) * cell, 4.5);
      // 标题角标
      ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
      ctx.fillRect(gx0 + 4, gy0 + 4, Math.min(mw - 8, 148), 18);
      ctx.fillStyle = "#f8fafc";
      ctx.font = "800 10px 'Microsoft YaHei', sans-serif";
      ctx.fillText(b.label.slice(0, 18), gx0 + 8, gy0 + 16);
    };

    if (isDual) {
      drawOne(boards[0], 0, 0, w, h * 0.5);
      drawOne(boards[1], 0, h * 0.5, w, h * 0.5);
    } else {
      drawOne(boards[0], 0, 0, w, h);
    }

    const rBoard = boards[boards.length - 1];
    this.updateMeta(
      "🗺️ 导航地图 · 全局搜索树与原始几何线型",
      isDual ? "双代同屏对比" : rBoard.label.split(" ")[0],
      "info",
      [
        { color: "#e2e8f0", label: "墙体" },
        { color: "#f59e0b", label: "高代价泥潭" },
        { color: "#38bdf8", label: "搜索波前" },
        { color: "#a78bfa", label: "曲率圆弧树" }
      ],
      `<b>右屏俯视网格</b>零透视畸变，最适合直接对比 <b>探索波前面积</b> 与 <b>45° 栅格锯齿 → 任意角直线 → 连续圆弧</b> 的线型演进！`
    );
  }

  // =========================================================================
  // EP.06 局部路径规划 (LiDAR + DWA)：机器人大脑只看到 4.5m 雷达圈内发现的障碍！
  // =========================================================================
  renderLocal(ctx, w, h, s) {
    const bw = s.bounds.maxX - s.bounds.minX;
    const bh = s.bounds.maxY - s.bounds.minY;
    const { ox, oy, mw, mh, cell } = this.fitBox(w, h, bw, bh, 14);
    const toX = wx => ox + (wx - s.bounds.minX) * cell;
    const toY = wy => oy + (wy - s.bounds.minY) * cell;

    drawGridBg(ctx, ox, oy, mw, mh, 18, 10);

    // 1. 全局参考绿线（已走过自动裁剪）
    if (s.globalPath && s.globalPath.length >= 2) {
      ctx.strokeStyle = "rgba(16, 185, 129, 0.78)";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      for (let i = Math.max(0, s.prunedIdx || 0); i < s.globalPath.length; i++) {
        const p = s.globalPath[i];
        if (i === Math.max(0, s.prunedIdx || 0)) ctx.moveTo(toX(p.x), toY(p.y));
        else ctx.lineTo(toX(p.x), toY(p.y));
      }
      ctx.stroke();
    }

    const rx = toX(s.robot.x);
    const ry = toY(s.robot.y);

    // 2. 随车滚动局部代价窗口框 + 4.5m 雷达视距圈（关闭雷达则全空！）
    if (s.lidarEnabled) {
      const winHalf = s.localLidarRange * cell;
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.72)";
      ctx.lineWidth = 1.6;
      ctx.strokeRect(rx - winHalf, ry - winHalf, winHalf * 2, winHalf * 2);

      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "rgba(16, 185, 129, 0.55)";
      ctx.beginPath();
      ctx.arc(rx, ry, winHalf, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 3. 仅绘制被数字雷达实际打中的障碍点云（未进入 4.5m 圈的黄金船在导航地图里根本不存在！！）
      const dynPts = (s.lastScan && s.lastScan.dynamicPoints) || [];
      for (let i = 0; i < dynPts.length; i++) {
        const lp = dynPts[i];
        const px = toX(lp.x), py = toY(lp.y);
        // 局部代价膨胀红晕
        ctx.fillStyle = "rgba(244, 63, 94, 0.22)";
        ctx.beginPath();
        ctx.arc(px, py, 0.58 * cell, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#ff1744";
      for (let i = 0; i < dynPts.length; i++) {
        const lp = dynPts[i];
        ctx.fillRect(toX(lp.x) - 2, toY(lp.y) - 2, 4, 4);
      }
    } else {
      // 关闭雷达：在导航地图上醒目提示“无点云输入！”
      ctx.fillStyle = "rgba(244, 63, 94, 0.16)";
      ctx.fillRect(ox, oy, mw, mh);
      ctx.fillStyle = "#fda4af";
      ctx.font = "900 13px 'Microsoft YaHei', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("⛔ 无激光点云输入（导航地图一片空白！）", ox + mw / 2, oy + 24);
      ctx.textAlign = "left";
    }

    // 4. DWA 17 条动态窗口预测弧线（红=撞点云淘汰 / 蓝=安全 / 金=最优选中）
    if (s.localEnabled && s.lastDwa && s.lastDwa.candidates) {
      s.lastDwa.candidates.forEach(c => {
        if (!c.pts || c.pts.length < 2) return;
        ctx.strokeStyle = c.isBest ? "#fbbf24" : (c.collided ? "rgba(244,63,94,0.75)" : "rgba(56,189,248,0.48)");
        ctx.lineWidth = c.isBest ? 3.0 : 1.3;
        ctx.beginPath();
        c.pts.forEach((p, i) => {
          if (i === 0) ctx.moveTo(toX(p.x), toY(p.y));
          else ctx.lineTo(toX(p.x), toY(p.y));
        });
        ctx.stroke();
      });
    }

    const goalPt = s.globalPath[s.globalPath.length - 1];
    drawFlag2D(ctx, toX(goalPt.x), toY(goalPt.y), 6);
    drawPoseArrow(ctx, rx, ry, s.robot.yaw, 6.5, "#38bdf8");

    const seenN = (s.lastScan && s.lastScan.detectedObstacles) ? s.lastScan.detectedObstacles.length : 0;
    const totalN = s.obstacles ? s.obstacles.length : 0;
    const diffMsg = !s.lidarEnabled
      ? `<b>震撼对比！</b>左屏现实里前方就有 ${totalN} 只黄金船，但<b>右屏导航地图一片空白</b> → DWA 以为前方畅通无阻，直冲撞飞！`
      : (seenN === 0
        ? `<b>左屏现实</b>里前方有 ${totalN} 只黄金船，但都在 4.5m 雷达圈外 → <b>右屏局部地图目前空无一物</b>，开跑靠近后才会突然出现红点！`
        : `<b>雷达锁定 ${seenN}/${totalN} 只！</b>右屏滚动窗口内瞬间出现红点云，撞上红点的预测弧线立即变红淘汰，选出金色弧线绕障！`);
    this.updateMeta(
      "🗺️ 导航地图 · 滚动局部代价地图 + DWA",
      s.lidarEnabled ? `窗口发现 ${seenN}/${totalN} 障碍` : "⛔ 盲人模式(0点云)",
      !s.lidarEnabled ? "warn" : (seenN > 0 ? "ok" : "info"),
      [
        { color: "#10b981", label: "全局绿线" },
        { color: "#ff1744", label: "雷达发现点云" },
        { color: "#38bdf8", label: "安全弧线" },
        { color: "#fbbf24", label: "最优弧线" }
      ],
      diffMsg
    );
  }

  // =========================================================================
  // EP.07 行为树脱困：场景① 现实空门 vs 导航地图幽灵红块 254 的终极对照！
  // =========================================================================
  renderBtRecovery(ctx, w, h, s) {
    const { ox, oy, mw, mh, cell } = this.fitBox(w, h, s.COLS, s.ROWS);
    drawGridBg(ctx, ox, oy, mw, mh, s.COLS, s.ROWS);

    for (let r = 0; r < s.ROWS; r++) {
      for (let c = 0; c < s.COLS; c++) {
        if (s.staticGrid[r][c] >= COST_LETHAL) {
          ctx.fillStyle = "#e2e8f0";
          ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
        }
      }
    }

    // 导航地图里残留的红色 254 幽灵块（即使现实世界门口空无一物，导航地图里它依然把门封死了！！）
    if (s.ghostCells && s.ghostCells.length) {
      s.ghostCells.forEach(gc => {
        ctx.fillStyle = "#ff1744";
        ctx.fillRect(ox + gc.c * cell, oy + gc.r * cell, cell, cell);
      });
      ctx.fillStyle = "#fda4af";
      ctx.font = "900 10.5px 'Microsoft YaHei', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("👻 残留红块 254!", ox + 10.5 * cell, oy + 4.5 * cell);
      ctx.textAlign = "left";
    }

    // 真实堵门黄金船在导航地图里被雷达扫出的障碍区
    if (s.blockerActive) {
      ctx.fillStyle = "rgba(255, 23, 68, 0.85)";
      ctx.beginPath();
      ctx.arc(ox + s.gsPos.x * cell, oy + s.gsPos.y * cell, 0.82 * cell, 0, Math.PI * 2);
      ctx.fill();
    }

    // 当前规划路径
    if (s.drivePts && s.drivePts.length >= 2 && (s.phase === "drive_to_stuck" || s.phase === "drive_goal")) {
      ctx.strokeStyle = s.phase === "drive_goal" ? "#34d399" : "#fbbf24";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      s.drivePts.forEach((p, i) => {
        if (i === 0) ctx.moveTo(ox + p.x * cell, oy + p.y * cell);
        else ctx.lineTo(ox + p.x * cell, oy + p.y * cell);
      });
      ctx.stroke();
    }

    drawFlag2D(ctx, ox + (s.goalCell.c + 0.5) * cell, oy + (s.goalCell.r + 0.5) * cell, 5.5);
    drawPoseArrow(ctx, ox + s.robot.x * cell, oy + s.robot.y * cell, s.robot.yaw, 6.5, "#38bdf8");

    const hasGhost = s.ghostCells && s.ghostCells.length > 0;
    const diffMsg = s.scenario === "ghost"
      ? (hasGhost
        ? `<b>一目了然！</b>左屏现实世界<b>门口明明是空的</b>；但右屏导航地图还残留 3 格过期红块 <code>254</code> → 所以必须靠 BT 触发 <code>ClearCostmap</code> 清掉它！`
        : `<b>ClearCostmap 生效！</b>右屏导航地图里的虚假红块已被清空，现在双图一致，绿线畅通穿过空门！`)
      : (s.scenario === "deadend"
        ? `诗歌剧钻进死胡同后，右屏清晰展示 BT 先 <b>BackUp 倒车</b> → <b>Spin 360° 扫码</b> → <b>重新算通下方绕行绿线</b>！`
        : (s.blockerActive
          ? `与幽灵不同：这次黄金船<b>真在门口</b>，ClearCostmap 清不掉真障碍 → BT 聪明地转入 <code>Wait</code> 等她走开！`
          : `黄金船已让开通道，右屏导航地图红障消失 → BT 无缝恢复通行！`));
    this.updateMeta(
      "🗺️ 导航地图 · Local Costmap (BT 视角)",
      hasGhost ? "👻 存在幽灵残影 254" : (s.blockerActive ? "🚧 真实障碍堵门" : "✅ 通道畅通"),
      (hasGhost || s.blockerActive) ? "warn" : "ok",
      [
        { color: "#e2e8f0", label: "静态墙" },
        { color: "#ff1744", label: "地图阻挡 254" },
        { color: "#34d399", label: "重规划绿线" }
      ],
      diffMsg
    );
  }
}
