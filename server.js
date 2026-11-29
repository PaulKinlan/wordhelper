'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const findHandler = require('./api/find.js');

const PUBLIC_DIR = path.resolve(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

/**
 * Parses URL searchParams into a Vercel-compatible `req.query` object.
 * @param {URLSearchParams} searchParams
 * @returns {Record<string, string | string[]>}
 */
function searchParamsToQuery(searchParams) {
  const query = {};
  for (const key of new Set(searchParams.keys())) {
    const all = searchParams.getAll(key);
    query[key] = all.length > 1 ? all : all[0];
  }
  return query;
}

/**
 * Decorates Node's `ServerResponse` with Express/Vercel-style `.status()` and `.send()`/`.json()`.
 * @param {import('http').ServerResponse} res
 */
function decorateResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.send = (body) => {
    if (!res.headersSent && !res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
    res.end(body);
    return res;
  };
  res.json = (data) => {
    if (!res.headersSent && !res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(data));
    return res;
  };
  return res;
}

/**
 * Resolves a request pathname safely inside `PUBLIC_DIR`.
 * @param {string} pathname
 * @returns {string | null}
 */
function resolvePublicPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  const relativePath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relativePath);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

/**
 * Creates an HTTP server mirroring `vercel.json` rewrites and static `public/` hosting.
 * @returns {import('http').Server}
 */
function createServer() {
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.end('Method Not Allowed');
      return;
    }

    const url = new URL(req.url || '/', 'http://localhost');
    const { pathname, searchParams } = url;

    if (pathname === '/api/find' || pathname === '/api/find.js' || pathname === '/find') {
      req.query = searchParamsToQuery(searchParams);
      findHandler(req, decorateResponse(res));
      return;
    }

    if (pathname.startsWith('/find/')) {
      const query = searchParamsToQuery(searchParams);
      let rawPattern;
      try {
        rawPattern = decodeURIComponent(pathname.slice('/find/'.length));
      } catch {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Malformed URL encoding in pattern.' }));
        return;
      }
      query.pattern = rawPattern;
      req.query = query;
      findHandler(req, decorateResponse(res));
      return;
    }

    const filePath = resolvePublicPath(pathname);
    if (!filePath) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    fs.stat(filePath, (statErr, stats) => {
      if (statErr || !stats.isFile()) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Not Found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    });
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server = createServer();
  server.listen(port, () => {
    console.log(`Word Helper listening on http://localhost:${port}`);
  });
}

module.exports = { createServer };
