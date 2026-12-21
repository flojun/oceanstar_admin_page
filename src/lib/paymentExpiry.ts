import { hawaiiDateStr } from '@/lib/captureSchedule';

/**
 * 캡처 전에 Stripe 승인이 풀린 예약을 비고(note)에 표시한다.
 *
 * 예약은 '예약확정' 그대로인데 돈은 못 받은 상태라, 표시가 없으면 목록에서 정상 예약과
 * 구분이 안 된다 (2026-11~12 4BT5PU·KB254V 등). 기타사항 칸은 앞부분만 보이므로
 * 표식은 **맨 앞**에 붙인다. 같은 표식이 이미 있으면 다시 붙이지 않고, 크론은 이걸로
 * "이미 알린 건" 을 구분한다.
 */
const STAMP_PREFIXES = ['[결제만료', '[결제취소됨'];

export function hasExpiryStamp(note: string | null | undefined): boolean {
    return STAMP_PREFIXES.some((p) => (note || '').includes(p));
}

/** canceledAt: Stripe 가 결제를 취소한 시각. reason: Stripe cancellation_reason. */
export function expiryStamp(reason: string | null | undefined, canceledAt: Date): string {
    const date = hawaiiDateStr(canceledAt);
    return reason === 'expired'
        ? `[결제만료 ${date} / 재결제 필요]`
        : `[결제취소됨 ${date} / 사유: ${reason || '없음'} / 재결제 필요]`;
}

export function withExpiryStamp(note: string | null | undefined, stamp: string): string {
    if (hasExpiryStamp(note)) return note || '';
    return `${stamp} ${note || ''}`.trim();
}
