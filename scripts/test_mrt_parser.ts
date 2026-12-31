/**
 * 마이리얼트립 메일 파서 자체검사.  실행: node scripts/test_mrt_parser.ts
 * 취소 메일 두 종류(예약번호 있음 / 없음)를 특히 못박아 둔다.
 */
import assert from 'node:assert';
import { parseMyRealTripEmail, detectEmailType } from '../src/lib/myrealTripEmailParser.ts';

const row = (label: string, value: string) => `<tr><td>${label}</td><td>${value}</td></tr>`;

// ── [확정완료] : 기존 동작이 그대로인지
const confirmed = parseMyRealTripEmail(
    `<table>
     ${row('예약번호', 'EXP-20260802-00006122')}
     ${row('상품명', '[내돈내산]거북이스노클링/선셋크루즈')}
     ${row('옵션명', '아동, 거북이 스노클링+해양 액티비티')}
     ${row('여행일', '2026-08-05 ~ 2026-08-05')}
     ${row('여행자', '최원철')}
     </table>`,
    '[확정완료] 2026-08-05 / [내돈내산]거북이스노클링',
);
assert.ok(confirmed, '확정완료 파싱 실패');
assert.equal(confirmed.type, 'confirmed');
assert.equal(confirmed.reservation.orderNumber, 'EXP-20260802-00006122');
assert.equal(confirmed.reservation.travelerName, '최원철');
assert.equal(confirmed.reservation.tourDate, '2026-08-05');

// ── [예약취소] : 예약번호가 있다
const cancelled = parseMyRealTripEmail(
    `<div>하와이가자 파트너님,</div><div>예약이 취소되었습니다.</div>
     <table>
     ${row('예약번호', 'EXP-20260914-00013831')}
     ${row('상품명', '[후기15000개·루프탑배]거북이스노클링 (옵션:선셋)')}
     ${row('옵션명', '아동, 거북이 스노클링+해양 액티비티')}
     ${row('여행일', '2026-09-24 ~ 2026-09-24')}
     ${row('여행자', '박서정')}
     </table>`,
    '[예약취소] 2026-09-24 / [후기15000개·루프탑배]거북이스노클링 (옵션:선셋) 상품 예약이 취소되었습니다.',
);
assert.ok(cancelled, '예약취소 파싱 실패');
assert.equal(cancelled.type, 'cancelled');
assert.equal(cancelled.reservation.orderNumber, 'EXP-20260914-00013831');
assert.equal(cancelled.reservation.travelerName, '박서정');
assert.equal(cancelled.reservation.tourDate, '2026-09-24');

// ── 예약 취소 요청 접수 : **예약번호가 없다.** 이름+여행일로만 찾아야 한다.
const request = parseMyRealTripEmail(
    `<div>박서정 여행자님,</div><div>예약 취소 요청이 접수되었습니다.</div>
     <table>
     ${row('상품명', '[후기15000개·루프탑배]거북이스노클링 (옵션:선셋)')}
     ${row('여행일', '2026-09-24')}
     ${row('여행자', '박서정')}
     </table>`,
    '예약 취소 요청 접수 - [후기15000개·루프탑배]거북이스노클링 (옵션:선셋)',
);
assert.ok(request, '취소요청 파싱 실패 — 예약번호가 없다고 버리면 안 된다');
assert.equal(request.type, 'cancel_request');
assert.equal(request.reservation.orderNumber, '');
assert.equal(request.reservation.travelerName, '박서정');
assert.equal(request.reservation.tourDate, '2026-09-24');

// ── 제목 판정
assert.equal(detectEmailType('[확정대기] 2026-09-15 / 상품'), 'pending');
assert.equal(detectEmailType('[예약취소] 2026-09-24 / 상품 예약이 취소되었습니다.'), 'cancelled');
assert.equal(detectEmailType('예약 취소 요청 접수 - 상품'), 'cancel_request');
assert.equal(detectEmailType('여행문의에 대한 새로운 메세지가 있습니다.'), null);
assert.equal(detectEmailType('[판매시작] 상품 판매가 시작되었습니다.'), null);

console.log('OK — 확정완료 / 예약취소 / 취소요청 접수 + 제목 판정 5종');

// ── 2026-12 바뀐 양식: 이름이 '예약자', 인원이 생기고, '여행자' 는 라벨 문구만 있다.
// 실제로 온 메일의 양식 그대로 (이름·번호는 가명).
const newFormat = parseMyRealTripEmail(
    `<table>
     ${row('예약번호', 'EXP-20261224-00000000')}
     ${row('상품명', '[후기18000개·루프탑배·전용차량]거북이스노클링+5종해양+라면+인생샷 (옵션:선셋)')}
     ${row('옵션명', '성인, 거북이 스노클링+해양 액티비티')}
     ${row('여행일', '2026-12-26 ~ 2026-12-26')}
     ${row('예약자', '홍길동')}
     ${row('예약자 영문 성, 이름', 'HONG, GILDONG')}
     ${row('인원', '2명')}
     ${row('여행자 영문 성, 이름', 'HONG, GILDONG')}
     </table>`,
    '[확정완료] 2026-12-26 / [후기18000개·루프탑배·전용차량]거북이스노클링 상품 예약이 확정되었습니다.',
);
assert.ok(newFormat, '새 양식 파싱 실패');
assert.equal(newFormat.reservation.travelerName, '홍길동');   // "영문 성, 이름" 이 들어가면 안 된다
assert.equal(newFormat.reservation.pax, '2명');
assert.equal(newFormat.reservation.tourDate, '2026-12-26');
assert.equal(newFormat.reservation.orderNumber, 'EXP-20261224-00000000');

// 옛 양식은 그대로 (인원은 없으니 빈 문자열)
assert.equal(confirmed.reservation.travelerName, '최원철');
assert.equal(confirmed.reservation.pax, '');

console.log('OK — 마이리얼트립 새 양식/옛 양식 둘 다');

// ── 2026-12 상품명 "…올인원 스페셜 콤보" : 인원 칸이 없는 확정대기 메일에서
// '올인원' 의 '인원' 이 인원 칸으로 읽혀 인원에 "스페셜 콤보" 가 들어갔다. 칸 전체가 라벨일 때만 읽어야 한다.
const comboPending = parseMyRealTripEmail(
    `<table>
     ${row('예약번호', 'EXP-20261230-00000000')}
     ${row('상품명', '[선셋+와인+치즈보드+과일] 거북이스노클링 &amp; 5종 해양 올인원 스페셜 콤보')}
     ${row('옵션명', ' 성인, [프리미엄, 스노클링과 선셋을 한번에!]')}
     ${row('여행일', '2027-01-07 ~ 2027-01-07')}
     ${row('여행자', '홍길동')}
     </table>`,
    '[확정대기] 2027-01-07 / [선셋+와인+치즈보드+과일] 거북이스노클링 & 5종 해양 올인원 스페셜 콤보 상품의 새로운 예약이 들어왔어요.',
);
assert.ok(comboPending, '올인원 콤보 확정대기 파싱 실패');
assert.equal(comboPending.reservation.pax, '');   // "스페셜 콤보" 가 들어가면 안 된다
assert.equal(comboPending.reservation.travelerName, '홍길동');
assert.equal(comboPending.reservation.optionName, '성인, [프리미엄, 스노클링과 선셋을 한번에!]');
assert.equal(comboPending.reservation.productName, '[선셋+와인+치즈보드+과일] 거북이스노클링 & 5종 해양 올인원 스페셜 콤보');

// 같은 상품의 확정완료(새 양식)는 진짜 인원 칸을 읽는다
const comboConfirmed = parseMyRealTripEmail(
    `<table>
     ${row('예약번호', 'EXP-20261230-00000000')}
     ${row('상품명', '[선셋+와인+치즈보드+과일] 거북이스노클링 &amp; 5종 해양 올인원 스페셜 콤보')}
     ${row('옵션명', ' 성인, [프리미엄, 스노클링과 선셋을 한번에!]')}
     ${row('여행일', '2027-01-07 ~ 2027-01-07')}
     ${row('예약자', '홍길동')}
     ${row('예약자 영문 성, 이름', 'HONG, GILDONG')}
     ${row('인원', '2명')}
     ${row('여행자 영문 성, 이름', 'HONG, GILDONG<br>KIM, CHULSOO')}
     </table>`,
    '[확정완료] 2027-01-07 / [선셋+와인+치즈보드+과일] 거북이스노클링 & 5종 해양 올인원 스페셜 콤보 상품 예약이 확정되었습니다.',
);
assert.ok(comboConfirmed, '올인원 콤보 확정완료 파싱 실패');
assert.equal(comboConfirmed.reservation.pax, '2명');
assert.equal(comboConfirmed.reservation.travelerName, '홍길동');

console.log('OK — 상품명 속 "올인원" 을 인원 칸으로 읽지 않음');

// ── 스노클링 한 행으로 끝나지 않는 상품 (실제 상품명·옵션명)
import { classifyMrtProduct } from '../src/lib/mrtProductKind.ts';
const COMBO = '[하와이 인기 액티비티를 한번에!] 거북이 스노클링+제트스키/패러세일링+왕복 픽업제공';
const PKG = '[와이키키 픽업 포함*신혼여행/ 커플 추천] 하와이 스릴 끝판왕 패러세일링/제트스키 패키지';
assert.deepEqual(classifyMrtProduct(COMBO, '콤보패키지B: 거북이 스노클링 + 패러 세일링'), { kind: 'combo', activity: '패러' });
assert.deepEqual(classifyMrtProduct(COMBO, '콤보패키지A: 거북이 스노클링 + 제트스키'), { kind: 'combo', activity: '제트' });
assert.deepEqual(classifyMrtProduct(COMBO, '콤보패키지A'), { kind: 'combo', activity: '제트' });
assert.deepEqual(classifyMrtProduct(PKG, '[픽업 제공] 패러세일링'), { kind: 'package' });
assert.deepEqual(classifyMrtProduct(PKG, '[픽업 제공] 제트스키'), { kind: 'package' });
assert.deepEqual(classifyMrtProduct(PKG, '[픽업 제공] 패러세일링 + 제트스키'), { kind: 'package' });
// 일반 스노클링·선셋·프라이빗은 그대로 한 행
assert.deepEqual(classifyMrtProduct('[후기18000개·루프탑배·전용차량]거북이스노클링+5종해양+라면+인생샷 (옵션:선셋)', '성인, 거북이 스노클링+해양 액티비티'), { kind: 'normal' });
assert.deepEqual(classifyMrtProduct('[선셋+와인+치즈보드+과일] 거북이스노클링 & 5종 해양 올인원 스페셜 콤보', '성인, [프리미엄, 스노클링과 선셋을 한번에!]'), { kind: 'normal' });
assert.deepEqual(classifyMrtProduct('[우리끼리! 단독 투어!] 오션스타 거북이 스노클링 2시간 프라이빗 투어', '프라이빗 스노클링 투어 (1-10명)'), { kind: 'normal' });

console.log('OK — 콤보(두 행) / 패러·제트 패키지(보류) / 일반 상품 판정');
