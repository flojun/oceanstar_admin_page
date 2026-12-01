"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, addMonths, subMonths } from "date-fns";
import { ko } from "date-fns/locale";
import { cn, parsePax } from "@/lib/utils";
import { getHawaiiDateStr } from "@/lib/timeUtils";
import { getAgencyAvailabilityWeekly } from "@/actions/agency";
import {
    useAgencyReservations,
    isClosedReservation,
    compareOption,
    availabilityBadgeClass,
    availabilityDotClass,
} from "@/components/agency/agencyData";

type DayAvailability = { date: string; availability: { option: string; status: string }[] };

const STATUS_LEGEND = ["예약 가능", "마감 임박", "마감", "출발 미정"];

export default function AgencyCalendarPage() {
    const router = useRouter();
    const today = getHawaiiDateStr();
    const [currentMonth, setCurrentMonth] = useState(() => new Date(today + "T12:00:00"));
    const { reservations, loading } = useAgencyReservations();
    const [availability, setAvailability] = useState<Record<string, Record<string, string>>>({});
    const [availabilityLoading, setAvailabilityLoading] = useState(true);

    const monthStart = startOfMonth(currentMonth);
    const monthEnd = endOfMonth(currentMonth);
    const startStr = format(monthStart, "yyyy-MM-dd");
    const endStr = format(monthEnd, "yyyy-MM-dd");
    const days = eachDayOfInterval({ start: monthStart, end: monthEnd });

    // 가용상태는 지난 날짜엔 의미가 없으니 오늘(하와이)부터만 묻는다.
    useEffect(() => {
        let alive = true;
        const from = startStr < today ? today : startStr;
        if (from > endStr) {
            setAvailability({});
            setAvailabilityLoading(false);
            return;
        }
        setAvailabilityLoading(true);
        getAgencyAvailabilityWeekly(from, endStr).then(result => {
            if (!alive) return;
            const map: Record<string, Record<string, string>> = {};
            if (result.success && Array.isArray(result.data)) {
                for (const day of result.data as DayAvailability[]) {
                    map[day.date] = Object.fromEntries(day.availability.map(a => [a.option, a.status]));
                }
            }
            setAvailability(map);
            setAvailabilityLoading(false);
        });
        return () => { alive = false; };
    }, [startStr, endStr, today]);

    // 우리 여행사 예약 인원만 날짜·부별로 더한다 (취소·취소요청 제외).
    const ownPaxByDate = useMemo(() => {
        const map: Record<string, Record<string, number>> = {};
        for (const r of reservations) {
            if (r.tour_date < startStr || r.tour_date > endStr || isClosedReservation(r)) continue;
            const option = r.option || "미정";
            map[r.tour_date] ??= {};
            map[r.tour_date][option] = (map[r.tour_date][option] || 0) + parsePax(r.pax);
        }
        return map;
    }, [reservations, startStr, endStr]);

    const monthOwnTotal = useMemo(
        () => Object.values(ownPaxByDate).reduce((s, byOpt) => s + Object.values(byOpt).reduce((a, b) => a + b, 0), 0),
        [ownPaxByDate]
    );

    const blanks = Array.from({ length: monthStart.getDay() });
    // 마지막 주를 토요일까지 채워 격자가 끊기지 않게 한다.
    const trailing = Array.from({ length: (7 - ((blanks.length + days.length) % 7)) % 7 });

    return (
        <div className="space-y-4">
            {/* 3칸: 왼쪽 '이번 달', 가운데 연·월, 오른쪽 합계. 양옆 폭이 달라도 연·월이 정확히 가운데 온다 */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 grid grid-cols-1 sm:grid-cols-3 items-center gap-3">
                <div className="order-2 sm:order-1 flex items-center justify-center sm:justify-start gap-2">
                    <button
                        onClick={() => setCurrentMonth(new Date(today + "T12:00:00"))}
                        className="px-3 py-1.5 text-xs font-bold bg-indigo-50 text-indigo-700 rounded-md hover:bg-indigo-100"
                    >이번 달 바로가기</button>
                    {(loading || availabilityLoading) && <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />}
                </div>
                <div className="order-1 sm:order-2 flex items-center justify-center gap-2">
                    <button onClick={() => setCurrentMonth(subMonths(currentMonth, 1))} className="p-2 rounded-md hover:bg-indigo-50 text-indigo-600" aria-label="이전 달">
                        <ChevronLeft className="w-5 h-5" />
                    </button>
                    <h2 className="text-xl font-extrabold text-gray-900 tracking-tight min-w-[120px] text-center">
                        {format(currentMonth, "yyyy년 M월", { locale: ko })}
                    </h2>
                    <button onClick={() => setCurrentMonth(addMonths(currentMonth, 1))} className="p-2 rounded-md hover:bg-indigo-50 text-indigo-600" aria-label="다음 달">
                        <ChevronRight className="w-5 h-5" />
                    </button>
                </div>
                <div className="order-3 text-sm font-bold text-gray-600 text-center sm:text-right">
                    이번 달 우리 예약 <span className="text-indigo-700">{monthOwnTotal}</span>명
                </div>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-gray-300 overflow-hidden">
                <div className="grid grid-cols-7 bg-gray-100 border-b border-gray-300">
                    {["일", "월", "화", "수", "목", "금", "토"].map((d, i) => (
                        <div key={d} className={cn("py-2.5 text-center text-sm font-extrabold",
                            i === 0 ? "text-red-500" : i === 6 ? "text-blue-600" : "text-gray-700")}>{d}</div>
                    ))}
                </div>
                {/* gap-px + 회색 바탕 = 칸 사이에 또렷한 1px 선 */}
                <div className="grid grid-cols-7 gap-px bg-gray-300">
                    {blanks.map((_, i) => <div key={`b${i}`} className="bg-gray-50" />)}
                    {days.map(day => {
                        const dateStr = format(day, "yyyy-MM-dd");
                        const isPast = dateStr < today;
                        const isTodayCell = dateStr === today;
                        const dow = day.getDay();
                        const own = ownPaxByDate[dateStr] || {};
                        const avail = isPast ? {} : (availability[dateStr] || {});
                        const options = Array.from(new Set([...Object.keys(avail), ...Object.keys(own)])).sort(compareOption);

                        return (
                            <button
                                key={dateStr}
                                onClick={() => router.push(`/agency-dashboard/list?date=${dateStr}`)}
                                className={cn(
                                    "relative p-1 sm:p-2 min-h-[92px] sm:min-h-[124px] text-left flex flex-col transition-colors",
                                    isPast ? "bg-gray-50 hover:bg-gray-100" : "bg-white hover:bg-indigo-50",
                                    isTodayCell && "bg-indigo-50/70 ring-2 ring-inset ring-indigo-500"
                                )}
                            >
                                <span className={cn("text-xs sm:text-sm font-extrabold w-7 h-7 flex items-center justify-center rounded-full mx-auto",
                                    isTodayCell ? "bg-indigo-600 text-white shadow"
                                        : isPast ? "text-gray-400"
                                            : dow === 0 ? "text-red-500" : dow === 6 ? "text-blue-600" : "text-gray-800")}>
                                    {format(day, "d")}
                                </span>
                                <div className="flex flex-col gap-1 mt-1 w-full">
                                    {options.map(option => {
                                        const pax = own[option] || 0;
                                        const status = avail[option];
                                        return (
                                            <div
                                                key={option}
                                                className={cn(
                                                    "flex items-center justify-between gap-1 rounded-md border px-1 sm:px-1.5 py-0.5 sm:py-1 text-[11px] sm:text-xs leading-tight",
                                                    pax > 0
                                                        ? (isPast ? "bg-gray-100 border-gray-300" : "bg-indigo-50 border-indigo-200")
                                                        : "bg-white border-gray-200"
                                                )}
                                            >
                                                <span className="flex items-center gap-1 min-w-0">
                                                    {status && <span className={cn("sm:hidden w-2 h-2 rounded-full shrink-0", availabilityDotClass(status))} />}
                                                    <span className={cn("font-bold", isPast ? "text-gray-500" : "text-gray-800")}>{option}</span>
                                                    {pax > 0 && (
                                                        <span className={cn("font-extrabold", isPast ? "text-gray-600" : "text-indigo-700")}>{pax}명</span>
                                                    )}
                                                </span>
                                                {status && (
                                                    <span className={cn("hidden sm:inline-flex px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap", availabilityBadgeClass(status))}>
                                                        {status}
                                                    </span>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </button>
                        );
                    })}
                    {trailing.map((_, i) => <div key={`t${i}`} className="bg-gray-50" />)}
                </div>
            </div>

            <div className="flex flex-wrap gap-x-4 gap-y-2 justify-end text-xs sm:text-sm font-medium text-gray-500 px-1">
                <span><span className="font-extrabold text-indigo-700">N명</span> = 우리 여행사 예약 인원</span>
                {STATUS_LEGEND.map(s => (
                    <span key={s} className="flex items-center gap-1">
                        <span className={cn("w-3 h-3 rounded-full", availabilityDotClass(s))} />{s}
                    </span>
                ))}
            </div>
        </div>
    );
}
