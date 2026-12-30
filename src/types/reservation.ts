export type ReservationStatus = '예약확정' | '취소' | '대기' | '취소요청' | '예약대기' | '확인필요' | string;

/**
 * 명단 복사·공유에서 제외하는 상태.
 * 취소 건은 지우지 않고 상태로만 닫아 두기 때문에(예약번호가 남아 있어야
 * 나중에 오는 취소·변경 메일이 제 짝을 찾는다) 복사할 때 걸러 내야 한다.
 *
 * '확인필요' 는 **여기 넣지 않는다.** 취소 메일은 왔지만 전체 취소인지 아직 모르는 예약이라
 * 확인이 끝날 때까지 모든 명단에 남아 있어야 한다 (src/lib/cancelCheck.ts).
 */
export const EXCLUDED_FROM_MANIFEST: ReservationStatus[] = ['취소', '취소요청'];

export const isInManifest = (status: string | null | undefined) =>
    !EXCLUDED_FROM_MANIFEST.includes(status ?? '');

export interface Reservation {
  id: string;
  created_at: string;
  is_reconfirmed?: boolean; // New Checkbox
  is_admin_checked?: boolean; // Admin acknowledged this reservation
  status: ReservationStatus;
  order_id?: string;
  receipt_date: string; // YYYY-MM-DD
  source: string;
  name: string;
  tour_date: string; // YYYY-MM-DD
  pax: string;
  option: string;
  pickup_location: string;
  contact: string;
  booker_email?: string;
  note: string;
  // Settlement fields
  settlement_status?: 'completed' | 'excluded' | null;
  settled_at?: string | null;
  vehicle_id?: string;
  vehicle_order?: number;
  // Admin fields
  agency_id?: string | null;
  expected_refund?: number | null;
  currency?: string;

  // Payment fields (DB에는 이미 있었으나 타입에 빠져 있던 것들)
  total_price?: number | null;
  adult_count?: number | null;
  child_count?: number | null;

  // Stripe 환불/캡처
  payment_intent_id?: string | null;
  captured_at?: string | null;      // NULL이면 승인만 된 상태
  refunded_amount?: number | null;  // 누적 환불 총액
  cancel_requested_at?: string | null;
  status_before_check?: string | null; // 확인필요로 바꾸기 전 상태
  check_reason?: string | null;        // 왜 확인필요인지
  check_attempts?: number | null;
  check_result?: unknown;

  // UI/Transient fields
  isNew?: boolean;
  _grid_id?: string;
  _capacityStatus?: string;
  _capacityMsg?: string;
}

export type ReservationInsert = Omit<Reservation, 'id' | 'created_at'>;
export type ReservationUpdate = Partial<ReservationInsert>;

export const SOURCE_MAPPING: Record<string, string> = {
  'm': 'MyRealTrip',
  'z': 'ZoomZoom',
  't': 'Triple',
  'w': 'Waug',
  'v': 'Viator',
  '팜': '팜투어',
  '탐': '타미스',
  '클': '클록',
};
