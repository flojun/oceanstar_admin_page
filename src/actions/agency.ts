"use server";

import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { ReservationInsert, ReservationUpdate } from "@/types/reservation";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { getDynamicReceiptDateStr } from '@/lib/serverTimeUtils';
import { sendDiscordUrgentAlert } from '@/lib/discordWebhook';
import { isAgencyCancelOpen, AGENCY_CANCEL_DAYS_BEFORE } from '@/lib/timeUtils';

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

        const capError = await checkCapacity(reservation.tour_date, reservation.option, newPaxNum);
        if (capError) return { success: false, error: capError };

        const supabase = getSupabase();
        // 1. Insert reservation
        const { data, error } = await supabase
            .from("reservations")
            .insert({
                ...pickAgencyEditable(reservation),
                // Server-owned: a partner must not be able to spoof these.
                agency_id: session.id,
                source: session.name,
                status: "예약확정",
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

        return { success: true, data };
    } catch (err: any) {
        console.error(err);
        return { success: false, error: err.message };
    }
}

export async function updateAgencyReservation(id: string, input: ReservationUpdate) {
    const session = await getAgencySession();
    if (!session.id) return { success: false, error: "Unauthorized" };

    // 창에서 고른 "선셋" 은 DB 에 "3부" 로 저장한다 (toDbOption 설명 참고)
    const updates: ReservationUpdate = input.option === undefined
        ? input
        : { ...input, option: toDbOption(input.option) };

    try {
        const supabase = getSupabase();
        // Validation: Check capacity if date, option, or pax changed
        if (updates.tour_date || updates.option || updates.pax) {
            // Need to know existing details first
            const { data: existing, error: existErr } = await supabase
                .from("reservations")
                .select("id, pax, tour_date, option")
                .eq("id", id)
                .single();

            if (existErr) throw existErr;

            const newTourDate = updates.tour_date || existing.tour_date;
            const newOption = updates.option || existing.option;
            const newPaxStr = updates.pax || existing.pax || "0";

            const dateChanged = updates.tour_date && updates.tour_date !== existing.tour_date;
            const optionChanged = updates.option && updates.option !== existing.option;
            const paxChanged = updates.pax && updates.pax !== existing.pax;

            if (dateChanged || optionChanged || paxChanged) {
                let newPaxNum = 0;
                const m = newPaxStr.match(/\d+/);
                if (m) newPaxNum = parseInt(m[0], 10);

                const capError = await checkCapacity(newTourDate, newOption, newPaxNum, id);
                if (capError) return { success: false, error: capError };
            }
        }

        const { data, error } = await supabase
            .from("reservations")
            .update({
                ...pickAgencyEditable(updates),
                is_admin_checked: false // Uncheck it so Admin reviews the modification
            })
            .eq("id", id)
            .eq("agency_id", session.id) // Partners may only touch their own bookings
            .select()
            .single();

        if (error) throw error;

        await supabase.from("agency_notifications").insert({
            agency_id: session.id,
            reservation_id: id,
            action: "UPDATED",
            message: `${session.name}에서 예약(${updates.name || '알수없음'})을 변경했습니다.`,
        });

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

            // 3부 is open Tue, Wed, Thu (2, 3, 4)
            if (dayOfWeek >= 2 && dayOfWeek <= 4) {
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
                    status: availabilityStatus(slots[option], (tourId && caps[tourId]) || 35, tourId === "sunset"),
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
