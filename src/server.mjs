import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import worker from './index.js';
import { openDatabase } from './sqlite.mjs';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

async function fetchAsset(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  try {
    const pathname = decodeURIComponent(new URL(request.url).pathname);
    const path = resolve(publicDir, pathname === '/' ? 'index.html' : `.${pathname}`);
    const asset = relative(publicDir, path);
    if (!asset || asset === '..' || asset.startsWith(`..${sep}`) || isAbsolute(asset)) {
      return new Response('Not Found', { status: 404 });
    }
    const data = await readFile(path);
    return new Response(request.method === 'HEAD' ? null : data, {
      headers: {
        'Content-Type': contentTypes[extname(path)] || 'application/octet-stream',
        'Content-Length': String(data.length),
      },
    });
  } catch (error) {
    if (error instanceof URIError || error.code === 'ERR_INVALID_ARG_VALUE') {
      return new Response('Bad Request', { status: 400 });
    }
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) {
      return new Response('Not Found', { status: 404 });
    }
    throw error;
  }
}

const { ADMIN_PASSWORD, AUTH_SECRET } = process.env;
if (!ADMIN_PASSWORD?.trim() || ADMIN_PASSWORD === 'change_me') {
  throw new Error('请设置 ADMIN_PASSWORD，替换示例密码');
}
if (!AUTH_SECRET?.trim() || AUTH_SECRET === 'generate_with_openssl_rand_hex_32') {
  throw new Error('请设置 AUTH_SECRET，替换示例密钥');
}

const dbPath = process.env.SQLITE_PATH || './data/xiaomiev.sqlite';
await mkdir(dirname(dbPath), { recursive: true });
const env = { ...process.env, DB: openDatabase(dbPath), ASSETS: { fetch: fetchAsset } };

const server = createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, 'http://localhost');
    if (url.pathname === '/healthz' && incoming.method === 'GET') {
      env.DB.prepare('SELECT 1 FROM settings LIMIT 1').first();
      outgoing.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      outgoing.end('OK');
      return;
    }

    const options = { method: incoming.method, headers: incoming.headers };
    if (incoming.method !== 'GET' && incoming.method !== 'HEAD' &&
        (incoming.headers['content-length'] || incoming.headers['transfer-encoding'])) {
      options.body = incoming;
      options.duplex = 'half';
    }
    const response = await worker.fetch(new Request(url, options), env);
    outgoing.writeHead(response.status, [...response.headers]);
    if (response.body && incoming.method !== 'HEAD') {
      await pipeline(Readable.fromWeb(response.body), outgoing);
    } else {
      outgoing.end();
    }
  } catch (error) {
    if (outgoing.destroyed) return;
    console.error(error);
    if (outgoing.headersSent) {
      outgoing.destroy();
      return;
    }
    outgoing.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    outgoing.end('Internal Server Error');
  }
});

const hour = 60 * 60 * 1000;
let syncTimer;
let scheduledSync;
function scheduleSync() {
  syncTimer = setTimeout(() => {
    scheduleSync();
    if (scheduledSync) return;
    worker.scheduled({}, env, {
      waitUntil(promise) {
        scheduledSync = promise.finally(() => { scheduledSync = undefined; });
      },
    });
  }, hour - Date.now() % hour);
}

const port = Number(process.env.PORT || 8080);
server.listen(port, '0.0.0.0', () => {
  scheduleSync();
  console.log(`xiaomiev-cf listening on port ${port}`);
});

function shutdown() {
  clearTimeout(syncTimer);
  server.close(async () => {
    await scheduledSync;
    env.DB.close();
  });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
