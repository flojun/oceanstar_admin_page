/**
 * 인보이스 금액 자체검사.  실행: node scripts/check_invoice.ts
 */
import assert from 'node:assert';
import { buildInvoiceLines, isPaidAmountRow, type InvoicePrice, type InvoiceReservation } from '../src/lib/invoice.ts';

const web: InvoicePrice = { source: '웹사이트', price_regular_adult: 110, price_regular_child: 85, price_sunset_adult: 150, price_sunset_child: 105 };
let id = 0;
const row = (o: Partial<InvoiceReservation>): InvoiceReservation => ({ id: String(++id), source: '웹사이트(EN)', option: '1부', pax: '2명', currency: 'USD', ...o });
const sum = (r: InvoiceReservation, all: InvoiceReservation[] = [r]) =>
    buildInvoiceLines(r, web, all, 1000).reduce((s, l) => s + l.total, 0);

// 스노클링은 결제액과 상관없이 단가 × 인원, 아동 분리
assert.equal(sum(row({ total_price: 999 })), 220);
assert.deepEqual(buildInvoiceLines(row({ pax: '3명', child_count: 1, option: '3부' }), web, [], 1000).map(l => [l.kind, l.qty, l.total]), [['adult', 2, 300], ['child', 1, 105]]);
assert.equal(sum(row({ pax: '3명', note: '(성2/아1)' })), 305);
assert.equal(buildInvoiceLines(row({}), undefined, [], 1000)[0].total, 0); // 단가 미등록

// 프라이빗은 실제 결제액
assert.equal(sum(row({ option: '프라이빗', pax: '6명', total_price: 1236.79 })), 1236.79);
assert.equal(sum(row({ option: '프라이빗 (09:00-13:00)', total_price: 500 })), 500);

// 콤보: 두 행의 합 = 실제 결제액 (이중 청구 금지)
const combo = [row({ order_id: 'A', total_price: 391.86 }), row({ order_id: 'A', option: '서핑', total_price: 391.86 })];
assert.equal(sum(combo[1], combo), 171.86);
assert.equal(sum(combo[0], combo) + sum(combo[1], combo), 391.86);
// 다른 주문은 섞이지 않고, 짝(스노클링)이 취소돼 없으면 액티비티가 전액
assert.equal(sum(combo[1], [combo[1], row({ order_id: 'B' })]), 391.86);

// 부분 환불, 원화 환산, 음수 방지
const refunded = [row({ order_id: 'C', pax: '4명' }), row({ order_id: 'C', pax: '4명', option: '패러및제트', total_price: 1278, refunded_amount: 639 })];
assert.equal(sum(refunded[1], refunded), 199);
assert.equal(sum(row({ option: '패러', total_price: 300000, currency: 'KRW' })), 300);
const over = [row({ order_id: 'D' }), row({ order_id: 'D', option: '제트', total_price: 100 })];
assert.equal(sum(over[1], over), 0);

// 결제액이 없으면 짐작하지 않고 표시
assert.match(buildInvoiceLines(row({ option: '패러', total_price: null }), web, [], 1000)[0].tourName, /금액 확인 필요/);

// 다른 판매처는 종전대로 단가표
assert.equal(isPaidAmountRow(row({ source: 'M', option: '프라이빗' })), false);
assert.equal(sum(row({ source: 'M', option: '프라이빗', total_price: 999 })), 220);

console.log('check_invoice: OK');
