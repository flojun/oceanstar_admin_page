/**
 * 날짜·옵션 Block (마감 / 모객부족 / 기타) — 명단보기의 부별 "총 N명" 줄에서 그날 그 옵션을 닫는다.
 *
 * - 웹사이트·여행사 예약: blocked_dates 에 (date, tour_id) 를 넣으면 바로 막힌다.
 * - 마이리얼트립 등 OTA: platform_blocks 에 pending 요청을 쌓고, 맥 크롬의 Claude 가 파트너센터에서 닫는다.
 *   새 플랫폼(클룩 등)은 BLOCK_PLATFORMS 에 추가하면 같은 버튼으로 함께 요청된다.
 */

/** Block 사유. 명단보기에서 고르고 blocked_dates.reason 에 그대로 들어간다. */
export const BLOCK_REASONS = ['마감', '모객부족', '기타'] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

/** Block 버튼이 붙는 옵션. 명단 그룹 이름(1부/2부/3부) → tour_settings.tour_id */
export const BLOCKABLE_TOURS: Record<string, string> = {
    '1부': 'morning1',
    '2부': 'morning2',
    '3부': 'sunset',
};

/** 브라우저로 닫아야 하는 플랫폼. 클룩이 준비되면 'klook' 을 추가한다. */
export const BLOCK_PLATFORMS = ['mrt'] as const;
export type BlockPlatform = (typeof BLOCK_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<string, string> = {
    mrt: '마이리얼트립',
    klook: '클룩',
};

export type PlatformBlockStatus = 'pending' | 'done' | 'failed' | 'skipped';

export interface SessionBlockState {
    tourId: string;
    blocked: boolean;              // blocked_dates 에 행이 있다 = 웹사이트는 막혀 있다
    reason: string | null;
    platforms: { platform: string; action: 'block' | 'unblock'; status: PlatformBlockStatus; note: string | null }[];
}
