/**
 * 마이리얼트립 취소 메일 → '확인필요' → 파트너센터 확인 → 결과 반영.
 *
 * 왜 바로 '취소요청' 으로 보내지 않는가:
 *   마리트 취소 메일에는 인원이 없다. 한 명분만 취소(모객부족 보상 환불 등)해도 메일은
 *   전체 취소와 글자까지 같다(2026-12-30 이수빈 12/30 2부 3명). '취소요청' 은 명단에서 빠지므로
 *   남은 손님이 차량·오늘 명단에서 사라진다. 그래서 먼저 '확인필요' 로 두고(명단에는 남는다)
 *   Claude 가 파트너센터 주문 상세의 예약번호별 상태·수량을 읽어 결과를 `check_result` 에 적는다.
 *   서버(마리트 메일 cron)가 그 결과를 아래 규칙대로 반영하고 디스코드로 알린다.
 *
 * 결과별 처리 (하준님 결정, 2026-12-30)
 *   full          → '취소요청' (이때만 명단에서 빠진다. 마감은 사람이 취소요청 화면에서)
 *   partial       → 인원을 남은 인원으로 줄이고 상태는 '확인필요' 그대로, 기타사항에 "(n명 취소)"
 *   unverifiable  → '확인필요' 그대로, 사유와 시도 횟수만 갱신. 3번째 실패나 오늘·내일 투어면 긴급 알림
 *   not_cancelled → 파트너센터에서 취소된 예약번호가 하나도 없음. 원래 상태로 되돌린다.
 *
 * 이 파일은 DB·IMAP 없이 도는 순수 함수만 둔다. 테스트: scripts/test_cancel_check.ts
 */

export const CHECK_NEEDED_STATUS = '확인필요';

/** check_reason 머리. Claude 확인 작업은 이 머리로 시작하는 행만 집어 간다. */
export const MRT_CANCEL_REASON = '마리트 취소메일';

export const MAX_CHECK_ATTEMPTS = 3;

export type CancelCheckOutcome = 'full' | 'partial' | 'unverifiable' | 'not_cancelled';

/** Claude 가 `reservations.check_result` 에 적는 값 */
export interface CancelCheckResult {
    outcome: CancelCheckOutcome;
    /** 파트너센터에서 예약확정으로 남아 있는 인원(qty 합). DB 와 다를 때 알리는 데만 쓴다 */
    remainingPax?: number;
    /** 이번에 취소된 인원. partial 일 때 필수 */
    cancelledPax?: number;
    /** unverifiable 이유 (로그인 풀림, 예약번호 없음 등) */
    reason?: string;
    /** 언제 봤는지 (ISO) */
    checkedAt?: string;
}

export interface CheckRow {
    status: string;
    pax: string | null;
    note: string | null;
    tour_date: string | null;
    check_attempts: number | null;
    status_before_check: string | null;
}

export interface CheckPlan {
    update: Record<string, unknown>;
    alert: { title: string; detail: string; urgent: boolean } | null;
}

const num = (pax: string | null | undefined) => Number((pax || '').match(/\d+/)?.[0] || 0);

const withStamp = (note: string | null, stamp: string) => `${note || ''} ${stamp}`.trim();

/** 확인이 끝나고 원래 상태로 돌릴 때 쓸 상태. 기록이 없거나 이상하면 예약확정. */
export function restoreStatus(before: string | null | undefined): string {
    if (!before || before === CHECK_NEEDED_STATUS || before === '취소' || before === '취소요청') return '예약확정';
    return before;
}

/**
 * 취소 메일이 왔을 때 행을 어떻게 바꿀지.
 * @returns null 이면 손대지 않는다(이미 취소·취소요청·확인필요).
 */
export function planMailReceived(row: CheckRow, label: string, orderNumber: string, todayStr: string): CheckPlan | null {
    if (row.status === '취소' || row.status === '취소요청') return null;
    const stamp = `[마이리얼트립 ${label} 수신: ${todayStr} / ${orderNumber}]`;
    // 이미 확인필요인데 또 취소 메일이 왔다 = 같은 주문에서 한 명이 더 빠졌을 수 있다.
    // 앞 확인 결과는 낡았으니 다시 확인 대기로 돌린다(원래 상태 기록은 그대로 둔다).
    if (row.status === CHECK_NEEDED_STATUS) {
        if ((row.note || '').includes(stamp)) return null;   // 같은 메일 두 통(마리트는 같은 메일을 두 번 보낸다)
        return {
            update: {
                check_reason: `${MRT_CANCEL_REASON} – 파트너센터 확인 대기(추가 취소 메일)`,
                check_attempts: 0,
                check_result: null,
                note: withStamp(row.note, stamp),
            },
            alert: null,
        };
    }
    return {
        update: {
            status: CHECK_NEEDED_STATUS,
            status_before_check: row.status,
            check_reason: `${MRT_CANCEL_REASON} – 파트너센터 확인 대기`,
            check_attempts: 0,
            check_result: null,
            cancel_requested_at: new Date().toISOString(),
            is_admin_checked: false,
            note: withStamp(row.note, stamp),
        },
        alert: {
            title: `🔎 [확인필요] 마이리얼트립 ${label} — 전체/부분 확인 중`,
            detail: `${row.status} → 확인필요. 파트너센터에서 전체 취소인지 확인한 뒤 반영합니다. 그동안 명단에는 남아 있어요.`,
            urgent: false,
        },
    };
}

/**
 * Claude 가 적은 확인 결과를 행에 어떻게 반영할지.
 * @param isUrgentDate 투어가 오늘·내일(하와이)인지
 */
export function planCheckResult(row: CheckRow, result: CancelCheckResult, isUrgentDate: boolean): CheckPlan {
    const clearResult = { check_result: null };

    switch (result.outcome) {
        case 'full':
            return {
                update: {
                    ...clearResult,
                    status: '취소요청',
                    check_reason: null,
                    note: withStamp(row.note, '[파트너센터 확인: 전체 취소]'),
                },
                alert: {
                    title: '❌ [취소요청] 마이리얼트립 전체 취소 확인',
                    detail: '파트너센터에서 주문의 예약번호가 모두 취소된 것을 확인했습니다. 취소요청 화면에서 마감해 주세요.',
                    urgent: isUrgentDate,
                },
            };

        case 'partial': {
            const cancelled = Number(result.cancelledPax);
            const current = num(row.pax);
            const next = current - cancelled;
            // DB 인원에서 취소 인원만 뺀다. 파트너센터 남은 인원으로 덮어쓰지 않는 이유:
            // 무료 동반(고프로 무료 등)처럼 DB 인원이 사이트 수량보다 많은 팀이 있다(이수빈 3명 / 사이트 2명).
            // 숫자가 이상하면 인원을 건드리지 않고 확인 불가로 돌린다. 틀린 인원으로 출항하면 안 된다.
            if (!Number.isInteger(cancelled) || cancelled < 1 || next < 1) {
                return planCheckResult(row, { outcome: 'unverifiable', reason: `부분취소 인원이 이상함(DB ${row.pax || '?'}, 취소 ${result.cancelledPax ?? '?'})` }, isUrgentDate);
            }
            const remaining = Number(result.remainingPax);
            const siteDiffers = Number.isInteger(remaining) && remaining !== next
                ? ` 파트너센터 남은 인원은 ${remaining}명이라 DB와 다릅니다.` : '';
            return {
                update: {
                    ...clearResult,
                    status: CHECK_NEEDED_STATUS,
                    pax: `${next}명`,
                    check_reason: `${MRT_CANCEL_REASON} – 부분취소 확인됨(${cancelled}명), 인원 ${current}→${next}명 조정.${siteDiffers} 확인 후 '확인 완료'를 눌러 주세요`,
                    note: withStamp(row.note, `(${cancelled}명 취소)`),
                },
                alert: {
                    title: `✂️ [확인필요] 마이리얼트립 부분취소 ${cancelled}명`,
                    detail: `인원 ${current} → ${next}명으로 줄였습니다. 상태는 확인필요로 두었어요.${siteDiffers}`,
                    urgent: isUrgentDate,
                },
            };
        }

        case 'not_cancelled':
            return {
                update: {
                    ...clearResult,
                    status: restoreStatus(row.status_before_check),
                    status_before_check: null,
                    check_reason: null,
                    note: withStamp(row.note, '[파트너센터 확인: 취소된 예약번호 없음]'),
                },
                alert: {
                    title: '↩️ [확인] 마이리얼트립 취소 메일이 왔지만 파트너센터에는 취소가 없음',
                    detail: `원래 상태(${restoreStatus(row.status_before_check)})로 되돌렸습니다. 메일과 파트너센터가 왜 다른지 한 번 봐 주세요.`,
                    urgent: true,
                },
            };

        case 'unverifiable':
        default: {
            const attempts = (row.check_attempts || 0) + 1;
            const reason = (result.reason || '이유 미상').slice(0, 120);
            const gaveUp = attempts >= MAX_CHECK_ATTEMPTS;
            // 오늘·내일 투어는 첫 실패부터, 나머지는 마지막 시도 실패 때 한 번 알린다.
            const notify = gaveUp || (isUrgentDate && attempts === 1);
            return {
                update: {
                    ...clearResult,
                    status: CHECK_NEEDED_STATUS,
                    check_attempts: attempts,
                    check_reason: gaveUp
                        ? `${MRT_CANCEL_REASON} – 확인 불가(${reason}). 직접 확인 필요`
                        : `${MRT_CANCEL_REASON} – 확인 실패 ${attempts}/${MAX_CHECK_ATTEMPTS}(${reason}), 다시 시도 예정`,
                },
                alert: notify
                    ? {
                        title: gaveUp
                            ? '⚠️ [확인필요] 마이리얼트립 취소 — 자동 확인 불가, 직접 확인해 주세요'
                            : '⚠️ [확인필요] 내일·오늘 투어 취소 메일 — 자동 확인 실패',
                        detail: `${reason} (시도 ${attempts}/${MAX_CHECK_ATTEMPTS}). 파트너센터에서 전체/부분 취소를 직접 확인해 주세요.`,
                        urgent: true,
                    }
                    : null,
            };
        }
    }
}

/** check_result 컬럼 값이 쓸 만한 모양인지. 잘못된 값은 반영하지 않고 확인 불가로 본다. */
export function readCheckResult(raw: unknown): CancelCheckResult | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const outcomes: CancelCheckOutcome[] = ['full', 'partial', 'unverifiable', 'not_cancelled'];
    if (!outcomes.includes(r.outcome as CancelCheckOutcome)) return { outcome: 'unverifiable', reason: '결과 형식이 이상함' };
    return {
        outcome: r.outcome as CancelCheckOutcome,
        remainingPax: r.remainingPax == null ? undefined : Number(r.remainingPax),
        cancelledPax: r.cancelledPax == null ? undefined : Number(r.cancelledPax),
        reason: typeof r.reason === 'string' ? r.reason : undefined,
        checkedAt: typeof r.checkedAt === 'string' ? r.checkedAt : undefined,
    };
}

/** 사람이 확인필요 화면에서 '부분 취소' 를 직접 누를 때. */
export function planManualPartial(row: CheckRow, cancelled: number): Record<string, unknown> | null {
    const current = num(row.pax);
    if (!Number.isInteger(cancelled) || cancelled < 1 || cancelled >= current) return null;
    return {
        status: restoreStatus(row.status_before_check),
        pax: `${current - cancelled}명`,
        status_before_check: null,
        check_reason: null,
        check_result: null,
        note: withStamp(row.note, `(${cancelled}명 취소)`),
    };
}

/** 사람이 '확인 완료(원래 상태로)' 를 누를 때. */
export function planManualRestore(row: CheckRow): Record<string, unknown> {
    return {
        status: restoreStatus(row.status_before_check),
        status_before_check: null,
        check_reason: null,
        check_result: null,
    };
}
