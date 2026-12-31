import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { getAdminUser } from '@/lib/adminAuth';
import { getHawaiiDateStr } from '@/lib/timeUtils';
import {
    BLOCKABLE_TOURS,
    BLOCK_PLATFORMS,
    BLOCK_REASONS,
    PLATFORM_LABEL,
    type SessionBlockState,
} from '@/lib/sessionBlock';

const TOUR_IDS = new Set(Object.values(BLOCKABLE_TOURS));
const TOUR_LABEL: Record<string, string> = Object.fromEntries(
    Object.entries(BLOCKABLE_TOURS).map(([label, id]) => [id, label]),
);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/admin/session-block?date=YYYY-MM-DD → 그날 1·2·3부의 Block 상태 */
export async function GET(request: Request) {
    const user = await getAdminUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

    const date = new URL(request.url).searchParams.get('date') || '';
    if (!DATE_RE.test(date)) {
        return NextResponse.json({ success: false, error: 'date 형식 오류' }, { status: 400 });
    }

    const [blocked, requests] = await Promise.all([
        supabaseServer.from('blocked_dates').select('tour_id, reason').eq('date', date),
        supabaseServer
            .from('platform_blocks')
            .select('tour_id, platform, action, status, note, requested_at')
            .eq('date', date)
            .order('requested_at', { ascending: false }),
    ]);
    if (blocked.error || requests.error) {
        return NextResponse.json(
            { success: false, error: (blocked.error || requests.error)?.message },
            { status: 500 },
        );
    }

    const states: SessionBlockState[] = [...TOUR_IDS].map((tourId) => {
        const row = (blocked.data ?? []).find((b) => b.tour_id === tourId);
        // 플랫폼마다 가장 최근 요청 하나만 보여 준다
        const latest = new Map<string, (typeof requests.data)[number]>();
        for (const r of requests.data ?? []) {
            if (r.tour_id === tourId && !latest.has(r.platform)) latest.set(r.platform, r);
        }
        return {
            tourId,
            blocked: !!row,
            reason: row?.reason ?? null,
            platforms: [...latest.values()].map((r) => ({
                platform: r.platform,
                action: r.action,
                status: r.status,
                note: r.note,
            })),
        };
    });
    return NextResponse.json({ success: true, states });
}

/** POST { date, tourId, action: 'block' | 'unblock', reason?: '마감' | '모객부족' | '기타' } */
export async function POST(request: Request) {
    const user = await getAdminUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const { date, tourId, action, reason } = body as { date?: string; tourId?: string; action?: string; reason?: string };

    if (!date || !DATE_RE.test(date) || !tourId || !TOUR_IDS.has(tourId) || (action !== 'block' && action !== 'unblock')) {
        return NextResponse.json({ success: false, error: '잘못된 요청' }, { status: 400 });
    }
    if (action === 'block' && !(BLOCK_REASONS as readonly string[]).includes(reason || '')) {
        return NextResponse.json({ success: false, error: '사유를 골라 주세요 (마감 / 모객부족 / 기타)' }, { status: 400 });
    }
    if (date < getHawaiiDateStr()) {
        return NextResponse.json({ success: false, error: '지난 날짜는 바꿀 수 없습니다' }, { status: 400 });
    }

    if (action === 'block') {
        // 1) 웹사이트·여행사 예약 차단 (이미 막혀 있으면 그대로 둔다)
        const { error } = await supabaseServer
            .from('blocked_dates')
            .upsert([{ date, tour_id: tourId, reason }], {
                onConflict: 'date,tour_id',
                ignoreDuplicates: true,
            });
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    } else {
        const { error } = await supabaseServer.from('blocked_dates').delete().eq('date', date).eq('tour_id', tourId);
        if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    // 2) 아직 처리 안 된 반대 요청은 의미가 없어졌으니 건너뛴다
    await supabaseServer
        .from('platform_blocks')
        .update({ status: 'skipped', note: '반대 요청으로 대체', done_at: new Date().toISOString() })
        .eq('date', date)
        .eq('tour_id', tourId)
        .eq('status', 'pending');

    // 3) 브라우저로 닫아야 하는 플랫폼 요청
    const { error: queueError } = await supabaseServer.from('platform_blocks').insert(
        BLOCK_PLATFORMS.map((platform) => ({
            date,
            tour_id: tourId,
            platform,
            action,
            reason: action === 'block' ? reason : null,
        })),
    );
    if (queueError) {
        return NextResponse.json({ success: false, error: queueError.message }, { status: 500 });
    }

    // 4) 맥의 Claude 예약 작업을 바로 깨운다. 실패해도 pending 은 남아 다음 정기 처리가 이어받는다.
    const fired = await fireClaudeRoutine(
        `[Block] ${date} ${TOUR_LABEL[tourId]} ${action === 'block' ? `닫기 (사유: ${reason})` : '다시 열기'}\n` +
            `platform_blocks 의 pending 요청(${BLOCK_PLATFORMS.map((p) => PLATFORM_LABEL[p] ?? p).join(', ')})을 처리해 주세요.`,
    );

    return NextResponse.json({ success: true, routineFired: fired });
}

async function fireClaudeRoutine(text: string): Promise<boolean> {
    const id = process.env.CLAUDE_BLOCK_ROUTINE_ID;
    const token = process.env.CLAUDE_BLOCK_ROUTINE_TOKEN;
    if (!id || !token) return false;
    try {
        const res = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${id}/fire`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'anthropic-version': '2026-10-21',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ text }),
        });
        if (!res.ok) console.error('[session-block] routine fire 실패', res.status);
        return res.ok;
    } catch (e) {
        console.error('[session-block] routine fire 오류', e);
        return false;
    }
}
