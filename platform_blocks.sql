-- 날짜·옵션 Block(마감/모객부족/기타): 플랫폼별 날짜·옵션 차단 요청 대기열
-- 웹사이트는 blocked_dates 를 바로 읽으므로 따로 처리할 것이 없다.
-- 마이리얼트립처럼 파트너센터를 브라우저로 닫아야 하는 곳만 여기에 쌓이고,
-- 맥 크롬의 Claude 가 pending 을 처리한 뒤 done / failed 로 바꾼다.
create table if not exists platform_blocks (
    id           uuid primary key default gen_random_uuid(),
    date         date not null,
    tour_id      text not null,                 -- morning1 / morning2 / sunset
    platform     text not null,                 -- 'mrt' (추후 'klook' 등)
    action       text not null check (action in ('block', 'unblock')),
    status       text not null default 'pending'
                 check (status in ('pending', 'done', 'failed', 'skipped')),
    reason       text,
    requested_at timestamptz not null default now(),
    done_at      timestamptz,
    note         text
);

create index if not exists platform_blocks_status_idx on platform_blocks (status, requested_at);
create index if not exists platform_blocks_slot_idx   on platform_blocks (date, tour_id, platform, requested_at desc);

alter table platform_blocks enable row level security;
drop policy if exists "authenticated manage" on platform_blocks;
create policy "authenticated manage" on platform_blocks
    for all to authenticated using (true) with check (true);
