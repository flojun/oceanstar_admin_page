"use client";

import { useCallback, useEffect, useState } from "react";
import { Reservation } from "@/types/reservation";
import { getAgencyPickupTimes } from "@/actions/agency";

type PickupTimes = Record<string, Record<string, string>>;

/** 장소별 1·2부 픽업 시각을 한 번 받아 둔다 (선셋·프라이빗은 아직 없음) */
export function usePickupTimes(): PickupTimes {
    const [times, setTimes] = useState<PickupTimes>({});
    useEffect(() => {
        let alive = true;
        getAgencyPickupTimes()
            .then(t => { if (alive) setTimes(t); })
            .catch(e => console.error("pickup times fetch error", e));
        return () => { alive = false; };
    }, []);
    return times;
}

/** 여행사 화면에서 약어 옆에 붙여 보여줄 영문 호텔명 (저장 값은 약어 그대로) */
export const AGENCY_PICKUP_LABELS: Record<string, string> = {
    HIE: "HIE (Holiday Inn Express)",
    HGI: "HGI (Hilton Garden Inn)",
    HP: "HP (Hyatt Place)",
    WR: "WR (Waikiki Resort)",
    녹색천막: "녹색천막 (하얏트리젠시)",
};

/**
 * 여행사 화면용 픽업 표시. "HGI" + 1부 → "HGI (Hilton Garden Inn) · 7:30", "HM" + 2부 → "HM · 10:35".
 * 시각을 모르면(선셋·프라이빗·목록 밖 장소) 이름만. 장소에 관리자가 "HM (2:35)" 처럼
 * 시간을 적어 둔 경우는 그 값이 우선이라 그대로 둔다.
 */
export function pickupWithTime(location: string | null | undefined, option: string | null | undefined, times: PickupTimes): string {
    const loc = (location || "").trim();
    if (!loc || loc.includes("(")) return loc;
    const label = AGENCY_PICKUP_LABELS[loc] ?? loc;
    const time = option ? times[loc]?.[option] : undefined;
    return time ? `${label} · ${time}` : label;
}

/** 여행사 화면에서 "닫힌 예약"으로 보는 상태. 인원 합계·가용 계산에서 빠진다. */
export const AGENCY_CLOSED_STATUSES = ["취소", "취소요청"];

export const isClosedReservation = (r: Pick<Reservation, "status">) =>
    AGENCY_CLOSED_STATUSES.includes(r.status);

/** 여행사에게 보이는 상태 이름. 관리자가 취소 처리한 건('취소')은 '취소완료' 로 보인다 */
export const agencyStatusLabel = (status: string) => (status === "취소" ? "취소완료" : status);

/** 1부, 2부, 3부 순서로, 그 밖의 옵션(선셋 등)은 뒤에 이름순 */
export function compareOption(a: string, b: string): number {
    const na = a.match(/^(\d+)부/);
    const nb = b.match(/^(\d+)부/);
    if (na && nb) return Number(na[1]) - Number(nb[1]);
    if (na) return -1;
    if (nb) return 1;
    return a.localeCompare(b, "ko");
}

/**
 * 로그인한 여행사의 예약만 가져온다. 서버(/api/agency/reservations)가 세션으로
 * 거르므로 다른 여행사·OTA 예약은 이 화면에 절대 들어오지 않는다.
 */
export function useAgencyReservations() {
    const [reservations, setReservations] = useState<Reservation[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const res = await fetch("/api/agency/reservations", { cache: "no-store" });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                if (alive) {
                    setReservations(Array.isArray(data) ? data : []);
                    setError(null);
                }
            } catch (e) {
                console.error("agency reservations fetch error", e);
                if (alive) setError("예약 데이터를 불러오지 못했습니다.");
            } finally {
                if (alive) setLoading(false);
            }
        })();
        return () => { alive = false; };
    }, [version]);

    /** 수정·취소요청 뒤 목록을 다시 받는다 (화면이 깜빡이지 않게 loading 은 켜지 않는다) */
    const reload = useCallback(() => setVersion(v => v + 1), []);

    return { reservations, loading, error, reload };
}

/** 가용상태 배지 색. 대시보드 주간 현황과 같은 색을 쓴다. */
export function availabilityBadgeClass(status: string): string {
    switch (status) {
        case "예약 가능": return "bg-emerald-100 text-emerald-700";
        case "마감 임박": return "bg-orange-100 text-orange-700";
        case "마감": return "bg-red-100 text-red-700";
        case "출발 미정": return "bg-yellow-100 text-yellow-700";
        default: return "bg-gray-100 text-gray-600";
    }
}

export function availabilityDotClass(status: string): string {
    switch (status) {
        case "예약 가능": return "bg-emerald-500";
        case "마감 임박": return "bg-orange-500";
        case "마감": return "bg-red-500";
        case "출발 미정": return "bg-yellow-400";
        default: return "bg-gray-300";
    }
}

export function shiftDateStr(dateStr: string, days: number): string {
    const d = new Date(dateStr + "T12:00:00");
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${dd}`;
}
