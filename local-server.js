// Не требует npm install: локальная разработка через `npm start`.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import worker from './src/index.js';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 8787);
let localSecrets = {};
try { localSecrets = parseEnv(await readFile(join(root, '.dev.vars'), 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const env = { ...localSecrets, ...process.env };
{
  await mkdir(join(root, '.wrangler'), { recursive: true });
  const { openLocalDatabase } = await import('./scripts/local-db.js');
  env.DB = openLocalDatabase(env.OHP_LOCAL_DB_PATH || join(root, '.wrangler/local-auth.sqlite'));
}
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/auth.js', ['auth.js', 'text/javascript; charset=utf-8']],
  ['/queues.js', ['queues.js', 'text/javascript; charset=utf-8']],
  ['/errors.js', ['errors.js', 'text/javascript; charset=utf-8']],
  ['/vladdrop.js', ['vladdrop.js', 'text/javascript; charset=utf-8']],
  ['/vladdrop-stats.js', ['vladdrop-stats.js', 'text/javascript; charset=utf-8']],
  ['/vladdrop-community.js', ['vladdrop-community.js', 'text/javascript; charset=utf-8']],
  ['/vladdrop-core.js', ['vladdrop-core.js', 'text/javascript; charset=utf-8']],
  ['/vladdrop.css', ['vladdrop.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
]);

createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname.startsWith('/api/')) {
      const chunks = [];
      let bytes = 0;
      for await (const part of req) {
        bytes += part.length;
        if (bytes > (pathname === '/api/telegram/webhook' ? 32768 : 4096)) {
          res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Слишком большой запрос.' }));
          return;
        }
        chunks.push(part);
      }
      const request = new Request(`http://localhost:${port}${req.url}`, {
        method: req.method,
        headers: req.headers,
        ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Buffer.concat(chunks) })
      });
      const response = await worker.fetch(request, env);
      const responseHeaders = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) responseHeaders['set-cookie'] = cookies;
      res.writeHead(response.status, responseHeaders);
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const memeAsset = /^\/memes\/[a-z0-9-]+\.(?:webp|jpg)$/.test(pathname);
    const file = memeAsset ? [pathname.slice(1), pathname.endsWith('.jpg') ? 'image/jpeg' : 'image/webp'] : files.get(pathname);
    if (!file || req.method !== 'GET') {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const contents = await readFile(join(root, 'public', file[0]));
    res.writeHead(200, {
      'content-type': file[1],
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer'
    });
    res.end(contents);
  } catch (error) {
    console.error(error);
    res.writeHead(500);
    res.end('Internal Server Error');
  }
}).listen(port, '0.0.0.0', () => {
  console.log(`Локальный сайт открыт: http://localhost:${port}`);
});
