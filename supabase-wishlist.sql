-- 구입 희망 도서 (위원이 책을 올리고, 다른 위원이 "추천"해서 추천 많은 순으로 구입)
-- 한 번만 실행하세요. (supabase-setup.sql, supabase-documents.sql, supabase-volunteer.sql 실행 후)
--  * 책 올리기·추천: 승인된 위원 (자원봉사 위원은 목록만 볼 수 있어요)
--  * 고치기·삭제: 올린 사람(추천 중일 때만) 또는 관리자·위원장·부위원장·총무
--  * 상태(추천 중 → 구입 결정 → 구입 완료 / 보류) 바꾸기: 관리자·위원장·부위원장·총무

create or replace function public.is_wish_manager() returns boolean
language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.profiles
    where id = auth.uid() and status = 'approved' and (role = 'admin' or position in ('위원장','부위원장','총무')));
$$;
revoke execute on function public.is_wish_manager() from public, anon;
grant execute on function public.is_wish_manager() to authenticated;

create table if not exists public.book_wishes (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 200),
  author text not null default '' check (char_length(author) <= 100),
  publisher text not null default '' check (char_length(publisher) <= 100),
  isbn text not null default '' check (char_length(isbn) <= 20),
  category text not null default '기타' check (category in ('어린이','청소년','소설·에세이','인문·역사','경제·자기계발','만화','생활·취미','기타')),
  reason text not null default '' check (char_length(reason) <= 500),
  price integer check (price is null or (price >= 0 and price <= 10000000)),
  price_url text not null default '' check (char_length(price_url) <= 500 and (price_url = '' or price_url ~* '^https?://')),
  price_checked_at date,
  status text not null default 'open' check (status in ('open','selected','bought','hold')),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists book_wishes_status_idx on public.book_wishes(status, created_at desc);

create table if not exists public.book_wish_votes (
  wish_id uuid not null references public.book_wishes(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  user_name text not null default '',
  created_at timestamptz not null default now(),
  primary key (wish_id, user_id)
);

alter table public.book_wishes enable row level security;
alter table public.book_wish_votes enable row level security;

-- 올린 사람·이름·시각은 서버가 정해요. 일반 위원은 상태를 바꿀 수 없고, 추천 중일 때만 내용을 고칠 수 있어요.
create or replace function public.book_wishes_prepare() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text := coalesce((select name from public.profiles where id = auth.uid()), '');
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid(); new.created_by_name := who; new.created_at := now(); new.updated_at := now();
    new.status := 'open';
  else
    new.created_by := old.created_by; new.created_by_name := old.created_by_name; new.created_at := old.created_at;
    new.updated_at := now();
    if not public.is_wish_manager() then
      new.status := old.status;
      if old.status <> 'open' then raise exception 'row-level security: 추천 중인 책만 고칠 수 있어요'; end if;
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists book_wishes_prepare_trg on public.book_wishes;
create trigger book_wishes_prepare_trg before insert or update on public.book_wishes
  for each row execute function public.book_wishes_prepare();
revoke execute on function public.book_wishes_prepare() from public, anon, authenticated;

create or replace function public.book_wish_votes_prepare() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  new.user_name := coalesce((select name from public.profiles where id = auth.uid()), '');
  new.created_at := now();
  return new;
end; $$;
drop trigger if exists book_wish_votes_prepare_trg on public.book_wish_votes;
create trigger book_wish_votes_prepare_trg before insert on public.book_wish_votes
  for each row execute function public.book_wish_votes_prepare();
revoke execute on function public.book_wish_votes_prepare() from public, anon, authenticated;

-- 책 목록
drop policy if exists "wishes read" on public.book_wishes;
create policy "wishes read" on public.book_wishes for select to authenticated using (public.is_member());
drop policy if exists "wishes insert" on public.book_wishes;
create policy "wishes insert" on public.book_wishes for insert to authenticated
  with check (public.is_member() and not public.is_volunteer() and created_by = auth.uid());
drop policy if exists "wishes update" on public.book_wishes;
create policy "wishes update" on public.book_wishes for update to authenticated
  using (public.is_wish_manager() or (created_by = auth.uid() and not public.is_volunteer()))
  with check (public.is_wish_manager() or (created_by = auth.uid() and not public.is_volunteer()));
drop policy if exists "wishes delete" on public.book_wishes;
create policy "wishes delete" on public.book_wishes for delete to authenticated
  using (public.is_wish_manager() or (created_by = auth.uid() and status = 'open'));

-- 추천
drop policy if exists "wish votes read" on public.book_wish_votes;
create policy "wish votes read" on public.book_wish_votes for select to authenticated using (public.is_member());
drop policy if exists "wish votes insert" on public.book_wish_votes;
create policy "wish votes insert" on public.book_wish_votes for insert to authenticated
  with check (public.is_member() and not public.is_volunteer()
    and exists (select 1 from public.book_wishes w where w.id = wish_id and w.status = 'open'));
drop policy if exists "wish votes delete" on public.book_wish_votes;
create policy "wish votes delete" on public.book_wish_votes for delete to authenticated
  using (user_id = auth.uid()
    and exists (select 1 from public.book_wishes w where w.id = wish_id and w.status = 'open'));
