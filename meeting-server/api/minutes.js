import { requireUser, send, readBody, parseJson } from '../lib/server.js';
import { SYSTEM } from '../lib/prompts.js';

const MODEL_RE = /^~?[\w.\-]+\/[\w.\-:]+$/;
const MAX_CHARS = 300000;
const BUDGET_MS = 280000;     // 전체 대기 한도 (Vercel maxDuration 300초보다 조금 짧게)
const PER_MODEL_MS = 150000;  // 다음 모델이 남아 있을 때 한 모델에 기다리는 최대 시간

class AiError extends Error {
  constructor(status, message, retry) { super(message); this.status = status; this.retry = retry; }
}

/** OpenRouter 모델 하나로 회의록 작성 */
async function tryModel(model, t, key, ms) {
  let r;
  try {
    r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    signal: AbortSignal.timeout(ms),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key, 'X-Title': 'AI Meeting Minutes' },
    body: JSON.stringify({
      model,
      max_tokens: 32000,
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: '다음 회의 내용을 회의록으로 정리해 주세요.\n\n<회의내용>\n' + t + '\n</회의내용>' }
      ]
    })
    });
  } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new AiError(504, model + ': ' + Math.round(ms / 1000) + '초 안에 응답하지 않음', true);
    throw new AiError(502, model + ': 연결 실패', true);
  }
  let j = null;
  try { j = await r.json(); } catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new AiError(504, model + ': ' + Math.round(ms / 1000) + '초 안에 응답하지 않음', true);
  }
  if (!r.ok || (j && j.error)) {
    const code = r.ok ? Number(j.error.code) || 502 : r.status;
    const msg = (j && j.error && j.error.message) || '';
    if (code === 401 || code === 403) throw new AiError(502, '서버의 OpenRouter API 키가 올바르지 않습니다. 관리자에게 문의하세요.', false);
    if (code === 402) throw new AiError(402, 'OpenRouter 크레딧이 부족합니다. 관리자에게 충전을 요청하세요.', false);
    if (code === 429) throw new AiError(429, model + ': 요청이 많아 거절됨 (무료 모델은 사용량 제한이 있습니다)', true);
    if (code === 400 && /model/i.test(msg)) throw new AiError(400, model + ': 모델 ID 오류 - ' + msg, true);
    throw new AiError(502, model + ': 오류 ' + code + (msg ? ' - ' + msg : ''), true);
  }
  const ch = j && j.choices && j.choices[0];
  if (!ch || !ch.message || !ch.message.content) throw new AiError(502, model + ': 응답이 비어 있음', true);
  if (ch.finish_reason === 'length') throw new AiError(422, model + ': 결과가 잘림 (회의 내용이 너무 깁니다)', true);
  let data;
  try { data = parseJson(ch.message.content); } catch { throw new AiError(502, model + ': 회의록 형식으로 답하지 못함', true); }
  if (!data || typeof data !== 'object' || (!data.topics && !data.agenda)) throw new AiError(502, model + ': 회의록 형식으로 답하지 못함', true);
  return { data, usage: j.usage || null, model: j.model || model };
}

/** POST /api/minutes  { text, model? }  →  { data: 회의록 JSON } */
export default async function handler(req, res) {
  try {
    const user = await requireUser(req, res);
    if (!user) return;

    const { text, model: wanted } = readBody(req);
    const t = String(text || '').trim();
    if (!t) return send(res, 400, { error: '회의 내용이 비어 있습니다.' });
    if (t.length > MAX_CHARS) return send(res, 413, { error: '회의 내용이 너무 깁니다 (최대 30만 자). 나눠서 작성해 주세요.' });

    // 쉼표로 여러 모델을 적으면 앞에서부터 차례로 시도 (실패 시 다음 모델)
    const models = [...new Set(String(wanted || process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-4.5')
      .split(',').map(s => s.trim()).filter(Boolean))];
    const bad = models.filter(m => !MODEL_RE.test(m));
    if (!models.length || bad.length) return send(res, 400, { error: '모델 ID 형식이 올바르지 않습니다: ' + (bad.join(', ') || '(비어 있음)') + '. 예: anthropic/claude-sonnet-4.5' });

    const key = process.env.OPENROUTER_API_KEY;
    if (!key) return send(res, 500, { error: '서버에 OPENROUTER_API_KEY 가 설정되지 않았습니다.' });

    // 서버 함수 제한(300초) 안에서 끝내기: 다음 모델이 남아 있으면 한 모델에 최대 150초만 기다림
    const deadline = Date.now() + BUDGET_MS;
    const fails = [];
    for (let i = 0; i < models.length; i++) {
      const model = models[i];
      const left = deadline - Date.now();
      if (left < 15000) { fails.push(model + ': 시간이 부족해 시도하지 못함'); continue; }
      const ms = i < models.length - 1 ? Math.min(PER_MODEL_MS, left - 15000) : left;
      try {
        const r = await tryModel(model, t, key, ms);
        return send(res, 200, { ...r, tried: fails });
      } catch (e) {
        if (!(e instanceof AiError) || !e.retry) throw e;
        fails.push(e.message);
        console.warn('[minutes] ' + e.message);
      }
    }
    const slow = fails.some(f => /응답하지 않음|시간이 부족/.test(f));
    send(res, 502, { error: (slow ? 'AI 회의록 작성이 시간 안에 끝나지 않았습니다. 무료 모델이 붐비는 중일 수 있으니 잠시 후 다시 눌러 주세요.' : '모든 모델이 실패했습니다.') + '\n- ' + fails.join('\n- ') });
  } catch (e) {
    if (e instanceof AiError) return send(res, e.status, { error: e.message });
    send(res, 500, { error: (e && e.message) || '서버 오류가 발생했습니다.' });
  }
}
