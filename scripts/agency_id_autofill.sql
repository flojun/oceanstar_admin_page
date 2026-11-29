-- 예약의 출처(source)로 여행사 agency_id 를 자동으로 채운다.
--
-- 왜: 여행사 화면의 수정·취소요청은 agency_id 로 자기 예약인지 확인한다.
-- 관리자가 예약관리에서 손으로 넣는 예약(출처 "KTB" 등)은 agency_id 없이 들어와
-- 여행사 목록에는 보여도 수정·취소가 "예약을 찾을 수 없습니다" 로 막혔다.
-- (2026-11-28/29 에 기존 예약 1,876건은 한 번에 채웠다.)
--
-- 규칙
--   * INSERT: agency_id 가 비어 있으면 출처로 찾아 채운다.
--   * UPDATE: 출처가 바뀌면, 이전 출처로 자동 연결됐던 id 만 새 출처를 따라간다
--             (새 출처가 여행사가 아니면 비운다). 출처가 그대로인데 비어 있으면 채운다.
--   * 출처 비교는 앞뒤 공백·대소문자를 무시한다 ("팜 ", "kTB" 도 잡힌다).
--   * 별칭 표에 없으면 agencies.name 과 같은지로 한 번 더 찾는다 (새 여행사 대비).

create table if not exists public.agency_source_aliases (
    source_key text primary key,            -- lower(btrim(source))
    agency_id  uuid not null references public.agencies(id) on delete cascade,
    created_at timestamptz not null default now()
);

-- 정책 없이 RLS 만 켠다 = anon/authenticated 는 못 읽고 서버(service role)·트리거만 쓴다.
alter table public.agency_source_aliases enable row level security;

insert into public.agency_source_aliases (source_key, agency_id)
select lower(btrim(m.src)), a.id
from (values
    ('KTB', 'ktb'),
    ('로얄', 'royal'),
    ('헬로', 'hello'), ('헬로우', 'hello'), ('핼로', 'hello'),
    ('한국', 'korea'),
    ('팜', 'pam'), ('팜투어', 'pam'),
    ('타미스', 'tamis'), ('탐', 'tamis')
) as m(src, login_id)
join public.agencies a on a.login_id = m.login_id
on conflict (source_key) do update set agency_id = excluded.agency_id;

create or replace function public.agency_id_for_source(src text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
    select coalesce(
        (select agency_id from public.agency_source_aliases where source_key = lower(btrim(src))),
        (select id from public.agencies where lower(btrim(name)) = lower(btrim(src)) limit 1)
    );
$$;

create or replace function public.fill_reservation_agency_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    old_auto uuid;
begin
    if tg_op = 'INSERT' then
        if new.agency_id is null then
            new.agency_id := public.agency_id_for_source(new.source);
        end if;
    elsif new.source is distinct from old.source then
        old_auto := public.agency_id_for_source(old.source);
        if new.agency_id is null or new.agency_id is not distinct from old_auto then
            new.agency_id := public.agency_id_for_source(new.source);
        end if;
    elsif new.agency_id is null then
        new.agency_id := public.agency_id_for_source(new.source);
    end if;
    return new;
end;
$$;

-- 브라우저(anon/authenticated)에서 RPC 로 부를 일은 없다.
revoke all on function public.agency_id_for_source(text) from public, anon, authenticated;
revoke all on function public.fill_reservation_agency_id() from public, anon, authenticated;

drop trigger if exists reservations_fill_agency_id on public.reservations;
create trigger reservations_fill_agency_id
    before insert or update on public.reservations
    for each row execute function public.fill_reservation_agency_id();
