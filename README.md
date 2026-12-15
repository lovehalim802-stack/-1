# AI 회의록

회의 녹음 → 화자 구분 받아쓰기 → AI 회의록 작성 → 저장·인쇄·Word 내보내기.

| 경로 | 내용 |
|---|---|
| [`meeting-server/`](meeting-server/) | **서버 버전** (Node.js + Vercel + Supabase). 로그인, 회의록 저장·검색, 녹음 보관. 설치·배포 방법은 [meeting-server/README.md](meeting-server/README.md) |
| `AI_회의록_API키.html` | 단독 실행 버전. 브라우저에서 바로 열고 Gemini·OpenRouter 키를 직접 입력해 사용 (키는 각자 브라우저에만 저장) |
| `serve.js` | 단독 실행 버전을 `http://localhost:3000` 으로 여는 로컬 서버. 실행: `node serve.js` |

## Vercel 배포 시

이 저장소를 Vercel에서 Import 할 때 **Root Directory 를 `meeting-server`** 로 지정하세요.
환경변수는 [meeting-server/.env.example](meeting-server/.env.example) 을 참고합니다.
