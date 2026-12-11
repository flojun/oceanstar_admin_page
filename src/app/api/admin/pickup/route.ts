import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { getAdminUser } from '@/lib/adminAuth';

export async function POST(request: Request) {
    try {
        // 인증 검사
        const user = await getAdminUser();
        if (!user) {
            return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        // { id, time_1, time_2 }[]. 선셋(time_3)은 sunset_schedule 에서 계산하는 캐시라 여기서 받지 않는다.
        const { updates } = body;

        if (!Array.isArray(updates)) {
            return NextResponse.json(
                { success: false, error: 'Invalid payload format' },
                { status: 400 }
            );
        }

        // 행마다 update. 예전 upsert 는 표에 없는 updated_at 컬럼을 보내고 NOT NULL 인 name/lat/lng 를 빼먹어 저장이 안 됐다.
        const results = await Promise.all(
            updates.map((item: any) =>
                supabaseServer
                    .from('pickup_locations')
                    .update({ time_1: item.time_1 || null, time_2: item.time_2 || null })
                    .eq('id', item.id)
            )
        );
        const error = results.find((r) => r.error)?.error;

        if (error) {
            console.error('Supabase update error:', error);
            return NextResponse.json(
                { success: false, error: error.message },
                { status: 500 }
            );
        }

        return NextResponse.json({ success: true, message: '픽업 시간이 성공적으로 저장되었습니다.' });
    } catch (error) {
        console.error('Failed to update pickup locations:', error);
        return NextResponse.json(
            { success: false, error: 'Internal Server Error' },
            { status: 500 }
        );
    }
}
