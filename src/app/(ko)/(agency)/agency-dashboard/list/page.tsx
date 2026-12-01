"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { format, parseISO } from "date-fns";
import { ko } from "date-fns/locale";
import { cn, parsePax } from "@/lib/utils";
import { getHawaiiDateStr, getHawaiiTomorrowStr, isAgencyCancelOpen, AGENCY_CANCEL_DAYS_BEFORE } from "@/lib/timeUtils";
import { Reservation } from "@/types/reservation";
import { getAgencySession } from "@/actions/agency";
import {
    useAgencyReservations,
    isClosedReservation,
    compareOption,
    shiftDateStr,
} from "@/components/agency/agencyData";
import { AgencyReservationForm, requestAgencyCancel } from "@/components/agency/AgencyReservationForm";

const isDateStr = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

function sumPax(rows: Reservation[]) {
    return rows.reduce((sum, r) => sum + parsePax(r.pax), 0);
}

function AgencyListInner() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const today = getHawaiiDateStr();
    const tomorrow = getHawaiiTomorrowStr();

    // 캘린더에서 날짜를 눌러 들어오면 ?date= 로 그 날 명단을 연다.
    const paramDate = searchParams.get("date");
    const [selectedDate, setSelectedDateState] = useState<string>(isDateStr(paramDate) ? paramDate : today);
    const [activeTab, setActiveTab] = useState<string>("전체");
    const [search, setSearch] = useState("");

    const { reservations, loading, error, reload } = useAgencyReservations();

    // 수정 패널 (예약관리와 같은 패널을 쓴다)
    const [editing, setEditing] = useState<Reservation | null>(null);
    const [agencyName, setAgencyName] = useState("여행사");
    useEffect(() => {
        getAgencySession().then(s => { if (s.name) setAgencyName(s.name); });
    }, []);

    const handleCancel = async (r: Reservation) => {
        if (await requestAgencyCancel(r.id, r.name)) reload();
    };

    const setSelectedDate = (d: string) => {
        setSelectedDateState(d);
        setActiveTab("전체");
        router.replace(`/agency-dashboard/list?date=${d}`, { scroll: false });
    };

    const dayRows = useMemo(() => {
        const q = search.trim();
        return reservations
            .filter(r => r.tour_date === selectedDate)
            .filter(r => !q
                || r.name?.includes(q)
                || r.pickup_location?.includes(q)
                || r.contact?.includes(q));
    }, [reservations, selectedDate, search]);

    const activeRows = useMemo(() => dayRows.filter(r => !isClosedReservation(r)), [dayRows]);
    const closedRows = useMemo(() => dayRows.filter(isClosedReservation), [dayRows]);

    const options = useMemo(
        () => Array.from(new Set(activeRows.map(r => r.option || "미정"))).sort(compareOption),
        [activeRows]
    );

    // 관리자 명단처럼 부별로 묶고, 각 부 안에서는 픽업장소 → 이름 순
    const sections = useMemo(() => {
        const shown = activeTab === "전체" ? options : options.filter(o => o === activeTab);
        return shown.map(option => {
            const rows = activeRows
                .filter(r => (r.option || "미정") === option)
                .sort((a, b) =>
                    (a.pickup_location || "").localeCompare(b.pickup_location || "", "ko")
                    || (a.name || "").localeCompare(b.name || "", "ko"));
            return { option, rows, pax: sumPax(rows) };
        });
    }, [activeRows, options, activeTab]);

    const tabs = ["전체", ...options];
    const dateLabel = format(parseISO(selectedDate), "yyyy.MM.dd (EEE)", { locale: ko });

    return (
        <div className="space-y-4">
            {/* 날짜 선택 */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <button onClick={() => setSelectedDate(shiftDateStr(selectedDate, -1))} className="p-2 rounded-md hover:bg-indigo-50 text-indigo-600" aria-label="이전 날짜">
                        <ChevronLeft className="w-5 h-5" />
                    </button>
                    <h2 className="text-lg sm:text-xl font-extrabold text-gray-900 tracking-tight min-w-[150px] text-center">{dateLabel}</h2>
                    <button onClick={() => setSelectedDate(shiftDateStr(selectedDate, 1))} className="p-2 rounded-md hover:bg-indigo-50 text-indigo-600" aria-label="다음 날짜">
                        <ChevronRight className="w-5 h-5" />
                    </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={() => setSelectedDate(today)}
                        className={cn("px-3 py-2 text-sm font-bold rounded-md border transition",
                            selectedDate === today ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50")}
                    >오늘 명단</button>
                    <button
                        onClick={() => setSelectedDate(tomorrow)}
                        className={cn("px-3 py-2 text-sm font-bold rounded-md border transition",
                            selectedDate === tomorrow ? "bg-indigo-600 text-white border-indigo-600" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50")}
                    >내일 명단</button>
                    <input
                        type="date"
                        value={selectedDate}
                        onChange={e => isDateStr(e.target.value) && setSelectedDate(e.target.value)}
                        className="px-3 py-2 text-sm border border-gray-300 rounded-md bg-white text-gray-700 font-medium focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none"
                    />
                    <div className="relative">
                        <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder="이름·픽업·연락처"
                            className="pl-8 pr-3 py-2 text-sm border border-gray-300 rounded-md bg-white w-[170px] focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none"
                        />
                    </div>
                </div>
            </div>

            {/* 부 탭 + 합계 */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                    {tabs.map(tab => {
                        const rows = tab === "전체" ? activeRows : activeRows.filter(r => (r.option || "미정") === tab);
                        return (
                            <button
                                key={tab}
                                onClick={() => setActiveTab(tab)}
                                className={cn("px-4 py-1.5 rounded-full text-sm font-semibold transition-all shadow-sm",
                                    activeTab === tab
                                        ? "bg-indigo-600 text-white ring-2 ring-indigo-200"
                                        : "bg-white text-gray-600 hover:bg-indigo-50 border border-gray-200")}
                            >
                                {tab} <span className="opacity-80">({sumPax(rows)}명)</span>
                            </button>
                        );
                    })}
                </div>
                <div className="text-sm font-bold text-gray-600">
                    총 <span className="text-indigo-700">{activeRows.length}</span>건 ·{" "}
                    <span className="text-indigo-700">{sumPax(activeRows)}</span>명
                </div>
            </div>

            {loading ? (
                <div className="bg-white rounded-xl border border-gray-200 py-20 flex justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
                </div>
            ) : error ? (
                <div className="bg-white rounded-xl border border-red-200 py-12 text-center text-red-600 font-medium">{error}</div>
            ) : activeRows.length === 0 && closedRows.length === 0 ? (
                <div className="bg-white rounded-xl border border-gray-200 py-16 text-center text-gray-500 font-medium">
                    {dateLabel}에 등록된 예약이 없습니다.
                </div>
            ) : (
                <>
                    {sections.map(section => (
                        <RosterSection
                            key={section.option}
                            title={section.option}
                            subtitle={`${section.rows.length}건 · ${section.pax}명`}
                            rows={section.rows}
                            onEdit={setEditing}
                            onCancel={handleCancel}
                        />
                    ))}

                    {closedRows.length > 0 && (
                        <RosterSection
                            title="취소 명단"
                            subtitle={`${closedRows.length}건 (인원 합계에서 제외)`}
                            rows={[...closedRows].sort((a, b) => compareOption(a.option || "", b.option || ""))}
                            muted
                            showOption
                        />
                    )}
                </>
            )}

            <AgencyReservationForm
                open={!!editing}
                mode="edit"
                reservation={editing}
                agencyName={agencyName}
                onClose={() => setEditing(null)}
                onSaved={reload}
            />
        </div>
    );
}

function RosterSection({ title, subtitle, rows, muted, showOption, onEdit, onCancel }: {
    title: string;
    subtitle: string;
    rows: Reservation[];
    muted?: boolean;
    showOption?: boolean;
    /** 있으면 맨 오른쪽에 수정/취소 칸을 그린다 (취소 명단에는 넘기지 않는다) */
    onEdit?: (r: Reservation) => void;
    onCancel?: (r: Reservation) => void;
}) {
    const hasActions = !!(onEdit || onCancel);
    return (
        <section className={cn("bg-white rounded-xl shadow-sm border overflow-hidden", muted ? "border-red-100" : "border-gray-200")}>
            <div className={cn("px-4 py-3 border-b flex items-center justify-between", muted ? "bg-red-50/60 border-red-100" : "bg-indigo-50/60 border-indigo-100")}>
                <h3 className={cn("font-extrabold", muted ? "text-red-700" : "text-indigo-800")}>{title}</h3>
                <span className="text-xs sm:text-sm font-bold text-gray-500">{subtitle}</span>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-sm whitespace-nowrap min-w-[680px]">
                    <thead className="bg-gray-50 text-xs font-bold text-gray-500">
                        <tr className="divide-x divide-gray-100">
                            <th className="px-3 py-2 text-center w-12">No</th>
                            <th className="px-4 py-2 text-center w-24">상태</th>
                            <th className="px-4 py-2 text-center">예약자명</th>
                            {showOption && <th className="px-4 py-2 text-center">옵션</th>}
                            <th className="px-4 py-2 text-center w-20">인원</th>
                            <th className="px-4 py-2 text-center">픽업장소</th>
                            <th className="px-4 py-2 text-center">담당자 혹은 연락처</th>
                            {hasActions && <th className="px-4 py-2 text-center w-32">수정/취소</th>}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {rows.map((r, i) => (
                            <tr key={r.id} className={cn("divide-x divide-gray-50", muted && "text-gray-400")}>
                                <td className="px-3 py-2.5 text-center text-xs text-gray-400">{i + 1}</td>
                                <td className="px-4 py-2.5 text-center">
                                    <span className={cn("inline-flex px-2 py-0.5 rounded text-[11px] font-bold border",
                                        r.status === "예약확정" ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                            : muted ? "bg-red-50 text-red-600 border-red-100"
                                                : "bg-gray-100 text-gray-700 border-gray-200")}>
                                        {r.status}
                                    </span>
                                </td>
                                <td className={cn("px-4 py-2.5 text-center font-bold", muted ? "line-through" : "text-gray-900")}>{r.name}</td>
                                {showOption && <td className="px-4 py-2.5 text-center font-bold">{r.option}</td>}
                                <td className="px-4 py-2.5 text-center">{r.pax}</td>
                                <td className="px-4 py-2.5 text-center">{r.pickup_location}</td>
                                <td className="px-4 py-2.5 text-center text-xs">{r.contact}</td>
                                {hasActions && (
                                    <td className="px-4 py-2">
                                        <div className="flex items-center justify-center gap-1.5">
                                            {onEdit && (
                                                <button onClick={() => onEdit(r)} className="px-2.5 py-1.5 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-100 rounded transition" title="수정">수정</button>
                                            )}
                                            {onCancel && (isAgencyCancelOpen(r.tour_date) ? (
                                                <button onClick={() => onCancel(r)} className="px-2.5 py-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-100 rounded transition" title="취소 요청">취소</button>
                                            ) : (
                                                <span className="px-2.5 py-1.5 text-xs font-bold text-gray-400 bg-gray-50 border border-gray-200 rounded cursor-not-allowed" title={`투어일 ${AGENCY_CANCEL_DAYS_BEFORE}일 전까지만 취소요청을 보낼 수 있습니다. 이후 취소는 오션스타로 직접 연락해 주세요.`}>취소 불가</span>
                                            ))}
                                        </div>
                                    </td>
                                )}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

export default function AgencyListPage() {
    return (
        <Suspense fallback={<div className="py-20 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-indigo-500" /></div>}>
            <AgencyListInner />
        </Suspense>
    );
}
