// 3D 赛马娘 Q 版角色实体工厂（模型空间统一骨骼驱动 + 官方 4x8 眼睛表情图集 + 平滑转向 + SkeletonUtils 独立克隆）
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { VRMLoaderPlugin } from "@pixiv/three-vrm";

const ROLE_META = {
  mambo: {
    name: "诗歌剧",
    badge: "曼波",
    color: 0x5ca8e6,
    hex: "#5ca8e6",
    eyeVSign: 1,
    sprites: {
      normal: "./assets/sprites/mambo_normal.png",
      bonk: "./assets/sprites/mambo_bonk.png",
      happy: "./assets/sprites/mambo_happy.png"
    }
  },
  teio: {
    name: "东海帝王",
    badge: "帝王",
    color: 0xec7492,
    hex: "#ec7492",
    eyeVSign: -1,
    sprites: {
      normal: "./assets/sprites/teio_normal.png",
      shock: "./assets/sprites/teio_shock.png",
      bonk: "./assets/sprites/teio_shock.png",
      happy: "./assets/sprites/teio_normal.png"
    }
  },
  goldship: {
    name: "黄金船",
    badge: "阿船",
    color: 0xef5b6c,
    hex: "#ef5b6c",
    eyeVSign: 1,
    sprites: {
      normal: "./assets/sprites/goldship_normal.png",
      bonk: "./assets/sprites/goldship_normal.png",
      happy: "./assets/sprites/goldship_normal.png"
    }
  }
};

// 查找骨骼（同时兼容无后缀如 Arm_L 与带数字后缀如 Arm_L_079 / Arm_R_00）
function findBoneByPrefix(root, prefix) {
  let exact = null;
  let prefixed = null;
  const re = new RegExp(`^${prefix}(_\\d+)?$`, "i");
  root.traverse(obj => {
    if (!obj.name) return;
    if (obj.name.toLowerCase() === prefix.toLowerCase()) exact = obj;
    else if (!prefixed && re.test(obj.name)) prefixed = obj;
  });
  return exact || prefixed;
}

// 统一美化赛马娘 Q 版材质为明亮清透的日系动漫赛璐璐观感
function tuneAnimeMaterials(root) {
  const eyeTextures = [];
  root.traverse(obj => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const clonedMats = mats.map(mat => {
      if (!mat) return mat;
      const m = mat.clone();
      const lname = (m.name || obj.name || "").toLowerCase();

      if (lname === "transparent") {
        m.visible = false;
        return m;
      }

      if (m.map) {
        m.map.colorSpace = THREE.SRGBColorSpace;
        if (lname.includes("eye") && !lname.includes("eyebrow")) {
          const eyeTex = m.map.clone();
          eyeTex.needsUpdate = true;
          eyeTex.wrapS = THREE.RepeatWrapping;
          eyeTex.wrapT = THREE.RepeatWrapping;
          m.map = eyeTex;
          eyeTextures.push(eyeTex);
        }
      }

      if (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) {
        m.roughness = 0.92;
        m.metalness = 0.0;
        if (m.map) {
          m.emissive = new THREE.Color(0xffffff);
          m.emissiveMap = m.map;
          m.emissiveIntensity = 0.28;
        }
      }

      if (lname.includes("cheek") || lname.includes("mayu") || lname.includes("eyebrow")) {
        m.transparent = true;
        m.depthWrite = false;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -2;
      }

      if (lname.includes("eye") || lname.includes("mouth")) {
        m.polygonOffset = true;
        m.polygonOffsetFactor = -1;
      }

      m.side = THREE.DoubleSide;
      m.needsUpdate = true;
      return m;
    });

    obj.material = Array.isArray(obj.material) ? clonedMats : clonedMats[0];
  });
  return eyeTextures;
}

// 角度最短路径平滑插值
function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class ModelRegistry {
  constructor() {
    this.texLoader = new THREE.TextureLoader();
    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.register(parser => new VRMLoaderPlugin(parser));
    this.fbxLoader = new FBXLoader();

    this.textures = new Map();
    this.customModels = new Map();
    this.listeners = new Set();
    this.useCarChassis = false;
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  offChange(fn) {
    this.listeners.delete(fn);
  }

  notifyChange(role) {
    for (const fn of this.listeners) fn(role);
  }

  setUseCarChassis(v) {
    this.useCarChassis = !!v;
    this.notifyChange("all");
  }

  getTexture(url) {
    if (!this.textures.has(url)) {
      const tex = this.texLoader.load(url);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.textures.set(url, tex);
    }
    return this.textures.get(url);
  }

  async preloadSprites() {
    Object.values(ROLE_META).forEach(meta => {
      Object.values(meta.sprites).forEach(url => this.getTexture(url));
    });
  }

  async autoLoadFolderModels() {
    const staticFallbackModels = {
      mambo: "./assets/models/mambo.glb",
      teio: "./assets/models/teio/scene.gltf",
      goldship: "./assets/models/goldship.glb"
    };
    let modelMap = staticFallbackModels;
    try {
      const res = await fetch("./api/assets");
      if (res.ok) {
        const data = await res.json();
        if (data && data.models) {
          modelMap = data.models;
        }
      }
    } catch (_) {
      // GitHub Pages 等纯静态托管环境下无 /api/assets，自动回退内置静态模型清单
    }
    const loaded = {};
    for (const role of ["mambo", "teio", "goldship"]) {
      if (modelMap && modelMap[role]) {
        try {
          const url = modelMap[role];
          const labelName = url.includes("/teio/") ? "tokai_teio_chibi (glTF)" : decodeURIComponent(url.split("/").pop());
          await this.loadModelFromUrl(role, url, labelName);
          loaded[role] = labelName;
        } catch (e) {
          console.warn(`[ModelRegistry] Auto-load ${role} failed:`, e);
        }
      }
    }
    return loaded;
  }

  async loadModelFromFile(role, file) {
    const ext = file.name.split(".").pop().toLowerCase();
    const url = URL.createObjectURL(file);
    try {
      await this.loadModelFromUrl(role, url, file.name, ext);
    } finally {
      URL.revokeObjectURL(url);
    }
    return file.name;
  }

  async loadModelFromUrl(role, url, fileName = "model.glb", forceExt = null) {
    const cleanUrl = url.split("?")[0];
    const ext = (forceExt || cleanUrl.split(".").pop() || "glb").toLowerCase();
    let root = null;
    let animations = [];
    let isVrm = false;

    if (ext === "fbx") {
      root = await this.fbxLoader.loadAsync(url);
      animations = root.animations || [];
    } else {
      const gltf = await this.gltfLoader.loadAsync(url);
      if (gltf.userData && gltf.userData.vrm) {
        isVrm = true;
        root = gltf.userData.vrm.scene;
        root.rotation.y = Math.PI;
      } else {
        root = gltf.scene;
      }
      animations = gltf.animations || [];
    }

    root.updateMatrixWorld(true);
    const fullBox = new THREE.Box3();
    const bodyBox = new THREE.Box3();
    root.traverse(o => {
      if (o.isMesh && o.geometry) {
        const lname = (o.material && o.material.name ? o.material.name : o.name || "").toLowerCase();
        if (lname === "transparent") return;
        let b;
        if (o.isSkinnedMesh) {
          if (o.skeleton) o.skeleton.update();
          o.computeBoundingBox();
          b = o.boundingBox.clone();
        } else {
          o.geometry.computeBoundingBox();
          b = o.geometry.boundingBox.clone();
        }
        b.applyMatrix4(o.matrixWorld);
        fullBox.union(b);
        if (lname.includes("body") || lname.includes("mbdy")) {
          bodyBox.union(b);
        }
      }
    });
    if (fullBox.isEmpty()) fullBox.setFromObject(root);

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    fullBox.getSize(size);
    // 水平居中优先锚定在躯干/Hip中心（防止长马尾把双脚往前推出圆盘！）
    const hipBone = findBoneByPrefix(root, "Hip");
    if (hipBone) {
      hipBone.getWorldPosition(center);
    } else if (!bodyBox.isEmpty()) {
      bodyBox.getCenter(center);
    } else {
      fullBox.getCenter(center);
    }

    const isTeioGltf = cleanUrl.toLowerCase().includes("scene.gltf");
    const targetH = 1.72;
    const scale = targetH / Math.max(size.y, 0.001);

    const wrapper = new THREE.Group();
    root.scale.multiplyScalar(scale);
    root.position.set(-center.x * scale, -fullBox.min.y * scale, -center.z * scale);
    wrapper.add(root);

    this.customModels.set(role, {
      scene: wrapper,
      animations,
      isVrm,
      isTeioGltf,
      fileName: decodeURIComponent(fileName)
    });
    this.notifyChange(role);
  }

  getCustomModelInfo(role) {
    return this.customModels.get(role) || null;
  }
}

function makePillTexture(text, bgHex, textHex = "#ffffff", borderHex = "#ffffff") {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");

  let fontSize = 42;
  ctx.font = `900 ${fontSize}px 'Microsoft YaHei UI', 'PingFang SC', sans-serif`;
  let tw = ctx.measureText(text).width;
  while (tw > 426 && fontSize > 26) {
    fontSize -= 2;
    ctx.font = `900 ${fontSize}px 'Microsoft YaHei UI', 'PingFang SC', sans-serif`;
    tw = ctx.measureText(text).width;
  }
  const padX = 32;
  const boxW = Math.min(494, Math.max(150, tw + padX * 2));
  const boxH = 82;
  const x = (512 - boxW) / 2;
  const y = (128 - boxH) / 2;
  const r = boxH / 2;

  ctx.save();
  ctx.shadowColor = "rgba(59, 45, 47, 0.25)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = bgHex;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + boxW, y, x + boxW, y + boxH, r);
  ctx.arcTo(x + boxW, y + boxH, x, y + boxH, r);
  ctx.arcTo(x, y + boxH, x, y, r);
  ctx.arcTo(x, y, x + boxW, y, r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.fillStyle = textHex;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 66, boxW - 36);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 复用临时四元数避免 60fps 产生 GC 垃圾
const _qDelta = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _qAxis = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _AX_X = new THREE.Vector3(1, 0, 0);
const _AX_Y = new THREE.Vector3(0, 1, 0);
const _AX_Z = new THREE.Vector3(0, 0, 1);

export class Actor3D {
  constructor(role, registry, { roleTag = "", showLidar = false, scale = 1.0, collisionRadius = 0, hologram = false } = {}) {
    this.role = role;
    this.meta = ROLE_META[role] || ROLE_META.mambo;
    this.registry = registry;
    this.roleTag = roleTag || this.meta.name;
    this.showLidar = showLidar;
    this.baseScale = scale;
    this.collisionRadius = collisionRadius;
    this.hologram = !!hologram;
    this.calloutOffsetX = 0;
    this.calloutOffsetY = 0;

    this.group = new THREE.Group();
    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // 彩色马卡龙圆盘站台
    const padGeo = new THREE.CylinderGeometry(0.46, 0.52, 0.08, 32);
    const padMat = new THREE.MeshStandardMaterial({
      color: this.hologram ? 0x38bdf8 : this.meta.color,
      roughness: 0.35,
      metalness: 0.05,
      transparent: this.hologram,
      opacity: this.hologram ? 0.48 : 1.0
    });
    this.pad = new THREE.Mesh(padGeo, padMat);
    this.pad.position.y = 0.04;
    this.pad.receiveShadow = true;
    this.pad.castShadow = true;
    this.group.add(this.pad);

    // 脚底发光环
    const ringGeo = new THREE.RingGeometry(0.52, 0.64, 36);
    const ringMat = new THREE.MeshBasicMaterial({
      color: this.showLidar ? 0x3ec192 : this.meta.color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.48
    });
    this.glowRing = new THREE.Mesh(ringGeo, ringMat);
    this.glowRing.rotation.x = -Math.PI / 2;
    this.glowRing.position.y = 0.02;
    this.group.add(this.glowRing);

    // 可选真实物理碰撞半径可视化圆圈 + 雷达锁定扩散脉冲圈（用于直观演示“雷达看到才发现障碍物”！）
    this.colRing = null;
    this.pingRing = null;
    this.pingTimer = 0;
    this.radarDetectedState = null;
    this.baseRoleTag = this.roleTag;
    if (this.collisionRadius > 0) {
      const rScaled = this.collisionRadius / Math.max(0.01, this.baseScale);
      const cGeo = new THREE.RingGeometry(rScaled - 0.055, rScaled, 44);
      const cMat = new THREE.MeshBasicMaterial({
        color: this.role === "goldship" ? 0xf43f5e : 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.62
      });
      this.colRing = new THREE.Mesh(cGeo, cMat);
      this.colRing.rotation.x = -Math.PI / 2;
      this.colRing.position.y = 0.032;
      this.group.add(this.colRing);

      const pGeo = new THREE.RingGeometry(rScaled * 0.92, rScaled * 1.10, 44);
      const pMat = new THREE.MeshBasicMaterial({
        color: 0xff1744,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0
      });
      this.pingRing = new THREE.Mesh(pGeo, pMat);
      this.pingRing.rotation.x = -Math.PI / 2;
      this.pingRing.position.y = 0.058;
      this.group.add(this.pingRing);
    }

    // 迷你可爱 3D 智能小车底盘
    this.chassisGroup = this.buildChassis();
    this.bodyPivot.add(this.chassisGroup);

    this.avatarMount = new THREE.Group();
    this.bodyPivot.add(this.avatarMount);
    this.wheels = this.chassisGroup.userData.wheels || [];

    // 隐形交互点击碰撞体（宽松尺寸 + 双面判定，确保远近视角下在非移动模式点击小马都能 100% 灵敏触发弹跳！）
    this.hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.92, 0.92, 2.55, 14),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true, opacity: 0, side: THREE.DoubleSide })
    );
    this.hitMesh.position.y = 1.25;
    this.hitMesh.userData.actor = this;
    this.group.add(this.hitMesh);

    this.defaultSpriteMat = null;
    this.mixer = null;
    this.eyeTextures = [];
    this.rig = null;

    // 固定头顶胶囊名牌
    this.labelSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: makePillTexture(this.roleTag, this.hologram ? "#3b82f6" : this.meta.hex, "#ffffff", "#ffffff"),
        transparent: true,
        opacity: this.hologram ? 0.88 : 1.0,
        depthTest: false
      })
    );
    this.labelSprite.scale.set(1.7, 0.42, 1);
    this.labelSprite.position.set(0, 2.55, 0);
    this.labelSprite.renderOrder = 30;
    this.group.add(this.labelSprite);

    // 临时吐槽弹幕贴纸
    this.calloutSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ transparent: true, opacity: 0, depthTest: false })
    );
    this.calloutSprite.scale.set(2.3, 0.56, 1);
    this.calloutSprite.position.set(0, 3.12, 0);
    this.calloutSprite.renderOrder = 35;
    this.group.add(this.calloutSprite);
    this.calloutTimer = 0;

    // 动画物理状态（含平滑朝向插值；分离 animClock 实时时钟与 runTime 奔跑相位，彻底杜绝完成后鬼畜高频抖动！）
    this.expr = "normal";
    this.animClock = Math.random() * 10;
    this.runTime = Math.random() * 10;
    this.movingSpeed = 0;
    this.targetYaw = 0;
    this.currentYaw = 0;
    this.yawInitialized = false;
    this.bonkTimer = 0;
    this.bonkVelY = 0;
    this.bonkHeight = 0;
    this.stuckMode = false;
    this.happyTimer = 0;
    this.jumpTimer = 0;
    this.jumpHeight = 0;
    this.jumpVelY = 0;
    this.jumpSquash = 0;

    this.group.scale.setScalar(this.baseScale);
    this.rebuildVisual();

    this._onRegistryChange = (changedRole) => {
      if (changedRole === "all" || changedRole === this.role) {
        this.rebuildVisual();
      }
    };
    this.registry.onChange(this._onRegistryChange);
  }

  buildChassis() {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.24, 1.06),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.08 })
    );
    hull.position.y = 0.24;
    hull.castShadow = true;
    hull.receiveShadow = true;
    g.add(hull);

    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.08, 1.08),
      new THREE.MeshStandardMaterial({ color: this.meta.color, roughness: 0.35 })
    );
    stripe.position.y = 0.24;
    g.add(stripe);

    const lightGeo = new THREE.SphereGeometry(0.08, 14, 14);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xffe484 });
    [-0.26, 0.26].forEach(lx => {
      const lamp = new THREE.Mesh(lightGeo, lightMat);
      lamp.position.set(lx, 0.26, 0.52);
      g.add(lamp);
    });

    const wheelGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.12, 18);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x3b2d2f, roughness: 0.7 });
    const hubMat = new THREE.MeshStandardMaterial({ color: 0xf7d070, roughness: 0.3 });
    const wheels = [];
    [
      [-0.49, 0.16, 0.32],
      [0.49, 0.16, 0.32],
      [-0.49, 0.16, -0.32],
      [0.49, 0.16, -0.32]
    ].forEach(([wx, wy, wz]) => {
      const wg = new THREE.Group();
      wg.position.set(wx, wy, wz);
      const tire = new THREE.Mesh(wheelGeo, wheelMat);
      tire.castShadow = true;
      const hub = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.05), hubMat);
      wg.add(tire, hub);
      g.add(wg);
      wheels.push(wg);
    });

    g.userData = { wheels };
    return g;
  }

  // 捕获骨骼及其父节点在角色模型空间下的精确绑定态四元数（彻底消除 PMX vs Blender glTF 局部轴向差异！）
  captureRig(wrapperRoot) {
    wrapperRoot.updateMatrixWorld(true);
    const rootWorldQ = new THREE.Quaternion();
    wrapperRoot.getWorldQuaternion(rootWorldQ);
    const rootWorldQInv = rootWorldQ.clone().invert();

    const names = [
      "Hip", "Waist", "Chest", "Head",
      "Arm_L", "Arm_R", "Elbow_L", "Elbow_R",
      "Thigh_L", "Thigh_R", "Knee_L", "Knee_R",
      "Tail_Ctrl", "Ear_01_L", "Ear_01_R"
    ];
    const rig = { bones: {}, restLocal: {}, parentModelQ: {}, parentModelQInv: {} };
    const tmpQ = new THREE.Quaternion();

    names.forEach(n => {
      const b = findBoneByPrefix(wrapperRoot, n);
      if (b) {
        rig.bones[n] = b;
        rig.restLocal[n] = b.quaternion.clone();
        if (b.parent) {
          b.parent.getWorldQuaternion(tmpQ);
          const pmq = rootWorldQInv.clone().multiply(tmpQ);
          rig.parentModelQ[n] = pmq;
          rig.parentModelQInv[n] = pmq.clone().invert();
        } else {
          rig.parentModelQ[n] = new THREE.Quaternion();
          rig.parentModelQInv[n] = new THREE.Quaternion();
        }
      }
    });
    return Object.keys(rig.bones).length > 0 ? rig : null;
  }

  // 在统一的角色模型空间（+X左、+Y上、+Z前）施加精确旋转：
  // q_local = (q_parentModel^-1 * q_modelDelta * q_parentModel) * q_restLocal
  poseModelQuat(name, qModelDelta) {
    if (!this.rig || !this.rig.bones[name]) return;
    const b = this.rig.bones[name];
    _qTmp
      .copy(this.rig.parentModelQInv[name])
      .multiply(qModelDelta)
      .multiply(this.rig.parentModelQ[name])
      .multiply(this.rig.restLocal[name]);
    b.quaternion.copy(_qTmp);
  }

  // 辅助：按指定轴序构造角色模型空间增量旋转（先做第一轴，再套第二轴：q = q2 * q1）
  poseArm(side, lowerAngle, swingFrontAngle) {
    // side = +1 左臂(+X), -1 右臂(-X)
    // 第一步：把 T-Pose 手臂绕 +Z 下垂（左臂转 -lowerAngle，右臂转 +lowerAngle）
    _qDelta.setFromAxisAngle(_AX_Z, -side * lowerAngle);
    // 第二步：手臂已沿 -Y，绕 +X 旋转让手臂前后摆动（绕 -X 向前抬起！）
    if (Math.abs(swingFrontAngle) > 1e-4) {
      _qAxis.setFromAxisAngle(_AX_X, -swingFrontAngle);
      _qDelta.premultiply(_qAxis);
    }
    this.poseModelQuat(side > 0 ? "Arm_L" : "Arm_R", _qDelta);
  }

  poseElbow(side, bendForwardAngle) {
    // 手臂自然垂放后，肘部想要向前弯曲（手腕向前上方抬起）：
    // 在绑定态手臂沿 side*X，绕 side*Y 轴负向转（左臂+X 绕 -Y 向前 +Z 弯；右臂-X 绕 +Y 向前 +Z 弯）
    _qDelta.setFromAxisAngle(_AX_Y, -side * bendForwardAngle);
    this.poseModelQuat(side > 0 ? "Elbow_L" : "Elbow_R", _qDelta);
  }

  poseLeg(side, swingFrontAngle, kneeBendAngle) {
    // 大腿在绑定态沿 -Y：绕 -X 向前迈腿 (+swingFrontAngle)，绕 +X 向后蹬腿 (-swingFrontAngle)
    _qDelta.setFromAxisAngle(_AX_X, -swingFrontAngle);
    this.poseModelQuat(side > 0 ? "Thigh_L" : "Thigh_R", _qDelta);
    // 膝盖向后折叠（小腿沿 -Y 弯向 -Z）：绕 +X 正向转！
    _qDelta.setFromAxisAngle(_AX_X, Math.max(0, kneeBendAngle));
    this.poseModelQuat(side > 0 ? "Knee_L" : "Knee_R", _qDelta);
  }

  poseEulerModel(name, rx = 0, ry = 0, rz = 0) {
    _euler.set(rx, ry, rz, "YXZ");
    _qDelta.setFromEuler(_euler);
    this.poseModelQuat(name, _qDelta);
  }

  disposeAvatarVisuals() {
    this.eyeTextures.forEach(t => { try { t.dispose(); } catch (_) {} });
    this.eyeTextures = [];
    if (this.defaultSpriteMat) {
      this.defaultSpriteMat.dispose();
      this.defaultSpriteMat = null;
    }
    this.avatarMount.traverse(obj => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach(m => { try { m.dispose(); } catch (_) {} });
      }
    });
    while (this.avatarMount.children.length > 0) {
      this.avatarMount.remove(this.avatarMount.children[0]);
    }
    this.mixer = null;
    this.rig = null;
  }

  dispose() {
    if (this._onRegistryChange) {
      this.registry.offChange(this._onRegistryChange);
      this._onRegistryChange = null;
    }
    this.disposeAvatarVisuals();
    [this.labelSprite, this.calloutSprite].forEach(sp => {
      if (sp && sp.material) {
        if (sp.material.map) sp.material.map.dispose();
        sp.material.dispose();
      }
    });
    if (this.pad) { this.pad.geometry.dispose(); this.pad.material.dispose(); }
    if (this.glowRing) { this.glowRing.geometry.dispose(); this.glowRing.material.dispose(); }
    if (this.colRing) { this.colRing.geometry.dispose(); this.colRing.material.dispose(); }
    if (this.hitMesh) { this.hitMesh.geometry.dispose(); this.hitMesh.material.dispose(); }
  }

  rebuildVisual() {
    this.disposeAvatarVisuals();

    const showChassis = this.registry.useCarChassis;
    this.chassisGroup.visible = showChassis;
    this.avatarMount.position.y = showChassis ? 0.36 : 0.08;

    const custom = this.registry.getCustomModelInfo(this.role);
    if (custom) {
      const cloned = SkeletonUtils.clone(custom.scene);
      this.eyeTextures = tuneAnimeMaterials(cloned);
      if (this.hologram) {
        cloned.traverse(o => {
          if (o.isMesh && o.material) {
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            mats.forEach(m => {
              m.transparent = true;
              m.opacity = 0.46;
              m.depthWrite = false;
              if (m.emissive) {
                m.emissive.setHex(0x38bdf8);
                m.emissiveIntensity = 0.35;
              }
            });
          }
        });
      }
      this.avatarMount.add(cloned);
      this.rig = this.captureRig(cloned);

      if (custom.animations && custom.animations.length > 0) {
        this.mixer = new THREE.AnimationMixer(cloned);
        this.mixer.clipAction(custom.animations[0]).play();
      }

      this.applyEyeExpression(this.expr);
      this.updateProceduralRig();
      this.labelSprite.position.y = showChassis ? 2.86 : 2.55;
      this.calloutSprite.position.y = showChassis ? 3.42 : 3.12;
      return;
    }

    const spriteUrl = this.meta.sprites[this.expr] || this.meta.sprites.normal;
    this.defaultSpriteMat = new THREE.SpriteMaterial({
      map: this.registry.getTexture(spriteUrl),
      transparent: true,
      opacity: this.hologram ? 0.52 : 1.0,
      alphaTest: 0.08
    });
    const charSprite = new THREE.Sprite(this.defaultSpriteMat);
    charSprite.scale.set(1.52, 1.52, 1);
    charSprite.position.set(0, showChassis ? 0.78 : 0.92, 0);
    this.avatarMount.add(charSprite);

    this.labelSprite.position.y = showChassis ? 2.25 : 2.05;
    this.calloutSprite.position.y = showChassis ? 2.85 : 2.65;
  }

  applyEyeExpression(expr) {
    if (!this.eyeTextures.length) return;
    const s = this.meta.eyeVSign || 1;
    let uOff = 0, vOff = 0;
    if (expr === "happy") {
      uOff = 0.25;
      vOff = 0.375 * s;
    } else if (expr === "bonk") {
      uOff = 0.50;
      vOff = 0.375 * s;
    } else if (expr === "shock") {
      uOff = 0.75;
      vOff = 0.125 * s;
    }
    this.eyeTextures.forEach(tex => {
      tex.offset.set(uOff, vOff);
      tex.needsUpdate = true;
    });
  }

  setLabel(text) {
    this.roleTag = text;
    if (this.labelSprite.material.map) this.labelSprite.material.map.dispose();
    this.labelSprite.material.map = makePillTexture(text, this.meta.hex, "#ffffff", "#ffffff");
    this.labelSprite.material.needsUpdate = true;
  }

  setExpression(expr) {
    if (this.expr === expr) return;
    this.expr = expr;
    this.applyEyeExpression(expr);
    if (this.defaultSpriteMat) {
      const url = this.meta.sprites[expr] || this.meta.sprites.normal;
      this.defaultSpriteMat.map = this.registry.getTexture(url);
      this.defaultSpriteMat.needsUpdate = true;
    }
  }

  // 动态切换障碍物的“雷达已发现 vs 未进入视距/被遮挡”状态（看到那一刻闪红锁定 + 脉冲扩散！）
  setRadarDetected(detected, {
    seenTag = null,
    unseenTag = null,
    calloutOnDiscover = null
  } = {}) {
    const next = !!detected;
    const prev = this.radarDetectedState;
    if (prev === next) return false;
    this.radarDetectedState = next;

    if (this.colRing) {
      if (next) {
        this.colRing.material.color.setHex(0xff1744);
        this.colRing.material.opacity = 0.88;
      } else {
        this.colRing.material.color.setHex(0x94a3b8);
        this.colRing.material.opacity = 0.24;
      }
    }
    if (this.glowRing) {
      this.glowRing.material.color.setHex(next ? this.meta.color : 0x94a3b8);
      this.glowRing.material.opacity = next ? 0.52 : 0.18;
    }
    if (this.pad && this.pad.material) {
      this.pad.material.color.setHex(next ? this.meta.color : 0xcbd5e1);
    }

    const labelText = next
      ? (seenTag || `📡 ${this.meta.name} · 雷达发现!`)
      : (unseenTag || `❓ ${this.meta.name} · 未探测`);
    const pillBg = next ? "#ef4444" : "#94a3b8";
    if (this.labelSprite && this.labelSprite.material) {
      if (this.labelSprite.material.map) this.labelSprite.material.map.dispose();
      this.labelSprite.material.map = makePillTexture(labelText, pillBg, "#ffffff", "#ffffff");
      this.labelSprite.material.needsUpdate = true;
    }

    // 仅在“从没看到 -> 刚刚看到”的瞬间触发雷达锁定扩散脉冲和提示！
    const justDiscovered = prev === false && next === true;
    if (justDiscovered) {
      this.pingTimer = 0.75;
      if (calloutOnDiscover) {
        this.say(calloutOnDiscover, "#ef4444", 1.7);
      }
    }
    return justDiscovered;
  }

  say(text, bgHex = "#ec7492", duration = 2.0, { offsetX = 0, offsetY = 0 } = {}) {
    if (this.calloutSprite.material.map) this.calloutSprite.material.map.dispose();
    this.calloutSprite.material.map = makePillTexture(text, bgHex, "#ffffff", "#fff8f8");
    this.calloutSprite.material.opacity = 1;
    this.calloutSprite.material.needsUpdate = true;
    this.calloutOffsetX = offsetX;
    this.calloutOffsetY = offsetY;
    this.calloutSprite.position.x = offsetX;
    this.calloutTimer = duration;
  }

  triggerBonk(msg = "💥 曼波！撞墙啦！", opts = {}) {
    this.movingSpeed = 0;
    this.setExpression("bonk");
    this.bonkTimer = 1.25;
    this.bonkVelY = 4.6;
    this.bonkHeight = 0.02;
    this.say(msg, "#e11d48", 2.2, opts);
  }

  triggerHappy(msg = "✨ 丝滑通关！", opts = {}) {
    this.movingSpeed = 0;
    this.setExpression("happy");
    this.happyTimer = 2.0;
    this.happyElapsed = 0;
    this.say(msg, "#4ec49a", 2.6, opts);
  }

  // 非移动模式下点击小马触发元气弹跳互动！
  triggerJump(customMsg = null) {
    this.movingSpeed = 0;
    this.setExpression("happy");
    this.jumpTimer = 0.85;
    this.jumpHeight = Math.max(this.jumpHeight, 0.03);
    this.jumpVelY = 7.4;
    this.jumpSquash = 0.22;
    const defaults = {
      mambo: ["✨ 曼波！跳跳～", "🎵 诶嘿嘿！起跳！", "🌸 诗歌剧元气满满！"],
      teio: ["⚡ 帝王舞步起跳！", "🌟 蜂蜜特饮加满！", "✨ 嘿咻！站着也能跳！"],
      goldship: ["🚀 阿船原地升空！", "🤪 嘿！别戳阿船头！", "⭐ 超级无敌黄金跳！"]
    };
    const pool = defaults[this.role] || defaults.mambo;
    const line = customMsg || pool[Math.floor(Math.random() * pool.length)];
    this.say(line, this.meta.hex, 1.65);
  }

  setStuck(v, msg = "⛔ 门焊死了！") {
    this.stuckMode = !!v;
    if (v) {
      this.movingSpeed = 0;
      this.setExpression("bonk");
      this.say(msg, "#e11d48", 3.0);
    } else {
      this.setExpression("normal");
    }
  }

  setPose(worldX, worldZ, yawRad = 0, speed = 0, snapYaw = false) {
    this.group.position.x = worldX;
    this.group.position.z = worldZ;
    this.targetYaw = yawRad;
    if (!this.yawInitialized || snapYaw) {
      this.currentYaw = yawRad;
      this.bodyPivot.rotation.y = yawRad;
      this.yawInitialized = true;
    }
    this.movingSpeed = speed;
  }

  // 三只小马娘 100% 统一协调的全身骨骼程序动画（全部使用温和自然频段，绝不鬼畜抖动！）
  updateProceduralRig() {
    if (!this.rig || this.mixer) return;
    const t = this.runTime;
    const c = this.animClock;
    const running = this.movingSpeed > 0.08 && !this.registry.useCarChassis;

    if (this.bonkTimer > 0) {
      // 撞墙/被阿船飞踢：温和单次惊吓举臂，不鬼畜乱颤！
      const amp = Math.min(1, this.bonkTimer * 1.2);
      const flail = Math.sin(c * 8.5) * 0.28 * amp;
      this.poseEulerModel("Waist", -0.14 * amp, 0, 0);
      this.poseEulerModel("Head", -0.15 * amp, Math.sin(c * 7.5) * 0.16 * amp, 0);
      this.poseArm(1, 0.35 - 0.7 * amp, flail);
      this.poseArm(-1, 0.35 - 0.7 * amp, -flail);
      this.poseElbow(1, 0.42);
      this.poseElbow(-1, 0.42);
      this.poseLeg(1, 0.32 * amp, 0.55 * amp);
      this.poseLeg(-1, 0.22 * amp, 0.55 * amp);
    } else if (this.jumpTimer > 0 && this.jumpHeight > 0.06) {
      // 点击弹跳：元气高举双臂 + 空中微屈小腿 + 开心仰头！
      const lift = Math.min(1, this.jumpHeight * 1.15);
      this.poseEulerModel("Waist", -0.10 * lift, 0, 0);
      this.poseEulerModel("Head", -0.14 * lift, 0, 0);
      this.poseArm(1, -0.95 * lift + 0.15, 0.22);
      this.poseArm(-1, -0.95 * lift + 0.15, 0.22);
      this.poseElbow(1, 0.35);
      this.poseElbow(-1, 0.35);
      this.poseLeg(1, 0.32 * lift, 0.72 * lift);
      this.poseLeg(-1, -0.18 * lift, 0.82 * lift);
    } else if (this.happyTimer > 0) {
      // 丝滑通关：舒缓优雅的举手欢呼 + 柔和微笑摆动（彻底消除高频鬼畜！）
      const ease = Math.min(1, this.happyTimer * 1.6);
      const wave = Math.sin(c * 4.2) * 0.14 * ease;
      this.poseEulerModel("Waist", -0.05 * ease, Math.sin(c * 2.4) * 0.07 * ease, 0);
      this.poseEulerModel("Head", -0.09 * ease, Math.sin(c * 2.6) * 0.09 * ease, 0);
      this.poseArm(1, 1.12 - (1.92 * ease) - wave, 0.14 * ease);
      this.poseArm(-1, 1.12 - (1.92 * ease) + wave, 0.14 * ease);
      this.poseElbow(1, 0.26);
      this.poseElbow(-1, 0.26);
      this.poseLeg(1, 0.04 * ease, 0.06 * ease);
      this.poseLeg(-1, -0.04 * ease, 0.06 * ease);
    } else if (this.stuckMode) {
      // 卡死/无路：可爱地左右歪头困惑摊手（绝不再原地陀螺鬼畜旋转！）
      const sway = Math.sin(c * 3.4);
      this.poseEulerModel("Waist", 0.06, sway * 0.08, 0);
      this.poseEulerModel("Head", 0.08, sway * 0.22, sway * 0.10);
      this.poseArm(1, 0.52, 0.22);
      this.poseArm(-1, 0.52, 0.22);
      this.poseElbow(1, 0.75);
      this.poseElbow(-1, 0.75);
      this.poseLeg(1, 0, 0);
      this.poseLeg(-1, 0, 0);
    } else if (running) {
      // 元气赛马娘标准哒哒哒奔跑：自然前倾 + 90° 屈肘贴身前后摆臂 + 大步迈腿后折膝！
      const phase = t * 2.85;
      const stride = Math.sin(phase);
      const opp = -stride;
      this.poseEulerModel("Waist", 0.16, stride * 0.1, 0);
      this.poseEulerModel("Head", -0.1, -stride * 0.06, stride * 0.04);
      this.poseArm(1, 1.02, opp * 0.72);
      this.poseArm(-1, 1.02, stride * 0.72);
      this.poseElbow(1, 1.15);
      this.poseElbow(-1, 1.15);
      this.poseLeg(1, stride * 0.68, Math.max(0, -stride) * 0.95 + 0.12);
      this.poseLeg(-1, opp * 0.68, Math.max(0, -opp) * 0.95 + 0.12);
    } else {
      // 乖巧自然站立呼吸（双臂自然垂于身侧，手肘微屈，绝不僵硬张开 A-Pose！）
      const breath = Math.sin(c * 2.0) * 0.032;
      this.poseEulerModel("Waist", breath * 0.4, 0, 0);
      this.poseEulerModel("Head", Math.sin(c * 1.4) * 0.035, Math.sin(c * 1.0) * 0.08, 0);
      this.poseArm(1, 1.12 - breath, 0.06);
      this.poseArm(-1, 1.12 - breath, 0.06);
      this.poseElbow(1, 0.22);
      this.poseElbow(-1, 0.22);
      this.poseLeg(1, 0, 0);
      this.poseLeg(-1, 0, 0);
    }

    // 尾巴与双马耳始终灵动摇摆（独立走实时时钟 c，永不随速度超频鬼畜）
    this.poseEulerModel("Tail_Ctrl", 0.12, Math.sin(c * (running ? 7.5 : 3.0)) * 0.26, 0);
    this.poseEulerModel("Ear_01_L", 0, 0, Math.sin(c * 3.2) * 0.065);
    this.poseEulerModel("Ear_01_R", 0, 0, -Math.sin(c * 3.2 + 0.5) * 0.065);
  }

  update(dt) {
    this.animClock += dt;
    this.runTime += dt * (1.8 + Math.min(3.5, this.movingSpeed) * 1.65);

    if (this.mixer) {
      this.mixer.update(dt * (0.7 + this.movingSpeed * 0.4));
    }

    this.wheels.forEach(w => {
      w.rotation.x += dt * this.movingSpeed * 4.5;
    });

    // 平滑转向插值（告别生硬瞬移 180° 转身！）
    this.currentYaw = lerpAngle(this.currentYaw, this.targetYaw, Math.min(1, dt * 10));
    this.bodyPivot.rotation.y = this.currentYaw;

    if (this.bonkTimer > 0) {
      this.bonkTimer = Math.max(0, this.bonkTimer - dt);
      this.bonkVelY -= 18.0 * dt;
      this.bonkHeight += this.bonkVelY * dt;
      if (this.bonkHeight < 0) {
        this.bonkHeight = 0;
        this.bonkVelY = Math.abs(this.bonkVelY) > 1.8 ? Math.abs(this.bonkVelY) * 0.26 : 0;
      }
      const amp = Math.min(1, this.bonkTimer * 1.3);
      this.bodyPivot.position.y = this.bonkHeight;
      this.bodyPivot.scale.set(1, 1, 1);
      this.avatarMount.rotation.z = Math.sin(this.animClock * 9.0) * 0.12 * amp;
      this.bodyPivot.rotation.x = this.bonkHeight > 0.04 ? this.bonkHeight * 0.26 : 0;
      if (this.bonkTimer === 0) {
        this.bodyPivot.position.y = 0;
        this.bodyPivot.rotation.x = 0;
        this.avatarMount.rotation.z = 0;
        if (!this.stuckMode) this.setExpression("normal");
      }
    } else if (this.jumpTimer > 0) {
      this.jumpTimer = Math.max(0, this.jumpTimer - dt);
      this.jumpVelY -= 22.0 * dt;
      this.jumpHeight += this.jumpVelY * dt;
      if (this.jumpHeight <= 0) {
        this.jumpHeight = 0;
        if (Math.abs(this.jumpVelY) > 2.2) {
          this.jumpVelY = Math.abs(this.jumpVelY) * 0.32;
          this.jumpSquash = -0.18;
        } else {
          this.jumpVelY = 0;
        }
      }
      this.jumpSquash *= Math.pow(0.015, dt);
      const sy = 1 + this.jumpSquash;
      const sxz = 1 / Math.sqrt(Math.max(0.75, sy));
      this.bodyPivot.position.y = this.jumpHeight;
      this.bodyPivot.scale.set(sxz, sy, sxz);
      this.avatarMount.rotation.z = Math.sin(this.jumpTimer * 10) * 0.06;
      if (this.jumpTimer === 0) {
        this.jumpHeight = 0;
        this.jumpVelY = 0;
        this.jumpSquash = 0;
        this.bodyPivot.position.y = 0;
        this.bodyPivot.scale.set(1, 1, 1);
        this.avatarMount.rotation.z = 0;
        if (!this.stuckMode && this.happyTimer <= 0) this.setExpression("normal");
      }
    } else if (this.stuckMode) {
      // 柔和的困惑轻晃（彻底移除 8.5rad/s 陀螺狂转与 27rad/s 鬼畜颤抖！）
      this.bodyPivot.scale.set(1, 1, 1);
      this.bodyPivot.position.y = Math.max(0, Math.sin(this.animClock * 2.8)) * 0.05;
      this.avatarMount.rotation.z = Math.sin(this.animClock * 3.4) * 0.06;
    } else if (this.happyTimer > 0) {
      this.happyTimer = Math.max(0, this.happyTimer - dt);
      this.happyElapsed = (this.happyElapsed || 0) + dt;
      // 两次柔和圆润的欢呼小跳，结束后平滑落地归零（告别 10rad/s 鬼畜抖动！）
      const hopPhase = this.happyElapsed * Math.PI * 2.0; // 1 次完整欢呼小跳 = 0.5s，2s 内轻快两跳并渐弱停稳
      const fade = Math.min(1, this.happyTimer * 1.25);
      const smoothHop = Math.pow(Math.max(0, Math.sin(hopPhase)), 1.4) * 0.24 * fade;
      this.bodyPivot.scale.set(1, 1, 1);
      this.bodyPivot.position.y = smoothHop;
      this.avatarMount.rotation.z = Math.sin(this.animClock * 3.4) * 0.05 * fade;
      if (this.happyTimer === 0) {
        this.bodyPivot.position.y = 0;
        this.avatarMount.rotation.z = 0;
        this.setExpression("normal");
      }
    } else {
      this.bodyPivot.scale.set(1, 1, 1);
      const bounce = this.movingSpeed > 0.05
        ? Math.abs(Math.sin(this.runTime * 2.85)) * 0.13
        : Math.sin(this.animClock * 1.8) * 0.018;
      this.bodyPivot.position.y = bounce;
      this.avatarMount.rotation.z = this.movingSpeed > 0.05
        ? Math.sin(this.runTime * 2.85) * 0.045
        : 0;
    }

    this.updateProceduralRig();

    const ringPulse = 1 + Math.sin(this.animClock * 2.2) * 0.045;
    this.glowRing.scale.set(ringPulse, ringPulse, 1);

    if (this.pingRing) {
      if (this.pingTimer > 0) {
        this.pingTimer = Math.max(0, this.pingTimer - dt);
        const progress = 1 - this.pingTimer / 0.75;
        const sc = 1.0 + progress * 1.65;
        this.pingRing.scale.set(sc, sc, 1);
        this.pingRing.material.opacity = (1 - progress) * 0.92;
      } else {
        this.pingRing.material.opacity = 0;
      }
    }

    if (this.calloutTimer > 0) {
      this.calloutTimer -= dt;
      this.calloutSprite.position.x = this.calloutOffsetX;
      this.calloutSprite.position.y = (this.registry.useCarChassis ? 3.42 : 3.12) + this.calloutOffsetY + Math.sin(this.calloutTimer * 6) * 0.06;
      this.calloutSprite.material.opacity = Math.min(1, this.calloutTimer * 2.2);
    } else {
      this.calloutSprite.material.opacity = 0;
    }
  }
}
