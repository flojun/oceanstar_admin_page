/**
 * 돈이 걸린 두 순수 함수의 경계 검사.
 *   node scripts/test_money_and_capture.mjs
 *
 * 테스트 프레임워크가 없는 프로젝트라 node:assert 로만 돌린다.
 * TS 파일을 직접 못 읽으므로 로직을 옮겨오지 않고 tsx 로 임포트한다.
 */
import assert from 'node:assert/strict';
import { toMinor } from '../src/lib/money.ts';
import { captureDueAt, hawaiiDateStr } from '../src/lib/captureSchedule.ts';
import { expiryStamp, hasExpiryStamp, withExpiryStamp } from '../src/lib/paymentExpiry.ts';
import { percentAmount, remainingOf, toInputValue } from '../src/lib/refundAmounts.ts';
import { basePrice, grossUp, feeAmount, resolveExchangeRate } from '../src/lib/pricing.ts';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`); };

console.log('\ntoMinor - 여기가 틀리면 100배 사고');
check('USD 는 센트로', () => assert.equal(toMinor(180.50, 'usd'), 18050));
check('KRW 는 배율 1', () => assert.equal(toMinor(180000, 'krw'), 180000));
check('대문자 통화도 처리', () => assert.equal(toMinor(50, 'USD'), 5000));
check('부동소수점 반올림', () => assert.equal(toMinor(0.1 + 0.2, 'usd'), 30));
check('0 은 허용', () => assert.equal(toMinor(0, 'usd'), 0));
check('음수는 거부', () => assert.throws(() => toMinor(-1, 'usd')));
check('NaN 은 거부', () => assert.throws(() => toMinor(NaN, 'usd')));

console.log('\n캡처 시각 - 투어 전날 하와이 20:00, 만료 전');
// 하와이 20:00 = 다음날 UTC 06:00
const hst20 = (d) => `${d}T06:00:00.000Z`;
const auth = new Date('2026-09-01T00:00:00Z');
const now = new Date('2026-09-01T12:00:00Z');

check('투어가 3개월 뒤 -> 승인+6일 - 36h (만료 마감)', () => {
    const due = captureDueAt({ tourDate: '2026-12-01', authorizedAt: auth, now });
    assert.equal(due.toISOString(), '2026-09-05T12:00:00.000Z');
});
check('투어가 3일 뒤 -> 투어 전날 하와이 20:00', () => {
    const due = captureDueAt({ tourDate: '2026-09-04', authorizedAt: auth, now });
    assert.equal(due.toISOString(), hst20('2026-09-04'));  // 9/3 20:00 HST
});
check('capture_before 가 있으면 그걸 쓴다', () => {
    const due = captureDueAt({
        tourDate: '2026-12-01', authorizedAt: auth,
        captureBefore: new Date('2026-09-03T00:00:00Z'), now,
    });
    assert.equal(due.toISOString(), '2026-09-01T12:00:00.000Z'); // 만료 36h 전
});
check('투어가 내일 -> 오늘 하와이 20:00', () => {
    // now = 9/1 12:00 UTC = 9/1 02:00 하와이. 투어 9/2 -> 전날(9/1) 20:00 HST 는 아직 미래.
    const due = captureDueAt({ tourDate: '2026-09-02', authorizedAt: auth, now });
    assert.equal(due.toISOString(), hst20('2026-09-02'));
});
check('투어가 오늘 -> 오늘 하와이 20:00 (전날은 이미 지남)', () => {
    const due = captureDueAt({ tourDate: '2026-09-01', authorizedAt: auth, now });
    assert.equal(due.toISOString(), hst20('2026-09-02')); // 9/1 20:00 HST
});
check('투어가 이미 지남 -> 오늘 하와이 20:00', () => {
    const due = captureDueAt({ tourDate: '2026-08-20', authorizedAt: auth, now });
    assert.equal(due.toISOString(), hst20('2026-09-02'));
});
check('만료가 코앞이면 오늘 저녁을 안 기다린다', () => {
    const due = captureDueAt({
        tourDate: '2026-08-20', authorizedAt: auth,
        captureBefore: new Date('2026-09-01T18:00:00Z'), now,
    });
    assert.equal(due.toISOString(), '2026-08-31T06:00:00.000Z');
});
check('하루 1번 크론(UTC 06:00)이 승인 시각과 상관없이 만료 전에 캡처한다', () => {
    // 74BWEE: 승인 11/14 18:19Z, 7일 승인. 12h 여유일 때는 11/21 06:00 "이르다" -> 11/22 06:00 만료.
    for (let h = 0; h < 24; h++) {
        const authorizedAt = new Date(Date.UTC(2026, 10, 14, h, 19));
        const captureBefore = new Date(authorizedAt.getTime() + 7 * 86_400_000);
        let run = new Date(Date.UTC(2026, 10, 15, 6));
        while (run < captureDueAt({ tourDate: '2027-01-01', authorizedAt, captureBefore, now: run })) {
            run = new Date(run.getTime() + 86_400_000);
        }
        assert.ok(run < captureBefore, `승인 ${h}:19Z -> ${run.toISOString()} 캡처, 만료 ${captureBefore.toISOString()}`);
    }
});
check('하루 2번 크론(UTC 06·18시)은 캡처할 차례를 한 번 놓쳐도 만료 전에 캡처한다', () => {
    for (let h = 0; h < 24; h++) {
        for (const days of [7, 5]) { // 7일 승인 카드, 짧은 승인(4일 18시간 근처)도 본다
            const authorizedAt = new Date(Date.UTC(2026, 10, 14, h, 19));
            const captureBefore = new Date(authorizedAt.getTime() + days * 86_400_000);
            let run = new Date(Date.UTC(2026, 10, 15, 6));
            while (run < captureDueAt({ tourDate: '2027-01-01', authorizedAt, captureBefore, now: run })) {
                run = new Date(run.getTime() + 12 * 3_600_000);
            }
            const retry = new Date(run.getTime() + 12 * 3_600_000); // 첫 실행이 빠진 경우
            assert.ok(retry < captureBefore, `${days}일 승인 ${h}:19Z -> 재시도 ${retry.toISOString()}, 만료 ${captureBefore.toISOString()}`);
        }
    }
});

console.log('\n결제 만료 표시 - 기타사항 맨 앞, 한 번만');
check('카드 승인 만료는 [결제만료 하와이날짜]', () => {
    // 11/22 20:34Z = 11/22 10:34 하와이
    assert.equal(expiryStamp('expired', new Date('2026-11-22T20:34:00Z')), '[결제만료 2026-11-22 / 재결제 필요]');
});
check('하와이 날짜로 찍는다 (UTC 자정 직후는 하와이 전날)', () => {
    assert.equal(expiryStamp('expired', new Date('2026-12-09T05:40:00Z')), '[결제만료 2026-12-08 / 재결제 필요]');
});
check('만료가 아닌 취소는 사유를 남긴다', () => {
    assert.equal(expiryStamp('abandoned', new Date('2026-12-01T00:00:00Z')), '[결제취소됨 2026-11-30 / 사유: abandoned / 재결제 필요]');
});
check('표식은 맨 앞에 붙는다 (목록에서 잘리지 않게)', () => {
    assert.equal(withExpiryStamp('(성2/아0) (예약번호 4BT5PU)', '[결제만료 2026-11-22 / 재결제 필요]'),
        '[결제만료 2026-11-22 / 재결제 필요] (성2/아0) (예약번호 4BT5PU)');
});
check('이미 표식이 있으면 다시 붙이지 않는다', () => {
    const once = withExpiryStamp('메모', '[결제만료 2026-11-22 / 재결제 필요]');
    assert.equal(withExpiryStamp(once, '[결제만료 2026-11-23 / 재결제 필요]'), once);
    assert.ok(hasExpiryStamp(once));
});
check('빈 비고도 처리', () => {
    assert.equal(withExpiryStamp(null, '[결제만료 2026-11-22 / 재결제 필요]'), '[결제만료 2026-11-22 / 재결제 필요]');
    assert.equal(hasExpiryStamp(null), false);
});

console.log('\n환불 비율 - 나머지는 고객에게 유리하게(올림)');
const usd = (total, refunded = 0) => ({ total_price: total, refunded_amount: refunded, currency: 'USD' });
const krw = (total, refunded = 0) => ({ total_price: total, refunded_amount: refunded, currency: 'KRW' });

check('100% 는 잔액 그대로 (올림으로 초과하지 않음)', () =>
    assert.equal(percentAmount(usd(215.30), 100), 215.30));
check('50% 나누어떨어짐', () =>
    assert.equal(percentAmount(usd(180), 50), 90));
check('USD 나머지는 센트 올림 (고객 유리)', () =>
    assert.equal(percentAmount(usd(100.01), 30), 30.01));   // 30.003 -> 30.01
check('KRW 는 원 단위 올림', () =>
    assert.equal(percentAmount(krw(180000), 30), 54000));
check('KRW 나머지 올림', () =>
    assert.equal(percentAmount(krw(100001), 30), 30001));    // 30000.3 -> 30001
check('이미 환불된 금액은 잔액에서 뺀다', () =>
    assert.equal(percentAmount(usd(200, 50), 100), 150));
check('전액 환불된 건은 잔액 0', () =>
    assert.equal(remainingOf(usd(200, 200)), 0));
check('KRW 입력칸은 소수점 없음', () =>
    assert.equal(toInputValue(180000, 'KRW'), '180000'));
check('USD 입력칸은 2자리', () =>
    assert.equal(toInputValue(90, 'USD'), '90.00'));

console.log('\n가격 계산 - 표시가와 청구액이 같아야 한다');
// 환율 1350 이 나오도록 맞춘 설정 (135000 / 100)
const snorkel = {
    tour_id: 'morning1', is_flat_rate: false,
    adult_price_usd: 100, child_price_usd: 80,
    adult_price_krw: 135000, child_price_krw: 108000,
};
const combo = { ...snorkel, tour_id: 'combo_marine' };
const priv = { ...snorkel, tour_id: 'private', is_flat_rate: true };

check('환율은 KRW/USD 역산', () =>
    assert.equal(resolveExchangeRate(snorkel), 1350));
check('환율 컬럼이 비면 fallback 1350', () =>
    assert.equal(resolveExchangeRate({ tour_id: 'x' }), 1350));

check('일반 상품 USD = 성인*100 + 아동*80', () =>
    assert.equal(basePrice(snorkel, 'USD', { adultCount: 2, childCount: 1 }), 280));
check('일반 상품 KRW 은 KRW 컬럼을 그대로', () =>
    assert.equal(basePrice(snorkel, 'KRW', { adultCount: 2, childCount: 1 }), 378000));

check('콤보 USD 는 1인 210', () =>
    assert.equal(basePrice(combo, 'USD', { adultCount: 2, childCount: 0 }), 420));
check('콤보 옵션3 USD 는 1인 310', () =>
    assert.equal(basePrice(combo, 'USD', { adultCount: 2, childCount: 0 }, '3'), 620));
check('콤보 KRW = 콤보 USD x 환율 (프론트 표시와 일치)', () =>
    assert.equal(basePrice(combo, 'KRW', { adultCount: 2, childCount: 0 }), 420 * 1350));
check('콤보는 아동도 성인과 같은 요금', () =>
    assert.equal(basePrice(combo, 'USD', { adultCount: 1, childCount: 1 }), 420));

check('프라이빗 10명 이하는 1200', () =>
    assert.equal(basePrice(priv, 'USD', { adultCount: 10, childCount: 0 }), 1200));
check('프라이빗 11명은 1800', () =>
    assert.equal(basePrice(priv, 'USD', { adultCount: 11, childCount: 0 }), 1800));
check('프라이빗 31명 이상은 3000', () =>
    assert.equal(basePrice(priv, 'USD', { adultCount: 31, childCount: 0 }), 3000));
check('프라이빗 KRW 환산', () =>
    assert.equal(basePrice(priv, 'KRW', { adultCount: 5, childCount: 0 }), 1200 * 1350));

console.log('\n수수료 - USD 2.95%, KRW 5.4% (해외카드 +1.5% + 통화변환 +1%)');
check('USD 회귀: (200+0.30)/(1-0.0295) - 기존 운영값 유지', () =>
    assert.equal(grossUp(200, 'USD'), Math.round(((200 + 0.3) / (1 - 0.0295)) * 100) / 100));
check('USD 는 환율 인자를 무시한다', () =>
    assert.equal(grossUp(200, 'USD', 1500), grossUp(200, 'USD', 1000)));
check('USD 는 소수점 2자리를 넘지 않는다', () => {
    const v = grossUp(215.37, 'USD');
    assert.equal(v, Math.round(v * 100) / 100);
});
check('KRW 는 정수', () =>
    assert.equal(grossUp(180000, 'KRW', 1350) % 1, 0));
check('KRW 는 5.4% + $0.30x환율 만큼 걷는다', () =>
    assert.equal(grossUp(180000, 'KRW', 1350), Math.ceil((180000 + 0.3 * 1350) / (1 - 0.054))));
check('KRW 수수료는 모자라지 않게 올림', () =>
    assert.ok(grossUp(180000, 'KRW', 1350) >= (180000 + 0.3 * 1350) / (1 - 0.054)));

// 고정 수수료가 달러로 매겨지므로 환율이 오르면 원화 총액도 올라야 한다.
check('환율이 오르면 KRW 총액도 오른다', () =>
    assert.ok(grossUp(180000, 'KRW', 1500) > grossUp(180000, 'KRW', 1300)));
check('환율 차이는 고정 수수료분만큼만', () =>
    assert.ok(grossUp(180000, 'KRW', 1500) - grossUp(180000, 'KRW', 1300)
              <= Math.ceil(0.3 * 200 / (1 - 0.054)) + 1));

check('수수료는 항상 상품가보다 크다', () =>
    assert.ok(grossUp(100, 'USD') > 100 && grossUp(100000, 'KRW', 1350) > 100000));
check('상품가 + 수수료 = 총액 (USD)', () =>
    assert.equal(Math.round((200 + feeAmount(200, 'USD')) * 100) / 100, grossUp(200, 'USD')));
check('상품가 + 수수료 = 총액 (KRW)', () =>
    assert.equal(180000 + feeAmount(180000, 'KRW', 1350), grossUp(180000, 'KRW', 1350)));
check('수수료 계산에도 같은 환율이 쓰인다', () =>
    assert.equal(180000 + feeAmount(180000, 'KRW', 1500), grossUp(180000, 'KRW', 1500)));

console.log('\n통화 변환 - 원화 100배 사고 방지');
check('KRW 총액을 Stripe 단위로 바꿔도 그대로', () =>
    assert.equal(toMinor(grossUp(180000, 'KRW', 1350), 'krw'), grossUp(180000, 'KRW', 1350)));
check('USD 총액은 센트로', () =>
    assert.equal(toMinor(grossUp(200, 'USD'), 'usd'), Math.round(grossUp(200, 'USD') * 100)));
check('KRW 최소 결제액 100원이 100 으로 전달', () =>
    assert.equal(toMinor(100, 'krw'), 100));

console.log('\n하와이 날짜 변환');
check('UTC 05:00 은 아직 하와이 전날', () =>
    assert.equal(hawaiiDateStr(new Date('2026-09-02T05:00:00Z')), '2026-09-01'));
check('UTC 10:00 은 하와이 당일', () =>
    assert.equal(hawaiiDateStr(new Date('2026-09-02T10:00:00Z')), '2026-09-02'));

console.log(`\n${passed}개 통과\n`);
