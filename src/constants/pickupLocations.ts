export const PICKUP_LOCATIONS = [
    "프린스",
    "IHOP",
    "카라이",
    "HM",
    "녹색천막",
    "WR",
    "HP",
    "HGI",
    "르네상스",
    "알라모아나",
    "리츠칼튼",
    "HIE",
    "카할라",
    "직접"
] as const;

export type PickupLocation = typeof PICKUP_LOCATIONS[number];

/**
 * pickup_locations 에는 있지만 자사 웹사이트(예약창·예약관리·맞춤결제)에는 내보내지 않는 장소.
 * 관리자 화면·OTA 자동배정·알림톡·바우처에서는 그대로 쓴다. /api/pickup 이 기본으로 거른다(?all=1 이면 포함).
 */
export const WEBSITE_HIDDEN_PICKUPS: readonly string[] = ["HIE"];

/**
 * 예약의 픽업 장소에서 괄호를 떼어 장소 코드만 남긴다. "HM (2:35)" → "HM", "WR(3:30)" → "WR".
 * 선셋 예약은 픽업 장소에 시각이 붙어 저장되므로(DB 트리거 reservations_sunset_pickup_time),
 * 장소 이름으로 비교·조회하는 곳은 반드시 이걸 거친다.
 */
export function pickupBaseName(location: string | null | undefined): string {
    return (location ?? "").replace(/\(.*?\)/g, "").trim();
}

export const PICKUP_MAPPINGS: Record<string, string> = {
    'HP': 'Hyatt Place',
    '녹색천막': 'A Green Tent (located behind the Hyatt Regency Hotel)',
    '소화전': 'A Green Tent (located behind the Hyatt Regency Hotel)', // 폐지: 옛 예약만 남아 있어 녹색천막으로 안내
    'WR': 'Waikiki Resort',
    'HGI': 'Hilton Garden Inn',
    'HM': 'H&M',
    'IHOP': 'IHOP',
    '카라이': "Ka La'i Waikiki Hotel",
    '프린스': 'Prince Hotel',
    '르네상스': 'Renaissance Hotel',
    '알라모아나': 'Ala Moana Hotel',
    '리츠칼튼': 'Ritz Carlton Hotel',
    'HIE': 'Holiday Inn Express',
    '카할라': 'The Kahala Hotel & Resort',
    '직접': '개별 이동 (항구 직접 도착)'
};

export const PICKUP_MAPPINGS_EN: Record<string, string> = {
    'HP': 'Hyatt Place',
    '녹색천막': 'A Green Tent (located behind the Hyatt Regency Hotel)',
    '소화전': 'A Green Tent (located behind the Hyatt Regency Hotel)', // 폐지: 옛 예약만 남아 있어 녹색천막으로 안내
    'WR': 'Waikiki Resort',
    'HGI': 'Hilton Garden Inn',
    'HM': 'H&M',
    'IHOP': 'IHOP',
    '카라이': "Ka La'i Waikiki Hotel",
    '프린스': 'Prince Hotel',
    '르네상스': 'Renaissance Hotel',
    '알라모아나': 'Ala Moana Hotel',
    '리츠칼튼': 'Ritz Carlton Hotel',
    'HIE': 'Holiday Inn Express',
    '카할라': 'The Kahala Hotel & Resort',
    '직접': 'Self Arrival'
};

export function getPickupDisplayName(name: string): string {
    return PICKUP_MAPPINGS[name] || name;
}

export function getPickupDisplayNameByLang(name: string, lang: 'ko' | 'en'): string {
    if (lang === 'en') {
        return PICKUP_MAPPINGS_EN[name] || PICKUP_MAPPINGS[name] || name;
    }
    return PICKUP_MAPPINGS[name] || name;
}
