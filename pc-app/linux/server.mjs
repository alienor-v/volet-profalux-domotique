#!/usr/bin/env node
/**
 * Serveur HTTP local zero-dependance pour l'application PC Linux Volet Profalux.
 * - Sert l'interface web depuis ../../mobile-app
 * - Expose /proxy?target=http://... pour relayer GET/POST/PUT/DELETE vers l'ESP32-C6 sans CORS
 * - Expose /health et /pc-config (adresse ESP32 persistante dans ~/.config/volet-profalux/host.txt)
 */

import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PORT = Number.parseInt(process.env.PORT || "8780", 10) || 8780;
const DEFAULT_HOST = process.env.HOST || "127.0.0.1";
const DEFAULT_ESP_HOST = "http://volet.local";
const PROXY_TIMEOUT_MS = 8000;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8"
};

function parseArgs(argv) {
  const opts = {
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    mobileDir: path.resolve(__dirname, "..", "..", "mobile-app"),
    printPortFile: null,
    strictPort: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 65535) {
        opts.port = parsed;
      }
      i += 1;
    } else if (arg === "--host" && argv[i + 1]) {
      opts.host = argv[i + 1];
      i += 1;
    } else if (arg === "--mobile-dir" && argv[i + 1]) {
      opts.mobileDir = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === "--print-port-file" && argv[i + 1]) {
      opts.printPortFile = argv[i + 1];
      i += 1;
    } else if (arg === "--strict-port") {
      opts.strictPort = true;
    }
  }

  return opts;
}

function getConfigDir() {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  const dir = path.join(base, "volet-profalux");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function normalizeHost(raw) {
  if (!raw || typeof raw !== "string") {
    return DEFAULT_ESP_HOST;
  }
  let trimmed = raw.trim();
  if (!trimmed) {
    return DEFAULT_ESP_HOST;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = "http://" + trimmed;
  }
  trimmed = trimmed.replace(/\/+$/, "");
  return trimmed || DEFAULT_ESP_HOST;
}

function loadEspHost() {
  try {
    const hostFile = path.join(getConfigDir(), "host.txt");
    if (fs.existsSync(hostFile)) {
      return normalizeHost(fs.readFileSync(hostFile, "utf8"));
    }
  } catch {
    // Fallback par defaut
  }
  return DEFAULT_ESP_HOST;
}

function saveEspHost(host) {
  const normalized = normalizeHost(host);
  const hostFile = path.join(getConfigDir(), "host.txt");
  fs.writeFileSync(hostFile, normalized + "\n", "utf8");
  return normalized;
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readRequestBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Corps de requete trop volumineux"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function handleProxy(req, res, requestUrl) {
  const target = requestUrl.searchParams.get("target");
  if (!target) {
    sendJson(res, 400, {
      ok: false,
      error: "Parametre 'target' manquant (ex: /proxy?target=http://volet.local/api/status)"
    });
    return;
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(target);
  } catch {
    sendJson(res, 400, { ok: false, error: "URL cible mal formee." });
    return;
  }

  if (parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") {
    sendJson(res, 400, {
      ok: false,
      error: "Protocole non autorise : seuls http:// et https:// sont acceptes."
    });
    return;
  }

  const method = (req.method || "GET").toUpperCase();
  let bodyBuffer = Buffer.alloc(0);
  if (method !== "GET" && method !== "HEAD") {
    try {
      bodyBuffer = await readRequestBody(req);
    } catch (err) {
      sendJson(res, 413, { ok: false, error: err.message });
      return;
    }
  }

  const transport = parsedTarget.protocol === "https:" ? https : http;
  const forwardHeaders = {
    Accept: req.headers.accept || "application/json, */*"
  };
  if (bodyBuffer.length > 0) {
    forwardHeaders["Content-Type"] = req.headers["content-type"] || "application/json";
    forwardHeaders["Content-Length"] = String(bodyBuffer.length);
  }

  const upstreamReq = transport.request(
    {
      protocol: parsedTarget.protocol,
      hostname: parsedTarget.hostname,
      port: parsedTarget.port || (parsedTarget.protocol === "https:" ? 443 : 80),
      path: parsedTarget.pathname + parsedTarget.search,
      method,
      headers: forwardHeaders,
      timeout: PROXY_TIMEOUT_MS
    },
    (upstreamRes) => {
      const responseChunks = [];
      upstreamRes.on("data", (chunk) => responseChunks.push(chunk));
      upstreamRes.on("end", () => {
        const data = Buffer.concat(responseChunks);
        const contentType = upstreamRes.headers["content-type"] || "application/json; charset=utf-8";
        res.writeHead(upstreamRes.statusCode || 200, {
          "Content-Type": contentType,
          "Cache-Control": "no-store",
          "Content-Length": data.length
        });
        res.end(data);
      });
    }
  );

  upstreamReq.on("timeout", () => {
    upstreamReq.destroy(new Error("Delai depasse lors de la connexion a l'ESP32-C6"));
  });

  upstreamReq.on("error", (err) => {
    if (!res.headersSent) {
      sendJson(res, 502, {
        ok: false,
        error: "Impossible de joindre l'ESP32 (" + err.message + ")",
        target
      });
    }
  });

  if (bodyBuffer.length > 0) {
    upstreamReq.write(bodyBuffer);
  }
  upstreamReq.end();
}

function buildFallbackHtml() {
  const host = loadEspHost();
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Volet Profalux — Application Linux</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 32px; display: flex; justify-content: center; }
    .card { max-width: 520px; width: 100%; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 28px; }
    h1 { margin-top: 0; font-size: 1.5rem; }
    p { color: #cbd5e1; line-height: 1.5; }
    .row { display: flex; gap: 12px; margin: 18px 0; }
    button { flex: 1; padding: 14px; border: none; border-radius: 10px; font-size: 1rem; font-weight: 600; cursor: pointer; color: #fff; background: #2563eb; }
    button.stop { background: #dc2626; }
    input { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; font-size: 1rem; }
    #msg { margin-top: 14px; min-height: 22px; color: #38bdf8; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Volet Profalux — Mode secours Linux</h1>
    <p>Le serveur local Node.js fonctionne, mais le dossier <code>mobile-app</code> est introuvable. Commandes directes :</p>
    <label for="host">Adresse ESP32-C6</label>
    <input id="host" value="${host.replace(/"/g, "&quot;")}">
    <div class="row">
      <button onclick="cmd('open')">▲ Monter</button>
      <button class="stop" onclick="cmd('stop')">■ Stop</button>
      <button onclick="cmd('close')">▼ Descendre</button>
    </div>
    <div id="msg">Pret.</div>
  </div>
  <script>
    async function cmd(action) {
      const host = document.getElementById("host").value.replace(/\\/+$/, "");
      const msg = document.getElementById("msg");
      msg.textContent = "Envoi de " + action + "...";
      try {
        const res = await fetch("/proxy?target=" + encodeURIComponent(host + "/api/control"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action })
        });
        const txt = await res.text();
        msg.textContent = res.ok ? "OK : " + txt : "Erreur HTTP " + res.status + " : " + txt;
      } catch (err) {
        msg.textContent = "Erreur reseau : " + err.message;
      }
    }
  </script>
</body>
</html>`;
}

function serveStaticFile(res, mobileDir, pathname) {
  let relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Chemin URL invalide");
    return;
  }

  const normalizedRoot = path.resolve(mobileDir);
  const fullPath = path.resolve(normalizedRoot, relPath);
  if (fullPath !== normalizedRoot && !fullPath.startsWith(normalizedRoot + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Acces refuse");
    return;
  }

  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    const ext = path.extname(fullPath).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    const data = fs.readFileSync(fullPath);
    res.writeHead(200, {
      "Content-Type": mime,
      "Cache-Control": "no-cache",
      "Content-Length": data.length
    });
    res.end(data);
    return;
  }

  if (relPath === "index.html") {
    const html = buildFallbackHtml();
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": Buffer.byteLength(html)
    });
    res.end(html);
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Fichier introuvable : " + relPath);
}

const options = parseArgs(process.argv.slice(2));
let activePort = options.port;

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res);

  if ((req.method || "").toUpperCase() === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const requestUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
  const pathname = requestUrl.pathname || "/";

  try {
    if (pathname === "/proxy") {
      await handleProxy(req, res, requestUrl);
      return;
    }

    if (pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        app: "VoletProfalux-Linux",
        port: activePort,
        host: loadEspHost(),
        mobileDir: options.mobileDir,
        hasAssets: fs.existsSync(path.join(options.mobileDir, "index.html"))
      });
      return;
    }

    if (pathname === "/local-home") {
      const homeFile = path.resolve(options.mobileDir, "..", "home-config.json");
      if ((req.method || "").toUpperCase() === "POST") {
        const raw = await readRequestBody(req);
        try {
          const parsed = JSON.parse(raw.toString("utf8"));
          fs.writeFileSync(homeFile, JSON.stringify(parsed, null, 2), "utf8");
          sendJson(res, 200, { ok: true, saved: true });
        } catch {
          sendJson(res, 400, { ok: false, error: "JSON maison invalide" });
        }
        return;
      }
      if (fs.existsSync(homeFile)) {
        try {
          sendJson(res, 200, JSON.parse(fs.readFileSync(homeFile, "utf8")));
          return;
        } catch { /* fallback */ }
      }
      sendJson(res, 200, { ok: true, empty: true, devices: [] });
      return;
    }

    if (pathname === "/pc-config") {
      if ((req.method || "").toUpperCase() === "POST") {
        const raw = await readRequestBody(req);
        try {
          const parsed = JSON.parse(raw.toString("utf8"));
          if (parsed && typeof parsed.host === "string") {
            saveEspHost(parsed.host);
          }
        } catch {
          sendJson(res, 400, { ok: false, error: "JSON invalide" });
          return;
        }
      }
      sendJson(res, 200, {
        ok: true,
        host: loadEspHost(),
        platform: "linux",
        proxy: true
      });
      return;
    }

    serveStaticFile(res, options.mobileDir, pathname);
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: err.message || "Erreur interne serveur" });
    }
  }
});

function onListening() {
  const addr = server.address();
  activePort = typeof addr === "object" && addr ? addr.port : options.port;
  if (options.printPortFile) {
    try {
      fs.writeFileSync(options.printPortFile, String(activePort) + "\n", "utf8");
    } catch {
      // Non bloquant
    }
  }
  console.log(`[VoletProfalux] Serveur Linux actif sur http://${options.host}:${activePort}`);
  console.log(`[VoletProfalux] Dossier web : ${options.mobileDir}`);
}

server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && options.port !== 0 && !options.strictPort) {
    console.warn(`[VoletProfalux] Port ${options.port} deja utilise, bascule sur un port libre...`);
    options.port = 0;
    server.listen(0, options.host, onListening);
    return;
  }
  console.error("[VoletProfalux] Erreur serveur :", err.message);
  process.exit(1);
});

server.listen(options.port, options.host, onListening);

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
