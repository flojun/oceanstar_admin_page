import { SOURCE_MAPPING } from "@/types/reservation";
import { getHawaiiDateStr } from "@/lib/timeUtils";

/** tour = 예약일(투어일), receipt = 접수일 */
export type ShortDateKind = 'tour' | 'receipt';

/** 접수일: 이 날수보다 더 앞선 날짜가 되면 지난 해로 본다 */
const RECEIPT_FUTURE_DAYS = 30;

const addDays = (dateStr: string, days: number): string => {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};

/**
 * 연도 없이 친 날짜("1/20", "1.20", "01 20")를 YYYY-MM-DD 로 채운다. 그 밖의 입력은 그대로 돌려준다.
 * 연도는 하와이 오늘을 기준으로 고른다.
 *  - 예약일: 오늘이거나 오늘 이후로 가장 가까운 날. 2027-09-10 에 1/12 → 2028-01-12
 *    (이미 지난 날짜로 고치려면 연도까지 쳐야 한다)
 *  - 접수일: 미래일 일이 없으므로 2027-01-01 에 12/31 → 2026-12-31
 */
export const formatDate = (input: string, kind: ShortDateKind = 'tour', today: string = getHawaiiDateStr()): string => {
    if (!input) return "";
    const match = input.trim().match(/^(\d{1,2})[/. -](\d{1,2})$/);
    if (!match) return input;

    const monthDay = `${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
    const year = Number(today.slice(0, 4));
    const candidates = [year - 1, year, year + 1].map(y => `${y}-${monthDay}`);

    if (kind === 'receipt') {
        const latest = addDays(today, RECEIPT_FUTURE_DAYS);
        return candidates.filter(d => d <= latest).pop()!;
    }
    return candidates.find(d => d >= today)!;
};

/**
 * Applies smart transformations to reservation fields.
 * - Date parsing
 * - Source mapping (m -> MyRealTrip)
 * - Pax/Option units (1 -> 1명, 1 -> 1부)
 */
// Use any to allow flexible property access without strict type definition locally
export const smartParseRow = (row: any): any => {
    const newRow = { ...row };

    // 1. Date Parsing
    if (typeof newRow.receipt_date === 'string') {
        newRow.receipt_date = formatDate(newRow.receipt_date, 'receipt') as any;
    }
    if (typeof newRow.tour_date === 'string') {
        newRow.tour_date = formatDate(newRow.tour_date, 'tour') as any;
    }

    // 2. Source Mapping - Abbreviated for mobile readability
    if (newRow.source && typeof newRow.source === 'string') {
        const input = newRow.source.trim();
        const lower = input.toLowerCase();

        // Priority Mappings (Korean Keyboard Mismatches) - Now abbreviated
        if (lower === 'm' || input === 'ㅡ') newRow.source = 'M';
        else if (lower === 'z' || input === 'ㅋ') newRow.source = 'Z';
        else if (lower === 't' || input === 'ㅅ') newRow.source = 'T';
        else if (lower === 'w' || input === 'ㅈ') newRow.source = 'W';
        else if (lower === 'k' || input === 'ㅏ') newRow.source = 'KTB';
        else if (lower === 'v' || input === 'ㅍ') newRow.source = 'Viator';
        // Fallback to existing map or keep original if not found
        else if (SOURCE_MAPPING[lower]) {
            // Convert full names to abbreviations
            const fullName = SOURCE_MAPPING[lower];
            if (fullName === 'MyRealTrip') newRow.source = 'M';
            else if (fullName === 'ZoomZoom') newRow.source = 'Z';
            else if (fullName === 'Triple') newRow.source = 'T';
            else if (fullName === 'Waug') newRow.source = 'W';
            else if (fullName === 'KTB') newRow.source = 'KTB';
            else newRow.source = fullName;
        }
    }

    // 2.5 Pickup Location Uppercase
    if (newRow.pickup_location && typeof newRow.pickup_location === 'string') {
        newRow.pickup_location = newRow.pickup_location.toUpperCase();
    }

    // 3. Pax Suffix (Check if it's just a number)
    if (newRow.pax && typeof newRow.pax === 'string' && /^\d+$/.test(newRow.pax)) {
        newRow.pax = `${newRow.pax}명` as any;
    }

    // 4. Option Suffix (Check if it's just a number)
    if (newRow.option && typeof newRow.option === 'string' && /^\d+$/.test(newRow.option)) {
        newRow.option = `${newRow.option}부` as any;
    }

    return newRow;
};
