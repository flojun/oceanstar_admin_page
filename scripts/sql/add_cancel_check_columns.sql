-- 마이리얼트립 취소 메일 '확인필요' 흐름용 컬럼 (src/lib/cancelCheck.ts 참고)
-- status 는 자유 텍스트라 '확인필요' 값은 그대로 쓸 수 있다(체크 제약 없음, 2026-12-30 확인).
alter table public.reservations
    add column if not exists status_before_check text,          -- 확인필요로 바꾸기 전 상태. '확인 완료' 때 되돌린다
    add column if not exists check_reason        text,          -- 왜 확인필요인지 (명단·취소 화면에 보인다)
    add column if not exists check_attempts      integer not null default 0,  -- 파트너센터 자동 확인 실패 횟수
    add column if not exists check_result        jsonb;         -- Claude 가 적는 확인 결과. 서버가 반영 후 비운다

-- Claude 확인 작업이 집어 갈 행을 빨리 찾도록
create index if not exists reservations_check_needed_idx
    on public.reservations (status) where status = '확인필요';
