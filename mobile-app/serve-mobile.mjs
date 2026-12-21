#!/usr/bin/env node
/**
 * Serveur mobile PWA zéro-dépendance + Proxy HTTP vers l'ESP32-C6
 * Permet d'ouvrir l'application sur iPhone / Android via le Wi-Fi local
 * tout en évitant les blocages CORS grâce à la route /proxy?target=...
 */

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';
const PROXY_TIMEOUT_MS = 6000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  setCorsHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * Retourne la liste des adresses IPv4 locales (Wi-Fi / Ethernet) de la machine.
 */
function getLocalIPv4Addresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.push({ name, address: entry.address });
      }
    }
  }
  return addresses;
}

/**
 * Lit le corps d'une requête entrante (limité à 1 Mo).
 */
function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    const MAX_BYTES = 1024 * 1024;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BYTES) {
        reject(new Error('Corps de requête trop volumineux'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Relaie une requête /proxy?target=http://volet.local/api/... vers l'ESP32-C6.
 */
async function handleProxy(req, res, urlObj) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const targetRaw = urlObj.searchParams.get('target');
  if (!targetRaw) {
    sendJson(res, 400, { ok: false, error: 'Paramètre "target" manquant (?target=http://volet.local/api/status)' });
    return;
  }

  let targetUrl;
  try {
    targetUrl = new URL(targetRaw);
  } catch {
    sendJson(res, 400, { ok: false, error: `URL cible invalide : ${targetRaw}` });
    return;
  }

  if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
    sendJson(res, 400, { ok: false, error: 'Seuls les protocoles HTTP et HTTPS sont autorisés' });
    return;
  }

  let bodyBuffer = Buffer.alloc(0);
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      bodyBuffer = await readRequestBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
      return;
    }
  }

  const transport = targetUrl.protocol === 'https:' ? https : http;
  const forwardHeaders = {
    Accept: req.headers.accept || 'application/json',
  };

  if (bodyBuffer.length > 0) {
    forwardHeaders['Content-Type'] = req.headers['content-type'] || 'application/json';
    forwardHeaders['Content-Length'] = bodyBuffer.length;
  }

  const proxyReq = transport.request(
    {
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: req.method,
      headers: forwardHeaders,
      timeout: PROXY_TIMEOUT_MS,
    },
    (proxyRes) => {
      setCorsHeaders(res);
      res.writeHead(proxyRes.statusCode || 502, {
        'Content-Type': proxyRes.headers['content-type'] || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('timeout', () => {
    proxyReq.destroy(new Error(`Délai dépassé (${PROXY_TIMEOUT_MS} ms)`));
  });

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      sendJson(res, 502, {
        ok: false,
        error: `Impossible de joindre ${targetUrl.origin} (${err.code || err.message})`,
      });
    }
  });

  if (bodyBuffer.length > 0) {
    proxyReq.write(bodyBuffer);
  }
  proxyReq.end();
}

/**
 * Sert les fichiers statiques de la PWA mobile.
 */
function handleStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/') reqPath = '/index.html';

  const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(ROOT_DIR, safePath);

  if (!filePath.startsWith(ROOT_DIR)) {
    sendJson(res, 403, { ok: false, error: 'Accès interdit' });
    return;
  }

  // Ne pas exposer le script serveur ou node_modules
  const rel = path.relative(ROOT_DIR, filePath);
  if (rel.startsWith('node_modules') || rel === 'serve-mobile.mjs') {
    sendJson(res, 404, { ok: false, error: 'Fichier introuvable' });
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // Fallback index.html pour navigation SPA si chemin sans extension
      if (!path.extname(filePath)) {
        const indexPath = path.join(ROOT_DIR, 'index.html');
        if (fs.existsSync(indexPath)) {
          filePath = indexPath;
        } else {
          sendJson(res, 404, { ok: false, error: 'Fichier introuvable' });
          return;
        }
      } else {
        sendJson(res, 404, { ok: false, error: `Fichier introuvable : ${reqPath}` });
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    setCorsHeaders(res);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' || ext === '.js' ? 'no-cache' : 'public, max-age=3600',
    });

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: 'Erreur de lecture du fichier' });
      }
    });
    stream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (urlObj.pathname === '/proxy') {
    handleProxy(req, res, urlObj);
    return;
  }

  if (urlObj.pathname === '/local-home') {
    const homeFile = path.resolve(__dirname, '..', 'home-config.json');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 500000) req.destroy(); });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          fs.writeFileSync(homeFile, JSON.stringify(parsed, null, 2), 'utf8');
          sendJson(res, 200, { ok: true, saved: true });
        } catch {
          sendJson(res, 400, { ok: false, error: 'JSON invalide' });
        }
      });
      return;
    }
    if (fs.existsSync(homeFile)) {
      try {
        sendJson(res, 200, JSON.parse(fs.readFileSync(homeFile, 'utf8')));
        return;
      } catch { /* fallback */ }
    }
    sendJson(res, 200, { ok: true, empty: true, devices: [] });
    return;
  }

  if (urlObj.pathname === '/health') {
    sendJson(res, 200, { ok: true, service: 'volet-profalux-mobile', port: PORT });
    return;
  }

  handleStatic(req, res, urlObj);
});

server.listen(PORT, HOST, () => {
  const ips = getLocalIPv4Addresses();
  console.log('');
  console.log('===============================================================');
  console.log('   Volet Profalux — Serveur Application Mobile (PWA + Proxy)');
  console.log('===============================================================');
  console.log(`  Sur cet ordinateur :  http://localhost:${PORT}`);
  if (ips.length > 0) {
    console.log('');
    console.log('  Sur iPhone / Android (même Wi-Fi) :');
    for (const { name, address } of ips) {
      console.log(`    -> http://${address}:${PORT}   (${name})`);
    }
  } else {
    console.log('  Aucune interface Wi-Fi/Ethernet IPv4 détectée.');
  }
  console.log('');
  console.log('  Proxy ESP32-C6 actif : /proxy?target=http://volet.local/api/status');
  console.log('  Astuce iPhone  : Safari -> Partager -> "Sur l\'écran d\'accueil"');
  console.log('  Astuce Android : Chrome -> Menu (⋮) -> "Installer l\'application"');
  console.log('===============================================================');
  console.log('');
});
