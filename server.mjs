// ==============================================================================
// SERVIDOR DE PRODUÇÃO UNIFICADO (EASYPANEL / DOCKER / NODE.JS)
// Serve o frontend estático (dist/) e executa todas as rotas /api/* (dist-api/)
// com compatibilidade total com os handlers VercelRequest / VercelResponse
// ==============================================================================

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DIST_DIR = path.resolve(__dirname, 'dist');
const API_DIR = path.resolve(__dirname, 'dist-api');
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

const API_ROUTE_MAP = new Map([
  ['/api/create-reservation', 'create-reservation.js'],
  ['/api/webhook-asaas', 'webhook-asaas.js'],
  ['/api/lookup', 'lookup.js'],
  ['/api/health', 'health.js'],
  ['/api/metrics', 'metrics.js'],
  ['/api/test-email', 'test-email.js'],
  ['/api/admin-inventory', 'admin-inventory.js'],
  ['/api/admin/inventory', 'admin-inventory.js'],
  ['/api/admin-settings', 'admin-settings.js'],
  ['/api/admin/settings', 'admin-settings.js'],
  ['/api/admin-registrations', 'admin-registrations.js'],
  ['/api/admin/registrations', 'admin-registrations.js'],
  ['/api/admin-operators', 'admin-operators.js'],
  ['/api/admin/operators', 'admin-operators.js'],
]);

const loadedHandlers = new Map();

async function getApiHandler(filename) {
  if (loadedHandlers.has(filename)) {
    return loadedHandlers.get(filename);
  }
  const fullPath = path.join(API_DIR, filename);
  const mod = await import(`file://${fullPath.replace(/\\/g, '/')}`);
  const fn = mod.default;
  if (typeof fn !== 'function') {
    throw new Error(`Handler padrão não encontrado em ${filename}`);
  }
  loadedHandlers.set(filename, fn);
  return fn;
}

function applySecurityHeaders(res, pathname) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');

  if (pathname.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  } else if (pathname.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' https://*.supabase.co https://viacep.com.br https://brasilapi.com.br; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
    );
  }
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload muito grande'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve(undefined);
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('application/json') || raw.trim().startsWith('{') || raw.trim().startsWith('[')) {
        try {
          return resolve(JSON.parse(raw));
        } catch {
          return resolve(raw);
        }
      }
      if (contentType.includes('application/x-www-form-urlencoded')) {
        const params = new URLSearchParams(raw);
        const obj = {};
        for (const [k, v] of params.entries()) obj[k] = v;
        return resolve(obj);
      }
      return resolve(raw);
    });
    req.on('error', reject);
  });
}

function enhanceResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(data));
    return res;
  };
  res.send = (data) => {
    if (data === undefined || data === null) {
      res.end();
      return res;
    }
    if (Buffer.isBuffer(data)) {
      res.end(data);
      return res;
    }
    if (typeof data === 'object') {
      return res.json(data);
    }
    res.end(String(data));
    return res;
  };
  return res;
}

function serveStaticFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end('Internal Server Error');
    }
  });
  stream.pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname.replace(/\/+$/, '') || '/';

    applySecurityHeaders(res, pathname);

    // 1. Rotas /api/*
    const apiFile = API_ROUTE_MAP.get(pathname);
    if (apiFile) {
      const query = {};
      for (const [k, v] of reqUrl.searchParams.entries()) {
        if (k in query) {
          query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
        } else {
          query[k] = v;
        }
      }

      req.query = query;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes((req.method || 'GET').toUpperCase())) {
        req.body = await readRequestBody(req);
      } else {
        req.body = undefined;
      }

      enhanceResponse(res);
      const handler = await getApiHandler(apiFile);
      await handler(req, res);
      return;
    }

    if (pathname.startsWith('/api/')) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'API endpoint not found' }));
      return;
    }

    // 2. Arquivos estáticos de dist/
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }

    const candidatePath = path.resolve(DIST_DIR, `.${decodedPath}`);
    if (candidatePath.startsWith(DIST_DIR) && fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
      serveStaticFile(res, candidatePath);
      return;
    }

    // Subdiretório com index.html (ex: /admin -> dist/admin/index.html)
    const dirIndex = path.resolve(candidatePath, 'index.html');
    if (dirIndex.startsWith(DIST_DIR) && fs.existsSync(dirIndex) && fs.statSync(dirIndex).isFile()) {
      serveStaticFile(res, dirIndex);
      return;
    }

    // 3. Fallback SPA -> dist/index.html
    const fallbackIndex = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(fallbackIndex)) {
      serveStaticFile(res, fallbackIndex);
      return;
    }

    res.statusCode = 404;
    res.end('Not Found');
  } catch (err) {
    console.error('[Server] Erro inesperado:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Internal Server Error' }));
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[Corrida Lajes Pintadas] Servidor ativo em http://${HOST}:${PORT} (NODE_ENV=${process.env.NODE_ENV || 'production'})`);
});
