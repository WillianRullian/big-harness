import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTelemetrySnapshot } from './telemetry_core.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATIC = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
};

let SidecarApp = null;
let SidecarResponse = null;
try {
  ({ SidecarApp, Response: SidecarResponse } = await import('sidecar_sdk'));
} catch {
  // Running standalone outside Antigravity sidecar runtime
}

if (SidecarApp && SidecarResponse) {
  const app = new SidecarApp();

  app.page('/', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));

  for (const [route, [file, contentType]] of Object.entries(STATIC)) {
    app.api(route, () => new SidecarResponse(readFileSync(join(__dirname, file), 'utf-8'), { contentType }), 'GET');
  }

  app.api('/api/telemetry', (data) => {
    const conv = data?.conversationId || app.config?.conversationId || '';
    return buildTelemetrySnapshot(conv);
  }, 'GET');

  app.run();
} else {
  const port = Number(process.env.PORT || 4789);
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(readFileSync(join(__dirname, 'index.html'), 'utf-8'));
      return;
    }
    if (STATIC[url.pathname]) {
      const [file, contentType] = STATIC[url.pathname];
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(readFileSync(join(__dirname, file), 'utf-8'));
      return;
    }
    if (url.pathname === '/api/telemetry') {
      const conv = url.searchParams.get('conversationId') || '';
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(buildTelemetrySnapshot(conv)));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`[agent_monitor] standalone server listening on http://127.0.0.1:${port}`);
  });
}
