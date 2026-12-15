-- =====================================================================
--  AI 회의록 - Supabase 스키마
--  Supabase 대시보드 > SQL Editor 에 전체를 붙여 넣고 Run 하세요.
--  여러 번 실행해도 안전합니다.
-- =====================================================================

-- 1) 회의록 테이블 ------------------------------------------------------
create table if not exists public.meetings (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title        text not null default '',          -- 목록에 보일 제목 (회의목적/첫 안건)
  meeting_at   text not null default '',          -- 회의일시 (양식에 적힌 그대로)
  place        text not null default '',
  content      jsonb not null default '{}'::jsonb, -- 회의록 양식 전체 (참석자, 안건별 표, 해결방안 등)
  transcript   text not null default '',           -- 회의 원문 (화자별 녹취록)
  audio_paths  text[] not null default '{}',       -- Storage 'recordings' 버킷의 녹음 파일 경로
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists meetings_user_updated_idx
  on public.meetings (user_id, updated_at desc);

-- 수정 시각 자동 갱신
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists meetings_updated_at on public.meetings;
create trigger meetings_updated_at
  before update on public.meetings
  for each row execute function public.set_updated_at();

-- 2) 행 단위 보안 (각자 자기 회의록만) ------------------------------------
alter table public.meetings enable row level security;

-- 로그인 사용자에게만 테이블 권한 부여 (비로그인 anon 은 접근 불가)
-- (최근 Supabase 프로젝트는 새 테이블에 기본 권한을 주지 않으므로 반드시 필요)
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.meetings to authenticated, service_role;
revoke all on public.meetings from anon;

drop policy if exists meetings_select_own on public.meetings;
drop policy if exists meetings_insert_own on public.meetings;
drop policy if exists meetings_update_own on public.meetings;
drop policy if exists meetings_delete_own on public.meetings;

create policy meetings_select_own on public.meetings
  for select to authenticated using ((select auth.uid()) = user_id);
create policy meetings_insert_own on public.meetings
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy meetings_update_own on public.meetings
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy meetings_delete_own on public.meetings
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 3) 녹음 파일 저장소 (비공개 버킷, 파일당 최대 50MB) ----------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('recordings', 'recordings', false, 52428800)
on conflict (id) do nothing;

-- 경로 규칙: recordings/{사용자 id}/{파일명}  → 자기 폴더만 읽기·쓰기·삭제
drop policy if exists recordings_select_own on storage.objects;
drop policy if exists recordings_insert_own on storage.objects;
drop policy if exists recordings_delete_own on storage.objects;

create policy recordings_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'recordings' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy recordings_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'recordings' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy recordings_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'recordings' and (storage.foldername(name))[1] = (select auth.uid())::text);
