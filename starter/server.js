// The shared starter: a small web server built on Node's own modules, so a
// site runs from a fresh clone with no install. A site passes its public
// folder and its routes. Everything else here is the same for every site.
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const STARTER_PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const MAX_BODY_BYTES = 16 * 1024;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// Pages load scripts and styles only from this server, never inline.
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

export function sendJson(res, status, body) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': CONTENT_TYPES['.json'],
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

export async function sendFile(res, filePath) {
  const body = await readFile(filePath);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': CONTENT_TYPES[path.extname(filePath)] ?? 'application/octet-stream',
  });
  res.end(body);
}

// Reads a JSON request body. The whole body is read even when it is too
// large, so the client receives the 413 instead of a dropped connection.
export function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) return reject(new HttpError(413, 'The request is too large.'));
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'The request is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function sameSecret(a, b) {
  // Hash both so timingSafeEqual gets equal lengths and leaks nothing.
  const hash = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}

// Owner pages are open when no password is set (demo mode). With a password,
// the browser asks for it (HTTP Basic auth; any user name works).
// Returns true if the request may continue; otherwise it has sent a 401.
export function ownerAllowed(req, res, password) {
  if (!password) return true;
  const [scheme, encoded] = (req.headers.authorization ?? '').split(' ');
  const supplied =
    scheme === 'Basic' && encoded
      ? Buffer.from(encoded, 'base64').toString('utf8').split(':').slice(1).join(':')
      : '';
  if (sameSecret(supplied, password)) return true;
  res.writeHead(401, {
    ...SECURITY_HEADERS,
    'www-authenticate': 'Basic realm="Owner", charset="UTF-8"',
    'content-type': 'text/plain; charset=utf-8',
  });
  res.end('The owner password is required.');
  return false;
}

async function serveStatic(rawUrl, res, dirs) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname);
  } catch {
    throw new HttpError(400, 'Bad URL.');
  }
  if (pathname.includes('\0')) throw new HttpError(404, 'Not found.');
  if (pathname.endsWith('/')) pathname += 'index.html';

  for (const dir of dirs) {
    const filePath = path.join(dir, pathname);
    if (!filePath.startsWith(dir)) continue; // a "../" path that leaves the folder
    try {
      return await sendFile(res, filePath);
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'EISDIR') throw err;
    }
  }
  throw new HttpError(404, 'Not found.');
}

// routes: { 'METHOD /path': async (req, res) => {} }. Any other GET is a file
// from the site's public folder, then from the starter's (shared CSS).
export function createSiteServer({ publicDir, routes }) {
  const dirs = [publicDir, STARTER_PUBLIC_DIR].map((dir) => path.resolve(dir) + path.sep);

  return http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      const route = routes[`${req.method} ${pathname}`];
      if (route) return await route(req, res);
      if (req.method === 'GET' && !pathname.startsWith('/api/')) {
        return await serveStatic(req.url, res, dirs);
      }
      throw new HttpError(404, 'Not found.');
    } catch (err) {
      if (res.headersSent) return res.end();
      if (err instanceof HttpError) {
        return sendJson(res, err.status, { error: err.message, fields: err.fields });
      }
      console.error(err);
      sendJson(res, 500, { error: 'Something went wrong.' });
    }
  });
}
