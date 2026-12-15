-- 선셋(3부) 예약의 픽업 장소에 픽업 시각을 자동으로 붙인다: "HM" → "HM (2:35)".
--
-- 왜: 바우처·알림톡·리컨펌·배차는 픽업 장소 괄호의 시각을 1순위로 본다.
-- 웹사이트·OTA 자동가져오기·여행사·관리자 입력 어디로 들어오든 같은 규칙이 걸리도록 DB 에서 한다.
-- 시각은 선셋 시간표(scripts/sunset_schedule.sql)에서 투어일 기준으로 계산한다.
--
-- 규칙 (옵션에 3부/선셋/sunset 이 들어간 예약만)
--   1. 괄호 없는 장소 코드("HM")가 들어오면 → 그 투어일 시각을 붙인다.
--      INSERT, 또는 UPDATE 로 픽업 장소·투어일·옵션 중 하나가 바뀔 때.
--      pickup_locations 에 없는 이름(호텔명 등)이나 스케줄이 없는 날짜면 그대로 둔다.
--   2. 투어일만 바뀌고 붙어 있던 시각이 "예전 날짜의 자동 시각"과 같으면 → 새 날짜 시각으로 바꾼다.
--      운영자가 손으로 다르게 적은 시각은 건드리지 않는다.
--   3. 3부 → 1·2부로 바뀌었고 붙어 있던 시각이 자동 시각이면 → 시각을 뗀다.
--   그 밖의 괄호("HM (홍길동)", 여러 장소 나눔 등)는 건드리지 않는다.
--
-- Supabase MCP apply_migration 으로 적용(이름: reservations_sunset_pickup_time).

-- 장소 코드 + 투어일 → "HM (2:35)". 정할 수 없으면 null.
create or replace function public.sunset_pickup_label(loc text, d date)
returns text
language sql
stable
set search_path = public
as $$
    select p.name || ' (' || to_char(p.pickup_time, 'FMHH12:MI') || ')'
      from public.pickup_sunset_times p
     where p.name = btrim(loc)
       and p.schedule = public.sunset_schedule_for(d)
$$;
comment on function public.sunset_pickup_label(text, date) is
    '선셋 픽업 장소 표기: 장소 코드 + 투어일 → "HM (2:35)". 정할 수 없으면 null.';

create or replace function public.reservations_sunset_pickup_time()
returns trigger
language plpgsql
set search_path = public
as $$
declare
    new_sunset boolean := coalesce(new.option, '') ~* '3부|선셋|sunset';
    old_sunset boolean := false;
    loc        text    := btrim(coalesce(new.pickup_location, ''));
    base       text    := btrim(regexp_replace(coalesce(new.pickup_location, ''), '\s*\(.*\)\s*$', ''));
    has_paren  boolean := position('(' in coalesce(new.pickup_location, '')) > 0;
    -- 붙어 있는 괄호가 예전 값 기준 자동 시각과 같은지 (공백 차이는 무시)
    was_auto   boolean := false;
    label      text;
begin
    if loc = '' or new.tour_date is null then
        return new;
    end if;

    if tg_op = 'UPDATE' then
        old_sunset := coalesce(old.option, '') ~* '3부|선셋|sunset';
        if has_paren and old.tour_date is not null and new.pickup_location = old.pickup_location then
            was_auto := replace(loc, ' ', '') =
                        replace(coalesce(public.sunset_pickup_label(base, old.tour_date), ''), ' ', '');
        end if;
    end if;

    -- 3. 선셋이 아니게 됐는데 자동으로 붙였던 시각이 남아 있으면 뗀다
    if not new_sunset then
        if old_sunset and was_auto then
            new.pickup_location := base;
        end if;
        return new;
    end if;

    -- 1. 괄호 없는 장소 코드 → 시각을 붙인다
    if not has_paren then
        if tg_op = 'INSERT'
           or new.pickup_location is distinct from old.pickup_location
           or new.tour_date      is distinct from old.tour_date
           or new.option         is distinct from old.option then
            label := public.sunset_pickup_label(loc, new.tour_date);
            if label is not null then
                new.pickup_location := label;
            end if;
        end if;
        return new;
    end if;

    -- 2. 투어일만 바뀌었고 시각이 예전 날짜의 자동 시각이면 새 날짜로 바꾼다
    if tg_op = 'UPDATE' and was_auto and new.tour_date is distinct from old.tour_date then
        label := public.sunset_pickup_label(base, new.tour_date);
        if label is not null then
            new.pickup_location := label;
        end if;
    end if;

    return new;
end
$$;
comment on function public.reservations_sunset_pickup_time() is
    '선셋 예약의 픽업 장소에 선셋 시간표 기준 시각을 붙인다 ("HM" → "HM (2:35)"). scripts/sunset_pickup_time_trigger.sql';

drop trigger if exists reservations_sunset_pickup_time on public.reservations;
create trigger reservations_sunset_pickup_time
    before insert or update of pickup_location, tour_date, option on public.reservations
    for each row execute function public.reservations_sunset_pickup_time();
