import { supabaseServer } from '@/lib/supabaseServer';

/**
 * 선셋(3부) 픽업 시각: 투어일 → 그날 운항 스케줄(sunset_schedule) → 장소별 시각(pickup_sunset_times 뷰).
 * 운항 일정은 사람이 DB 에 넣는다. 여기서 일몰을 계산하지 않는다. (scripts/sunset_schedule.sql)
 *
 * @param date 하와이 투어일 'YYYY-MM-DD'
 * @returns 장소명 → 'HH:MM'. 그날 정해진 스케줄이 없으면 빈 객체, DB 를 못 읽으면 null.
 */
export async function sunsetPickupTimes(date: string): Promise<Record<string, string> | null> {
    const { data: schedule, error } = await supabaseServer.rpc('sunset_schedule_for', { d: date });
    if (error) {
        console.error('[sunset] 스케줄 조회 실패:', error.message);
        return null;
    }
    if (!schedule) return {};

    const { data, error: timesError } = await supabaseServer
        .from('pickup_sunset_times')
        .select('name, pickup_time')
        .eq('schedule', schedule);
    if (timesError) {
        console.error('[sunset] 픽업 시각 조회 실패:', timesError.message);
        return null;
    }
    return Object.fromEntries(
        (data ?? []).map((r: { name: string; pickup_time: string }) => [r.name, String(r.pickup_time).slice(0, 5)]),
    );
}
