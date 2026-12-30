---
name: mrt-cancel-check
description: "마이리얼트립 취소 메일로 '확인필요'가 된 예약을 파트너센터 주문 상세에서 확인해 전체/부분 취소 결과를 DB check_result 에 적는다. '마리트 취소 확인', '확인필요 확인', 15분 주기 예약 작업에서 사용."
---

# 마이리얼트립 취소 확인 (확인필요 → 결과 기록)

마리트 취소 메일에는 인원이 없어서 한 명분 취소도 전체 취소와 똑같이 온다. 메일 수집 cron 은 그 예약을
**확인필요**(모든 명단에 남는 상태)로 두고, 이 작업이 파트너센터에서 사실을 확인해 **결과만** 적는다.
상태·인원 변경과 디스코드 알림은 서버(마리트 cron, `src/lib/cancelCheck.ts`)가 다음 실행 때 한다.

보고·답변은 한국어. **이 작업이 DB 에 쓰는 것은 `check_result` 한 칸뿐이다.** 상태·인원·기타사항은 건드리지 않는다.

## 1. 확인할 예약 (Supabase `fubwwgywtejxybzrnhjg`)
```sql
select id, name, order_id, tour_date, option, pax, check_attempts, check_reason, right(note, 200) note_tail
from reservations
where status = '확인필요'
  and check_reason like '마리트 취소메일%'
  and check_reason not like '%확인 불가%'
  and check_result is null
  and check_attempts < 3
order by tour_date;
```
없으면 "확인할 건 없음"으로 끝낸다. 투어가 가까운 순서로 본다.

취소된 예약번호 = `note` 의 마지막 `[마이리얼트립 예약취소 수신: 날짜 / EXP-…]` 표식 속 번호.
(행의 `order_id` 와 다를 수 있다 — 합쳐 둔 번호가 취소된 경우.)

## 2. 파트너센터 주문 상세
- 브라우저·탭 규칙은 `mrt-reconfirm` 스킬 0번과 같다(크롬, 탭 하나, 끝나면 닫기).
- `https://partner.myrealtrip.com/reservations/tourActivity/<취소된 EXP>` 로 이동, `main` 에 '여행 시작일'이 보일 때까지 최대 6초 대기.
- 로그인 화면(`/signin`)이면 멈춘다. 비밀번호 입력 금지. → 결과 `unverifiable`, reason `파트너센터 로그인 필요`.
- '이 주문에 포함된 다른 예약' 표에서 **예약번호별 예약상태·qty** 를 읽는다(마리트는 보통 1명당 예약번호 1개).

## 3. 판정
| 사이트 상태 | outcome | 함께 적을 값 |
|---|---|---|
| 주문의 예약번호가 **모두** 취소 | `full` | |
| 일부 취소, 일부 예약확정 | `partial` | `cancelledPax` = 이번에 취소된 예약번호(들)의 qty 합, `remainingPax` = 예약확정 qty 합 |
| 취소된 예약번호가 **하나도 없음** | `not_cancelled` | |
| 판단 못 함 | `unverifiable` | `reason` 한 줄 |

`unverifiable` 로 적는 경우: 로그인 풀림, 크롬 연결 없음, 페이지에 그 예약번호가 없음, 표가 안 읽힘,
qty 가 안 보임, 이미 예전에 취소된 번호와 이번 번호를 구분 못 함, DB 행의 이름·날짜가 사이트와 다름.

- `cancelledPax` 는 **이번 메일의 예약번호**만 센다. 예전에 이미 취소돼 DB 인원에 반영된 번호를 또 세지 않는다
  (`note` 의 `(n명 취소)` 표식과 이전 수신 표식으로 확인).
- 숫자를 추측하지 않는다. 애매하면 `unverifiable`.

## 4. 결과 기록
```sql
update reservations
set check_result = '{"outcome":"partial","cancelledPax":1,"remainingPax":2,"checkedAt":"<ISO 시각>"}'::jsonb
where id = '<id>' and status = '확인필요' and check_result is null
returning id;
```
`returning` 이 비면 그 사이 사람이 처리한 것이니 그대로 둔다. 적은 뒤 다시 읽어 값이 들어갔는지 확인한다.

## 5. 보고
한 줄 요약 + 건별 한 줄: `이름 · 투어일 부 · 결과(전체/부분 n명/취소없음/확인불가: 이유)`.
"상태·인원은 다음 메일 수집 때 서버가 반영합니다."로 끝낸다.
