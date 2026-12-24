"use server";

import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { ReservationInsert, ReservationUpdate } from "@/types/reservation";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { getDynamicReceiptDateStr } from '@/lib/serverTimeUtils';
import { sendDiscordUrgentAlert } from '@/lib/discordWebhook';
import { isUrgentTourDate } from '@/lib/reservationUrgency';
import { isAgencyCancelOpen, AGENCY_CANCEL_DAYS_BEFORE, agencyDayRuleError } from '@/lib/timeUtils';
import { stripRescheduleMarkers, withAppliedDateMarker, readRescheduleChange } from '@/lib/rescheduleNote';
import { ADMIN_ONLY_PICKUP } from '@/lib/voucherFiles';

const JWT_SECRET = process.env.JWT_SECRET;

// Helper to get supabase client on demand instead of at build time
const getSupabase = () => {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
    const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim();
    return createClient(supabaseUrl, supabaseKey);
};

export async function loginAgency(login_id: string, password_input: string) {
    try {
        if (!JWT_SECRET) throw new Error("JWT_SECRET 환경변수가 설정되지 않았습니다.");
        const supabase = getSupabase();
        const { data: agency, error } = await supabase
            .from("agencies")
            .select("id, password, name")
            .eq("login_id", login_id)
            .single();

        if (error || !agency) {
            return { success: false, error: "존재하지 않는 아이디입니다." };
        }

        // Use bcrypt for secure password comparison
        const isMatch = await bcrypt.compare(password_input, agency.password);
        if (!isMatch) {
            return { success: false, error: "비밀번호가 일치하지 않습니다." };
        }

        const c = await cookies();

        // Create JWT payload
        const token = jwt.sign(
            { id: agency.id, name: agency.name },
            JWT_SECRET,
            { expiresIn: "7d" }
        );

        c.set("agency_session", token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            maxAge: 60 * 60 * 24 * 7, // 1 week
            path: "/",
        });

        // Also store agency name in a separate plain cookie for UI (optional, but convenient)
        c.set("agency_name", agency.name, {
            path: "/",
            maxAge: 60 * 60 * 24 * 7,
        });

        return { success: true };
    } catch (err: any) {
        console.error(err);
        return { success: false, error: "로그인 처리 중 오류 발생" };
    }
}

export async function logoutAgency() {
    const c = await cookies();
    c.delete("agency_session");
    c.delete("agency_name");
    return { success: true };
}

export async function getAgencySession() {
    const c = await cookies();
    const token = c.get("agency_session")?.value;

    if (!token) return { id: undefined, name: undefined };
    if (!JWT_SECRET) return { id: undefined, name: undefined };

    try {
        const decoded = jwt.verify(token, JWT_SECRET) as { id: string; name: string };
        return { id: decoded.id, name: decoded.name };
    } catch (err) {
        // Token is invalid or expired
        return { id: undefined, name: undefined };
    }
}

/**
 * ── 선셋 표기 규칙 (2026-11-30 결정) ─────────────────────────────────────
 * 여행사 예약 창(AgencyReservationForm)에는 "선셋" 이라고 보여주지만,
 * DB reservations.option 에는 관리자·OTA 예약과 같은 "3부" 로 저장한다.
 * 관리자 명단·배차·정산 등은 "3부" 를 기준으로 묶기 때문이다.
 * 그래서 여행사 액션(등록·수정)은 저장 전에 반드시 toDbOption() 을 거친다.
 * 이 규칙 전에 "선셋" 으로 저장된 3건은 같은 날 "3부" 로 바꿨다.
 * ──────────────────────────────────────────────────────────────────────
 */
function toDbOption<T extends string | null | undefined>(option: T): T {
    return (option === "선셋" ? "3부" : option) as T;
}

// 옵션명 → tour_id. "선셋" 은 위 규칙대로 저장 전에 "3부" 로 바뀌지만, 혹시 남은
// "선셋" 행이 있어도 같은 배로 세도록 정원·가용 계산에서는 함께 묶어 둔다.
const OPTION_TO_TOUR_ID: Record<string, string> = {
    '1부': 'morning1',
    '2부': 'morning2',
    '3부': 'sunset',
    '선셋': 'sunset',
    '프라이빗': 'private',
};

/** 같은 배(tour_id)에 해당하는 모든 옵션 표기. 모르는 옵션이면 자기 자신만 */
function optionsForSameTour(option: string): string[] {
    const tourId = OPTION_TO_TOUR_ID[option];
    if (!tourId) return [option];
    return Object.keys(OPTION_TO_TOUR_ID).filter(o => OPTION_TO_TOUR_ID[o] === tourId);
}

// tour_settings 가 비어 있을 때만 쓰는 값 (예전 하드코딩 기준)
const FALLBACK_CAPACITY: Record<string, number> = { morning1: 35, morning2: 35, sunset: 25, private: 35 };

/**
 * ── 여행사 전용 정원 (2026-11-30 결정) ──────────────────────────────────
 * 여행사 사이트에서만 쓰는 정원. tour_settings(고객 웹사이트·관리자 기준)보다
 * 우선한다. 선셋은 배 전체(모든 출처 예약 합계)가 24명이 되면 여행사 사이트에서
 * 마감으로 보고 더 받지 않는다. 고객 웹사이트의 선셋 정원(tour_settings)은 그대로다.
 * ──────────────────────────────────────────────────────────────────────
 */
const AGENCY_CAPACITY_OVERRIDE: Record<string, number> = { sunset: 24 };

/** tour_id → 여행사 사이트 정원. 여행사 전용 정원 > tour_settings.max_capacity > FALLBACK_CAPACITY */
async function getCapacities(supabase: ReturnType<typeof getSupabase>): Promise<Record<string, number>> {
    const caps: Record<string, number> = { ...FALLBACK_CAPACITY };
    const { data } = await supabase.from('tour_settings').select('tour_id, max_capacity');
    for (const row of data || []) {
        if (row.tour_id && row.max_capacity) caps[row.tour_id] = row.max_capacity;
    }
    return { ...caps, ...AGENCY_CAPACITY_OVERRIDE };
}

/**
 * 가용상태 배지. 기준 정원은 저장 때 막는 정원과 같은 tour_settings.max_capacity.
 *   10명 이하 출발 미정 · 남은 자리 4석 이하(선셋 3석 이하) 마감 임박 · 정원이 차면 마감 · 나머지 예약 가능
 * (예전 하드코딩 35/24명 기준의 '마감 임박' 폭을 그대로 옮겼다)
 */
function availabilityStatus(pax: number, capacity: number, isSunset: boolean): string {
    const margin = isSunset ? 3 : 4;
    if (pax <= 10) return "출발 미정";
    if (pax >= capacity) return "마감";
    if (capacity - pax <= margin) return "마감 임박";
    return "예약 가능";
}

// Helper: Check if adding additionalPax to a specific date/option exceeds the max capacity.
async function checkCapacity(tourDate: string, option: string, additionalPax: number, excludeId?: string): Promise<string | null> {
    if (!tourDate || !option) return null;

    const supabase = getSupabase();

    // 동적 max_capacity 조회 (선셋은 "선셋"·"3부" 모두 sunset 정원)
    const tourId = OPTION_TO_TOUR_ID[option];
    const caps = await getCapacities(supabase);
    const limit = (tourId && caps[tourId]) || 35;

    let query = supabase
        .from("reservations")
        .select("pax")
        .eq("tour_date", tourDate)
        .in("option", optionsForSameTour(option))
        .not("status", "in", '("취소","취소요청")');

    if (excludeId) {
        query = query.neq("id", excludeId);
    }

    const { data, error } = await query;
    if (error) {
        console.error("Capacity check error:", error);
        return "예약 상태를 확인할 수 없습니다.";
    }

    let currentPax = 0;
    if (data) {
        for (const row of data) {
            if (row.pax) {
                const match = row.pax.match(/\d+/);
                if (match) currentPax += parseInt(match[0], 10);
            }
        }
    }

    if (currentPax + additionalPax > limit) {
        return `선택하신 날짜와 시간은 인원이 마감되어 예약할 수 없습니다. (현재 잔여: ${Math.max(0, limit - currentPax)}명)`;
    }

    return null;
}

/** 관리자 '날짜 차단'(blocked_dates)에 걸리면 안내 문구, 아니면 null. 전체 휴무('all') 또는 이 부의 마감 */
async function checkBlocked(tourDate: string, option: string): Promise<string | null> {
    if (!tourDate || !option) return null;
    const tourId = OPTION_TO_TOUR_ID[option];
    const { data, error } = await getSupabase()
        .from("blocked_dates")
        .select("tour_id")
        .eq("date", tourDate)
        .in("tour_id", tourId ? ["all", tourId] : ["all"]);
    if (error) {
        console.error("Blocked date check error:", error);
        return "예약 상태를 확인할 수 없습니다.";
    }
    return data?.length ? "선택하신 날짜와 시간은 마감되어 예약할 수 없습니다." : null;
}

/** 이 날 관리자가 막은 옵션(1부·2부·3부·프라이빗). 예약 창이 고르기 전에 '마감' 으로 보여준다. 저장 때는 checkBlocked 가 다시 본다 */
export async function getAgencyBlockedOptions(tourDate: string): Promise<string[]> {
    const session = await getAgencySession();
    if (!session.id || !tourDate) return [];
    const { data } = await getSupabase().from("blocked_dates").select("tour_id").eq("date", tourDate);
    const ids = (data || []).map((b) => b.tour_id);
    return ["1부", "2부", "3부", "프라이빗"].filter((o) => ids.includes("all") || ids.includes(OPTION_TO_TOUR_ID[o]));
}

// Fields an agency partner may set on a reservation. Everything else on the
// row (status, settlement_*, is_admin_checked, expected_refund, vehicle_*,
// agency_id, source, order_id, ...) is admin-owned or server-owned and must
// never be taken from partner-supplied input.
const AGENCY_EDITABLE_FIELDS = [
    "name",
    "tour_date",
    "pax",
    "option",
    "pickup_location",
    "contact",
    "note",
] as const;

function pickAgencyEditable(input: Record<string, unknown>) {
    const out: Record<string, unknown> = {};
    for (const f of AGENCY_EDITABLE_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(input, f)) out[f] = input[f];
    }
    return out;
}

export async function createAgencyReservation(input: ReservationInsert) {
    const session = await getAgencySession();
    if (!session.id) return { success: false, error: "Unauthorized" };

    // 창에서 고른 "선셋" 은 DB 에 "3부" 로 저장한다 (toDbOption 설명 참고)
    const reservation: ReservationInsert = { ...input, option: toDbOption(input.option) };

    try {
        // Validation: Capacity Check
        let newPaxNum = 0;
        const paxStr = reservation.pax || "0";
        const m = paxStr.match(/\d+/);
        if (m) newPaxNum = parseInt(m[0], 10);

        // 일요일 불가, 선셋은 월~목만 (agencyDayRuleError 설명 참고)
        const dayError = agencyDayRuleError(reservation.tour_date, reservation.option);
        if (dayError) return { success: false, error: dayError };

        const blockError = await checkBlocked(reservation.tour_date, reservation.option);
        if (blockError) return { success: false, error: blockError };

        const capError = await checkCapacity(reservation.tour_date, reservation.option, newPaxNum);
        if (capError) return { success: false, error: capError };

        const supabase = getSupabase();
        // 타미스 예약만 관리자가 픽업 시간 등을 확인한 뒤 '예약확정' 으로 바꾼다.
        // 다른 여행사는 예전처럼 바로 '예약확정' (2026-12-09 결정)
        const status = session.name?.includes("타미스") ? "안내필요" : "예약확정";
        // 1. Insert reservation
        const { data, error } = await supabase
            .from("reservations")
            .insert({
                ...pickAgencyEditable(reservation),
                // Server-owned: a partner must not be able to spoof these.
                agency_id: session.id,
                source: session.name,
                status,
                receipt_date: await getDynamicReceiptDateStr(),   // UTC 날짜를 쓰면 하와이 오후부터 하루 당겨진다
                is_reconfirmed: false,
                is_admin_checked: false, // Force it to show in Admin Notification Center
            })
            .select()
            .single();

        if (error) throw error;

        // 2. Insert notification for Admin
        await supabase.from("agency_notifications").insert({
            agency_id: session.id,
            reservation_id: data.id,
            action: "CREATED",
            message: `${session.name}에서 새로운 예약(${reservation.name})을 추가했습니다.`,
        });

        // 당일·내일 긴급 알림. DB 웹훅은 '예약확정' 일 때만 울리므로 '안내필요' 로 넣은 지금 직접 보내고
        // urgent_alert_sent 를 세워 나중에 확정할 때 다시 울리지 않게 한다 (stripeBooking 과 같은 방식).
        if (status === "안내필요" && isUrgentTourDate(data.tour_date)) {
            const sent = await sendDiscordUrgentAlert({
                title: "🚨 [안내필요] 여행사 긴급 예약! (당일/전날)",
                customerName: data.name || "미확인",
                tourDate: data.tour_date,
                option: data.option || "미확인",
                pax: data.pax || "",
                source: `여행사 (${session.name || "알수없음"})`,
                pickupLocation: data.pickup_location || undefined,
            }).catch(() => false);
            if (sent) await supabase.from("reservations").update({ urgent_alert_sent: true }).eq("id", data.id);
            else console.error(`[Agency] ⚠️ Discord 알림 실패 — 긴급 예약 ${data.name} ${data.tour_date}`);
        }

        return { success: true, data };
    } catch (err: any) {
        console.error(err);
        return { success: false, error: err.message };
    }
}

/**
 * ── 여행사 예약 수정 = 변경요청 (2026-11-30 결정) ───────────────────────────
 * 여행사가 수정하면 내용은 바로 저장하되 상태를 '변경요청' 으로 바꾼다.
 *  - 바뀌기 전 날짜·픽업은 note 의 [변경반영] 표식에 남긴다(OTA 변경과 같은 표식).
 *    관리자 변경요청 화면이 이 표식으로 "옛 값 ➜ 새 값" 을 보여주고, [승인 완료] 가
 *    표식을 지우고 '예약확정' 으로 닫는다. 여행사 화면은 같은 행의 상태를 그대로 읽으므로
 *    승인되면 여행사 쪽도 '예약확정' 으로 보인다.
 *  - 승인 전에 여러 번 고치면 처음(마지막 확정) 값을 표식에 그대로 둔다.
 *  - 무엇이 바뀌었는지는 Discord 알림과 관리자 종 알림 메시지에 적는다.
 *  - 아무것도 안 바뀌었으면 상태도 건드리지 않는다.
 * ──────────────────────────────────────────────────────────────────────
 */
const AGENCY_CHANGE_LABELS: [keyof ReservationUpdate, string][] = [
    ["name", "예약자명"],
    ["tour_date", "투어 날짜"],
    ["option", "옵션"],
    ["pax", "인원"],
    ["pickup_location", "픽업"],
    ["contact", "담당자·연락처"],
];

export async function updateAgencyReservation(id: string, input: ReservationUpdate) {
    const session = await getAgencySession();
    if (!session.id) return { success: false, error: "Unauthorized" };

    // 창에서 고른 "선셋" 은 DB 에 "3부" 로 저장한다 (toDbOption 설명 참고)
    const updates: ReservationUpdate = input.option === undefined
        ? input
        : { ...input, option: toDbOption(input.option) };

    try {
        const supabase = getSupabase();

        const { data: existing, error: existErr } = await supabase
            .from("reservations")
            .select("id, status, name, tour_date, option, pax, pickup_location, contact, note")
            .eq("id", id)
            .eq("agency_id", session.id) // Partners may only touch their own bookings
            .maybeSingle();

        if (existErr) throw existErr;
        if (!existing) return { success: false, error: "예약을 찾을 수 없습니다." };
        if (existing.status === "취소" || existing.status === "취소요청") {
            return { success: false, error: "취소 또는 취소요청 상태인 예약은 수정할 수 없습니다." };
        }

        // 여행사가 보내온 메모에 섞여 들어온 표식은 떼고 비교·저장한다.
        const oldNote = stripRescheduleMarkers(existing.note);
        const newNote = updates.note === undefined ? oldNote : stripRescheduleMarkers(updates.note);

        const changes: string[] = [];
        for (const [field, label] of AGENCY_CHANGE_LABELS) {
            const next = updates[field];
            if (next === undefined) continue;
            const prev = (existing as Record<string, unknown>)[field];
            if ((prev ?? "") !== (next ?? "")) changes.push(`${label} ${prev || "-"} → ${next || "-"}`);
        }
        // 메모 앞의 인원 표기 "(성2, 아1)" 은 인원 칸이 따로 잡으니 메모 비교에선 뺀다
        // (표기가 없던 옛 예약에 창이 표기를 붙여도 '메모 수정' 으로 잡히지 않게).
        const memoOnly = (n: string) => n.replace(/^\(성\d+(?:,\s*아\d+)?(?:,\s*유\d+)?\)\s*/, "").trim();
        if (memoOnly(newNote) !== memoOnly(oldNote)) changes.push("메모 수정");

        if (changes.length === 0) {
            return { success: true, data: existing, unchanged: true };
        }

        // Validation: Check capacity if date, option, or pax changed
        const newTourDate = updates.tour_date || existing.tour_date;
        const newOption = updates.option || existing.option;
        const dateChanged = !!updates.tour_date && updates.tour_date !== existing.tour_date;
        const optionChanged = !!updates.option && updates.option !== existing.option;
        const paxChanged = !!updates.pax && updates.pax !== existing.pax;
        // 날짜·부를 바꿀 때만 요일 규칙을 본다 (옛 일요일 예약의 이름·픽업 수정은 막지 않는다)
        if (dateChanged || optionChanged) {
            const dayError = agencyDayRuleError(newTourDate, newOption);
            if (dayError) return { success: false, error: dayError };
            const blockError = await checkBlocked(newTourDate, newOption);
            if (blockError) return { success: false, error: blockError };
        }
        if (dateChanged || optionChanged || paxChanged) {
            let newPaxNum = 0;
            const m = (updates.pax || existing.pax || "0").match(/\d+/);
            if (m) newPaxNum = parseInt(m[0], 10);

            const capError = await checkCapacity(newTourDate, newOption, newPaxNum, id);
            if (capError) return { success: false, error: capError };
        }

        // 승인 전에 또 고친 경우엔 처음 확정 값을 그대로 이어 간다.
        const prior = readRescheduleChange(existing.note, existing.tour_date, existing.pickup_location);
        const fromDate = prior.applied ? prior.fromDate : existing.tour_date;
        const fromPickup = prior.applied ? prior.fromPickup : existing.pickup_location;
        const fromOther = {
            option: prior.fromOther.option ?? existing.option,
            pax: prior.fromOther.pax ?? existing.pax,
            name: prior.fromOther.name ?? existing.name,
            contact: prior.fromOther.contact ?? existing.contact,
        };

        const { data, error } = await supabase
            .from("reservations")
            .update({
                ...pickAgencyEditable(updates),
                note: withAppliedDateMarker(newNote, fromDate || "", fromPickup || "", fromOther),
                status: "변경요청",
                is_admin_checked: false, // Uncheck it so Admin reviews the modification
            })
            .eq("id", id)
            .eq("agency_id", session.id)
            .select()
            .single();

        if (error) throw error;

        const summary = changes.join(" / ");
        await supabase.from("agency_notifications").insert({
            agency_id: session.id,
            reservation_id: id,
            action: "UPDATED",
            message: `${session.name}에서 예약(${data.name || existing.name || "알수없음"})을 변경했습니다: ${summary}`,
        });

        // 알림이 실패해도 변경 자체는 이미 DB 에 반영됐으므로 실패로 돌려주지 않는다.
        const sent = await sendDiscordUrgentAlert({
            title: "🔄 [변경요청] 여행사 예약 변경",
            customerName: data.name || existing.name,
            tourDate: data.tour_date,
            option: data.option,
            pax: data.pax || undefined,
            source: `여행사 (${session.name || "알수없음"})`,
            pickupLocation: data.pickup_location || undefined,
            detail: `${summary} (${existing.status} → 변경요청)`,
        });
        if (!sent) console.error(`[Agency] ⚠️ Discord 알림 실패 — 변경요청 ${data.name} ${data.tour_date}`);

        return { success: true, data };
    } catch (err: any) {
        console.error(err);
        return { success: false, error: err.message };
    }
}

export async function cancelAgencyReservation(id: string, reserverName: string) {
    const session = await getAgencySession();
    if (!session.id) return { success: false, error: "Unauthorized" };

    try {
        const supabase = getSupabase();

        // 이전 상태를 알아야 알림에 "예약확정 → 취소요청" 처럼 남길 수 있다.
        const { data: before, error: fetchError } = await supabase
            .from("reservations")
            .select("status, tour_date")
            .eq("id", id)
            .eq("agency_id", session.id) // Partners may only cancel their own bookings
            .maybeSingle();

        if (fetchError) throw fetchError;
        if (!before) return { success: false, error: "예약을 찾을 수 없습니다." };
        // 이미 접수·마감된 건을 다시 요청하면 알림이 중복으로 울린다.
        if (before.status === "취소" || before.status === "취소요청") {
            return { success: false, error: "이미 취소 또는 취소요청 상태인 예약입니다." };
        }
        // 화면에서 버튼을 숨겨도 오래 열어둔 창이나 직접 호출은 막아야 한다.
        if (!isAgencyCancelOpen(before.tour_date)) {
            return {
                success: false,
                // 화면의 '취소 불가' 안내(LATE_CANCEL_NOTICE)와 같은 말로 맞춘다.
                error: `투어일 ${AGENCY_CANCEL_DAYS_BEFORE}일 전이 지나 사이트에서는 취소요청을 할 수 없습니다. 카톡으로 취소요청 부탁드립니다.`,
            };
        }

        // 마이리얼트립·OTA 메일 취소와 같은 필드를 채워 환불 화면과 알림센터에 똑같이 뜨게 한다.
        const { data, error } = await supabase
            .from("reservations")
            .update({
                status: "취소요청",
                cancel_requested_at: new Date().toISOString(),
                is_admin_checked: false,
            })
            .eq("id", id)
            .eq("agency_id", session.id)
            .select()
            .single();

        if (error) throw error;

        await supabase.from("agency_notifications").insert({
            agency_id: session.id,
            reservation_id: id,
            action: "CANCELLED",
            message: `${session.name}에서 예약(${reserverName})의 취소를 요청했습니다.`,
        });

        // 알림이 실패해도 취소요청 자체는 이미 DB에 반영됐으므로 실패로 돌려주지 않는다.
        const sent = await sendDiscordUrgentAlert({
            title: "❌ [취소요청] 여행사 취소 요청",
            customerName: data.name || reserverName,
            tourDate: data.tour_date,
            option: data.option,
            pax: data.pax || undefined,
            source: `여행사 (${session.name || "알수없음"})`,
            pickupLocation: data.pickup_location || undefined,
            detail: `${before.status || "상태없음"} → 취소요청 (여행사 요청)`,
        });
        if (!sent) console.error(`[Agency] ⚠️ Discord 알림 실패 — 취소요청 ${data.name} ${data.tour_date}`);

        return { success: true, data };
    } catch (err: any) {
        console.error(err);
        return { success: false, error: err.message };
    }
}

/**
 * 여행사 창·명단에 붙여 보여줄 픽업 시각. 장소명 → { "1부": "7:35", "2부": "10:35" }.
 * 출처는 관리자 알림톡과 같은 pickup_locations 표(+ 폐지된 HIE, 옛 예약용).
 * 선셋·프라이빗은 시즌·운영자 판단으로 바뀌어 아직 보여주지 않는다(2026-11-30 보류).
 */
export async function getAgencyPickupTimes(): Promise<Record<string, Record<string, string>>> {
    const session = await getAgencySession();
    if (!session.id) return {};

    const fmt = (t?: string | null) => {
        if (!t) return null;
        const [h, m] = t.slice(0, 5).split(":");
        return `${Number(h)}:${m}`;   // "07:35:00" → "7:35"
    };
    const out: Record<string, Record<string, string>> = {};
    const put = (name: string, t1?: string | null, t2?: string | null) => {
        const row: Record<string, string> = {};
        const a = fmt(t1), b = fmt(t2);
        if (a) row["1부"] = a;
        if (b) row["2부"] = b;
        if (Object.keys(row).length) out[name] = row;
    };

    for (const [name, t] of Object.entries(ADMIN_ONLY_PICKUP)) put(name, t.time_1, t.time_2);
    const { data } = await getSupabase().from("pickup_locations").select("name, time_1, time_2");
    for (const r of data || []) if (r.name) put(r.name, r.time_1, r.time_2);
    return out;
}

export async function getAgencyAvailabilityWeekly(startDate: string, endDate: string) {
    const session = await getAgencySession();
    if (!session.id) return { success: false, error: "Unauthorized" };

    try {
        const supabase = getSupabase();
        const { data, error } = await supabase
            .from("reservations")
            .select("option, pax, status, tour_date")
            .gte("tour_date", startDate)
            .lte("tour_date", endDate)
            .not("status", "in", '("취소","취소요청")');

        if (error) throw error;

        // 배지 기준 정원도 저장 때 쓰는 정원(tour_settings)과 같은 값을 쓴다.
        const caps = await getCapacities(supabase);
        // 관리자가 막은 날짜·부는 인원과 상관없이 '마감' 으로 보인다 (저장 때 checkBlocked 와 같은 기준)
        const { data: blocks } = await supabase
            .from("blocked_dates")
            .select("date, tour_id")
            .gte("date", startDate)
            .lte("date", endDate);
        const isBlocked = (date: string, tourId?: string) =>
            (blocks || []).some(b => b.date === date && (b.tour_id === "all" || b.tour_id === tourId));

        // Create an array of all dates between startDate and endDate
        const results = [];
        // Parse as local noon to avoid UTC midnight causing day shift (e.g. in UTC-10)
        const curr = new Date(startDate + 'T12:00:00');
        const end = new Date(endDate + 'T12:00:00');

        // Local date formatter helper
        const fmtDate = (dt: Date) => {
            const y = dt.getFullYear();
            const m = String(dt.getMonth() + 1).padStart(2, '0');
            const d = String(dt.getDate()).padStart(2, '0');
            return `${y}-${m}-${d}`;
        };

        while (curr <= end) {
            const dateStr = fmtDate(curr);
            const dayOfWeek = curr.getDay(); // 0: Sun, 1: Mon, 2: Tue, 3: Wed, 4: Thu, 5: Fri, 6: Sat
            const isSunday = dayOfWeek === 0;

            // Default open slots
            const slots: Record<string, number> = {
                "1부": 0,
                "2부": 0,
            };

            // 3부(선셋)는 월·화·수·목 (agencyDayRuleError 와 같은 요일)
            if (dayOfWeek >= 1 && dayOfWeek <= 4) {
                slots["3부"] = 0;
            }

            // Filter reservations for this specific date
            const daysData = data?.filter((r: any) => r.tour_date === dateStr) || [];

            // Tally pax
            if (daysData.length > 0) {
                for (const row of daysData) {
                    if (!row.option) continue;
                    // "선셋" 으로 들어온 여행사 예약도 3부(선셋) 칸에 더한다
                    const slotKey = row.option === "선셋" ? "3부" : row.option;

                    // If it's a 3부 booking on an exceptional day, open the slot
                    if (slotKey === "3부" && slots["3부"] === undefined) {
                        slots["3부"] = 0;
                    }

                    if (slots[slotKey] !== undefined) {
                        let paxNum = 0;
                        if (row.pax) {
                            const match = row.pax.match(/\d+/);
                            if (match) {
                                paxNum = parseInt(match[0], 10);
                            }
                        }
                        slots[slotKey] += paxNum;
                    }
                }
            }

            // Calculate statuses (정원은 tour_settings.max_capacity)
            const availability = Object.keys(slots).map(option => {
                const tourId = OPTION_TO_TOUR_ID[option];
                return {
                    option,
                    status: isBlocked(dateStr, tourId)
                        ? "마감"
                        : availabilityStatus(slots[option], (tourId && caps[tourId]) || 35, tourId === "sunset"),
                };
            });

            // For Sunday: only include if there are actual bookings
            const hasSundayBookings = isSunday && daysData.length > 0;
            if (isSunday && !hasSundayBookings) {
                curr.setDate(curr.getDate() + 1);
                continue;
            }

            // Sort: 1부, 2부, 3부, etc.
            availability.sort((a, b) => a.option.localeCompare(b.option));

            results.push({
                date: dateStr,
                availability
            });

            // Increment day
            curr.setDate(curr.getDate() + 1);
        }

        return { success: true, data: results };
    } catch (err: any) {
        console.error(err);
        return { success: false, error: err.message };
    }
}
