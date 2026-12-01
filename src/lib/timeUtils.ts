import { toZonedTime, format } from 'date-fns-tz';

const TIMEZONE = 'Pacific/Honolulu';

/**
 * Returns today's date string in Hawaii (YYYY-MM-DD)
 */
export function getHawaiiDateStr(): string {
    const now = new Date();
    const hawaiiTime = toZonedTime(now, TIMEZONE);
    return format(hawaiiTime, "yyyy-MM-dd");
}

/**
 * Returns tomorrow's date string in Hawaii (YYYY-MM-DD)
 */
export function getHawaiiTomorrowStr(): string {
    const now = new Date();
    const hawaiiTime = toZonedTime(now, TIMEZONE);
    const tomorrow = new Date(hawaiiTime);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return format(tomorrow, "yyyy-MM-dd");
}

/** 서핑 업체가 받는 기간. 하와이 오늘부터 이 날수 뒤까지만 서핑 날짜로 받는다 */
export const SURF_BOOKING_DAYS = 120;

/**
 * Returns the date string N days after today in Hawaii (YYYY-MM-DD)
 */
export function getHawaiiDatePlusStr(days: number): string {
    const d = toZonedTime(new Date(), TIMEZONE);
    d.setDate(d.getDate() + days);
    return format(d, "yyyy-MM-dd");
}

/** 여행사가 직접 취소요청을 보낼 수 있는 기한: 투어일 이 날수 전(하와이 날짜)까지 */
export const AGENCY_CANCEL_DAYS_BEFORE = 2;

/**
 * 여행사 취소요청 기한 안인지. 투어 11/30 이면 하와이 기준 11/28 까지 true, 11/29 부터 false.
 * 화면 버튼과 서버 검사가 같은 함수를 써야 둘이 어긋나지 않는다.
 */
export function isAgencyCancelOpen(tourDate: string | null | undefined): boolean {
    if (!tourDate) return false;
    return tourDate >= getHawaiiDatePlusStr(AGENCY_CANCEL_DAYS_BEFORE);
}

/**
 * ── 여행사 예약 가능 요일 (2026-11-30 결정) ───────────────────────────────
 *  - 일요일은 모든 투어 예약 불가
 *  - 선셋(DB 표기 "3부", 창 표기 "선셋")은 월·화·수·목만
 * 여행사 창(날짜·옵션 고를 때, 저장할 때)과 서버(등록·수정)가 같은 함수로 막는다.
 * 문제 없으면 null, 막아야 하면 안내 문구를 돌려준다.
 * ──────────────────────────────────────────────────────────────────────
 */
export function agencyDayRuleError(tourDate: string | null | undefined, option: string | null | undefined): string | null {
    if (!tourDate || !/^\d{4}-\d{2}-\d{2}$/.test(tourDate)) return null;
    // 정오로 읽으면 어느 시간대에서도 같은 달력 날짜의 요일이 나온다
    const dow = new Date(`${tourDate}T12:00:00`).getDay(); // 0=일 … 6=토
    if (dow === 0) return "일요일은 예약할 수 없습니다.";
    if ((option === "3부" || option === "선셋") && (dow < 1 || dow > 4)) {
        return "선셋은 월·화·수·목요일만 예약할 수 있습니다.";
    }
    return null;
}

/**
 * Formats a YYYY-MM-DD date string to MM-DD-YYYY for display
 */
export function formatDateDisplay(dateStr: string | null | undefined): string {
    if (!dateStr) return "";
    try {
        // Simple string manipulation to avoid timezone issues with Date objects
        const parts = dateStr.split('-');
        if (parts.length === 3) {
            const [year, month, day] = parts;
            return `${month}-${day}-${year}`;
        }
        return dateStr;
    } catch (e) {
        return dateStr;
    }
}

/**
 * Returns the Korean day of the week (e.g., "(월)") from a YYYY-MM-DD string
 */
export function getKoreanDay(dateStr: string): string {
    if (!dateStr) return "";
    try {
        const days = ["(일)", "(월)", "(화)", "(수)", "(목)", "(금)", "(토)"];
        // Create date object (split to avoid timezone offset issues)
        const [year, month, day] = dateStr.split('-').map(Number);
        const date = new Date(year, month - 1, day);
        return days[date.getDay()];
    } catch (e) {
        return "";
    }
}

/**
 * Returns the short Korean day of the week (e.g., "월") from a YYYY-MM-DD string
 */
export function getKoreanDayShort(dateStr: string): string {
    if (!dateStr) return "";
    try {
        const days = ["일", "월", "화", "수", "목", "금", "토"];
        // Create date object (split to avoid timezone offset issues)
        const [year, month, day] = dateStr.split('-').map(Number);
        const date = new Date(year, month - 1, day);
        return days[date.getDay()];
    } catch (e) {
        return "";
    }
}

/**
 * Returns the receipt date string in Hawaii (YYYY-MM-DD).
 * If the current time in Hawaii is 19:00 (7:00 PM) or later, it returns tomorrow's date,
 * because the daily list is shared around 7 PM and subsequent reservations are considered next day's.
 */
export function getReceiptDateStr(): string {
    const now = new Date();
    const hawaiiTime = toZonedTime(now, TIMEZONE);
    
    if (hawaiiTime.getHours() >= 19) {
        const tomorrow = new Date(hawaiiTime);
        tomorrow.setDate(tomorrow.getDate() + 1);
        return format(tomorrow, "yyyy-MM-dd");
    }
    
    return format(hawaiiTime, "yyyy-MM-dd");
}
