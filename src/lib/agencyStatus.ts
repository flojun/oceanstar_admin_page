/**
 * ── 여행사 예약 상태: 관리자 DB 와 여행사 화면이 다르게 보는 경우 ──────────────
 * 타미스는 예약이 들어오면 오션스타가 손님에게 픽업 시간·장소를 한 번 더 안내해야 해서
 * 관리자 DB 에는 '안내필요' 로 넣는다 (관리자 안내필요 탭·알림에 뜨게).
 * 여행사 쪽에서 보기엔 예약이 받아진 것이므로 여행사 화면·응답에는 '예약확정' 으로 보여준다.
 * 다른 여행사는 지금처럼 바로 '예약확정' 으로 들어간다.
 * ──────────────────────────────────────────────────────────────────────
 */

/** 여행사 이름으로 타미스인지 본다 (예약 창의 아동 칸 표시와 같은 기준). */
export function isTamisAgency(agencyName: string | null | undefined): boolean {
    return (agencyName ?? "").includes("타미스");
}

/** 여행사가 새 예약을 넣을 때 관리자 DB 에 저장할 상태 */
export function agencyInitialStatus(agencyName: string | null | undefined): "예약확정" | "안내필요" {
    return isTamisAgency(agencyName) ? "안내필요" : "예약확정";
}

/** 여행사에게 돌려주는 예약 행의 상태를 여행사 화면용으로 바꾼다 ('안내필요' → '예약확정'). */
export function maskForAgency<R extends { status?: string | null }>(row: R): R {
    return row.status === "안내필요" ? { ...row, status: "예약확정" } : row;
}
