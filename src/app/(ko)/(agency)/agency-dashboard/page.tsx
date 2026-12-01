"use client";

import { useEffect, useState } from "react";
import { Reservation } from "@/types/reservation";
import { getAgencyAvailabilityWeekly } from "@/actions/agency";
import { Plus, Calendar as CalIcon, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { isAgencyCancelOpen, AGENCY_CANCEL_DAYS_BEFORE } from "@/lib/timeUtils";
import { AgencyReservationForm, requestAgencyCancel } from "@/components/agency/AgencyReservationForm";

export default function AgencyDashboardPage() {
    const [reservations, setReservations] = useState<Reservation[]>([]);
    const [loading, setLoading] = useState(true);

    const [searchTerm, setSearchTerm] = useState("");
    const [filterDate, setFilterDate] = useState("");
    const [sortFilter, setSortFilter] = useState("RECEIPT_DESC");

    const [availabilityStart, setAvailabilityStart] = useState(() => {
        const today = new Date();
        const yyyy = today.getFullYear();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const dd = String(today.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    });

    const [availability, setAvailability] = useState<{ date: string; availability: { option: string; status: string }[] }[]>([]);
    const [availabilityLoading, setAvailabilityLoading] = useState(false);

    const [isFormOpen, setIsFormOpen] = useState(false);
    const [formMode, setFormMode] = useState<'add' | 'edit'>('add');
    const [editing, setEditing] = useState<Reservation | null>(null);
    const [agencyName, setAgencyName] = useState<string>("여행사");

    const fetchReservations = async () => {
        setLoading(true);
        const res = await fetch('/api/agency/reservations');
        if (res.ok) {
            const data = await res.json();
            setReservations(data);
        }
        setLoading(false);
    };

    useEffect(() => {
        fetchReservations();

        const getAgencyContext = async () => {
            const { getAgencySession } = await import('@/actions/agency');
            const session = await getAgencySession();
            if (session.name) setAgencyName(session.name);
        };
        getAgencyContext();
    }, []);

    // Fetch Availability when availabilityStart changes
    useEffect(() => {
        const fetchAvailability = async () => {
            setAvailabilityLoading(true);
            const startStr = availabilityStart;

            const d = new Date(availabilityStart + 'T12:00:00');
            d.setDate(d.getDate() + 6);
            const yyyy = d.getFullYear();
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const endStr = `${yyyy}-${mm}-${dd}`;

            const result = await getAgencyAvailabilityWeekly(startStr, endStr);
            if (result.success && result.data) {
                setAvailability(result.data);
            } else {
                setAvailability([]);
            }
            setAvailabilityLoading(false);
        };

        fetchAvailability();
    }, [availabilityStart]);

    const shiftAvailabilityStart = (days: number) => {
        const d = new Date(availabilityStart + 'T12:00:00');
        d.setDate(d.getDate() + days);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        setAvailabilityStart(`${yyyy}-${mm}-${dd}`);
    };

    const openForm = (mode: 'add' | 'edit', res?: Reservation) => {
        setFormMode(mode);
        setEditing(mode === 'edit' && res ? res : null);
        setIsFormOpen(true);
    };

    const closeForm = () => setIsFormOpen(false);

    const handleSaved = () => {
        fetchReservations();
        // 등록/수정된 날짜가 포함된 주간 현황을 다시 갱신하기 위해 임의 트리거 (간단히 재조회)
        const currentStart = availabilityStart;
        setAvailabilityStart("");
        setTimeout(() => setAvailabilityStart(currentStart), 50);
    };

    const handleCancel = async (id: string, name: string) => {
        if (await requestAgencyCancel(id, name)) fetchReservations();
    };

    let result = reservations.filter(res => {
        const matchesSearch = searchTerm === "" ||
            res.name.includes(searchTerm) ||
            (res.contact && res.contact.includes(searchTerm)) ||
            (res.pickup_location && res.pickup_location.includes(searchTerm));
        const matchesDate = filterDate === "" || res.tour_date === filterDate;
        return matchesSearch && matchesDate;
    });

    if (sortFilter === "STATUS_CANCELLED") {
        result = result.filter(r => ['취소', '취소요청'].includes(r.status));
    } else if (sortFilter === "STATUS_CONFIRMED") {
        result = result.filter(r => r.status === '예약확정');
    } else if (sortFilter === "STATUS_PENDING") {
        result = result.filter(r => r.status === '예약대기' || r.status === '대기');
    } else if (sortFilter === "TODAY_LIST") {
        const t = new Date();
        const todayStr = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
        result = result.filter(r => r.tour_date === todayStr);
    } else if (sortFilter === "TOMORROW_LIST") {
        const t = new Date();
        t.setDate(t.getDate() + 1);
        const tomorrowStr = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
        result = result.filter(r => r.tour_date === tomorrowStr);
    }

    result.sort((a: any, b: any) => {
        if (sortFilter === "TOUR_ASC" || sortFilter.startsWith("STATUS_")) {
            return new Date(a.tour_date).getTime() - new Date(b.tour_date).getTime();
        } else if (sortFilter === "TOUR_DESC") {
            return new Date(b.tour_date).getTime() - new Date(a.tour_date).getTime();
        } else if (sortFilter === "RECEIPT_ASC") {
            return new Date(a.created_at || a.receipt_date || a.tour_date).getTime() - new Date(b.created_at || b.receipt_date || b.tour_date).getTime();
        } else if (sortFilter === "RECEIPT_DESC") {
            return new Date(b.created_at || b.receipt_date || b.tour_date).getTime() - new Date(a.created_at || a.receipt_date || a.tour_date).getTime();
        }
        return 0;
    });

    const filteredReservations = result;

    return (
        <div className="flex flex-col h-[calc(100vh-80px)] overflow-hidden bg-gray-50/50">
            {/* 1. 상단: 주간 현황 위젯 (결과값이 있을때만 렌더링되게 하거나 항상 렌더링) */}
            <div className="shrink-0 mb-4 bg-white p-4 rounded-xl shadow-sm border border-gray-200">
                <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 mb-3">
                    <h3 className="text-sm font-bold text-gray-800 flex items-center gap-1.5 uppercase tracking-wide">
                        <CalIcon className="w-4 h-4 text-indigo-500" /> 주간 예약 가용 현황 (7일)
                    </h3>
                    <div className="flex items-center gap-2 bg-gray-50 border border-gray-100 rounded-lg p-1">
                        <button onClick={() => shiftAvailabilityStart(-7)} className="p-1.5 hover:bg-white hover:shadow-sm rounded transition text-gray-500"><ChevronLeft className="w-4 h-4" /></button>
                        <span className="text-xs font-bold text-gray-700 px-2 tracking-tight">
                            {availabilityStart.replace(/-/g, '.')} ~ 
                        </span>
                        <button onClick={() => shiftAvailabilityStart(7)} className="p-1.5 hover:bg-white hover:shadow-sm rounded transition text-gray-500"><ChevronRight className="w-4 h-4" /></button>
                    </div>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
                    {availabilityLoading ? (
                        Array.from({ length: 7 }).map((_, i) => (
                            <div key={i} className="min-w-[140px] flex-1 h-20 bg-gray-100 rounded-lg animate-pulse border border-gray-200"></div>
                        ))
                    ) : availability.length === 0 ? (
                        <div className="w-full text-center py-6 text-sm text-gray-400 font-medium">해당 주간에 등록된 오픈 일정이 없습니다.</div>
                    ) : (
                        availability.map((dayData) => {
                            const d = new Date(dayData.date + 'T12:00:00');
                            const dayNames = ["일", "월", "화", "수", "목", "금", "토"];
                            const formattedDate = `${d.getMonth() + 1}/${d.getDate()} (${dayNames[d.getDay()]})`;

                            const t = new Date();
                            const todayLocal = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
                            const isToday = dayData.date === todayLocal;

                            return (
                                <div key={dayData.date} className={`min-w-[130px] flex-1 border ${isToday ? 'border-indigo-300 bg-indigo-50/50' : 'border-gray-200 bg-gray-50'} rounded-lg p-2.5 flex flex-col gap-1.5 shadow-sm`}>
                                    <span className={`text-[11px] font-black ${isToday ? 'text-indigo-700' : 'text-gray-700'} block border-b ${isToday ? 'border-indigo-100' : 'border-gray-200'} pb-1 flex justify-between`}>
                                        {formattedDate}
                                        {isToday && <span className="bg-indigo-600 text-white px-1 py-0.5 rounded-[3px] text-[9px] font-bold leading-none">TODAY</span>}
                                    </span>
                                    <div className="space-y-1 mt-0.5">
                                        {dayData.availability.length === 0 ? (
                                            <div className="text-[10px] text-gray-400 font-bold text-center py-1">일정 없음</div>
                                        ) : (
                                            dayData.availability.map(item => {
                                                let badgeClass = "bg-gray-200 text-gray-700";
                                                if (item.status === "예약 가능") badgeClass = "bg-emerald-100 text-emerald-700";
                                                if (item.status === "마감 임박") badgeClass = "bg-orange-100 text-orange-700";
                                                if (item.status === "마감") badgeClass = "bg-red-100 text-red-700";
                                                if (item.status === "출발 미정") badgeClass = "bg-yellow-100 text-yellow-700";

                                                return (
                                                    <div key={item.option} className="flex justify-between items-center text-[11px]">
                                                        <span className="font-bold text-gray-600 tracking-tight">{item.option}</span>
                                                        <span className={`px-1.5 py-0.5 rounded-[4px] font-bold ${badgeClass}`}>{item.status}</span>
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>

            {/* 2. 중단 및 하단: 데이터 테이블 컨테이너 */}
            <div className="flex-1 flex flex-col bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden relative">
                
                {/* 툴바 (검색, 날짜 필터, 신규등록) */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-4 border-b border-gray-200 gap-4 bg-gray-50/50">
                    <div className="flex flex-1 w-full gap-2 sm:max-w-3xl">
                        <div className="relative flex-1">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                            <input 
                                type="text" placeholder="예약자명, 연락처, 장소 검색..." 
                                value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none transition"
                            />
                        </div>
                        <input 
                            type="date" value={filterDate} onChange={(e) => setFilterDate(e.target.value)}
                            className="w-[140px] px-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none transition font-medium text-gray-700 caret-indigo-600 cursor-text"
                        />
                        <select 
                            value={sortFilter} 
                            onChange={e => setSortFilter(e.target.value)}
                            className="w-[190px] px-3 py-2 text-sm bg-white border border-gray-300 rounded-md focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 outline-none transition font-medium text-gray-700"
                        >
                            <option value="TODAY_LIST">⭐ 오늘 명단 (투어일)</option>
                            <option value="TOMORROW_LIST">⭐ 내일 명단 (투어일)</option>
                            <option value="TOUR_ASC">투어날짜 (오래된순서)</option>
                            <option value="TOUR_DESC">투어날짜 (최신순)</option>
                            <option value="RECEIPT_ASC">예약날짜순 (오래된순서)</option>
                            <option value="RECEIPT_DESC">예약날짜순 (최신순)</option>
                            <option value="STATUS_CONFIRMED">예약확정 (보기)</option>
                            <option value="STATUS_CANCELLED">예약취소 (보기)</option>
                            <option value="STATUS_PENDING">예약대기 (보기)</option>
                        </select>
                        {(filterDate || sortFilter !== "RECEIPT_DESC") && (
                            <button onClick={() => { setFilterDate(""); setSortFilter("RECEIPT_DESC"); }} className="px-3 text-xs font-bold text-gray-500 bg-white border border-gray-300 hover:bg-gray-100 rounded-md transition whitespace-nowrap">초기화</button>
                        )}
                    </div>
                    
                    <button onClick={() => openForm('add')} className="w-full sm:w-auto bg-indigo-600 text-white text-sm font-bold px-4 py-2 rounded-md flex items-center justify-center gap-1.5 hover:bg-indigo-700 shadow-sm transition-colors active:scale-95">
                        <Plus className="w-4 h-4" /> 새 예약 등록
                    </button>
                </div>

                {/* 테이블 (스크롤 영역) */}
                <div className="flex-1 overflow-auto bg-white relative">
                    <table className="w-full text-sm text-left whitespace-nowrap min-w-[800px]">
                        <thead className="sticky top-0 bg-gray-100/95 backdrop-blur-sm shadow-[0_1px_2px_rgba(0,0,0,0.05)] border-b border-gray-200 z-10 text-xs font-bold text-gray-600 uppercase tracking-widest">
                            <tr className="divide-x divide-gray-200">
                                <th className="px-5 py-3 text-center w-24">상태</th>
                                <th className="px-5 py-3 text-center">예약자명</th>
                                <th className="px-5 py-3 text-center w-32">투어 날짜</th>
                                <th className="px-5 py-3 text-center w-24">인원</th>
                                <th className="px-5 py-3 text-center w-28">옵션</th>
                                <th className="px-5 py-3 text-center truncate max-w-[150px]">픽업장소</th>
                                <th className="px-5 py-3 text-center">담당자 혹은 연락처</th>
                                <th className="px-5 py-3 text-center w-24">수정/취소</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                            {loading ? (
                                // 스켈레톤 로딩 (Skeleton UI)
                                Array.from({ length: 15 }).map((_, i) => (
                                    <tr key={i} className="animate-pulse bg-white divide-x divide-gray-100">
                                        <td className="px-5 py-3.5"><div className="h-4 bg-gray-200 rounded w-12"></div></td>
                                        <td className="px-5 py-3.5"><div className="h-4 bg-gray-200 rounded w-16 mx-auto"></div></td>
                                        <td className="px-5 py-3.5"><div className="h-4 bg-gray-200 rounded w-20"></div></td>
                                        <td className="px-5 py-3.5"><div className="h-4 bg-gray-200 rounded w-14 mx-auto"></div></td>
                                        <td className="px-5 py-3.5"><div className="h-4 bg-gray-200 rounded w-10"></div></td>
                                        <td className="px-5 py-3.5"><div className="h-4 bg-gray-200 rounded w-32 mx-auto"></div></td>
                                        <td className="px-5 py-3.5"><div className="h-4 bg-gray-200 rounded w-24"></div></td>
                                        <td className="px-5 py-3.5"><div className="h-6 bg-gray-200 rounded w-16 mx-auto"></div></td>
                                    </tr>
                                ))
                            ) : filteredReservations.length === 0 ? (
                                <tr>
                                    <td colSpan={8} className="px-5 py-20 text-center text-gray-500 font-medium bg-gray-50/50">
                                        조회된 예약 데이터가 없습니다. 상단의 '새 예약 등록' 버튼을 눌러주세요.
                                    </td>
                                </tr>
                            ) : (
                                filteredReservations.map(res => {
                                    const isCancelled = ['취소', '취소요청'].includes(res.status);
                                    let statusColor = "bg-gray-100 text-gray-700";
                                    if(res.status === '예약확정') statusColor = "bg-emerald-100 text-emerald-800 border-emerald-200";
                                    if(isCancelled) statusColor = "bg-red-50 text-red-600 border-red-100 line-through";

                                    return (
                                        <tr key={res.id} className={`hover:bg-indigo-50/40 transition-colors group ${isCancelled ? 'bg-red-50/10 opacity-70' : 'bg-white'} divide-x divide-gray-100`}>
                                            <td className="px-5 py-3">
                                                <span className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-[11px] font-bold border ${statusColor}`}>
                                                    {res.status}
                                                </span>
                                            </td>
                                            <td className="px-5 py-3 text-center font-bold text-gray-900">{res.name}</td>
                                            <td className="px-5 py-3 font-bold text-gray-800 tracking-tight">{res.tour_date.replace(/-/g, '.')}</td>
                                            <td className="px-5 py-3 text-center text-gray-600 text-xs font-medium">{res.pax}</td>
                                            <td className="px-5 py-3 font-bold text-indigo-700">{res.option}</td>
                                            <td className="px-5 py-3 text-center text-gray-600 truncate max-w-[200px]" title={res.pickup_location}>{res.pickup_location}</td>
                                            <td className="px-5 py-3 text-gray-600 text-xs font-medium font-mono">{res.contact}</td>
                                            <td className="px-5 py-2 text-center flex items-center justify-center gap-1.5 min-w-[100px]">
                                                {!isCancelled && (
                                                    <>
                                                        <button onClick={() => openForm('edit', res)} className="px-2.5 py-1.5 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-100 rounded transition" title="수정">수정</button>
                                                        {isAgencyCancelOpen(res.tour_date) ? (
                                                            <button onClick={() => handleCancel(res.id, res.name)} className="px-2.5 py-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-100 rounded transition" title="취소 요청">취소</button>
                                                        ) : (
                                                            <span className="px-2.5 py-1.5 text-xs font-bold text-gray-400 bg-gray-50 border border-gray-200 rounded cursor-not-allowed" title={`투어일 ${AGENCY_CANCEL_DAYS_BEFORE}일 전까지만 취소요청을 보낼 수 있습니다. 이후 취소는 오션스타로 직접 연락해 주세요.`}>취소 불가</span>
                                                        )}
                                                    </>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
                {/* 테이블 푸터 바 (카운트) */}
                <div className="bg-gray-50 border-t border-gray-200 px-4 py-2 text-xs font-bold text-gray-500 flex justify-between">
                    <span>총 {filteredReservations.length} 건</span>
                    <span>가로로 스크롤하여 더 많은 정보를 볼 수 있습니다.</span>
                </div>
            </div>

            {/* 3. 모달 / 슬라이드오버 폼 (Slide-over form) */}
            <AgencyReservationForm
                open={isFormOpen}
                mode={formMode}
                reservation={editing}
                agencyName={agencyName}
                onClose={closeForm}
                onSaved={handleSaved}
            />
        </div>
    );
}
