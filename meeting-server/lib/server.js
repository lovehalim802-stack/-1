import { createClient } from '@supabase/supabase-js';

let _admin = null;

/** service_role 키로 만든 서버 전용 Supabase 클라이언트 (RLS 우회 — 서버에서만 사용) */
export function admin() {
  if (!_admin) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      throw new Error('서버 설정 오류: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 환경변수가 없습니다.');
    }
    _admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return _admin;
}

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export function readBody(req) {
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch { return {}; }
  }
  return req.body || {};
}

/**
 * POST + 로그인 확인. 통과하면 Supabase 사용자 객체를, 아니면 응답을 보내고 null 을 돌려준다.
 * ALLOWED_EMAILS 환경변수가 있으면 그 계정(또는 '@도메인')만 허용한다.
 */
export async function requireUser(req, res) {
  if (req.method !== 'POST') {
    send(res, 405, { error: 'POST 요청만 허용됩니다.' });
    return null;
  }
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  if (!m) {
    send(res, 401, { error: '로그인이 필요합니다.' });
    return null;
  }
  const { data, error } = await admin().auth.getUser(m[1]);
  if (error || !data || !data.user) {
    send(res, 401, { error: '로그인이 만료되었습니다. 다시 로그인해 주세요.' });
    return null;
  }
  const allow = (process.env.ALLOWED_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (allow.length) {
    const email = String(data.user.email || '').toLowerCase();
    const ok = allow.some(a => (a.startsWith('@') ? email.endsWith(a) : email === a));
    if (!ok) {
      send(res, 403, { error: '이 계정은 사용 권한이 없습니다. 관리자에게 문의하세요.' });
      return null;
    }
  }
  return data.user;
}

/** AI 응답에서 JSON 객체만 꺼내기 */
export function parseJson(s) {
  s = String(s || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(s); } catch {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
  throw new Error('AI 응답을 해석하지 못했습니다. 다른 모델로 시도해 보세요.');
}
