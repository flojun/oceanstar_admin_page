"use client";

import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";

export type ReservationEventType =
    | "new_reservation"
    | "status_change"
    | "general_update";

export interface ReservationEvent {
    type: ReservationEventType;
    eventType: "INSERT" | "UPDATE" | "DELETE";
    payload: any;
    old?: any;
    timestamp: Date;
}

interface UseReservationRealtimeOptions {
    onEvent: (event: ReservationEvent) => void;
    onCountRefresh?: () => void;
}

// '예약대기' 는 넣지 않는다. 새로 들어올 때(INSERT)는 새 예약 알림이 울리고, 그 뒤 수정은 관리자가 정리하는 것뿐이다.
const STATUS_CHANGE_ALERTS = ["변경요청", "취소요청", "확인필요"];

export function useReservationRealtime({ onEvent, onCountRefresh }: UseReservationRealtimeOptions) {
    const onEventRef = useRef(onEvent);
    const onCountRefreshRef = useRef(onCountRefresh);

    useEffect(() => { onEventRef.current = onEvent; }, [onEvent]);
    useEffect(() => { onCountRefreshRef.current = onCountRefresh; }, [onCountRefresh]);

    useEffect(() => {
        // UPDATE 이벤트에는 이전 status 가 없다(old 에 id 만 온다). 이미 요청 상태인 예약을 기억해 두지 않으면
        // 그 예약의 인원·옵션만 고쳐도 상태가 바뀐 것처럼 매번 알림이 울린다.
        const knownStatus = new Map<string, string>();

        const channel = supabase
            .channel("admin_reservation_realtime")
            .on(
                "postgres_changes",
                { event: "*", schema: "public", table: "reservations" },
                (payload) => {
                    // Always trigger count refresh
                    onCountRefreshRef.current?.();

                    let type: ReservationEventType = "general_update";

                    if (payload.eventType === "INSERT") {
                        // Admin manual entries have is_admin_checked = true
                        // External bookings (agency/website) have is_admin_checked = false
                        if ((payload.new as any)?.is_admin_checked === false) {
                            type = "new_reservation";
                        } else {
                            type = "general_update";
                        }
                    } else if (payload.eventType === "UPDATE") {
                        const { id, status } = payload.new as { id: string; status: string };
                        if (STATUS_CHANGE_ALERTS.includes(status)) {
                            if (knownStatus.get(id) !== status) type = "status_change";
                            knownStatus.set(id, status);
                        } else {
                            knownStatus.delete(id);
                        }
                    }

                    onEventRef.current({
                        type,
                        eventType: payload.eventType as any,
                        payload: payload.new,
                        old: payload.old,
                        timestamp: new Date(),
                    });
                }
            )
            .subscribe(async (state) => {
                if (state !== "SUBSCRIBED") return;
                const { data } = await supabase.from("reservations").select("id, status").in("status", STATUS_CHANGE_ALERTS);
                data?.forEach(r => knownStatus.set(r.id, r.status));
            });

        return () => {
            supabase.removeChannel(channel);
        };
    }, []);
}
