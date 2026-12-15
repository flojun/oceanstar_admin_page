import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { sunsetPickupTimes } from '@/lib/sunsetSchedule';
import { pickupBaseName } from '@/constants/pickupLocations';

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const orderId = searchParams.get('order_id');

    if (!orderId) {
        return NextResponse.json({ error: 'Missing order_id' }, { status: 400 });
    }

    try {
        // order_id alone is not proof of ownership - it is printed on vouchers
        // and typed into the public review form. Return only what the booking
        // success page renders, never the booker's name/phone/email/price.
        const { data: reservation, error } = await supabaseServer
            .from('reservations')
            .select('order_id, tour_date, option, pickup_location')
            .eq('order_id', orderId)
            .single();

        if (error || !reservation) {
            return NextResponse.json({ error: 'Not found' }, { status: 404 });
        }

        let pickupData = null;
        // 선셋 예약은 "HM (2:35)" 처럼 시각이 붙어 있어 장소 코드만 떼어 찾는다
        const pickupName = pickupBaseName(reservation.pickup_location);
        if (pickupName && pickupName !== 'DIRECT' && pickupName !== '직접') {
            const { data } = await supabaseServer
                .from('pickup_locations')
                .select('*')
                .eq('name', pickupName)
                .single();
            pickupData = data;
            // time_3 은 '오늘' 스케줄 캐시라, 선셋 시각은 이 예약의 투어일로 다시 계산한다
            if (pickupData && reservation.tour_date) {
                const sunset = await sunsetPickupTimes(String(reservation.tour_date).slice(0, 10));
                if (sunset) pickupData = { ...pickupData, time_3: sunset[pickupData.name] ?? null };
            }
        }

        return NextResponse.json({ reservation, pickupData });
    } catch (error) {
        console.error('Reservation detail error:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
