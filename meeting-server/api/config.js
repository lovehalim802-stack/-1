import { send } from '../lib/server.js';

/** 브라우저가 로그인에 쓸 공개 설정 (anon 키는 공개돼도 되는 키). API 키는 절대 내보내지 않는다. */
export default function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL || '';
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';
  if (!supabaseUrl || !supabaseAnonKey) {
    return send(res, 500, { error: '서버 설정 오류: SUPABASE_URL / SUPABASE_ANON_KEY 환경변수가 없습니다.' });
  }
  send(res, 200, {
    supabaseUrl,
    supabaseAnonKey,
    sttModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    minutesModel: process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-4.5'
  });
}
