// AIMROBOTICS 3D 导航游乐场 · 梦幻游乐场环境系统 + 7 大章节动态平滑换景
// 所有 3D 景物严格避开 7 幕全部舞台边界（含 EP.05 双屏 PK 最宽范围 |x|<=14.4, |z|<=6.4），零穿模、零遮挡教学核心！
import * as THREE from "three";

// 7 大章节专属柔和马卡龙环境主题（天空渐变 + 雾效 + 三点光源色温 + 草地色调）
export const CHAPTER_THEMES = {
  tf: {
    name: "淡晴天 · 晨光清风",
    skyTop: 0x8ec5f8,
    skyMid: 0xcbe7ff,
    skyHorizon: 0xf4f9ff,
    fog: 0xeef6ff,
    hemiSky: 0xf2f9ff,
    hemiGround: 0xdff2e1,
    sunColor: 0xfffaf0,
    sunIntensity: 1.24,
    fillColor: 0xcfe8ff,
    fillIntensity: 0.48,
    meadowTint: 0xddf3d6,
    hillNear: 0xbde5b8,
    hillMid: 0xcdebc9,
    hillFar: 0xdbeee3
  },
  slam: {
    name: "探索蓝调 · 秘境晴空",
    skyTop: 0x7baee8,
    skyMid: 0xb7d9fa,
    skyHorizon: 0xe8f3ff,
    fog: 0xe4effc,
    hemiSky: 0xe7f3ff,
    hemiGround: 0xd3e8e6,
    sunColor: 0xf4f9ff,
    sunIntensity: 1.16,
    fillColor: 0xaad4ff,
    fillIntensity: 0.56,
    meadowTint: 0xcfead9,
    hillNear: 0xaedbc8,
    hillMid: 0xc0e4d8,
    hillFar: 0xd1e7ee
  },
  costmap: {
    name: "樱粉花园 · 柔光午后",
    skyTop: 0xf3a7c8,
    skyMid: 0xfbd4e4,
    skyHorizon: 0xfff2f6,
    fog: 0xfceef3,
    hemiSky: 0xfff5fa,
    hemiGround: 0xe5f0d5,
    sunColor: 0xfff6ee,
    sunIntensity: 1.24,
    fillColor: 0xfadce8,
    fillIntensity: 0.46,
    meadowTint: 0xdef1d2,
    hillNear: 0xc2e4b7,
    hillMid: 0xd4ecc9,
    hillFar: 0xece3eb
  },
  inflation: {
    name: "薰衣草梦境 · 淡紫晚风",
    skyTop: 0xb59ef2,
    skyMid: 0xdccffc,
    skyHorizon: 0xf5f0ff,
    fog: 0xf2ecfe,
    hemiSky: 0xf5f0ff,
    hemiGround: 0xddecd9,
    sunColor: 0xfff5fa,
    sunIntensity: 1.20,
    fillColor: 0xd9c8ff,
    fillIntensity: 0.52,
    meadowTint: 0xd4ebd3,
    hillNear: 0xb8e0be,
    hillMid: 0xcbe8cf,
    hillFar: 0xe1dcf5
  },
  global: {
    name: "翡翠赛场 · 清爽日光",
    skyTop: 0x7ed0c6,
    skyMid: 0xc1efe5,
    skyHorizon: 0xf2fcf8,
    fog: 0xedf9f5,
    hemiSky: 0xf2fffb,
    hemiGround: 0xe2f2d1,
    sunColor: 0xfffcf0,
    sunIntensity: 1.26,
    fillColor: 0xc5f0e8,
    fillIntensity: 0.46,
    meadowTint: 0xdcf4cf,
    hillNear: 0xb7e4ae,
    hillMid: 0xcbecc3,
    hillFar: 0xd9efe4
  },
  local: {
    name: "草莓晚霞 · 暖橙赛道",
    skyTop: 0xf59e96,
    skyMid: 0xfdcbb9,
    skyHorizon: 0xfff3e8,
    fog: 0xfef0e6,
    hemiSky: 0xfff3eb,
    hemiGround: 0xebe6c9,
    sunColor: 0xffe9d2,
    sunIntensity: 1.28,
    fillColor: 0xf7d5f0,
    fillIntensity: 0.45,
    meadowTint: 0xe5f0c9,
    hillNear: 0xc9e2a9,
    hillMid: 0xd9eabd,
    hillFar: 0xf3e1dd
  },
  bt_recovery: {
    name: "活力暖阳 · 晴金草坪",
    skyTop: 0x89c7f5,
    skyMid: 0xfce1a8,
    skyHorizon: 0xfff8e7,
    fog: 0xfdf5e4,
    hemiSky: 0xfffaf0,
    hemiGround: 0xe6f0ca,
    sunColor: 0xfff3d4,
    sunIntensity: 1.30,
    fillColor: 0xd5ecff,
    fillIntensity: 0.48,
    meadowTint: 0xe4f3c8,
    hillNear: 0xc4e5a7,
    hillMid: 0xd6eebe,
    hillFar: 0xf1ebd5
  }
};

// 生成柔和水彩手绘风草坪纹理（柔和明暗斑块 + 淡淡草叶微纹理，既丰富层次又绝不抢舞台视觉！）
function createMeadowTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#f4fbf0";
  ctx.fillRect(0, 0, 512, 512);

  // 柔和同心水彩草坪斑块（无缝铺贴）
  const patches = [
    { x: 96, y: 110, r: 92, col: "rgba(190, 232, 178, 0.24)" },
    { x: 340, y: 150, r: 118, col: "rgba(218, 242, 198, 0.28)" },
    { x: 220, y: 360, r: 126, col: "rgba(182, 228, 174, 0.22)" },
    { x: 430, y: 410, r: 95, col: "rgba(232, 246, 206, 0.30)" },
    { x: 64, y: 420, r: 80, col: "rgba(196, 236, 188, 0.22)" }
  ];
  patches.forEach(p => {
    const g = ctx.createRadialGradient(p.x, p.y, 10, p.x, p.y, p.r);
    g.addColorStop(0, p.col);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  });

  // 淡淡的草坪条纹感（清爽赛场/花园草地质感）
  ctx.fillStyle = "rgba(165, 218, 158, 0.08)";
  for (let y = 0; y < 512; y += 64) {
    ctx.fillRect(0, y, 512, 32);
  }

  // 细腻小草叶笔触
  ctx.strokeStyle = "rgba(134, 194, 128, 0.20)";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  let seed = 42;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 240; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const h = 4 + rand() * 5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 2.2, y - h);
    ctx.moveTo(x + 2, y);
    ctx.lineTo(x + 3.8, y - h * 0.85);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 生成可爱的垂直彩条热气球贴图
function createBalloonStripeTexture(c1, c2, c3) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d");
  const cols = [c1, "#fffaf5", c2, "#fffaf5", c3, "#fffaf5", c1, "#fffaf5"];
  const w = 256 / cols.length;
  cols.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.fillRect(i * w, 0, w + 1, 128);
  });
  // 中腰柔和金色装饰花带
  ctx.fillStyle = "rgba(251, 211, 120, 0.82)";
  ctx.fillRect(0, 56, 256, 12);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class PastelPlaygroundEnv {
  constructor(scene, lights) {
    this.scene = scene;
    this.lights = lights; // { hemi, sun, fill }
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.windmills = [];
    this.balloons = [];
    this.bubbles = [];
    this.clouds = [];
    this.petals = null;
    this.petalData = [];

    // 动态主题平滑过渡状态
    this.targetTheme = CHAPTER_THEMES.tf;
    this.curColors = {
      skyTop: new THREE.Color(CHAPTER_THEMES.tf.skyTop),
      skyMid: new THREE.Color(CHAPTER_THEMES.tf.skyMid),
      skyHorizon: new THREE.Color(CHAPTER_THEMES.tf.skyHorizon),
      fog: new THREE.Color(CHAPTER_THEMES.tf.fog),
      hemiSky: new THREE.Color(CHAPTER_THEMES.tf.hemiSky),
      hemiGround: new THREE.Color(CHAPTER_THEMES.tf.hemiGround),
      sunColor: new THREE.Color(CHAPTER_THEMES.tf.sunColor),
      fillColor: new THREE.Color(CHAPTER_THEMES.tf.fillColor),
      meadowTint: new THREE.Color(CHAPTER_THEMES.tf.meadowTint),
      hillNear: new THREE.Color(CHAPTER_THEMES.tf.hillNear),
      hillMid: new THREE.Color(CHAPTER_THEMES.tf.hillMid),
      hillFar: new THREE.Color(CHAPTER_THEMES.tf.hillFar)
    };
    this._tmpColor = new THREE.Color();
    this._dummy = new THREE.Object3D();

    this.buildSkyDome();
    this.buildMeadowAndHills();
    this.buildPebblePaths();
    this.buildFlowerBeds();
    this.buildStorybookTreesAndBushes();
    this.buildWindmills();
    this.buildHotAirBalloons();
    this.buildCloudsAndBubbles();
    this.buildFloatingPetals();

    this.applyThemeImmediate("tf");
  }

  // 1. 柔和三段渐变天空穹顶（自定义轻量 GLSL Shader，动态换景零卡顿！）
  buildSkyDome() {
    this.skyUniforms = {
      uTopColor: { value: this.curColors.skyTop.clone() },
      uMidColor: { value: this.curColors.skyMid.clone() },
      uHorizonColor: { value: this.curColors.skyHorizon.clone() }
    };
    const skyGeo = new THREE.SphereGeometry(84, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(normalize(vWorldPos).y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.34, h));
          col = mix(col, uTopColor, smoothstep(0.30, 0.85, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.group.add(this.skyMesh);
  }

  // 2. 柔和水彩草地 + 多层起伏浅绿小丘（近/中/远三层景深，严格避开全部 7 幕舞台边界！）
  buildMeadowAndHills() {
    const meadowTex = createMeadowTexture();
    this.meadowMat = new THREE.MeshStandardMaterial({
      map: meadowTex,
      color: this.curColors.meadowTint.clone(),
      roughness: 0.94,
      metalness: 0.0
    });
    const ground = new THREE.Mesh(new THREE.CircleGeometry(78, 72), this.meadowMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.27;
    ground.receiveShadow = true;
    this.group.add(ground);

    // 紧贴舞台底部的柔和奶白花坛台座缘环（让舞台像镶嵌在草坪公园中央一样精致！）
    const plazaMat = new THREE.MeshStandardMaterial({ color: 0xf7efe4, roughness: 0.9 });
    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(11.4, 11.9, 0.06, 48), plazaMat);
    plaza.scale.set(1.02, 1, 0.72);
    plaza.position.set(0, -0.26, 0);
    plaza.receiveShadow = true;
    this.group.add(plaza);

    this.hillNearMat = new THREE.MeshStandardMaterial({ color: this.curColors.hillNear.clone(), roughness: 0.90 });
    this.hillMidMat = new THREE.MeshStandardMaterial({ color: this.curColors.hillMid.clone(), roughness: 0.92 });
    this.hillFarMat = new THREE.MeshStandardMaterial({ color: this.curColors.hillFar.clone(), roughness: 0.95 });

    const hillGeo = new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const hills = [
      // 北侧中景小丘（俯视角画面上方最核心的层次！）
      { x: -12.6, z: -13.2, sx: 6.4, sy: 2.15, sz: 4.8, mat: this.hillNearMat },
      { x: -3.8,  z: -15.6, sx: 7.4, sy: 2.45, sz: 5.2, mat: this.hillMidMat },
      { x: 6.4,   z: -14.8, sx: 6.8, sy: 2.25, sz: 4.9, mat: this.hillNearMat },
      { x: 14.2,  z: -12.4, sx: 6.2, sy: 2.05, sz: 4.6, mat: this.hillMidMat },
      // 左右远侧丘陵（严格在 |x| >= 18 以外，绝不碰 EP.05 双屏 PK 宽舞台！）
      { x: -20.8, z: -4.2,  sx: 6.2, sy: 2.1,  sz: 6.4, mat: this.hillMidMat },
      { x: 21.0,  z: -3.6,  sx: 6.4, sy: 2.2,  sz: 6.2, mat: this.hillMidMat },
      { x: -19.8, z: 6.8,   sx: 5.8, sy: 1.7,  sz: 5.2, mat: this.hillNearMat },
      { x: 20.2,  z: 7.2,   sx: 5.8, sy: 1.75, sz: 5.2, mat: this.hillNearMat },
      // 南侧低矮缓坡（柔和点缀前景边角，不挡视线）
      { x: -13.2, z: 12.2,  sx: 5.2, sy: 1.15, sz: 3.6, mat: this.hillNearMat },
      { x: 13.4,  z: 12.0,  sx: 5.4, sy: 1.2,  sz: 3.6, mat: this.hillNearMat },
      // 远景天际连绵山丘（融进柔和天际雾中）
      { x: -22.0, z: -25.0, sx: 14.0, sy: 5.2, sz: 9.0, mat: this.hillFarMat },
      { x: -4.0,  z: -28.0, sx: 16.5, sy: 6.0, sz: 10.0, mat: this.hillFarMat },
      { x: 16.0,  z: -25.5, sx: 15.0, sy: 5.4, sz: 9.2, mat: this.hillFarMat },
      { x: -31.0, z: -12.0, sx: 11.5, sy: 4.5, sz: 11.0, mat: this.hillFarMat },
      { x: 31.5,  z: -11.0, sx: 11.8, sy: 4.6, sz: 11.0, mat: this.hillFarMat }
    ];

    hills.forEach(h => {
      const m = new THREE.Mesh(hillGeo, h.mat);
      m.position.set(h.x, -0.32, h.z);
      m.scale.set(h.sx, h.sy, h.sz);
      m.receiveShadow = true;
      this.group.add(m);
    });
  }

  // 3. 蜿蜒奶白碎石小径（环绕舞台外缘的温馨花园石板步道）
  buildPebblePaths() {
    const stoneSpecs = [];
    // 北侧弧形散步小径（从左后绕过舞台北缘到右后）
    for (let i = 0; i <= 26; i++) {
      const t = i / 26;
      const x = -14.8 + t * 29.6;
      const z = -8.0 - Math.sin(t * Math.PI) * 1.65 + Math.sin(t * Math.PI * 3) * 0.45;
      stoneSpecs.push({ x, z, r: 0.46 + (i % 3) * 0.08, rot: t * 4.2 });
      // 旁侧点缀小鹅卵石
      if (i % 2 === 0) {
        stoneSpecs.push({
          x: x + (i % 4 === 0 ? 0.55 : -0.52),
          z: z + (i % 4 === 0 ? 0.48 : -0.45),
          r: 0.24 + (i % 3) * 0.04,
          rot: i * 1.1
        });
      }
    }
    // 南侧前景曲线小径（从左前弯到右前，避开舞台正缘 |z|>=7.4）
    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      const x = -12.5 + t * 25.0;
      const z = 7.75 + Math.sin(t * Math.PI) * 1.15 + Math.cos(t * Math.PI * 2) * 0.35;
      stoneSpecs.push({ x, z, r: 0.44 + (i % 3) * 0.07, rot: t * 3.5 });
      if (i % 3 === 1) {
        stoneSpecs.push({ x: x + 0.48, z: z + 0.46, r: 0.22, rot: i * 0.9 });
      }
    }
    // 西/东外侧连接弧道（|x| >= 15.6，完全避开 EP.05 双屏宽舞台）
    [-1, 1].forEach(side => {
      for (let i = 1; i < 11; i++) {
        const t = i / 11;
        const z = -7.6 + t * 15.2;
        const x = side * (15.6 + Math.sin(t * Math.PI) * 1.25);
        stoneSpecs.push({ x, z, r: 0.42 + (i % 2) * 0.08, rot: t * 2.8 });
      }
    });

    const stoneGeo = new THREE.CylinderGeometry(1, 1.08, 0.06, 12);
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });
    const inst = new THREE.InstancedMesh(stoneGeo, stoneMat, stoneSpecs.length);
    inst.receiveShadow = true;

    const palette = [0xf7eedd, 0xefe3ce, 0xfbf4e6, 0xede5da];
    stoneSpecs.forEach((s, idx) => {
      this._dummy.position.set(s.x, -0.24, s.z);
      this._dummy.rotation.set(0, s.rot, 0);
      this._dummy.scale.set(s.r * 1.15, 1, s.r * 0.85);
      this._dummy.updateMatrix();
      inst.setMatrixAt(idx, this._dummy.matrix);
      this._tmpColor.setHex(palette[idx % palette.length]);
      inst.setColorAt(idx, this._tmpColor);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.group.add(inst);
  }

  // 4. 彩色花丛（沿小径与缓坡散布马卡龙小花朵：花瓣 + 鹅黄花蕊）
  buildFlowerBeds() {
    const clusters = [
      // 北侧花丛
      { x: -10.8, z: -7.6, n: 10 }, { x: -6.4, z: -8.9, n: 12 },
      { x: -1.6,  z: -9.8, n: 11 }, { x: 3.4,  z: -9.4, n: 12 },
      { x: 8.6,   z: -8.2, n: 11 }, { x: 12.4, z: -7.5, n: 9 },
      { x: -14.2, z: -10.5, n: 10 }, { x: 14.5, z: -10.2, n: 10 },
      // 南侧前景花丛
      { x: -10.4, z: 7.4, n: 10 }, { x: -6.2, z: 8.8, n: 10 },
      { x: -1.8,  z: 9.6, n: 9 },  { x: 2.8,  z: 9.4, n: 9 },
      { x: 7.2,   z: 8.4, n: 11 }, { x: 11.2, z: 7.5, n: 10 },
      // 左右外侧花丛
      { x: -16.6, z: -2.4, n: 10 }, { x: -16.2, z: 3.6, n: 10 },
      { x: 16.5,  z: -2.0, n: 10 }, { x: 16.4,  z: 3.8, n: 10 }
    ];

    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const flowers = [];
    clusters.forEach(cl => {
      for (let i = 0; i < cl.n; i++) {
        const a = rand() * Math.PI * 2;
        const r = 0.25 + rand() * 1.45;
        const fx = cl.x + Math.cos(a) * r;
        const fz = cl.z + Math.sin(a) * r;
        // 二次安全护栏：绝不落入舞台主区！
        if (Math.abs(fz) < 6.8 && Math.abs(fx) < 14.8) continue;
        flowers.push({
          x: fx,
          z: fz,
          s: 0.72 + rand() * 0.55,
          h: 0.14 + rand() * 0.14,
          colIdx: Math.floor(rand() * 5)
        });
      }
    });

    const flowerPalette = [0xff9eb5, 0xffe07d, 0x93c5fd, 0xd8b4fe, 0xffffff];
    const petalGeo = new THREE.CylinderGeometry(0.16, 0.08, 0.07, 6);
    const petalMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    const petalInst = new THREE.InstancedMesh(petalGeo, petalMat, flowers.length);

    const centerGeo = new THREE.SphereGeometry(0.065, 8, 6);
    const centerMat = new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.4 });
    const centerInst = new THREE.InstancedMesh(centerGeo, centerMat, flowers.length);

    const stemGeo = new THREE.CylinderGeometry(0.022, 0.028, 1, 5);
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x76c486, roughness: 0.8 });
    const stemInst = new THREE.InstancedMesh(stemGeo, stemMat, flowers.length);

    flowers.forEach((f, i) => {
      const baseY = -0.25;
      // 花茎
      this._dummy.position.set(f.x, baseY + f.h * 0.5, f.z);
      this._dummy.rotation.set(0, 0, 0);
      this._dummy.scale.set(1, f.h, 1);
      this._dummy.updateMatrix();
      stemInst.setMatrixAt(i, this._dummy.matrix);

      // 花瓣
      this._dummy.position.set(f.x, baseY + f.h + 0.02, f.z);
      this._dummy.rotation.set(0, i * 0.7, 0);
      this._dummy.scale.setScalar(f.s);
      this._dummy.updateMatrix();
      petalInst.setMatrixAt(i, this._dummy.matrix);
      this._tmpColor.setHex(flowerPalette[f.colIdx]);
      petalInst.setColorAt(i, this._tmpColor);

      // 花蕊
      this._dummy.position.set(f.x, baseY + f.h + 0.055, f.z);
      this._dummy.scale.setScalar(f.s);
      this._dummy.updateMatrix();
      centerInst.setMatrixAt(i, this._dummy.matrix);
    });
    stemInst.instanceMatrix.needsUpdate = true;
    petalInst.instanceMatrix.needsUpdate = true;
    if (petalInst.instanceColor) petalInst.instanceColor.needsUpdate = true;
    centerInst.instanceMatrix.needsUpdate = true;
    this.group.add(stemInst, petalInst, centerInst);
  }

  // 5. 多层蓬松马卡龙童话树 + 圆润灌木（双球/三球叠层树冠，远比单球棒棒糖精致！）
  buildStorybookTreesAndBushes() {
    const treePalette = [0xf8b4c8, 0xa8e6cf, 0xfbe09c, 0xb5daf8, 0xd9bbf8, 0x9ce3b4];
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0xd8b096, roughness: 0.86 });
    const bushMat = new THREE.MeshStandardMaterial({ color: 0x9ad8a6, roughness: 0.78 });
    const crownGeo = new THREE.SphereGeometry(1, 16, 14);
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 1, 10);

    const treeSpots = [
      // 北侧风景带
      { x: -15.4, z: -11.2, sc: 1.05, c: 0 }, { x: -8.6, z: -12.6, sc: 1.15, c: 1 },
      { x: -4.8,  z: -11.4, sc: 0.90, c: 2 }, { x: 2.2,  z: -12.5, sc: 1.08, c: 0 },
      { x: 7.4,   z: -11.8, sc: 1.00, c: 5 }, { x: 14.8, z: -10.8, sc: 1.12, c: 3 },
      { x: -18.5, z: -15.5, sc: 1.25, c: 4 }, { x: -0.6, z: -17.4, sc: 1.20, c: 1 },
      { x: 11.2,  z: -16.8, sc: 1.18, c: 2 }, { x: 18.6, z: -14.8, sc: 1.22, c: 0 },
      // 左右远侧
      { x: -18.2, z: -5.4,  sc: 1.02, c: 5 }, { x: -17.8, z: 1.8,  sc: 0.96, c: 0 },
      { x: -16.8, z: 7.6,   sc: 0.95, c: 2 }, { x: 18.0,  z: -5.0, sc: 1.05, c: 1 },
      { x: 17.9,  z: 2.2,   sc: 0.98, c: 4 }, { x: 17.0,  z: 7.8,  sc: 0.94, c: 0 },
      // 南侧边角低矮装饰树（靠边放置，绝不遮挡舞台）
      { x: -14.2, z: 10.6,  sc: 0.85, c: 1 }, { x: 14.4,  z: 10.4, sc: 0.85, c: 3 }
    ];

    treeSpots.forEach((t, idx) => {
      const grp = new THREE.Group();
      const baseY = -0.25;
      grp.position.set(t.x, baseY, t.z);
      const h = (1.55 + (idx % 3) * 0.35) * t.sc;

      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.scale.set(t.sc, h, t.sc);
      trunk.position.y = h * 0.5;
      trunk.castShadow = true;
      grp.add(trunk);

      const mat = new THREE.MeshStandardMaterial({ color: treePalette[t.c % treePalette.length], roughness: 0.65 });
      const mainR = 0.96 * t.sc;
      const c1 = new THREE.Mesh(crownGeo, mat);
      c1.scale.set(mainR * 1.05, mainR * 0.92, mainR * 1.05);
      c1.position.set(0, h + mainR * 0.55, 0);
      c1.castShadow = true;
      grp.add(c1);

      const c2 = new THREE.Mesh(crownGeo, mat);
      c2.scale.setScalar(mainR * 0.68);
      c2.position.set(mainR * 0.52, h + mainR * 0.22, mainR * 0.25);
      c2.castShadow = true;
      grp.add(c2);

      const c3 = new THREE.Mesh(crownGeo, mat);
      c3.scale.setScalar(mainR * 0.62);
      c3.position.set(-mainR * 0.48, h + mainR * 0.28, -mainR * 0.2);
      c3.castShadow = true;
      grp.add(c3);

      this.group.add(grp);
    });

    // 路边柔软圆灌木丛（双球组成）
    const bushes = [
      [-11.8, -8.8], [-6.8, -10.2], [5.2, -10.1], [10.4, -9.2],
      [-12.2, 8.6], [11.8, 8.8], [-16.8, -0.5], [16.9, -0.2]
    ];
    bushes.forEach(([bx, bz], i) => {
      const bg = new THREE.Group();
      bg.position.set(bx, -0.24, bz);
      const b1 = new THREE.Mesh(crownGeo, bushMat);
      b1.scale.set(0.72, 0.52, 0.68);
      b1.position.y = 0.24;
      const b2 = new THREE.Mesh(crownGeo, bushMat);
      b2.scale.set(0.52, 0.40, 0.50);
      b2.position.set(i % 2 === 0 ? 0.45 : -0.45, 0.18, 0.22);
      bg.add(b1, b2);
      this.group.add(bg);
    });
  }

  // 6. 旋转小风车（3 座马卡龙荷兰风小风车坐落在北侧绿丘上，双地图默认视角完整入镜优雅转动！）
  buildWindmills() {
    const specs = [
      { x: -8.6,  y: 0.35, z: -10.1, rotY: 0.28, roofHex: 0xf47296, sailHex: 0xffe49e, speed: 0.92, scale: 0.90 },
      { x: 8.8,   y: 0.32, z: -10.0, rotY: -0.32, roofHex: 0x60a5fa, sailHex: 0xfecdd3, speed: -0.78, scale: 0.88 },
      { x: -0.8,  y: 1.25, z: -14.8, rotY: 0.08, roofHex: 0x34d399, sailHex: 0xfde68a, speed: 0.68, scale: 1.04 }
    ];

    const towerMat = new THREE.MeshStandardMaterial({ color: 0xfffaf3, roughness: 0.6 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0xc9936b, roughness: 0.72 });
    const winMat = new THREE.MeshBasicMaterial({ color: 0xffe699 });

    specs.forEach(sp => {
      const grp = new THREE.Group();
      grp.position.set(sp.x, sp.y, sp.z);
      grp.rotation.y = sp.rotY;
      grp.scale.setScalar(sp.scale);

      // 奶油色微锥形塔身
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.74, 2.35, 16), towerMat);
      tower.position.y = 1.15;
      tower.castShadow = true;
      grp.add(tower);

      // 暖色圆锥屋顶
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(0.60, 0.85, 16),
        new THREE.MeshStandardMaterial({ color: sp.roofHex, roughness: 0.45 })
      );
      roof.position.y = 2.72;
      roof.castShadow = true;
      grp.add(roof);

      // 小暖灯圆窗 + 拱门
      const win = new THREE.Mesh(new THREE.CircleGeometry(0.16, 14), winMat);
      win.position.set(0, 1.45, 0.59);
      grp.add(win);

      const door = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.56, 0.12), woodMat);
      door.position.set(0, 0.30, 0.68);
      grp.add(door);

      // 四叶风车转子
      const rotor = new THREE.Group();
      rotor.position.set(0, 2.15, 0.54);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.24, 12), woodMat);
      hub.rotation.x = Math.PI / 2;
      rotor.add(hub);

      const sailMat = new THREE.MeshStandardMaterial({
        color: sp.sailHex,
        roughness: 0.45,
        side: THREE.DoubleSide
      });
      for (let b = 0; b < 4; b++) {
        const blade = new THREE.Group();
        blade.rotation.z = (b * Math.PI) / 2;
        const spar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.55, 0.05), woodMat);
        spar.position.y = 0.78;
        const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.34, 1.16, 0.025), sailMat);
        cloth.position.set(0.18, 0.92, 0.02);
        cloth.castShadow = true;
        blade.add(spar, cloth);
        rotor.add(blade);
      }

      grp.add(rotor);
      this.group.add(grp);
      this.windmills.push({ rotor, speed: sp.speed });
    });
  }

  // 7. 柔和彩条漂浮热气球（2 只低空热气球在默认双地图视角上方就能看见，另 2 只高空热气球旋转视角更壮观！）
  buildHotAirBalloons() {
    const specs = [
      { x: -3.5,  y: 3.1, z: -9.3,  sc: 0.66, cols: ["#f47296", "#fde047", "#93c5fd"], phase: 0.2, drift: 0.42 },
      { x: 4.1,   y: 3.3, z: -9.5,  sc: 0.68, cols: ["#60a5fa", "#a7f3d0", "#fca5a5"], phase: 2.1, drift: 0.40 },
      { x: 1.8,   y: 9.2, z: -19.8, sc: 1.02, cols: ["#c084fc", "#fde68a", "#f9a8d4"], phase: 4.0, drift: 0.60 },
      { x: -15.8, y: 6.4, z: -9.8,  sc: 0.78, cols: ["#34d399", "#fcd34d", "#fbcfe8"], phase: 1.4, drift: 0.42 }
    ];

    const basketMat = new THREE.MeshStandardMaterial({ color: 0xc89566, roughness: 0.8 });
    const cordMat = new THREE.MeshBasicMaterial({ color: 0x9b7a5e });
    const envGeo = new THREE.SphereGeometry(1.15, 22, 18);

    specs.forEach(sp => {
      const grp = new THREE.Group();
      grp.position.set(sp.x, sp.y, sp.z);
      grp.scale.setScalar(sp.sc);

      const tex = createBalloonStripeTexture(sp.cols[0], sp.cols[1], sp.cols[2]);
      const envMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.02 });
      const envelope = new THREE.Mesh(envGeo, envMat);
      envelope.scale.set(1.0, 1.24, 1.0);
      envelope.castShadow = true;
      grp.add(envelope);

      // 气球底部收敛口
      const neck = new THREE.Mesh(
        new THREE.CylinderGeometry(0.44, 0.28, 0.45, 14),
        new THREE.MeshStandardMaterial({ color: sp.cols[0], roughness: 0.5 })
      );
      neck.position.y = -1.32;
      grp.add(neck);

      // 小吊篮 + 4 根悬绳
      const basket = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 0.46), basketMat);
      basket.position.y = -2.18;
      grp.add(basket);

      const cordGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.68, 5);
      [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]].forEach(([cx, cz]) => {
        const cord = new THREE.Mesh(cordGeo, cordMat);
        cord.position.set(cx, -1.78, cz);
        grp.add(cord);
      });

      this.group.add(grp);
      this.balloons.push({
        grp,
        baseX: sp.x,
        baseY: sp.y,
        baseZ: sp.z,
        phase: sp.phase,
        drift: sp.drift
      });
    });
  }

  // 8. 棉花糖白云 + 透明马卡龙浮泡
  buildCloudsAndBubbles() {
    const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
    const puffGeo = new THREE.SphereGeometry(1, 14, 12);
    for (let i = 0; i < 9; i++) {
      const cg = new THREE.Group();
      const puffs = [
        [-1.15, 0, 0, 1.02],
        [0, 0.42, 0.1, 1.42],
        [1.15, 0.06, -0.05, 1.05],
        [-0.45, 0.25, -0.45, 0.88]
      ];
      puffs.forEach(([px, py, pz, r]) => {
        const p = new THREE.Mesh(puffGeo, cloudMat);
        p.position.set(px, py, pz);
        p.scale.set(r * 1.1, r * 0.82, r);
        cg.add(p);
      });
      cg.position.set(-28 + i * 7.6, 11.2 + (i % 3) * 1.8, -19 - (i % 3) * 4.5);
      cg.scale.setScalar(0.85 + (i % 3) * 0.18);
      this.group.add(cg);
      this.clouds.push({ grp: cg, speed: 0.24 + (i % 3) * 0.08 });
    }

    const bubbleGeo = new THREE.SphereGeometry(0.28, 14, 14);
    const bubbleColors = [0xffc6d9, 0xc4e7ff, 0xfff0b8, 0xc8f7e4, 0xe4d4ff];
    for (let i = 0; i < 20; i++) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: bubbleColors[i % bubbleColors.length],
        transparent: true,
        opacity: 0.34,
        roughness: 0.08,
        metalness: 0.05
      });
      const b = new THREE.Mesh(bubbleGeo, mat);
      const ang = (i / 20) * Math.PI * 2;
      const rad = 11.5 + (i % 4) * 3.2;
      b.scale.setScalar(0.55 + (i % 4) * 0.24);
      b.position.set(Math.cos(ang) * rad, 0.9 + (i % 5) * 1.9, Math.sin(ang) * rad * 0.72 - 2.0);
      b.userData = { speed: 0.28 + (i % 3) * 0.14, phase: i * 0.85 };
      this.group.add(b);
      this.bubbles.push(b);
    }
  }

  // 9. 轻盈缓落的马卡龙花瓣/光尘（极低数量 36 片，柔和点缀花园生机，零干扰！）
  buildFloatingPetals() {
    const count = 36;
    const geo = new THREE.CircleGeometry(0.11, 5);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide
    });
    this.petals = new THREE.InstancedMesh(geo, mat, count);
    const palette = [0xffc2d4, 0xfff0b5, 0xc9f2e2, 0xd8d2ff];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const rad = 10.5 + (i % 5) * 2.6;
      this.petalData.push({
        x: Math.cos(a) * rad,
        y: 1.2 + (i % 7) * 1.4,
        z: Math.sin(a) * rad * 0.72 - 2.0,
        vy: 0.22 + (i % 4) * 0.07,
        phase: i * 1.1
      });
      this._tmpColor.setHex(palette[i % palette.length]);
      this.petals.setColorAt(i, this._tmpColor);
    }
    if (this.petals.instanceColor) this.petals.instanceColor.needsUpdate = true;
    this.group.add(this.petals);
  }

  setChapterTheme(mode) {
    this.targetTheme = CHAPTER_THEMES[mode] || CHAPTER_THEMES.tf;
  }

  applyThemeImmediate(mode) {
    const th = CHAPTER_THEMES[mode] || CHAPTER_THEMES.tf;
    this.targetTheme = th;
    Object.keys(this.curColors).forEach(k => {
      if (th[k] !== undefined) this.curColors[k].setHex(th[k]);
    });
    this.pushThemeToScene(1.0);
  }

  pushThemeToScene(alpha) {
    const th = this.targetTheme;
    const keys = Object.keys(this.curColors);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (th[k] === undefined) continue;
      this._tmpColor.setHex(th[k]);
      this.curColors[k].lerp(this._tmpColor, alpha);
    }

    this.skyUniforms.uTopColor.value.copy(this.curColors.skyTop);
    this.skyUniforms.uMidColor.value.copy(this.curColors.skyMid);
    this.skyUniforms.uHorizonColor.value.copy(this.curColors.skyHorizon);

    if (this.scene.background && this.scene.background.isColor) {
      this.scene.background.copy(this.curColors.fog);
    }
    if (this.scene.fog) {
      this.scene.fog.color.copy(this.curColors.fog);
    }
    if (this.lights) {
      if (this.lights.hemi) {
        this.lights.hemi.color.copy(this.curColors.hemiSky);
        this.lights.hemi.groundColor.copy(this.curColors.hemiGround);
      }
      if (this.lights.sun) {
        this.lights.sun.color.copy(this.curColors.sunColor);
        this.lights.sun.intensity += (th.sunIntensity - this.lights.sun.intensity) * alpha;
      }
      if (this.lights.fill) {
        this.lights.fill.color.copy(this.curColors.fillColor);
        this.lights.fill.intensity += (th.fillIntensity - this.lights.fill.intensity) * alpha;
      }
    }

    this.meadowMat.color.copy(this.curColors.meadowTint);
    this.hillNearMat.color.copy(this.curColors.hillNear);
    this.hillMidMat.color.copy(this.curColors.hillMid);
    this.hillFarMat.color.copy(this.curColors.hillFar);
  }

  update(dt, time) {
    // 1. 平滑过渡章节天空与光影色温（约 0.8s 丝滑渐变）
    this.pushThemeToScene(Math.min(1, dt * 3.2));

    // 2. 小风车叶片优雅匀速旋转
    for (let i = 0; i < this.windmills.length; i++) {
      this.windmills[i].rotor.rotation.z += dt * this.windmills[i].speed;
    }

    // 3. 热气球柔和上下起伏与微风轻晃
    for (let i = 0; i < this.balloons.length; i++) {
      const b = this.balloons[i];
      b.grp.position.y = b.baseY + Math.sin(time * 0.72 + b.phase) * 0.55;
      b.grp.position.x = b.baseX + Math.sin(time * 0.35 + b.phase) * b.drift;
      b.grp.rotation.z = Math.sin(time * 0.6 + b.phase) * 0.05;
      b.grp.rotation.y = Math.sin(time * 0.25 + b.phase) * 0.22;
    }

    // 4. 白云缓缓飘过天际
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.grp.position.x += c.speed * dt;
      if (c.grp.position.x > 34) c.grp.position.x = -34;
    }

    // 5. 马卡龙泡泡轻盈上浮
    for (let i = 0; i < this.bubbles.length; i++) {
      const b = this.bubbles[i];
      b.position.y += b.userData.speed * dt;
      b.position.x += Math.sin(time * 1.1 + b.userData.phase) * 0.12 * dt;
      if (b.position.y > 11.2) b.position.y = 0.6;
    }

    // 6. 花瓣随微风飘落
    if (this.petals) {
      for (let i = 0; i < this.petalData.length; i++) {
        const p = this.petalData[i];
        p.y -= p.vy * dt;
        p.x += Math.sin(time * 1.4 + p.phase) * 0.22 * dt;
        if (p.y < 0.05) p.y = 9.5;
        this._dummy.position.set(p.x, p.y, p.z);
        this._dummy.rotation.set(time * 1.2 + p.phase, time * 0.9 + p.phase, Math.sin(time + p.phase));
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        this.petals.setMatrixAt(i, this._dummy.matrix);
      }
      this.petals.instanceMatrix.needsUpdate = true;
    }
  }
}
