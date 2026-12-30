/**
 * 마리트 취소 메일 확인필요 흐름 자체검사.  실행: node scripts/test_cancel_check.ts
 * 2026-12-30 이수빈(12/30 2부, DB 3명, 한 명분만 취소) 같은 부분 취소가 전체 취소로 넘어가지 않는지 못박는다.
 */
import assert from 'node:assert';
import {
    planMailReceived, planCheckResult, readCheckResult, planManualPartial, planManualRestore,
    CHECK_NEEDED_STATUS, MRT_CANCEL_REASON,
} from '../src/lib/cancelCheck.ts';

const row = (o: Partial<Parameters<typeof planCheckResult>[0]> = {}) => ({
    status: '예약확정', pax: '3명', note: '(인보이스 3부, 2명)', tour_date: '2026-12-30',
    check_attempts: 0, status_before_check: null, ...o,
});

// ── 메일 수신: 취소요청이 아니라 확인필요. 원래 상태를 기억한다.
const recv = planMailReceived(row(), '예약취소', 'EXP-20260927-00004733', '2026-12-29');
assert.ok(recv);
assert.equal(recv.update.status, CHECK_NEEDED_STATUS);
assert.equal(recv.update.status_before_check, '예약확정');
assert.ok(String(recv.update.check_reason).startsWith(MRT_CANCEL_REASON));
assert.ok(String(recv.update.note).includes('EXP-20260927-00004733'));
// 이미 닫힌 건은 건드리지 않는다
assert.equal(planMailReceived(row({ status: '취소' }), '예약취소', 'EXP-1', '2026-12-29'), null);
assert.equal(planMailReceived(row({ status: '취소요청' }), '예약취소', 'EXP-1', '2026-12-29'), null);
// 확인필요 중 같은 메일 두 통 → 무시, 다른 날 또 오면 다시 확인 대기
const pending = row({ status: CHECK_NEEDED_STATUS, status_before_check: '예약확정', note: String(recv.update.note) });
assert.equal(planMailReceived(pending, '예약취소', 'EXP-20260927-00004733', '2026-12-29'), null);
const again = planMailReceived(pending, '예약취소', 'EXP-20260927-00004733', '2026-12-31');
assert.ok(again && again.update.status === undefined && again.update.check_attempts === 0);

// ── 전체 취소 → 취소요청
const full = planCheckResult(pending, { outcome: 'full' }, false);
assert.equal(full.update.status, '취소요청');
assert.equal(full.update.check_result, null);

// ── 부분 취소 → 인원은 그대로, 확인필요 유지, 기타사항 "(1명 취소)" (하준님 결정 2026-12-30)
const part = planCheckResult(pending, { outcome: 'partial', cancelledPax: 1, remainingPax: 1 }, true);
assert.equal(part.update.status, CHECK_NEEDED_STATUS);
assert.equal(part.update.pax, undefined, '부분 취소는 인원을 바꾸지 않는다');
assert.ok(String(part.update.note).endsWith('(1명 취소)'));
assert.ok(String(part.update.check_reason).includes('파트너센터 남은 인원 1명'));
assert.equal(part.alert?.urgent, true);
// 이상한 숫자는 확인 불가로
const bad = planCheckResult(pending, { outcome: 'partial', cancelledPax: 0 }, false);
assert.equal(bad.update.check_attempts, 1);

// ── 확인 불가: 3번까지 재시도, 오늘·내일 투어면 첫 실패부터 알림
const u1 = planCheckResult(pending, { outcome: 'unverifiable', reason: '로그인 풀림' }, false);
assert.equal(u1.update.status, CHECK_NEEDED_STATUS);
assert.equal(u1.update.check_attempts, 1);
assert.equal(u1.alert, null);
assert.ok(planCheckResult(pending, { outcome: 'unverifiable', reason: 'x' }, true).alert);
const u3 = planCheckResult({ ...pending, check_attempts: 2 }, { outcome: 'unverifiable', reason: 'x' }, false);
assert.equal(u3.update.check_attempts, 3);
assert.ok(u3.alert && String(u3.update.check_reason).includes('직접 확인'));

// ── 취소 없음 → 원래 상태로
const none = planCheckResult({ ...pending, status_before_check: '안내필요' }, { outcome: 'not_cancelled' }, false);
assert.equal(none.update.status, '안내필요');

// ── 결과 형식 검사
assert.equal(readCheckResult(null), null);
assert.equal(readCheckResult({ outcome: 'zzz' })?.outcome, 'unverifiable');
assert.equal(readCheckResult({ outcome: 'partial', cancelledPax: '1' })?.cancelledPax, 1);

// ── 사람이 직접 처리
const manual = planManualPartial(pending, 1);
assert.equal(manual?.status, '예약확정');
assert.equal(manual?.pax, undefined, '직접 부분 취소도 인원은 그대로');
assert.ok(String(manual?.note).endsWith('(1명 취소)'));
assert.equal(planManualPartial(pending, 3), null, '전원 취소는 부분 취소 버튼으로 하지 않는다');
assert.equal(planManualRestore({ ...pending, status_before_check: null }).status, '예약확정');

console.log('OK — 마리트 취소 확인필요 흐름 (수신·전체·부분·확인불가·취소없음·수동처리)');
