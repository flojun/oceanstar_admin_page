"use client";

import React, { useEffect, useRef, useState } from "react";
import { Ban, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { BLOCK_REASONS, PLATFORM_LABEL, type BlockReason, type SessionBlockState } from "@/lib/sessionBlock";

const STATUS_TEXT: Record<string, string> = {
    pending: "처리 대기",
    done: "완료",
    failed: "실패",
    skipped: "건너뜀",
};

interface Props {
    date: string;
    tourId: string;
    label: string;          // 1부 / 2부 / 3부
    totalPax: number;
    state: SessionBlockState | undefined;
    disabled?: boolean;     // 지난 날짜
    onChanged: () => void;
}

/**
 * 명단보기 부별 "총 N명" 줄 오른쪽 끝의 Block 버튼.
 * Block → 사유(마감 / 모객부족 / 기타)를 고르면 그날 그 옵션을 막는다.
 * 막힌 뒤에는 사유와 "Blocked" 버튼이 보이고, Blocked 를 누르면 해제한다.
 */
export function SessionBlockButton({ date, tourId, label, totalPax, state, disabled, onChanged }: Props) {
    const [busy, setBusy] = useState(false);
    const [picking, setPicking] = useState(false);
    const boxRef = useRef<HTMLSpanElement>(null);
    const blocked = !!state?.blocked;
    const isMorning = tourId === "morning1" || tourId === "morning2";

    // 사유 선택 창 바깥을 누르면 닫는다
    useEffect(() => {
        if (!picking) return;
        const onDown = (e: MouseEvent) => {
            if (boxRef.current && !boxRef.current.contains(e.target as Node)) setPicking(false);
        };
        document.addEventListener("mousedown", onDown);
        return () => document.removeEventListener("mousedown", onDown);
    }, [picking]);

    const send = async (action: "block" | "unblock", reason?: BlockReason) => {
        setPicking(false);
        setBusy(true);
        try {
            const res = await fetch("/api/admin/session-block", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ date, tourId, action, reason }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`);
            const notes: string[] = [];
            if (json.movedCount > 0) notes.push(`이미 있던 예약 ${json.movedCount}건을 '이동필요'로 바꿨습니다.`);
            if (json.platformQueued && !json.routineFired) notes.push("마이리얼트립은 다음 정기 처리 때 반영됩니다.");
            if (notes.length) alert(notes.join("\n"));
            onChanged();
        } catch (e) {
            alert(`처리 중 오류가 발생했습니다: ${e instanceof Error ? e.message : e}`);
        } finally {
            setBusy(false);
        }
    };

    const unblock = () => {
        if (!confirm(`${date} ${label} Block을 해제하고 다시 열까요?\n(웹사이트는 바로 열리고, 마이리얼트립이 닫혀 있었다면 Claude 가 다시 엽니다.\n'이동필요'로 바뀐 손님 상태는 그대로 둡니다)`)) return;
        send("unblock");
    };

    // ── 막혀 있음: 사유 + Blocked 버튼(누르면 해제) ──
    if (blocked) {
        return (
            <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-1.5 text-xs font-bold">
                <span className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-red-700">
                    {state?.reason || "사유 없음"}
                </span>
                {isMorning && !state?.platforms.some((p) => p.action === "block") && (
                    <span
                        title="1부·2부는 마이리얼트립에서 같은 칸이라, 둘 다 Block일 때만 닫습니다. 그 전까지 이 부로 들어온 예약에는 다른 부 제안 문구를 보냅니다."
                        className="rounded-md border border-gray-200 bg-gray-50 px-2 py-1 font-semibold text-gray-500"
                    >
                        마이리얼트립 그대로 (1·2부 같은 칸)
                    </span>
                )}
                {state?.platforms
                    .filter((p) => p.action === "block")
                    .map((p) => (
                        <span
                            key={p.platform}
                            title={p.note || undefined}
                            className={cn(
                                "rounded-md border px-2 py-1 font-semibold",
                                p.status === "done" && "border-green-200 bg-green-50 text-green-700",
                                p.status === "pending" && "border-amber-200 bg-amber-50 text-amber-700",
                                p.status === "failed" && "border-red-200 bg-red-50 text-red-700",
                                p.status === "skipped" && "border-gray-200 bg-gray-50 text-gray-500",
                            )}
                        >
                            {PLATFORM_LABEL[p.platform] ?? p.platform} {STATUS_TEXT[p.status] ?? p.status}
                        </span>
                    ))}
                <button
                    type="button"
                    onClick={unblock}
                    disabled={busy || disabled}
                    title={disabled ? undefined : "누르면 Block 해제"}
                    className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-white hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                    Blocked
                </button>
            </span>
        );
    }

    // ── 열려 있음: Block 버튼 → 사유 선택 ──
    return (
        <span ref={boxRef} className="relative ml-auto inline-flex items-center">
            <button
                type="button"
                onClick={() => setPicking((v) => !v)}
                disabled={busy || disabled}
                title={`${label} (현재 ${totalPax}명)을 이 날짜에 막기`}
                className="inline-flex items-center gap-1 rounded-md border border-red-300 px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                Block
            </button>
            {picking && (
                <span className="absolute right-0 top-full z-20 mt-1 flex w-36 flex-col overflow-hidden rounded-md border border-gray-200 bg-white text-sm font-semibold text-gray-800 shadow-lg">
                    <span className="px-3 py-1.5 text-xs font-bold text-gray-400">사유 선택</span>
                    {BLOCK_REASONS.map((r) => (
                        <button
                            key={r}
                            type="button"
                            onClick={() => send("block", r)}
                            className="px-3 py-2 text-left hover:bg-red-50 hover:text-red-700"
                        >
                            {r}
                        </button>
                    ))}
                </span>
            )}
        </span>
    );
}
