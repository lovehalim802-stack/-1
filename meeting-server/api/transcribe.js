import { requireUser, send, readBody, admin } from '../lib/server.js';
import { sttPrompt, collapseRepeats } from '../lib/prompts.js';
import { addKoreanTranslation, TRANSLATE_FROM } from '../lib/translate.js';

const BUCKET = 'recordings';
const GEMINI = 'https://generativelanguage.googleapis.com';
const INLINE_MAX = 15 * 1024 * 1024; // 이보다 크면 Gemini Files API로 올린 뒤 처리
const MIME = {
  wav: 'audio/wav', mp3: 'audio/mp3', ogg: 'audio/ogg', flac: 'audio/flac',
  aac: 'audio/aac', aiff: 'audio/aiff', webm: 'audio/webm', m4a: 'audio/mp4', mp4: 'audio/mp4'
};

class GemError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function gemFail(r) {
  let msg = '';
  try { const j = await r.json(); msg = (j && j.error && j.error.message) || ''; } catch {}
  return new GemError(r.status, msg);
}

/** 큰 파일: Gemini Files API (resumable upload) */
async function uploadToGemini(buf, mime, key) {
  const start = await fetch(GEMINI + '/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': key,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(buf.length),
      'X-Goog-Upload-Header-Content-Type': mime,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: 'meeting-audio' } })
  });
  if (!start.ok) throw await gemFail(start);
  const url = start.headers.get('x-goog-upload-url');
  if (!url) throw new GemError(502, 'Gemini 파일 업로드 주소를 받지 못했습니다.');

  const up = await fetch(url, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body: buf
  });
  if (!up.ok) throw await gemFail(up);
  let file = (await up.json()).file;

  for (let i = 0; i < 60 && file && file.state === 'PROCESSING'; i++) {
    await sleep(2000);
    const r = await fetch(GEMINI + '/v1beta/' + file.name, { headers: { 'x-goog-api-key': key } });
    if (!r.ok) throw await gemFail(r);
    file = await r.json();
  }
  if (!file || file.state !== 'ACTIVE') throw new GemError(400, 'Gemini가 오디오 파일을 처리하지 못했습니다 (' + (file && file.state) + ').');
  return file;
}

async function deleteGeminiFile(name, key) {
  try { await fetch(GEMINI + '/v1beta/' + name, { method: 'DELETE', headers: { 'x-goog-api-key': key } }); } catch {}
}

/** POST /api/transcribe  { path, diarize, lang, model? }  →  { text, speakers, truncated } */
export default async function handler(req, res) {
  try {
    const user = await requireUser(req, res);
    if (!user) return;

    const { path, diarize = true, lang = 'ko', model: wanted } = readBody(req);
    const p = String(path || '');
    if (!p.startsWith(user.id + '/') || p.includes('..')) return send(res, 403, { error: '이 녹음 파일에 접근할 수 없습니다.' });

    const key = process.env.GEMINI_API_KEY;
    if (!key) return send(res, 500, { error: '서버에 GEMINI_API_KEY 가 설정되지 않았습니다.' });

    const model = String(wanted || process.env.GEMINI_MODEL || 'gemini-3.5-flash').trim().replace(/^google\//, '').replace(/^models\//, '');
    if (!/^[\w.\-]+$/.test(model)) return send(res, 400, { error: '받아쓰기 모델 이름이 올바르지 않습니다. 예: gemini-3.5-flash' });

    const ext = (p.split('.').pop() || '').toLowerCase();
    const mime = MIME[ext];
    if (!mime) return send(res, 415, { error: '지원하지 않는 파일 형식입니다 (' + ext + ').', code: 'UNSUPPORTED_FORMAT' });

    // 1) Supabase Storage 에서 녹음 파일 가져오기
    const { data: blob, error: dlErr } = await admin().storage.from(BUCKET).download(p);
    if (dlErr || !blob) return send(res, 404, { error: '녹음 파일을 찾지 못했습니다.' });
    const buf = Buffer.from(await blob.arrayBuffer());

    // 2) Gemini 로 받아쓰기 + 화자 구분
    let audioPart, uploaded = null;
    if (buf.length <= INLINE_MAX) {
      audioPart = { inline_data: { mime_type: mime, data: buf.toString('base64') } };
    } else {
      uploaded = await uploadToGemini(buf, mime, key);
      audioPart = { file_data: { mime_type: uploaded.mimeType || mime, file_uri: uploaded.uri } };
    }

    let r;
    try {
      r = await fetch(GEMINI + '/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: sttPrompt(!!diarize, lang) }, audioPart] }],
          generationConfig: { maxOutputTokens: 65536 } // Gemini 3 계열은 temperature 기본값(1.0) 권장: 낮추면 같은 문장을 되풀이할 수 있음
        })
      });
      if (!r.ok) throw await gemFail(r);
    } finally {
      if (uploaded) deleteGeminiFile(uploaded.name, key);
    }

    const j = await r.json();
    const c = j && j.candidates && j.candidates[0];
    if (!c) {
      const br = j && j.promptFeedback && j.promptFeedback.blockReason;
      return send(res, 422, { error: br ? 'AI가 이 녹음의 처리를 거절했습니다 (' + br + ').' : 'AI 응답에 결과가 없습니다.' });
    }
    let text = ((c.content && c.content.parts) || []).map(x => x.text || '').join('').trim()
      .replace(/^```\w*\s*|```$/g, '').trim();
    const truncated = c.finishReason === 'MAX_TOKENS';
    // 받아쓰기 AI가 같은 몇 줄을 되풀이하면(반복 루프) 한 번만 남김
    const rep = collapseRepeats(text);
    text = rep.text;
    const speakers = [...new Set(text.match(/^화자\d+(?=:)/gm) || [])];

    // 3) 영어·스페인어·일본어·중국어면 줄마다 한국어 번역을 붙임 (실패해도 원문은 돌려줌)
    const tr = await addKoreanTranslation(text, lang);
    text = tr.text;
    if (truncated) text += '\n(※ 녹음이 길어 받아쓰기가 중간에 끊겼습니다. 녹음을 나눠서 올려 주세요.)';
    if (rep.removed) text += '\n(※ 받아쓰기 AI가 같은 내용을 되풀이해 ' + rep.removed + '줄을 정리했습니다. 반복이 시작된 부분부터는 내용이 정확하지 않을 수 있으니 녹음을 확인해 주세요.)';

    send(res, 200, { text, speakers, truncated, model, translateError: tr.error || undefined, translated: !!TRANSLATE_FROM[lang] && !tr.error });
  } catch (e) {
    if (e instanceof GemError) {
      const m = e.message || '';
      if (e.status === 400 && /mime|unsupported|audio format|invalid argument/i.test(m) && !/api key/i.test(m)) {
        return send(res, 415, { error: '이 오디오 형식을 AI가 읽지 못했습니다.', code: 'UNSUPPORTED_FORMAT' });
      }
      if (e.status === 403 || (e.status === 400 && /api key/i.test(m))) return send(res, 502, { error: '서버의 Gemini API 키가 올바르지 않습니다. 관리자에게 문의하세요.' });
      if (e.status === 404) return send(res, 400, { error: '받아쓰기 모델 이름을 확인해 주세요 (예: gemini-3.5-flash). ' + m });
      if (e.status === 429) return send(res, 429, { error: 'Gemini 사용 한도를 넘었습니다. 잠시 후 다시 시도해 주세요.' });
      return send(res, 502, { error: 'Gemini 오류 ' + e.status + (m ? ': ' + m : '') });
    }
    send(res, 500, { error: (e && e.message) || '서버 오류가 발생했습니다.' });
  }
}
