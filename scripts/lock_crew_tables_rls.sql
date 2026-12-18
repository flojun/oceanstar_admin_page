-- 크루·차량·알림 표를 로그인(관리자) 전용으로.
-- 전제: /checkin 이 /api/checkin(서버, service role)을 쓰는 코드가 운영에 배포된 뒤 적용할 것.
--       배포 전에 적용하면 크루 체크인이 막힌다.
-- 서버(service role)는 RLS 를 우회하므로 영향 없음.

drop policy "Enable all access for captains" on public.captains;
drop policy "Enable all access for crew_members" on public.crew_members;
drop policy "Enable all access for crew_memos" on public.crew_memos;
drop policy "Enable all access for crew_schedules" on public.crew_schedules;
drop policy "attendance_insert" on public.crew_attendance;
drop policy "attendance_select" on public.crew_attendance;
drop policy "captain_attendance_insert" on public.captain_attendance;
drop policy "captain_attendance_select" on public.captain_attendance;
drop policy "Enable all access for authenticated users" on public.drivers;
drop policy "Enable read access for anon" on public.drivers;
drop policy "Allow all access" on public.daily_vehicle_status;
drop policy "Allow all access to authenticated users on agency_notifications" on public.agency_notifications;
drop policy "anon read" on public.shift_captains;

create policy "authenticated manage" on public.captains for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.crew_members for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.crew_memos for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.crew_schedules for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.crew_attendance for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.captain_attendance for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.drivers for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.daily_vehicle_status for all to authenticated using (true) with check (true);
create policy "authenticated manage" on public.agency_notifications for all to authenticated using (true) with check (true);
