"use client";

import React, { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Reservation } from "@/types/reservation";
import { formatDateDisplay } from "@/lib/timeUtils";
import { Check, Search } from "lucide-react";

/**
 * 예약 내용이 서로 어긋나 사람이 확인해야 하는 건을 '확인필요' 로 모아 두는 자리.
 * (예: 상품은 1부인데 이용시각은 10:30, 부를 정할 단서가 없음)
 * 메모에 왜 확인이 필요한지 적어 두고, 대화방·파트너 사이트로 확인한 뒤 예약확정으로 닫는다.
 */
export default function NeedsCheckView() {
    const [rows, setRows] = useState<Reservation[]>([]);
    const [loading, setLoading] = useState(true);
    const [processingId, setProcessingId] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;

        (async () => {
            const { data, error } = await supabase
                .from("reservations")
                .select("*")
                .eq("status", "확인필요")
                .order("tour_date", { ascending: true })
                .limit(100);

            if (!alive) return;
            if (error) console.error("Error fetching needs-check reservations:", error.message || error);
            else setRows(data || []);
            setLoading(false);
        })();

        return () => { alive = false; };
    }, []);

    const markChecked = async (r: Reservation) => {
        if (!confirm(`${r.name} (${formatDateDisplay(r.tour_date)}) 확인 완료로 처리하고 예약확정으로 바꿀까요?`)) return;

        setProcessingId(r.id);
        const { error } = await supabase
            .from("reservations")
            .update({ status: "예약확정", is_admin_checked: true })
            .eq("id", r.id);
        setProcessingId(null);

        if (error) {
            console.error("Failed to confirm reservation:", error);
            alert("처리 중 오류가 발생했습니다.");
            return;
        }

        setRows((prev) => prev.filter((x) => x.id !== r.id));
        window.dispatchEvent(new Event("reservation_status_changed"));
    };

    if (loading) {
        return <div className="p-8 text-center text-gray-500">불러오는 중...</div>;
    }

    if (rows.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center p-12 text-gray-400 bg-gray-50 rounded-lg border border-dashed border-gray-200">
                <Check className="w-12 h-12 mb-4 text-teal-100 bg-teal-500 rounded-full p-2" />
                <p className="text-[19.8px] font-medium">확인이 필요한 예약이 없습니다.</p>
            </div>
        );
    }

    return (
        <div className="space-y-4 p-4 bg-gray-50/50 rounded-lg">
            <h2 className="text-[19.8px] font-bold text-gray-700 mb-4">확인 필요 ({rows.length}건)</h2>
            <div className="grid gap-4">
                {rows.map((r) => (
                    <div
                        key={r.id}
                        className="bg-white rounded-lg border border-gray-100 px-3 py-2 hover:bg-gray-50 transition-colors text-[15.4px] flex items-start gap-2"
                    >
                        <Search className="w-4 h-4 shrink-0 text-teal-500 mt-0.5" />
                        <div className="min-w-0 flex-1">
                            {/* 경로 · 이름 · 날짜 · 인원수 · 옵션 · 픽업장소 · 연락처 */}
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-[12.1px] text-gray-400">{r.source}</span>
                                <span className="font-bold text-gray-900">{r.name}</span>
                                <span className="font-bold text-teal-600 text-[13.2px]">{formatDateDisplay(r.tour_date)}</span>
                                <span className="text-[13.2px] text-gray-500">{r.pax}</span>
                                <span className="text-[13.2px] text-gray-400 truncate max-w-[160px]" title={r.option}>{r.option}</span>
                                <span className="text-[13.2px] text-gray-400 truncate max-w-[140px]" title={r.pickup_location}>{r.pickup_location}</span>
                                <span className="text-[13.2px] text-gray-400 truncate max-w-[110px]" title={r.contact}>{r.contact}</span>
                            </div>
                            {/* 왜 확인이 필요한지는 메모에 적혀 있다 */}
                            {r.note && <p className="mt-1 text-[13.2px] text-gray-500 break-words">{r.note}</p>}
                        </div>
                        <button
                            onClick={() => markChecked(r)}
                            disabled={processingId === r.id}
                            className="shrink-0 px-2 py-1 text-[13.2px] font-bold text-white bg-teal-600 rounded hover:bg-teal-700 disabled:opacity-50"
                        >
                            {processingId === r.id ? "처리 중..." : "확인완료"}
                        </button>
                    </div>
                ))}
            </div>
        </div>
    );
}
