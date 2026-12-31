/**
 * 마이리얼트립 파트너 확정대기/확정완료 이메일 HTML을 파싱하여
 * 예약 정보(예약번호, 여행자, 여행일, 옵션명, 상품명)를 추출
 *
 * 이메일 본문 구조 (두 유형 모두 동일):
 *   예약번호    EXP-20260802-00006122
 *   상품명      [내돈내산...]거북이스노클링/선셋크루즈+...
 *   옵션명      아동, 거북이 스노클링+해양 액티비티
 *   여행일      2026-08-05 ~ 2026-08-05
 *   여행자      최원철
 *
 * 2026-12 부터 양식이 바뀌었다. 이름이 한 칸 더 들어가고 인원이 생겼다:
 *   예약자              홍길동          ← 한글 이름. 이걸 쓴다.
 *   예약자 영문 성, 이름  HONG, GILDONG
 *   인원                2명
 *   여행자 영문 성, 이름  HONG, GILDONG / KIM, CHULSOO   ← 동행자까지 나열
 * 옛 양식의 '여행자' 를 그대로 찾으면 라벨 문구 "영문 성, 이름" 이 이름 자리에 들어간다.
 */

export type MRTEmailType = 'pending' | 'confirmed' | 'cancelled' | 'cancel_request';
// 확정대기 | 확정완료 | [예약취소] | 예약 취소 요청 접수

export interface MRTReservation {
    // 취소 요청 접수 메일에는 예약번호가 없다. 그때만 빈 문자열.
    orderNumber: string;     // "EXP-20260802-00006122"
    productName: string;     // 상품명 전체
    optionName: string;      // "아동, 거북이 스노클링+해양 액티비티"
    tourDate: string;        // "2026-08-05" (YYYY-MM-DD)
    travelerName: string;    // "최원철"
    pax: string;             // "2명" (새 양식에만 있다. 옛 양식은 빈 문자열)
}

export interface MRTParseResult {
    type: MRTEmailType;
    reservation: MRTReservation;
}

/**
 * 이메일 제목에서 [확정대기] / [확정완료] 구분
 */
export function detectEmailType(subject: string): MRTEmailType | null {
    if (subject.includes('[확정대기]') || subject.includes('확정대기')) return 'pending';
    if (subject.includes('[확정완료]') || subject.includes('확정완료')) return 'confirmed';
    // "예약 취소 요청 접수 - ..." 는 손님이 취소를 요청한 단계. 예약번호가 없다.
    if (subject.includes('취소 요청 접수')) return 'cancel_request';
    // "[예약취소] 2026-09-24 / ... 상품 예약이 취소되었습니다." 는 취소 확정.
    if (subject.includes('[예약취소]') || subject.includes('예약이 취소')) return 'cancelled';
    return null;
}

/**
 * HTML 엔티티 디코딩 (간단 버전)
 */
function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
}

/**
 * HTML 태그 제거
 */
function stripHtml(html: string): string {
    return html.replace(/<[^>]*>/g, '');
}

/**
 * HTML 본문에서 "라벨: 값" 패턴으로 필드 추출
 * 마이리얼트립 이메일은 테이블 구조로 라벨-값 쌍을 표시
 *
 * 라벨은 **칸 전체가 그 라벨일 때만** 잡는다. 글자만 맞춰 찾으면 다른 글 속에서 걸린다:
 * 상품명 "…해양 올인원 스페셜 콤보" 의 '인원' 이 인원 칸으로 읽혀 인원에 "스페셜 콤보" 가 들어갔다
 * (2026-12, 인원 칸이 없는 확정대기 메일).
 */
function extractField(html: string, fieldName: string): string | null {
    // 패턴 1: <td>라벨</td> ... <td>값</td> (테이블 구조)
    const tablePattern = new RegExp(
        '>\\s*' + fieldName + '\\s*</(?:td|th|span|div|p|b|strong)>[\\s\\S]*?<(?:td|span|div|p)[^>]*>\\s*([\\s\\S]*?)\\s*</(?:td|span|div|p)>',
        'i'
    );
    let match = html.match(tablePattern);
    if (match) {
        return decodeHtmlEntities(stripHtml(match[1])).trim();
    }

    // 패턴 2: 줄(또는 태그) 머리의 라벨 뒤에 오는 텍스트 (플레인 텍스트 fallback)
    const plainPattern = new RegExp('(?:^|[>\\n])[ \\t]*' + fieldName + '[:\\s]+([^\\n<]+)', 'i');
    match = html.match(plainPattern);
    if (match) {
        return decodeHtmlEntities(match[1]).trim();
    }

    return null;
}

/**
 * 여행일 문자열에서 시작일(YYYY-MM-DD) 추출
 * "2026-08-05 ~ 2026-08-05" → "2026-08-05"
 * "2026-08-05" → "2026-08-05"
 */
function extractTourDate(dateStr: string): string | null {
    const match = dateStr.match(/(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
}

/**
 * 예약번호 추출 (EXP-XXXXXXXX-XXXXXXXX 패턴)
 */
function extractOrderNumber(html: string): string | null {
    // EXP-20260802-00006122 패턴
    const match = html.match(/EXP-\d{8}-\d{8}/);
    if (match) return match[0];

    // 일반 필드 추출 fallback
    return extractField(html, '예약번호');
}

/**
 * 라벨이 값 자리로 딸려 들어온 것을 걸러내고 쓸 만한 첫 이름을 돌려준다.
 * "영문 성, 이름" 은 라벨 문구지 사람 이름이 아니다. 실제로 그게 예약자명으로 들어간 적이 있다.
 */
function firstName(...candidates: Array<string | null>): string {
    for (const v of candidates) {
        const name = (v || '').trim();
        if (name && !/영문\s*성|^이름$|성\s*,\s*이름/.test(name)) return name;
    }
    return '';
}

/**
 * 마이리얼트립 이메일을 파싱하여 예약 정보 추출
 * @param html 이메일 HTML 본문
 * @param subject 이메일 제목
 * @returns 파싱 결과 또는 null (파싱 실패 시)
 */
export function parseMyRealTripEmail(html: string, subject: string): MRTParseResult | null {
    const type = detectEmailType(subject);
    if (!type) return null;

    try {
        // 예약번호 추출 (취소 요청 접수 메일에는 아예 없다)
        const orderNumber = extractOrderNumber(html) || '';
        if (!orderNumber && type !== 'cancel_request') {
            console.error('[MRT Parser] 예약번호를 찾을 수 없습니다.');
            return null;
        }

        // 이름 추출 (필수). 새 양식은 '예약자', 옛 양식은 '여행자'.
        // 새 양식에서 '여행자' 를 찾으면 라벨 문구가 그대로 잡히므로 반드시 '예약자' 를 먼저 본다.
        const travelerName = firstName(extractField(html, '예약자'), extractField(html, '여행자'));
        if (!travelerName) {
            console.error('[MRT Parser] 예약자 이름을 찾을 수 없습니다.');
            return null;
        }

        // 여행일 추출 (필수)
        const rawTourDate = extractField(html, '여행일');
        if (!rawTourDate) {
            console.error('[MRT Parser] 여행일을 찾을 수 없습니다.');
            return null;
        }
        const tourDate = extractTourDate(rawTourDate);
        if (!tourDate) {
            console.error('[MRT Parser] 여행일 날짜 형식 파싱 실패:', rawTourDate);
            return null;
        }

        // 인원 추출 (새 양식에만 있다). "2명"
        // 숫자가 없으면 인원이 아니다. 엉뚱한 글이 들어가느니 비워 둔다(운영자가 채운다).
        const rawPax = extractField(html, '인원') || '';
        const pax = /\d/.test(rawPax) ? rawPax : '';

        // 옵션명 추출 (선택, 없으면 빈 문자열)
        const optionName = extractField(html, '옵션명') || '';

        // 상품명 추출 (선택, 없으면 빈 문자열)
        const productName = extractField(html, '상품명') || '';

        return {
            type,
            reservation: {
                orderNumber,
                productName,
                optionName,
                tourDate,
                travelerName,
                pax,
            },
        };
    } catch (error) {
        console.error('[MRT Parser] 파싱 중 오류:', error);
        return null;
    }
}
