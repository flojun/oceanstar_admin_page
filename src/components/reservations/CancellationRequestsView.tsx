"use client";

import React, { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Reservation } from "@/types/reservation";
import { formatDateDisplay } from "@/lib/timeUtils";
import { Check, X, AlertTriangle, Loader2 } from "lucide-react";
import { cancelTiming } from "@/lib/cancelTiming";
import { useRouter } from "next/navigation";
import { CHECK_NEEDED_STATUS, planManualPartial, planManualRestore } from "@/lib/cancelCheck";

export default function CancellationRequestsView() {
    const router = useRouter();
    const [requests, setRequests] = useState<Reservation[]>([]);
    const [loading, setLoading] = useState(true);
    const [processingId, setProcessingId] = useState<string | null>(null);

    // Modal State
    const [selectedReservation, setSelectedReservation] = useState<Reservation | null>(null);
    const [refundAmount, setRefundAmount] = useState<string>("");
    const [refundReason, setRefundReason] = useState<string>("");
    const [isModalOpen, setIsModalOpen] = useState(false);
    // 확인필요 건에서 직접 부분 취소할 인원
    const [partialCount, setPartialCount] = useState<string>("1");
    const requestIdRef = useRef<string>("");

    const fetchRequests = async () => {
        setLoading(true);
        const { data, error } = await supabase
            .from("reservations")
            .select("*")
            // 확인필요: 취소 메일은 왔지만 전체 취소인지 아직 모르는 건. 여기서 같이 처리한다.
            .in("status", ["취소요청", CHECK_NEEDED_STATUS])
            .order("created_at", { ascending: false })
            .limit(100);

        if (error) {
            console.error("Error fetching cancellation requests:", error.message || error);
        } else {
            setRequests(data || []);
        }
        setLoading(false);
    };

    useEffect(() => {
        fetchRequests();
    }, []);

    const openProcessModal = (reservation: Reservation) => {
        setSelectedReservation(reservation);
        // 재시도해도 같은 값을 보내야 이중 환불이 안 난다. 모달을 열 때 한 번만 만든다.
        requestIdRef.current = crypto.randomUUID();

        let defaultAmount = "";
        if (reservation.expected_refund != null) {
            const amountNum = Number(reservation.expected_refund);
            defaultAmount = reservation.currency === 'USD' 
                ? amountNum.toFixed(2) 
                : Math.floor(amountNum).toString();
        }

        setRefundAmount(defaultAmount);
        setRefundReason("고객 요청으로 인한 취소");
        setPartialCount("1");
        setIsModalOpen(true);
    };

    const handleProcessCancellation = async () => {
        if (!selectedReservation) return;

        const target = selectedReservation;
        setProcessingId(target.id);

        const originalRequests = [...requests];

        try {
            if (target.payment_intent_id) {
                // Stripe 결제 건. 서버가 승인 취소 또는 환불을 실행하고
                // status/note 까지 쓴다. 화면에서 DB를 직접 건드리지 않는다.
                const amount = Number(refundAmount);
                const res = await fetch("/api/admin/refund", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        order_id: target.order_id,
                        amount: Number.isFinite(amount) && amount > 0 ? amount : undefined,
                        reason: refundReason,
                        requestId: requestIdRef.current,
                    }),
                });
                const json = await res.json();
                if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);

                setRequests(prev => prev.filter(r => r.id !== target.id));
                setIsModalOpen(false);
                alert(json.mode === "canceled"
                    ? "결제 승인이 취소되었습니다. (수수료 없음)"
                    : "환불 처리가 완료되었습니다.");
            } else {
                // Stripe 결제가 아닌 예약(마이리얼트립 등). 돈은 수기로 옮기고
                // 여기서는 기록만 남긴다.
                const currencySymbol = target.currency === 'USD' ? '$' : '₩';
                const newNote = `${target.note || ""} [취소처리(수기환불): ${new Date().toLocaleDateString()} / 환불: ${currencySymbol}${refundAmount || '0'} / 사유: ${refundReason}]`.trim();

                const { error } = await supabase
                    .from("reservations")
                    .update({ status: "취소", note: newNote, check_reason: null, status_before_check: null, check_result: null })
                    .eq("id", target.id);
                if (error) throw error;

                setRequests(prev => prev.filter(r => r.id !== target.id));
                setIsModalOpen(false);
                alert("취소 처리가 완료되었습니다. (환불은 수기로 진행해주세요)");
            }

            window.dispatchEvent(new Event("reservation_status_changed"));
        } catch (error) {
            console.error("Error processing cancellation:", error);
            alert(error instanceof Error ? `처리 실패: ${error.message}` : "처리 중 오류가 발생했습니다.");
            setRequests(originalRequests);
        } finally {
            setProcessingId(null);
            setSelectedReservation(null);
        }
    };

    /** 확인필요 건: 일부만 취소. 인원은 그대로, 기타사항에 "(n명 취소)" 를 남기고 원래 상태로 돌린다. */
    const handleManualPartial = async () => {
        if (!selectedReservation) return;
        const target = selectedReservation;
        const n = Number(partialCount);
        const update = planManualPartial({
            status: target.status, pax: target.pax ?? null, note: target.note ?? null, tour_date: target.tour_date ?? null,
            check_attempts: target.check_attempts ?? 0, status_before_check: target.status_before_check ?? null,
        }, n);
        if (!update) {
            alert(`취소 인원은 1명 이상, 현재 인원(${target.pax})보다 적어야 합니다. 전원 취소면 '전체 취소'로 처리해 주세요.`);
            return;
        }
        setProcessingId(target.id);
        try {
            const { error } = await supabase.from("reservations").update(update).eq("id", target.id);
            if (error) throw error;
            setRequests(prev => prev.filter(r => r.id !== target.id));
            setIsModalOpen(false);
            window.dispatchEvent(new Event("reservation_status_changed"));
            alert(`${n}명 취소로 기록했습니다. 인원(${target.pax})은 그대로이고 상태는 ${update.status} 입니다. 인원을 줄여야 하면 예약 표에서 고쳐 주세요. 환불은 수기로 진행해주세요.`);
        } catch (error) {
            alert(error instanceof Error ? `처리 실패: ${error.message}` : "처리 중 오류가 발생했습니다.");
        } finally {
            setProcessingId(null);
            setSelectedReservation(null);
        }
    };

    /** 확인필요 건: 인원·상태가 맞다고 확인됨(부분취소 자동 조정 확인, 또는 취소 아님). 원래 상태로. */
    const handleManualRestore = async () => {
        if (!selectedReservation) return;
        const target = selectedReservation;
        const update = planManualRestore({
            status: target.status, pax: target.pax ?? null, note: target.note ?? null, tour_date: target.tour_date ?? null,
            check_attempts: target.check_attempts ?? 0, status_before_check: target.status_before_check ?? null,
        });
        setProcessingId(target.id);
        try {
            const { error } = await supabase.from("reservations").update(update).eq("id", target.id);
            if (error) throw error;
            setRequests(prev => prev.filter(r => r.id !== target.id));
            setIsModalOpen(false);
            window.dispatchEvent(new Event("reservation_status_changed"));
        } catch (error) {
            alert(error instanceof Error ? `처리 실패: ${error.message}` : "처리 중 오류가 발생했습니다.");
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
                <Check className="w-12 h-12 mb-4 text-green-100 bg-green-500 rounded-full p-2" />
                <p className="text-lg font-medium">현재 들어온 취소 요청이 없습니다.</p>
            </div>
        );
    }

    return (
        <div className="space-y-4 p-4 bg-gray-50/50 rounded-lg">
            <h2 className="text-lg font-bold text-gray-700 mb-4">취소 요청 · 확인필요 목록 ({requests.length}건)</h2>
            <div className="grid gap-4">
                {requests.map((request) => (
                    <div 
                        key={request.id} 
                        onClick={() => openProcessModal(request)}
                        className="bg-white rounded-lg border border-gray-100 p-3 hover:bg-gray-50 transition-colors text-sm flex flex-col gap-2 cursor-pointer group"
                    >
                        {/* Top Row */}
                        <div className="flex items-start gap-2">
                            <button
                                onClick={(e) => { e.stopPropagation(); openProcessModal(request); }}
                                className="shrink-0 text-gray-300 group-hover:text-orange-500 transition-colors mt-0.5"
                                title="취소 처리"
                            >
                                <X className="w-4 h-4" />
                            </button>
                            <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-bold text-gray-900">{request.name}</span>
                                <span className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${request.status === CHECK_NEEDED_STATUS ? "bg-amber-100 text-amber-800" : "bg-orange-50 text-orange-600"}`}>{request.status}</span>
                                <span className="text-[11px] text-gray-400">{request.source}</span>
                                <span className="text-xs text-gray-500">{formatDateDisplay(request.tour_date)}</span>
                                <span className="text-xs text-gray-500">{request.pax}</span>
                                <span className="text-xs text-gray-400 truncate max-w-[120px]" title={request.contact}>{request.contact}</span>
                            </div>
                        </div>

                        {request.status === CHECK_NEEDED_STATUS && request.check_reason && (
                            <p className="ml-6 pl-2 text-xs text-amber-800 bg-amber-50 rounded px-2 py-1">🔎 {request.check_reason}</p>
                        )}

                        {/* Bottom Row */}
                        <div className="flex flex-row items-center justify-between ml-6 pl-2 border-l-2 border-gray-100 mt-1 gap-2">
                            <span className="text-xs text-gray-500 line-clamp-2 leading-relaxed" title={request.note || "기타 사유 없음"}>
                                <span className="mr-1">📝</span> {request.note || "기타 사유 없음"}
                            </span>
                            <button
                                onClick={(e) => { e.stopPropagation(); openProcessModal(request); }}
                                className="shrink-0 text-[11px] font-bold px-2.5 py-1.5 bg-red-50 text-red-600 rounded hover:bg-red-100 transition-colors flex items-center gap-1"
                            >
                                취소 처리
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            {/* Refund Process Modal */}
            {isModalOpen && selectedReservation && (
                <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                    <div className="bg-white rounded-lg shadow-xl w-full max-w-md max-h-full flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
                        <div className="shrink-0 bg-red-50 px-6 py-4 border-b border-red-100">
                            <h3 className="text-lg font-bold text-red-800 flex items-center gap-2">
                                <AlertTriangle className="w-5 h-5" />
                                취소 처리 및 환불
                            </h3>
                        </div>
                        <div className="p-6 space-y-4 overflow-y-auto min-h-0">
                            <div className="bg-gray-50 p-4 rounded text-sm space-y-1.5 border border-gray-100">
                                <div className="flex items-center justify-between mb-1">
                                    <p><span className="font-bold w-20 inline-block text-gray-500">예약자:</span> <span className="font-semibold text-gray-900">{selectedReservation.name}</span></p>
                                    {selectedReservation.order_id && (
                                        <p><span className="font-bold text-gray-500">예약 번호:</span> <span className="font-mono bg-white px-1.5 py-0.5 rounded border border-gray-200">{selectedReservation.order_id}</span></p>
                                    )}
                                </div>
                                <p><span className="font-bold w-20 inline-block text-gray-500">예약일:</span> {selectedReservation.tour_date}</p>
                                {(() => {
                                    const timing = cancelTiming(selectedReservation.created_at, selectedReservation.cancel_requested_at);
                                    return (
                                        <>
                                            {timing.bookedAt && (
                                                <p><span className="font-bold w-20 inline-block text-gray-500">예약시각:</span> {timing.bookedAt} 하와이</p>
                                            )}
                                            <p className={timing.withinGracePeriod ? "text-orange-600 font-bold" : ""}>
                                                <span className="font-bold w-20 inline-block text-gray-500">취소요청:</span>
                                                {timing.requestedAt ? `${timing.requestedAt} 하와이 · 예약 ${timing.hoursAfterBooking}시간 후` : "기록 없음"}
                                                {timing.withinGracePeriod && " ⚠ 24시간 이내"}
                                            </p>
                                        </>
                                    );
                                })()}
                                <p><span className="font-bold w-20 inline-block text-gray-500">인원수:</span> {selectedReservation.pax}</p>
                                <p><span className="font-bold w-20 inline-block text-gray-500">옵션:</span> {selectedReservation.option}</p>
                                <p className="flex items-start">
                                    <span className="font-bold w-20 shrink-0 inline-block text-gray-500">픽업장소:</span> 
                                    <span className="break-words">{selectedReservation.pickup_location}</span>
                                </p>
                                {selectedReservation.note && (
                                    <div className="mt-3 pt-3 border-t border-gray-200">
                                        <p className="font-bold text-gray-500 mb-1.5">기타 정보 / 진행 상황:</p>
                                        <p className="whitespace-pre-wrap text-gray-600 leading-relaxed text-xs p-2.5 bg-white rounded border border-gray-200">{selectedReservation.note}</p>
                                    </div>
                                )}
                            </div>

                            {selectedReservation.status === CHECK_NEEDED_STATUS && (
                                <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-3 space-y-2">
                                    <p className="font-bold">확인필요 — 전체 취소인지 아직 모르는 예약이에요. 명단에는 남아 있어요.</p>
                                    {selectedReservation.check_reason && <p>{selectedReservation.check_reason}</p>}
                                    <div className="flex items-center gap-2 pt-1">
                                        <span>일부만 취소:</span>
                                        <input
                                            type="number" min="1" step="1" value={partialCount}
                                            onChange={(e) => setPartialCount(e.target.value)}
                                            className="w-16 px-2 py-1 border border-amber-300 rounded"
                                        />
                                        <span>명</span>
                                        <button
                                            onClick={handleManualPartial}
                                            disabled={processingId === selectedReservation.id}
                                            className="ml-auto px-3 py-1 bg-amber-600 text-white font-bold rounded hover:bg-amber-700 disabled:opacity-50"
                                        >
                                            부분 취소
                                        </button>
                                    </div>
                                    <button
                                        onClick={handleManualRestore}
                                        disabled={processingId === selectedReservation.id}
                                        className="w-full px-3 py-1.5 bg-white border border-amber-300 text-amber-800 font-bold rounded hover:bg-amber-100 disabled:opacity-50"
                                    >
                                        확인 완료 · 원래 상태로 ({selectedReservation.status_before_check || "예약확정"})
                                    </button>
                                    <p className="text-amber-700">전원 취소면 아래 환불 칸을 채우고 &lsquo;전체 취소&rsquo;를 눌러 주세요.</p>
                                </div>
                            )}

                            {selectedReservation.payment_intent_id && !selectedReservation.captured_at && (
                                <p className="text-xs text-green-800 bg-green-50 border border-green-200 rounded p-3 leading-relaxed">
                                    이 예약은 아직 결제가 확정되지 않았습니다(승인 상태).
                                    지금 처리하면 <b>수수료 없이</b> 카드 승인이 즉시 해제됩니다.
                                </p>
                            )}
                            {!selectedReservation.payment_intent_id && (
                                <p className="text-xs text-gray-600 bg-gray-100 border border-gray-200 rounded p-3">
                                    Stripe 결제 건이 아닙니다. 상태와 메모만 기록되며 <b>환불은 수기로</b> 진행해주세요.
                                </p>
                            )}

                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">
                                    환불 금액 {selectedReservation.payment_intent_id ? "(비우면 전액)" : "(기록용)"}
                                </label>
                                <div className="relative">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-bold">
                                        {selectedReservation.currency === 'USD' ? '$' : '₩'}
                                    </span>
                                    <input
                                        type="number"
                                        step={selectedReservation.currency === 'USD' ? '0.01' : '1'}
                                        min="0"
                                        value={refundAmount}
                                        onChange={(e) => setRefundAmount(e.target.value)}
                                        placeholder="환불 금액 입력"
                                        className="w-full pl-8 pr-4 py-2 border border-gray-300 rounded focus:ring-2 focus:ring-red-500 focus:border-red-500 outline-none"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-1">취소 사유 / 메모</label>
                                <textarea
                                    value={refundReason}
                                    onChange={(e) => setRefundReason(e.target.value)}
                                    className="w-full px-4 py-2 border border-gray-300 rounded focus:ring-2 focus:ring-red-500 focus:border-red-500 outline-none h-24 resize-none"
                                    placeholder="취소 사유를 입력하세요"
                                ></textarea>
                            </div>
                        </div>
                        <div className="shrink-0 bg-gray-50 px-6 py-4 flex justify-end gap-2 border-t border-gray-100">
                            <button
                                onClick={() => setIsModalOpen(false)}
                                disabled={processingId === selectedReservation.id}
                                className="px-4 py-2 text-gray-600 font-medium hover:bg-gray-100 rounded disabled:opacity-50"
                            >
                                닫기
                            </button>
                            <button
                                onClick={handleProcessCancellation}
                                disabled={processingId === selectedReservation.id}
                                className="px-4 py-2 bg-red-600 text-white font-bold rounded hover:bg-red-700 flex items-center gap-2 disabled:opacity-50"
                            >
                                {processingId === selectedReservation.id
                                    ? <Loader2 className="w-4 h-4 animate-spin" />
                                    : <Check className="w-4 h-4" />}
                                {selectedReservation.payment_intent_id && !selectedReservation.captured_at
                                    ? "결제 취소 (수수료 없음)"
                                    : selectedReservation.payment_intent_id ? "환불 실행"
                                        : selectedReservation.status === CHECK_NEEDED_STATUS ? "전체 취소" : "처리 완료"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
