/* ---------- 받아쓴 외국어 → 한국어 번역 (Google 번역, 키 없는 무료 주소) ----------
 * translate.googleapis.com 의 client=gtx 주소는 공식 API 가 아니어서
 * 예고 없이 막히거나 많이 쓰면 차단될 수 있습니다. 실패해도 받아쓰기 원문은 그대로 돌려줍니다. */
const GT = 'https://translate.googleapis.com/translate_a/single?client=gtx&tl=ko&dt=t&sl=';
export const TRANSLATE_FROM = { en: 'en', es: 'es', ja: 'ja', zh: 'zh-CN' };
const CHUNK = 3500;          // 한 번에 보낼 최대 글자 수
const PARALLEL = 3;          // 동시에 보낼 요청 수
const MARK = '  ↳ ';         // 번역 줄 앞 표시

async function gt(text, sl) {
  const r = await fetch(GT + encodeURIComponent(sl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'q=' + encodeURIComponent(text),
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new Error('Google 번역 응답 오류 ' + r.status);
  const j = await r.json();
  if (!Array.isArray(j) || !Array.isArray(j[0])) throw new Error('Google 번역 응답을 읽지 못했습니다.');
  return j[0].map(s => (s && s[0]) || '').join('');
}

/** 여러 줄을 묶어 번역하고, 줄 수가 어긋나면 그 묶음만 한 줄씩 다시 번역합니다. */
async function translateChunk(lines, sl) {
  const out = (await gt(lines.join('\n'), sl)).split('\n');
  if (out.length === lines.length) return out.map(s => s.trim());
  const one = [];
  for (const l of lines) one.push((await gt(l, sl)).replace(/\n+/g, ' ').trim());
  return one;
}

/**
 * "화자1: Hello" 같은 줄마다 바로 아래에 "  ↳ 안녕하세요" 를 붙입니다.
 * @returns {{ text: string, error?: string }}
 */
export async function addKoreanTranslation(text, lang) {
  const sl = TRANSLATE_FROM[lang];
  if (!sl || !text) return { text };

  const rows = text.split('\n').map(line => {
    const m = line.match(/^(화자\d+:\s*)(.*)$/);
    const body = (m ? m[2] : line).trim();
    return { line, body };
  });
  const todo = rows.filter(r => r.body);

  // 글자 수 기준으로 묶기
  const chunks = [];
  let cur = [], size = 0;
  for (const r of todo) {
    if (cur.length && size + r.body.length > CHUNK) { chunks.push(cur); cur = []; size = 0; }
    cur.push(r); size += r.body.length + 1;
  }
  if (cur.length) chunks.push(cur);

  try {
    let next = 0;
    const worker = async () => {
      while (next < chunks.length) {
        const c = chunks[next++];
        const ko = await translateChunk(c.map(r => r.body.slice(0, CHUNK)), sl);
        c.forEach((r, i) => { r.ko = ko[i] || ''; });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, chunks.length) }, worker));
  } catch (e) {
    return { text, error: '한국어 번역에 실패해 원문만 표시합니다. (' + ((e && e.message) || e) + ')' };
  }

  const out = [];
  for (const r of rows) {
    out.push(r.line);
    if (r.ko && r.ko !== r.body) out.push(MARK + r.ko);
  }
  return { text: out.join('\n') };
}
