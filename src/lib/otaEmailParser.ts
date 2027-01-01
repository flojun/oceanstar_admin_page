/**
 * Klook / GetYourGuide / Viator / 여기어때 / 트리플(NOL 투어) / 줌줌투어 / WAUG 파트너 메일 파서.
 *
 * 메일 HTML을 한 번 평문으로 눕힌 뒤 "라벨 → 값"으로 뽑는다.
 * 라벨과 값이 같은 줄에 있든(평문·여기어때) 다른 테이블 셀에 있든(클룩) 동작한다.
 *
 * 신규/취소 판정은 **제목 우선**. 클룩은 취소 메일 본문이 신규와 완전히 동일해서
 * 본문으로는 구분이 불가능하다.
 */

export type OtaPlatform = 'klook' | 'gyg' | 'viator' | 'yeogi' | 'triple' | 'zoomzoom' | 'waug';
export type OtaEmailKind = 'new' | 'cancel' | 'partial_cancel' | 'update';

export interface OtaBooking {
    kind: OtaEmailKind;
    platform: OtaPlatform;
    source: string;          // reservations.source 에 그대로 들어갈 값
    orderId: string;
    name: string;
    tourDate: string;        // YYYY-MM-DD
    option: string;          // 1부 | 2부 | 3부 | ''
    pax: string;             // "2명"
    adultCount: number;
    childCount: number;
    pickupLocation: string;
    contact: string;
    bookerEmail: string;
    note: string;
}

/** DB source 컬럼 실측값에 맞춘다 (클록=기존 표기 그대로) */
export const OTA_SOURCE: Record<OtaPlatform, string> = {
    klook: '클록',
    gyg: 'G',
    viator: 'Viator',
    yeogi: '여기어때',
    triple: 'T',
    zoomzoom: 'Z',
    waug: 'W',
};

/**
 * 사람에게 보여 줄 플랫폼 이름. DB 의 source 값(`OTA_SOURCE`)은 표에서 좁게 쓰려고
 * 줄여 놓은 코드라 'G' 처럼 알림에 실으면 어디서 온 예약인지 알 수 없다.
 */
export const OTA_LABEL: Record<OtaPlatform, string> = {
    klook: '클룩',
    gyg: 'GetYourGuide',
    viator: 'Viator',
    yeogi: '여기어때',
    triple: '트리플',
    zoomzoom: '줌줌투어',
    waug: 'WAUG',
};

/**
 * 손님이 OTA 메신저로 보낸 **메시지 알림**인가.
 *
 * 제목에 'booking' 이 들어 있어 예약 메일 검색에 같이 딸려오지만 예약 데이터가 없어
 * 파싱할 수 없다. 받은편지함에서 사람이 읽고 답하는 메일이라, 못 읽었다고 디스코드까지
 * 울리면 정작 놓치면 안 되는 알림이 그 사이에 묻힌다.
 *
 *   "URGENT (pickup plans): Terry Frandsen has messaged you about booking GYG…"
 *   "ACTION NEEDED (booking changes): You have a message about a booking"
 *   "Conversation with Peter N about Viator booking BR-…"
 */
/**
 * 플랫폼 쪽에서 **확정 처리를 해달라고 조르는** 메일인가.
 *
 * 클룩은 예약을 받아 두고 파트너가 확정 처리를 안 하면 독촉 메일을 보내고,
 * 끝내 안 하면 예약이 취소될 수 있다. 본문에 예약 데이터가 없어 파서는 못 읽지만
 * **사람이 클룩 사이트에 들어가서 눌러야 하는 일**이라 따로 알린다.
 *   "필수 조치: 예약확정 요청 안내 (예약번호: YCP048073)"
 */
export function isConfirmRequestSubject(subject: string): boolean {
    return /필수\s*조치|예약확정\s*요청/.test(subject || '');
}

/**
 * 제목에 박혀 있는 예약번호. 본문을 못 읽는 메일에서도 어느 예약 이야기인지는 알 수 있다.
 *   "필수 조치: 예약확정 요청 안내 (예약번호: YCP048073)"   ← 클룩 독촉 메일
 *   "Amended Booking: Mon, Sep 28, 2026 (#BR-1450906377)"
 *   "577124 [와이키키 …] 취소 접수가 들어왔습니다."
 */
export function orderIdFromSubject(subject: string): string | undefined {
    return (subject || '').match(/BR-\d+|GYG[A-Z0-9]{6,}|[A-Z]{3}\d{6,}|^\d{6,}/)?.[0];
}

export function isCustomerMessageSubject(subject: string): boolean {
    return /message about a booking|messaged you about|conversation with|tripadvisor experiences booking/i
        .test(subject || '');
}

/** IMAP `from` 검색어. imapflow 의 from 은 값을 하나만 받아서 플랫폼별로 따로 검색한다. */
export const OTA_FROM: Record<OtaPlatform, string> = {
    klook: 'klook',
    gyg: 'getyourguide',
    viator: 'viator',
    yeogi: 'yeogi',
    triple: 'nol-universe',   // confirmation.triple@nol-universe.com (Gmail 라벨은 '야놀자')
    zoomzoom: 'zoomzoomtour',
    waug: 'waug.com',         // customer@waug.com
};

/**
 * 제목 필터. 마케팅·문의·정산 메일까지 다 긁어오면 파싱 실패만 쌓이므로 IMAP 단계에서 걸러낸다.
 * Gmail 의 IMAP SUBJECT 검색은 **단어 단위**라 "GYG" 로 "GYG7VKNBZW4M" 을 못 찾는다.
 * 그래서 GYG 는 실제 제목에 쓰이는 단어 두 개로 나눠 검색한다.
 *   Booking - S… / Urgent: New booking received / A booking has been canceled  → "Booking"
 *   GYG… was cancelled                                                        → "cancelled"
 */
export const OTA_SUBJECT: Record<OtaPlatform, string[]> = {
    klook: ['예약', '취소'],  // 예약내역 확정 / 예약 요청 / 확정된 예약 취소 / **부분 취소**(제목에 '예약' 없음)
    gyg: ['Booking', 'cancelled'],
    viator: ['Booking'],      // New Booking for… / Cancelled Booking:…
    yeogi: ['예약'],          // 예약이 확정되었어요
    // "827433 [한국어 가이드] … 예약이 접수되었습니다.(Booking Received)"
    // 같은 주소로 오는 로그인 인증번호·채팅 알림 메일은 제목에 둘 다 없어서 걸리지 않는다.
    triple: ['Booking', '예약'],
    // "[줌줌투어] 예약이 접수됐습니다! - 예약번호 614652"
    // "[줌줌투어] 예약번호: 609359 - 심 규식님의 예약 취소 및 환불을 완료하였습니다."
    // '예약' 으로 찾으면 후기("예약번호 : 610178의 새로운 여행 후기")·정보 업데이트 알림까지 딸려와
    // 못 읽었다는 알림만 쌓인다. 문의·메시지·필수 입력 항목 알림은 둘 다 안 걸린다.
    zoomzoom: ['접수', '취소'],
    // "[WAUG] New Booking Request (Order ID : 9181379)". 취소·변경 메일은 아직 받아 본 적이 없다.
    waug: ['Booking'],
};

// ============================================================
// 텍스트 유틸
// ============================================================

/** 범위를 벗어난 숫자 엔티티에 fromCodePoint 가 던지면 메일 한 통이 통째로 처리 실패한다. */
const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');

export function htmlToText(html: string): string {
    return html
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(td|th|tr|p|div|li|h[1-6]|table)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&middot;/gi, '·')
        // 트리플은 인원 줄의 ✕ 를 `&#x2715;` 로 보낸다.
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => codePoint(Number(d)))
        .replace(/[‎‏⁦-⁩]/g, '')   // Viator 가 섞어 보내는 방향 제어 문자
        .split('\n')
        .map((l) => l.replace(/\s+/g, ' ').trim())
        .join('\n');
}

/**
 * 라벨 뒤의 값을 뽑는다.
 * 1) 같은 줄에 값이 있으면 그걸 쓴다.
 * 2) 같은 줄이 비었거나 라벨이 다음 줄로 넘어간 형태(":"로 끝남)면 다음 비지 않은 줄을 쓴다.
 *    클룩의 "숙박하시는 호텔 주소를 적어주세요. ... 안내 드립니다.:" 처럼
 *    라벨 자체가 문장인 경우가 여기 해당한다.
 */
function field(text: string, label: string): string {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const idx = lines[i].indexOf(label);
        if (idx === -1) continue;

        const rest = lines[i].slice(idx + label.length);
        // 라벨 바로 뒤에 콜론이 오면 같은 줄이 값이다. 값이 콜론으로 끝나도 그대로 쓴다.
        //   Viator "Hotel Pickup: My hotel is not yet booked:" → 다음 줄로 넘어가면 안 된다.
        const labelled = /^\s*[:：]/.test(rest);

        let v = rest.replace(/^[\s:：]+/, '').trim();
        // 콜론 없이 문장이 이어지다 ":" 로 끝나면 라벨이 다음 줄로 넘어간 형태다.
        //   클룩 "숙박하시는 호텔 주소를 적어주세요. … 안내 드립니다.:"
        if (!labelled && /[:：]$/.test(v)) v = '';
        if (v) return v;

        for (let j = i + 1; j < lines.length; j++) {
            if (lines[j].trim()) return lines[j].trim();
        }
    }
    return '';
}

/**
 * 라벨 **다음 줄**의 값을 뽑는다. GYG 변경 메일 전용.
 * 라벨 줄에 `New` 배지가 붙어 오므로("Pickup location New") 그건 값으로 치지 않는다.
 */
/**
 * 줄 **머리**에 라벨이 있는 칸의 값. `field()` 는 라벨이 줄 어디에 있든 첫 줄을 잡는다.
 *
 * GYG 는 2026-10 무렵 상품 제목을 "Waikiki: Turtle Canyon Snorkel, 6 Activities & Free Pickup
 * [4HR w/PickUp] …" 로 바꿨다. 제목 줄에 "Pickup" 이 들어 있어서 `field(text, 'Pickup')` 이
 * 상품명을 픽업 주소로 읽었고, 그 문구를 지오코딩한 와이키키 중심 근처(HM 등)가 픽업으로 들어갔다.
 */
/**
 * 기타사항에 적을 언어는 이름만. "English (Live tour guide)" → "English".
 * 금액·주소 같은 것은 기타사항에 적지 않는다 (금액은 정산서, 주소는 픽업 칸).
 */
function languageOf(raw: string): string {
    return clean(raw).replace(/\s*[(\[].*$/, '').replace(/\s+-\s+.*$/, '').trim();
}

function labelledValue(text: string, label: string): string {
    const lines = text.split('\n');
    const head = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s*[:：]|\\s|$)`);
    const i = lines.findIndex((l) => head.test(l.trim()));
    if (i === -1) return '';

    const rest = lines[i].trim().slice(label.length).replace(/^[\s:：]+/, '').trim();
    if (rest) return rest;
    for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim()) return lines[j].trim();
    }
    return '';
}

function valueAfterLabel(text: string, label: string): string {
    const lines = text.split('\n');
    const i = lines.findIndex((l) => l.includes(label));
    if (i === -1) return '';

    const rest = lines[i].slice(lines[i].indexOf(label) + label.length)
        .replace(/^[\s:：]+/, '').replace(/^New\b/i, '').trim();
    if (rest) return rest;

    for (let j = i + 1; j < lines.length; j++) {
        const v = lines[j].trim();
        if (v && !/^New$/i.test(v)) return v;
    }
    return '';
}

const pad = (n: number | string) => String(n).padStart(2, '0');

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * 네 플랫폼 날짜 표기를 전부 YYYY-MM-DD 로.
 *   "2026-09-18" / "2026.10.03(토)" / "September 25, 2026" / "Tue, Sep 08, 2026"
 */
export function parseOtaDate(s: string): string {
    let m = s.match(/(\d{4})[-.](\d{1,2})[-.](\d{1,2})/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;

    m = s.match(/([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/);
    if (m) {
        const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
        if (mi >= 0) return `${m[3]}-${pad(mi + 1)}-${pad(m[2])}`;
    }

    // "23 Sep 2026" — 일이 먼저 오는 형식. Viator 변경 메일의 변경 내역 줄이 이렇게 온다.
    m = s.match(/(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})/);
    if (m) {
        const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
        if (mi >= 0) return `${m[3]}-${pad(mi + 1)}-${pad(m[1])}`;
    }
    return '';
}

/**
 * 시각 → 1부/2부/3부.
 *
 * 플랫폼마다 싣는 시각의 의미가 다르다.
 *   tour_settings 출항 시각 : 08:00 / 11:00 / 15:00
 *   픽업 시각(클룩·Viator)  : 07:30 / 10:30 / 15:30
 * 그래서 경계를 **10시와 14시**에 둔다. 출항 시각이 와도 픽업 시각이 와도 같은 부로 떨어진다.
 *   07:30·08:00 → 1부 / 10:30·11:00 → 2부 / 14:30·15:00·15:30 → 3부
 *
 * 여기어때는 옵션명이 "1부, 2부 ... / ... 크루즈 07:30" 처럼 그룹명 전체라
 * 앞의 "1부/2부" 를 믿으면 안 되고 맨 뒤 시각을 봐야 한다.
 */
export function optionFromTime(text: string): string {
    const m = text.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!m) {
        // 시각이 없으면 **적혀 있는 부**를 쓴다. 클룩 포토리뷰 상품은 시각 없이
        // 여행자 줄 끝 괄호에만 부가 온다: "5 x [📷 포토리뷰 특가] 성인(2부)".
        // 여러 부가 섞인 그룹명("1부, 2부 …")은 어느 쪽인지 알 수 없으니 쓰지 않는다.
        const parts = [...new Set(text.match(/[123]부/g) || [])];
        if (parts.length === 1) return parts[0];

        // 그것도 없으면 '선셋' 이 유일한 단서다. 클룩은 "요청 시간: NA" 로 시각을 비워 보내는
        // 예약이 있고, 그러면 옵션이 빈 채로 들어와 어느 배에 태울지 아무도 모른다.
        return /선셋|sunset/i.test(text) ? '3부' : '';
    }

    let h = Number(m[1]);
    const mer = m[3]?.toUpperCase();
    if (mer === 'PM' && h < 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;

    if (h < 10) return '1부';
    if (h < 14) return '2부';
    return '3부';
}

/**
 * 라벨 다음에 **줄을 바꿔 이어지는** "N x …" 인원 줄을 전부 모은다.
 *
 * GYG 는 인원 종류마다 `<br>` 로 줄을 나눠 보낸다. 순서도 메일마다 다르다.
 *   1 x Child (Age 3 - 7)
 *   2 x Adults (Age 8 - 99)
 *   1 x Infant (Age 0 - 2)
 * `field()` 는 첫 줄만 돌려주므로 그대로 쓰면 둘째 줄부터의 인원이 통째로 빠진다.
 */
function xFormLines(text: string, label: string): string {
    const lines = text.split('\n');
    const i = lines.findIndex((l) => l.includes(label));
    if (i === -1) return '';

    const found: string[] = [];
    const rest = lines[i].slice(lines[i].indexOf(label) + label.length).replace(/^[\s:：]+/, '').trim();
    if (rest) found.push(rest);
    for (let j = i + 1; j < lines.length; j++) {
        const v = lines[j].trim();
        if (!v) continue;
        if (!/^\d+\s*x\b/i.test(v)) break;
        found.push(v);
    }
    return found.join(', ');
}

/** "2 x 1부(...) 성인", "4 x Adults (Age 8-99)" 형태. total 은 성인/아동 구분이 없을 때를 위한 총원. */
function paxFromXForm(v: string): { adult: number; child: number; total: number } {
    let adult = 0;
    let child = 0;
    // 항목이 쉼표 없이 한 줄로 붙어 와도("1 x Child (Age 3 - 7) 2 x Adults …") 다음 "N x" 앞에서 끊는다.
    for (const m of v.matchAll(/(\d+)\s*x\s*(.*?)(?=[,;]|\s\d+\s*x\s|$)/gi)) {
        const n = Number(m[1]);
        // 영아도 자리를 차지하므로 아동으로 센다 (Viator 와 같은 기준).
        if (/아동|소아|영아|유아|child|youth|infant|kid/i.test(m[2])) child += n;
        else adult += n;
    }
    // 변경 메일은 "2" 처럼 총원만 온다. 성인/아동 구분이 없으니 성인으로 세지 않는다.
    if (adult + child === 0) {
        const total = Number(v.match(/\d+/)?.[0] || 0);
        return { adult: 0, child: 0, total };
    }
    return { adult, child, total: adult + child };
}

const paxLabel = (adult: number, child: number) => `${adult + child}명`;

/** "(Alternate Phone)AU+61 0478 174 157 Send the customer a message." → "+61 0478 174 157" */
function phoneOf(v: string): string {
    return v.match(/\+?\d[\d\s\-().]{5,}\d/)?.[0].trim() || '';
}

const clean = (v: string) => (v === '()' || v === '-' || v === 'NA' ? '' : v);

// ============================================================
// 플랫폼 판별 · 신규/취소 판별
// ============================================================

export function detectPlatform(from: string, subject: string): OtaPlatform | null {
    const s = `${from} ${subject}`.toLowerCase();
    if (s.includes('klook') || s.includes('클룩')) return 'klook';
    if (s.includes('getyourguide')) return 'gyg';
    if (s.includes('viator')) return 'viator';
    if (s.includes('yeogi') || s.includes('goodchoice') || s.includes('여기어때')) return 'yeogi';
    if (s.includes('nol-universe') || s.includes('triple')) return 'triple';
    if (s.includes('zoomzoomtour') || s.includes('줌줌투어')) return 'zoomzoom';
    if (s.includes('waug')) return 'waug';
    return null;
}

/**
 * 취소 메일인지. 판정은 제목 기준(본문의 "cancellation policy" 오탐 회피).
 * Viator 만 본문 "Booking Canceled" 를 보조로 본다.
 * 여기어때는 취소 메일 샘플이 없어서 이번 범위 밖 → null 을 돌려 파싱 실패시킨다.
 */
function detectKind(platform: OtaPlatform, subject: string, text: string): OtaEmailKind | null {
    switch (platform) {
        case 'klook':
            // "클룩 부분 취소" 는 제목에 '예약' 이 없다. 전체 취소보다 먼저 봐야 한다.
            if (/부분\s*취소/.test(subject)) return 'partial_cancel';
            return /Klook Canceled|예약\s*취소/i.test(subject) ? 'cancel' : 'new';
        case 'viator':
            // "Amended Booking: …" 은 기존 예약이 바뀐 것이다. 신규로 오인하면 조용히 버려진다.
            if (/Amended Booking/i.test(subject) || /has been amended/i.test(text)) return 'update';
            // 제목이 "Cancelled Booking" 과 "Canceled Booking" 두 철자로 온다.
            return /Cancell?ed Booking/i.test(subject) || /Booking Cancell?ed/i.test(text) ? 'cancel' : 'new';
        case 'gyg':
            // "Booking detail change: - S… - GYG…" 는 기존 예약의 픽업/인원/날짜가 바뀐 것이다.
            // 신규로 오인하면 가짜 예약이 하나 더 생긴다.
            if (/detail change/i.test(subject)) return 'update';
            // "GYG… was cancelled" 와 "A booking has been canceled - S… - GYG…" 두 가지로 온다.
            return /was cancelled|has been canceled/i.test(subject) ? 'cancel' : 'new';
        case 'yeogi':
            // 취소 메일 포맷 미확인. "확정" 메일만 처리하고 나머지는 안읽음으로 남긴다.
            return /확정/.test(subject) ? 'new' : null;
        case 'triple':
            // **취소를 먼저 본다.** 취소 메일 제목도 "취소 접수가 들어왔습니다" 라서
            // '접수' 만 보면 취소가 신규 예약으로 들어온다(실제로 유령 예약이 하나 생겼다).
            if (/취소|Cancellation/i.test(subject)) return 'cancel';
            return /접수|Booking Received/i.test(subject) ? 'new' : null;
        case 'zoomzoom':
            if (/취소/.test(subject)) return 'cancel';
            return /접수/.test(subject) ? 'new' : null;
        case 'waug':
            // 신규 요청 메일만 확인했다. 그 밖의 'Booking' 메일은 null → 사람에게 한 번 알린다.
            return /New Booking Request/i.test(subject) ? 'new' : null;
    }
}

// ============================================================
// 플랫폼별 파서
// ============================================================

type ParsedFields = Omit<OtaBooking, 'kind' | 'platform' | 'source'>;

function parseKlook(text: string): ParsedFields | null {
    // 실제 예약번호는 TAH479224 / BER991379 처럼 영문 3 + 숫자 6 이다.
    const orderId = field(text, '예약 확인 ID') || text.match(/\b[A-Z]{3}\d{6}\b/)?.[0] || '';
    const tourDate = parseOtaDate(field(text, '요청 날짜'));
    if (!orderId || !tourDate) return null;

    // 2026-12 말부터 칸 이름이 '영문 성/이름' → '국문 성/이름' 으로 바뀌었다 (값은 영문일 때도, 한글일 때도 있다).
    // 대표 예약자명은 "()" 로 비어 와서 성/이름을 못 읽으면 이름이 없어 메일 전체를 못 읽는다.
    const first = clean(field(text, '영문 이름') || field(text, '국문 이름'));
    const last = clean(field(text, '영문 성') || field(text, '국문 성'));
    const hangul = /^[가-힣\s]+$/.test(`${last}${first}`);
    // 성/이름에 같은 값을 적어 보내는 손님이 있다. "조용진 조용진" 이 되지 않게 한 번 거른다.
    // 한글은 성+이름 붙여서("김철수"), 영문은 이름 성("GILDONG HONG").
    const name = (first && first === last ? first
        : hangul ? `${last}${first}`
            : [first, last].filter(Boolean).join(' '))
        || clean(field(text, '대표 예약자명')).replace(/^\(\s*\)$/, '');

    // 부분 취소 메일에는 '여행자' 가 없고 '취소된 수량' / '남은 수량' 으로 온다.
    // 이때 인원·옵션은 **남은 수량** 기준이어야 한다.
    const cancelledQty = clean(field(text, '취소된 수량'));
    const travelers = xFormLines(text, '여행자') || clean(field(text, '남은 수량'));
    const { adult, child } = paxFromXForm(travelers);

    // 줄 머리가 '카카오톡' 인 칸만 본다. 그냥 찾으면 호텔 질문 문장
    // "… 픽업 장소를 카카오톡으로 안내 드립니다.: 힐튼 하와이안 빌리지" 가 먼저 걸려 호텔이 카톡 ID 로 들어간다.
    const kakao = clean(labelledValue(text, '카카오톡'));
    const pkg = clean(field(text, '패키지'));

    return {
        orderId,
        name,
        tourDate,
        // 여행자 줄에 시각이 없으면("2 x 성인") 패키지명에서 찾는다("선셋 크루즈 + …").
        option: optionFromTime(travelers) || optionFromTime(pkg),
        pax: paxLabel(adult, child),
        adultCount: adult,
        childCount: child,
        pickupLocation: clean(field(text, '숙박하시는 호텔 주소')),
        // 연락처 칸에 카톡 ID 와 전화번호를 같이: "카톡 : abcd / 연락처 : +82-010…".
        // 알림톡은 '연락처 :' 뒤 번호로 보낸다 (alimtalk.ts toSolapiPhone).
        contact: klookContact(kakao, phoneOf(field(text, '전화번호')) || phoneOf(field(text, '대표 예약자 핸드폰 번호'))),
        bookerEmail: clean(field(text, '대표 예약자 이메일 주소')),
        // 패키지는 부(option)로, 주소는 픽업 칸으로, 카톡은 연락처 칸으로 들어가니 기타사항에는 적지 않는다.
        note: [cancelledQty && `취소수량: ${cancelledQty}`]
            .filter(Boolean).join(' / '),
    };
}

function klookContact(kakao: string, phone: string): string {
    if (!kakao) return phone;
    return phone ? `카톡 : ${kakao} / 연락처 : ${phone}` : `카톡 : ${kakao}`;
}

function parseGyg(text: string): ParsedFields | null {
    const orderId = field(text, 'Reference number') || text.match(/GYG[A-Z0-9]{6,}/)?.[0] || '';
    if (!orderId) return null;

    // 신규·취소 메일 모두 "Date:" 로 투어 일시가 온다.
    const dateLine = field(text, 'Date');
    const tourDate = parseOtaDate(dateLine);
    if (!tourDate) return null;

    const participants = xFormLines(text, 'Number of participants');
    const { adult, child } = paxFromXForm(participants);

    const lang = languageOf(field(text, 'Tour language'));
    const reason = clean(field(text, 'Cancellation reason'));

    // 신규 메일은 이름·이메일·전화·언어가 공백 없이 한 줄로 붙어서 온다.
    //   "Goldie Shao customer-xxxx@reply.getyourguide.comPhone: +8618939095177Language: English"
    const blob = field(text, 'Main customer');
    const [head, phoneTail = ''] = blob.split(/Phone:/);
    const emailAt = head.match(/[\w.+-]+@[\w.-]+/);
    const emailPart = emailAt?.[0] ?? '';
    const namePart = emailAt ? head.slice(0, emailAt.index) : head;

    return {
        orderId,
        // 'Customer' 는 "Customer hasn't specified a pickup location…" 같은 안내 문장에도 걸린다.
        // 라벨 형태("Customer: 이름")일 때만 쓴다.
        name: clean(namePart.trim()) || (text.match(/^Customer:\s*(.+)$/m)?.[1]?.trim() ?? ''),
        tourDate,
        option: optionFromTime(dateLine),
        pax: paxLabel(adult, child),
        adultCount: adult,
        childCount: child,
        // "…, Honolulu, HI 96815, USA Open in Google Maps" 에서 링크 문구를 떼어 낸다.
        // "Open in Google Maps" 링크 문구를 떼어 낸다.
        pickupLocation: clean(labelledValue(text, 'Pickup')).replace(/\s*Open in Google Maps\s*$/i, '').trim(),
        contact: phoneOf(phoneTail) || phoneOf(field(text, 'Phone')),
        bookerEmail: emailPart.trim() || text.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0] || '',
        note: [lang && `언어: ${lang}`, reason && `취소사유: ${reason}`]
            .filter(Boolean).join(' / '),
    };
}

/**
 * Viator "Amended Booking" → 기존 예약의 날짜/픽업이 바뀐 것.
 *
 * **바뀐 날짜는 변경 내역 줄에만 있다.** 제목도 상세 블록의 "Travel Date" 도 **옛 날짜 그대로** 온다.
 *   Travel date changed from 22 Sep 2026 to 23 Sep 2026.
 * 그래서 상세 블록만 믿으면 "바뀐 게 없다" 로 읽혀 변경이 통째로 사라진다.
 *
 * 이름 라벨도 신규 메일과 대소문자가 다르다 ("Lead traveler name" vs "Lead Traveler Name").
 * 인원·옵션은 변경 메일에 없으므로 공란으로 두고 기존 값을 덮어쓰지 않는다.
 */
function parseViatorUpdate(text: string): ParsedFields | null {
    const orderId = text.match(/BR-\d+/)?.[0] || '';                 // "Booking Reference: #BR-…" 의 # 포함 대응
    const changedTo = text.match(/Travel date changed from .*? to ([^.]+)/i)?.[1];
    const tourDate = parseOtaDate(changedTo || field(text, 'Travel Date'));
    if (!orderId || !tourDate) return null;

    // 배(부)가 바뀌는 변경도 온다.
    //   "Tour grade changed from Private Turtle Snorkeling Tour (TG2) to … 10:30 (TG1~10:30)."
    // 상세 블록에는 Tour Grade 가 아예 없어서 이 줄이 유일한 단서다.
    const gradeTo = text.match(/Tour grade changed from .*? to ([^.]+)/i)?.[1] || '';

    return {
        orderId,
        name: clean(field(text, 'Lead traveler name')) || clean(field(text, 'Lead Traveler Name')),
        tourDate,
        option: optionFromTime(gradeTo),   // 시각이 없으면 '' → 기존 옵션을 덮어쓰지 않는다
        pax: '',                           // 변경 메일에 인원은 없다
        adultCount: 0,
        childCount: 0,
        pickupLocation: clean(field(text, 'Hotel Pickup')),
        contact: phoneOf(field(text, 'Phone')),
        bookerEmail: '',
        note: '',
    };
}

/**
 * GYG "Booking detail change" — 기존 예약의 픽업/인원/날짜가 바뀐 메일.
 *
 * 바뀐 항목의 라벨 뒤에 `New` 배지가 붙고, **새 값이 먼저, 취소선 친 옛 값이 그 다음** 줄에 온다.
 *   Pickup location New
 *   The Buffet At Hyatt, 2424 Kalākaua Ave, …      ← 새 값
 *   (coordinates: 21.2763612, -157.8250235)
 *   Open in Google MapsCustomer hasn't specified…  ← 옛 값(취소선)
 * 그래서 라벨 다음의 첫 줄만 본다.
 */
function parseGygUpdate(text: string): ParsedFields | null {
    const orderId = field(text, 'Booking reference') || text.match(/GYG[A-Z0-9]{6,}/)?.[0] || '';
    const dateLine = valueAfterLabel(text, 'Date');
    const tourDate = parseOtaDate(dateLine);
    if (!orderId || !tourDate) return null;

    const pickup = valueAfterLabel(text, 'Pickup location')
        .replace(/\(coordinates:[^)]*\)/i, '')
        .replace(/Open in Google Maps.*$/i, '')
        .trim();

    const total = Number(valueAfterLabel(text, 'Number of participants').match(/\d+/)?.[0] || 0);
    const lang = languageOf(valueAfterLabel(text, 'Language'));

    return {
        orderId,
        name: '',                       // 변경 메일에는 고객명이 없다. 기존 행의 이름을 유지한다.
        tourDate,
        option: optionFromTime(dateLine),
        pax: total ? `${total}명` : '',
        adultCount: 0,                  // 총원만 오고 성인/아동 구분이 없다 (§ 호출부에서 덮어쓰지 않는다)
        childCount: 0,
        pickupLocation: pickup,
        contact: '',
        bookerEmail: '',
        note: lang ? `언어: ${lang}` : '',
    };
}

function parseViator(text: string): ParsedFields | null {
    const orderId = text.match(/BR-\d+/)?.[0] || '';
    const tourDate = parseOtaDate(field(text, 'Travel Date'));
    if (!orderId || !tourDate) return null;

    // "2 Adults, 1 Child" / "2 Adults, 2 Children". 구분마다 따로 더한다.
    // 첫 매치만 보면 "1 Child, 1 Infant" 의 영아가 빠지고, Youth·Senior 는 아예 안 세어진다.
    const travelers = field(text, 'Travelers');
    let adult = 0;
    let child = 0;
    for (const m of travelers.matchAll(/(\d+)\s*([A-Za-z]+)/g)) {
        if (/child|youth|infant|kid/i.test(m[2])) child += Number(m[1]);
        else adult += Number(m[1]);      // Adult, Senior …
    }

    // 신규는 "Tour Grade", 취소는 "Tour Option" 으로 온다.
    // 셋 중 하나에만 시각이 붙어 오는 경우가 있어서 (`TG1` vs `TG1~10:30`) 전부 이어 붙인다.
    // 세 줄 다 시각이 없는 예약도 실제로 있다 → option 은 공란으로 두고 운영자가 채운다.
    const grade = [field(text, 'Tour Grade Code'), field(text, 'Tour Grade'), field(text, 'Tour Option')]
        .filter(Boolean).join(' ');

    const lang = languageOf(field(text, 'Tour Language'));

    return {
        orderId,
        name: clean(field(text, 'Lead Traveler Name')),
        tourDate,
        option: optionFromTime(grade),
        pax: paxLabel(adult, child),
        adultCount: adult,
        childCount: child,
        pickupLocation: clean(field(text, 'Hotel Pickup')),
        // "(Alternate Phone)AU+61 0478 174 157 Send the customer a message." 에서 번호만.
        contact: phoneOf(field(text, 'Phone')),
        bookerEmail: '',
        note: lang ? `언어: ${lang}` : '',
    };
}

/**
 * 여기어때 옵션명 → 부.
 *   "1부, 2부 … / … 크루즈 07:30"            그룹명 전체가 오는 옛 형식. 앞의 "N부" 는 믿지 말고 시각을 본다.
 *   "1부 오전 거북이 스노클링"                시각이 없다. 적힌 "N부" 하나가 답이다.
 *   "3부 거북이 스노클링+선셋&와인 크루즈"
 */
function yeogiOption(option: string): string {
    if (/\d{1,2}:\d{2}/.test(option)) return optionFromTime(option);
    const parts = [...new Set(option.match(/[1-3]부/g) || [])];
    if (parts.length === 1) return parts[0];
    return /선셋|sunset/i.test(option) ? '3부' : '';
}

function parseYeogi(text: string): ParsedFields | null {
    // 예약번호 필드가 따로 없다. 예약확인 URL 끝 토큰이 예약번호.
    const url = text.match(/https?:\/\/\S*reservation\/detail\/([A-Za-z0-9]+)/);
    const orderId = url?.[1] || '';
    const tourDate = parseOtaDate(field(text, '이용일'));
    if (!orderId || !tourDate) return null;

    const total = field(text, '총 인원');
    const adult = Number(total.match(/성인\s*[x×]\s*(\d+)/i)?.[1] || 0);
    const child = Number(total.match(/(?:아동|소아)\s*[x×]\s*(\d+)/i)?.[1] || 0);
    const headcount = Number(total.match(/(\d+)\s*명/)?.[1] || 0);

    const product = clean(field(text, '상품'));
    // `field(text, '옵션')` 을 쓰면 안 된다. 상품명 끝에 "(옵션:선셋)" 이 붙어 오는 리스팅이 있어서
    // 상품 줄이 먼저 걸리고, 실제로는 1부인 예약이 선셋(3부)으로 들어간다.
    //   ・상품: [통합후기15,000개·…]하와이 거북이스노클링+5종해양+라면 (옵션:선셋)
    //   ・옵션: 1부 오전 거북이 스노클링
    //   ・추가 옵션: -
    // 그래서 줄 머리가 "옵션:" 인 줄만 본다 ('추가 옵션' 도 제외된다).
    const option = clean(text.match(/^[・·•\-\s]*옵션\s*[:：]\s*(.+)$/m)?.[1]?.trim() || '');

    return {
        orderId,
        // 여기어때 메일에는 고객명·연락처·픽업이 아예 없다. 운영자가 링크 열어 채운다.
        name: '(여기어때 확인필요)',
        tourDate,
        option: yeogiOption(option),
        pax: `${adult + child || headcount}명`,
        adultCount: adult,
        childCount: child,
        pickupLocation: '',
        contact: '',
        bookerEmail: '',
        note: [product && `상품: ${product}`, option && `옵션: ${option}`, url && `확인: ${url[0]}`]
            .filter(Boolean).join(' / '),
    };
}

/**
 * 트리플(NOL 투어 파트너센터) "예약 접수" 메일.
 *
 * 한국어 블록 다음에 같은 내용의 영어 블록이 한 번 더 온다. 인원 줄("성인 ✕ 2")은
 * 영어 블록에서도 한국어 그대로라, 한국어 블록 안에서만 세야 두 배로 세지 않는다.
 *   파트너 예약번호 823393 / 예약확인번호 PROD:3d9a08
 *   예약아이템 정보 15000+리뷰, … - 2부 트립(10:30-2:30)   ← 선셋은 "로맨틱 선셋 …" 에 시각 없음
 *   성인가 ✕ 2   (상품마다 '성인' / '성인가')
 *   이용예정일 2026-10-29
 *   이용시각 10:30                                         ← 선셋 상품에는 이 줄이 없다
 * 고객명·연락처·픽업은 메일에 없다. 운영자가 파트너센터에서 보고 채운다.
 */
function parseTriple(text: string, kind: OtaEmailKind): ParsedFields | null {
    const orderId = field(text, '파트너 예약번호');
    const tourDate = parseOtaDate(field(text, '이용예정일'));
    if (!/^\d+$/.test(orderId) || !tourDate) return null;

    const item = clean(field(text, '예약아이템 정보'));
    const channelId = clean(field(text, '예약확인번호'));

    const start = text.indexOf('예약아이템 정보');
    const end = text.indexOf('이용예정일', start);
    const block = start >= 0 && end > start ? text.slice(start, end) : '';

    let adult = 0;
    let child = 0;
    for (const m of block.matchAll(/([가-힣A-Za-z]+)\s*[✕×]\s*(\d+)/g)) {
        const n = Number(m[2]);
        if (/아동|소아|유아|영아|어린이|키즈|child|infant|kid/i.test(m[1])) child += n;
        else adult += n;
    }
    if (adult + child === 0) return null;

    return {
        orderId,
        // 취소 메일에서는 이름을 비워 둔다. 자리표시자 이름으로 2순위 매칭(출처+이름+투어일)이
        // 돌면 같은 날 다른 트리플 예약을 엉뚱하게 취소시킬 수 있다.
        name: kind === 'cancel' ? '' : '(트리플 확인필요)',
        tourDate,
        // 이용시각이 있으면 그걸로, 없으면 아이템명("2부 트립(10:30-…)" / "로맨틱 선셋 …")으로.
        option: optionFromTime(field(text, '이용시각')) || optionFromTime(item),
        pax: paxLabel(adult, child),
        adultCount: adult,
        childCount: child,
        pickupLocation: '',
        contact: '',
        bookerEmail: '',
        note: [
            item && `상품: ${item}`,
            channelId && `예약확인번호: ${channelId}`,
            `확인: https://tour.triple.partners/booking-management/${orderId}`,
        ].filter(Boolean).join(' / '),
    };
}

/**
 * 줌줌투어. 이름·날짜·인원만 쓴다(부는 운영자가 채운다).
 *
 * 접수 메일 — 라벨과 값이 각자 div 로 줄이 나뉘어 온다.
 *   "Sunjung Lee 님으로부터 새로운 예약이 접수됐습니다."
 *   예약 번호 614652 / 여행일 2026-10-24 / 인원 2
 * 취소 메일 — 본문에는 예약번호와 상품명뿐이다. 이름은 **제목에만** 있고 여행일·인원은 없다.
 *   "[줌줌투어] 예약번호: 609359 - 심 규식님의 예약 취소 및 환불을 완료하였습니다."
 */
function parseZoomzoom(text: string, subject: string, kind: OtaEmailKind): ParsedFields | null {
    if (kind === 'cancel') {
        const orderId = subject.match(/예약번호\s*:?\s*(\d+)/)?.[1] || field(text, '예약 번호').match(/\d+/)?.[0] || '';
        if (!orderId) return null;
        return {
            orderId,
            name: subject.match(/-\s*(.+?)\s*님의 예약 취소/)?.[1]?.trim() || '',
            tourDate: '',
            option: '',
            pax: '',
            adultCount: 0,
            childCount: 0,
            pickupLocation: '',
            contact: '',
            bookerEmail: '',
            note: '',
        };
    }

    const orderId = field(text, '예약 번호').match(/\d+/)?.[0] || subject.match(/예약번호\s*:?\s*(\d+)/)?.[1] || '';
    const tourDate = parseOtaDate(field(text, '여행일'));
    const total = Number(field(text, '인원').match(/\d+/)?.[0] || 0);
    if (!orderId || !tourDate || !total) return null;

    return {
        orderId,
        name: text.match(/^(.+?)\s*님으로부터 새로운 예약/m)?.[1]?.trim() || '',
        tourDate,
        option: '',
        pax: `${total}명`,
        adultCount: 0,      // 총원만 오고 성인/아동 구분이 없다
        childCount: 0,
        pickupLocation: '',
        contact: '',
        bookerEmail: '',
        note: '',
    };
}

/**
 * WAUG. 줄마다 "라벨(한글 설명) : 값" 이다.
 *   Order ID : 9181379
 *   Product Option :
 *   [❤️ 최저가] 와이키키 해양 액티비티 투어 Adult (만 8세 이상)*2 ([❤️ 최저가] … 성인 (만 8세 이상)*2) 07:30-11:30
 *   Visit Date : 2026-11-28 / Visit Time : 07:30-11:30        ← 07:30 1부 · 10:30 2부 · 15:30 선셋
 *   Full legal name as per passport(여권상 영문명) : CHO SEONG HOON
 *   Messenger ID(메신저 ID) : dcc70
 * 옵션 줄은 영문 뒤 괄호 안에 한글로 **같은 인원을 한 번 더** 적는다. 영문 쪽만 센다.
 * 성인과 어린이는 **줄을 나눠** 온다(실제 메일 9306471: Adult*7 / Child*3). 첫 줄만 읽으면 어린이가 빠진다.
 * 수기 입력은 이름을 한글로, 연락처에 메신저 ID 를 적어 왔다. 그 모양을 그대로 따른다.
 */
function waugValue(text: string, label: string, from = 0): string {
    const head = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.slice(from).match(new RegExp(`^${head}[^:\n]*:[ \t]*(.*)$`, 'm'))?.[1]?.trim() || '';
}

/** "Product Option" 부터 "Visit Date" 앞까지의 옵션 줄 전부. */
function waugOptionLines(text: string): string[] {
    const lines = text.split('\n').map((l) => l.trim());
    const start = lines.findIndex((l) => l.startsWith('Product Option'));
    if (start === -1) return [];
    const len = lines.slice(start + 1).findIndex((l) => /^(Visit Date|Visit Time|\[)(\s*[:(]|Customer Detail|Reservation Detail)/.test(l));
    const body = lines.slice(start + 1, len === -1 ? start + 2 : start + 1 + len);
    return [lines[start].replace(/^Product Option[^:]*:?\s*/, ''), ...body].filter(Boolean);
}

function parseWaug(text: string): ParsedFields | null {
    const orderId = waugValue(text, 'Order ID').match(/\d+/)?.[0] || '';
    const tourDate = parseOtaDate(waugValue(text, 'Visit Date'));
    if (!orderId || !tourDate) return null;

    const optionLines = waugOptionLines(text);
    const optionLine = optionLines.join(' ');
    const english = optionLines.map((l) => l.split(' ([')[0]).join(', ');
    let adult = 0;
    let child = 0;
    for (const m of english.matchAll(/(Adult|Child|Youth|Infant|Kid|Senior)[^*]*\*\s*(\d+)/gi)) {
        if (/adult|senior/i.test(m[1])) adult += Number(m[2]);
        else child += Number(m[2]);
    }
    if (adult + child === 0) {
        for (const m of optionLine.matchAll(/(성인|아동|어린이|소아|유아|영아)[^*]*\*\s*(\d+)/g)) {
            if (m[1] === '성인') adult += Number(m[2]);
            else child += Number(m[2]);
        }
    }
    if (adult + child === 0) return null;

    // 대표자 영문명이 첫 번째 탑승자와 같으면 그 사람의 국문명을 쓴다.
    const englishName = waugValue(text, 'Full legal name as per passport');
    const user1 = text.indexOf('User Info 1');
    const user1English = user1 >= 0 ? waugValue(text, 'Full legal name as per passport', user1) : '';
    const user1Korean = user1 >= 0 ? waugValue(text, 'Full legal name(국문명)', user1) : '';
    const same = (a: string, b: string) => a.replace(/\s/g, '').toUpperCase() === b.replace(/\s/g, '').toUpperCase();
    const name = user1Korean && same(englishName, user1English) ? user1Korean : englishName;

    const messengerApp = waugValue(text, 'Preferred messaging app');
    const messengerId = waugValue(text, 'Messenger ID');
    const mobile = waugValue(text, 'Mobile No.');
    const hotel = waugValue(text, 'Please enter the name of your hotel');
    const address = waugValue(text, 'Hotel or resort address');

    return {
        orderId,
        name,
        tourDate,
        option: optionFromTime(waugValue(text, 'Visit Time')) || optionFromTime(optionLine),
        pax: paxLabel(adult, child),
        adultCount: adult,
        childCount: child,
        // 주소가 있으면 주소가, 없으면 호텔명이 가장 가까운 픽업 장소를 찾기에 낫다.
        pickupLocation: address || hotel,
        contact: messengerId || mobile,
        bookerEmail: waugValue(text, 'Email address'),
        note: [
            name !== englishName && englishName && `영문명: ${englishName}`,
            messengerId && `${messengerApp || '메신저'}: ${messengerId}`,
            mobile && `휴대폰: ${mobile}`,
            address && hotel && `호텔: ${hotel}`,
            english && `옵션: ${english}`,
        ].filter(Boolean).join(' / '),
    };
}

// ============================================================
// 진입점
// ============================================================

/**
 * @returns 파싱 결과. null 이면 **호출부에서 메일을 읽음 처리하지 말 것**
 *          (다음 cron 에서 재시도되고, 안읽음으로 남아 사람 눈에 띈다)
 */
export function parseOtaEmail(html: string, subject: string, from: string): OtaBooking | null {
    const platform = detectPlatform(from, subject);
    if (!platform) return null;

    const text = htmlToText(html);
    const kind = detectKind(platform, subject, text);
    if (!kind) return null;

    const parsed =
        platform === 'klook' ? parseKlook(text)
            : platform === 'gyg' ? (kind === 'update' ? parseGygUpdate(text) : parseGyg(text))
                : platform === 'viator' ? (kind === 'update' ? parseViatorUpdate(text) : parseViator(text))
                    : platform === 'yeogi' ? parseYeogi(text)
                        : platform === 'triple' ? parseTriple(text, kind)
                            : platform === 'waug' ? parseWaug(text)
                                : parseZoomzoom(text, subject, kind);

    if (!parsed) return null;

    // 취소·변경은 예약번호만 있으면 된다. 신규는 이름까지 필요.
    if (kind === 'new' && !parsed.name) return null;

    // 인원(pax)은 총원만 적으므로 아동이 몇 명인지는 기타사항 맨 앞에 "(아1)" 로 남긴다.
    // 정산 매처(settlement/matcher.ts extractChildCount)가 기타사항에서 처음 나오는 이 표기를 읽는다.
    if (parsed.childCount > 0) {
        parsed.note = [`(아${parsed.childCount})`, parsed.note].filter(Boolean).join(' ');
    }

    return { kind, platform, source: OTA_SOURCE[platform], ...parsed };
}
