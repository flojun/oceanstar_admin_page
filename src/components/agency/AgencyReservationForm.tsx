"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { Reservation, ReservationStatus } from "@/types/reservation";
import { createAgencyReservation, updateAgencyReservation, cancelAgencyReservation, getAgencyAvailabilityWeekly } from "@/actions/agency";
import { PICKUP_LOCATIONS } from "@/constants/pickupLocations";
import { isAgencyCancelOpen, agencyDayRuleError } from "@/lib/timeUtils";
import { stripRescheduleMarkers } from "@/lib/rescheduleNote";
import { usePickupTimes, pickupWithTime } from "@/components/agency/agencyData";

/**
 * 여행사 예약 등록·수정 패널. 예약관리와 명단보기가 같은 패널을 쓴다.
 * (예전엔 예약관리 페이지 안에만 있었다.)
 */

const emptyForm = {
    name: "",
    tour_date: "",
    adults: 2,
    children: 0,
    infants: 0,
    option: "1부",
    pickup_location: "",
    contact: "",
    note: "",
};
type FormState = typeof emptyForm;

// 픽업은 PICKUP_LOCATIONS 목록에서만 고른다 (직접 입력 없음)
const isListedPickup = (v: string) => (PICKUP_LOCATIONS as readonly string[]).includes(v);

// 저장할 때 메모 앞에 붙이는 인원 표기: "(성2)", "(성2, 아1)", "(성2, 아1, 유1)".
// 예전 파서는 "(성2, 아0, 유0)" 세 칸짜리만 알아서, 실제 저장된 짧은 표기를 못 읽고
// 인원을 성인 2명으로 열어 버렸다(그대로 저장하면 인원이 2명으로 바뀌고 표기가 겹쳤다).
const PAX_PREFIX = /\(성(\d+)(?:,\s*아(\d+))?(?:,\s*유(\d+))?\)\s*/;

/** 메모 앞의 인원 표기를 인원 칸으로 되돌린다. 표기가 없으면 pax("4명")를 성인으로 본다 */
function formFromReservation(res: Reservation): FormState {
    const match = res.note?.match(PAX_PREFIX);
    const totalPax = parseInt((res.pax || "").replace(/[^0-9]/g, ""), 10);
    const a = match ? parseInt(match[1]) : (Number.isFinite(totalPax) && totalPax > 0 ? totalPax : 2);
    const c = match?.[2] ? parseInt(match[2]) : 0;
    const i = match?.[3] ? parseInt(match[3]) : 0;
    return {
        name: res.name || "",
        tour_date: res.tour_date || "",
        adults: a,
        children: c,
        infants: i,
        // 예전에 '선셋' 으로 저장된 건도 선셋(=3부) 칸이 선택돼 열리게
        option: res.option === "선셋" ? "3부" : (res.option || "1부"),
        pickup_location: res.pickup_location || "",
        contact: res.contact || "",
        // 인원 표기와 변경요청 표식([변경반영] …)은 여행사에게 메모로 보이지 않게 뗀다
        note: stripRescheduleMarkers(res.note).replace(new RegExp(PAX_PREFIX.source, "g"), "").trim(),
    };
}

type FormProps = {
    open: boolean;
    mode: "add" | "edit";
    reservation?: Reservation | null;
    agencyName: string;
    onClose: () => void;
    onSaved: () => void;
};

/** 그 날짜에 여행사 사이트 기준 '마감' 인 부 목록 ("1부", "2부", "3부"). 날짜가 없거나 조회 실패면 빈 목록 */
function useClosedOptions(tourDate: string): string[] {
    const [closed, setClosed] = useState<{ date: string; options: string[] }>({ date: "", options: [] });
    useEffect(() => {
        if (!tourDate) return;
        let alive = true;
        getAgencyAvailabilityWeekly(tourDate, tourDate).then(result => {
            if (!alive) return;
            const day = result.success && "data" in result ? result.data?.find(d => d.date === tourDate) : undefined;
            const options = day?.availability.filter(a => a.status === "마감").map(a => a.option) ?? [];
            setClosed({ date: tourDate, options });
        }).catch(() => { /* 조회 실패해도 저장 때 서버가 정원을 다시 확인한다 */ });
        return () => { alive = false; };
    }, [tourDate]);
    return closed.date === tourDate ? closed.options : [];
}

export function AgencyReservationForm(props: FormProps) {
    if (!props.open) return null;
    // 열 때마다(그리고 다른 예약을 열 때마다) 새로 마운트해 그 예약 값으로 시작한다.
    const key = props.mode === "edit" && props.reservation ? props.reservation.id : "new";
    return <FormPanel key={key} {...props} />;
}

function FormPanel({ mode, reservation, agencyName, onClose, onSaved }: FormProps) {
    const [formData, setFormData] = useState<FormState>(() =>
        mode === "edit" && reservation ? formFromReservation(reservation) : emptyForm);
    const [formLoading, setFormLoading] = useState(false);
    const isSubmitting = useRef(false);
    const pickupTimes = usePickupTimes();
    // 옛 예약의 목록 밖 픽업(예: '소화전')은 그대로 고를 수 있게 남겨 둔다
    const originalPickup = (mode === "edit" && reservation?.pickup_location) || "";
    const legacyPickup = originalPickup && !isListedPickup(originalPickup) ? originalPickup : "";

    // 고른 날짜에 '마감' 인 부. 그 부는 옵션에서 고를 수 없다 (정원은 서버의 여행사 정원).
    const closedOptions = useClosedOptions(formData.tour_date);
    // 수정 중인 예약의 원래 날짜·부는 그 예약이 이미 자리를 차지하고 있으므로 마감이어도 그대로 둔다.
    const originalOption = reservation?.option === "선셋" ? "3부" : reservation?.option;
    const isClosed = (option: string) =>
        closedOptions.includes(option)
        && !(mode === "edit" && formData.tour_date === reservation?.tour_date && option === originalOption);
    const selectedClosed = isClosed(formData.option);

    // 패널이 떠 있는 동안 배경 스크롤을 막는다 (모바일 사파리 등).
    useEffect(() => {
        document.body.style.overflow = "hidden";
        return () => { document.body.style.overflow = "auto"; };
    }, []);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const dateOrOptionChanged = mode === "add"
            || formData.tour_date !== reservation?.tour_date
            || formData.option !== (reservation?.option === "선셋" ? "3부" : reservation?.option);
        const dayErr = dateOrOptionChanged ? agencyDayRuleError(formData.tour_date, formData.option) : null;
        if (dateOrOptionChanged && selectedClosed) {
            alert("선택하신 날짜의 해당 시간은 마감되었습니다. 다른 날짜나 시간을 선택해 주세요.");
            return;
        }
        if (dayErr) {
            alert(dayErr);
            return;
        }
        const pickup = formData.pickup_location.trim();
        if (!pickup) {
            alert("픽업 위치를 선택해 주세요.");
            return;
        }
        if (isSubmitting.current) return;
        isSubmitting.current = true;
        setFormLoading(true);

        const totalPax = formData.adults + formData.children + formData.infants;
        const parts = [`성${formData.adults}`];
        if (formData.children > 0) parts.push(`아${formData.children}`);
        if (formData.infants > 0) parts.push(`유${formData.infants}`);
        const paxBreakdown = `(${parts.join(", ")}) `;
        const finalNote = formData.note ? `${paxBreakdown}${formData.note}` : paxBreakdown.trimEnd();

        // status·receipt_date 는 서버가 무시하고 직접 정한다(pickAgencyEditable).
        const payload = {
            source: agencyName,
            name: formData.name,
            tour_date: formData.tour_date,
            pax: `${totalPax}명`,
            option: formData.option,
            pickup_location: formData.pickup_location,
            contact: formData.contact,
            note: finalNote,
            status: "예약확정" as ReservationStatus,
            receipt_date: new Date().toISOString().split("T")[0],
            is_reconfirmed: false,
        };

        const result = mode === "add"
            ? await createAgencyReservation(payload)
            : reservation
                ? await updateAgencyReservation(reservation.id, payload)
                : undefined;

        if (result?.success) {
            alert(
                mode === "add" ? "성공적으로 예약이 등록되었습니다."
                    : "unchanged" in result && result.unchanged ? "바뀐 내용이 없습니다."
                        : "수정 내용이 접수되었습니다.\n오션스타 확인 후 '예약확정'으로 바뀝니다. (그 전까지 상태: 변경요청)"
            );
            onClose();
            onSaved();
        } else {
            alert(`오류가 발생했습니다: ${result?.error}`);
        }
        setFormLoading(false);
        isSubmitting.current = false;
    };

    const isTamis = agencyName.includes("타미스");

    return (
        <div className="fixed inset-0 z-50 flex justify-end">
            <div className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm transition-opacity animate-in fade-in" onClick={onClose}></div>

            <div className="relative w-full max-w-md h-full bg-white shadow-2xl flex flex-col animate-in slide-in-from-right duration-300 border-l border-gray-200">
                <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/80">
                    <div>
                        <h2 className="text-lg font-bold text-gray-900">{mode === "add" ? "새 예약 등록" : "예약 정보 수정"}</h2>
                        <p className="text-xs text-gray-500 mt-0.5">선택한 날짜의 인원 마감을 주의하세요.</p>
                    </div>
                    <button type="button" onClick={onClose} className="text-gray-400 hover:text-gray-900 p-1.5 rounded-full hover:bg-gray-200 transition">
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-6 scroll-smooth custom-scrollbar">
                    <form id="reservation-form" onSubmit={handleSubmit} className="space-y-5">
                        <div className="space-y-1">
                            <label className="block text-sm font-bold text-gray-700">여행사명 (고정)</label>
                            <input readOnly value={agencyName} className="w-full text-sm p-3 border border-gray-200 bg-gray-100 text-gray-500 rounded-lg outline-none cursor-not-allowed" />
                        </div>
                        <div className="space-y-1">
                            <label className="block text-sm font-bold text-gray-700">예약자명 <span className="text-red-500">*</span></label>
                            <input required value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })}
                                placeholder="대표자 이름 (예: 홍길동)"
                                className="w-full text-sm p-3 border border-gray-300 rounded-lg focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition" />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1">
                                <label className="block text-sm font-bold text-gray-700">투어 날짜 <span className="text-red-500">*</span></label>
                                <input required type="date" value={formData.tour_date} onChange={e => {
                                        const err = agencyDayRuleError(e.target.value, formData.option);
                                        if (err) { alert(err); return; }
                                        setFormData({ ...formData, tour_date: e.target.value });
                                    }}
                                    className="w-full text-sm font-medium p-3 border border-gray-300 rounded-lg focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition caret-indigo-600 cursor-text" />
                                <p className="text-[11px] text-gray-500">일요일 불가 · 선셋은 월~목만</p>
                            </div>
                            <div className="space-y-1">
                                <label className="block text-sm font-bold text-gray-700">투어 옵션 <span className="text-red-500">*</span></label>
                                <select value={formData.option} onChange={e => {
                                        const err = agencyDayRuleError(formData.tour_date, e.target.value);
                                        if (err) { alert(err); return; }
                                        setFormData({ ...formData, option: e.target.value });
                                    }}
                                    className="w-full text-sm font-medium p-3 border border-gray-300 rounded-lg focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition bg-white"
                                >
                                    <option value="1부" disabled={isClosed("1부")}>{isClosed("1부") ? "1부 (마감)" : "1부"}</option>
                                    <option value="2부" disabled={isClosed("2부")}>{isClosed("2부") ? "2부 (마감)" : "2부"}</option>
                                    {/* 창에는 '선셋', DB 에는 '3부' (actions/agency.ts toDbOption 설명 참고) */}
                                    <option value="3부" disabled={isClosed("3부") || (!!agencyDayRuleError(formData.tour_date, "3부") && !agencyDayRuleError(formData.tour_date, "1부"))}>
                                        {agencyDayRuleError(formData.tour_date, "3부") && !agencyDayRuleError(formData.tour_date, "1부") ? "선셋 (월~목만)" : isClosed("3부") ? "선셋 (마감)" : "선셋"}
                                    </option>
                                    <option value="프라이빗">프라이빗</option>
                                </select>
                                {selectedClosed && (
                                    <p className="text-[11px] font-bold text-red-600">선택한 날짜의 {formData.option === "3부" ? "선셋" : formData.option}은 마감입니다. 다른 시간을 골라 주세요.</p>
                                )}
                            </div>
                        </div>

                        <div className="bg-gray-50 p-4 rounded-xl border border-gray-200">
                            <label className="block text-sm font-bold text-gray-800 mb-3">탑승 인원 <span className="text-red-500">*</span></label>
                            <div className={`grid ${isTamis ? "grid-cols-2" : "grid-cols-1"} gap-3`}>
                                {(isTamis ? (["adults", "children"] as const) : (["adults"] as const)).map((key, idx) => {
                                    const labels = ["성인 (기본)", "아동"];
                                    return (
                                        <div key={key} className="text-center">
                                            <span className="block text-xs font-bold text-gray-600 mb-1">{labels[idx]}</span>
                                            <div className="flex items-center bg-white border border-gray-300 rounded-md overflow-hidden h-9">
                                                <button type="button" onClick={() => setFormData(f => ({ ...f, [key]: Math.max(0, Number(f[key]) - 1) }))} className="w-8 h-full bg-gray-50 hover:bg-gray-100 font-bold border-r border-gray-200 text-gray-500">-</button>
                                                <input type="text" inputMode="numeric" value={formData[key].toString()} onChange={e => { const val = e.target.value.replace(/[^0-9]/g, ""); setFormData(f => ({ ...f, [key]: val === "" ? 0 : parseInt(val, 10) })); }} className="flex-1 w-full text-center text-sm font-bold outline-none" />
                                                <button type="button" onClick={() => setFormData(f => ({ ...f, [key]: Number(f[key]) + 1 }))} className="w-8 h-full bg-gray-50 hover:bg-gray-100 font-bold border-l border-gray-200 text-gray-500">+</button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* 정해진 픽업 장소 목록에서만 고른다(직접 입력 칸 없음, 2026-11-30 결정).
                            목록에 없는 장소로 저장된 옛 예약은 그 값을 '(기존)' 으로 한 줄 더 보여 줘서
                            다른 칸만 고쳐 저장해도 픽업이 지워지거나 바뀌지 않게 한다. */}
                        <div className="space-y-1">
                            <label className="block text-sm font-bold text-gray-700">픽업 위치 <span className="text-red-500">*</span></label>
                            <select
                                required
                                value={formData.pickup_location}
                                onChange={e => setFormData({ ...formData, pickup_location: e.target.value })}
                                className="w-full text-sm font-medium p-3 border border-gray-300 rounded-lg focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition bg-white"
                            >
                                <option value="">픽업 위치를 선택하세요</option>
                                {/* 위에서 고른 부의 픽업 시각을 붙여 보여준다(저장 값은 장소명만). 선셋·프라이빗은 시각 없음 */}
                                {PICKUP_LOCATIONS.map(loc => <option key={loc} value={loc}>{pickupWithTime(loc, formData.option, pickupTimes)}</option>)}
                                {legacyPickup && <option value={legacyPickup}>{legacyPickup} (기존)</option>}
                            </select>
                        </div>
                        <div className="space-y-1">
                            <label className="block text-sm font-bold text-gray-700">담당자 인솔(연락처) <span className="text-red-500">*</span></label>
                            <input required value={formData.contact} onChange={e => setFormData({ ...formData, contact: e.target.value })}
                                placeholder="가이드 이름 및 연락처 정보"
                                className="w-full text-sm p-3 border border-gray-300 rounded-lg focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition font-mono" />
                        </div>
                        <div className="space-y-1">
                            <label className="block text-sm font-bold text-gray-700">기타 메모 작성</label>
                            <textarea value={formData.note} onChange={e => setFormData({ ...formData, note: e.target.value })}
                                placeholder="특이사항, 아이 나이, 요청사항 등..." rows={3}
                                className="w-full text-sm p-3 border border-gray-300 rounded-lg focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 outline-none transition resize-none custom-scrollbar" />
                        </div>
                    </form>
                </div>

                <div className="p-5 border-t border-gray-200 bg-gray-50 flex gap-3">
                    <button type="button" onClick={onClose} className="flex-1 py-3 text-sm font-bold text-gray-600 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition">취소</button>
                    <button type="submit" form="reservation-form" disabled={formLoading} className="flex-[2] py-3 text-sm font-bold text-white bg-indigo-600 rounded-lg flex justify-center items-center gap-2 hover:bg-indigo-700 shadow-sm transition disabled:opacity-50">
                        {formLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : "저장"}
                    </button>
                </div>
            </div>
        </div>
    );
}

/** 기한(투어 2일 전)이 지난 예약의 취소 버튼을 눌렀을 때 띄우는 안내 */
export const LATE_CANCEL_NOTICE = "카톡으로 취소요청 부탁드립니다.";

/**
 * 예약관리·명단보기 공용 취소 버튼.
 * 기한 안: 빨간 '취소' → 취소요청. 기한 지남: 회색 '취소 불가' → 누르면 카톡 안내만 띄운다.
 */
export function AgencyCancelButton({ reservation, onCancel }: {
    reservation: Pick<Reservation, "tour_date">;
    onCancel: () => void;
}) {
    if (isAgencyCancelOpen(reservation.tour_date)) {
        return (
            <button onClick={onCancel} className="px-2.5 py-1.5 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-100 rounded transition" title="취소 요청">취소</button>
        );
    }
    return (
        <button
            type="button"
            onClick={() => alert(LATE_CANCEL_NOTICE)}
            className="px-2.5 py-1.5 text-xs font-bold text-gray-500 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded transition"
            title={LATE_CANCEL_NOTICE}
        >취소 불가</button>
    );
}

/** 여행사 취소요청. 확인창 → 서버 요청 → 결과 안내. 성공하면 true */
export async function requestAgencyCancel(id: string, name: string): Promise<boolean> {
    if (!confirm(`'${name}' 예약자의 예약 취소를 요청하시겠습니까?`)) return false;
    const result = await cancelAgencyReservation(id, name);
    if (result.success) {
        alert("취소가 요청되었습니다. 관리자가 승인 시 취소 처리됩니다.");
        return true;
    }
    alert("오류 발생: " + result.error);
    return false;
}
