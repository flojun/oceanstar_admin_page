/**
 * 인보이스 줄 계산. 미리보기와 엑셀이 같은 금액을 쓰도록 여기 하나만 쓴다.
 *
 * - 스노클링(1·2·3부): 단가표 × 인원
 * - 웹사이트의 프라이빗·액티비티(서핑/패러/제트 등): 단가표에 없는 상품이라 실제 결제액
 *
 * 콤보(거북이+서핑 등)는 한 주문이 두 행이고 total_price·refunded_amount 가 두 행 모두
 * "주문 전체" 금액이다. 그대로 더하면 이중 청구라, 액티비티 행에는 전체 결제액에서
 * 스노클링 행 금액을 뺀 나머지만 넣는다. 두 행의 합 = 실제 결제액.
 */
import type { Reservation } from '@/types/reservation';

export interface InvoicePrice {
    source: string;
    price_regular_adult: number | null;
    price_regular_child: number | null;
    price_sunset_adult: number | null;
    price_sunset_child: number | null;
}

export type InvoiceReservation = Pick<Reservation, 'id' | 'source' | 'option' | 'pax'> &
    Partial<Pick<Reservation, 'order_id' | 'note' | 'pickup_location' | 'child_count' | 'total_price' | 'refunded_amount' | 'currency'>>;

export interface InvoiceLine {
    kind: 'adult' | 'child' | 'paid';
    tourName: string;
    qty: number;
    /** 실제 결제액 줄은 1인 단가가 없다 */
    unitPrice: number | null;
    total: number;
}

/** 국문("웹사이트")·영문("웹사이트(EN)")·예전 수기 입력("웹") */
export const WEBSITE_SOURCES = ['웹사이트', '웹사이트(EN)', '웹'];

const ACTIVITY_NAMES: Record<string, string> = {
    '패러': '패러세일링',
    '제트': '제트스키',
    '패러및제트': '패러세일링+제트스키',
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 단가표가 아니라 실제 결제액으로 청구하는 행인지 */
export function isPaidAmountRow(r: InvoiceReservation): boolean {
    if (!WEBSITE_SOURCES.includes(r.source)) return false;
    const option = r.option || '';
    return option.includes('프라이빗') || !/1부|2부|3부|선셋|sunset|거북이/i.test(option);
}

function extractChildCount(text: string): number {
    const match = text.match(/(?:아|유|소|child|c|baby)(?:동)?\s*(\d+)/i);
    return match ? parseInt(match[1], 10) : 0;
}

function unitPriceLines(r: InvoiceReservation, price?: InvoicePrice): InvoiceLine[] {
    const pax = parseInt((r.pax || '0').replace(/[^0-9]/g, ''), 10) || 0;
    const note = `${r.note || ''} ${r.pickup_location || ''}`.toLowerCase();
    const child = Math.max(0, Number(r.child_count) || extractChildCount(note));
    const adult = Math.max(0, pax - child);

    const isSunset = /sunset|선셋|3부/i.test(r.option || '');
    const name = r.option?.includes('프라이빗') ? '프라이빗 보트' : isSunset ? '선셋 스노클링' : '거북이 스노클링';
    const adultPrice = Number(isSunset ? price?.price_sunset_adult : price?.price_regular_adult) || 0;
    const childPrice = Number(isSunset ? price?.price_sunset_child : price?.price_regular_child) || 0;

    const lines: InvoiceLine[] = [];
    if (adult > 0 || child === 0) {
        const qty = adult || 1;
        lines.push({ kind: 'adult', tourName: name, qty, unitPrice: adultPrice, total: qty * adultPrice });
    }
    if (child > 0) {
        lines.push({ kind: 'child', tourName: name, qty: child, unitPrice: childPrice, total: child * childPrice });
    }
    return lines;
}

/**
 * @param orderRows 같은 주문의 취소되지 않은 행들. 콤보의 짝은 다른 반기에 있을 수 있어 조회 결과와 따로 받는다.
 * @param krwPerUsd 원화 결제를 달러로 바꿀 환율
 */
export function buildInvoiceLines(
    r: InvoiceReservation,
    price: InvoicePrice | undefined,
    orderRows: InvoiceReservation[],
    krwPerUsd: number,
): InvoiceLine[] {
    if (!isPaidAmountRow(r)) return unitPriceLines(r, price);

    const option = r.option || '';
    const name = option.includes('프라이빗') ? '프라이빗 보트' : ACTIVITY_NAMES[option] || option || '기타';
    const qty = parseInt((r.pax || '0').replace(/[^0-9]/g, ''), 10) || 1;

    // 수기로 넣은 예약은 결제액이 없다. 짐작한 금액을 넣지 않고 눈에 띄게 둔다.
    if (r.total_price == null) {
        return [{ kind: 'paid', tourName: `${name} (금액 확인 필요)`, qty, unitPrice: null, total: 0 }];
    }

    const net = Number(r.total_price) - Number(r.refunded_amount ?? 0);
    const paidUsd = r.currency === 'USD' ? net : net / krwPerUsd;

    const siblings = r.order_id ? orderRows.filter(o => o.order_id === r.order_id && o.id !== r.id) : [];
    const snorkelUsd = siblings
        .filter(o => !isPaidAmountRow(o))
        .flatMap(o => unitPriceLines(o, price))
        .reduce((sum, l) => sum + l.total, 0);
    const paidRows = 1 + siblings.filter(isPaidAmountRow).length;

    return [{
        kind: 'paid',
        tourName: name,
        qty,
        unitPrice: null,
        total: round2(Math.max(0, paidUsd - snorkelUsd) / paidRows),
    }];
}
