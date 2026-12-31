import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { stripeClient } from '@/lib/stripeBooking';
import { captureDueAt } from '@/lib/captureSchedule';
import { sendDiscordUrgentAlert } from '@/lib/discordWebhook';
import type Stripe from 'stripe';

/**
 * 미캡처 결제를 캡처한다. 하루 1회, 하와이 20시(UTC 06:00).
 *
 * 수동 캡처는 방치하면 승인이 만료되고 결제가 통째로 무효가 된다.
 * 실패는 반드시 사람이 봐야 하므로 Discord 로 알린다.
 */
export async function GET(request: Request) {
    if (!stripeClient) {
        return NextResponse.json({ error: 'Stripe secret key is not configured' }, { status: 500 });
    }

    const authHeader = request.headers.get('authorization');
    if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: rows, error } = await supabaseServer
        .from('reservations')
        .select('id, order_id, name, tour_date, option, source, pickup_location, created_at, payment_intent_id')
        .not('payment_intent_id', 'is', null)
        .is('captured_at', null)
        // 웹사이트 예약은 '안내필요' 로 들어온다(stripeBooking). 운영자가 아직 '예약확정' 으로
        // 안 바꿨다고 캡처를 건너뛰면 승인이 만료돼 결제가 통째로 사라진다.
        // '확인필요'·'이동필요'(모객부족 Block 으로 옮겨야 하는 손님) 도 마찬가지로 살아 있는 예약이다.
        .in('status', ['예약확정', '안내필요', '확인필요', '이동필요']);

    if (error) {
        console.error('[capture-cron] 예약 조회 실패:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // 콤보 예약은 1결제 2행이다. 결제 단위로 합쳐야 캡처가 두 번 나가지 않는다.
    const byPaymentIntent = new Map<string, typeof rows>();
    for (const row of rows ?? []) {
        const list = byPaymentIntent.get(row.payment_intent_id!) ?? [];
        list.push(row);
        byPaymentIntent.set(row.payment_intent_id!, list);
    }

    const now = new Date();
    const result = { checked: byPaymentIntent.size, captured: 0, skipped: 0, failed: 0 };

    for (const [paymentIntentId, group] of byPaymentIntent) {
        const primary = group[0];
        try {
            const pi = await stripeClient.paymentIntents.retrieve(paymentIntentId, {
                expand: ['latest_charge'],
            });

            if (pi.status !== 'requires_capture') {
                // 이미 캡처됐거나(대시보드 수동 캡처) 취소된 결제. DB만 맞춰준다.
                await markCaptured(group, pi.status === 'succeeded' ? new Date() : null);
                // 살아 있는 예약의 결제가 취소됐다 = 승인 만료로 돈을 못 받았다.
                // 크론이 하루 1번이라 최근 24h 안에 취소된 것만 알리면 한 번만 울린다.
                if (pi.status === 'canceled' && pi.canceled_at && now.getTime() - pi.canceled_at * 1000 < 86_400_000) {
                    await sendDiscordUrgentAlert({
                        title: '🚨 [결제 만료] 캡처 전에 승인이 풀렸습니다. 손님께 재결제를 받아야 합니다',
                        customerName: primary.name,
                        tourDate: primary.tour_date,
                        option: `${primary.option} / ${pi.cancellation_reason ?? '사유 없음'}`,
                        source: primary.source,
                        orderNumber: primary.order_id ?? undefined,
                        pickupLocation: primary.pickup_location ?? undefined,
                    }).catch(() => { /* 알림 실패로 크론을 멈추지는 않는다 */ });
                }
                result.skipped++;
                continue;
            }

            const charge = pi.latest_charge as Stripe.Charge | null;
            const captureBeforeUnix = charge?.payment_method_details?.card?.capture_before;

            const due = captureDueAt({
                tourDate: primary.tour_date,
                authorizedAt: new Date(primary.created_at),
                captureBefore: captureBeforeUnix ? new Date(captureBeforeUnix * 1000) : null,
                now,
            });

            if (now < due) {
                result.skipped++;
                continue;
            }

            await stripeClient.paymentIntents.capture(paymentIntentId, undefined, {
                idempotencyKey: `capture_${primary.order_id}`,
            });
            await markCaptured(group, new Date());
            result.captured++;
            console.log(`[capture-cron] 캡처 완료 ${primary.order_id} (${paymentIntentId})`);
        } catch (err) {
            result.failed++;
            const message = err instanceof Error ? err.message : String(err);
            console.error(`[capture-cron] 캡처 실패 ${primary.order_id}:`, message);

            // 승인 만료 = 결제 무효. 조용히 넘기면 안 된다.
            await sendDiscordUrgentAlert({
                title: '🚨 [캡처 실패] 결제 승인이 만료됐을 수 있습니다',
                customerName: primary.name,
                tourDate: primary.tour_date,
                option: `${primary.option} / 사유: ${message}`,
                source: primary.source,
                orderNumber: primary.order_id ?? undefined,
                pickupLocation: primary.pickup_location ?? undefined,
            }).catch(() => { /* 알림 실패로 크론을 멈추지는 않는다 */ });
        }
    }

    return NextResponse.json({ success: true, ...result });
}

async function markCaptured(group: { id: string }[], capturedAt: Date | null) {
    if (!capturedAt) return;
    await supabaseServer
        .from('reservations')
        .update({ captured_at: capturedAt.toISOString() })
        .in('id', group.map(r => r.id));
}
