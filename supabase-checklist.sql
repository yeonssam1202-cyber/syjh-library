-- 개관 준비 체크리스트를 모두가 함께 쓰도록 DB에 저장해요. (supabase-roles.sql, -volunteer.sql, -security.sql 실행 후 한 번만)
-- 읽기 = 승인 위원 모두 / 완료 체크·담당자 지정 = 재적 위원(자원봉사 제외) 누구나
-- 항목 추가·삭제·내용 수정 = checklist_edit 권한(위원장·부위원장·총무·감사, 관리자)

-- 1) 직책별 권한에 checklist_edit 추가
alter table public.role_permissions drop constraint if exists role_permissions_perm_check;
alter table public.role_permissions add constraint role_permissions_perm_check check (perm in (
  'minutes_write','expense_write','budget_edit','rules_edit','shifts_settings','docs_upload','tasks_write',
  'minutes_suggest','shifts_approve','notice_write','audit_write','export_basic','meeting_schedule','checklist_edit'));
insert into public.role_permissions (position, perm, allowed)
select p, 'checklist_edit', p in ('위원장','부위원장','총무','감사')
from unnest(array['위원장','부위원장','총무','감사','운영위원','자원봉사']) as p
on conflict (position, perm) do nothing;

-- 2) 표
create table if not exists public.checklist_items (
  id uuid primary key default gen_random_uuid(),
  phase text not null check (phase in ('p1','p2','p3','p4','p5','p6','p7')),
  title text not null check (char_length(title) between 1 and 100),
  due date not null,
  done boolean not null default false,
  done_at timestamptz,
  done_by uuid references public.profiles(id) on delete set null,
  done_by_name text not null default '',
  assignee uuid references public.profiles(id) on delete set null,
  note text not null default '' check (char_length(note) <= 500),
  from_minutes boolean not null default false,
  sort int not null default 1000,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.checklist_items enable row level security;

-- 3) 누가 언제 완료했는지는 서버가 기록하고, 권한 없는 사람은 내용(제목·단계·기한·메모)을 못 바꿔요
create or replace function public.checklist_prepare() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is null then return new; end if;          -- 관리 작업(초기 입력, 탈퇴 정리 등)
  if tg_op = 'INSERT' then
    new.created_by := auth.uid(); new.created_at := now();
    if new.done then
      new.done_at := now(); new.done_by := auth.uid();
      new.done_by_name := coalesce((select name from public.profiles where id = auth.uid()), '');
    else
      new.done_at := null; new.done_by := null; new.done_by_name := '';
    end if;
    return new;
  end if;
  if not public.has_perm('checklist_edit')
     and (new.title, new.phase, new.due, new.note, new.sort, new.from_minutes)
         is distinct from (old.title, old.phase, old.due, old.note, old.sort, old.from_minutes) then
    raise exception '항목 내용은 임원과 관리자만 바꿀 수 있어요.';
  end if;
  new.created_at := old.created_at;
  if new.created_by is not null then new.created_by := old.created_by; end if;
  if new.done is distinct from old.done then
    if new.done then
      new.done_at := now(); new.done_by := auth.uid();
      new.done_by_name := coalesce((select name from public.profiles where id = auth.uid()), '');
    else
      new.done_at := null; new.done_by := null; new.done_by_name := '';
    end if;
  else
    new.done_at := old.done_at; new.done_by_name := old.done_by_name;
    if new.done_by is not null then new.done_by := old.done_by; end if;
  end if;
  return new;
end; $$;
revoke execute on function public.checklist_prepare() from public, anon, authenticated;
drop trigger if exists checklist_prepare_trg on public.checklist_items;
create trigger checklist_prepare_trg before insert or update on public.checklist_items
  for each row execute function public.checklist_prepare();

revoke all on public.checklist_items from anon;
drop policy if exists "checklist read" on public.checklist_items;
create policy "checklist read" on public.checklist_items for select to authenticated using (public.is_member());
drop policy if exists "checklist insert" on public.checklist_items;
create policy "checklist insert" on public.checklist_items for insert to authenticated
  with check (public.has_perm('checklist_edit') and not public.is_volunteer());
drop policy if exists "checklist update" on public.checklist_items;
create policy "checklist update" on public.checklist_items for update to authenticated
  using (public.is_member() and not public.is_volunteer()) with check (public.is_member() and not public.is_volunteer());
drop policy if exists "checklist delete" on public.checklist_items;
create policy "checklist delete" on public.checklist_items for delete to authenticated
  using (public.has_perm('checklist_edit') and not public.is_volunteer());

-- 4) 지금 화면에 있던 51개 항목 옮기기 (표가 비어 있을 때만)
insert into public.checklist_items (phase, title, due, done, from_minutes, sort)
select v.phase, v.title, v.due::date, v.done, v.from_minutes, v.sort from (values
  ('p1','임원 선출','2026-10-08',true,false,0),
  ('p1','회칙 제정','2026-10-08',true,false,1),
  ('p1','입대의와 사업계획·예산 협의','2026-10-22',false,true,2),
  ('p1','관리사무소와 공간·관리비 협의','2026-10-20',false,true,3),
  ('p1','자원봉사자 모집 계획','2026-11-10',false,false,4),
  ('p1','구성신고서 제출·입대의 의결','2026-10-12',true,true,5),
  ('p1','운영비 집행 세칙 제정','2026-10-08',true,true,6),
  ('p1','사업비 신청서·사업계획서 제출','2026-10-16',false,true,7),
  ('p1','전용 회계장부·지급 계좌 만들기','2026-10-23',false,false,8),
  ('p1','회원 명부 정리','2026-10-30',false,false,9),
  ('p1','견적서·산출근거 준비','2026-10-16',false,false,10),
  ('p2','면적 확인','2026-10-08',true,false,11),
  ('p2','공간 조성 제안','2026-10-08',true,false,12),
  ('p2','공용비품 구입 제안','2026-10-21',false,true,13),
  ('p2','시설 점검·공사 요청','2026-10-24',false,false,14),
  ('p2','업무 장비 구입 제안','2026-10-28',false,false,15),
  ('p2','고밀도 서가 구역 구조안전 검토','2026-11-04',false,false,16),
  ('p2','계획안 전달·시공 협의','2026-11-11',false,false,17),
  ('p2','공사업체 입찰·선정(관리주체)','2026-11-25',false,false,18),
  ('p2','공사 준공 점검','2027-02-19',false,false,19),
  ('p3','입주민 연령대 파악','2026-10-19',false,false,20),
  ('p3','장서 확보 계획','2026-10-27',false,false,21),
  ('p3','기증 기준·캠페인','2026-11-06',false,false,22),
  ('p3','분류 체계(KDC) 정하기','2026-10-26',false,false,23),
  ('p3','라벨·서가 배열','2026-10-31',false,false,24),
  ('p3','장서 목록 전산 입력','2026-10-31',false,false,25),
  ('p3','장서대장·비품대장','2026-11-14',false,false,26),
  ('p3','희망도서 조사','2026-10-25',false,false,27),
  ('p3','도서 주문','2026-10-30',false,false,28),
  ('p4','LH 공모전·지자체 지원사업 확인','2026-12-10',false,false,29),
  ('p4','개인정보 동의서','2026-11-18',false,false,30),
  ('p4','작은도서관 등록 요건 확인','2026-12-03',false,false,31),
  ('p5','운영시간·휴관일 정하기','2026-11-20',false,false,32),
  ('p5','대출 규칙 정하기','2026-11-27',false,false,33),
  ('p5','이용자 등록·회원 카드','2026-12-15',false,false,34),
  ('p5','자원봉사 근무표·교육','2027-02-12',false,false,35),
  ('p5','이용 안내문','2027-01-22',false,false,36),
  ('p5','연간 운영계획','2026-12-18',false,false,37),
  ('p5','도서관 이름 공모전','2026-11-13',false,false,38),
  ('p6','입주민 홍보','2027-02-20',false,false,39),
  ('p6','개관식','2027-03-05',false,false,40),
  ('p6','이용자 등록 시작','2027-03-05',false,false,41),
  ('p6','독서문화 프로그램 계획','2027-01-15',false,false,42),
  ('p6','독서 동아리 모집','2026-12-12',false,false,43),
  ('p7','11월 정기회의','2026-11-12',false,false,44),
  ('p7','감사 보고','2026-12-28',false,false,45),
  ('p7','정산 및 실적보고서','2026-12-22',false,false,46),
  ('p7','미사용 지원금 처리','2026-12-29',false,false,47),
  ('p7','임원 재선출','2027-04-07',false,false,48),
  ('p7','정산 첨부자료','2026-12-22',false,false,49),
  ('p7','(개관 후) 구청 등록 확인·신청','2027-03-26',false,false,50)
) as v(phase, title, due, done, from_minutes, sort)
where not exists (select 1 from public.checklist_items);