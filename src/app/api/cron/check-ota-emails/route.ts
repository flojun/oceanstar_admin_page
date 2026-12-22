import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import { parseOtaEmail, isCustomerMessageSubject, isConfirmRequestSubject, orderIdFromSubject, OTA_FROM, OTA_LABEL, OTA_SUBJECT, type OtaPlatform, type OtaBooking } from '@/lib/otaEmailParser';
import { isUrgentTourDate } from '@/lib/reservationUrgency';
import { sendDiscordUrgentAlert } from '@/lib/discordWebhook';
import { getHawaiiDateStr } from '@/lib/timeUtils';
import { withAppliedDateMarker } from '@/lib/rescheduleNote';
import { getDynamicReceiptDateStr } from '@/lib/serverTimeUtils';
import { getPickupLocations, resolveNearestPickup } from '@/lib/nearestPickup';
import { pickupBaseName } from '@/constants/pickupLocations';
import { imapAccounts, openAllMail } from '@/lib/imapAccounts';
import { checkCapacity, OVER_CAPACITY_STATUS } from '@/lib/capacity';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

/**
 * OTA(클룩·GetYourGuide·Viator·여기어때·트리플·줌줌투어·WAUG) 예약 메일 자동 수집 Cron.
 * - 5분마다 Gmail IMAP 에서 아직 처리하지 않은 메일을 플랫폼별로 검색
 * - 신규 예약 → reservations INSERT (상태 '안내필요')  ← 운영자가 직접 안내 후 '예약확정' 으로 변경
 *   그날 그 부가 이 예약으로 정원을 넘으면 상태 '정원초과' + 투어일과 무관하게 Discord 알림
 * - 취소     → 기존 예약 UPDATE (상태 '취소요청')      ← '취소' 로 바로 바꾸지 않는다. 눈으로 확인 후 마감.
 * - 부분취소 → 인원만 '남은 수량' 으로 줄이고 상태 '안내필요' ← 남은 손님이 있으므로 취소요청으로 보내지 않는다.
 * - 변경     → 기존 예약의 픽업/인원/날짜만 갱신 (GYG "Booking detail change") ← INSERT 하지 않는다.
 * - 픽업이 호텔 주소로만 오면 가장 가까운 픽업 장소로 치환 (원문 주소는 note 에 보존)
 * - 날짜·인원·픽업 변경, 부분취소, 취소는 **투어일과 무관하게 항상 Discord 알림**
 *   (무엇이 어떻게 바뀌었는지까지 알림에 싣는다. 놓치면 손님이 엉뚱한 시간에 기다린다)
 * - 처리한 메일에는 `OceanstarDone` 키워드를 붙이고 다음부터 그 키워드로 걸러낸다.
 *   (읽음 여부로 거르면 사람이 먼저 열어본 메일을 놓친다)
 * - 파싱/매칭 실패 시 표식을 붙이지 않아 메일이 안읽음으로 남는다 (수동 대응 가능)
 */

const PLATFORMS: OtaPlatform[] = ['klook', 'gyg', 'viator', 'yeogi', 'triple', 'zoomzoom', 'waug'];

/**
 * 처리 완료 표식. `\Seen`(읽음)에 기대면 **사람이 Gmail 에서 먼저 열어본 메일을 영원히 건너뛴다.**
 * Gmail 은 permanentFlags 에 `\*` 를 주므로 임의 키워드를 붙일 수 있다(실측 확인).
 * 읽음 처리도 그대로 유지해서 받은편지함이 보이던 대로 보이게 둔다.
 */
const PROCESSED = 'OceanstarDone';

/**
 * 파서가 못 읽은 메일 표식. 표식은 붙이되 PROCESSED 는 아니라서 **다음 실행에서 다시 시도한다**
 * (파서를 고쳐 배포하면 2일 안에 저절로 들어온다). 알림은 이 표식으로 딱 한 번만 보낸다.
 *
 * 예전에는 그냥 안읽음으로 두고 넘어갔는데, 아무도 눈치채지 못한 채
 * Viator 날짜변경(Amended Booking)이 사흘을 지나갔다. 조용한 실패가 제일 비싸다.
 */
const UNPARSED = 'OceanstarUnparsed';

export async function GET(request: Request) {
    try {
        const authHeader = request.headers.get('authorization');
        if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const accounts = imapAccounts();
        if (accounts.length === 0) {
            return NextResponse.json({ error: 'Email credentials not configured' }, { status: 500 });
        }

        let inserted = 0;
        let cancelled = 0;
        let partial = 0;
        let updated = 0;
        let unmatched = 0;
        let skipped = 0;
        let alertsSent = 0;
        let errors = 0;

        // 수신 주소를 옮기는 동안에는 두 메일함을 한 번에 훑는다 (imapAccounts 주석 참고).
        // 한 계정이 접속에 실패해도 나머지는 계속 돌려야 그 함에 온 예약을 놓치지 않는다.
        for (const account of accounts) {
            const client = new ImapFlow({
                host: 'imap.gmail.com',
                port: 993,
                secure: true,
                auth: account,
                logger: false,
            });

            try {
                await client.connect();
                await openAllMail(client);

                const pickupLocations = await getPickupLocations();

                for (const platform of PLATFORMS) {
                    const messages = await searchEmails(client, OTA_FROM[platform], OTA_SUBJECT[platform]);

                    for (const msg of messages) {
                        try {
                            const booking = parseOtaEmail(msg.html, msg.subject, msg.from);
                            if (!booking) {
                                // 안읽음으로 남겨 다음 cron 에서 재시도한다. 다만 사람에게 한 번은 알린다.
                                console.log(`[OTA Cron] 파싱 스킵 (${platform}): ${msg.subject}`);
                                skipped++;

                                if (!msg.flags.has(UNPARSED)) {
                                    await client.messageFlagsAdd(msg.uid, [UNPARSED], { uid: true });

                                    // 제목의 예약번호가 이미 DB 에 있으면 예약은 들어온 것이다.
                                    // 클룩 "필수 조치: 예약확정 요청 안내" 처럼 예약 데이터가 없는 독촉 메일이
                                    // 멀쩡히 들어온 예약을 두고 울리면 알림이 무뎌진다.
                                    const subjectOrderId = orderIdFromSubject(msg.subject);
                                    const known = subjectOrderId ? await findByOrderId(subjectOrderId) : null;

                                    // 확정 처리 독촉은 사람이 플랫폼에 들어가 눌러야 하는 일이다. 따로 알린다.
                                    if (isConfirmRequestSubject(msg.subject)) {
                                        const sent = await sendDiscordUrgentAlert({
                                            title: `⏰ [확정처리 요청] ${OTA_LABEL[platform]} 사이트에서 확정 처리해주세요`,
                                            customerName: known?.name || '(DB 에 없는 예약번호)',
                                            tourDate: known?.tour_date || '',
                                            option: known?.option || '',
                                            pax: known?.pax || undefined,
                                            source: OTA_LABEL[platform],
                                            orderNumber: subjectOrderId,
                                            pickupLocation: known?.pickup_location || undefined,
                                            detail: known
                                                ? `우리 DB 는 '${known.status}'. 플랫폼에서 확정 처리하지 않으면 예약이 취소될 수 있습니다.`
                                                : '이 예약번호가 우리 DB 에 없습니다. 메일함과 플랫폼을 같이 확인해주세요.',
                                        });
                                        if (sent) alertsSent++;
                                        continue;
                                    }

                                    if (known) {
                                        console.log(`[OTA Cron] 못 읽었지만 예약은 있음(알림 생략): ${msg.subject}`);
                                        continue;
                                    }
                                    if (isCustomerMessageSubject(msg.subject)) continue;

                                    const sent = await sendDiscordUrgentAlert({
                                        title: `⚠️ [확인 필요] ${OTA_LABEL[platform]} 메일을 읽지 못했습니다`,
                                        customerName: '(메일에서 못 읽음)',
                                        tourDate: '',
                                        option: '',
                                        source: OTA_LABEL[platform],
                                        orderNumber: subjectOrderId,
                                        detail: `제목: ${msg.subject}
예약에 반영되지 않았습니다. 메일함에서 직접 확인해주세요.`,
                                    });
                                    if (sent) alertsSent++;
                                }
                                continue;
                            }

                            // OTA 는 픽업 장소가 아니라 묵는 호텔 주소를 준다.
                            // 가장 가까운 픽업 장소로 바꾸되 원문 주소는 note 에 남긴다.
                            if ((booking.kind === 'new' || booking.kind === 'update') && booking.pickupLocation) {
                                const resolved = await resolveNearestPickup(booking.pickupLocation, pickupLocations);
                                if (resolved !== booking.pickupLocation) {
                                    booking.note = [booking.note, `주소: ${booking.pickupLocation}`]
                                        .filter(Boolean).join(' / ');
                                    booking.pickupLocation = resolved;
                                }
                            }

                            const { outcome, detail } = booking.kind === 'new' ? await handleNew(booking)
                                : booking.kind === 'update' ? await handleUpdate(booking)
                                    : booking.kind === 'partial_cancel' ? await handlePartialCancel(booking)
                                        : await handleCancel(booking);

                            if (outcome === 'error') { errors++; continue; }
                            if (outcome === 'inserted' || outcome === 'overbooked') inserted++;
                            if (outcome === 'cancelled') cancelled++;
                            if (outcome === 'partial') partial++;
                            if (outcome === 'updated') updated++;
                            if (outcome === 'unmatched') unmatched++;
                            if (outcome === 'duplicate') skipped++;

                            if (await notify(booking, outcome, detail)) alertsSent++;

                            await client.messageFlagsAdd(msg.uid, [PROCESSED, '\\Seen'], { uid: true });
                        } catch (msgError) {
                            console.error(`[OTA Cron] ${platform} 처리 중 오류:`, msgError);
                            errors++;
                        }
                    }
                }
            } catch (accountError) {
                console.error(`[OTA Cron] ${account.user} 처리 실패:`, accountError);
                errors++;
            } finally {
                await client.logout().catch(() => { });
            }
        }

        return NextResponse.json({
            success: true,
            inserted,
            cancelled,
            partial,
            updated,
            unmatched,
            skipped,
            alertsSent,
            errors,
            timestamp: new Date().toISOString(),
        });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        console.error('[OTA Cron] 전체 오류:', message);
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

type Outcome = 'inserted' | 'overbooked' | 'duplicate' | 'cancelled' | 'partial' | 'updated' | 'unmatched' | 'error';

/** detail 은 Discord 알림에 실을 "무엇이 바뀌었는지" 요약. */
type Result = { outcome: Outcome; detail?: string };

type Target = {
    id: string; status: string; note: string | null;
    pax: string | null; pickup_location: string | null;
    tour_date: string | null; option: string | null;
};

/** 1순위 예약번호, 2순위 출처+이름+투어일 (수기로 넣어 order_id 가 빈 건 대비) */
async function findTarget(b: OtaBooking): Promise<Target | null> {
    const cols = 'id, status, note, pax, pickup_location, tour_date, option';

    const { data: byOrder } = await supabaseServer
        .from('reservations').select(cols).eq('order_id', b.orderId).maybeSingle();
    if (byOrder) return byOrder as Target;

    // 줌줌 취소 메일처럼 여행일이 없으면 이름만으로는 어느 날짜 예약인지 모른다.
    if (!b.name || !b.tourDate) return null;

    // 예약번호가 이미 붙어 있는 행은 다른 예약이다. 같은 손님이 같은 날 두 번 예약했을 때
    // 엉뚱한 쪽을 취소·변경하지 않도록 번호가 빈 행만 본다.
    const { data: byName } = await supabaseServer
        .from('reservations').select(cols)
        .eq('source', b.source).eq('name', b.name).eq('tour_date', b.tourDate)
        .is('order_id', null)
        .maybeSingle();
    return (byName as Target) ?? null;
}

/** 그 예약번호의 행. 못 읽은 메일로 헛알림을 보내지 않고, 알릴 때는 아는 내용을 같이 싣는다. */
async function findByOrderId(orderId: string) {
    const { data } = await supabaseServer
        .from('reservations')
        .select('id, name, tour_date, status, pax, option, pickup_location')
        .eq('order_id', orderId).maybeSingle();
    return data;
}

/** 신규 예약 → '안내필요' 로 INSERT */
async function handleNew(b: OtaBooking): Promise<Result> {
    const { data: existing } = await supabaseServer
        .from('reservations')
        .select('id, status, note, pax, pickup_location, tour_date, option, booker_email')
        .eq('order_id', b.orderId)
        .maybeSingle();

    if (existing) {
        const target = existing as Target;

        // 클룩 '예약 요청' 메일에는 대표 예약자 이메일이 없고 뒤에 오는 '예약내역 확정' 메일에만 있다.
        // 요청 메일로 먼저 등록된 예약은 이메일이 빈 채로 남아, 손님이 메일로 문의하면 명단에서 못 찾는다.
        if (!existing.booker_email && b.bookerEmail) {
            const { error } = await supabaseServer
                .from('reservations').update({ booker_email: b.bookerEmail }).eq('id', target.id);
            if (error) console.error('[OTA Cron] 이메일 보충 실패:', error);
        }

        // 클룩·Viator·여기어때는 '변경' 메일이 따로 없고 **같은 예약번호로 확정 메일이 다시** 온다.
        // 날짜가 다르면 그게 날짜 변경이다. 중복으로 버리면 손님이 엉뚱한 날 배에 없다.
        if (b.tourDate && b.tourDate !== target.tour_date && target.status !== '취소') {
            const stamp = `[${b.source} 예약메일 재수신: ${getHawaiiDateStr()} / 투어일 ${target.tour_date || '?'} → ${b.tourDate}]`;
            return requestDateChange(target, b, stamp, `투어일 ${target.tour_date || '?'} → ${b.tourDate}`);
        }
        console.log(`[OTA Cron] 이미 존재하는 예약: ${b.orderId}`);
        return { outcome: 'duplicate' };
    }

    // 메일보다 사람이 먼저 넣은 예약. 예약번호가 비어 있고 이름이나 연락처가 같다.
    // WAUG 는 수기로 이름을 한글로, 연락처에 메신저 ID 를 적어 와서 연락처로 맞는다.
    // 새 행을 만들지 않고 예약번호·이메일만 채운다.
    const handEntered = await findHandEntered(b);
    if (handEntered) {
        const { error } = await supabaseServer.from('reservations')
            .update({ order_id: b.orderId, ...(handEntered.booker_email ? {} : { booker_email: b.bookerEmail || null }) })
            .eq('id', handEntered.id);
        if (error) {
            console.error('[OTA Cron] 수기 예약에 예약번호 채우기 실패:', error);
            return { outcome: 'error' };
        }
        console.log(`[OTA Cron] 수기 예약에 예약번호 채움: ${b.orderId} → ${handEntered.id}`);
        return { outcome: 'duplicate' };
    }

    const capacity = await capacityFor(b);

    const { error } = await supabaseServer.from('reservations').insert({
        order_id: b.orderId,
        name: b.name,
        tour_date: b.tourDate,
        source: b.source,
        status: capacity?.over ? OVER_CAPACITY_STATUS : '안내필요',
        option: b.option,
        pax: b.pax,
        adult_count: b.adultCount,
        child_count: b.childCount,
        pickup_location: b.pickupLocation,
        contact: b.contact,
        booker_email: b.bookerEmail || null,
        note: b.note,
        receipt_date: await getDynamicReceiptDateStr(),
        is_admin_checked: false,
    });

    if (error) {
        console.error('[OTA Cron] INSERT 실패:', error);
        return { outcome: 'error' };
    }
    if (capacity?.over) {
        return {
            outcome: 'overbooked',
            detail: `${capacity.group}: 기존 ${capacity.current}명 + 이 예약 ${b.pax} = ${capacity.total}/${capacity.limit}명. 손님에게 다른 날·부를 안내하거나 플랫폼에서 거절해주세요.`,
        };
    }
    return { outcome: 'inserted' };
}

/** 같은 출처·투어일에 예약번호 없이 이름이나 연락처가 같은 행이 **딱 하나** 있으면 그 행. */
async function findHandEntered(b: OtaBooking): Promise<{ id: string; booker_email: string | null } | null> {
    if (!b.tourDate) return null;
    const { data } = await supabaseServer.from('reservations')
        .select('id, name, contact, booker_email')
        .eq('source', b.source).eq('tour_date', b.tourDate).is('order_id', null).neq('status', '취소');
    const norm = (v: string | null) => (v || '').replace(/[\s\-+]/g, '').toLowerCase();
    const hits = (data || []).filter((r) =>
        (b.name && norm(r.name) === norm(b.name)) || (b.contact && norm(r.contact) === norm(b.contact)));
    return hits.length === 1 ? hits[0] : null;
}

/**
 * 옵션(부)이 있는 신규 예약이 그날 정원을 넘기는지. 대시보드 초과 경고와 같은 계산.
 * 옵션이 없거나 조회에 실패하면 판단하지 않는다(null) — 그러면 평소처럼 '안내필요' 로 들어간다.
 */
async function capacityFor(b: OtaBooking) {
    if (!b.option || !b.tourDate) return null;
    const [{ data: settings, error: settingsError }, { data: sameDay, error: sameDayError }] = await Promise.all([
        supabaseServer.from('tour_settings').select('*'),
        supabaseServer.from('reservations').select('option, pax').eq('tour_date', b.tourDate).neq('status', '취소'),
    ]);
    if (settingsError || sameDayError || !settings) {
        console.error('[OTA Cron] 정원 조회 실패:', settingsError || sameDayError);
        return null;
    }
    return checkCapacity(b.option, b.pax, sameDay || [], settings);
}

/** 취소 메일 → 기존 예약을 '취소요청' 으로. 없으면 unmatched (INSERT 하지 않는다) */
async function handleCancel(b: OtaBooking, preloaded?: Target): Promise<Result> {
    const target = preloaded ?? await findTarget(b);

    if (!target) {
        console.warn(`[OTA Cron] 취소 메일인데 매칭 예약 없음: ${b.orderId}`);
        return { outcome: 'unmatched' };
    }

    // 이미 마감된 건은 되살리지 않는다.
    if (target.status === '취소' || target.status === '취소요청') return { outcome: 'duplicate' };

    const reason = b.note.match(/취소사유: ([^/]+)/)?.[1]?.trim();
    const stamp = `[OTA 취소메일 수신: ${getHawaiiDateStr()} / ${b.source}${reason ? ` / 사유: ${reason}` : ''}]`;

    const { error } = await supabaseServer
        .from('reservations')
        .update({
            status: '취소요청',
            cancel_requested_at: new Date().toISOString(),
            is_admin_checked: false,
            note: `${target.note || ''} ${stamp}`.trim(),
        })
        .eq('id', target.id);

    if (error) {
        console.error('[OTA Cron] 취소 UPDATE 실패:', error);
        return { outcome: 'error' };
    }
    return {
        outcome: 'cancelled',
        detail: `${target.status} → 취소요청${reason ? ` / 사유 ${reason}` : ''}`,
    };
}

/**
 * 날짜가 바뀐 예약. OTA 에서 **이미 확정된 변경**이라 새 날짜를 바로 반영한다.
 * (안 옮기면 승인 전까지 배 명단이 옛 날짜에 남아 손님이 없는 날 자리를 잡고 있다)
 *
 * 다만 상태는 '변경요청' 으로 세워 둔다. 옛 날짜가 뭐였는지는 note 표식에 남기고,
 * 변경요청 화면에서 "옛 날짜 ➜ 지금 날짜" 를 눈으로 본 뒤 승인으로 '예약확정' 을 찍는다.
 */
async function requestDateChange(target: Target, b: OtaBooking, stamp: string, summary: string): Promise<Result> {
    const { error } = await supabaseServer
        .from('reservations')
        .update({
            tour_date: b.tourDate,
            pickup_location: b.pickupLocation || undefined,
            option: b.option || undefined,
            pax: b.pax || undefined,
            status: '변경요청',
            is_admin_checked: false,
            note: withAppliedDateMarker(
                `${target.note || ''} ${stamp}`,
                target.tour_date || '',
                target.pickup_location || '',
                { option: target.option, pax: target.pax },
            ),
        })
        .eq('id', target.id);

    if (error) {
        console.error('[OTA Cron] 날짜변경 UPDATE 실패:', error);
        return { outcome: 'error' };
    }
    return { outcome: 'updated', detail: `${summary} — 반영했습니다. 변경요청 화면에서 확인 후 승인해주세요.` };
}

/**
 * GYG "Booking detail change" → 기존 예약의 픽업·인원·날짜만 갱신한다.
 *
 * 이 메일에는 고객명·연락처가 없다. 신규로 처리하면 이름 자리에 안내 문장이 들어간
 * 가짜 예약이 생기므로, **매칭되는 예약이 없으면 아무것도 만들지 않는다.**
 * 인원은 총원만 오고 성인/아동 구분이 없어서 pax 만 갱신하고 adult/child 는 건드리지 않는다.
 */
async function handleUpdate(b: OtaBooking): Promise<Result> {
    const target = await findTarget(b);

    if (!target) {
        console.warn(`[OTA Cron] 변경 메일인데 매칭 예약 없음: ${b.orderId}`);
        return { outcome: 'unmatched' };
    }
    if (target.status === '취소') return { outcome: 'duplicate' };

    // 날짜·옵션·인원·픽업 네 가지를 모두 본다. 날짜만 바뀌는 변경도 실제로 온다.
    const changes: string[] = [];
    if (b.tourDate && b.tourDate !== target.tour_date) {
        changes.push(`투어일 ${target.tour_date || '?'} → ${b.tourDate}`);
    }
    if (b.option && b.option !== target.option) {
        changes.push(`옵션 ${target.option || '(없음)'} → ${b.option}`);
    }
    // 선셋은 우리 쪽에 "HM (2:35)" 처럼 시각이 붙어 있으므로 장소 코드끼리 비교한다
    if (b.pickupLocation && pickupBaseName(b.pickupLocation) !== pickupBaseName(target.pickup_location)) {
        changes.push(`픽업 ${target.pickup_location || '(없음)'} → ${b.pickupLocation}`);
    }
    if (b.pax && b.pax !== target.pax) {
        changes.push(`인원 ${target.pax || '?'} → ${b.pax} (성인/아동 구분 확인 필요)`);
    }

    // 바뀐 게 없으면 상태도 알림도 건드리지 않는다.
    if (changes.length === 0) return { outcome: 'duplicate' };

    const stamp = `[${b.source} 예약변경 수신: ${getHawaiiDateStr()} / ${changes.join(' / ')}]`;

    if (b.tourDate && b.tourDate !== target.tour_date) {
        return requestDateChange(target, b, stamp, changes.join(' / '));
    }

    const { error } = await supabaseServer
        .from('reservations')
        .update({
            tour_date: b.tourDate,
            option: b.option || undefined,
            pax: b.pax || undefined,
            pickup_location: b.pickupLocation || undefined,
            status: '안내필요',
            is_admin_checked: false,
            note: `${target.note || ''} ${stamp}`.trim(),
        })
        .eq('id', target.id);

    if (error) {
        console.error('[OTA Cron] 변경 UPDATE 실패:', error);
        return { outcome: 'error' };
    }
    return { outcome: 'updated', detail: changes.join(' / ') };
}

/**
 * 부분 취소 → 인원만 '남은 수량' 으로 줄이고 '안내필요' 로 올려 둔다.
 *
 * 취소요청으로 보내면 안 된다. 취소요청 화면의 처리 버튼은 상태를 '취소' 로 마감하는데,
 * 부분 취소는 남은 손님이 있어서 그렇게 닫히면 그 손님까지 사라진다.
 * 남은 인원이 0이면 사실상 전체 취소이므로 그때만 취소요청으로 넘긴다.
 */
async function handlePartialCancel(b: OtaBooking): Promise<Result> {
    const target = await findTarget(b);

    if (!target) {
        console.warn(`[OTA Cron] 부분취소 메일인데 매칭 예약 없음: ${b.orderId}`);
        return { outcome: 'unmatched' };
    }
    if (target.status === '취소') return { outcome: 'duplicate' };

    const remaining = b.adultCount + b.childCount;
    if (remaining === 0) return handleCancel(b, target);

    // 같은 메일을 다시 읽어도 두 번 쓰거나 두 번 알리지 않는다.
    if (target.pax === b.pax) return { outcome: 'duplicate' };

    const cancelledQty = b.note.match(/취소수량: ([^/]+)/)?.[1]?.trim();
    const stamp = `[${b.source} 부분취소 수신: ${getHawaiiDateStr()}`
        + `${cancelledQty ? ` / 취소 ${cancelledQty}` : ''}`
        + ` / ${target.pax || '?'} → ${b.pax}]`;

    const { error } = await supabaseServer
        .from('reservations')
        .update({
            pax: b.pax,
            adult_count: b.adultCount,
            child_count: b.childCount,
            option: b.option || undefined,
            status: '안내필요',
            is_admin_checked: false,
            note: `${target.note || ''} ${stamp}`.trim(),
        })
        .eq('id', target.id);

    if (error) {
        console.error('[OTA Cron] 부분취소 UPDATE 실패:', error);
        return { outcome: 'error' };
    }
    return {
        outcome: 'partial',
        detail: `인원 ${target.pax || '?'} → ${b.pax}${cancelledQty ? ` / 취소분 ${cancelledQty}` : ''}`,
    };
}

/**
 * 변경·부분취소·취소는 **투어일과 무관하게 항상** 알린다.
 * 놓치면 손님이 엉뚱한 날·시간에 기다리게 되므로 조용히 넘어가서는 안 된다.
 * 신규 예약만 기존 MRT cron 과 동일하게 당일/전날일 때만 알린다.
 */
async function notify(b: OtaBooking, outcome: Outcome, detail?: string): Promise<boolean> {
    const kindLabel = b.kind === 'partial_cancel' ? '부분취소' : b.kind === 'update' ? '예약변경' : '취소';
    // 어느 플랫폼에서 온 건지 알림 제목과 출처에 그대로 적는다. 'OTA' 나 'G' 로는 알 수 없다.
    const platform = OTA_LABEL[b.platform];

    const title =
        outcome === 'cancelled' ? `❌ [취소요청] ${platform} 취소 접수`
            : outcome === 'partial' ? `✂️ [부분취소] ${platform} 인원이 줄었습니다`
                : outcome === 'updated' ? `🔄 [예약변경] ${platform} 날짜·인원·픽업이 바뀌었습니다`
                    : outcome === 'unmatched' ? `⚠️ [${kindLabel}] ${platform} — 매칭되는 예약을 못 찾음`
                        : outcome === 'overbooked' ? `⛔ [정원초과] ${platform} 예약이 정원을 넘었습니다`
                            : outcome === 'inserted' && isUrgentTourDate(b.tourDate) ? `🚨 [안내필요] ${platform} 긴급 예약!`
                                : null;

    if (!title) return false;

    const sent = await sendDiscordUrgentAlert({
        title,
        customerName: b.name || '(메일에 이름 없음)',
        tourDate: b.tourDate,
        option: b.option,
        pax: b.pax,
        source: platform,
        orderNumber: b.orderId,
        pickupLocation: b.pickupLocation || undefined,
        detail,
    });

    // 알림이 실패해도 DB 는 이미 갱신됐고 상태가 '안내필요'/'정원초과'/'취소요청' 이라
    // 대시보드 종 알림에는 남는다. 로그만 크게 남긴다.
    if (!sent) console.error(`[OTA Cron] ⚠️ Discord 알림 실패 — ${title} / ${b.orderId}`);
    return sent;
}

/**
 * 아직 처리 표식이 없는 메일 + 발신자 + 제목 + 최근 2일 (시간대 차이 고려).
 * 제목 검색어는 플랫폼마다 여러 개일 수 있어서(GYG) 합집합을 만든다.
 */
async function searchEmails(
    client: ImapFlow,
    from: string,
    subjects: string[],
): Promise<Array<{ uid: number; subject: string; html: string; from: string; flags: Set<string> }>> {
    const results: Array<{ uid: number; subject: string; html: string; from: string; flags: Set<string> }> = [];
    const since = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

    const uidSet = new Set<number>();
    for (const subject of subjects) {
        const found = await client.search({ unKeyword: PROCESSED, from, subject, since }, { uid: true });
        for (const uid of found || []) uidSet.add(uid);
    }

    for (const uid of uidSet) {
        try {
            const message = await client.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
            if (!message || !message.source) continue;

            const source = message.source.toString();
            const parsed = await simpleParser(source);

            results.push({
                uid,
                subject: parsed.subject || message.envelope?.subject || '',
                html: parsed.html || parsed.textAsHtml || source,
                from: parsed.from?.text || from,
                flags: message.flags ?? new Set<string>(),
            });
        } catch (fetchError) {
            console.error(`[OTA Cron] UID ${uid} fetch 실패:`, fetchError);
        }
    }

    return results;
}
