/* ---------- 받아쓰기·화자 구분 (Gemini) ---------- */
export function sttPrompt(diarize, lang) {
  const langTxt = { ko: '한국어', en: '영어', es: '스페인어', ja: '일본어', zh: '중국어' }[lang] || '원래 언어 그대로';
  return diarize
    ? `이 회의 녹음을 ${langTxt}로 빠짐없이 그대로 받아쓰세요.
- 목소리로 말하는 사람을 구분해 처음 말한 순서대로 화자1, 화자2, 화자3 … 으로 표시합니다.
- 같은 목소리는 끝까지 같은 번호를 씁니다.
- 말하는 사람이 바뀔 때마다 새 줄에 "화자N: 내용" 형식으로 씁니다.
- 참석자가 자기 이름을 밝히더라도 표시는 화자 번호로 유지합니다.
- 요약하거나 고치지 말고, 받아쓴 내용 외에 다른 설명은 쓰지 마세요.`
    : `이 회의 녹음을 ${langTxt}로 빠짐없이 그대로 받아쓰세요. 요약하지 말고, 받아쓴 내용 외에 다른 설명은 쓰지 마세요.`;
}

/* ---------- 회의록 작성 (OpenRouter) ---------- */
const S = { type: 'string' };
export const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['datetime', 'place', 'purpose', 'writer', 'attendees', 'agenda', 'topics', 'solutions', 'next'],
  properties: {
    datetime: S, place: S, purpose: S, writer: S,
    attendees: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['org', 'name'], properties: { org: S, name: S } } },
    agenda: { type: 'array', items: S },
    topics: {
      type: 'array', items: {
        type: 'object', additionalProperties: false,
        required: ['title', 'background', 'discussion', 'opinions', 'decisions'],
        properties: {
          title: S, background: S,
          discussion: { type: 'array', items: S },
          opinions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['speaker', 'content'], properties: { speaker: S, content: S } } },
          decisions: { type: 'array', items: S }
        }
      }
    },
    solutions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['action', 'owner', 'due'], properties: { action: S, owner: S, due: S } } },
    next: { type: 'object', additionalProperties: false, required: ['datetime', 'place', 'agenda'], properties: { datetime: S, place: S, agenda: S } }
  }
};

export const SYSTEM = `당신은 회의 내용(녹취, 메모, 채팅 기록)을 한국어 공식 회의록으로 정리하는 비서입니다.
- 원문에 있는 사실만 씁니다. 원문에 없는 항목은 빈 문자열 "" 또는 빈 배열 []로 둡니다. 추측하거나 지어내지 않습니다.
- 문장은 간결한 개조식(~함, ~하기로 함)으로 씁니다.
- datetime은 "2026년 12월 8일 14:00 ~ 15:00"처럼 씁니다. 연도가 원문에 없으면 연도 없이 씁니다.
- 참석자 org는 "소속 / 직위" 형식, name은 성명만 씁니다. writer는 "소속 / 직위 / 성명" 형식입니다.
- agenda는 안건 제목 목록입니다.
- topics는 안건별 상세 기록입니다. agenda의 안건마다 topics 항목을 하나씩, 같은 순서로 만듭니다.
  · title: 안건 제목
  · background: 이 안건이 나온 배경·현황 (수치 포함)
  · discussion: 논의된 내용을 여러 항목으로 자세히
  · opinions: 발언자별 주요 의견 (speaker는 이름 또는 화자 표시, content는 그 사람이 말한 요지와 근거)
  · decisions: 이 안건에서 결정된 사항 (없으면 [])
- solutions는 해결방안·실행 과제와 담당자(owner)·기한(due)입니다.
- next는 다음 회의의 일시, 장소, 주요 안건입니다.
- 분량: 한 장에 들어가도록 줄이지 마세요. 회의록은 여러 장이 되는 것이 정상입니다.
  · 원문에 나온 안건·의견·수치·근거·결정·할 일을 하나도 빠뜨리지 않습니다. 항목 수에 제한이 없습니다.
  · 발언이 여러 번 나온 사람은 opinions에 여러 항목으로 나눠 씁니다.
  · 요약해서 합치기보다 원문의 흐름을 따라 구체적으로 풀어 씁니다.

반드시 아래 JSON 스키마를 따르는 JSON 객체 하나만 출력하세요. 설명, 마크다운, 코드블록 없이 JSON만 출력합니다.
${JSON.stringify(SCHEMA)}`;

/* ---------- 받아쓰기 반복 정리 ----------
 * 받아쓰기 AI가 같은 몇 줄을 계속 되풀이하는 경우(반복 루프)를 찾아 한 번만 남깁니다.
 * 1~10줄짜리 묶음이 연달아 3번 이상 똑같이 나오면 반복으로 봅니다. */
export function collapseRepeats(text) {
  const lines = text.split("\n");
  const same = (a, b, p) => { for (let k = 0; k < p; k++) if (lines[a + k] !== lines[b + k]) return false; return true; };
  const out = [];
  let removed = 0;
  for (let i = 0; i < lines.length;) {
    let done = false;
    for (let p = 1; p <= 10 && i + 3 * p <= lines.length; p++) {
      if (!lines.slice(i, i + p).some(l => l.trim())) continue;
      let n = 1;
      while (i + (n + 1) * p <= lines.length && same(i, i + n * p, p)) n++;
      if (n >= 3) { out.push(...lines.slice(i, i + p)); removed += (n - 1) * p; i += n * p; done = true; break; }
    }
    if (!done) out.push(lines[i++]);
  }
  return { text: out.join("\n"), removed };
}
