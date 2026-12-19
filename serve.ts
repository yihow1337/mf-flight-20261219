// A development static server for game/ (Node 22, standard library only):
//   node serve.ts [--port 8080]
// then open http://localhost:8080 — or http://localhost:8080/?shot=cover to see one of the
// authored screenshot frames. It binds to the loopback interface, serves only files that resolve
// inside game/, and sends no cache headers, which is all a browser needs to play the entry
// offline. It is a convenience for development and is not part of the hand-in.

import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const gameRoot = resolve(fileURLToPath(new URL('./game', import.meta.url)));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

function chosenPort(argv: string[]): number {
  const flag = argv.indexOf('--port');
  const requested = flag === -1 ? Number.NaN : Number(argv[flag + 1]);
  return Number.isInteger(requested) && requested > 0 && requested < 65536 ? requested : 8080;
}

/** Map a request path to a file inside game/, or null when it escapes the directory. */
function resolveRequestPath(requestUrl: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  } catch {
    return null;
  }
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = resolve(join(gameRoot, normalize(pathname)));
  if (file !== gameRoot && !file.startsWith(gameRoot + sep)) return null;
  return file;
}

const port = chosenPort(process.argv.slice(2));

createServer((request, response) => {
  const file = resolveRequestPath(request.url ?? '/');
  if (file === null) {
    response.writeHead(403).end('forbidden');
    return;
  }
  let size: number;
  try {
    const stats = statSync(file);
    if (!stats.isFile()) throw new Error('not a regular file');
    size = stats.size;
  } catch {
    response.writeHead(404).end('not found');
    return;
  }
  response.writeHead(200, {
    'content-type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': size,
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(response);
}).listen(port, '127.0.0.1', () => {
  console.log(`SKYWARD: CANYON CORRIDOR — game/ is on http://localhost:${port}`);
  console.log('  shots: /?shot=cover  /?shot=cockpit  /?shot=landing  /?shot=missions');
});
