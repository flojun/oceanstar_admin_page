import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { getHawaiiDateStr } from '@/lib/timeUtils';

// 크루 출근 체크인 (/checkin, 비로그인). PIN 확인을 서버에서 해서 크루 테이블을 anon 에 열지 않는다.
// POST { pin }          → 오늘 배정·출근 현황
// POST { pin, option }  → 출근 기록
// ponytail: PIN 시도 횟수 제한 없음 — 무차별 대입이 보이면 IP별 제한 추가
const OPTIONS = ['1부', '2부', '3부'];

const ROLES = {
    crew: { members: 'crew_members', schedules: 'crew_schedules', attendance: 'crew_attendance', idField: 'crew_id' },
    captain: { members: 'captains', schedules: 'shift_captains', attendance: 'captain_attendance', idField: 'captain_id' },
} as const;

export async function POST(req: Request) {
    try {
        const { pin, option } = await req.json();
        const p = typeof pin === 'string' ? pin.trim() : '';
        if (!p) return NextResponse.json({ error: 'Invalid PIN. Please check and try again.' }, { status: 401 });

        let role: keyof typeof ROLES | null = null;
        let member: { id: string; name: string } | null = null;
        for (const r of ['crew', 'captain'] as const) {
            const { data } = await supabaseServer.from(ROLES[r].members).select('id, name').eq('pin', p).maybeSingle();
            if (data) { role = r; member = data; break; }
        }
        if (!role || !member) return NextResponse.json({ error: 'Invalid PIN. Please check and try again.' }, { status: 401 });

        const t = ROLES[role];
        const date = getHawaiiDateStr();

        if (option !== undefined) {
            if (!OPTIONS.includes(option)) return NextResponse.json({ error: 'Invalid trip.' }, { status: 400 });
            const { error } = await supabaseServer.from(t.attendance).insert({ [t.idField]: member.id, date, option });
            if (error?.code === '23505') return NextResponse.json({ error: 'already' }, { status: 409 });
            if (error) throw error;
        }

        const [sched, att] = await Promise.all([
            supabaseServer.from(t.schedules).select('option').eq(t.idField, member.id).eq('date', date),
            supabaseServer.from(t.attendance).select('option').eq(t.idField, member.id).eq('date', date),
        ]);

        return NextResponse.json({
            name: member.name,
            role,
            date,
            schedules: (sched.data || []).map((s) => s.option),
            attended: (att.data || []).map((a) => a.option),
        });
    } catch (error) {
        console.error('checkin error:', error);
        return NextResponse.json({ error: (error as { message?: string })?.message || 'Server error' }, { status: 500 });
    }
}
