// AIMROBOTICS 3D 曼波导航算法游乐场 · 零依赖本地静态服务器
const http = require("http");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");

const ROOT = __dirname;
const START_PORT = 8765;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".vrm": "application/octet-stream",
  ".fbx": "application/octet-stream",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm"
};

function scanAssets() {
  const modelsDir = path.join(ROOT, "assets", "models");
  const audioDir = path.join(ROOT, "assets", "audio");
  const spritesDir = path.join(ROOT, "assets", "sprites");

  const listFiles = (dir, exts) => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter(f => exts.includes(path.extname(f).toLowerCase()))
      .sort();
  };

  const modelFiles = listFiles(modelsDir, [".glb", ".gltf", ".vrm", ".fbx"]);
  const findRoleModel = (prefix) => {
    const hit = modelFiles.find(f => f.toLowerCase().startsWith(prefix));
    if (hit) return `./assets/models/${encodeURIComponent(hit)}`;
    // Also check subfolder e.g. assets/models/teio/scene.gltf
    const subDir = path.join(modelsDir, prefix);
    if (fs.existsSync(subDir) && fs.statSync(subDir).isDirectory()) {
      const subFiles = listFiles(subDir, [".gltf", ".glb", ".vrm", ".fbx"]);
      if (subFiles.length > 0) {
        return `./assets/models/${encodeURIComponent(prefix)}/${encodeURIComponent(subFiles[0])}`;
      }
    }
    return null;
  };

  return {
    models: {
      mambo: findRoleModel("mambo"),
      teio: findRoleModel("teio"),
      goldship: findRoleModel("goldship"),
      all: modelFiles
    },
    audio: listFiles(audioDir, [".mp3", ".wav", ".ogg"]),
    sprites: listFiles(spritesDir, [".png", ".jpg", ".webp"])
  };
}

function createServer() {
  return http.createServer((req, res) => {
    const cleanUrl = (req.url || "/").split("?")[0];

    if (cleanUrl === "/api/assets") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(scanAssets()));
      return;
    }

    if (cleanUrl === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }

    let relPath;
    try {
      relPath = decodeURIComponent(cleanUrl === "/" ? "/index.html" : cleanUrl);
    } catch (_) {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }
    const fullPath = path.resolve(ROOT, "." + relPath);
    const relCheck = path.relative(ROOT, fullPath);
    if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    fs.stat(fullPath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404);
        res.end("Not found: " + relPath);
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      if (relPath === "/index.html") {
        const hasLocalModules = fs.existsSync(path.join(ROOT, "node_modules", "three", "build", "three.module.js"));
        let html = fs.readFileSync(fullPath, "utf8");
        if (hasLocalModules) {
          html = html.replace("<script>", "<script>window.__LOCAL_NODE_MODULES__ = true;</script>\n  <script>");
        }
        res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache" });
        res.end(html);
        return;
      }
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "no-cache"
      });
      fs.createReadStream(fullPath).pipe(res);
    });
  });
}

function tryListen(port) {
  const server = createServer();
  server.once("error", (err) => {
    if (err.code === "EADDRINUSE" && port < START_PORT + 20) {
      tryListen(port + 1);
    } else {
      console.error("Server error:", err);
      process.exit(1);
    }
  });
  server.listen(port, "127.0.0.1", () => {
    const url = `http://127.0.0.1:${port}/`;
    console.log("====================================================");
    console.log("  AIMROBOTICS 3D 曼波导航算法游乐场 已启动!");
    console.log("  访问地址:", url);
    console.log("  按 Ctrl+C 可关闭服务");
    console.log("====================================================");
    if (!process.argv.includes("--no-open")) {
      exec(`start "" "${url}"`);
    }
  });
}

tryListen(START_PORT);
