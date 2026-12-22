"use client";

import React, { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Reservation } from "@/types/reservation";
import { formatDateDisplay } from "@/lib/timeUtils";
import { readRescheduleChange } from "@/lib/rescheduleNote";
import { Check, X, AlertTriangle, CalendarRange } from "lucide-react";
import { useRouter } from "next/navigation";

export default function RescheduleRequestsView() {
    const router = useRouter();
    const [requests, setRequests] = useState<Reservation[]>([]);
    const [loading, setLoading] = useState(true);
    const [processingId, setProcessingId] = useState<string | null>(null);

    // Modal State
    const [selectedReservation, setSelectedReservation] = useState<Reservation | null>(null);
    const [newDate, setNewDate] = useState<string>("");
    const [newPickup, setNewPickup] = useState<string>("");
    const [isModalOpen, setIsModalOpen] = useState(false);

    const fetchRequests = async () => {
        setLoading(true);
        const { data, error } = await supabase
            .from("reservations")
            .select("*")
            .eq("status", "변경요청")
            .order("created_at", { ascending: false })
            .limit(100);

        if (error) {
            console.error("Error fetching reschedule requests:", error.message || error);
        } else {
            setRequests(data || []);
        }
        setLoading(false);
    };

    useEffect(() => {
        fetchRequests();
    }, []);

    // 손님이 낸 요청은 아직 안 옮겨진 상태, OTA 변경은 이미 반영된 상태로 들어온다.
    // readRescheduleChange 가 둘을 같은 "from ➜ to" 로 맞춰 준다.
    const changeOf = (r: Reservation) => readRescheduleChange(r.note, r.tour_date, r.pickup_location);

    // 칸마다 변경 전·후. 표식에 옛 값이 없는 칸(손님 요청·옛 표식)은 안 바뀐 걸로 본다.
    const fieldsOf = (r: Reservation) => {
        const c = changeOf(r);
        const o = c.fromOther;
        const rows: [string, string | null | undefined, string | null | undefined][] = [
            ["날짜", c.fromDate, c.toDate],
            ["옵션", o.option, r.option],
            ["인원", o.pax, r.pax],
            ["픽업", c.fromPickup, c.toPickup],
            ["예약자명", o.name, r.name],
            ["연락처", o.contact, r.contact],
        ];
        return rows.map(([label, from, to]) => {
            const before = from ?? to ?? "";
            const after = to ?? "";
            const show = (v: string) => (label === "날짜" ? formatDateDisplay(v) : v) || "-";
            return { label, from: show(before), to: show(after), changed: before !== after };
        });
    };

    const openProcessModal = (reservation: Reservation) => {
        setSelectedReservation(reservation);
        const change = changeOf(reservation);
        setNewDate(change.toDate);
        setNewPickup(change.toPickup);
        setIsModalOpen(true);
    };

    const handleApprove = async () => {
        if (!selectedReservation) return;

        setProcessingId(selectedReservation.id);

        try {
            const res = await fetch('/api/admin/approve-reschedule', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    reservation_id: selectedReservation.id,
                    new_date: newDate,
                    new_pickup: newPickup,
                    current_note: selectedReservation.note
                })
            });

            const data = await res.json();

            if (!res.ok) {
                alert(`요류 발생: \n${data.error}`);
            } else {
                alert(`승인 처리되었습니다.\n\n(발송 예정 스니펫)\n${data.notificationTriggered}`);
                // Remove from local list to trigger UI update instantly
                setRequests(prev => prev.filter(r => r.id !== selectedReservation.id));
                window.dispatchEvent(new Event("reservation_status_changed"));
                setIsModalOpen(false);
            }

        } catch (error) {
            console.error("Error processing reschedule approval:", error);
            alert("처리 중 네트워크 오류가 발생했습니다.");
        } finally {
            setProcessingId(null);
            setSelectedReservation(null);
        }
    };

    if (loading) {
        return <div className="p-8 text-center text-gray-500">불러오는 중...</div>;
    }

    if (requests.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-gray-400 bg-gray-50 rounded-lg border border-dashed border-gray-200">
                <Check className="w-12 h-12 mb-4 text-blue-100 bg-blue-500 rounded-full p-2" />
                <p className="text-lg font-medium">현재 들어온 변경 요청이 없습니다.</p>
            </div>
        );
    }

    return (
        <div className="space-y-4 p-4 bg-gray-50/50 rounded-lg">
            <h2 className="text-lg font-bold text-gray-700 mb-4">변경 요청 목록 ({requests.length}건)</h2>
            <div className="grid gap-4">
                {requests.map((request) => {
                    const change = changeOf(request);
                    const changed = fieldsOf(request).filter((f) => f.changed);
                    return (
                        <div 
                            key={request.id} 
                            onClick={() => openProcessModal(request)}
                            className="bg-white rounded-lg border border-gray-100 px-3 py-2 hover:bg-gray-50 transition-colors text-sm flex items-start gap-2 cursor-pointer group"
                        >
                            <button
                                onClick={(e) => { e.stopPropagation(); openProcessModal(request); }}
                                className="shrink-0 text-gray-300 group-hover:text-blue-500 transition-colors mt-0.5"
                                title="변경 승인"
                            >
                                <CalendarRange className="w-4 h-4" />
                            </button>
                            <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-bold text-gray-900">{request.name}</span>
                                <span className="text-[11px] px-1.5 py-0.5 rounded font-medium bg-blue-50 text-blue-700">변경요청</span>
                                {change.applied && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded font-medium bg-amber-50 text-amber-700" title="OTA 에서 이미 확정된 변경이라 날짜는 반영해 두었습니다">반영됨</span>
                                )}
                                <span className="text-[11px] text-gray-400">{request.source}</span>
                                <span className="text-xs text-gray-500">{formatDateDisplay(request.tour_date)} {request.option} {request.pax}</span>
                                <div className="basis-full flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                                    {changed.length === 0 ? (
                                        <span className="text-gray-400">바뀐 칸 없음 — 메모를 확인하세요</span>
                                    ) : changed.map((f) => (
                                        <span key={f.label} className="whitespace-nowrap">
                                            <span className="text-gray-400 mr-1">{f.label}</span>
                                            <span className="text-gray-500 line-through">{f.from}</span>
                                            <span className="text-blue-500 font-bold mx-1">➜</span>
                                            <span className="font-bold text-blue-600">{f.to}</span>
                                        </span>
                                    ))}
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Approve Process Modal */}
            {isModalOpen && selectedReservation && (
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                    <div className="bg-white rounded-lg shadow-xl w-full max-w-lg max-h-full flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
                        <div className="shrink-0 bg-blue-50 px-6 py-4 border-b border-blue-100">
                            <h3 className="text-lg font-bold text-blue-800 flex items-center gap-2">
                                <AlertTriangle className="w-5 h-5" />
                                예약 일정/픽업 변경 승인
                            </h3>
                        </div>
                        <div className="p-6 space-y-4 overflow-y-auto min-h-0">
                            <table className="w-full text-sm border border-gray-200 rounded overflow-hidden">
                                <thead className="bg-gray-50 text-xs text-gray-500">
                                    <tr>
                                        <th className="px-3 py-2 text-left w-20">항목</th>
                                        <th className="px-3 py-2 text-left">변경 전</th>
                                        <th className="px-3 py-2 text-left text-blue-600">
                                            {changeOf(selectedReservation).applied ? "변경 후 (이미 반영됨)" : "변경 희망"}
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {fieldsOf(selectedReservation).map((f) => (
                                        <tr key={f.label} className={`border-t border-gray-100 ${f.changed ? "bg-blue-50" : "text-gray-400"}`}>
                                            <td className="px-3 py-2 font-bold text-xs text-gray-500">{f.label}</td>
                                            <td className={`px-3 py-2 ${f.changed ? "text-gray-500 line-through" : ""}`}>{f.from}</td>
                                            <td className={`px-3 py-2 ${f.changed ? "font-bold text-blue-700" : ""}`}>{f.to}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>

                            {/* OTA·여행사 변경은 이미 그 내용으로 옮겨 둔 상태다. 승인은 '확인했다' 는 도장이다. */}
                            <p className="text-xs text-blue-600 font-bold">
                                {changeOf(selectedReservation).applied
                                    ? "※ OTA·여행사에서 바뀐 변경이라 내용은 이미 반영되어 있습니다. [승인 완료] 를 누르면 정원을 확인한 뒤 예약확정으로 닫습니다."
                                    : "※ [승인 완료] 클릭 시, 백엔드에서 오버부킹 여부를 자동으로 검사합니다. 잔여 좌석이 충분할 경우에만 시스템에 반영됩니다."}
                            </p>
                        </div>
                        
                        <div className="shrink-0 bg-gray-50 px-6 py-4 flex justify-end gap-2 border-t border-gray-100">
                            <button
                                onClick={() => setIsModalOpen(false)}
                                className="px-4 py-2 text-gray-600 font-medium hover:bg-gray-100 rounded"
                            >
                                닫기
                            </button>
                            <button
                                onClick={handleApprove}
                                disabled={processingId === selectedReservation.id}
                                className="px-4 py-2 bg-blue-600 text-white font-bold rounded hover:bg-blue-700 flex items-center gap-2 disabled:opacity-50"
                            >
                                {processingId === selectedReservation.id ? "처리 중..." : <><Check className="w-4 h-4" /> 승인 완료</>}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
