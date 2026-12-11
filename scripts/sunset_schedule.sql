-- 선셋(3부) 픽업 시각을 날짜별로 정한다.
--
-- 왜: 1부·2부 픽업 시각은 고정인데, 선셋은 계절(일몰)에 따라 통째로 30분~1시간씩 움직인다.
-- 지금까지 pickup_locations.time_3 은 비어 있었고, 선셋 시각은 코드 곳곳의 하드코딩 표로 굴러갔다.
--
-- 구조
--   * 픽업지마다 오프셋(offset_min) 하나. 녹색천막 = 0. 1부·2부·3부에 똑같이 적용된다.
--     (바우처 PDF 42개 본문으로 확인한 값)
--   * sunset_schedule_time: 스케줄 이름 → 녹색천막 픽업 시각. 이름이 곧 녹색천막 시각이다("230" = 14:30).
--     항구 출발은 녹색천막 + 30분. 새 스케줄(예: 215)은 이 표에 INSERT 한 줄이면 된다.
--   * sunset_schedule: 날짜 구간 → 스케줄. 사람이 정해 넣는다(일몰 −3시간 규칙). 런타임에 일몰을 계산하지 않는다.
--   * 장소별 시각 = 녹색천막 시각 + offset_min  (pickup_sunset_times 뷰)
--   * pickup_locations.time_3 은 "오늘 운항 중인 스케줄" 시각을 담는 캐시. sync_active_sunset_times() 가 채운다.
--     /api/pickup·결제완료 페이지는 투어일로 직접 계산하므로 캐시가 하루 늦어도 손님 화면은 틀리지 않는다.
--
-- RLS: pickup_locations 와 같이 끈다(기존 정책 유지).
-- Supabase MCP apply_migration 으로 적용(이름: sunset_schedule).

-- 1) 픽업지별 오프셋 ---------------------------------------------------------
alter table public.pickup_locations add column if not exists offset_min smallint;
comment on column public.pickup_locations.offset_min is
    '녹색천막 픽업 시각 대비 분(−20 ~ +20). 1부·2부·3부 공통.';
comment on column public.pickup_locations.time_3 is
    '캐시: 오늘 운항 중인 선셋 스케줄의 픽업 시각. 직접 고치지 말 것 — sync_active_sunset_times() 가 덮어쓴다.';

update public.pickup_locations p
   set offset_min = v.off
  from (values
        ('카할라', -20),
        ('HP', -10),
        ('녹색천막', 0), ('WR', 0), ('HGI', 0),
        ('HM', 5),
        ('IHOP', 10), ('카라이', 10), ('리츠칼튼', 10),
        ('프린스', 15), ('르네상스', 15), ('알라모아나', 15),
        ('직접', 20)
       ) as v(name, off)
 where p.name = v.name;

-- HIE(Holiday Inn Express): 바우처는 있는데 표에만 빠져 있었다.
-- 자사 웹사이트에는 노출하지 않는다(코드의 WEBSITE_HIDDEN_PICKUPS). 관리자·OTA 자동배정에서만 쓴다.
insert into public.pickup_locations (name, lat, lng, time_1, time_2, offset_min)
select 'HIE', 21.284113211275397, -157.8310788186476, '07:40', '10:40', 10
 where not exists (select 1 from public.pickup_locations where name = 'HIE');

-- 2) 스케줄 정의: 이름 → 녹색천막 픽업 시각 ---------------------------------
create table if not exists public.sunset_schedule_time (
    schedule  text primary key,
    base_time time not null,
    note      text
);
comment on table public.sunset_schedule_time is
    '선셋 스케줄 → 녹색천막 픽업 시각. 항구 출발 = base_time + 30분. 새 스케줄은 INSERT 한 줄.';

insert into public.sunset_schedule_time (schedule, base_time, note) values
    ('130', '13:30', '2026년 1월 이후 미사용 (정의만 유지)'),
    ('230', '14:30', null),
    ('300', '15:00', null),
    ('330', '15:30', null)
on conflict (schedule) do nothing;

-- 3) 운항 일정: 날짜 구간 → 스케줄 ------------------------------------------
create table if not exists public.sunset_schedule (
    id         bigint generated always as identity primary key,
    start_date date not null unique,
    end_date   date,  -- null = 기한 없음
    schedule   text not null references public.sunset_schedule_time (schedule),
    note       text,
    created_at timestamptz not null default now(),
    constraint sunset_schedule_dates_ok check (end_date is null or end_date >= start_date),
    -- 구간이 겹치면 하루에 스케줄이 둘이 되므로 DB 에서 막는다.
    constraint sunset_schedule_no_overlap exclude using gist (daterange(start_date, end_date, '[]') with &&)
);
comment on table public.sunset_schedule is
    '선셋 운항 일정(하와이 투어일 기준, 양 끝 포함). 일몰 −3시간 규칙으로 사람이 정해 넣는다.';

insert into public.sunset_schedule (start_date, end_date, schedule) values
    ('2026-10-13', '2027-02-16', '230'),
    ('2027-02-17', '2027-04-27', '300'),
    ('2027-04-28', '2027-09-01', '330'),
    ('2027-09-02', '2027-10-13', '300'),
    ('2027-10-14', '2028-02-16', '230'),
    ('2028-02-17', '2028-04-26', '300'),
    ('2028-04-27', '2028-08-31', '330'),
    ('2028-09-01', '2028-10-12', '300'),
    ('2028-10-13', null,         '230')
on conflict (start_date) do nothing;

-- 4) 날짜 → 스케줄 ----------------------------------------------------------
create or replace function public.sunset_schedule_for(d date)
returns text
language sql
stable
set search_path = public
as $$
    select schedule
      from public.sunset_schedule
     where start_date <= d
       and (end_date is null or end_date >= d)
     order by start_date desc
     limit 1
$$;
comment on function public.sunset_schedule_for(date) is
    '그 날짜(하와이 투어일)의 선셋 스케줄. 정해진 구간이 없으면 null.';

-- 5) 스케줄 × 장소 → 픽업 시각 ----------------------------------------------
create or replace view public.pickup_sunset_times
with (security_invoker = true) as
select t.schedule,
       p.name,
       p.offset_min,
       (t.base_time + make_interval(mins => p.offset_min))::time as pickup_time
  from public.sunset_schedule_time t
 cross join public.pickup_locations p
 where p.offset_min is not null;
comment on view public.pickup_sunset_times is
    '선셋 스케줄별 장소 픽업 시각 = 녹색천막 시각 + offset_min.';

-- 6) 캐시 갱신: 오늘 스케줄로 pickup_locations.time_3 을 채운다 ---------------
create or replace function public.sync_active_sunset_times()
returns text
language plpgsql
set search_path = public
as $$
declare
    today date := (now() at time zone 'Pacific/Honolulu')::date;
    s     text := public.sunset_schedule_for(today);
    base  time;
begin
    select base_time into base from public.sunset_schedule_time where schedule = s;

    update public.pickup_locations
       set time_3 = case
                        when base is null or offset_min is null then null
                        else (base + make_interval(mins => offset_min))::time
                    end
     where time_3 is distinct from case
                        when base is null or offset_min is null then null
                        else (base + make_interval(mins => offset_min))::time
                    end;

    return s;
end
$$;
comment on function public.sync_active_sunset_times() is
    '오늘(하와이) 운항 스케줄로 pickup_locations.time_3 캐시를 갱신하고, 적용한 스케줄 이름을 돌려준다.';

-- 손님 키(anon)로는 캐시를 건드리지 못하게. 서버(service_role)·cron 은 그대로 호출 가능.
revoke execute on function public.sync_active_sunset_times() from public, anon, authenticated;

select public.sync_active_sunset_times();
