// AIMROBOTICS 3D 导航游乐场 · 真多层代价地图 + 288 点 2D 平面数字固态激光雷达点云 + 全章动态缩短路径丝带
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Actor3D } from "./actors-3d.js";
import { PastelPlaygroundEnv } from "./env-3d.js";
import { installExtraNavModes } from "./world-3d-extra.js";
import {
  COST_FREE,
  COST_DANGER_ZONE,
  COST_INSCRIBED,
  COST_LETHAL,
  COST_UNKNOWN,
  createGrid,
  composeLayeredCostmap,
  computeInflationGrid,
  minDistanceToWalls,
  scanLidarPointCloud,
  scanLocalLidar2D,
  StepPlanner,
  resamplePolyline,
  smoothPath,
  evaluateDWA
} from "./algo-core.js";

const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();

// ==================== 零 GC 实时缩短 3D 流光路径丝带 ====================
// 随角色移动实时裁剪身后已走路段，只保留前方未走完的路径（100% 还原 RViz / Nav2 真实路径行为！）
class DynamicPathRibbon {
  constructor(colorHex, { halfWidth = 0.11, y = 0.18, maxPts = 420 } = {}) {
    this.halfWidth = halfWidth;
    this.y = y;
    this.maxPts = maxPts;

    const positions = new Float32Array(maxPts * 2 * 3);
    const indices = [];
    for (let i = 0; i < maxPts - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.geo.setIndex(indices);
    this.geo.setDrawRange(0, 0);

    this.mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
  }

  setColor(hex) {
    this.mat.color.setHex(hex);
  }

  clear() {
    this.geo.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  updatePoints(ptsXZ) {
    if (!ptsXZ || ptsXZ.length < 2) {
      this.clear();
      return;
    }
    const n = Math.min(this.maxPts, ptsXZ.length);
    const posArr = this.geo.attributes.position.array;
    const hw = this.halfWidth;
    const y = this.y;

    for (let i = 0; i < n; i++) {
      const prev = ptsXZ[Math.max(0, i - 1)];
      const next = ptsXZ[Math.min(n - 1, i + 1)];
      let dx = next.x - prev.x;
      let dz = next.z - prev.z;
      const len = Math.hypot(dx, dz);
      if (len > 1e-5) {
        dx /= len;
        dz /= len;
      } else {
        dx = 1;
        dz = 0;
      }
      // 水平垂直法向量 (-dz, dx)
      const nx = -dz * hw;
      const nz = dx * hw;
      const p = ptsXZ[i];
      const base = i * 6;
      posArr[base]     = p.x + nx;
      posArr[base + 1] = y;
      posArr[base + 2] = p.z + nz;
      posArr[base + 3] = p.x - nx;
      posArr[base + 4] = y;
      posArr[base + 5] = p.z - nz;
    }

    this.geo.attributes.position.needsUpdate = true;
    this.geo.setDrawRange(0, (n - 1) * 6);
    this.mesh.visible = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ==================== 真实 2D 平面数字固态激光雷达点云渲染器（RViz /scan / /points 风格，无机械旋转！） ====================
class LidarPointCloud3D {
  constructor(maxPoints = 288, { rangeRings = [3.2, 6.4], fanOpacity = 0.13, dotRadius = 0.088 } = {}) {
    this.maxPoints = maxPoints;
    this.group = new THREE.Group();

    // 1. 2D 平面激光扫描可见域（全帧同步半透明荧光薄层：障碍后方自动留出锐利遮挡盲区，无机械旋转扇面、无杂乱线条！）
    const fanPositions = new Float32Array(maxPoints * 3 * 3);
    this.fanGeo = new THREE.BufferGeometry();
    this.fanGeo.setAttribute("position", new THREE.BufferAttribute(fanPositions, 3));
    this.fanGeo.setDrawRange(0, 0);
    const fanMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: fanOpacity,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.fanMesh = new THREE.Mesh(this.fanGeo, fanMat);
    this.fanMesh.frustumCulled = false;
    this.fanMesh.renderOrder = 4;
    this.group.add(this.fanMesh);

    // 2. 高对比度 2D 平面数字激光点云（扁圆发光激光点，高悬在墙体立面外侧 y=0.56，明亮背景下也一眼清晰锐利！）
    const ptGeo = new THREE.CylinderGeometry(dotRadius, dotRadius, 0.055, 10);
    const ptMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.pointsInst = new THREE.InstancedMesh(ptGeo, ptMat, maxPoints);
    this.pointsInst.frustumCulled = false;
    this.pointsInst.renderOrder = 7;
    this.group.add(this.pointsInst);

    // 3. 静止数字光学视窗发射环 + 静态同心数字量程参考圈（跟随本车平移，绝不旋转！）
    const emitterGeo = new THREE.RingGeometry(0.22, 0.30, 32);
    emitterGeo.rotateX(-Math.PI / 2);
    const emitterMat = new THREE.MeshBasicMaterial({
      color: 0x059669,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.emitterRing = new THREE.Mesh(emitterGeo, emitterMat);
    this.emitterRing.position.y = 0.54;
    this.group.add(this.emitterRing);

    this.rangeRings = rangeRings.map((r, idx) => {
      const g = new THREE.RingGeometry(r - 0.022, r + 0.022, 64);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.MeshBasicMaterial({
        color: 0x059669,
        transparent: true,
        opacity: idx === 0 ? 0.20 : 0.14,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.y = 0.47;
      this.group.add(mesh);
      return mesh;
    });

    this.pulseTime = 0;
  }

  setVisible(v) {
    this.group.visible = !!v;
  }

  update(dt, originWX, originWZ, scanPoints, toWX, toWZ, dynamicLayerOn) {
    this.pulseTime += dt;
    this.emitterRing.position.set(originWX, 0.54, originWZ);
    for (let k = 0; k < this.rangeRings.length; k++) {
      this.rangeRings[k].position.set(originWX, 0.47, originWZ);
    }

    // 固态数字雷达整帧同步刷新微脉动（所有点同步呼吸，绝无旋转扫描滞后）
    const framePulse = 1.0 + Math.sin(this.pulseTime * 14.0) * 0.05;

    const count = Math.min(this.maxPoints, scanPoints.length);
    const fanArr = this.fanGeo.attributes.position.array;
    let fanVerts = 0;
    const planeY = 0.46;

    for (let i = 0; i < this.maxPoints; i++) {
      if (i >= count) {
        _dummy.position.set(0, -10, 0);
        _dummy.scale.set(0.001, 0.001, 0.001);
        _dummy.updateMatrix();
        this.pointsInst.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      const p = scanPoints[i];
      const wx = toWX(p.x);
      const wz = toWZ(p.y);

      const isRangeMiss = p.hitType === "range";
      const isDyn = p.hitType === "dynamic" && dynamicLayerOn;
      const isWall = p.hitType === "wall";

      if (isRangeMiss) {
        // 超过最大量程未命中实体：真实雷达无回波点，仅保留可见扫描平面！
        _dummy.position.set(0, -10, 0);
        _dummy.scale.set(0.001, 0.001, 0.001);
        _dummy.updateMatrix();
        this.pointsInst.setMatrixAt(i, _dummy.matrix);
      } else {
        const baseSc = isDyn ? 1.24 : (isWall ? 1.04 : 0.78);
        const sc = baseSc * framePulse;
        _dummy.position.set(wx, isDyn ? 0.60 : (isWall ? 0.56 : 0.52), wz);
        _dummy.scale.set(sc, 1.0, sc);
        _dummy.rotation.set(0, 0, 0);
        _dummy.updateMatrix();
        this.pointsInst.setMatrixAt(i, _dummy.matrix);

        if (isDyn) {
          _tmpColor.setHex(0xff1744); // 命中动态黄金船/帝王：高亮鲜红点云圆弧！
        } else if (isWall) {
          _tmpColor.setHex(0x00b871); // 命中静态墙面/护栏：高对比度经典 RViz 荧光翠绿点云！
        } else {
          _tmpColor.setHex(0x0284c7); // 场外边界点云：清晰数字天青蓝
        }
        this.pointsInst.setColorAt(i, _tmpColor);
      }

      // 构造 2D 激光可见平面三角扇（深度突跳处双侧对称夹断，让墙体与阿船后方的遮挡盲区边界刀切般笔直清晰！）
      if (count >= 3) {
        const nextP = scanPoints[(i + 1) % count];
        const distJump = Math.abs(p.dist - nextP.dist);
        let p1x = wx, p1z = wz;
        let p2x = toWX(nextP.x), p2z = toWZ(nextP.y);
        if (distJump > 1.0) {
          if (p.dist > nextP.dist) {
            const ratio = nextP.dist / Math.max(0.01, p.dist);
            p1x = originWX + (p1x - originWX) * ratio;
            p1z = originWZ + (p1z - originWZ) * ratio;
          } else {
            const ratio = p.dist / Math.max(0.01, nextP.dist);
            p2x = originWX + (p2x - originWX) * ratio;
            p2z = originWZ + (p2z - originWZ) * ratio;
          }
        }
        const b = fanVerts * 3;
        fanArr[b]     = originWX; fanArr[b + 1] = planeY; fanArr[b + 2] = originWZ;
        fanArr[b + 3] = p1x;      fanArr[b + 4] = planeY; fanArr[b + 5] = p1z;
        fanArr[b + 6] = p2x;      fanArr[b + 7] = planeY; fanArr[b + 8] = p2z;
        fanVerts += 3;
      }
    }

    this.fanGeo.attributes.position.needsUpdate = true;
    this.fanGeo.setDrawRange(0, fanVerts);
    this.pointsInst.instanceMatrix.needsUpdate = true;
    if (this.pointsInst.instanceColor) this.pointsInst.instanceColor.needsUpdate = true;
  }
}

// ==================== 公共 3D 马卡龙粒子特效池 ====================
class ParticleSystem3D {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.geo = new THREE.BoxGeometry(0.15, 0.15, 0.15);
  }

  burst(x, y, z, { count = 24, colors = [0xec7492, 0xf7c948, 0x5ca8e6, 0x4ec49a], speed = 6.5 } = {}) {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
        transparent: true,
        opacity: 1
      });
      const m = new THREE.Mesh(this.geo, mat);
      m.position.set(x, y, z);
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.75);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.cos(ang) * spd,
        vy: 3.5 + Math.random() * 5.2,
        vz: Math.sin(ang) * spd,
        life: 0.9 + Math.random() * 0.65
      });
    }
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= 14 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.08, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += dt * 7;
      p.mesh.rotation.y += dt * 5;
      p.mesh.material.opacity = Math.min(1, p.life / 0.45);
    }
  }

  clear() {
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      p.mesh.material.dispose();
    }
    this.particles = [];
  }
}

const numTexCache = new Map();
function getNumberTexture(text, bg = "rgba(255,255,255,0.88)", color = "#3b2d2f") {
  const key = `${text}|${bg}|${color}`;
  if (numTexCache.has(key)) return numTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(64, 64, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "900 46px Consolas, 'Microsoft YaHei', sans-serif";
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 64, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  numTexCache.set(key, tex);
  return tex;
}

function createGoalFlag() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.48, 0.08, 24),
    new THREE.MeshStandardMaterial({ color: 0x4ec49a, roughness: 0.35 })
  );
  base.position.y = 0.04;
  base.receiveShadow = true;
  g.add(base);

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.042, 0.042, 1.85, 12),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 })
  );
  pole.position.y = 0.92;
  pole.castShadow = true;
  g.add(pole);

  const flag = new THREE.Mesh(
    new THREE.BoxGeometry(0.82, 0.44, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xec7492, roughness: 0.35 })
  );
  flag.position.set(0.4, 1.58, 0);
  flag.castShadow = true;
  g.add(flag);

  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.085, 14, 14),
    new THREE.MeshStandardMaterial({ color: 0xf7c948, roughness: 0.25 })
  );
  finial.position.y = 1.88;
  g.add(finial);
  return g;
}

function buildWallInstancedGroup(grid, cellSize, offsetX = 0, wallHeight = 0.66, topColor = 0xf27c9a) {
  const rows = grid.length;
  const cols = grid[0].length;
  const walls = [];
  const unknowns = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] === COST_LETHAL) walls.push([r, c]);
      else if (grid[r][c] === COST_UNKNOWN) unknowns.push([r, c]);
    }
  }

  const g = new THREE.Group();
  if (walls.length > 0) {
    const bw = cellSize * 0.95;
    const bodyGeo = new THREE.BoxGeometry(bw, wallHeight, bw);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xfff8f6, roughness: 0.55 });
    const bodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, walls.length);
    bodyInst.castShadow = true;
    bodyInst.receiveShadow = true;

    const capGeo = new THREE.BoxGeometry(bw + 0.025, 0.11, bw + 0.025);
    const capMat = new THREE.MeshStandardMaterial({ color: topColor, roughness: 0.35 });
    const capInst = new THREE.InstancedMesh(capGeo, capMat, walls.length);
    capInst.castShadow = true;

    walls.forEach(([r, c], idx) => {
      const wx = offsetX + (c + 0.5 - cols / 2) * cellSize;
      const wz = (r + 0.5 - rows / 2) * cellSize;
      _dummy.position.set(wx, wallHeight / 2, wz);
      _dummy.scale.set(1, 1, 1);
      _dummy.rotation.set(0, 0, 0);
      _dummy.updateMatrix();
      bodyInst.setMatrixAt(idx, _dummy.matrix);

      _dummy.position.set(wx, wallHeight + 0.045, wz);
      _dummy.updateMatrix();
      capInst.setMatrixAt(idx, _dummy.matrix);
    });
    bodyInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    g.add(bodyInst, capInst);
  }

  if (unknowns.length > 0) {
    const fogGeo = new THREE.BoxGeometry(cellSize * 0.94, 0.26, cellSize * 0.94);
    const fogMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.65 });
    const fogInst = new THREE.InstancedMesh(fogGeo, fogMat, unknowns.length);
    unknowns.forEach(([r, c], idx) => {
      const wx = offsetX + (c + 0.5 - cols / 2) * cellSize;
      const wz = (r + 0.5 - rows / 2) * cellSize;
      _dummy.position.set(wx, 0.13, wz);
      _dummy.scale.set(1, 1, 1);
      _dummy.rotation.set(0, 0, 0);
      _dummy.updateMatrix();
      fogInst.setMatrixAt(idx, _dummy.matrix);
    });
    fogInst.instanceMatrix.needsUpdate = true;
    g.add(fogInst);
  }
  return g;
}

function createPathTube(points3D, colorHex, radius = 0.09) {
  if (!points3D || points3D.length < 2) return null;
  const curve = new THREE.CatmullRomCurve3(points3D);
  const geo = new THREE.TubeGeometry(curve, Math.max(24, points3D.length * 4), radius, 10, false);
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.32,
    roughness: 0.25
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

function disposeObject3D(obj) {
  obj.traverse(ch => {
    if (ch.geometry) ch.geometry.dispose();
    if (ch.material) {
      if (Array.isArray(ch.material)) ch.material.forEach(m => m.dispose());
      else ch.material.dispose();
    }
  });
}

// 截取从当前角色实时坐标出发的“剩余未走完路径”数组（供 DynamicPathRibbon 实时缩短！）
function buildRemainingWorldPts(curWX, curWZ, path, curFloatIdx, toWX, toWZ) {
  if (!path || path.length < 2) return [];
  const nextStart = Math.floor(curFloatIdx) + 1;
  if (nextStart >= path.length) return [];
  const out = [{ x: curWX, z: curWZ }];
  for (let i = nextStart; i < path.length; i++) {
    out.push({ x: toWX(path[i].x), z: toWZ(path[i].y) });
  }
  return out;
}

// ==================== 主 3D 游乐场引擎 ====================
export class NavWorld3D {
  constructor(containerEl, hudCanvasEl, modelRegistry, audioBank, callbacks = {}) {
    this.container = containerEl;
    this.hudCanvas = hudCanvasEl;
    this.hudCtx = hudCanvasEl.getContext("2d");
    this.registry = modelRegistry;
    this.audio = audioBank;
    this.callbacks = callbacks;

    this.mode = "tf";
    this.time = 0;
    this.shakeAmp = 0;
    this.hudBannerText = "";
    this.hudMetrics = [];
    this.cmdVelDisplay = null;

    this.camTargetPos = new THREE.Vector3(0, 16.0, 13.6);
    this.camTargetLook = new THREE.Vector3(0, 0, 0.4);
    this.camLerpActive = false;

    this.initThree();
    this.buildPastelEnvironment();
    this.particles = new ParticleSystem3D(this.scene);

    this.modeGroup = new THREE.Group();
    this.scene.add(this.modeGroup);

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.floorHitPlane = null;
    this.bindPointerEvents();

    this.sim = null;
    this.activeActors = [];
    this.sfxTimers = [];
    this.autoDemoTimer = null;
    this.autoDemoRunning = false;
    this.dualMapOpen = true;
    this.navMapRenderer = null;
    this.navMapHudCanvas = null;
    this.navMapHudWrap = null;
    this.globalEvoRecords = {};
    this.globalLastSinglePath = null;

    this.switchMode("tf");
    this.animate();
  }

  initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef6ff);
    this.scene.fog = new THREE.Fog(0xeef6ff, 34, 78);

    const w = this.container.clientWidth || 900;
    const h = this.container.clientHeight || 650;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 180);
    this.camera.position.set(0, 16.0, 13.6);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 42;
    this.controls.addEventListener("start", () => { this.camLerpActive = false; });

    this.hemiLight = new THREE.HemisphereLight(0xf2f9ff, 0xdff2e1, 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfffaf0, 1.24);
    this.sunLight.position.set(12, 24, 14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 68;
    const d = 24;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    this.fillLight = new THREE.DirectionalLight(0xcfe8ff, 0.48);
    this.fillLight.position.set(-14, 10, -10);
    this.scene.add(this.fillLight);

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  resize() {
    const w = this.container.clientWidth || 900;
    const h = this.container.clientHeight || 650;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.hudCanvas.width = w;
    this.hudCanvas.height = h;
  }

  buildPastelEnvironment() {
    this.env = new PastelPlaygroundEnv(this.scene, {
      hemi: this.hemiLight,
      sun: this.sunLight,
      fill: this.fillLight
    });
  }

  setCameraPreset(pos, look) {
    this.camTargetPos.set(pos[0], pos[1], pos[2]);
    this.camTargetLook.set(look[0], look[1], look[2]);
    this.camLerpActive = true;
  }

  setNavMapRenderer(renderer, hudCanvas = null, hudWrap = null) {
    this.navMapRenderer = renderer;
    this.navMapHudCanvas = hudCanvas;
    this.navMapHudWrap = hudWrap;
  }

  setDualMapOpen(v) {
    this.dualMapOpen = !!v;
    this.resize();
    this.resetCamera(true);
    if (this.mode === "bt_recovery" && this.rebuildBtVisualMeshes) this.rebuildBtVisualMeshes();
    if (this.mode === "tf" && this.syncTfVisuals) this.syncTfVisuals(0, false);
    if (this.mode === "slam" && this.syncSlamVisuals) this.syncSlamVisuals(0, false);
  }

  resetCamera(snap = false) {
    const w = this.container.clientWidth || 640;
    const h = this.container.clientHeight || 800;
    const aspect = w / Math.max(1, h);
    // 窄屏/开启双地图分屏时自动拉远焦距，保证整个 3D 场地四边完整留白入镜、绝不被裁切！
    const fit = aspect < 1.22 ? Math.min(1.68, 1.30 / Math.max(0.55, aspect)) : 1.0;
    let pos = [0, 16.0 * fit, 13.6 * fit];
    let look = [0, 0, 0.4];
    if (this.mode === "global" && this.sim && this.sim.boards && this.sim.boards.length > 1) {
      pos = [0, 24.5 * fit, 18.2 * fit];
      look = [0, 0, 0.2];
    } else if (this.mode === "local") {
      pos = [0, 14.8 * fit, 14.2 * fit];
      look = [0, 0, 0.4];
    }
    this.setCameraPreset(pos, look);
    if (snap) {
      this.camera.position.set(pos[0], pos[1], pos[2]);
      this.controls.target.set(look[0], look[1], look[2]);
      this.camLerpActive = false;
      this.controls.update();
    }
  }

  shake(amp = 0.45) {
    this.shakeAmp = Math.max(this.shakeAmp, amp);
  }

  setBanner(text) {
    this.hudBannerText = text;
    if (this.callbacks.onBanner) this.callbacks.onBanner(text);
  }

  unlockGoal(idx) {
    if (this.callbacks.onGoalUnlock) this.callbacks.onGoalUnlock(this.mode, idx);
  }

  registerActor(actor) {
    this.activeActors.push(actor);
    return actor;
  }

  // 返回当前场景的主角角色名，确保任何全局触发都使用场上真正主角的专属语音包！
  getLeadRole() {
    if (this.mode === "global" && this.sim && this.sim.boards && this.sim.boards.length) {
      return this.sim.boards[this.sim.boards.length - 1].role || "mambo";
    }
    if (this.mode === "slam" && this.sim && this.sim.subMode === "amcl") {
      return "teio";
    }
    return "mambo";
  }

  scheduleSfx(delayMs, fn) {
    const id = setTimeout(() => {
      this.sfxTimers = this.sfxTimers.filter(t => t !== id);
      fn();
    }, delayMs);
    this.sfxTimers.push(id);
    return id;
  }

  clearSfxTimers() {
    this.sfxTimers.forEach(id => clearTimeout(id));
    this.sfxTimers = [];
  }

  stopAutoDemo(notify = true) {
    const wasRunning = this.autoDemoRunning;
    this.autoDemoRunning = false;
    this.autoDemoRunId = (this.autoDemoRunId || 0) + 1;
    if (this.autoDemoTimer) {
      this.autoDemoTimer.forEach(id => clearTimeout(id));
      this.autoDemoTimer = null;
    }
    if (notify && wasRunning && this.callbacks && this.callbacks.onStateUpdate) {
      this.callbacks.onStateUpdate(this.getModeSummary());
    }
  }

  clearSceneObjects() {
    this.clearSfxTimers();
    this.particles.clear();
    for (const actor of this.activeActors) {
      try { actor.dispose(); } catch (_) {}
    }
    this.activeActors = [];
    while (this.modeGroup.children.length > 0) {
      const ch = this.modeGroup.children[0];
      this.modeGroup.remove(ch);
      if (!ch.userData || !ch.userData.isActorRoot) {
        disposeObject3D(ch);
      }
    }
    this.floorHitPlane = null;
    this.cmdVelDisplay = null;
  }

  clearModeGroup() {
    this.stopAutoDemo(false);
    this.audio.stopAll();
    this.clearSceneObjects();
  }

  addStagePlatform(width, depth, centerX = 0, centerZ = 0, gridCols = 0, gridRows = 0) {
    const plat = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.9, 0.28, depth + 0.9),
      new THREE.MeshStandardMaterial({ color: 0xfffaf7, roughness: 0.75 })
    );
    plat.position.set(centerX, -0.14, centerZ);
    plat.receiveShadow = true;
    plat.castShadow = true;
    this.modeGroup.add(plat);

    if (gridCols > 0 && gridRows > 0) {
      const pts = [];
      const cw = width / gridCols;
      const ch = depth / gridRows;
      for (let c = 0; c <= gridCols; c++) {
        const x = centerX - width / 2 + c * cw;
        pts.push(new THREE.Vector3(x, 0.012, centerZ - depth / 2), new THREE.Vector3(x, 0.012, centerZ + depth / 2));
      }
      for (let r = 0; r <= gridRows; r++) {
        const z = centerZ - depth / 2 + r * ch;
        pts.push(new THREE.Vector3(centerX - width / 2, 0.012, z), new THREE.Vector3(centerX + width / 2, 0.012, z));
      }
      const gridLines = new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xe8d5d0, transparent: true, opacity: 0.75 })
      );
      this.modeGroup.add(gridLines);
    }

    const dotGeo = new THREE.CylinderGeometry(0.10, 0.10, 0.045, 14);
    const dotMat = new THREE.MeshStandardMaterial({ color: 0xf4a5ba, roughness: 0.4 });
    const countX = Math.floor(width / 1.15);
    const dots = new THREE.InstancedMesh(dotGeo, dotMat, (countX + 1) * 2);
    let di = 0;
    for (let i = 0; i <= countX; i++) {
      const x = centerX - width / 2 + (i / countX) * width;
      [-depth / 2 - 0.28, depth / 2 + 0.28].forEach(z => {
        _dummy.position.set(x, 0.02, centerZ + z);
        _dummy.scale.set(1, 1, 1);
        _dummy.rotation.set(0, 0, 0);
        _dummy.updateMatrix();
        dots.setMatrixAt(di++, _dummy.matrix);
      });
    }
    dots.instanceMatrix.needsUpdate = true;
    this.modeGroup.add(dots);

    const hit = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.rotation.x = -Math.PI / 2;
    hit.position.set(centerX, 0.02, centerZ);
    this.modeGroup.add(hit);
    return hit;
  }

  switchMode(mode) {
    this.mode = mode;
    if (this.env) this.env.setChapterTheme(mode);
    this.clearModeGroup();
    if (mode === "tf") this.initTfMode();
    else if (mode === "slam") this.initSlamMode("slam");
    else if (mode === "costmap") this.initCostmapMode();
    else if (mode === "inflation") this.initInflationMode();
    else if (mode === "global") this.initGlobalMode();
    else if (mode === "local") this.initLocalMode();
    else if (mode === "bt_recovery") this.initBtRecoveryMode("ghost");
    this.resetCamera();
    if (this.callbacks.onStateUpdate) this.callbacks.onStateUpdate(this.getModeSummary());
  }

  // =========================================================================
  // 模式 1：真·多层代价地图 Costmap (24×15 = 360格 + 三层独立叠加 + 216点真实平面激光点云 + 动态缩短路径)
  // =========================================================================
  initCostmapMode() {
    this.clearSceneObjects();
    const COLS = 24, ROWS = 15, CELL = 0.72;
    const W = COLS * CELL, H = ROWS * CELL;
    const staticGrid = createGrid(ROWS, COLS, COST_FREE);
    const dangerGrid = createGrid(ROWS, COLS, COST_FREE);

    // Layer 1: 静态墙（硬障碍 254），与两侧动态巡逻通道留足 >= 1.5 格净空，彻底杜绝角色贴墙穿模！
    const rectFill = (g, r1, r2, c1, c2, val) => {
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) g[r][c] = val;
    };
    rectFill(staticGrid, 1, 4, 5, 6, COST_LETHAL);
    rectFill(staticGrid, 11, 14, 11, 12, COST_LETHAL);
    rectFill(staticGrid, 1, 4, 18, 19, COST_LETHAL);
    rectFill(staticGrid, 11, 14, 19, 20, COST_LETHAL);
    // 右上角未知迷雾区 (-1)
    rectFill(staticGrid, 0, 2, 21, 23, COST_UNKNOWN);

    // Layer 2: 高代价危险/减速带区域（Cost = 155：非致命能走，但很贵！堵在直通中路捷径上，让规划器宁绕不踩！）
    rectFill(dangerGrid, 5, 9, 10, 14, COST_DANGER_ZONE);

    this.floorHitPlane = this.addStagePlatform(W, H, 0, 0, COLS, ROWS);

    const wallContainer = new THREE.Group();
    const numGroup = new THREE.Group();
    this.modeGroup.add(wallContainer, numGroup);

    // 360 格连续代价热力地板 InstancedMesh（0=隐藏 | 1~100=淡青蓝近墙代价 | 155=橙黄高代价危险区 | 254=炽红动态障碍）
    const costGeo = new THREE.BoxGeometry(CELL * 0.94, 1.0, CELL * 0.94);
    const costMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.76,
      roughness: 0.45
    });
    const costInst = new THREE.InstancedMesh(costGeo, costMat, ROWS * COLS);
    this.modeGroup.add(costInst);

    // 真实 2D 平面数字固态激光雷达 288 点点云（有限量程 8.4 格：只有进入雷达圈且没被墙遮挡时才会实时发现并标红障碍物！）
    const lidarRangeCells = 8.4;
    const lidarCloud = new LidarPointCloud3D(288, {
      rangeRings: [lidarRangeCells * CELL * 0.5, lidarRangeCells * CELL],
      fanOpacity: 0.14,
      dotRadius: 0.088
    });
    this.modeGroup.add(lidarCloud.group);

    // 实时随诗歌剧缩短的规划路径带！
    const pathRibbon = new DynamicPathRibbon(0x10b981, { halfWidth: 0.11, y: 0.18 });
    this.modeGroup.add(pathRibbon.mesh);

    const startCell = { r: 7, c: 2 };
    const goalCell = { r: 7, c: 21 };
    const goalFlag = createGoalFlag();
    goalFlag.position.set((goalCell.c + 0.5 - COLS / 2) * CELL, 0, (goalCell.r + 0.5 - ROWS / 2) * CELL);
    this.modeGroup.add(goalFlag);

    const mambo = this.registerActor(new Actor3D("mambo", this.registry, { roleTag: "诗歌剧 · 本车", showLidar: true, scale: 0.92 }));
    const goldship = this.registerActor(new Actor3D("goldship", this.registry, { roleTag: "黄金船 · 动态障碍", scale: 0.92, collisionRadius: 0.56 }));
    const teio = this.registerActor(new Actor3D("teio", this.registry, { roleTag: "东海帝王 · 路人", scale: 0.92, collisionRadius: 0.54 }));
    mambo.group.userData.isActorRoot = true;
    goldship.group.userData.isActorRoot = true;
    teio.group.userData.isActorRoot = true;
    this.modeGroup.add(mambo.group, goldship.group, teio.group);

    this.sim = {
      COLS, ROWS, CELL, lidarRangeCells, staticGrid, dangerGrid, masterGrid: null,
      startCell, goalCell,
      wallContainer, costInst, lidarCloud, pathRibbon, numGroup,
      mambo, goldship, teio,
      showNumbers: true,
      lidarEnabled: true,
      enableStaticLayer: true,
      enableDangerLayer: true,
      enableDynamicLayer: true,
      brushMode: "danger", // wall(254) | danger(155) | erase(0)
      carX: 2.5, carY: 7.5, carYaw: 0,
      carRunMode: "idle", // idle | crashDemo | safeDemo
      safePath: [],
      safeIdx: 0,
      crashed: false,
      warnedOnce: false,
      brakingNow: false,
      // 黄金船初始藏在左上方粉色墙后（处于雷达遮挡盲区），东海帝王初始在 8.4 格雷达视距之外！走到眼前才瞬间发现标红！
      dynAgents: [
        { actor: goldship, name: "黄金船", x: 8.5, y: 2.4, vx: 0, vy: 2.3, minY: 1.8, maxY: 13.0, radius: 0.72, pauseTimer: 0 },
        { actor: teio, name: "东海帝王", x: 16.5, y: 11.8, vx: 0, vy: -1.9, minY: 2.0, maxY: 13.0, radius: 0.68, pauseTimer: 0 }
      ],
      dynamicHits: new Set(),
      detectedDynCount: 0,
      scanPointCount: 0,
      activeRedCells: 0,
      pathTotalCost: 0
    };

    this.rebuildCostmapStaticVisuals();
    this.planCostmapPath(true);
    this.syncCostmapVisuals(0, true);
    this.setBanner("真·多层代价地图：只有走进 8.4 格数字雷达视距且不被墙遮挡，障碍物才会被瞬间发现并标红 254！");
  }

  rebuildCostmapStaticVisuals() {
    const s = this.sim;
    while (s.wallContainer.children.length > 0) {
      const ch = s.wallContainer.children[0];
      s.wallContainer.remove(ch);
      disposeObject3D(ch);
    }
    if (s.enableStaticLayer) {
      s.wallContainer.add(buildWallInstancedGroup(s.staticGrid, s.CELL, 0, 0.64, 0xf27c9a));
    }

    // 静态标注：墙 254、未知 -1、橙色高代价区 155（隔格清晰显示不拥挤）
    while (s.numGroup.children.length > 0) {
      const ch = s.numGroup.children[0];
      s.numGroup.remove(ch);
      if (ch.material) ch.material.dispose();
    }
    for (let r = 0; r < s.ROWS; r++) {
      for (let c = 0; c < s.COLS; c++) {
        const wx = (c + 0.5 - s.COLS / 2) * s.CELL;
        const wz = (r + 0.5 - s.ROWS / 2) * s.CELL;
        if (s.enableStaticLayer && s.staticGrid[r][c] === COST_LETHAL) {
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: getNumberTexture("254", "#ec7492", "#ffffff"), transparent: true }));
          sp.scale.set(0.35, 0.35, 1);
          sp.position.set(wx, 0.84, wz);
          s.numGroup.add(sp);
        } else if (s.enableStaticLayer && s.staticGrid[r][c] === COST_UNKNOWN) {
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: getNumberTexture("-1", "#94a3b8", "#ffffff"), transparent: true }));
          sp.scale.set(0.35, 0.35, 1);
          sp.position.set(wx, 0.42, wz);
          s.numGroup.add(sp);
        } else if (s.enableDangerLayer && s.dangerGrid[r][c] > 0) {
          if ((r + c) % 2 === 0) {
            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: getNumberTexture(String(s.dangerGrid[r][c]), "#f59e0b", "#ffffff"), transparent: true }));
            sp.scale.set(0.32, 0.32, 1);
            sp.position.set(wx, 0.10, wz);
            s.numGroup.add(sp);
          }
        } else if ((r + c) % 3 === 0) {
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: getNumberTexture("0", "rgba(255,255,255,0.65)", "#a69295"), transparent: true, opacity: 0.65 }));
          sp.scale.set(0.28, 0.28, 1);
          sp.position.set(wx, 0.08, wz);
          s.numGroup.add(sp);
        }
      }
    }
  }

  planCostmapPath(keepCarAtStart = false) {
    const s = this.sim;
    if (keepCarAtStart) {
      s.carX = s.startCell.c + 0.5;
      s.carY = s.startCell.r + 0.5;
    }
    const master = composeLayeredCostmap(s.staticGrid, s.dangerGrid, new Set(), {
      enableStatic: s.enableStaticLayer,
      enableDanger: s.enableDangerLayer,
      enableDynamic: false,
      enableSoftBuffer: true
    });
    const start = {
      r: Math.max(0, Math.min(s.ROWS - 1, Math.floor(s.carY))),
      c: Math.max(0, Math.min(s.COLS - 1, Math.floor(s.carX)))
    };
    const planner = new StepPlanner(master, start, s.goalCell, { algo: "astar", useCost: true, costWeight: 1.45 });
    planner.solveAll();

    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    if (planner.found) {
      const smoothed = smoothPath(planner.path, 2);
      // 平滑后校验离墙净空：若圆角平滑轻微内切靠近硬墙，自动沿离墙法向推回安全距离，杜绝角色擦墙穿模！
      if (s.enableStaticLayer) {
        for (let i = 1; i < smoothed.length - 1; i++) {
          const p = smoothed[i];
          if (minDistanceToWalls(p.x, p.y, s.staticGrid) < 0.85) {
            let pushX = 0, pushY = 0;
            const cr = Math.floor(p.y), cc = Math.floor(p.x);
            for (let dr = -2; dr <= 2; dr++) {
              for (let dc = -2; dc <= 2; dc++) {
                const rr = cr + dr, ccc = cc + dc;
                if (rr >= 0 && rr < s.ROWS && ccc >= 0 && ccc < s.COLS && s.staticGrid[rr][ccc] === COST_LETHAL) {
                  const dx = p.x - (ccc + 0.5), dy = p.y - (rr + 0.5);
                  const d = Math.hypot(dx, dy);
                  if (d > 1e-4 && d < 1.6) {
                    const w = (1.6 - d) / d;
                    pushX += dx * w;
                    pushY += dy * w;
                  }
                }
              }
            }
            const plen = Math.hypot(pushX, pushY);
            if (plen > 1e-4) {
              const need = 0.88 - minDistanceToWalls(p.x, p.y, s.staticGrid);
              p.x = Math.max(0.6, Math.min(s.COLS - 0.6, p.x + (pushX / plen) * need));
              p.y = Math.max(0.6, Math.min(s.ROWS - 0.6, p.y + (pushY / plen) * need));
            }
          }
        }
      }
      s.safePath = smoothed;
      s.safeIdx = 0;
      s.pathTotalCost = planner.totalPathCost;
      s.pathRibbon.setColor(s.enableDangerLayer ? 0x10b981 : 0xf59e0b);
      s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.carX), toWZ(s.carY), s.safePath, 0, toWX, toWZ));
      s.mambo.setStuck(false);
    } else {
      s.safePath = [];
      s.pathRibbon.clear();
      s.carRunMode = "idle";
      s.mambo.setStuck(true, "⛔ 硬墙把路封死了！");
      this.audio.playSfxThenVoice("error", "mambo", "alert", {
        sfxVolume: 0.56,
        sfxMaxDuration: 1.0,
        voiceDelayMs: 180,
        voiceMaxDuration: 2.0,
        priority: 4
      });
    }
  }

  startCostmapCrashDemo() {
    const s = this.sim;
    if (!s || this.mode !== "costmap") return;
    s.carX = 2.5;
    s.carY = 7.5;
    s.carYaw = 0;
    s.crashed = false;
    s.enableStaticLayer = true;
    s.enableDangerLayer = false;
    s.enableDynamicLayer = false;
    s.lidarEnabled = false;
    s.mambo.setStuck(false);
    s.mambo.setExpression("normal");
    if (s.dynAgents[0]) {
      s.dynAgents[0].x = 8.5;
      s.dynAgents[0].y = 4.0;
      s.dynAgents[0].vy = 2.9;
      s.dynAgents[0].pauseTimer = 0;
    }
    this.rebuildCostmapStaticVisuals();
    this.planCostmapPath(true);
    s.carRunMode = "crashDemo";
    this.setBanner("只看黑白静态图（关闭高代价区 & 雷达动态层）：盲冲中路捷径，直接撞飞黄金船！");
    this.audio.playRoleVoice("mambo", "start", { priority: 3 });
  }

  startCostmapSafeDemo() {
    const s = this.sim;
    if (!s || this.mode !== "costmap") return;
    s.carX = 2.5;
    s.carY = 7.5;
    s.carYaw = 0;
    s.crashed = false;
    s.warnedOnce = false;
    s.enableStaticLayer = true;
    s.enableDangerLayer = true;
    s.enableDynamicLayer = true;
    s.lidarEnabled = true;
    s.mambo.setStuck(false);
    s.mambo.setExpression("normal");
    if (s.dynAgents[0]) {
      s.dynAgents[0].x = 8.5;
      s.dynAgents[0].y = 2.4;
      s.dynAgents[0].vy = 2.4;
      s.dynAgents[0].pauseTimer = 0;
    }
    if (s.dynAgents[1]) {
      s.dynAgents[1].x = 16.5;
      s.dynAgents[1].y = 11.8;
      s.dynAgents[1].vy = -1.9;
      s.dynAgents[1].pauseTimer = 0;
    }
    this.rebuildCostmapStaticVisuals();
    this.planCostmapPath(true);
    s.carRunMode = "safeDemo";
    this.setBanner("开启三层代价地图 + 8.4格数字雷达：墙后/圈外显示「未探测」，一走出盲区瞬间打红点标红 254！");
    this.audio.playRoleVoice("mambo", "start", { priority: 3 });
  }

  addExtraCostmapGoldship() {
    const s = this.sim;
    if (!s || this.mode !== "costmap") return;
    const idx = s.dynAgents.length + 1;
    const a = this.registerActor(new Actor3D("goldship", this.registry, { roleTag: `黄金船 #${idx}`, scale: 0.92, collisionRadius: 0.56 }));
    a.group.userData.isActorRoot = true;
    this.modeGroup.add(a.group);
    const lanes = [8.5, 16.5, 4.0, 21.2];
    const x = lanes[(idx - 1) % lanes.length];
    let y = 2.6 + Math.random() * 9.2;
    for (let tries = 0; tries < 24; tries++) {
      const cy = 2.2 + Math.random() * 10.2;
      const farFromOthers = s.dynAgents.every(o => Math.hypot(x - o.x, cy - o.y) >= 1.8);
      if (minDistanceToWalls(x, cy, s.staticGrid) >= 1.15 && Math.hypot(x - s.carX, cy - s.carY) >= 2.2 && farFromOthers) {
        y = cy;
        break;
      }
    }
    s.dynAgents.push({
      actor: a,
      name: `黄金船 #${idx}`,
      x,
      y,
      vx: 0,
      vy: (Math.random() > 0.5 ? 1 : -1) * (1.8 + Math.random() * 0.9),
      minY: 1.8, maxY: 13.0, radius: 0.72, pauseTimer: 0
    });
    this.audio.playRoleVoice("goldship", "curious", { priority: 2 });
  }

  syncCostmapVisuals(dt, snapYaw = false) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    // 288 束全帧同步有限量程（8.4 格）2D 平面数字固态激光雷达点云扫描 + 视距发现与遮挡清除！
    s.dynamicHits = new Set();
    let detectedSet = new Set();
    s.lidarCloud.setVisible(s.lidarEnabled);
    if (s.lidarEnabled) {
      const scanStatic = s.enableStaticLayer ? s.staticGrid : createGrid(s.ROWS, s.COLS, COST_FREE);
      const { points, dynamicHits, detectedEntities } = scanLidarPointCloud(s.carX, s.carY, scanStatic, s.dynAgents, {
        rayCount: 288,
        maxRange: s.lidarRangeCells,
        frameTick: Math.floor(this.time * 15)
      });
      if (s.enableDynamicLayer) {
        s.dynamicHits = dynamicHits;
        detectedSet = detectedEntities;
      }
      s.scanPointCount = points.filter(p => p.hitType !== "range").length;
      s.lidarCloud.update(dt, toWX(s.carX), toWZ(s.carY), points, toWX, toWZ, s.enableDynamicLayer);
    } else {
      s.scanPointCount = 0;
    }
    s.detectedDynCount = detectedSet.size;

    // 实时切换每个动态障碍的“未探测/盲区遮挡” vs “📡 雷达刚发现(254)”视觉状态！
    s.dynAgents.forEach(a => {
      const seen = detectedSet.has(a);
      const justFound = a.actor.setRadarDetected(seen, {
        seenTag: `📡 ${a.name} · 发现(254)`,
        unseenTag: `❓ ${a.name} · 未探测`,
        calloutOnDiscover: "📡 雷达发现! 标红254!"
      });
      if (justFound && !snapYaw && s.carRunMode !== "idle") {
        // 雷达发现动态障碍使用纯净雷达声呐滴声，绝不与角色台词时间冲突！
        this.audio.playSfx("radar_ping", { volume: 0.48, cooldownMs: 750, maxDuration: 0.8 });
      }
    });

    // 合成当前帧 Master Costmap 并绘制 360 格连续热力图！
    s.masterGrid = composeLayeredCostmap(s.staticGrid, s.dangerGrid, s.dynamicHits, {
      enableStatic: s.enableStaticLayer,
      enableDanger: s.enableDangerLayer,
      enableDynamic: s.enableDynamicLayer,
      enableSoftBuffer: true
    });

    let dynRedCount = 0;
    let idx = 0;
    for (let r = 0; r < s.ROWS; r++) {
      for (let c = 0; c < s.COLS; c++) {
        const v = s.masterGrid[r][c];
        const isStaticWall = s.enableStaticLayer && s.staticGrid[r][c] === COST_LETHAL;
        const isDyn = s.enableDynamicLayer && s.dynamicHits.has(`${r},${c}`) && !isStaticWall;
        const wx = toWX(c + 0.5);
        const wz = toWZ(r + 0.5);

        if (isDyn) {
          dynRedCount++;
          // 贴地薄层热力贴片（高度仅 0.052m），绝不吞没角色双脚/小腿造成穿模！
          const h = 0.052;
          _dummy.position.set(wx, h / 2, wz);
          _dummy.scale.set(1, h, 1);
          _dummy.rotation.set(0, 0, 0);
          _dummy.updateMatrix();
          s.costInst.setMatrixAt(idx, _dummy.matrix);
          _tmpColor.setHex(0xf43f5e); // 雷达实时 Marking 动态障碍 254
          s.costInst.setColorAt(idx, _tmpColor);
        } else if (!isStaticWall && v > 0 && v < COST_LETHAL) {
          const isDanger = s.enableDangerLayer && s.dangerGrid[r][c] >= 120;
          const h = isDanger ? 0.042 : 0.028;
          _dummy.position.set(wx, h / 2, wz);
          _dummy.scale.set(1, h, 1);
          _dummy.rotation.set(0, 0, 0);
          _dummy.updateMatrix();
          s.costInst.setMatrixAt(idx, _dummy.matrix);
          if (isDanger) {
            _tmpColor.setHex(0xfbbf24); // 高代价危险/减速带区 (Cost=155 暖橙黄！)
          } else {
            // 近墙温和缓冲代价（淡天蓝→浅紫）
            const t = Math.min(1, v / 120);
            _tmpColor.setHSL(0.56 + t * 0.12, 0.72, 0.85 - t * 0.14);
          }
          s.costInst.setColorAt(idx, _tmpColor);
        } else {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.set(0.001, 0.001, 0.001);
          _dummy.updateMatrix();
          s.costInst.setMatrixAt(idx, _dummy.matrix);
        }
        idx++;
      }
    }
    s.costInst.instanceMatrix.needsUpdate = true;
    if (s.costInst.instanceColor) s.costInst.instanceColor.needsUpdate = true;

    s.activeRedCells = dynRedCount;
    s.numGroup.visible = s.showNumbers;

    const moving = s.carRunMode !== "idle" && !s.crashed && !s.brakingNow;
    s.mambo.setPose(toWX(s.carX), toWZ(s.carY), Math.PI / 2 - s.carYaw, moving ? 2.8 : 0, snapYaw);
    s.mambo.update(dt);
    s.dynAgents.forEach(a => {
      const yaw = a.vy >= 0 ? 0 : Math.PI;
      const spd = (a.pauseTimer && a.pauseTimer > 0) ? 0 : Math.abs(a.vy);
      a.actor.setPose(toWX(a.x), toWZ(a.y), yaw, spd, snapYaw);
      a.actor.update(dt);
    });
  }

  updateCostmap(dt) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    s.brakingNow = false;

    s.dynAgents.forEach(a => {
      if (a.pauseTimer && a.pauseTimer > 0) {
        a.pauseTimer = Math.max(0, a.pauseTimer - dt);
        return;
      }
      const nextY = a.y + a.vy * dt;
      const wallTooClose = s.enableStaticLayer && minDistanceToWalls(a.x, nextY, s.staticGrid) < 0.85;
      // 非撞车演示时，巡逻角色与诗歌剧保持物理防重叠间距，绝不互相穿模！
      const hitsMambo = s.carRunMode !== "crashDemo" && Math.hypot(a.x - s.carX, nextY - s.carY) < 1.58 &&
        Math.hypot(a.x - s.carX, nextY - s.carY) < Math.hypot(a.x - s.carX, a.y - s.carY);
      if (nextY > a.maxY || nextY < a.minY || wallTooClose || hitsMambo) {
        a.vy = -a.vy;
      } else {
        a.y = nextY;
      }
    });

    if (s.carRunMode === "crashDemo" && !s.crashed) {
      s.carX += 5.0 * dt;
      // 精准查找前方未经过的路径点，随移动实时缩短路径线！
      let nextIdx = s.safePath.length - 1;
      for (let i = 0; i < s.safePath.length; i++) {
        if (s.safePath[i].x > s.carX + 0.15) {
          nextIdx = i;
          break;
        }
      }
      const remPts = [{ x: toWX(s.carX), z: toWZ(s.carY) }];
      for (let i = nextIdx; i < s.safePath.length; i++) {
        remPts.push({ x: toWX(s.safePath[i].x), z: toWZ(s.safePath[i].y) });
      }
      s.pathRibbon.updatePoints(remPts);
      const gs = s.dynAgents[0];
      if (Math.hypot(s.carX - gs.x, s.carY - gs.y) < 1.42 || s.carX >= 7.15) {
        s.crashed = true;
        // 物理碰弹回退并让黄金船定格摆飞踢动作，绝不互相穿模重叠！
        s.carX = Math.min(s.carX, gs.x - 1.38);
        gs.pauseTimer = 1.9;
        this.shake(0.55);
        s.mambo.triggerBonk("💥 看不见阿船！曼波！", { offsetX: -0.78 });
        gs.actor.say("🚀 阿船飞踢！", "#ef5b6c", 2.0, { offsetX: 0.78, offsetY: 0.26 });
        this.particles.burst(toWX(s.carX + 0.55), 0.8, toWZ(s.carY), { count: 28 });
        // 黄金船飞踢场面只放黄金船专属语音（不与诗歌剧语音重叠）
        this.audio.playSfxThenVoice("bonk", "goldship", "taunt", {
          sfxVolume: 0.78,
          voiceDelayMs: 110,
          voiceMaxDuration: 1.9,
          priority: 4
        });
        this.unlockGoal(0);
      }
    } else if (s.carRunMode === "safeDemo" && !s.crashed && s.safePath.length > 1) {
      const lookX = s.carX + Math.cos(s.carYaw) * 1.7;
      const lookY = s.carY + Math.sin(s.carYaw) * 1.7;
      let blockedByDyn = false;
      for (const a of s.dynAgents) {
        const dFront = Math.hypot(lookX - a.x, lookY - a.y);
        const dDirect = Math.hypot(s.carX - a.x, s.carY - a.y);
        const laneConflict = Math.abs(lookX - a.x) < 1.25 && Math.abs(lookY - a.y) < 2.25;
        if (s.enableDynamicLayer && s.lidarEnabled && (dFront < 2.3 || dDirect < 1.95 || laneConflict)) {
          blockedByDyn = true;
          break;
        }
        if ((!s.enableDynamicLayer || !s.lidarEnabled) && dDirect < 1.42) {
          s.crashed = true;
          s.carRunMode = "idle";
          a.pauseTimer = 1.6;
          this.shake(0.55);
          s.mambo.triggerBonk("💥 关了雷达动态层撞人啦！");
          this.audio.playSfxThenVoice("bonk", "mambo", "bonk", {
            sfxVolume: 0.78,
            voiceDelayMs: 120,
            voiceMaxDuration: 1.8,
            priority: 4
          });
          break;
        }
      }

      if (blockedByDyn) {
        s.brakingNow = true;
        if (!s.warnedOnce) {
          s.warnedOnce = true;
          s.mambo.say("🛑 激光点云标红 254！礼让！", "#4ec49a", 1.8);
          this.audio.playRoleVoice("mambo", "alert", { priority: 2, interrupt: false, cooldownMs: 1200 });
          this.unlockGoal(1);
        }
      } else if (!s.crashed) {
        // 如果真的踩进高代价区 (Cost >= 120)，车速还会明显变慢体现“高代价减速区”真实语义！
        const cr = Math.max(0, Math.min(s.ROWS - 1, Math.floor(s.carY)));
        const cc = Math.max(0, Math.min(s.COLS - 1, Math.floor(s.carX)));
        const inDanger = s.enableDangerLayer && s.dangerGrid[cr][cc] >= 120;
        const stepSpeed = inDanger ? 4.8 : 14.5;

        s.safeIdx += dt * stepSpeed;
        const idx = Math.min(s.safePath.length - 1, Math.floor(s.safeIdx));
        const nIdx = Math.min(s.safePath.length - 1, idx + 1);
        const frac = s.safeIdx - idx;
        const p0 = s.safePath[idx], p1 = s.safePath[nIdx];
        const nx = p0.x + (p1.x - p0.x) * frac;
        const ny = p0.y + (p1.y - p0.y) * frac;
        if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0.001) {
          s.carYaw = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        }
        s.carX = nx;
        s.carY = ny;

        // 实时缩短路径丝带：走过即消失，绝不保留身后老线！
        s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.carX), toWZ(s.carY), s.safePath, s.safeIdx, toWX, toWZ));

        if (idx >= s.safePath.length - 1) {
          s.carRunMode = "idle";
          s.pathRibbon.clear();
          s.mambo.triggerHappy("✨ 避开高代价区丝滑到达！");
          this.particles.burst(toWX(s.goalCell.c + 0.5), 1.0, toWZ(s.goalCell.r + 0.5), { count: 32 });
          this.audio.playSfxThenVoice("victory", "mambo", "happy", {
            sfxVolume: 0.52,
            sfxMaxDuration: 2.1,
            voiceDelayMs: 250,
            voiceMaxDuration: 2.2,
            priority: 4
          });
        }
      }
    }

    this.syncCostmapVisuals(dt, false);
    this.hudMetrics = [
      { label: "雷达发现", val: s.lidarEnabled ? `${s.detectedDynCount}/${s.dynAgents.length} 目标 · ${s.scanPointCount}点` : "雷达已关", highlight: s.detectedDynCount > 0 },
      { label: "动态标红", val: `${s.activeRedCells} 格`, highlight: s.activeRedCells > 0 },
      { label: "路线总代价", val: s.safePath.length ? s.pathTotalCost.toFixed(1) : "无路" }
    ];
  }

  // =========================================================================
  // 模式 2：膨胀层 Inflation Layer (28×18 = 504格 + 真实几何刮墙 + 动态缩短路径)
  // =========================================================================
  initInflationMode() {
    this.clearSceneObjects();
    const COLS = 28, ROWS = 18, CELL = 0.62;
    const W = COLS * CELL, H = ROWS * CELL;
    const baseGrid = createGrid(ROWS, COLS, COST_FREE);

    for (let r = 0; r <= 5; r++) baseGrid[r][14] = COST_LETHAL;
    for (let r = 12; r <= 17; r++) baseGrid[r][14] = COST_LETHAL;
    for (let r = 10; r <= 16; r++) baseGrid[r][7] = COST_LETHAL;
    for (let c = 7; c <= 10; c++) baseGrid[10][c] = COST_LETHAL;
    for (let r = 2; r <= 4; r++) for (let c = 20; c <= 21; c++) baseGrid[r][c] = COST_LETHAL;

    this.floorHitPlane = this.addStagePlatform(W, H, 0, 0, COLS, ROWS);

    const wallContainer = new THREE.Group();
    const blockOverlayGroup = new THREE.Group();
    this.modeGroup.add(wallContainer, blockOverlayGroup);

    const hGeo = new THREE.BoxGeometry(CELL * 0.96, 1.0, CELL * 0.96);
    const hMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      roughness: 0.42
    });
    const heatInst = new THREE.InstancedMesh(hGeo, hMat, ROWS * COLS);
    this.modeGroup.add(heatInst);

    // 实时随诗歌剧移动缩短的金色路径丝带！
    const pathRibbon = new DynamicPathRibbon(0xf5b041, { halfWidth: 0.11, y: 0.24 });
    this.modeGroup.add(pathRibbon.mesh);

    const startCell = { r: 14, c: 2 };
    const goalCell = { r: 5, c: 25 };
    const goalFlag = createGoalFlag();
    goalFlag.position.set((goalCell.c + 0.5 - COLS / 2) * CELL, 0, (goalCell.r + 0.5 - ROWS / 2) * CELL);
    this.modeGroup.add(goalFlag);

    const mambo = this.registerActor(new Actor3D("mambo", this.registry, {
      roleTag: "诗歌剧 · 机器人",
      showLidar: true,
      scale: 0.92,
      collisionRadius: 0.64
    }));
    mambo.group.userData.isActorRoot = true;
    this.modeGroup.add(mambo.group);

    this.sim = {
      COLS, ROWS, CELL, baseGrid, costGrid: null,
      wallContainer, heatInst, blockOverlayGroup, pathRibbon, mambo,
      startCell, goalCell,
      physicalRadiusCells: 0.92,
      robotRadius: 1.25,
      inflationRadius: 4.2,
      costScaling: 0.85,
      path: [],
      doorBlocked: false,
      running: false,
      progress: 0
    };

    this.rebuildInflationWalls();
    this.recomputeInflation(true);
    this.setBanner("28×18 (504格) 细腻膨胀势能坡！路径会随小车移动实时缩短，拖动滑块体验刮墙与焊门！");
  }

  rebuildInflationWalls() {
    const s = this.sim;
    while (s.wallContainer.children.length > 0) {
      const ch = s.wallContainer.children[0];
      s.wallContainer.remove(ch);
      disposeObject3D(ch);
    }
    s.wallContainer.add(buildWallInstancedGroup(s.baseGrid, s.CELL, 0, 0.72, 0xa78bfa));
  }

  recomputeInflation(resetCar = false) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

    s.costGrid = computeInflationGrid(s.baseGrid, {
      robotRadius: s.robotRadius,
      inflationRadius: s.inflationRadius,
      costScaling: s.costScaling
    });

    let inscribedCount = 0;
    let bufferCount = 0;
    let idx = 0;
    for (let r = 0; r < s.ROWS; r++) {
      for (let c = 0; c < s.COLS; c++) {
        const v = s.costGrid[r][c];
        const wx = toWX(c + 0.5);
        const wz = toWZ(r + 0.5);

        if (v === COST_FREE || v === COST_LETHAL || v === COST_UNKNOWN) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.set(0.001, 0.001, 0.001);
          _dummy.updateMatrix();
          s.heatInst.setMatrixAt(idx, _dummy.matrix);
          _tmpColor.setHex(0xffffff);
          s.heatInst.setColorAt(idx, _tmpColor);
        } else if (v >= COST_INSCRIBED) {
          inscribedCount++;
          // 深紫不可进内切致命区保持清晰台阶高度 (0.24m)，与墙体 (0.72m) 形成鲜明层次！
          const h = 0.24;
          _dummy.position.set(wx, h / 2, wz);
          _dummy.scale.set(1, h, 1);
          _dummy.rotation.set(0, 0, 0);
          _dummy.updateMatrix();
          s.heatInst.setMatrixAt(idx, _dummy.matrix);
          _tmpColor.setHex(0xd946ef);
          s.heatInst.setColorAt(idx, _tmpColor);
        } else {
          bufferCount++;
          const ratio = v / 252;
          // 可通行蓝紫渐变缓坡压低在 0.024~0.11m，角色通过走廊中央时双脚清晰露在上方、绝不埋脚穿模！
          const h = 0.024 + ratio * 0.092;
          _dummy.position.set(wx, h / 2, wz);
          _dummy.scale.set(1, h, 1);
          _dummy.rotation.set(0, 0, 0);
          _dummy.updateMatrix();
          s.heatInst.setMatrixAt(idx, _dummy.matrix);
          _tmpColor.setHSL(0.55 + ratio * 0.21, 0.78, 0.80 - ratio * 0.24);
          s.heatInst.setColorAt(idx, _tmpColor);
        }
        idx++;
      }
    }
    s.heatInst.instanceMatrix.needsUpdate = true;
    if (s.heatInst.instanceColor) s.heatInst.instanceColor.needsUpdate = true;

    const planner = new StepPlanner(s.costGrid, s.startCell, s.goalCell, { algo: "astar", useCost: true });
    planner.solveAll();

    while (s.blockOverlayGroup.children.length > 0) {
      const ch = s.blockOverlayGroup.children[0];
      s.blockOverlayGroup.remove(ch);
      disposeObject3D(ch);
    }

    s.doorBlocked = !planner.found;
    if (planner.found) {
      s.path = smoothPath(planner.path, 2);
      if (resetCar) s.progress = 0;
      else s.progress = Math.min(s.progress, Math.max(0, s.path.length - 1));
      s.pathRibbon.setColor(s.inflationRadius <= 0.15 ? 0xfb7185 : 0xf5b041);
      const curPt = s.path[Math.floor(s.progress)] || s.path[0];
      s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(curPt.x), toWZ(curPt.y), s.path, s.progress, toWX, toWZ));
      s.mambo.setStuck(false);
    } else {
      s.path = [];
      s.running = false;
      s.pathRibbon.clear();
      const blockSign = new THREE.Mesh(
        new THREE.BoxGeometry(s.CELL * 1.4, 0.52, s.CELL * 6.0),
        new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.38 })
      );
      blockSign.position.set(toWX(14.5), 0.36, toWZ(9.0));
      s.blockOverlayGroup.add(blockSign);
      s.mambo.setStuck(true, "⛔ 门焊死了！NO PATH！");
      this.unlockGoal(1);
    }

    if (resetCar) {
      s.running = false;
      s.progress = 0;
      s.mambo.setPose(toWX(s.startCell.c + 0.5), toWZ(s.startCell.r + 0.5), Math.PI / 2, 0, true);
    }

    this.hudMetrics = [
      { label: "分辨率", val: `${s.COLS}×${s.ROWS} (504格)` },
      { label: "致命/缓冲格", val: `${inscribedCount} / ${bufferCount}`, highlight: true },
      { label: "窄门状态", val: s.doorBlocked ? "⛔ 已被焊死!" : "✅ 可以通行", highlight: s.doorBlocked }
    ];
  }

  startInflationRun() {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    if (s.doorBlocked) {
      this.shake(0.35);
      // 膨胀层全场唯一角色是诗歌剧，窄门焊死严格播放诗歌剧专属语音！
      this.audio.playSfxThenVoice("error", "mambo", "alert", {
        sfxVolume: 0.56,
        sfxMaxDuration: 1.0,
        voiceDelayMs: 200,
        voiceMaxDuration: 2.0,
        priority: 4
      });
      s.mambo.setStuck(true, "⛔ 膨胀太大！过不去啦！");
      this.setBanner("⛔ 报错 NO PATH！左右墙壁的深紫致命区在 6 格窄门正中合体把门焊死了！");
      return;
    }
    s.running = true;
    s.progress = 0;
    s.mambo.setStuck(false);
    s.mambo.setExpression("normal");
    if (s.path.length > 1) {
      s.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(s.path[0].x), toWZ(s.path[0].y), s.path, 0, toWX, toWZ));
    }
    this.setBanner(
      s.inflationRadius <= 0.15
        ? "⚠️ 膨胀 = 0：诗歌剧贴墙抄近道冲刺，观察真实底盘蓝圈是否刮墙！"
        : "🚗 诗歌剧出发！观察金色路线随奔跑实时缩短，丝滑居中穿过 6 格窄门！"
    );
    this.audio.playRoleVoice("mambo", "start", { priority: 3 });
  }

  updateInflation(dt) {
    const s = this.sim;
    const toWX = gx => (gx - s.COLS / 2) * s.CELL;
    const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
    if (s.running && s.path.length > 1) {
      const speed = 22.0;
      s.progress += dt * speed;
      const idx = Math.min(s.path.length - 1, Math.floor(s.progress));
      const nextIdx = Math.min(s.path.length - 1, idx + 1);
      const frac = s.progress - idx;
      const p0 = s.path[idx], p1 = s.path[nextIdx];
      const gx = p0.x + (p1.x - p0.x) * frac;
      const gy = p0.y + (p1.y - p0.y) * frac;
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 1e-4) {
        s.lastYaw = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      }
      const yaw = s.lastYaw || 0;

      const wx = toWX(gx);
      const wz = toWZ(gy);
      // 随小车前进实时缩短路径丝带，绝不留身后老线！
      s.pathRibbon.updatePoints(buildRemainingWorldPts(wx, wz, s.path, s.progress, toWX, toWZ));

      const clearance = minDistanceToWalls(gx, gy, s.baseGrid);
      if (clearance < s.physicalRadiusCells) {
        s.running = false;
        s.mambo.setPose(wx, wz, Math.PI / 2 - yaw, 0);
        this.shake(0.55);
        s.mambo.triggerBonk("💥 贴墙太近！底盘刮墙啦曼波！");
        this.particles.burst(wx, 0.7, wz, { count: 28, colors: [0xfb7185, 0xfbbf24, 0xffffff] });
        this.audio.playSfxThenVoice("bonk", "mambo", "bonk", {
          sfxVolume: 0.78,
          voiceDelayMs: 130,
          voiceMaxDuration: 1.8,
          priority: 4
        });
        this.setBanner("💥 真实物理刮墙！底盘蓝圈已经蹭进墙体了，这就是不加膨胀层的代价！");
        this.unlockGoal(0);
      } else if (idx >= s.path.length - 1) {
        s.running = false;
        s.mambo.setPose(wx, wz, Math.PI / 2 - yaw, 0);
        s.pathRibbon.clear();
        s.mambo.triggerHappy("✨ 居中丝滑过窄门！");
        this.particles.burst(wx, 1.0, wz, { count: 32 });
        this.audio.playSfxThenVoice("victory", "mambo", "happy", {
          sfxVolume: 0.52,
          sfxMaxDuration: 2.1,
          voiceDelayMs: 240,
          voiceMaxDuration: 2.2,
          priority: 4
        });
        this.setBanner("✨ 细腻的 3D 势能渐变坡让路线自觉走走廊正中央，全程与墙保持安全距离！");
        this.unlockGoal(2);
      } else {
        s.mambo.setPose(wx, wz, Math.PI / 2 - yaw, 3.6);
      }
    }
    s.mambo.update(dt);
  }

  // =========================================================================
  // 模式 3：全局路径规划五代客观演进 (1959 BFS → 1959 Dijkstra → 1968 A* → 2007 Theta* → 2008 Hybrid A*!)
  // =========================================================================
  buildGlobalPresetMap(preset, rows = 17, cols = 23) {
    const g = createGrid(rows, cols, COST_FREE);
    if (preset === "evolution") {
      // 🧬 五代客观演进总考场（同一张图展示 1959→2008 完整技术代际跃升！）：
      // 1代 BFS: 盲搜 339 格 + 无视泥潭 (代价 67.8)
      // 2代 Dijkstra (+g): 绕开泥潭 (代价 20.1, -70%!), 但仍盲搜 260 格
      // 3代 A* (+h): 同等最优且提速 4.1× (仅 63 格), 但锁死在 9 处 45° 栅格锯齿
      // 4代 Theta* (+LOS): 突破 8 邻域束缚，任意角拉直斜线 (19.3步，比 A* 更短!)
      // 5代 Hybrid A* (+(x,y,θ)): 连续曲率圆弧 (0 尖角 · 最大转角 6°)，阿克曼/差速实车可直接跟踪!
      for (let r = 6; r <= 13; r++) for (let c = 8; c <= 16; c++) g[r][c] = COST_DANGER_ZONE;
      for (let r = 0; r <= 1; r++) g[r][13] = COST_LETHAL;
      for (let r = 13; r <= 16; r++) g[r][13] = COST_LETHAL;
      for (let r = 6; r <= 8; r++) g[r][12] = COST_LETHAL;
      return { grid: g, start: { r: 11, c: 5 }, goal: { r: 7, c: 20 } };
    } else if (preset === "angle_curve") {
      // 📐 任意角与曲率考场：纯静态错位挡墙，专看 A* (45°锯齿) → Theta* (任意角直线) → Hybrid A* (连续转弯半径圆弧)！
      for (let r = 0; r <= 7; r++) g[r][8] = COST_LETHAL;
      for (let r = 9; r <= 16; r++) g[r][15] = COST_LETHAL;
      return { grid: g, start: { r: 3, c: 2 }, goal: { r: 13, c: 20 } };
    } else {
      // 🧱 经典 U 型阻挡：专看 Dijkstra (350格) → A* (96格) → Theta* (拉直) → Hybrid A* (含倒车出库连续曲线)！
      for (let r = 3; r <= 11; r++) g[r][14] = COST_LETHAL;
      for (let c = 9; c <= 14; c++) { g[3][c] = COST_LETHAL; g[11][c] = COST_LETHAL; }
      return { grid: g, start: { r: 7, c: 7 }, goal: { r: 7, c: 20 } };
    }
  }

  initGlobalMode(opts = {}) {
    this.clearSceneObjects();
    const algoMode = opts.algoMode || "bfs"; // bfs | dijkstra | astar | theta_star | hybrid_astar | pk_12 | pk_23 | pk_34 | pk_45
    const preset = opts.preset || "evolution";
    const speed = opts.speed || 2.6;
    const keepGhost = !!opts.keepGhost;
    const isDual = algoMode.startsWith("pk_");
    const ROWS = 17, COLS = 23;
    const CELL = isDual ? 0.56 : 0.68;
    const W = COLS * CELL, H = ROWS * CELL;

    if (!this.globalEvoRecords[preset]) {
      this.globalEvoRecords[preset] = {};
    }
    if (!keepGhost) {
      this.globalLastSinglePath = null;
    }

    const { grid, start, goal } = this.buildGlobalPresetMap(preset, ROWS, COLS);
    const boards = [];

    const makeBoard = (algo, offsetX, role, label, waveColor, pathColor) => {
      const hitPlane = this.addStagePlatform(W, H, offsetX, 0, COLS, ROWS);
      const wallContainer = new THREE.Group();
      const treeGroup = new THREE.Group(); // Hybrid A* 真实 (x,y,θ) 连续圆弧搜索树！
      this.modeGroup.add(wallContainer, treeGroup);

      const wGeo = new THREE.BoxGeometry(CELL * 0.88, 0.12, CELL * 0.88);
      const wMat = new THREE.MeshStandardMaterial({ color: waveColor, transparent: true, opacity: algo === "hybrid_astar" ? 0.28 : 0.70, roughness: 0.35 });
      const waveInst = new THREE.InstancedMesh(wGeo, wMat, ROWS * COLS);
      this.modeGroup.add(waveInst);
      const waveScales = new Float32Array(ROWS * COLS);

      // 橙色高代价泥潭贴地热力层（Cost=155 减速泥潭，清晰呈现地形代价！）
      const hGeo = new THREE.BoxGeometry(CELL * 0.94, 0.04, CELL * 0.94);
      const hMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.78, roughness: 0.45 });
      const heatInst = new THREE.InstancedMesh(hGeo, hMat, ROWS * COLS);
      this.modeGroup.add(heatInst);

      // 上一代残留半透明灰线参照（直观对比上一代折线/踩泥路线与这一代的客观改进！）
      const ghostRibbon = new DynamicPathRibbon(0x64748b, { halfWidth: 0.055, y: 0.16 });
      ghostRibbon.mat.opacity = 0.42;
      this.modeGroup.add(ghostRibbon.mesh);

      // 真实输出路径丝带（绝不做虚假平滑，严格展现 45° 锯齿 vs 任意角直线 vs 连续曲率圆弧！）
      const pathRibbon = new DynamicPathRibbon(pathColor, { halfWidth: isDual ? 0.095 : 0.115, y: 0.23 });
      this.modeGroup.add(pathRibbon.mesh);

      const flag = createGoalFlag();
      flag.scale.setScalar(isDual ? 0.85 : 0.96);
      flag.position.set(offsetX + (goal.c + 0.5 - COLS / 2) * CELL, 0, (goal.r + 0.5 - ROWS / 2) * CELL);
      this.modeGroup.add(flag);

      const actor = this.registerActor(new Actor3D(role, this.registry, { roleTag: label, scale: isDual ? 0.74 : 0.84 }));
      actor.group.userData.isActorRoot = true;
      actor.setPose(offsetX + (start.c + 0.5 - COLS / 2) * CELL, (start.r + 0.5 - ROWS / 2) * CELL, Math.PI / 2, 0, true);
      this.modeGroup.add(actor.group);

      return {
        algo, offsetX, role, label, waveColor, pathColor,
        hitPlane, wallContainer, treeGroup, waveInst, waveScales, heatInst, ghostRibbon, pathRibbon, actor,
        planner: null,
        shownCount: 0,
        shownArcCount: 0,
        pathShown: false,
        mudWarned: false,
        noPathNotified: false,
        drivePts: [],
        carProg: 0,
        finished: false,
        finishTime: 0
      };
    };

    const metaOf = {
      bfs:          { role: "goldship", label: "1代 BFS (1959 · 无权)",        wave: 0x94a3b8, path: 0xf43f5e },
      dijkstra:     { role: "mambo",    label: "2代 Dijkstra (1959 · +代价g)", wave: 0x6ec1f5, path: 0x3b82f6 },
      astar:        { role: "teio",     label: "3代 A* (1968 · +启发h)",       wave: 0xf48fb1, path: 0xf59e0b },
      theta_star:   { role: "teio",     label: "4代 Theta* (2007 · 任意角LOS)", wave: 0x34d399, path: 0x10b981 },
      hybrid_astar: { role: "mambo",    label: "5代 Hybrid A* (2008 · 曲率圆弧)", wave: 0xa78bfa, path: 0x7c3aed }
    };

    if (algoMode === "pk_12") {
      boards.push(makeBoard("bfs", -7.2, "goldship", "1代 BFS (无权盲搜)", 0x94a3b8, 0xf43f5e));
      boards.push(makeBoard("dijkstra", 7.2, "mambo", "2代 Dijkstra (+代价g)", 0x6ec1f5, 0x3b82f6));
      this.floorHitPlane = boards[0].hitPlane;
    } else if (algoMode === "pk_23") {
      boards.push(makeBoard("dijkstra", -7.2, "mambo", "2代 Dijkstra (h=0 盲扩)", 0x6ec1f5, 0x3b82f6));
      boards.push(makeBoard("astar", 7.2, "teio", "3代 A* (+启发式h)", 0xf48fb1, 0xf59e0b));
      this.floorHitPlane = boards[0].hitPlane;
    } else if (algoMode === "pk_34") {
      boards.push(makeBoard("astar", -7.2, "mambo", "3代 A* (8方向45°锯齿)", 0xf48fb1, 0xf59e0b));
      boards.push(makeBoard("theta_star", 7.2, "teio", "4代 Theta* (+视线拉直LOS)", 0x34d399, 0x10b981));
      this.floorHitPlane = boards[0].hitPlane;
    } else if (algoMode === "pk_45") {
      boards.push(makeBoard("theta_star", -7.2, "teio", "4代 Theta* (尖折角直线)", 0x34d399, 0x10b981));
      boards.push(makeBoard("hybrid_astar", 7.2, "mambo", "5代 Hybrid A* (实车平滑曲率)", 0xa78bfa, 0x7c3aed));
      this.floorHitPlane = boards[0].hitPlane;
    } else {
      const m = metaOf[algoMode] || metaOf.bfs;
      boards.push(makeBoard(algoMode, 0, m.role, m.label, m.wave, m.path));
      this.floorHitPlane = boards[0].hitPlane;
    }

    this.sim = {
      ROWS, COLS, CELL, algoMode, preset, speed,
      baseGrid: grid, start, goal, boards,
      searching: false,
      raceElapsed: 0,
      stepAccum: 0,
      winnerAnnounced: false,
      raceWinner: null
    };

    this.rebuildGlobalBoards(keepGhost);

    const introBanners = {
      bfs:          "【1代 BFS · 1959】无权图广度优先基线：不看地形代价、无方向盲搜！点「🧬 五代演进连播」看完整技术迭代！",
      dijkstra:     "【2代 Dijkstra · 1959】迭代① 引入代价权重 g(n)：能自动绕开高代价泥潭，但无启发仍向四周盲扩！",
      astar:        "【3代 A* · 1968】迭代② 引入启发式 h(n)：同等最优下大幅剪枝提速，但仍锁死在 45° 栅格锯齿折线！",
      theta_star:   "【4代 Theta* · 2007】迭代③ 引入视线直连 LOS：突破 8 邻域方向束缚，拉直成更短的任意角度直线！",
      hybrid_astar: "【5代 Hybrid A* · 2008】迭代④ 引入连续运动学 (x,y,θ) 与最小转弯半径：彻底消灭尖角，实车可直接跟踪！",
      pk_12:        "① 迭代对比【1代 BFS → 2代 Dijkstra】：引入代价权重 g(n)，立刻绕开 155 橙色泥潭！",
      pk_23:        "② 迭代对比【2代 Dijkstra → 3代 A*】：引入启发式 h(n)，同等最优路径下搜索格数大幅暴降！",
      pk_34:        "③ 迭代对比【3代 A* → 4代 Theta*】：引入视线直连 LOS，把 45° 锯齿折线拉直为更短的任意角直线！",
      pk_45:        "④ 迭代对比【4代 Theta* → 5代 Hybrid A*】：引入 (x,y,θ) 曲率圆弧搜索树，把尖角变成实车平滑圆弧！"
    };
    this.setBanner(introBanners[algoMode] || introBanners.bfs);
  }

  rebuildGlobalBoards(keepGhost = false) {
    const s = this.sim;
    const costGrid = s.baseGrid;
    const isSingle = s.boards.length === 1;

    s.boards.forEach(b => {
      while (b.wallContainer.children.length > 0) {
        const ch = b.wallContainer.children[0];
        b.wallContainer.remove(ch);
        disposeObject3D(ch);
      }
      while (b.treeGroup.children.length > 0) {
        const ch = b.treeGroup.children[0];
        b.treeGroup.remove(ch);
        disposeObject3D(ch);
      }
      b.pathRibbon.clear();
      if (isSingle && keepGhost && this.globalLastSinglePath && this.globalLastSinglePath.preset === s.preset && this.globalLastSinglePath.pts.length >= 2) {
        const toWX = gx => b.offsetX + (gx - s.COLS / 2) * s.CELL;
        const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;
        b.ghostRibbon.updatePoints(this.globalLastSinglePath.pts.map(p => ({ x: toWX(p.x), z: toWZ(p.y) })));
      } else {
        b.ghostRibbon.clear();
      }

      const capColors = { bfs: 0x94a3b8, dijkstra: 0x7cb8e8, astar: 0xf27c9a, theta_star: 0x34d399, hybrid_astar: 0xa78bfa };
      b.wallContainer.add(buildWallInstancedGroup(s.baseGrid, s.CELL, b.offsetX, 0.58, capColors[b.algo] || 0xf27c9a));

      b.waveScales.fill(0);
      let idx = 0;
      for (let r = 0; r < s.ROWS; r++) {
        for (let c = 0; c < s.COLS; c++) {
          _dummy.position.set(0, -10, 0);
          _dummy.scale.set(0.001, 0.001, 0.001);
          _dummy.rotation.set(0, 0, 0);
          _dummy.updateMatrix();
          b.waveInst.setMatrixAt(idx, _dummy.matrix);

          if (costGrid[r][c] >= 120 && costGrid[r][c] < COST_INSCRIBED) {
            const wx = b.offsetX + (c + 0.5 - s.COLS / 2) * s.CELL;
            const wz = (r + 0.5 - s.ROWS / 2) * s.CELL;
            _dummy.position.set(wx, 0.022, wz);
            _dummy.scale.set(1, 1, 1);
            _dummy.updateMatrix();
            b.heatInst.setMatrixAt(idx, _dummy.matrix);
          } else {
            b.heatInst.setMatrixAt(idx, _dummy.matrix);
          }
          idx++;
        }
      }
      b.waveInst.instanceMatrix.needsUpdate = true;
      b.heatInst.instanceMatrix.needsUpdate = true;

      b.planner = new StepPlanner(costGrid, s.start, s.goal, { algo: b.algo, useCost: true, costWeight: 1.0, startYaw: 0 });
      b.shownCount = 0;
      b.shownArcCount = 0;
      b.pathShown = false;
      b.mudWarned = false;
      b.noPathNotified = false;
      b.drivePts = [];
      b.carProg = 0;
      b.finished = false;
      b.finishTime = 0;
      b.actor.setStuck(false);
      b.actor.setExpression("normal");
      b.actor.setPose(
        b.offsetX + (s.start.c + 0.5 - s.COLS / 2) * s.CELL,
        (s.start.r + 0.5 - s.ROWS / 2) * s.CELL,
        Math.PI / 2,
        0,
        true
      );
    });

    s.searching = false;
    s.raceElapsed = 0;
    s.winnerAnnounced = false;
    s.raceWinner = null;
    this.updateGlobalMetrics();
  }

  startGlobalRace(keepGhost = false) {
    const s = this.sim;
    this.rebuildGlobalBoards(keepGhost);
    s.searching = true;
    const shouts = {
      bfs:          ["💧 1代 BFS: 无权盲搜出发!", "#64748b"],
      dijkstra:     ["📒 2代 Dijkstra: +g 算清代价!", "#3b82f6"],
      astar:        ["🧭 3代 A*: +h 启发极速搜!", "#ec7492"],
      theta_star:   ["📐 4代 Theta*: 视线直连拉直!", "#059669"],
      hybrid_astar: ["🏎 5代 Hybrid A*: 连续曲率规划!", "#7c3aed"]
    };
    // 严格按角色发声：双屏 PK 时仅由右侧（升级代际）主角播起跑语音，绝不双人抢麦重叠！
    s.boards.forEach((b, idx) => {
      const [msg, col] = shouts[b.algo] || shouts.astar;
      b.actor.say(msg, col, 1.9);
      if (idx === s.boards.length - 1) {
        this.audio.playRoleVoice(b.role, "start", { priority: 3 });
      }
    });
  }

  recordEvoResult(algo, planner) {
    const s = this.sim;
    if (!s || !planner || !planner.done || !planner.found) return;
    if (!this.globalEvoRecords[s.preset]) this.globalEvoRecords[s.preset] = {};
    this.globalEvoRecords[s.preset][algo] = {
      explored: planner.exploredCount,
      geom: +planner.geomLength.toFixed(1),
      cost: +planner.totalPathCost.toFixed(1),
      mudCells: planner.mudCells || 0,
      turns: planner.turnCount || 0,
      maxDeg: planner.maxCornerDeg || 0
    };
    if (this.callbacks.onEvoUpdate) {
      this.callbacks.onEvoUpdate(s.preset, this.globalEvoRecords[s.preset], s.algoMode);
    }
  }

  updateGlobalMetrics() {
    const s = this.sim;
    const names = { bfs: "1代 BFS", dijkstra: "2代 Dijkstra", astar: "3代 A*", theta_star: "4代 Theta*", hybrid_astar: "5代 Hybrid A*" };
    if (s.boards.length === 2) {
      const l = s.boards[0], r = s.boards[1];
      const fmt = b => {
        if (!b.planner || !b.planner.done) return `搜${b.planner ? b.planner.exploredCount : 0}格`;
        if (!b.planner.found) return "⛔ 无路";
        if (s.algoMode === "pk_34") return `${b.planner.geomLength.toFixed(1)}步 · ${b.planner.turnCount}折点`;
        if (s.algoMode === "pk_45") return `最大折角 ${b.planner.maxCornerDeg}°`;
        return `搜${b.planner.exploredCount}格 · 代价${b.planner.totalPathCost.toFixed(0)}`;
      };
      let verdict = "迭代对比中";
      if (l.planner && l.planner.done && l.planner.found && r.planner && r.planner.done && r.planner.found) {
        if (s.algoMode === "pk_12") {
          verdict = l.planner.totalPathCost > r.planner.totalPathCost + 1
            ? `降耗 ${Math.round((1 - r.planner.totalPathCost / l.planner.totalPathCost) * 100)}%!`
            : "同为无泥最优";
        } else if (s.algoMode === "pk_23") {
          verdict = `提速 ${(l.planner.exploredCount / Math.max(1, r.planner.exploredCount)).toFixed(1)}×!`;
        } else if (s.algoMode === "pk_34") {
          const saved = (l.planner.geomLength - r.planner.geomLength).toFixed(1);
          verdict = `拉直少 ${Math.max(0, l.planner.turnCount - r.planner.turnCount)} 折 · 短${saved}步`;
        } else if (s.algoMode === "pk_45") {
          verdict = `尖角 ${l.planner.maxCornerDeg}° → 圆弧 ${r.planner.maxCornerDeg}°!`;
        }
      }
      this.hudMetrics = [
        { label: names[l.algo], val: fmt(l) },
        { label: names[r.algo], val: fmt(r), highlight: true },
        { label: "客观升级", val: verdict, highlight: verdict !== "迭代对比中" }
      ];
    } else {
      const b = s.boards[0];
      const p = b.planner;
      const detail = p && p.done
        ? (p.found ? `${p.geomLength.toFixed(1)}步 · 代价${p.totalPathCost.toFixed(0)} · 最大折角${p.maxCornerDeg}°` : "⛔ 无路")
        : "搜索中";
      this.hudMetrics = [
        { label: "当前代际", val: names[b.algo] || b.algo, highlight: true },
        { label: "探索节点", val: `${p ? p.exploredCount : 0}` },
        { label: "路径质量", val: detail }
      ];
    }
  }

  updateGlobal(dt) {
    const s = this.sim;
    if (s.searching) {
      s.raceElapsed += dt;
      s.stepAccum += dt * (48 * s.speed);
      const steps = Math.floor(s.stepAccum);
      s.stepAccum -= steps;

      s.boards.forEach(b => {
        const toWX = gx => b.offsetX + (gx - s.COLS / 2) * s.CELL;
        const toWZ = gy => (gy - s.ROWS / 2) * s.CELL;

        if (steps > 0 && !b.planner.done) {
          b.planner.step(b.algo === "hybrid_astar" ? Math.max(1, Math.round(steps * 0.45)) : steps);
        }

        let needWaveUpload = false;
        while (b.shownCount < b.planner.visitedOrder.length) {
          const cell = b.planner.visitedOrder[b.shownCount++];
          const idx = cell.r * s.COLS + cell.c;
          b.waveScales[idx] = 0.18;
          needWaveUpload = true;
        }

        // 5代 Hybrid A*：实时绘制 (x,y,θ) 连续圆弧搜索树！
        if (b.algo === "hybrid_astar" && b.shownArcCount < b.planner.exploredArcs.length) {
          const arcMat = new THREE.LineBasicMaterial({ color: 0x8b5cf6, transparent: true, opacity: 0.45 });
          let added = 0;
          while (b.shownArcCount < b.planner.exploredArcs.length && added < 18) {
            const arc = b.planner.exploredArcs[b.shownArcCount++];
            const pts3 = arc.map(p => new THREE.Vector3(toWX(p.x), 0.14, toWZ(p.y)));
            b.treeGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts3), arcMat));
            added++;
          }
        }

        for (let r = 0; r < s.ROWS; r++) {
          for (let c = 0; c < s.COLS; c++) {
            const idx = r * s.COLS + c;
            const sc = b.waveScales[idx];
            if (sc > 0 && sc < 0.995) {
              const ns = THREE.MathUtils.lerp(sc, 1.0, Math.min(1, dt * 16));
              b.waveScales[idx] = ns;
              _dummy.position.set(toWX(c + 0.5), 0.085, toWZ(r + 0.5));
              _dummy.scale.set(ns, ns, ns);
              _dummy.rotation.set(0, 0, 0);
              _dummy.updateMatrix();
              b.waveInst.setMatrixAt(idx, _dummy.matrix);
              needWaveUpload = true;
            }
          }
        }
        if (needWaveUpload) b.waveInst.instanceMatrix.needsUpdate = true;

        if (b.planner.done && !b.planner.found && !b.noPathNotified) {
          b.noPathNotified = true;
          b.actor.setStuck(true, "⛔ 路全被堵死啦！");
          this.audio.playSfxThenVoice("error", b.role, "alert", {
            sfxVolume: 0.56,
            sfxMaxDuration: 1.0,
            voiceDelayMs: 180,
            priority: 4,
            interrupt: false
          });
          this.setBanner("⛔ 当前迷宫没有可行路径！左键点地板拆掉几堵墙再重新运行吧！");
        }

        if (b.planner.done && b.planner.found && !b.pathShown) {
          b.pathShown = true;
          // 严格保留各代算法的真实几何线型（绝不人为平滑遮盖 45° 锯齿，才能一眼看出 A*→Theta*→Hybrid A* 的真实演进！）
          b.drivePts = resamplePolyline(b.planner.path, 0.24);
          b.pathRibbon.updatePoints(buildRemainingWorldPts(toWX(b.drivePts[0].x), toWZ(b.drivePts[0].y), b.drivePts, 0, toWX, toWZ));

          this.recordEvoResult(b.algo, b.planner);
          if (s.boards.length === 1) {
            this.globalLastSinglePath = { preset: s.preset, algo: b.algo, pts: b.drivePts.slice() };
          }

          const p = b.planner;
          if (b.algo === "bfs") {
            b.actor.say(`💧 搜了 ${p.exploredCount} 格${p.mudCells > 0 ? "，冲进泥潭!" : "!"}`, "#64748b", 2.1);
          } else if (b.algo === "dijkstra") {
            b.actor.say(`📒 绕泥最优(代价${p.totalPathCost.toFixed(0)}) · 搜${p.exploredCount}格`, "#3b82f6", 2.1);
          } else if (b.algo === "astar") {
            b.actor.say(`🧭 仅搜 ${p.exploredCount} 格! (但有 ${p.turnCount} 处45°锯齿)`, "#d97706", 2.2);
            if (s.algoMode === "pk_23" && !s.winnerAnnounced) { s.winnerAnnounced = true; this.audio.playSfx("wow", { volume: 0.62 }); }
          } else if (b.algo === "theta_star") {
            b.actor.say(`📐 任意角拉直! ${p.geomLength.toFixed(1)}步 (仅${p.turnCount}折点)`, "#059669", 2.2);
            this.audio.playSfx("wow", { volume: 0.62 });
          } else if (b.algo === "hybrid_astar") {
            b.actor.say(`🏎 连续曲率圆弧! 最大折角仅 ${p.maxCornerDeg}°!`, "#7c3aed", 2.3);
            this.audio.playSfx("wow", { volume: 0.62 });
          }
        }

        if (b.pathShown && !b.finished && b.drivePts.length > 1) {
          const curIdx = Math.min(b.drivePts.length - 1, Math.floor(b.carProg));
          const curP = b.drivePts[curIdx];
          const cr = Math.max(0, Math.min(s.ROWS - 1, Math.floor(curP.y)));
          const cc = Math.max(0, Math.min(s.COLS - 1, Math.floor(curP.x)));
          const inMud = b.planner.mudCells > 0 && s.baseGrid[cr][cc] >= 120 && s.baseGrid[cr][cc] < COST_INSCRIBED;
          if (inMud && !b.mudWarned) {
            b.mudWarned = true;
            b.actor.say("😵 踩进 155 泥潭龟速爬行！", "#ef4444", 2.4);
            this.audio.playSfxThenVoice("mood_down", b.role, "bonk", {
              sfxVolume: 0.72,
              sfxMaxDuration: 1.1,
              voiceDelayMs: 160,
              voiceMaxDuration: 1.8,
              priority: 2,
              interrupt: false
            });
          }
          const runRate = inMud ? 9.5 : 26.0;
          b.carProg += dt * runRate;

          const idx = Math.min(b.drivePts.length - 1, Math.floor(b.carProg));
          const nIdx = Math.min(b.drivePts.length - 1, idx + 1);
          const f = b.carProg - idx;
          const p0 = b.drivePts[idx], p1 = b.drivePts[nIdx];
          const gx = p0.x + (p1.x - p0.x) * f;
          const gy = p0.y + (p1.y - p0.y) * f;
          if (b.algo === "hybrid_astar" && p0.yaw !== undefined) {
            b.lastYaw = p0.yaw;
          } else if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 1e-4) {
            b.lastYaw = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          }
          const yaw = b.lastYaw || 0;
          const wx = toWX(gx);
          const wz = toWZ(gy);
          const finishedNow = idx >= b.drivePts.length - 1;
          b.actor.setPose(wx, wz, Math.PI / 2 - yaw, finishedNow ? 0 : (inMud ? 1.1 : 4.2));
          b.pathRibbon.updatePoints(buildRemainingWorldPts(wx, wz, b.drivePts, b.carProg, toWX, toWZ));

          if (finishedNow) {
            b.finished = true;
            b.finishTime = s.raceElapsed;
            b.pathRibbon.clear();
            const isFirstWinner = !s.raceWinner;
            if (isFirstWinner) s.raceWinner = b.algo;

            if (b.algo === "hybrid_astar") {
              b.actor.triggerHappy("🏎 5代 Hybrid A* 平滑冲线！");
              this.particles.burst(wx, 1.0, wz, { count: 34 });
              if (isFirstWinner) {
                this.audio.playSfxThenVoice("victory", b.role, "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.1, voiceDelayMs: 240, voiceMaxDuration: 2.3, priority: 4 });
              }
              this.unlockGoal(2);
              if (s.algoMode === "pk_45") {
                this.setBanner(`🏎 迭代④完成：Hybrid A* 用连续曲率圆弧 (最大折角 ${b.planner.maxCornerDeg}°) 取代尖折线 (${s.boards[0].planner.maxCornerDeg}°)，实车无需原地停转！`);
              }
            } else if (b.algo === "theta_star") {
              b.actor.triggerHappy("📐 4代 Theta* 任意角直达！");
              this.particles.burst(wx, 1.0, wz, { count: 30 });
              if (isFirstWinner) {
                this.audio.playSfxThenVoice("victory", b.role, "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.1, voiceDelayMs: 240, voiceMaxDuration: 2.3, priority: 4 });
              }
              this.unlockGoal(1);
              if (s.algoMode === "pk_34") {
                const aPl = s.boards[0].planner;
                this.setBanner(`📐 迭代③完成：Theta* 突破 45° 栅格束缚，折点从 ${aPl.turnCount} 降至 ${b.planner.turnCount}，路程缩短至 ${b.planner.geomLength.toFixed(1)} 步！`);
              }
            } else if (b.algo === "astar") {
              b.actor.triggerHappy("🧭 3代 A* 启发提速夺冠！");
              this.particles.burst(wx, 1.0, wz, { count: 28 });
              if (isFirstWinner) {
                this.audio.playSfxThenVoice("victory", b.role, "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.1, voiceDelayMs: 240, voiceMaxDuration: 2.3, priority: 4 });
              }
              this.unlockGoal(0);
              if (s.algoMode === "pk_23") {
                const dPl = s.boards[0].planner;
                this.setBanner(`🧭 迭代②完成：A* 保持同等最优代价 (${b.planner.totalPathCost.toFixed(0)})，搜索格数从 ${dPl.exploredCount} 暴降至 ${b.planner.exploredCount}（快 ${(dPl.exploredCount / Math.max(1, b.planner.exploredCount)).toFixed(1)}×）！`);
              }
            } else if (b.algo === "dijkstra") {
              b.actor.triggerHappy("📒 2代 Dijkstra 绕泥最优！");
              if (s.algoMode === "pk_12") {
                this.unlockGoal(0);
                if (isFirstWinner) {
                  this.audio.playSfxThenVoice("victory", b.role, "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.1, voiceDelayMs: 240, voiceMaxDuration: 2.3, priority: 4 });
                }
                this.setBanner(`📒 迭代①完成：加上代价权重 g 后，Dijkstra 避开泥潭（代价 ${s.boards[0].planner.totalPathCost.toFixed(0)} → ${b.planner.totalPathCost.toFixed(0)}）率先冲线！`);
              } else if (isFirstWinner) {
                this.audio.playSfxThenVoice("victory", b.role, "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.0, voiceDelayMs: 220, voiceMaxDuration: 2.2, priority: 4 });
              }
            } else {
              if (b.planner.mudCells > 0 || !isFirstWinner) {
                b.actor.triggerBonk("😵 1代BFS: 无视代价又慢又踩泥!");
                // 若在 PK 中作为落后者最后到达，不打断冠军语音（priority=1, interrupt=false）！
                this.audio.playSfxThenVoice("bonk", b.role, "bonk", {
                  sfxVolume: isFirstWinner ? 0.75 : 0.45,
                  voiceDelayMs: 120,
                  voiceMaxDuration: 1.8,
                  priority: isFirstWinner ? 4 : 1,
                  interrupt: isFirstWinner
                });
              } else {
                b.actor.triggerHappy("1代 BFS 到达终点");
                this.audio.playSfxThenVoice("victory", b.role, "happy", { sfxVolume: 0.52, sfxMaxDuration: 2.0, voiceDelayMs: 220, voiceMaxDuration: 2.2, priority: 4 });
              }
            }
          }
        }
      });

      this.updateGlobalMetrics();
    }

    s.boards.forEach(b => b.actor.update(dt));
  }

  // =========================================================================
  // 模式 4：局部路径规划 Local Planner / DWA (数字雷达实测点云 + 滚动局部窗口 + 17条平滑动态窗口弧线 + 实时缩短绿线！)
  // =========================================================================
  initLocalMode() {
    this.clearSceneObjects();
    const W = 18, H = 10;
    this.floorHitPlane = this.addStagePlatform(W, H, 0, 0, 18, 10);

    const railMat = new THREE.MeshStandardMaterial({ color: 0xf7b2c4, roughness: 0.4 });
    [[-H / 2 + 0.12], [H / 2 - 0.12]].forEach(([rz]) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, 0.22, 0.14), railMat);
      rail.position.set(0, 0.11, rz);
      rail.castShadow = true;
      this.modeGroup.add(rail);
    });

    // 静态赛道中间无死墙：全局规划器 (A*/Dijkstra) 算出的静态参考路径自然是一条笔直中线 y = 0！
    const globalPath = [];
    for (let i = 0; i <= 44; i++) {
      const t = i / 44;
      const x = -7.6 + t * 15.2;
      globalPath.push({ x, y: 0 });
    }

    // 实时随诗歌剧前进缩短的薄荷绿全局参考路径丝带（绝不留身后老线！）
    const globalRibbon = new DynamicPathRibbon(0x4ec49a, { halfWidth: 0.11, y: 0.13 });
    this.modeGroup.add(globalRibbon.mesh);

    // 零 GC 金色 DWA 最优采样弧线丝带！
    const bestArcRibbon = new DynamicPathRibbon(0xf5b041, { halfWidth: 0.088, y: 0.24, maxPts: 36 });
    this.modeGroup.add(bestArcRibbon.mesh);

    // 局部数字固态激光雷达（180 束 360° 扫描 4.5m 局部视场：未进入雷达圆圈或被遮挡的黄金船显示“未探测”，进入视距瞬间点红并触发 DWA 绕行！）
    const localLidarRange = 4.5;
    const lidarCloud = new LidarPointCloud3D(180, { rangeRings: [2.25, localLidarRange], fanOpacity: 0.13, dotRadius: 0.078 });
    this.modeGroup.add(lidarCloud.group);

    // ROS2 Nav2 滚动局部代价窗口框（随本车平移，与数字雷达视距严密对应，直观展示 Local Costmap 感知范围）
    const winHalf = localLidarRange;
    const winPts = [
      new THREE.Vector3(-winHalf, 0.05, -winHalf),
      new THREE.Vector3(winHalf, 0.05, -winHalf),
      new THREE.Vector3(winHalf, 0.05, winHalf),
      new THREE.Vector3(-winHalf, 0.05, winHalf),
      new THREE.Vector3(-winHalf, 0.05, -winHalf)
    ];
    const localWindowFrame = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(winPts),
      new THREE.LineBasicMaterial({ color: 0x059669, transparent: true, opacity: 0.36 })
    );
    this.modeGroup.add(localWindowFrame);

    const goalFlag = createGoalFlag();
    goalFlag.position.set(7.6, 0, globalPath[globalPath.length - 1].y);
    this.modeGroup.add(goalFlag);

    const trajGroup = new THREE.Group();
    this.modeGroup.add(trajGroup);

    const mambo = this.registerActor(new Actor3D("mambo", this.registry, {
      roleTag: "诗歌剧 · 雷达+DWA",
      showLidar: true,
      scale: 0.94,
      collisionRadius: 0.58
    }));
    mambo.group.userData.isActorRoot = true;
    this.modeGroup.add(mambo.group);

    this.sim = {
      W, H,
      localLidarRange,
      bounds: { minX: -W / 2 + 0.3, maxX: W / 2 - 0.3, minY: -H / 2 + 0.35, maxY: H / 2 - 0.35 },
      globalPath,
      globalRibbon,
      bestArcRibbon,
      lidarCloud,
      localWindowFrame,
      prunedIdx: 0,
      trajGroup,
      mambo,
      robot: { x: -7.5, y: 0, yaw: 0, v: 2.2, w: 0 },
      lidarEnabled: true,
      localEnabled: true,
      slowMo: false,
      running: false,
      crashed: false,
      wObs: 2.8,
      maxV: 3.3,
      obstacles: [],
      lastScan: null,
      lastDwa: null,
      cmdVel: { vx: 0, vy: 0, wz: 0 }
    };

    this.resetLocalRace(false);
    this.setBanner("注意！起点处前方两只黄金船都在 4.5m 雷达视距外（灰色未探测）——出发后走进雷达圈才瞬间标红并触发 DWA 避障！");
  }

  updateLocalGlobalRibbon() {
    const s = this.sim;
    // 找到全局路径上离诗歌剧最近且单调前移的索引，并投影到前方线段上，逐像素丝滑裁掉身后所有已走绿线！
    let bestIdx = s.prunedIdx;
    let bestD = Infinity;
    for (let i = s.prunedIdx; i < s.globalPath.length; i++) {
      const d = Math.hypot(s.globalPath[i].x - s.robot.x, s.globalPath[i].y - s.robot.y);
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    s.prunedIdx = Math.max(s.prunedIdx, bestIdx);
    if (s.prunedIdx >= s.globalPath.length - 1) {
      s.globalRibbon.clear();
      return;
    }
    const a = s.globalPath[s.prunedIdx];
    const b = s.globalPath[s.prunedIdx + 1];
    const segDx = b.x - a.x;
    const segDy = b.y - a.y;
    const segLen2 = segDx * segDx + segDy * segDy;
    let t = segLen2 > 1e-6 ? ((s.robot.x - a.x) * segDx + (s.robot.y - a.y) * segDy) / segLen2 : 0;
    t = Math.max(0, Math.min(1, t));

    const pts = [{ x: a.x + segDx * t, z: a.y + segDy * t }];
    for (let i = s.prunedIdx + 1; i < s.globalPath.length; i++) {
      pts.push({ x: s.globalPath[i].x, z: s.globalPath[i].y });
    }
    if (pts.length >= 2) s.globalRibbon.updatePoints(pts);
    else s.globalRibbon.clear();
  }

  spawnGoldshipObstacle(x, y, vy = 0, label = "黄金船 · 障碍") {
    const s = this.sim;
    const clampedX = Math.max(s.bounds.minX + 1.0, Math.min(s.bounds.maxX - 1.0, x));
    const clampedY = Math.max(s.bounds.minY + 0.9, Math.min(s.bounds.maxY - 0.9, y));
    const obsRadius = 0.65;
    const actor = this.registerActor(new Actor3D("goldship", this.registry, {
      roleTag: label,
      scale: 0.94,
      collisionRadius: obsRadius
    }));
    actor.group.userData.isActorRoot = true;
    actor.setPose(clampedX, clampedY, vy >= 0 ? 0 : Math.PI, Math.abs(vy), true);
    this.modeGroup.add(actor.group);
    const ob = { actor, name: label, x: clampedX, y: clampedY, vx: 0, vy, minY: -3.5, maxY: 3.5, radius: obsRadius };
    s.obstacles.push(ob);
    return ob;
  }

  clearLocalObstacles() {
    const s = this.sim;
    s.obstacles.forEach(o => {
      this.modeGroup.remove(o.actor.group);
      try { o.actor.dispose(); } catch (_) {}
      this.activeActors = this.activeActors.filter(a => a !== o.actor);
    });
    s.obstacles = [];
  }

  resetLocalRace(autoStart = false) {
    const s = this.sim;
    this.clearLocalObstacles();
    // 黄金船 #1 拦在直线全局路正中 (x=-1.4, y=0.12)，距起点前沿 5.45m（在 4.5m 雷达视距外！出发走进雷达圈才瞬间发现并侧绕！）
    this.spawnGoldshipObstacle(-1.4, 0.12, 0.0, "黄金船 #1");
    this.spawnGoldshipObstacle(3.4, -1.9, 1.45, "黄金船 #2");

    s.robot = { x: -7.5, y: 0, yaw: 0, v: s.maxV * 0.72, w: 0 };
    s.prunedIdx = 0;
    s.crashed = false;
    s.reachedGoal = false;
    s.running = autoStart;
    s.cmdVel = { vx: 0, vy: 0, wz: 0 };
    s.mambo.setExpression("normal");
    s.mambo.setPose(s.robot.x, s.robot.y, Math.PI / 2 - s.robot.yaw, 0, true);
    this.updateLocalGlobalRibbon();

    this.syncLocalLidarAndDWA(0, false);
    if (autoStart) {
      this.setBanner(
        s.lidarEnabled
          ? "🚗 出发！观察两只黄金船从「灰色未探测」→ 走进 4.5m 雷达圈瞬间变红锁定 → DWA 平滑绕障！"
          : "⚠️ 已关闭 2D 数字雷达！没有雷达点云感知，局部规划看不见任何黄金船 → 马上撞飞！"
      );
      this.audio.playRoleVoice("mambo", "start", { priority: 3 });
    } else {
      this.setBanner("注意！起点处前方两只黄金船都在 4.5m 雷达视距外（灰色未探测）——出发后走进雷达圈才瞬间标红并触发 DWA 避障！");
    }
  }

  syncLocalLidarAndDWA(dt, isActiveRun = true) {
    const s = this.sim;
    s.lidarCloud.setVisible(s.lidarEnabled);
    s.localWindowFrame.visible = s.lidarEnabled;
    s.localWindowFrame.position.set(s.robot.x, 0.05, s.robot.y);

    if (s.lidarEnabled) {
      s.lastScan = scanLocalLidar2D(s.robot, s.obstacles, s.bounds, {
        rayCount: 180,
        maxRange: s.localLidarRange,
        frameTick: isActiveRun ? Math.floor(this.time * 15) : 0
      });
      s.lidarCloud.update(dt, s.robot.x, s.robot.y, s.lastScan.points, v => v, v => v, true);
    } else {
      s.lastScan = { points: [], dynamicPoints: [], detectedObstacles: [] };
    }

    // 关键教学反馈：只有被数字雷达实际打中的障碍物才变红圈锁定；超出 5.4m 视距或藏在遮挡盲区后的显示灰色“未探测”！
    const seenSet = new Set(s.lastScan.detectedObstacles || []);
    s.obstacles.forEach(o => {
      const seen = s.lidarEnabled && seenSet.has(o);
      const justFound = o.actor.setRadarDetected(seen, {
        seenTag: `📡 ${o.name} · 雷达发现!`,
        unseenTag: `❓ ${o.name} · 未进入雷达`,
        calloutOnDiscover: "📡 雷达锁定障碍!"
      });
      if (justFound && isActiveRun) {
        s.mambo.say("📡 雷达发现阿船！准备绕行！", "#059669", 1.5);
        // 雷达发现先响纯声呐滴声，仅当语音通道空闲时再让诗歌剧轻声惊呼，绝不打断或叠音！
        this.audio.playSfx("radar_ping", { volume: 0.52, cooldownMs: 650, maxDuration: 0.8 });
        this.audio.playRoleVoice("mambo", "alert", { priority: 1, interrupt: false, cooldownMs: 2200, maxDuration: 1.3 });
      }
    });

    if (s.localEnabled && !s.crashed && !s.reachedGoal) {
      s.lastDwa = evaluateDWA(s.robot, s.globalPath, s.lastScan, s.bounds, {
        wObs: s.wObs,
        maxV: s.maxV,
        lidarEnabled: s.lidarEnabled
      });
      this.drawDWATrajectories(s.lastDwa);
    } else if (!isActiveRun) {
      this.drawDWATrajectories(null);
    }
  }

  drawDWATrajectories(dwa) {
    const s = this.sim;
    while (s.trajGroup.children.length > 0) {
      const ch = s.trajGroup.children[0];
      s.trajGroup.remove(ch);
      disposeObject3D(ch);
    }
    if (!dwa || !s.localEnabled) {
      s.bestArcRibbon.clear();
      return;
    }

    let drewBest = false;
    dwa.candidates.forEach(c => {
      if (c.pts.length < 2) return;
      if (c.isBest) {
        s.bestArcRibbon.updatePoints(c.pts.map(p => ({ x: p.x, z: p.y })));
        drewBest = true;
      } else {
        const pts3 = c.pts.map(p => new THREE.Vector3(p.x, c.collided ? 0.21 : 0.17, p.y));
        const geo = new THREE.BufferGeometry().setFromPoints(pts3);
        const mat = new THREE.LineBasicMaterial({
          color: c.collided ? 0xf43f5e : 0x38bdf8,
          transparent: true,
          opacity: c.collided ? 0.85 : 0.48
        });
        s.trajGroup.add(new THREE.Line(geo, mat));
      }
    });
    if (!drewBest) s.bestArcRibbon.clear();
  }

  updateLocal(dt) {
    const s = this.sim;
    const simDt = s.slowMo ? dt * 0.25 : dt;

    if (s.running && !s.crashed) {
      s.obstacles.forEach(o => {
        if (Math.abs(o.vy) > 0.01) {
          o.y += o.vy * simDt;
          if (o.y > o.maxY) { o.y = o.maxY; o.vy = -Math.abs(o.vy); }
          if (o.y < o.minY) { o.y = o.minY; o.vy = Math.abs(o.vy); }
        }
      });

      // 先执行数字激光雷达实测扫描，再将实测点云喂给 DWA！
      this.syncLocalLidarAndDWA(simDt, true);

      if (s.localEnabled && s.lastDwa) {
        const dwa = s.lastDwa;
        s.cmdVel = dwa.cmdVel;
        // 持续更新真实当前速度 (v, w)，保证下一帧动态窗口连贯平滑绝不抽搐！
        s.robot.v = dwa.cmdVel.vx;
        s.robot.w = dwa.cmdVel.wz;
        s.robot.yaw += dwa.cmdVel.wz * simDt;
        s.robot.x = Math.max(s.bounds.minX + 0.58, Math.min(s.bounds.maxX - 0.58, s.robot.x + Math.cos(s.robot.yaw) * dwa.cmdVel.vx * simDt));
        s.robot.y = Math.max(s.bounds.minY + 0.58, Math.min(s.bounds.maxY - 0.58, s.robot.y + Math.sin(s.robot.yaw) * dwa.cmdVel.vx * simDt));
      } else {
        let closest = s.prunedIdx, md = 999;
        for (let i = s.prunedIdx; i < s.globalPath.length; i++) {
          const d = Math.hypot(s.globalPath[i].x - s.robot.x, s.globalPath[i].y - s.robot.y);
          if (d < md) { md = d; closest = i; }
        }
        const tgt = s.globalPath[Math.min(s.globalPath.length - 1, closest + 4)];
        const desiredYaw = Math.atan2(tgt.y - s.robot.y, tgt.x - s.robot.x);
        let diff = desiredYaw - s.robot.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const wz = Math.max(-2.2, Math.min(2.2, diff * 3.6));
        const vx = s.maxV;
        s.robot.v = vx;
        s.robot.w = wz;
        s.cmdVel = { vx, vy: 0, wz };
        s.robot.yaw += wz * simDt;
        s.robot.x += Math.cos(s.robot.yaw) * vx * simDt;
        s.robot.y += Math.sin(s.robot.yaw) * vx * simDt;
        this.drawDWATrajectories(null);
      }

      // 实时裁剪身后全局绿线！
      this.updateLocalGlobalRibbon();

      for (const o of s.obstacles) {
        const dist = Math.hypot(s.robot.x - o.x, s.robot.y - o.y);
        const minContact = 0.58 + o.radius - 0.04;
        if (dist < minContact) {
          s.crashed = true;
          s.running = false;
          // 物理接触边缘弹开，绝不穿进黄金船身体！
          const dx = s.robot.x - o.x, dy = s.robot.y - o.y;
          const dLen = Math.max(0.01, Math.hypot(dx, dy));
          s.robot.x = o.x + (dx / dLen) * (minContact + 0.14);
          s.robot.y = o.y + (dy / dLen) * (minContact + 0.14);
          s.cmdVel = { vx: 0, vy: 0, wz: 0 };
          this.drawDWATrajectories(null);
          this.shake(0.65);
          s.mambo.triggerBonk(s.lidarEnabled ? "💥 关了避障创飞阿船！" : "💥 没开雷达根本看不见阿船！", { offsetX: -0.82 });
          o.actor.say("🚀 阿船飞踢正中！", "#ef5b6c", 2.2, { offsetX: 0.82, offsetY: 0.28 });
          this.particles.burst((s.robot.x + o.x) * 0.5, 0.85, (s.robot.y + o.y) * 0.5, { count: 34 });
          // 撞飞瞬间仅播放黄金船专属飞踢语音 + 爆炸音效，彻底消灭多角色叠音！
          this.audio.playSfxThenVoice("boom", "goldship", "taunt", {
            sfxVolume: 0.68,
            sfxMaxDuration: 1.3,
            voiceDelayMs: 90,
            voiceMaxDuration: 1.9,
            priority: 4
          });
          this.setBanner(
            s.lidarEnabled
              ? "💥 蓝圈撞进阿船红圈！没开局部避障直接创飞，快开启【DWA 局部规划】再试一次！"
              : "💥 关闭数字雷达 → 局部规划变盲人，直接撞上黄金船！局部规划必须依赖雷达实时点云！"
          );
          this.unlockGoal(0);
          break;
        }
      }

      const goalPt = s.globalPath[s.globalPath.length - 1];
      if (!s.crashed && Math.hypot(s.robot.x - goalPt.x, s.robot.y - goalPt.y) < 0.9) {
        s.running = false;
        s.reachedGoal = true;
        s.cmdVel = { vx: 0, vy: 0, wz: 0 };
        s.globalRibbon.clear();
        this.drawDWATrajectories(null);
        s.mambo.triggerHappy("✨ 雷达+DWA 丝滑冲线！");
        this.particles.burst(goalPt.x, 1.0, goalPt.y, { count: 38 });
        this.audio.playSfxThenVoice("victory", "mambo", "happy", {
          sfxVolume: 0.52,
          sfxMaxDuration: 2.1,
          voiceDelayMs: 260,
          voiceMaxDuration: 2.2,
          priority: 4
        });
        this.setBanner("🎉 丝滑通关！2D 数字雷达点云实时感知黄金船 → DWA 平滑绕障回归绿线，输出 cmd_vel！");
      }
    } else {
      // 静止/待命时也让数字雷达点云与预览弧线实时刷新（空投阿船立刻能看到红点云和红弧线！）
      this.syncLocalLidarAndDWA(dt, false);
    }

    s.mambo.setPose(s.robot.x, s.robot.y, Math.PI / 2 - s.robot.yaw, s.running ? s.cmdVel.vx : 0);
    s.mambo.update(dt);
    s.obstacles.forEach(o => {
      const targetYaw = Math.abs(o.vy) < 0.01 ? 0 : (o.vy >= 0 ? 0 : Math.PI);
      o.actor.setPose(o.x, o.y, targetYaw, s.running ? Math.abs(o.vy) : 0);
      o.actor.update(dt);
    });

    const killed = s.lastDwa ? s.lastDwa.candidates.filter(c => c.collided).length : 0;
    const total = s.lastDwa ? s.lastDwa.candidates.length : 17;
    const dynPts = s.lastScan ? s.lastScan.dynamicPoints.length : 0;
    this.cmdVelDisplay = { vx: s.cmdVel.vx, wz: s.cmdVel.wz, killed, total };
    this.hudMetrics = [
      { label: "cmd_vel vx", val: `${s.cmdVel.vx.toFixed(2)} m/s`, highlight: true },
      { label: "cmd_vel wz", val: `${s.cmdVel.wz.toFixed(2)} rad/s`, highlight: Math.abs(s.cmdVel.wz) > 0.35 },
      { label: "雷达红点 / 淘汰", val: s.lidarEnabled ? `${dynPts}点 · ${killed}/${total}线` : "雷达已关" }
    ];
  }

  // =========================================================================
  // 一键自动演播（事件驱动导演：严格等当前幕跑完 + 语音播完 + 从容留白再切下一幕！）
  // =========================================================================
  runAutoDemo(onComplete = null) {
    this.stopAutoDemo(false);
    this.autoDemoRunning = true;
    const runId = (this.autoDemoRunId = (this.autoDemoRunId || 0) + 1);
    this.autoDemoTimer = [];
    const alive = () => this.autoDemoRunning && this.autoDemoRunId === runId;

    const waitMs = (ms) => new Promise(resolve => {
      if (!alive()) { resolve(false); return; }
      const id = setTimeout(() => {
        if (this.autoDemoTimer) this.autoDemoTimer = this.autoDemoTimer.filter(t => t !== id);
        resolve(alive());
      }, ms);
      this.autoDemoTimer.push(id);
    });

    // 等待条件满足（以仿真时间 this.time 计保底上限，低帧率录屏时也绝不会中途强切！），再留足观看与台词播完的留白时间！
    const waitUntil = (pred, { minSimSec = 0, maxSimSec = 24, dwellMs = 2600 } = {}) => new Promise(resolve => {
      const startSimT = this.time;
      const poll = () => {
        if (!alive()) { resolve(false); return; }
        const simElapsed = this.time - startSimT;
        if ((simElapsed >= minSimSec && pred()) || simElapsed >= maxSimSec) {
          if (dwellMs <= 0) { resolve(true); return; }
          waitMs(dwellMs).then(ok => {
            if (!ok) { resolve(false); return; }
            // 若留白结束时角色台词刚好还在尾声，再多给最多 1.2s 等语音自然收尾，绝不生硬掐断！
            if (!this.audio.isVoicePlaying()) { resolve(true); return; }
            const vStart = performance.now();
            const pollVoice = () => {
              if (!alive()) { resolve(false); return; }
              if (!this.audio.isVoicePlaying() || performance.now() - vStart >= 1200) {
                waitMs(260).then(resolve);
                return;
              }
              const vid = setTimeout(() => {
                if (this.autoDemoTimer) this.autoDemoTimer = this.autoDemoTimer.filter(t => t !== vid);
                pollVoice();
              }, 120);
              this.autoDemoTimer.push(vid);
            };
            pollVoice();
          });
          return;
        }
        const id = setTimeout(() => {
          if (this.autoDemoTimer) this.autoDemoTimer = this.autoDemoTimer.filter(t => t !== id);
          poll();
        }, 120);
        this.autoDemoTimer.push(id);
      };
      poll();
    });

    const syncUI = () => {
      if (this.callbacks && this.callbacks.onStateUpdate) {
        this.callbacks.onStateUpdate(this.getModeSummary());
      }
    };

    const runSequence = async () => {
      syncUI();

      if (this.mode === "tf") {
        this.initTfMode();
        const s = this.sim;
        // 第一幕：纯里程计打滑漂移（关闭 map->odom）
        s.slipEnabled = true;
        s.localizationEnabled = false;
        s.laserYawOffsetDeg = 0;
        this.setBanner("① 关闭 map→odom 定位校正 + 开启轮子打滑：看蓝线(里程计推算)如何逐渐飘离粉线(诗歌剧真车)！");
        syncUI();
        if (!(await waitMs(1800))) return;
        this.startTfRun({ reset: true });
        if (!(await waitUntil(() => this.sim && this.sim.finished, { minSimSec: 1.2, maxSimSec: 16, dwellMs: 3000 }))) return;

        // 第二幕：模拟实车第一大坑——雷达 URDF 外参安装偏角 +30°！
        s.slipEnabled = false;
        s.localizationEnabled = true;
        s.laserYawOffsetDeg = 30;
        this.startTfRun({ reset: true });
        this.setBanner("② 模拟雷达装歪 (+30°)：看右屏！歪斜点云在导航地图上实时刷出斜墙障碍，规划绿线被迫弯曲绕避假墙直至困停/撞墙！");
        syncUI();
        if (!(await waitUntil(() => this.sim && this.sim.finished, { minSimSec: 1.2, maxSimSec: 16, dwellMs: 3000 }))) return;

        // 第三幕：外参归零 + 开启 map->odom 绿色闭环补偿，精准冲线！
        s.slipEnabled = true;
        s.localizationEnabled = true;
        s.laserYawOffsetDeg = 0;
        this.setBanner("③ 雷达外参归零 + 开启 map→odom 闭环校正：绿色补偿向量实时吸收打滑，真车与点云完美贴墙冲线！");
        syncUI();
        if (!(await waitMs(1500))) return;
        this.startTfRun({ reset: true });
        if (!(await waitUntil(() => this.sim && this.sim.finished, { minSimSec: 1.2, maxSimSec: 16, dwellMs: 3200 }))) return;
      } else if (this.mode === "slam") {
        this.initSlamMode("slam");
        syncUI();
        // 第一幕：SLAM 从 0% 迷雾实时巡航建图
        if (!(await waitMs(1600))) return;
        this.startSlamAutoRun();
        if (!(await waitUntil(() => this.sim && (!this.sim.running || this.sim.slamStats.coveragePct >= 92), { minSimSec: 2.0, maxSimSec: 26, dwellMs: 3000 }))) return;

        // 第二幕：切到 AMCL 原地静止全局重定位（车子不动，360 颗粒子逐轮发射虚拟射线比对并原地锁定帝王！）
        this.setSlamSubMode("amcl", false);
        syncUI();
        if (!(await waitMs(1600))) return;
        this.startSlamAutoRun();
        if (!(await waitUntil(() => this.sim && (!this.sim.amclStaticAuto || (this.sim.amclStats && this.sim.amclStats.converged)), { minSimSec: 1.8, maxSimSec: 18, dwellMs: 2800 }))) return;

        // 第三幕：黄金船绑架测试（帝王原地不动）-> 粒子似然暴跌 -> 自动重撒并原地重新锁定！
        this.triggerAmclKidnap();
        syncUI();
        if (!(await waitUntil(() => this.sim && (!this.sim.amclStaticAuto || (this.sim.amclStats && this.sim.amclStats.converged)), { minSimSec: 1.8, maxSimSec: 18, dwellMs: 3200 }))) return;
      } else if (this.mode === "bt_recovery") {
        this.initBtRecoveryMode("ghost");
        const s = this.sim;
        // 第一幕：关闭恢复行为 + 幽灵残影卡死 -> 报错永久中止！
        s.recoveryEnabled = false;
        this.setupBtScenario("ghost", false);
        this.setBanner("① 关闭 BT 恢复行为：遇到局部地图残留的红色幽灵块，导航直接永久报错 Aborted！");
        syncUI();
        if (!(await waitMs(1700))) return;
        this.startBtRun();
        if (!(await waitUntil(() => this.sim && this.sim.phase === "failed", { minSimSec: 0.8, maxSimSec: 10, dwellMs: 3000 }))) return;

        // 第二幕：开启恢复行为 + 幽灵残影 -> ClearCostmap 一键清障复活！
        s.recoveryEnabled = true;
        this.setupBtScenario("ghost", false);
        this.setBanner("② 开启 Nav2 行为树恢复：看 BT 自动触发 ClearEntireCostmap 抹掉幽灵残影并重规划过门！");
        syncUI();
        if (!(await waitMs(1600))) return;
        this.startBtRun();
        if (!(await waitUntil(() => this.sim && this.sim.phase === "done", { minSimSec: 1.5, maxSimSec: 18, dwellMs: 2900 }))) return;

        // 第三幕：死胡同贴墙卡死 -> BackUp 倒车 -> Spin 360° 扫码 -> 绕行冲线！
        this.setupBtScenario("deadend", false);
        this.setBanner("③ 进阶脱困【死胡同卡死】：看 BT 自动串联 BackUp 倒车 → Spin 360° 重扫 → 重规划绕行冲线！");
        syncUI();
        if (!(await waitMs(1700))) return;
        this.startBtRun();
        if (!(await waitUntil(() => this.sim && this.sim.phase === "done", { minSimSec: 2.0, maxSimSec: 22, dwellMs: 3200 }))) return;
      } else if (this.mode === "costmap") {
        this.initCostmapMode();
        this.setBanner("① 先看反面教材：关闭高代价区与雷达动态层，只看黑白静态墙 → 盲冲中路捷径！");
        syncUI();
        if (!(await waitMs(1500))) return;

        this.startCostmapCrashDemo();
        syncUI();
        if (!(await waitUntil(() => this.sim && this.sim.crashed, { maxSimSec: 8, dwellMs: 3000 }))) return;

        // 第二幕：单独开启高代价危险区 Layer (155)，留足时间让观众看清路线从直线瞬间大改道！
        const s = this.sim;
        s.carRunMode = "idle";
        s.crashed = false;
        s.enableDangerLayer = true;
        s.enableDynamicLayer = false;
        s.lidarEnabled = false;
        this.rebuildCostmapStaticVisuals();
        this.planCostmapPath(true);
        syncUI();
        this.setBanner("② 开启高代价区 Layer (Cost=155 橙色减速区)：虽然不是墙，但太贵了 → 路线瞬间主动改道绕开！");
        this.audio.playSfxThenVoice("wow", "mambo", "curious", {
          sfxVolume: 0.6,
          sfxMaxDuration: 1.0,
          voiceDelayMs: 180,
          priority: 2,
          interrupt: false
        });
        if (!(await waitMs(4800))) return;

        // 第三幕：开启全三层 + 8.4格数字雷达，完整跑完礼让与冲线全程！
        this.setCameraPreset([0, 14.5, 12.2], [0.5, 0, 0]);
        this.startCostmapSafeDemo();
        syncUI();
        if (!(await waitUntil(() => this.sim && this.sim.carRunMode === "idle", { minSimSec: 2.5, maxSimSec: 22, dwellMs: 3000 }))) return;
      } else if (this.mode === "inflation") {
        this.initInflationMode();
        const s = this.sim;

        // 第一幕：膨胀 = 0，先停 1.6s 看清零膨胀贴墙路线，再出发刮墙并留足观看时间！
        s.robotRadius = 0.0; s.inflationRadius = 0.0;
        this.recomputeInflation(true);
        this.setBanner("① 膨胀 = 0：把机器人当成没宽度的点贴墙抄近道 → 观察底盘蓝圈是否真实刮墙！");
        syncUI();
        if (!(await waitMs(1600))) return;
        this.startInflationRun();
        if (!(await waitUntil(() => this.sim && !this.sim.running, { minSimSec: 0.6, maxSimSec: 10, dwellMs: 2900 }))) return;

        // 第二幕：黄金居中膨胀坡，先停 1.8s 展示 3D 蓝紫渐变坡，再完整跑过 6 格窄门直到冲线！
        s.robotRadius = 1.25; s.inflationRadius = 4.2; s.costScaling = 0.85;
        this.recomputeInflation(true);
        this.setBanner("② 细腻 3D 势能膨胀坡展开：路径自动居中远离墙角，准备丝滑穿过 6 格窄门！");
        syncUI();
        if (!(await waitMs(1800))) return;
        this.startInflationRun();
        if (!(await waitUntil(() => this.sim && !this.sim.running, { minSimSec: 1.2, maxSimSec: 16, dwellMs: 3000 }))) return;

        // 第三幕：膨胀过大把窄门焊死，先停 1.8s 看清深紫致命区合体，再触发 NO PATH 报错！
        s.robotRadius = 3.1; s.inflationRadius = 5.4; s.costScaling = 0.5;
        this.recomputeInflation(true);
        this.setBanner("③ 膨胀半径拉满 (5.4 格)：注意看左右墙的深紫致命区在 6 格窄门正中合体焊死！");
        syncUI();
        if (!(await waitMs(1800))) return;
        this.startInflationRun();
        if (!(await waitMs(3400))) return;
      } else if (this.mode === "global") {
        // 🧬 五代客观技术演进同图连播：固定切到“五代总考场 (evolution)”确保泥潭+斜角+曲率全部指标与解说 100% 一致！
        const targetPreset = "evolution";
        this.globalEvoRecords[targetPreset] = {};
        this.globalLastSinglePath = null;

        const stages = [
          {
            algo: "bfs", keepGhost: false, unlock: -1, dwellMs: 2800,
            banner: "【1代 BFS · 1959】无权图广度搜索基线：不看代价也不看方向，盲扫全图还一头扎进泥潭！"
          },
          {
            algo: "dijkstra", keepGhost: true, unlock: -1, dwellMs: 2800,
            banner: "【迭代① → 2代 Dijkstra · 1959】引入代价权重 g(n)：路线立刻跳出泥潭 (代价 68→20)，但无启发仍四周盲扩！"
          },
          {
            algo: "astar", keepGhost: true, unlock: 0, dwellMs: 2800,
            banner: "【迭代② → 3代 A* · 1968】引入启发式 h(n)：同等最优下探索骤降 4.1×，但仍锁死在 45° 栅格锯齿！"
          },
          {
            algo: "theta_star", keepGhost: true, unlock: 1, dwellMs: 2800,
            banner: "【迭代③ → 4代 Theta* · 2007】引入视线直连 LOS：对照灰线锯齿，任意角度拉直斜线且路程更短！"
          },
          {
            algo: "hybrid_astar", keepGhost: true, unlock: 2, dwellMs: 3200,
            banner: "【迭代④ → 5代 Hybrid A* · 2008】引入 (x,y,θ) 连续曲率搜索树：消灭尖折角，输出实车可直接跟踪的平滑圆弧！"
          }
        ];

        for (let i = 0; i < stages.length; i++) {
          const st = stages[i];
          this.initGlobalMode({ algoMode: st.algo, preset: targetPreset, speed: 2.5, keepGhost: st.keepGhost });
          if (i === 0) this.resetCamera();
          this.setBanner(st.banner);
          syncUI();

          // 每代开跑前留 1.5s 让观众读懂本代升级点 & 看清上一代灰线！
          if (!(await waitMs(1500))) return;
          this.startGlobalRace(st.keepGhost);

          // 严格等到当前代际真正搜完并跑过终点线（再留足 2.8s~3.2s 播完台词 + 看右侧五代迭代榜！）
          if (!(await waitUntil(
            () => this.sim && this.sim.boards && this.sim.boards[0] && (this.sim.boards[0].finished || this.sim.boards[0].noPathNotified),
            { minSimSec: 1.0, maxSimSec: 22, dwellMs: st.dwellMs }
          ))) return;
          if (st.unlock >= 0) this.unlockGoal(st.unlock);
        }
      } else if (this.mode === "local") {
        this.initLocalMode();
        const s = this.sim;

        // 第一幕：关闭雷达，先停 1.8s 看清前方两只灰色「未进入雷达」黄金船，再盲冲撞飞！
        s.lidarEnabled = false;
        s.localEnabled = true;
        s.slowMo = false;
        this.resetLocalRace(false);
        this.setBanner("① 关闭数字雷达：没了雷达点云，DWA 根本看不见前方两只黄金船 → 准备发车看盲撞后果！");
        syncUI();
        if (!(await waitMs(1800))) return;

        this.resetLocalRace(true);
        if (!(await waitUntil(() => this.sim && this.sim.crashed, { minSimSec: 0.6, maxSimSec: 8, dwellMs: 3000 }))) return;

        // 第二幕：开启 4.5m 数字雷达 + 0.25x 慢动作近景特写，留足时间看清雷达锁红 + 红线淘汰 + 平滑绕开 1 号黄金船！
        s.lidarEnabled = true;
        s.localEnabled = true;
        s.slowMo = true;
        this.resetLocalRace(false);
        this.setCameraPreset([-3.4, 9.2, 8.8], [-1.5, 0.3, 0.3]);
        this.setBanner("② 开启 4.5m 数字雷达 + 0.25x 慢动作特写！注意看黄金船走进雷达圈瞬间锁红 → 红弧线淘汰、金线丝滑绕障！");
        this.unlockGoal(1);
        syncUI();
        if (!(await waitMs(1500))) return;

        this.resetLocalRace(true);
        // 慢动作持续到诗歌剧真正发现并绕过 1 号黄金船（x >= -0.6，约 7.5s~8.5s），绝不半途切走！
        if (!(await waitUntil(
          () => this.sim && (this.sim.crashed || !this.sim.running || this.sim.robot.x >= -0.6),
          { minSimSec: 5.5, maxSimSec: 11, dwellMs: 0 }
        ))) return;

        // 第三幕：恢复 1.0x 全速与全景视角，完整绕过 2 号黄金船冲过终点线！
        s.slowMo = false;
        this.resetCamera();
        this.setBanner("③ 恢复全速！雷达感知 → 滚动局部窗口 → DWA 输出 cmd_vel (vx, wz)，优雅绕过两只黄金船冲线！");
        syncUI();
        if (!(await waitUntil(() => this.sim && (!this.sim.running || this.sim.crashed), { minSimSec: 1.2, maxSimSec: 16, dwellMs: 3200 }))) return;
      }

      if (!alive()) return;
      this.autoDemoRunning = false;
      syncUI();
      if (onComplete) onComplete();
    };

    runSequence();
  }

  // =========================================================================
  // 鼠标射线点击 3D 小马互动跳跃 & 地板互动
  // =========================================================================
  getClickableStationaryActors() {
    return this.activeActors.filter(
      a => a && a.hitMesh && a.group && a.group.visible && !a.hologram && a.movingSpeed < 0.08 && !a.stuckMode
    );
  }

  pickStationaryActorAtClient(clientX, clientY) {
    const stationary = this.getClickableStationaryActors();
    if (!stationary.length) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    this.pointerNDC.x = (localX / rect.width) * 2 - 1;
    this.pointerNDC.y = -(localY / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // 1. 精确 3D 圆柱体射线命中
    const actorHits = this.raycaster.intersectObjects(stationary.map(a => a.hitMesh), false);
    if (actorHits.length > 0 && actorHits[0].object.userData.actor) {
      return actorHits[0].object.userData.actor;
    }

    // 2. 屏幕空间兜底命中（远俯视角下小马较小，点击躯干 36px 半径内同样丝滑响应！）
    const v = new THREE.Vector3();
    let best = null;
    let bestDist = 36;
    for (const actor of stationary) {
      actor.group.getWorldPosition(v);
      v.y += 0.95 * (actor.baseScale || 1);
      v.project(this.camera);
      if (v.z < -1 || v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * rect.width;
      const sy = (-v.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(localX - sx, localY - sy);
      if (d < bestDist) {
        bestDist = d;
        best = actor;
      }
    }
    return best;
  }

  bindPointerEvents() {
    let downX = 0, downY = 0;
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", e => {
      if (e.button !== 0) return;
      downX = e.clientX;
      downY = e.clientY;
    });
    el.addEventListener("pointerup", e => {
      if (e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      this.handleStageClick(e);
    });
    el.addEventListener("pointermove", e => {
      if (e.buttons !== 0) return;
      const hit = this.pickStationaryActorAtClient(e.clientX, e.clientY);
      el.style.cursor = hit ? "pointer" : "";
    });
  }

  handleStageClick(e) {
    // 优先检测是否点击了处于非移动（静止）状态的小马：触发元气跳跃 + 角色专属语音 + 星星特效！
    const clickedActor = this.pickStationaryActorAtClient(e.clientX, e.clientY);
    if (clickedActor) {
      clickedActor.triggerJump();
      const wp = new THREE.Vector3();
      clickedActor.group.getWorldPosition(wp);
      this.particles.burst(wp.x, 0.35, wp.z, { count: 20, colors: [clickedActor.meta.color, 0xfde047, 0xffffff] });
      this.audio.playRoleVoice(clickedActor.role, "happy", { priority: 3, cooldownMs: 280 });
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const targets = [];
    if (this.mode === "global" && this.sim) {
      this.sim.boards.forEach(b => targets.push(b.hitPlane));
    } else if (this.floorHitPlane) {
      targets.push(this.floorHitPlane);
    }
    const hits = this.raycaster.intersectObjects(targets, false);
    if (!hits.length) return;
    const pt = hits[0].point;

    if (this.mode === "costmap") {
      const s = this.sim;
      const c = Math.floor(pt.x / s.CELL + s.COLS / 2);
      const r = Math.floor(pt.z / s.CELL + s.ROWS / 2);
      if (r >= 0 && r < s.ROWS && c >= 0 && c < s.COLS && !(r === s.goalCell.r && c === s.goalCell.c) && !(r === s.startCell.r && c === s.startCell.c)) {
        if (s.brushMode === "wall") {
          s.staticGrid[r][c] = s.staticGrid[r][c] === COST_LETHAL ? COST_FREE : COST_LETHAL;
          if (s.staticGrid[r][c] === COST_LETHAL) s.dangerGrid[r][c] = COST_FREE;
        } else if (s.brushMode === "danger") {
          if (s.staticGrid[r][c] !== COST_LETHAL) {
            s.dangerGrid[r][c] = s.dangerGrid[r][c] >= 120 ? COST_FREE : COST_DANGER_ZONE;
          }
        } else {
          s.staticGrid[r][c] = COST_FREE;
          s.dangerGrid[r][c] = COST_FREE;
        }
        this.rebuildCostmapStaticVisuals();
        this.planCostmapPath(false);
        this.audio.playSfx("radar_ping", { volume: 0.36, cooldownMs: 180, maxDuration: 0.45 });
        this.unlockGoal(2);
      }
    } else if (this.mode === "inflation") {
      const s = this.sim;
      const c = Math.floor(pt.x / s.CELL + s.COLS / 2);
      const r = Math.floor(pt.z / s.CELL + s.ROWS / 2);
      if (r >= 0 && r < s.ROWS && c >= 0 && c < s.COLS && !(r === s.startCell.r && c === s.startCell.c) && !(r === s.goalCell.r && c === s.goalCell.c)) {
        s.baseGrid[r][c] = s.baseGrid[r][c] === COST_LETHAL ? COST_FREE : COST_LETHAL;
        this.rebuildInflationWalls();
        this.recomputeInflation(false);
      }
    } else if (this.mode === "global") {
      const s = this.sim;
      const hitBoard = s.boards.find(b => b.hitPlane === hits[0].object) || s.boards[0];
      const c = Math.floor((pt.x - hitBoard.offsetX) / s.CELL + s.COLS / 2);
      const r = Math.floor(pt.z / s.CELL + s.ROWS / 2);
      if (r >= 0 && r < s.ROWS && c >= 0 && c < s.COLS && !(r === s.start.r && c === s.start.c) && !(r === s.goal.r && c === s.goal.c)) {
        s.baseGrid[r][c] = s.baseGrid[r][c] === COST_LETHAL ? COST_FREE : COST_LETHAL;
        this.globalEvoRecords[s.preset] = {};
        this.rebuildGlobalBoards(false);
        if (this.callbacks.onEvoUpdate) this.callbacks.onEvoUpdate(s.preset, {}, s.algoMode);
      }
    } else if (this.mode === "local") {
      const s = this.sim;
      // 防止空投黄金船直接刷在诗歌剧或终点旗帜身体里面导致穿模！
      let sx = Math.max(s.bounds.minX + 1.1, Math.min(s.bounds.maxX - 1.5, pt.x));
      let sz = Math.max(s.bounds.minY + 1.0, Math.min(s.bounds.maxY - 1.0, pt.z));
      if (Math.hypot(sx - s.robot.x, sz - s.robot.y) < 1.85) {
        sx = Math.min(s.bounds.maxX - 1.6, s.robot.x + 2.4);
      }
      const ob = this.spawnGoldshipObstacle(sx, sz, (Math.random() > 0.5 ? 1 : -1) * 1.1, "野生黄金船!");
      ob.actor.say("🤪 空降挡路！", "#ef5b6c", 1.8);
      this.particles.burst(sx, 0.7, sz, { count: 16, colors: [0xef5b6c, 0xf7c948] });
      this.audio.playRoleVoice("goldship", "curious", { priority: 2, cooldownMs: 320 });
      this.unlockGoal(2);
      if (!s.running && !s.crashed) {
        this.syncLocalLidarAndDWA(0, false);
      }
    } else if (this.handleExtraStageClick) {
      this.handleExtraStageClick(pt);
    }
  }

  renderHudOverlay() {
    const ctx = this.hudCtx;
    const w = this.hudCanvas.width;
    const h = this.hudCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // 双地图开启时，将 /tf、/cmd_vel、Behavior Tree 实时监控卡片智能停靠到右侧深色 RViz 面板下方（彻底告别任何底部按钮栏重叠！）
    const hasHudCard = (this.mode === "local" && this.cmdVelDisplay) ||
      (this.mode === "tf" && this.sim && this.sim.tfState) ||
      (this.mode === "bt_recovery" && this.sim && this.sim.btNodes);
    const dockInNavMap = !!(this.dualMapOpen && this.navMapHudCanvas && this.navMapHudWrap);

    if (this.navMapHudWrap) {
      this.navMapHudWrap.classList.toggle("visible", dockInNavMap && !!hasHudCard);
    }

    let cardCtx = ctx;
    let cardW = w;
    let cardH = h;
    let docked = false;
    if (dockInNavMap && hasHudCard) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = this.navMapHudCanvas.getBoundingClientRect();
      const cw = Math.max(300, Math.round(rect.width || 344));
      const ch = Math.max(134, Math.round(rect.height || 142));
      if (this.navMapHudCanvas.width !== Math.round(cw * dpr) || this.navMapHudCanvas.height !== Math.round(ch * dpr)) {
        this.navMapHudCanvas.width = Math.round(cw * dpr);
        this.navMapHudCanvas.height = Math.round(ch * dpr);
      }
      cardCtx = this.navMapHudCanvas.getContext("2d");
      cardCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cardCtx.clearRect(0, 0, cw, ch);
      cardW = cw;
      cardH = ch;
      docked = true;
    }

    if (this.mode === "local" && this.cmdVelDisplay) {
      const { vx, wz } = this.cmdVelDisplay;
      const pw = docked ? cardW - 4 : 250;
      const ph = docked ? cardH - 4 : 114;
      const px = docked ? 2 : 18;
      const py = docked ? 2 : h - ph - 126;

      cardCtx.save();
      cardCtx.fillStyle = "rgba(255, 255, 255, 0.96)";
      cardCtx.strokeStyle = "#eedcd8";
      cardCtx.lineWidth = 2;
      this.roundRect(cardCtx, px, py, pw, ph, 16);
      cardCtx.fill();
      cardCtx.stroke();

      const cx = px + (docked ? 86 : 68), cy = py + (docked ? 86 : 76), rad = docked ? 46 : 42;
      cardCtx.lineWidth = 10;
      const grad = cardCtx.createLinearGradient(cx - rad, cy, cx + rad, cy);
      grad.addColorStop(0, "#5ca8e6");
      grad.addColorStop(0.5, "#e8dce0");
      grad.addColorStop(1, "#ec7492");
      cardCtx.strokeStyle = grad;
      cardCtx.beginPath();
      cardCtx.arc(cx, cy, rad, Math.PI, 0, false);
      cardCtx.stroke();

      const clampedW = Math.max(-2.5, Math.min(2.5, wz));
      const pAng = -Math.PI / 2 + (clampedW / 2.5) * (Math.PI * 0.48);
      cardCtx.strokeStyle = "#3b2d2f";
      cardCtx.lineWidth = 3.5;
      cardCtx.lineCap = "round";
      cardCtx.beginPath();
      cardCtx.moveTo(cx, cy);
      cardCtx.lineTo(cx + Math.cos(pAng) * (rad - 4), cy + Math.sin(pAng) * (rad - 4));
      cardCtx.stroke();

      cardCtx.fillStyle = "#ec7492";
      cardCtx.beginPath();
      cardCtx.arc(cx, cy, 5.5, 0, Math.PI * 2);
      cardCtx.fill();

      cardCtx.fillStyle = "#7d686b";
      cardCtx.font = "700 11px 'Microsoft YaHei', sans-serif";
      cardCtx.textAlign = "center";
      cardCtx.fillText("转向 wz", cx, py + (docked ? 112 : 98));

      const tx = px + (docked ? 164 : 126);
      cardCtx.textAlign = "left";
      cardCtx.fillStyle = "#ec7492";
      cardCtx.font = "900 13.5px Consolas, monospace";
      cardCtx.fillText("/cmd_vel", tx, py + 30);

      cardCtx.fillStyle = "#3b2d2f";
      cardCtx.font = "800 17px Consolas, monospace";
      cardCtx.fillText(`vx: ${vx.toFixed(2)}`, tx, py + 60);
      cardCtx.fillText(`wz: ${wz >= 0 ? "+" : ""}${wz.toFixed(2)}`, tx, py + 88);

      cardCtx.fillStyle = "#9a8286";
      cardCtx.font = "700 11px 'Microsoft YaHei', sans-serif";
      cardCtx.fillText("发给电控底盘的速度", tx, py + 114);
      cardCtx.restore();
    }

    if (this.renderExtraHudOverlay) {
      this.renderExtraHudOverlay(cardCtx, cardW, cardH, docked);
    }

    if (this.recordingOverlay && this.hudBannerText) {
      ctx.save();
      ctx.font = "800 18px 'Microsoft YaHei UI', sans-serif";
      const txt = this.hudBannerText;
      const tw = Math.min(w - 80, ctx.measureText(txt).width + 44);
      const bx = (w - tw) / 2;
      const by = 18;
      ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
      ctx.strokeStyle = "#f2b8c7";
      ctx.lineWidth = 2;
      this.roundRect(ctx, bx, by, tw, 44, 22);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#3b2d2f";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, w / 2, by + 23, tw - 28);
      ctx.restore();
    }
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  getModeSummary() {
    return { mode: this.mode, metrics: this.hudMetrics, sim: this.sim };
  }

  getWebglCanvas() {
    return this.renderer.domElement;
  }

  animate() {
    requestAnimationFrame(() => this.animate());
    const now = performance.now() / 1000;
    const dt = Math.min(0.05, this._lastT ? now - this._lastT : 0.016);
    this._lastT = now;
    this.time += dt;

    if (this.env) {
      this.env.update(dt, this.time);
    }

    if (this.camLerpActive) {
      this.camera.position.lerp(this.camTargetPos, Math.min(1, dt * 4.2));
      this.controls.target.lerp(this.camTargetLook, Math.min(1, dt * 4.5));
      if (this.camera.position.distanceTo(this.camTargetPos) < 0.06) {
        this.camLerpActive = false;
      }
    }
    this.controls.update();

    if (this.mode === "tf") this.updateTf(dt);
    else if (this.mode === "slam") this.updateSlam(dt);
    else if (this.mode === "costmap") this.updateCostmap(dt);
    else if (this.mode === "inflation") this.updateInflation(dt);
    else if (this.mode === "global") this.updateGlobal(dt);
    else if (this.mode === "local") this.updateLocal(dt);
    else if (this.mode === "bt_recovery") this.updateBtRecovery(dt);

    this.particles.update(dt);

    let sx = 0, sy = 0;
    if (this.shakeAmp > 0.01) {
      sx = (Math.random() - 0.5) * this.shakeAmp;
      sy = (Math.random() - 0.5) * this.shakeAmp;
      this.camera.position.x += sx;
      this.camera.position.y += sy;
      this.shakeAmp *= Math.pow(0.04, dt);
    }

    this.renderer.render(this.scene, this.camera);
    if (sx || sy) {
      this.camera.position.x -= sx;
      this.camera.position.y -= sy;
    }

    this.renderHudOverlay();
    if (this.dualMapOpen && this.navMapRenderer) {
      this.navMapRenderer.render(this);
    }

    if (!this._uiSyncT || now - this._uiSyncT > 0.15) {
      this._uiSyncT = now;
      if (this.callbacks.onMetrics) this.callbacks.onMetrics(this.hudMetrics);
    }
  }
}

// 挂载新增 3 大 Nav2 完整链路模块（EP.01 TF坐标树 / EP.02 SLAM+AMCL / EP.07 行为树脱困）
installExtraNavModes(NavWorld3D, {
  DynamicPathRibbon,
  LidarPointCloud3D,
  createGoalFlag,
  buildWallInstancedGroup,
  buildRemainingWorldPts,
  disposeObject3D
});
