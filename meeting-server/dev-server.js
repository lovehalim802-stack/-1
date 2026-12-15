// 로컬 실행용 서버: Vercel 없이 public/ 화면과 api/ 함수를 그대로 실행합니다.
// 실행: npm run local   (→ http://localhost:3000)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const pub = join(root, 'public');
const PORT = Number(process.env.PORT) || 3000;

const ROUTES = {
  '/api/config': './api/config.js',
  '/api/transcribe': './api/transcribe.js',
  '/api/minutes': './api/minutes.js'
};
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

function readJson(req) {
  return new Promise((ok, no) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 5 * 1024 * 1024) { no(new Error('요청이 너무 큽니다.')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      const s = Buffer.concat(chunks).toString('utf8');
      if (!s) return ok({});
      try { ok(JSON.parse(s)); } catch { ok(s); }
    });
    req.on('error', no);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const t0 = Date.now();
  try {
    const route = ROUTES[url.pathname];
    if (route) {
      const mod = await import(route);
      if (req.method === 'POST') req.body = await readJson(req);
      await mod.default(req, res);
      console.log(`${req.method} ${url.pathname} → ${res.statusCode} (${Date.now() - t0}ms)`);
      return;
    }
    const p = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const file = normalize(join(pub, p));
    if (!file.startsWith(pub)) { res.statusCode = 403; return res.end('Forbidden'); }
    const data = await readFile(file);
    res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') { res.statusCode = 404; return res.end('Not found'); }
    console.error(e);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: e.message || '서버 오류' }));
    }
  }
}).listen(PORT, () => {
  console.log(`\n  AI 회의록 로컬 서버 실행 중 →  http://localhost:${PORT}\n  (종료: Ctrl + C)\n`);
  const need = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY'];
  const missing = need.filter(k => !process.env[k] || /x{6,}|\.\.\.$/.test(process.env[k]));
  if (missing.length) console.warn('  ⚠ .env 에 아직 입력되지 않은 값: ' + missing.join(', ') + '\n');
});
