import os from 'os';
import path from 'path';
import fs from 'fs';
import { supabaseServer } from '@/lib/supabaseServer';
import { sunsetPickupTimes } from '@/lib/sunsetSchedule';
import { pickupBaseName } from '@/constants/pickupLocations';

const BUCKET = 'vouchers';
const CACHE_ROOT = path.join(os.tmpdir(), 'oceanstar-vouchers');

/**
 * DB의 pickup_location 값 -> 바우처 파일 키.
 * 키는 한/영 공통이라 폴더(en/ko)만 갈아끼우면 된다.
 */
const LOCATION_KEYS: Record<string, string> = {
    'HM': 'HM',
    'H&M': 'HM',
    '녹색천막': 'GreenTent',
    '소화전': 'GreenTent',
    '알라모아나': 'Alamoana',
    '알모': 'Alamoana',
    '직접': 'Harbor',
    'DIRECT': 'Harbor',
    '카라이': 'KaLai',
    '리츠칼튼': 'Ritz',
    '르네상스': 'Renaissance',
    '프린스': 'Prince',
    '카할라': 'Kahala',
    'IHOP': 'IHOP',
    'HGI': 'HGI',
    'HIE': 'HIE',
    'HP': 'HP',
    'WR': 'WR',
};

/** 바우처 키 → pickup_locations.name. 선셋 시간표(DB)에서 장소를 찾을 때 쓴다. */
const PICKUP_NAME: Record<string, string> = {
    HM: 'HM', GreenTent: '녹색천막', Alamoana: '알라모아나', Harbor: '직접', KaLai: '카라이',
    Ritz: '리츠칼튼', Renaissance: '르네상스', Prince: '프린스', Kahala: '카할라',
    IHOP: 'IHOP', HGI: 'HGI', HIE: 'HIE', HP: 'HP', WR: 'WR',
};

/**
 * 바우처를 자동으로 붙이지 않는 장소 (2026-12-15 결정).
 * 카할라는 확정 시간표 기준 바우처가 없다 — Storage 에 Kahala_* 파일이 있어도 쓰지 않는다.
 * 메일은 "개별 안내 대상" 문구로 나가고 운영자가 따로 안내한다.
 */
const NO_AUTO_VOUCHER = new Set(['Kahala']);

type Session = '1' | '2' | '3';

/** "HM (3:05)" -> { key: 'HM', time: '305' } */
function parsePickup(pickupLocation: string): { key: string | null; time: string | null } {
    const raw = (pickupLocation || '').trim();

    // 선셋 예약은 픽업 시간이 괄호로 붙어 있다: "프린스 (3:15)", 오타로 "프린스 (3;15)"
    const t = raw.match(/\((\d{1,2})[;:](\d{2})\)/);
    const time = t ? `${Number(t[1])}${t[2]}` : null;

    const name = pickupBaseName(raw);
    let key = LOCATION_KEYS[name] ?? null;
    if (!key) {
        const hit = Object.keys(LOCATION_KEYS).find(k => name.startsWith(k));
        if (hit) key = LOCATION_KEYS[hit];
    }
    return { key, time };
}

function isSunsetOption(option: string | null | undefined): boolean {
    const o = option || '';
    return o.includes('3부') || o.includes('선셋') || /sunset/i.test(o);
}

function parseSession(option: string): Session {
    const o = option || '';
    if (isSunsetOption(o)) return '3';
    if (o.includes('2부') || o.includes('11:00')) return '2';
    return '1';
}

/**
 * 선셋 시간표(DB)에서 그 투어일·장소의 픽업 시각을 12시간제 "245" 로. 정하지 못하면 null.
 * 투어일 → sunset_schedule → 스케줄의 녹색천막 시각 + 장소 오프셋 (lib/sunsetSchedule, scripts/sunset_schedule.sql).
 * 스케줄 목록은 DB 에만 있다 — 215 같은 새 스케줄도 코드 수정 없이 따라간다.
 */
async function sunsetTimeFromTimetable(key: string, tourDate?: string): Promise<string | null> {
    const name = PICKUP_NAME[key];
    if (!name || !tourDate) return null;
    const hhmm = (await sunsetPickupTimes(tourDate.slice(0, 10)))?.[name];   // "14:45"
    if (!hhmm) return null;
    const [h, m] = hhmm.split(':');
    return `${Number(h) % 12 || 12}${m}`;
}

/**
 * 첨부할 파일명을 정한다. 붙일 수 없으면 null — 메일은 바우처 없이 "개별 안내" 문구로 나간다.
 * 선셋 픽업 시각 순위: ① 픽업 장소 괄호의 시각 "HM (2:35)"  ② 선셋 시간표(DB, 투어일 기준)  ③ 못 정하면 바우처 없음.
 * 정한 시각의 파일이 Storage 에 없을 때도 ③ 과 같다(getVoucherAttachment 가 null).
 */
export async function resolveVoucherFile(pickupLocation: string, option: string, tourDate?: string): Promise<string | null> {
    const { key, time } = parsePickup(pickupLocation);
    if (!key) {
        console.warn(`[voucher] 매핑되지 않은 픽업 장소: "${pickupLocation}"`);
        return null;
    }
    if (NO_AUTO_VOUCHER.has(key)) {
        console.info(`[voucher] 자동 바우처 제외 장소(개별 안내): "${pickupLocation}"`);
        return null;
    }

    const session = parseSession(option);
    if (session !== '3') return `${key}_${session}.pdf`;

    const sunset = time ?? await sunsetTimeFromTimetable(key, tourDate);
    if (!sunset) {
        console.warn(`[voucher] 선셋 픽업 시각을 정하지 못함: "${pickupLocation}" / "${option}" / ${tourDate}`);
        return null;
    }
    return `${key}_3_${sunset}.pdf`;
}

/**
 * 홈페이지 예약 화면엔 숨기는 관리자 전용 픽업 장소의 1·2부 시각.
 * HIE 는 이제 pickup_locations 에도 있다(웹사이트 노출은 WEBSITE_HIDDEN_PICKUPS 가 막는다). 이 표는 DB 를 못 읽을 때 대비용.
 */
export const ADMIN_ONLY_PICKUP: Record<string, { time_1: string; time_2: string }> = {
    HIE: { time_1: '07:40', time_2: '10:40' },
};

/**
 * 알림톡용 픽업 시각("오후 2:35"). 정하지 못하면 null.
 * 순위는 바우처와 같다: ① 픽업 장소 괄호의 시각 "HM (2:35)"
 *   ② 1·2부는 pickup_locations 고정 시각, 선셋은 선셋 시간표(DB, 투어일 기준)  ③ 없으면 null.
 * 프라이빗 등 시간표가 없는 옵션은 괄호에 적힌 시각만 쓴다.
 */
export async function pickupTime(pickupLocation: string, option: string, tourDate?: string): Promise<string | null> {
    const parsed = parsePickup(pickupLocation);
    let hhmm = parsed.time;
    const column = option?.includes('2부') ? 'time_2' : option?.includes('1부') ? 'time_1' : null;
    if (!hhmm && column) {
        const name = pickupBaseName(pickupLocation);
        const { data } = await supabaseServer.from('pickup_locations').select('time_1, time_2').eq('name', name).maybeSingle();
        const row = data ?? ADMIN_ONLY_PICKUP[name];
        hhmm = (row?.[column] as string | null)?.slice(0, 5).replace(':', '') ?? null;
    }
    if (!hhmm && isSunsetOption(option) && parsed.key) {
        hhmm = await sunsetTimeFromTimetable(parsed.key, tourDate);
    }
    if (!hhmm) return null;
    const h = Number(hhmm.slice(0, -2));
    const m = hhmm.slice(-2);
    // ponytail: 1~6시는 오후로 본다 — 새벽 픽업이 생기면 고칠 것
    const pm = h >= 12 || h <= 6;
    return `${pm ? '오후' : '오전'} ${h % 12 || 12}:${m}`;
}

/** Storage에서 받아 임시폴더에 캐시한다. 실패하면 null. */
async function downloadVoucher(lang: 'ko' | 'en', fileName: string): Promise<string | null> {
    const cached = path.join(CACHE_ROOT, lang, fileName);
    if (fs.existsSync(cached)) return cached;

    const { data, error } = await supabaseServer.storage
        .from(BUCKET)
        .download(`${lang}/${fileName}`);

    if (error || !data) {
        console.error(`[voucher] 다운로드 실패 ${lang}/${fileName}:`, error?.message);
        return null;
    }

    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, Buffer.from(await data.arrayBuffer()));
    return cached;
}

const SESSION_EN: Record<Session, string> = { '1': '1st', '2': '2nd', '3': '3rd' };

/** 파일명("HM_3_305.pdf")에서 세션을 읽는다. */
function sessionOf(fileName: string): Session {
    return (fileName.split('_')[1]?.replace('.pdf', '') as Session) ?? '1';
}

/**
 * 해당 언어의 바우처 첨부 하나를 만든다. 받아오지 못하면 null.
 * 바우처 누락이 예약 확정 메일 자체를 막아서는 안 된다.
 */
export async function getVoucherAttachment(lang: 'ko' | 'en', fileName: string) {
    const local = await downloadVoucher(lang, fileName);
    if (!local) return null;

    const key = fileName.split('_')[0];
    const session = sessionOf(fileName);
    const filename = lang === 'ko'
        ? `오션스타_바우처_${key}_${session}부.pdf`
        : `OceanStar_Voucher_${key}_${SESSION_EN[session]}.pdf`;

    return { filename, path: local };
}
