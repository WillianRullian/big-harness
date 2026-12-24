import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTelemetrySnapshot } from './telemetry_core.mjs';
import {
  exportHarnessReport,
  generateHarnessReport,
  renderHarnessReportMarkdown,
  scaffoldSessionMemoryNote,
} from './report_engine.mjs';

function buildReportPayload(params = {}, fallbackConvId = '') {
  const scope = params?.scope === 'current' ? 'current' : 'recent';
  const conversationId = String(params?.conversationId || fallbackConvId || '');
  const limit = Math.max(1, Math.min(50, Number(params?.limit) || 10));
  const report = generateHarnessReport({ scope, conversationId, limit });
  const markdown = renderHarnessReportMarkdown(report);
  return { report, markdown };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
      if (raw.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw.trim() ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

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

  app.api('/api/report', (data) => {
    return buildReportPayload(data || {}, app.config?.conversationId || '');
  }, 'GET');

  const handleSidecarExport = (data) => {
    const payload = buildReportPayload(data || {}, app.config?.conversationId || '');
    const saved = exportHarnessReport(payload.report, { markdown: payload.markdown });
    return { ...saved, ...payload };
  };
  app.api('/api/report/export', handleSidecarExport, 'GET');
  app.api('/api/report/export', handleSidecarExport, 'POST');

  const handleSidecarMemoryScaffold = (data) => {
    const conv = data?.conversationId || app.config?.conversationId || '';
    return scaffoldSessionMemoryNote(conv);
  };
  app.api('/api/memory/scaffold', handleSidecarMemoryScaffold, 'GET');
  app.api('/api/memory/scaffold', handleSidecarMemoryScaffold, 'POST');

  app.run();
} else {
  const port = Number(process.env.PORT || 4789);
  const server = createServer(async (req, res) => {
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
    if (url.pathname === '/api/report') {
      const params = {
        scope: url.searchParams.get('scope') || 'recent',
        limit: url.searchParams.get('limit') || '10',
        conversationId: url.searchParams.get('conversationId') || '',
      };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(buildReportPayload(params)));
      return;
    }
    if (url.pathname === '/api/report/export' && (req.method === 'GET' || req.method === 'POST')) {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      const params = {
        scope: body.scope || url.searchParams.get('scope') || 'recent',
        limit: body.limit || url.searchParams.get('limit') || '10',
        conversationId: body.conversationId || url.searchParams.get('conversationId') || '',
      };
      const payload = buildReportPayload(params);
      const saved = exportHarnessReport(payload.report, { markdown: payload.markdown });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ...saved, ...payload }));
      return;
    }
    if (url.pathname === '/api/memory/scaffold' && (req.method === 'GET' || req.method === 'POST')) {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      const conv = body.conversationId || url.searchParams.get('conversationId') || '';
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(scaffoldSessionMemoryNote(conv)));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`[agent_monitor] standalone server listening on http://127.0.0.1:${port}`);
  });
}
