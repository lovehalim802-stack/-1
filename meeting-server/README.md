# AI 회의록 서버

녹음 → **Gemini**로 받아쓰기·화자 구분 → **OpenRouter**로 회의록 작성 → **Supabase**에 저장.
서버는 **Vercel**의 Node.js 서버리스 함수로 동작합니다.

```
브라우저 (public/index.html)
  ├─ 로그인 ─────────────────────────────▶ Supabase Auth
  ├─ 녹음 파일 업로드 ──────────────────▶ Supabase Storage (recordings 버킷)
  ├─ POST /api/transcribe ─▶ Vercel 함수 ─▶ Storage에서 파일 꺼냄 ─▶ Gemini (화자 구분 받아쓰기)
  ├─ POST /api/minutes ────▶ Vercel 함수 ─▶ OpenRouter (회의록 작성)
  └─ 회의록 저장·목록·검색 ───────────────▶ Supabase DB (meetings 테이블, 본인 것만)
```

API 키(Gemini, OpenRouter, Supabase service_role)는 **Vercel 환경변수에만** 있고 브라우저로 나가지 않습니다.

## 폴더 구성

| 경로 | 내용 |
|---|---|
| `public/index.html` | 화면 (로그인, 회의록 목록, 녹음, 회의록 양식) |
| `api/config.js` | 브라우저용 공개 설정 (Supabase 주소, anon 키, 기본 모델) |
| `api/transcribe.js` | 녹음 → Gemini 받아쓰기·화자 구분 |
| `api/minutes.js` | 회의 내용 → OpenRouter 회의록 JSON |
| `lib/server.js` | 로그인 확인, 공통 함수 |
| `lib/prompts.js` | AI 지시문, 회의록 JSON 형식 |
| `supabase/schema.sql` | DB 테이블, 보안 정책, 녹음 저장소 |

---

## 1. Supabase 설정

1. [supabase.com](https://supabase.com)에서 새 프로젝트를 만듭니다. 리전은 **Northeast Asia (Seoul)** 을 권장합니다.
2. **SQL Editor**에서 `supabase/schema.sql` 내용을 전부 붙여 넣고 **Run**합니다.
   - `meetings` 테이블, 본인 회의록만 보이게 하는 보안 정책(RLS), 비공개 `recordings` 저장소가 만들어집니다.
3. **Authentication → Sign In / Providers → Email** 이 켜져 있는지 확인합니다.
   - 사내 인원만 쓰게 하려면 **Allow new users to sign up** 을 끄고, **Authentication → Users → Invite user** 로 초대합니다.
4. **Authentication → URL Configuration**
   - **Site URL**: 배포 후 받은 Vercel 주소 (예: `https://ai-meeting.vercel.app`)
   - **Redirect URLs**: 같은 주소를 추가 (로컬 테스트 시 `http://localhost:3000` 도)
5. **Project Settings → API** 에서 다음 세 값을 복사해 둡니다.
   - Project URL → `SUPABASE_URL`
   - anon (publishable) key → `SUPABASE_ANON_KEY`
   - service_role (secret) key → `SUPABASE_SERVICE_ROLE_KEY` (**절대 공개 금지**)

## 2. API 키 준비

- **Gemini**: [aistudio.google.com](https://aistudio.google.com) → Get API key → `GEMINI_API_KEY`
- **OpenRouter**: [openrouter.ai](https://openrouter.ai) → Keys → `OPENROUTER_API_KEY` (Credits 충전 필요)

## 3. Vercel 배포

### 방법 A. GitHub 연결 (PC에 Node.js 설치 불필요, 권장)

1. 이 `meeting-server` 폴더를 GitHub 저장소(비공개 권장)에 올립니다.
2. [vercel.com](https://vercel.com) → **Add New → Project** → 저장소 선택 → **Import**
   - Framework Preset: **Other** (그대로)
3. **Environment Variables** 에 `.env.example` 의 항목을 모두 입력하고 **Deploy**.
4. 이후 GitHub에 올릴 때마다 자동으로 다시 배포됩니다.

### 방법 B. Vercel CLI

```powershell
# Node.js 20 이상 설치 필요 (https://nodejs.org)
npm install
npm install -g vercel
vercel login
vercel            # 첫 배포 (질문에는 기본값으로 Enter)
vercel env add SUPABASE_URL       # 환경변수를 하나씩 추가 (나머지도 동일)
vercel --prod     # 운영 배포
```

로컬 실행: `.env.example` 을 `.env` 로 복사해 값을 채운 뒤 `vercel dev` → http://localhost:3000

## 4. 환경변수

| 이름 | 필수 | 설명 |
|---|---|---|
| `SUPABASE_URL` | ✔ | Supabase 프로젝트 주소 |
| `SUPABASE_ANON_KEY` | ✔ | 브라우저 로그인용 공개 키 |
| `SUPABASE_SERVICE_ROLE_KEY` | ✔ | 서버 전용 비밀 키 |
| `GEMINI_API_KEY` | ✔ | 받아쓰기·화자 구분 |
| `OPENROUTER_API_KEY` | ✔ | 회의록 작성 |
| `GEMINI_MODEL` | | 기본 `gemini-3.5-flash-lite` |
| `OPENROUTER_MODEL` | | 기본 `anthropic/claude-sonnet-4.5` |
| `ALLOWED_EMAILS` | | 사용 허용 계정. 예: `@mycompany.co.kr,partner@gmail.com` |

환경변수를 바꾼 뒤에는 Vercel에서 **Redeploy** 해야 적용됩니다.

## 5. 제한 사항

- **녹음 파일**: 파일당 최대 50MB (Supabase 무료 플랜 한도). 녹음과 업로드 파일은 올리기 전에 브라우저에서 **mp3(16kHz 모노 32kbps)** 로 변환되어 약 3시간 30분 분량까지 들어갑니다.
- **처리 시간**: 함수 최대 실행 시간 300초. 매우 긴 녹음은 시간 초과가 날 수 있으니 30~60분 단위로 나눠 녹음하길 권장합니다.
- **받아쓰기 형식**: mp3 변환은 [lamejs](https://github.com/zhuker/lamejs)를 씁니다. 변환에 실패하면 원본 형식으로 올리고, Gemini가 그 형식을 읽지 못하면 WAV로 바꿔 다시 시도합니다.
- **저장 공간**: Supabase 무료 플랜은 DB 500MB, Storage 1GB. 저장하지 않은 회의의 녹음 파일도 Storage에 남으니, 필요 없으면 대시보드 Storage에서 정리하세요.
- **Vercel Hobby(무료) 플랜**은 비상업용입니다. 회사 업무용이면 Pro 플랜을 검토하세요.
