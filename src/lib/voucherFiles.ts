import os from 'os';
import path from 'path';
import fs from 'fs';
import { supabaseServer } from '@/lib/supabaseServer';
import { getHawaiiDateStr } from '@/lib/timeUtils';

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

/**
 * 선셋은 계절에 따라 출항 시각이 바뀌고, 장소마다 픽업 시각이 다르다.
 * 아래 표는 업로드된 파일명에서 그대로 뽑은 것이라 파일과 항상 일치한다.
 * 바깥 키는 선셋 세트(= 출항 시각), 안쪽 값은 그 장소의 픽업 시각.
 */
type SunsetSet = '130' | '230' | '300' | '330';
const SUNSET_PICKUP: Record<string, Record<SunsetSet, string>> = {
    Alamoana: { '130': '145', '230': '245', '300': '315', '330': '345' },
    GreenTent: { '130': '130', '230': '230', '300': '300', '330': '330' },
    HGI: { '130': '130', '230': '230', '300': '300', '330': '330' },
    HIE: { '130': '140', '230': '240', '300': '310', '330': '340' },
    HM: { '130': '135', '230': '235', '300': '305', '330': '335' },
    HP: { '130': '120', '230': '220', '300': '250', '330': '320' },
    Harbor: { '130': '150', '230': '250', '300': '320', '330': '350' },
    IHOP: { '130': '140', '230': '240', '300': '310', '330': '340' },
    KaLai: { '130': '140', '230': '240', '300': '310', '330': '340' },
    Kahala: { '130': '110', '230': '210', '300': '240', '330': '310' },
    Prince: { '130': '145', '230': '245', '300': '315', '330': '345' },
    Renaissance: { '130': '145', '230': '245', '300': '315', '330': '345' },
    Ritz: { '130': '140', '230': '240', '300': '310', '330': '340' },
    WR: { '130': '130', '230': '230', '300': '300', '330': '330' },
};

/** tour_settings.start_time("15:00") -> 선셋 세트("300") */
const START_TIME_TO_SET: Record<string, SunsetSet> = {
    '13:30': '130',
    '14:30': '230',
    '15:00': '300',
    '15:30': '330',
};

/**
 * DB 를 못 읽을 때 대비용. 운항 일정의 기준은 DB sunset_schedule(dbSunsetSet)이다.
 * 투어일 기준으로 선셋 세트를 고정하는 기간. tour_settings 의 출항 시각보다 우선한다.
 * 날짜는 하와이 투어일('YYYY-MM-DD'), 양 끝 포함.
 */
const SUNSET_SEASONS: { from: string; to: string; set: SunsetSet }[] = [
    { from: '2026-10-13', to: '2026-12-31', set: '230' },
];

function seasonalSunsetSet(tourDate?: string): SunsetSet | null {
    if (!tourDate) return null;
    const d = tourDate.slice(0, 10);
    return SUNSET_SEASONS.find(s => s.from <= d && d <= s.to)?.set ?? null;
}

type Session = '1' | '2' | '3';

/** "HM (3:05)" -> { key: 'HM', time: '305' } */
function parsePickup(pickupLocation: string): { key: string | null; time: string | null } {
    const raw = (pickupLocation || '').trim();

    // 선셋 예약은 픽업 시간이 괄호로 붙어 오기도 한다: "프린스 (3;15)"
    const t = raw.match(/\((\d{1,2})[;:](\d{2})\)/);
    const time = t ? `${t[1]}${t[2]}` : null;

    const name = raw.replace(/\(.*?\)/g, '').trim();
    let key = LOCATION_KEYS[name] ?? null;
    if (!key) {
        const hit = Object.keys(LOCATION_KEYS).find(k => name.startsWith(k));
        if (hit) key = LOCATION_KEYS[hit];
    }
    return { key, time };
}

function parseSession(option: string): Session {
    const o = option || '';
    if (o.includes('3부') || o.includes('선셋') || /sunset/i.test(o)) return '3';
    if (o.includes('2부') || o.includes('11:00')) return '2';
    return '1';
}

/** 투어일(없으면 오늘, 하와이)의 선셋 스케줄. DB 운항 일정(sunset_schedule)이 기준이다. 못 읽으면 null. */
async function dbSunsetSet(tourDate?: string): Promise<string | null> {
    const d = tourDate?.slice(0, 10) || getHawaiiDateStr();
    const { data, error } = await supabaseServer.rpc('sunset_schedule_for', { d });
    if (error) {
        console.error('[voucher] 선셋 운항 일정을 읽지 못했습니다:', error.message);
        return null;
    }
    return (data as string | null) ?? null;
}

/** DB 를 못 읽을 때만: tour_settings 의 출항 시각으로 선셋 세트를 짐작한다. */
async function currentSunsetSet(): Promise<SunsetSet | null> {
    const { data, error } = await supabaseServer
        .from('tour_settings')
        .select('start_time')
        .eq('tour_id', 'sunset')
        .single();

    if (error || !data?.start_time) {
        console.error('[voucher] 선셋 출항 시각을 읽지 못했습니다:', error?.message);
        return null;
    }
    const set = START_TIME_TO_SET[String(data.start_time).slice(0, 5)];
    if (!set) {
        console.error(`[voucher] 선셋 세트가 없는 출항 시각: ${data.start_time}`);
        return null;
    }
    return set;
}

/** 첨부할 파일명을 정한다. 붙일 수 없으면 null. */
export async function resolveVoucherFile(pickupLocation: string, option: string, tourDate?: string): Promise<string | null> {
    const { key, time } = parsePickup(pickupLocation);
    if (!key) {
        console.warn(`[voucher] 매핑되지 않은 픽업 장소: "${pickupLocation}"`);
        return null;
    }

    const session = parseSession(option);
    if (session !== '3') return `${key}_${session}.pdf`;

    // 괄호에 적힌 시간이 가장 정확하다. 없으면 투어일의 시즌 세트, 그다음 현재 선셋 세트로 표에서 찾는다.
    if (time) return `${key}_3_${time}.pdf`;

    const set = await dbSunsetSet(tourDate) ?? seasonalSunsetSet(tourDate) ?? await currentSunsetSet();
    // DB 에 새 스케줄(예: 215)이 생겨도 그 시각의 바우처 파일이 없으면 여기서 null → 붙이지 않는다
    const fallback = set ? SUNSET_PICKUP[key]?.[set as SunsetSet] : null;
    if (!fallback) {
        console.warn(`[voucher] 선셋 픽업 시각을 정하지 못함: "${pickupLocation}" / "${option}"`);
        return null;
    }
    return `${key}_3_${fallback}.pdf`;
}

/**
 * 예전에 pickup_locations 에 없던 장소의 1·2부 시각.
 * HIE 는 이제 pickup_locations 에도 있다. 이 표는 DB 를 못 읽을 때 대비용.
 */
export const ADMIN_ONLY_PICKUP: Record<string, { time_1: string; time_2: string }> = {
    HIE: { time_1: '07:40', time_2: '10:40' },
};

/**
 * 알림톡용 픽업 시각("오후 2:35"). 정하지 못하면 null.
 * 픽업 장소 괄호에 적힌 시간("HM (2:35)", "HM(2:35)")이 우선, 없으면 1·2부만 pickup_locations 고정 시간표.
 * 선셋·프라이빗 등은 운영자가 괄호에 적어 둔 시간만 믿는다 — 추측한 시간을 손님에게 보내지 않는다.
 */
export async function pickupTime(pickupLocation: string, option: string): Promise<string | null> {
    let hhmm = parsePickup(pickupLocation).time;
    const column = option?.includes('2부') ? 'time_2' : option?.includes('1부') ? 'time_1' : null;
    if (!hhmm && column) {
        const name = (pickupLocation || '').replace(/\(.*?\)/g, '').trim();
        const { data } = await supabaseServer.from('pickup_locations').select('time_1, time_2').eq('name', name).maybeSingle();
        const row = data ?? ADMIN_ONLY_PICKUP[name];
        hhmm = (row?.[column] as string | null)?.slice(0, 5).replace(':', '') ?? null;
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
