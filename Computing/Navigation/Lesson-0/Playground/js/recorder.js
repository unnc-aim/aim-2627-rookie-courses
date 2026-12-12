// 60fps 3D舞台 + HUD叠层 + 真实MP3音效 一键录制导出视频引擎
export class StageRecorder {
  constructor(getWebglCanvas, getHudCanvas, audioBank, getNavMapCanvas = null) {
    this.getWebglCanvas = getWebglCanvas;
    this.getHudCanvas = getHudCanvas;
    this.audioBank = audioBank;
    this.getNavMapCanvas = getNavMapCanvas;
    this.recording = false;
    this.recorder = null;
    this.chunks = [];
    this.compCanvas = document.createElement("canvas");
    this.compCanvas.width = 1280;
    this.compCanvas.height = 720;
    this.compCtx = this.compCanvas.getContext("2d");
    this.rafId = 0;
    this.filename = "AIMROBOTICS-nav-demo.webm";
  }

  isRecording() {
    return this.recording;
  }

  start(filename = "AIMROBOTICS-nav-demo.webm") {
    if (this.recording) return false;
    this.filename = filename;
    this.chunks = [];

    const glCanvas = this.getWebglCanvas();
    if (!glCanvas) return false;

    // 保持高清 720p（双地图开启时合成 1280x720 左现实3D + 右RViz导航地图；单3D时按真实比例导出！）
    const navCanvasInit = this.getNavMapCanvas ? this.getNavMapCanvas() : null;
    const hasDual = !!(navCanvasInit && navCanvasInit.offsetParent !== null && navCanvasInit.width > 0);
    if (hasDual) {
      this.compCanvas.width = 1280;
      this.compCanvas.height = 720;
    } else {
      const ratio = glCanvas.width / Math.max(1, glCanvas.height);
      this.compCanvas.height = 720;
      this.compCanvas.width = Math.max(640, (Math.round(720 * ratio) & ~1));
    }

    // 每帧合成：左现实世界 3D (+ HUD) + 右深色 RViz 导航地图
    const pump = () => {
      if (!this.recording) return;
      const g = this.getWebglCanvas();
      const h = this.getHudCanvas();
      const n = this.getNavMapCanvas ? this.getNavMapCanvas() : null;
      const dualNow = !!(n && n.offsetParent !== null && n.width > 0 && this.compCanvas.width === 1280);
      this.compCtx.clearRect(0, 0, this.compCanvas.width, this.compCanvas.height);
      if (dualNow) {
        const leftW = 820;
        const rightW = this.compCanvas.width - leftW;
        if (g) this.compCtx.drawImage(g, 0, 0, leftW, this.compCanvas.height);
        if (h) this.compCtx.drawImage(h, 0, 0, leftW, this.compCanvas.height);
        this.compCtx.fillStyle = "#141923";
        this.compCtx.fillRect(leftW, 0, rightW, this.compCanvas.height);
        this.compCtx.fillStyle = "#f8fafc";
        this.compCtx.font = "900 18px 'Microsoft YaHei', sans-serif";
        this.compCtx.fillText("🗺️ 导航地图 · RViz 机器人视角", leftW + 18, 36);
        const pad = 16;
        const availW = rightW - pad * 2;
        const availH = this.compCanvas.height - 76;
        const sc = Math.min(availW / Math.max(1, n.width), availH / Math.max(1, n.height));
        const dw = n.width * sc, dh = n.height * sc;
        this.compCtx.drawImage(n, leftW + (rightW - dw) * 0.5, 56 + (availH - dh) * 0.5, dw, dh);
      } else {
        if (g) this.compCtx.drawImage(g, 0, 0, this.compCanvas.width, this.compCanvas.height);
        if (h) this.compCtx.drawImage(h, 0, 0, this.compCanvas.width, this.compCanvas.height);
      }
      this.rafId = requestAnimationFrame(pump);
    };

    const videoStream = this.compCanvas.captureStream(60);
    this.videoStream = videoStream;
    const audioStream = this.audioBank ? this.audioBank.getRecordStream() : null;
    const tracks = [...videoStream.getVideoTracks()];
    if (audioStream) {
      tracks.push(...audioStream.getAudioTracks());
    }
    const combined = new MediaStream(tracks);

    if (typeof MediaRecorder === "undefined") {
      videoStream.getTracks().forEach(t => t.stop());
      return false;
    }

    const mimeCandidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm"
    ];
    const mimeType = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || "";

    try {
      this.recorder = mimeType
        ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 6_500_000 })
        : new MediaRecorder(combined, { videoBitsPerSecond: 6_500_000 });
    } catch (err) {
      console.error("[StageRecorder] Failed to create MediaRecorder:", err);
      videoStream.getTracks().forEach(t => t.stop());
      return false;
    }
    this.recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = this.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    };

    this.recording = true;
    pump();
    this.recorder.start(250);
    return true;
  }

  stop() {
    if (!this.recording) return;
    this.recording = false;
    cancelAnimationFrame(this.rafId);
    if (this.recorder && this.recorder.state !== "inactive") {
      this.recorder.stop();
    }
    if (this.videoStream) {
      this.videoStream.getTracks().forEach(t => t.stop());
      this.videoStream = null;
    }
  }
}
