/**
 * OTA 메일 파서 자체검사.  실행: node scripts/test_ota_parser.ts
 *
 * ⚠️ 아래 HTML 은 실제 .eml 이 아니라 **스크린샷을 보고 재현한 것**이다.
 *    실제 메일이 처음 들어오면 파싱 결과를 한 번 눈으로 확인할 것.
 *    (파싱 실패 시 메일을 읽음 처리하지 않으므로 데이터가 망가지지는 않는다)
 */
import assert from 'node:assert';
import { parseOtaEmail, isCustomerMessageSubject, isConfirmRequestSubject, orderIdFromSubject, optionFromTime } from '../src/lib/otaEmailParser.ts';
import { phonePartOf } from '../src/lib/contactPhone.ts';

const row = (label: string, value: string) => `<tr><td>${label}:</td><td>${value}</td></tr>`;

// ---------------------------------------------------------------- Klook
const KLOOK_BODY = `
<h3>[한국어 가이드] 하와이 거북이 스노클링 | 후기 7000개·재방문 1위·5종 해양액티비티</h3>
<div>패키지: 거북이 스노클링 + 해양 액티비티</div>
<table>
${row('예약 확인 ID', 'SFA720708')}
${row('요청 날짜', '2026-09-18')}
${row('요청 시간', 'NA')}
${row('대표 예약자명', '()')}
${row('여권상 국가', '')}
${row('대표 예약자 이메일 주소', 'ppoyann2@gmail.com')}
${row('대표 예약자 핸드폰 번호', '82-01097772462')}
${row('여행자', '2 x 1부(07:30-11:30) 성인')}
${row('상품 URL', '<a href="https://www.klook.com/ko/activity/218737">218737</a>')}
<tr><td>세부 내용</td></tr>
${row('출발 장소', '호텔 근처 픽업 장소')}
<tr><td>숙박하시는 호텔 주소를 적어주세요. 예약 확정 후 호텔에 따른 지정 픽업 장소를 카카오톡으로 안내 드립니다.:</td>
    <td>Hyatt Regency Waikiki Beach Resort And Spa</td></tr>
${row('영문 성', 'kang')}
${row('영문 이름', 'nahe')}
${row('전화번호', '+82-01086175716')}
${row('카카오톡', 'smllep')}
</table>`;

const klookNew = parseOtaEmail(
    `<p>클룩에서 예약을 확정한 뒤 바우처를 발급했습니다.</p>${KLOOK_BODY}`,
    '[Klook] 클룩 예약내역 확정 - [한국어 가이드] 하와이 거북이 스노클링｜후기 7000개·재방문 1위·5종 해양액티비티 - 2026-09-18',
    'Klook.com <noreply@klook.com>',
);
assert.ok(klookNew, 'klook new 파싱 실패');
assert.equal(klookNew.kind, 'new');
assert.equal(klookNew.source, '클록');
assert.equal(klookNew.orderId, 'SFA720708');
assert.equal(klookNew.name, 'nahe kang');
assert.equal(klookNew.tourDate, '2026-09-18');
assert.equal(klookNew.option, '1부');
assert.equal(klookNew.pax, '2명');
assert.equal(klookNew.adultCount, 2);
assert.equal(klookNew.pickupLocation, 'Hyatt Regency Waikiki Beach Resort And Spa');
assert.equal(klookNew.bookerEmail, 'ppoyann2@gmail.com');
// 카톡 ID 는 연락처 칸에 번호와 같이. 기타사항에는 패키지·주소·카톡 모두 넣지 않는다.
assert.equal(klookNew.contact, '카톡 : smllep / 연락처 : +82-01086175716');
assert.equal(klookNew.note, '');
// 알림톡·수기 매칭은 '연락처 :' 뒤 번호만 쓴다
assert.equal(phonePartOf(klookNew.contact), '+82-01086175716');
assert.equal(phonePartOf('카톡 : smllep'), '카톡 : smllep');   // 번호가 없으면 그대로 → 알림톡 안 감
assert.equal(phonePartOf('010-1234-5678'), '010-1234-5678');

// 실제 메일은 호텔 질문과 답이 한 줄이다: "…카카오톡으로 안내 드립니다.: 힐튼 하와이안 빌리지".
// 라벨을 글자로만 찾으면 이 줄이 먼저 걸려 호텔이 카톡 ID 로 들어갔다.
const klookSameLine = parseOtaEmail(
    `<p>클룩에서 예약을 확정한 뒤 바우처를 발급했습니다.</p>${KLOOK_BODY.replace(
        /<tr><td>숙박하시는 호텔 주소를[\s\S]*?<\/tr>/,
        `${row('숙박하시는 호텔 주소를 적어주세요. 예약 확정 후 호텔에 따른 지정 픽업 장소를 카카오톡으로 안내 드립니다.', '힐튼 하와이안 빌리지')}`,
    )}`,
    '[Klook] 클룩 예약내역 확정 - 한국어 가이드 - 하와이 거북이 스노클링 - 2026-12-26 -  - TST000002',
    'Klook.com <noreply@klook.com>',
);
assert.ok(klookSameLine, 'klook 한 줄 호텔 파싱 실패');
assert.ok(klookSameLine.contact.startsWith('카톡 : smllep /'), `호텔이 카톡으로 읽혔다: ${klookSameLine.contact}`);

// 2026-12 말 양식: 이름 칸이 '국문 성 / 국문 이름' 으로 바뀌고 대표 예약자명은 "()" (실제 메일 양식, 이름·번호는 가명)
const klookKor = (last: string, first: string, travelers: string, pkg = '거북이 스노클링 + 해양 액티비티') => parseOtaEmail(
    `<p>클룩에서 예약을 확정한 뒤 바우처를 발급했습니다.</p><table>
    ${row('패키지', pkg)}
    ${row('예약 확인 ID', 'TST000001')}
    ${row('요청 날짜', '2027-01-15')}
    ${row('요청 시간', 'NA')}
    ${row('대표 예약자명', '()')}
    ${row('대표 예약자 이메일 주소', 'test@example.com')}
    ${row('대표 예약자 핸드폰 번호', '82-01000000000')}
    ${row('여행자', travelers)}
    ${row('출발 장소', '호텔 근처 픽업 장소')}
    ${row('숙박하시는 호텔 주소를 적어주세요. 예약 확정 후 호텔에 따른 지정 픽업 장소를 카카오톡으로 안내 드립니다.', '2005 Kalia Rd, Honolulu, HI 96815')}
    ${row('국문 성', last)}
    ${row('국문 이름', first)}
    ${row('전화번호', '+82-01000000000')}
    ${row('카카오톡', 'testkakao1')}
    </table>`,
    '[Klook] 클룩 예약내역 확정 - 한국어 가이드 - 하와이 거북이 스노클링 - 2027-01-15 -  - TST000001',
    'Klook.com <operator@klook.com>',
);
const kor1 = klookKor('HONG', 'GILDONG', '5 x [📸 포토리뷰 특가] 성인(2부)');
assert.ok(kor1, '국문 성/이름 양식을 못 읽음');
assert.equal(kor1.name, 'GILDONG HONG');
assert.equal(kor1.option, '2부');
assert.equal(kor1.pax, '5명');
assert.equal(kor1.contact, '카톡 : testkakao1 / 연락처 : +82-01000000000');
const kor2 = klookKor('김', '철수', '5 x [📸 포토리뷰 특가] 성인(1부)');
assert.ok(kor2);
assert.equal(kor2.name, '김철수');
assert.equal(kor2.option, '1부');
const kor3 = klookKor('PARK', 'YOUNGHEE', '2 x 성인', '선셋 크루즈 + 거북이 스노클링 + 해양 액티비티');
assert.ok(kor3);
assert.equal(kor3.option, '3부');
assert.equal(kor3.pax, '2명');
console.log('OK — 클룩 국문 성/이름 양식 (대표 예약자명 빈 괄호)');

// 취소 메일은 본문이 신규와 완전히 동일하다. 제목으로만 갈린다.
const klookCancel = parseOtaEmail(
    `<p>논의한 바와 같이 다음 클룩 주문이 취소되었습니다.</p>${KLOOK_BODY}`,
    '[Klook] 클룩 확정된 예약 취소 - [한국어 가이드] 하와이 거북이 스노클링｜후기 7000개 - 2026-09-18 - 「Klook Canceled」',
    'Klook.com <noreply@klook.com>',
);
assert.ok(klookCancel, 'klook cancel 파싱 실패');
assert.equal(klookCancel.kind, 'cancel');
assert.equal(klookCancel.orderId, 'SFA720708');

// 부분 취소: '여행자' 대신 '취소된 수량' / '남은 수량' 이 오고, 제목에 '예약' 이 없다.
const klookPartial = parseOtaEmail(
    `<p>아래 예약이 부분 취소되었습니다.</p>
     <div>패키지: 거북이 스노클링 + 해양 액티비티</div>
     <table>
     ${row('예약 확인 ID', 'VFT631317')}
     ${row('취소된 수량', '1 x 1부(07:30-11:30) 성인')}
     ${row('요청 날짜', '2026-09-12')}
     ${row('요청 시간', 'NA')}
     ${row('대표 예약자명', '()')}
     ${row('여권상 국가', '')}
     ${row('남은 수량', '1 x 1부(07:30-11:30) 성인')}
     ${row('출발 장소', '호텔 근처 픽업 장소')}
     <tr><td>숙박하시는 호텔 주소를 적어주세요. 예약 확정 후 호텔에 따른 지정 픽업 장소를 카카오톡으로 안내 드립니다.:</td>
         <td>와이키키</td></tr>
     ${row('영문 성', '조용진')}
     ${row('영문 이름', '조용진')}
     ${row('전화번호', '+82-01063438385')}
     </table>`,
    '[Klook] 클룩 부분 취소 - 한국어 가이드 - 하와이 거북이 스노클링｜후기 15000개 - 2026-09-12 - - VFT631317',
    'Klook.com <noreply@klook.com>',
);
assert.ok(klookPartial, 'klook 부분취소 파싱 실패');
assert.equal(klookPartial.kind, 'partial_cancel');   // 신규로 오인하면 중복 예약이 생긴다
assert.equal(klookPartial.orderId, 'VFT631317');
assert.equal(klookPartial.tourDate, '2026-09-12');
assert.equal(klookPartial.pax, '1명');               // 취소된 1명이 아니라 **남은** 1명
assert.equal(klookPartial.adultCount, 1);
assert.equal(klookPartial.option, '1부');
assert.equal(klookPartial.name, '조용진');           // 성/이름이 같으면 한 번만
assert.ok(klookPartial.note.includes('취소수량: 1 x 1부(07:30-11:30) 성인'), '취소수량이 note 에 없다');

// ---------------------------------------------------------------- GetYourGuide
const gygNew = parseOtaEmail(
    `<div>
      <h2>[Free Pick-Up]Waikiki Turtle Canyon Snorkel 6-in-1 Activity</h2>
      <p>Reference number</p><p>GYGLMRQN2XFX</p>
      <p>Date</p><p>September 25, 2026 11:00 AM</p>
      <p>Number of participants</p><p>4 x Adults (Age 8 - 99)</p>
      <p>Main customer</p>
      <p>Kyohka Yanagisawa customer-fm6nb7dfd2y7dk7t@reply.getyourguide.comPhone: +818022082909Language: Japanese</p>
      <p>Tour language</p><p>Japanese (Live tour guide)</p>
      <p>Pickup</p><p>Hilton Garden Inn Waikiki Beach, 2330 Kuhio Ave., Honolulu, HI 96815, USA Open in Google Maps</p>
      <p>Price</p><p>$ 418.00</p>
    </div>`,
    'Booking - S257755 - GYGLMRQN2XFX',
    'GetYourGuide <do-not-reply@notification.getyourguide.com>',
);
assert.ok(gygNew, 'gyg new 파싱 실패');
assert.equal(gygNew.kind, 'new');
assert.equal(gygNew.source, 'G');
assert.equal(gygNew.orderId, 'GYGLMRQN2XFX');
assert.equal(gygNew.name, 'Kyohka Yanagisawa');
assert.equal(gygNew.tourDate, '2026-09-25');
assert.equal(gygNew.option, '2부');            // 11:00 AM
assert.equal(gygNew.pax, '4명');
assert.equal(gygNew.adultCount, 4);
assert.ok(gygNew.pickupLocation.startsWith('Hilton Garden Inn'));
assert.ok(!/Open in Google Maps/.test(gygNew.pickupLocation), '"Open in Google Maps" 가 안 떨어졌다');
assert.equal(gygNew.contact, '+818022082909');
assert.equal(gygNew.bookerEmail, 'customer-fm6nb7dfd2y7dk7t@reply.getyourguide.com');
// 언어는 이름만, 금액은 넣지 않는다 ("Japanese (Live tour guide)" / "$ 418.00")
assert.equal(gygNew.note, '언어: Japanese');
assert.ok(!gygNew.note.includes('(아'), '성인만 있는데 아동 표기가 붙었다');

// 인원 종류가 여럿이면 <br> 로 줄을 나눠 온다. 순서도 메일마다 다르다 (실제 GYG48YGAWKQ6 / GYG6H73QQBXV 구조).
const gygMixed = (participants: string) => parseOtaEmail(
    `<div>
      <p class="title">Reference number</p><a><strong>GYG48YGAWKQ6</strong></a>
      <p class="title">Date</p><span><strong>October 3, 2026, 11:00 AM</strong></span>
      <p class="title">Number of participants</p><span>${participants}</span>
      <p class="title">Main customer</p><span>Pierre Sagna</span><a><br> customer-zdp5p3nwh2rdsl4c@reply.getyourguide.com</a>
      <br><span>Phone: +13412197583</span>
    </div>`,
    'Urgent: New booking received - S257755 - GYG48YGAWKQ6',
    'GetYourGuide <do-not-reply@notification.getyourguide.com>',
);

const childFirst = gygMixed('<strong>1 x</strong> Child (Age 3 - 7)<br><strong>2 x</strong> Adults (Age 8 - 99)');
assert.ok(childFirst, 'gyg 아동 먼저 파싱 실패');
assert.equal(childFirst.adultCount, 2);
assert.equal(childFirst.childCount, 1);
assert.equal(childFirst.pax, '3명');
assert.ok(childFirst.note.startsWith('(아1)'), `아동 수가 기타사항 맨 앞에 없다: ${childFirst.note}`);

const adultFirst = gygMixed('<strong>2 x</strong> Adults (Age 8 - 99)<br><strong>1 x</strong> Child (Age 3 - 7)');
assert.ok(adultFirst, 'gyg 성인 먼저 파싱 실패');
assert.equal(adultFirst.adultCount, 2);
assert.equal(adultFirst.childCount, 1);

const withInfant = gygMixed('<strong>1 x</strong> Child (Age 3 - 7)<br><strong>2 x</strong> Adults (Age 8 - 99)<br><strong>1 x</strong> Infant (Age 0 - 2)');
assert.ok(withInfant, 'gyg 영아 포함 파싱 실패');
assert.equal(withInfant.adultCount, 2);
assert.equal(withInfant.childCount, 2);
assert.equal(withInfant.pax, '4명');
assert.ok(withInfant.note.startsWith('(아2)'), `영아 포함 아동 수가 기타사항에 없다: ${withInfant.note}`);
assert.equal(withInfant.name, 'Pierre Sagna');   // 인원 줄 다음의 고객명이 인원으로 빨려 들어가지 않는다

const gygCancel = parseOtaEmail(
    `<div>
      <h2>GYG32L3Y4WYM was cancelled</h2>
      <p>Customer: Kevin Conerty</p>
      <p>Tour: [Free Pick-Up] Waikiki Turtle Canyon Snorkel 6-in-1 Activity</p>
      <p>Date: September 7, 2026, 8:00 AM</p>
      <p>Price paid: 95.00 USD</p>
      <p>Cancellation date: September 7, 2026, 8:00 AM</p>
      <p>Cancellation reason: Bad weather conditions</p>
    </div>`,
    'GYG32L3Y4WYM was cancelled',
    'GetYourGuide <do-not-reply@notification.getyourguide.com>',
);
assert.ok(gygCancel, 'gyg cancel 파싱 실패');
assert.equal(gygCancel.kind, 'cancel');
assert.equal(gygCancel.orderId, 'GYG32L3Y4WYM');
assert.equal(gygCancel.tourDate, '2026-09-07');
assert.equal(gygCancel.name, 'Kevin Conerty');
assert.ok(gygCancel.note.includes('Bad weather conditions'), '취소사유가 note 에 없다');

// GYG 취소 제목은 두 가지다: "<REF> was cancelled" 와 "A booking has been canceled - S… - <REF>"
const gygCancel2 = parseOtaEmail(
    '<p>Reference number</p><p>GYG48YHQ5ZB5</p><p>Customer: Pedro Cano castro</p><p>Date: September 7, 2026, 11:00 AM</p>',
    'A booking has been canceled - S257755 - GYG48YHQ5ZB5',
    'GetYourGuide <do-not-reply@notification.getyourguide.com>',
);
assert.ok(gygCancel2, 'gyg cancel(2) 파싱 실패');
assert.equal(gygCancel2.kind, 'cancel');
assert.equal(gygCancel2.orderId, 'GYG48YHQ5ZB5');

// "Booking detail change" = 기존 예약의 픽업/인원 변경. 신규로 오인하면 가짜 예약이 생긴다.
// 바뀐 라벨에 'New' 배지가 붙고 **새 값이 먼저, 취소선 친 옛 값이 그 다음**에 온다.
const gygUpdate = parseOtaEmail(
    `<div>
      <p>Hi Oceanview Activity LLC</p>
      <p>We would like to inform you that the following booking has changed.</p>
      <p>Booking reference</p><p>GYGKBF5Z68G9</p>
      <p>Date</p><p>September 15, 2026 at 11:00 AM</p>
      <p>Pickup location New</p>
      <p>The Buffet At Hyatt, 2424 Kalakaua Ave, Honolulu, HI 96815, USA</p>
      <p>(coordinates: 21.2763612, -157.8250235)</p>
      <p>Open in Google MapsCustomer hasn't specified a pickup location. We will remind them to specify a location.</p>
      <p>Number of participants</p><p>2</p>
      <p>Language</p><p>Japanese</p>
    </div>`,
    'Booking detail change: - S257755 - GYGKBF5Z68G9',
    'GetYourGuide <do-not-reply@notification.getyourguide.com>',
);
assert.ok(gygUpdate, 'gyg 변경 파싱 실패');
assert.equal(gygUpdate.kind, 'update');
assert.equal(gygUpdate.orderId, 'GYGKBF5Z68G9');
assert.equal(gygUpdate.tourDate, '2026-09-15');
assert.equal(gygUpdate.option, '2부');
assert.equal(gygUpdate.pax, '2명');                       // 예전엔 0명
assert.equal(gygUpdate.name, '');                          // 예전엔 "hasn't specified a pickup…"
assert.ok(gygUpdate.pickupLocation.startsWith('The Buffet At Hyatt'),
    `픽업이 잘못 잡혔다: ${gygUpdate.pickupLocation}`);     // 예전엔 "location New"
assert.ok(!/coordinates|Google Maps|hasn't specified/.test(gygUpdate.pickupLocation), '픽업에 군더더기가 남았다');

// 인원만 바뀐 변형: 라벨이 "Number of participants New" 이고 새 값(5) 다음에 옛 값(6)이 온다.
const gygUpdate2 = parseOtaEmail(
    `<div>
      <p>Booking reference</p><p>GYGRFQGY643A</p>
      <p>Date</p><p>September 16, 2026 at 11:00 AM</p>
      <p>Pickup location</p>
      <p>Hilton Garden Inn Waikiki Beach, 2330 Kuhio Ave., Honolulu, HI 96815, USA</p>
      <p>(coordinates: 21.2789, -157.8251052)</p>
      <p>Open in Google Maps</p>
      <p>Number of participants New</p><p>5</p><p>6</p>
      <p>Language</p><p>English</p>
    </div>`,
    'Booking detail change: - S257755 - GYGRFQGY643A',
    'GetYourGuide <do-not-reply@notification.getyourguide.com>',
);
assert.ok(gygUpdate2, 'gyg 변경(2) 파싱 실패');
assert.equal(gygUpdate2.pax, '5명');   // 새 값 5 (옛 값 6 이 아니라)
assert.ok(gygUpdate2.pickupLocation.startsWith('Hilton Garden Inn'));

// 클룩은 "요청 시간: NA" 로 시각을 비워 보내기도 한다. 그러면 '여행자' 줄에도 시각이 없어서
// 옵션이 빈 채로 들어왔다 (김덕범 TGQ451034). 패키지명의 '선셋' 이 유일한 단서다.
const klookNoTime = parseOtaEmail(
    `<table>
      ${row('예약 확인 ID', 'TGQ451034')}
      ${row('요청 날짜', '2026-10-22')}
      ${row('요청 시간', 'NA')}
      ${row('패키지', '선셋 크루즈 + 거북이 스노클링 + 해양 액티비티')}
      ${row('여행자', '2 x 성인')}
      ${row('영문 성', '김')}
      ${row('영문 이름', '덕범')}
      ${row('숙박하시는 호텔 주소를 적어주세요.', 'Holiday Inn Express WAIKIKI by IHG')}
      ${row('전화번호', '+82-1064078052')}
    </table>`,
    '클룩 예약 요청', 'Klook <noreply@klook.com>',
);
assert.ok(klookNoTime, '클룩 시각없음 파싱 실패');
assert.equal(klookNoTime.option, '3부');        // 선셋 → 3부
assert.equal(klookNoTime.pax, '2명');

// ---------------------------------------------------------------- Viator
const viatorNew = parseOtaEmail(
    `<div>
      <h1>Booking Confirmation</h1>
      <p>Booking Reference: BR-1445409731</p>
      <p>Tour Name: [Free Pick-Up] Sunset &amp; Wine Waikiki Turtle Canyon Snorkeling</p>
      <p>Travel Date: Tue, Sep 08, 2026</p>
      <p>Lead Traveler Name: Ashley Sanchez</p>
      <p>Traveler Names: Ashley Sanchez, Passenger Two</p>
      <p>Travelers: 2 Adults</p>
      <p>Product Code: 339097P1</p>
      <p>Tour Grade: [Free Pick-Up] Sunset &amp; Wine Waikiki Turtle Canyon Snorkeling 15:30</p>
      <p>Tour Grade Code: TG1~15:30</p>
      <p>Tour Language: English - Guide</p>
      <p>Net Rate: USD 210.00</p>
      <p>Hotel Pickup: The Ritz-Carlton Residences, Waikiki Beach, 383 Kalaimoku Street</p>
      <p>Special Requirements: No</p>
      <p>Phone: (Alternate Phone)US+1 7736335553 Send the customer a message.</p>
    </div>`,
    'New Booking for Tue, Sep 08, 2026 (#BR-1445409731)',
    'Viator <booking@t1.viator.com>',
);
assert.ok(viatorNew, 'viator new 파싱 실패');
assert.equal(viatorNew.kind, 'new');
assert.equal(viatorNew.source, 'Viator');
assert.equal(viatorNew.orderId, 'BR-1445409731');
assert.equal(viatorNew.name, 'Ashley Sanchez');
assert.equal(viatorNew.tourDate, '2026-09-08');
assert.equal(viatorNew.option, '3부');           // 15:30
assert.equal(viatorNew.pax, '2명');
assert.equal(viatorNew.adultCount, 2);
assert.ok(viatorNew.pickupLocation.startsWith('The Ritz-Carlton'));
assert.equal(viatorNew.contact, '+1 7736335553');   // "(Alternate Phone)US" 와 안내문구는 떼어낸다

// 호텔 미정이면 값이 콜론으로 끝난다. 다음 줄(Special Requirements)을 값으로 가져오면 안 된다.
const viatorNoHotel = parseOtaEmail(
    `<div>
      <p>Booking Reference: BR-1445482253</p>
      <p>Travel Date: Wed, Sep 30, 2026</p>
      <p>Lead Traveler Name: Lily Allen</p>
      <p>Travelers: 2 Adults</p>
      <p>Tour Grade Code: TG1~15:30</p>
      <p>Hotel Pickup: My hotel is not yet booked: ⁦⁩</p>
      <p>Special Requirements: No</p>
      <p>Phone: (Alternate Phone)AU+61 0478 174 157 Send the customer a message.</p>
    </div>`,
    'New Booking for Wed, Sep 30, 2026 (#BR-1445482253)',
    'Viator <booking@t1.viator.com>',
);
assert.ok(viatorNoHotel, 'viator 호텔미정 파싱 실패');
assert.ok(!/Special Requirements/.test(viatorNoHotel.pickupLocation),
    `픽업에 다음 줄이 새어 들어왔다: ${viatorNoHotel.pickupLocation}`);

const viatorCancel = parseOtaEmail(
    `<div>
      <h1>Booking Canceled</h1>
      <p>Booking Reference: #BR-1445149027</p>
      <p>Canceled</p>
      <p>[Free Pickup]Waikiki Turtle Canyon Snorkeling &amp; 6-in-1 Activities</p>
      <p>Tour Option: Waikiki Turtle Canyon Snorkeling Adventure 10:30</p>
      <p>Location: Honolulu, United States</p>
      <p>Travel Date: Tue, Sep 08, 2026</p>
      <p>Travelers: 2 Adults</p>
      <p>Lead Traveler Name: Jillian Lane</p>
    </div>`,
    'Cancelled Booking: Tue, Sep 08, 2026',
    'Viator <booking@t1.viator.com>',
);
assert.ok(viatorCancel, 'viator cancel 파싱 실패');
assert.equal(viatorCancel.kind, 'cancel');
assert.equal(viatorCancel.orderId, 'BR-1445149027');   // '#' 접두사가 붙어도 뽑혀야 한다
assert.equal(viatorCancel.tourDate, '2026-09-08');
assert.equal(viatorCancel.option, '2부');              // 10:30 = 2부 픽업 시각
assert.equal(viatorCancel.name, 'Jillian Lane');

// Viator "Amended Booking" — 실제로 온 BR-1447817855 메일을 그대로 옮긴 것.
// 제목과 "Travel Date" 는 **옛 날짜(9/22)** 이고 바뀐 날짜(9/23)는 변경 내역 줄에만 있다.
// 이걸 놓쳐서 손님이 하루 전 날짜로 남아 있었다.
const viatorAmended = parseOtaEmail(
    `<div>
      <p>No action is required. This booking has been amended.</p>
      <h1>Booking Amended</h1>
      <p>The following booking for [Free Pick-Up] Sunset &amp; Wine Waikiki Turtle Canyon Snorkeling on Tue, Sep 22, 2026 has been amended. Here are the changes:</p>
      <li>Travel date changed from 22 Sep 2026 to 23 Sep 2026.</li>
      <p>Booking Details</p>
      <p>Booking Reference: #BR-1447817855</p>
      <p>Travel Date: Tue, Sep 22, 2026</p>
      <p>Lead traveler name: David Williams</p>
      <p>Product Code: 339097P1</p>
      <p>Hotel Pickup: Holiday Inn Express Waikiki By IHG, 2058 Kuhio Avenue</p>
      <p>Phone: (Alternate Phone)US+1 5745143588 Send the customer a message</p>
    </div>`,
    'Amended Booking: Tue, Sep 22, 2026 (#BR-1447817855)',
    'Viator <booking@t1.viator.com>',
);
assert.ok(viatorAmended, 'viator amended 파싱 실패');
assert.equal(viatorAmended.kind, 'update');          // 신규로 읽으면 중복으로 버려진다
assert.equal(viatorAmended.orderId, 'BR-1447817855');
assert.equal(viatorAmended.tourDate, '2026-09-23');  // 변경 내역 줄의 날짜여야 한다
assert.equal(viatorAmended.name, 'David Williams');  // 라벨 대소문자가 신규 메일과 다르다
assert.equal(viatorAmended.pax, '');                 // 변경 메일엔 인원이 없다 → 기존 값을 덮어쓰지 않는다
assert.equal(viatorAmended.option, '');

// 배(부)가 바뀌는 변경도 온다. 상세 블록엔 Tour Grade 가 없어서 변경 내역 줄이 유일한 단서다.
const viatorGradeChange = parseOtaEmail(
    `<div>
      <p>No action is required. This booking has been amended.</p>
      <li>Tour grade changed from Private Turtle Snorkeling Tour (TG2) to Waikiki Turtle Canyon Snorkeling Adventure 10:30 (TG1~10:30).</li>
      <p>Booking Reference: #BR-1450313301</p>
      <p>Travel Date: Mon, Jun 07, 2027</p>
      <p>Lead traveler name: Elizabeth Christian</p>
    </div>`,
    'Amended Booking: Mon, Jun 07, 2027 (#BR-1450313301)',
    'Viator <booking@t1.viator.com>',
);
assert.ok(viatorGradeChange, 'viator 등급변경 파싱 실패');
assert.equal(viatorGradeChange.tourDate, '2027-06-07');   // 날짜 변경이 없으면 상세 블록 값을 쓴다
assert.equal(viatorGradeChange.option, '2부');            // 10:30

// Viator 는 "Canceled Booking"(L 하나) 으로도 보낸다.
assert.equal(
    parseOtaEmail('<p>Booking Reference: BR-1447442765</p><p>Travel Date: Thu, Jan 28, 2027</p><p>Lead Traveler Name: Jazmine Passley-Jones</p>',
        'Canceled Booking: Thu, Jan 28, 2027', 'Viator <booking@t1.viator.com>')?.kind,
    'cancel',
);

// Viator 가 싣는 시각은 출항 시각이 아니라 **픽업 시각** 이다 (07:30 / 10:30 / 15:30).
const viatorGrade = (code: string) => parseOtaEmail(
    `<div>
      <p>Booking Reference: BR-1446705169</p>
      <p>Travel Date: Mon, Jan 04, 2027</p>
      <p>Lead Traveler Name: CHRISTOPHER TAPIA</p>
      <p>Travelers: 5 Adults</p>
      <p>Tour Grade: Waikiki Turtle Canyon Snorkeling Adventure${code ? ` ${code}` : ''}</p>
      <p>Tour Grade Code: TG1${code ? `~${code}` : ''}</p>
    </div>`,
    'New Booking for Mon, Jan 04, 2027 (#BR-1446705169)',
    'Viator <booking@t1.viator.com>',
);
assert.equal(viatorGrade('07:30')?.option, '1부');
assert.equal(viatorGrade('10:30')?.option, '2부');   // 예전엔 1부로 잘못 들어갔다
assert.equal(viatorGrade('15:30')?.option, '3부');
assert.equal(viatorGrade('')?.option, '');           // 시각이 아예 없는 예약도 있다

// ---------------------------------------------------------------- 여기어때
const yeogiNew = parseOtaEmail(
    `<div>
      <p>• 상품: [통합후기 15,000개·하와이필수코스·무료픽업]거북이스노클링+5종해양+라면+인생샷+크루즈</p>
      <p>• 옵션: 1부, 2부 거북이 스노클링 / 거북이 스노클링+선셋&amp;와인 크루즈 07:30</p>
      <p>• 추가 옵션: -</p>
      <p>• 총 인원: 2명 (성인x2)</p>
      <p>• 이용일: 2026.10.03(토)</p>
      <p>예약 확인하기: https://tna.goodchoice.kr/reservation/detail/260909100034E9GT1</p>
    </div>`,
    '[여기어때] 예약이 확정되었어요. 예약 내용을 꼭 확인해주세요.',
    '여기어때 <noreply@yeogi.com>',
);
assert.ok(yeogiNew, 'yeogi new 파싱 실패');
assert.equal(yeogiNew.kind, 'new');
assert.equal(yeogiNew.source, '여기어때');
assert.equal(yeogiNew.orderId, '260909100034E9GT1');
assert.equal(yeogiNew.tourDate, '2026-10-03');
// 옵션명 앞에 "1부, 2부" 가 둘 다 적혀 있어도 맨 뒤 시각(07:30)으로 판단해야 한다
assert.equal(yeogiNew.option, '1부');
assert.equal(yeogiNew.pax, '2명');
assert.equal(yeogiNew.adultCount, 2);
assert.ok(yeogiNew.note.includes('260909100034E9GT1'), '예약확인 URL 이 note 에 없다');

// 여기어때 취소 메일은 아직 포맷을 모른다 → 파싱하지 말고 안읽음으로 남겨야 한다
assert.equal(
    parseOtaEmail('<p>예약이 취소되었습니다</p>', '[여기어때] 예약이 취소되었어요.', '여기어때 <noreply@yeogi.com>'),
    null,
    '여기어때 취소 메일은 아직 null 이어야 한다',
);

console.log('OK — 17건 파싱 + 여기어때 취소 보류 확인');

// ---------------------------------------------------------------- 손님 메시지 알림 거르기
// 실제로 받은 제목들. 왼쪽은 디스코드로 울리면 안 되고, 오른쪽은 울려야 한다.
for (const subject of [
    'You have a message about a booking',
    'Re: You have a message about a booking',
    'ACTION NEEDED (booking changes): You have a message about a booking',
    'URGENT (pickup plans): Terry Frandsen has messaged you about booking GYG996WFY2FF',
    'Conversation with Peter N about Viator booking BR-1447773993',
    'Re: TripAdvisor Experiences Booking BR-1447817855    [ ref:!00Dd00gJSL.!500Vu01SyaUg:ref ]',
]) {
    assert.ok(isCustomerMessageSubject(subject), `손님 메시지로 걸러야 함: ${subject}`);
}

for (const subject of [
    'Booking detail change: - S257755 - GYG6H752G95M',
    'Urgent: New booking received - S257755 - GYG2Q89X43KX',
    'Booking - S257755 - GYGLMRNQ4HWM',
    'Amended Booking: Tue, Sep 22, 2026 (#BR-1447817855)',
    'New Booking for Tue, Sep 22, 2026 (#BR-1447817855)',
    'Cancelled Booking: Thu, Jan 28, 2027',
]) {
    assert.ok(!isCustomerMessageSubject(subject), `예약 메일인데 걸러짐: ${subject}`);
}

// ---------------------------------------------------------------- 트리플 (NOL 투어 파트너센터)
// 실제 메일 구조: th/td 표 + 아이템 아래 colspan 줄. 한국어 블록 뒤에 영어 블록이 한 번 더 온다.
const tripleBlock = (heads: [string, string, string, string, string, string], item: string, pax: string, date: string, time: string) => `
<table>
  <tr><td class="content-th">${heads[0]}</td><td class="content-td">827433</td></tr>
  <tr><td class="content-th">${heads[1]}</td><td class="content-td">NOL</td></tr>
  <tr><td class="content-th">${heads[2]}</td><td class="content-td">PROD:fe84d3</td></tr>
  <tr><td class="content-th">${heads[3]}</td><td class="content-td">[한국어 가이드] 하와이 거북이 스노클링｜후기 7000개&middot;재방문 1위&middot;5종 해양액티비티</td></tr>
  <tr><td class="content-th">${heads[4]}</td><td class="content-td">${item}</td></tr>
  <tr><td colspan="2" class="content-td">
      ${pax}
  </td></tr>
  <tr><td colspan="2" class="content-td">${heads[5]} ${date}</td></tr>
  ${time}
  <tr><td colspan="2"><a href="https://p9lmf0db.r.ap-northeast-1.awstrack.me/L0/https:%2F%2Ftour.triple.partners%2Fbooking-management%2F827433/1/x">예약상세 바로가기</a></td></tr>
</table>`;
const KO: [string, string, string, string, string, string] = ['파트너 예약번호', '판매채널', '예약확인번호', '상품명', '예약아이템 정보', '이용예정일'];
const EN: [string, string, string, string, string, string] = ['Partner booking ID', 'Sale Channel', 'Channel booking ID', 'Product name', 'Product item information', 'Date of use'];
const tripleMail = (item: string, pax: string, timeKo: string, timeEn: string) => parseOtaEmail(
    `<strong>예약 접수</strong><p>예약 확인 후 확정 처리해주세요.</p>
     ${tripleBlock(KO, item, pax, '2026-10-29', timeKo)}
     <strong>Booking Received</strong>
     ${tripleBlock(EN, item, pax, '2026-10-29', timeEn)}`,
    '827433 [한국어 가이드] 하와이 거북이 스노클링｜후기 7000개·재방문 1위·5종 해양액티비티 예약이 접수되었습니다.(Booking Received)',
    'NOL 투어 파트너센터 <confirmation.triple@nol-universe.com>',
);

const tripleDay = tripleMail(
    '15000+리뷰, 하와이 한인 최초, 최고의 거북이 스노클링 - 2부 트립(10:30-2:30)',
    '성인가 &#x2715; 2',
    '<tr><td colspan="2" class="content-td">이용시각 10:30</td></tr>',
    '<tr><td colspan="2" class="content-td">Time of use 10:30</td></tr>',
);
assert.ok(tripleDay, '트리플 2부 파싱 실패');
assert.equal(tripleDay.kind, 'new');
assert.equal(tripleDay.platform, 'triple');
assert.equal(tripleDay.source, 'T');
assert.equal(tripleDay.orderId, '827433');
assert.equal(tripleDay.tourDate, '2026-10-29');
assert.equal(tripleDay.option, '2부');
assert.equal(tripleDay.pax, '2명');                 // 영어 블록의 같은 줄을 한 번 더 세지 않는다
assert.equal(tripleDay.adultCount, 2);
assert.equal(tripleDay.name, '(트리플 확인필요)');
assert.ok(tripleDay.note.includes('예약확인번호: PROD:fe84d3'), `채널 예약번호가 note 에 없다: ${tripleDay.note}`);
assert.ok(tripleDay.note.includes('tour.triple.partners/booking-management/827433'), '파트너센터 링크가 note 에 없다');

const tripleSunset = tripleMail(
    '[프리미엄!신혼 여행/ 커플 강추] 로맨틱 선셋 거북이 스노클링+5종 해양+와인크루즈',
    '성인 &#x2715; 2',
    '', '',   // 선셋 상품은 이용시각 줄이 없다
);
assert.ok(tripleSunset, '트리플 선셋 파싱 실패');
assert.equal(tripleSunset.option, '3부');

const tripleMorning = tripleMail(
    '15000+리뷰, 하와이 한인 최초, 최고의 거북이 스노클링 - 1부 트립(7:30-11:30)',
    '성인 &#x2715; 2<br>아동 &#x2715; 1',
    '<tr><td colspan="2" class="content-td">이용시각 07:30</td></tr>',
    '<tr><td colspan="2" class="content-td">Time of use 07:30</td></tr>',
);
assert.ok(tripleMorning, '트리플 1부 파싱 실패');
assert.equal(tripleMorning.option, '1부');
assert.equal(tripleMorning.pax, '3명');
assert.equal(tripleMorning.childCount, 1);
assert.ok(tripleMorning.note.startsWith('(아1)'), `아동 표기가 없다: ${tripleMorning.note}`);

// 같은 주소로 오는 인증번호·채팅 알림, 아직 포맷을 모르는 메일은 예약으로 만들지 않는다.
assert.equal(parseOtaEmail('<p>[ 806715 ]</p>', '[NOL 투어 파트너센터] 로그인 2차 인증번호 안내', 'confirmation.triple@nol-universe.com'), null);
assert.equal(parseOtaEmail('<p>취소</p>', '827433 … 예약이 취소되었습니다.(Booking Cancelled)', 'confirmation.triple@nol-universe.com'), null);

console.log('OK — 트리플 접수 메일 (1부/2부/선셋, 한·영 블록 중복 없음)');

// ---------------------------------------------------------------- 줌줌투어
// 실제 메일 구조 (Stibee 템플릿): 라벨/값이 각자 left/right cell 의 div 로 온다. &nbsp; 는 엔티티 그대로.
const zzCell = (label: string, value: string) => `
<table class="stb-left-cell"><tbody><tr><td><table><tbody><tr><td>${label}</td></tr></tbody></table></td></tr></tbody></table>
<table class="stb-right-cell"><tbody><tr><td><table><tbody><tr><td>${value}</td></tr></tbody></table></td></tr></tbody></table>`;
const zzNew = parseOtaEmail(
    `<div style="display: none;">&nbsp;</div>
     <div><span><span class="stb-bold">줌줌투어<span> 예약 요청</span> 접수</span></span></div>
     <td><div>Sunjung Lee 님으로부터 새로운 예약이 접수됐습니다. [예약 상황 확인하기] 버튼을 누른 후, 예약 요청에 대한 답변 혹은 확정을 해주시기 바랍니다.&nbsp;</div></td>
     ${zzCell('<div><span>예약 여행</span></div>', '<div><span><a href="https://www.zoomzoomtour.com/tour/15767">[통합후기 15,000개 하와이1위 지붕있는배] 거북이 스노클링 + 5종 해양 액티비티</a></span></div>')}
     ${zzCell('<div><span>예약 번호</span></div>', '<div><span><span class="stb-bold">614652</span></span></div>')}
     ${zzCell('<div><span>예약 신청일<br></span></div>', '<div><span>2026-09-22</span></div>')}
     ${zzCell('<div>\n<div><span>여행일</span></div>\n</div>', '<div><span> <span class="stb-bold">2026-10-24</span></span></div>')}
     ${zzCell('<div><span class="stb-bold">인원</span>&nbsp;&nbsp;</div>', '<div><span class="stb-bold">&nbsp;2</span></div>')}
     ${zzCell('<div><span class="stb-bold">예약 상태</span>&nbsp;&nbsp;</div>', '<div><span class="stb-bold stb-fore-colored"> 예약 요청</span></div>')}`,
    '[줌줌투어] 예약이 접수됐습니다! - 예약번호 614652',
    '줌줌투어 <noreply@zoomzoomtour.com>',
);
assert.ok(zzNew, '줌줌 접수 파싱 실패');
assert.equal(zzNew.kind, 'new');
assert.equal(zzNew.platform, 'zoomzoom');
assert.equal(zzNew.source, 'Z');
assert.equal(zzNew.orderId, '614652');
assert.equal(zzNew.name, 'Sunjung Lee');
assert.equal(zzNew.tourDate, '2026-10-24');
assert.equal(zzNew.pax, '2명');
assert.equal(zzNew.option, '');                     // 부는 운영자가 채운다

const zzCancel = parseOtaEmail(
    `<div><span><span class="stb-bold"><span>예약 번호 : 609359</span></span></span></div>
     <div><span>취소 및 환불</span> 완료</div>
     <div class="stb-left-cell"><div><span class="stb-bold">취소 상품</span></div></div>
     <div class="stb-right-cell"><div>[줌줌후기 1위 하와이 베스트셀러] 거북이 스노클링 + 5종 해양 액티비티</div></div>
     <div class="stb-left-cell"><div><span class="stb-bold">예약 번호</span></div></div>
     <div class="stb-right-cell"><div>609359</div></div>`,
    '[줌줌투어] 예약번호: 609359 - 심 규식님의 예약 취소 및 환불을 완료하였습니다.',
    'noreply@zoomzoomtour.com',
);
assert.ok(zzCancel, '줌줌 취소 파싱 실패');
assert.equal(zzCancel.kind, 'cancel');
assert.equal(zzCancel.orderId, '609359');
assert.equal(zzCancel.name, '심 규식');

// 문의·메시지·후기 알림은 예약으로 만들지 않는다 (제목 검색에도 안 걸리지만 파서도 거른다).
assert.equal(parseOtaEmail('<p>후기</p>', '[줌줌투어] 예약번호 : 610178의 새로운 여행 후기가 도착했습니다.', 'noreply@zoomzoomtour.com'), null);

console.log('OK — 줌줌투어 접수/취소 메일');

// ---------------------------------------------------------------- Viator 인원 구분
// 실제 메일은 "2 Adults, 1 Child" / "2 Adults, 2 Children" 한 줄로 온다. 구분이 여럿이어도 전부 센다.
const viatorPax = (travelers: string) => parseOtaEmail(
    `<div>
      <p>Booking Reference: BR-1453085517</p>
      <p>Travel Date: Sat, Oct 03, 2026</p>
      <p>Lead Traveler Name: Gargi Nejad</p>
      <p>Traveler Names: Gargi Nejad, Sia Nejad, Brexton Nejad, Kingsley Nejad</p>
      <p>Travelers: ${travelers}</p>
      <p>Tour Grade Code: TG1~10:30</p>
    </div>`,
    'New Booking for Sat, Oct 03, 2026 (#BR-1453085517)',
    'Viator <booking@t1.viator.com>',
);
for (const [travelers, adult, child] of [
    ['2 Adults, 2 Children', 2, 2],
    ['2 Adults, 1 Child', 2, 1],
    ['1 Adult, 1 Child, 1 Infant', 1, 2],      // 예전엔 첫 아동 구분만 세서 영아가 빠졌다
    ['2 Adults, 1 Youth', 2, 1],               // 예전엔 Youth 를 아예 안 셌다
    ['1 Senior, 1 Adult', 2, 0],
] as const) {
    const b = viatorPax(travelers);
    assert.ok(b, `viator 파싱 실패: ${travelers}`);
    assert.equal(b.adultCount, adult, `성인 수: ${travelers}`);
    assert.equal(b.childCount, child, `아동 수: ${travelers}`);
    assert.equal(b.pax, `${adult + child}명`, `총원: ${travelers}`);
    if (child) assert.ok(b.note.startsWith(`(아${child})`), `아동 표기 없음: ${travelers} → ${b.note}`);
}
console.log('OK — Viator 인원 구분 (Adults/Children/Infant/Youth/Senior)');

// ---------------------------------------------------------------- 여기어때 옵션 줄
// 상품명 끝에 "(옵션:선셋)" 이 붙는 리스팅. 상품 줄을 옵션으로 읽으면 1부 예약이 3부가 된다 (실제 메일 그대로).
const yeogiMail = (option: string) => parseOtaEmail(
    `・상품: [통합후기15,000개·루프탑배·무료픽업]하와이 거북이스노클링+5종해양+라면 (옵션:선셋)<br/>・옵션: ${option} <br/>・추가 옵션: -<br/>・총 인원: 1명 (성인x1)<br/>・이용일: 2026.10.12(월)<br/><br/>예약 확인하기: https://tna.goodchoice.kr/reservation/detail/26100719014256GT1`,
    '[여기어때] 예약이 확정되었어요. 예약 내용을 꼭 확인해주세요.',
    'noreply@yeogi.com',
);
for (const [option, want] of [
    ['1부 오전 거북이 스노클링', '1부'],
    ['2부 오전 거북이 스노클링', '2부'],
    ['3부 거북이 스노클링+선셋&amp;와인 크루즈', '3부'],
] as const) {
    const b = yeogiMail(option);
    assert.ok(b, `여기어때 파싱 실패: ${option}`);
    assert.equal(b.option, want, `여기어때 옵션: ${option}`);
    assert.ok(!b.note.includes('옵션: 선셋)'), `상품명의 (옵션:선셋) 이 옵션으로 들어갔다: ${b.note}`);
}
console.log('OK — 여기어때 옵션 줄 (상품명의 "(옵션:선셋)" 무시)');

// ---------------------------------------------------------------- GYG 새 상품 제목 (2026-10)
// 제목에 "Free Pickup" 이 들어가면서 상품명이 픽업 주소로 읽혔다 (실제 GYG83W6MKA28 구조).
const gygNewTitle = parseOtaEmail(
    `<h1>Hi Supply Partner, great news!<br>Your offer has been booked:</h1>
     <p class="activity activity-title">Waikiki: Turtle Canyon Snorkel, 6 Activities &amp; Free Pickup</p>
     <p class="activity activity-option-title">[4HR w/PickUp] Waikiki Turtle Canyon Snorkel 6-in-1 Activity</p>
     <div class="left-content"><p class="title">Reference number</p></div><div class="right-content"><a><strong>GYG83W6MKA28</strong></a></div>
     <div class="left-content"><p class="title">Date</p></div><div class="right-content"><span><strong>December 16, 2026, 8:00 AM</strong></span></div>
     <div class="left-content"><p class="title">Number of participants</p></div><div class="right-content"><span><strong>2 x</strong> Adults (Age 8 - 99)</span></div>
     <div class="left-content"><p class="title">Main customer</p></div><div class="right-content"><span>Margaret Anne Connolly</span><a><br> customer-toomofbytmj4qdxr@reply.getyourguide.com</a><br><span>Phone: +61412009788</span></div>
     <div class="left-content"><p class="title">Pickup</p></div><div class="right-content"><span>Starbucks Coffee Company, 410 Atkinson Dr, Honolulu, HI 96814, USA</span><a><br> Open in Google Maps</a></div>
     <div class="left-content"><p class="title">Price</p></div><div class="right-content"><span>$ 240.00</span></div>`,
    'Booking - S257755 - GYG83W6MKA28',
    'GetYourGuide <do-not-reply@notification.getyourguide.com>',
);
assert.ok(gygNewTitle, 'gyg 새 제목 파싱 실패');
assert.equal(gygNewTitle.pickupLocation, 'Starbucks Coffee Company, 410 Atkinson Dr, Honolulu, HI 96814, USA');
assert.equal(gygNewTitle.name, 'Margaret Anne Connolly');
assert.equal(gygNewTitle.option, '1부');
assert.equal(gygNewTitle.pax, '2명');
console.log('OK — GYG 새 상품 제목("Free Pickup")에서도 픽업 칸을 읽음');

// ---------------------------------------------------------------- WAUG (실제 메일 9181379 / 9213805 / 9198358 구조)
const waugHead = `Hello, this is WAUG<br /><br />You received a booking request for 하와이 거북이 100% 보장 스노클링 투어 + 5종 해양 액티비티 (선셋 옵션 선택 가능) - WAUG Exclusive<br />Please confirm the availability for the following request.<br />Click here to access our Partner Site : https://wadmin.waug.com/<br /><br /><b>[Order Detail]</b><br />`;
const waugTail = `<br />Please get back to us on the availability of this request to ensure your customer receives the best service.<br />customer@waug.com<br />Team WAUG<br />+82 070 – 4353 – 5959<br />AM 10:00 ~ PM 06:00 (GMT+9)<br />`;
const waugFrom = 'WAUG <customer@waug.com>';

const waug1 = parseOtaEmail(
    `${waugHead}Order ID : 9181379<br />Product URL : https://www.waug.com/ko/goods/126174<br />Product Name : 하와이 거북이 100% 보장 스노클링 투어 + 5종 해양 액티비티 (선셋 옵션 선택 가능) - WAUG Exclusive<br />Product Option :<br />[❤️ 최저가] 와이키키 해양 액티비티 투어 Adult (만 8세 이상)*2 ([❤️ 최저가] 와이키키 해양 액티비티 투어 성인 (만 8세 이상)*2) 07:30-11:30<br />Visit Date : 2026-11-28<br />Visit Time : 07:30-11:30<br /><br /><b>[Customer Detail]</b><br />Full legal name as per passport(여권상 영문명) : CHO SEONG HOON<br />Mobile No.(휴대전화번호) : 19494338805<br />Email address(이메일) : dcc70.cho@gmail.com<br /><br /><b>[Reservation Detail]</b><br />Please enter the name of your hotel or resort in English.(호텔 혹은 리조트명을 영문으로 작성해주세요.) : the ritz carlton residence waikiki<br />Preferred messaging app(메신저 종류) : 카카오톡<br />Messenger ID(메신저 ID) : dcc70<br />${waugTail}`,
    '[WAUG] New Booking Request (Order ID : 9181379)', waugFrom,
);
assert.ok(waug1, 'WAUG 9181379 파싱 실패');
assert.equal(waug1.platform, 'waug');
assert.equal(waug1.source, 'W');
assert.equal(waug1.kind, 'new');
assert.equal(waug1.orderId, '9181379');
assert.equal(waug1.name, 'CHO SEONG HOON');       // 국문명 칸이 없으면 영문명
assert.equal(waug1.tourDate, '2026-11-28');
assert.equal(waug1.option, '1부');
assert.equal(waug1.pax, '2명');                    // 괄호 안 한글 "성인*2" 를 또 세지 않는다
assert.equal(waug1.adultCount, 2);
assert.equal(waug1.childCount, 0);
assert.equal(waug1.contact, 'dcc70');              // 수기 입력처럼 메신저 ID
assert.equal(waug1.bookerEmail, 'dcc70.cho@gmail.com');
assert.equal(waug1.pickupLocation, 'the ritz carlton residence waikiki');
assert.ok(waug1.note.includes('카카오톡: dcc70') && waug1.note.includes('휴대폰: 19494338805'), waug1.note);

const waug2 = parseOtaEmail(
    `${waugHead}Order ID : 9213805<br />Product Option :<br />[❤️ 최저가] 와이키키 해양 액티비티 투어 Adult (만 8세 이상)*2 ([❤️ 최저가] 와이키키 해양 액티비티 투어 성인 (만 8세 이상)*2) 10:30-14:30<br />Visit Date : 2026-12-02<br />Visit Time : 10:30-14:30<br /><br /><b>[Customer Detail]</b><br />Mobile No.(휴대전화번호) : 8201039031202<br />Full legal name as per passport(여권상 영문명) : KIM EUNJI<br />Email address(이메일) : ehowlskaao@naver.com<br /><br /><br /><b>[Reservation Detail]</b><br />Please enter the name of your hotel or resort in English.(호텔 혹은 리조트명을 영문으로 작성해주세요.) : Sheraton Waikiki Beach Resort<br />Hotel or resort address(호텔 or 리조트 주소) : 2255 Kalākaua Ave, Honolulu, Hawaii, 96815, United States<br />Messaging app ID (e.g. WhatsApp, Facebook, kakaotalk. LINE, WeChat, etc.)(메신저 ID) : 카카오톡/ehowlskaao<br />Preferred messaging app(메신저 종류) : 카카오톡<br />Messenger ID(메신저 ID) : ehowlskaao<br /><br />User Info 1<br />Full legal name as per passport(여권상 영문명) : KIM EUN JI<br />Date of birth(생년월일) : 1990-12-02<br />Gender(성별) : 여(Female)<br />Full legal name(국문명) : 김은지<br /><br />User Info 2<br />Full legal name as per passport(여권상 영문명) : LEE EUN YOUNG<br />Full legal name(국문명) : 이은영<br />${waugTail}`,
    '[WAUG] New Booking Request (Order ID : 9213805)', waugFrom,
);
assert.ok(waug2, 'WAUG 9213805 파싱 실패');
assert.equal(waug2.name, '김은지');                 // 대표자 = 첫 탑승자(띄어쓰기만 다름) → 국문명
assert.equal(waug2.option, '2부');
assert.equal(waug2.contact, 'ehowlskaao');
assert.equal(waug2.pickupLocation, '2255 Kalākaua Ave, Honolulu, Hawaii, 96815, United States');
assert.ok(waug2.note.includes('영문명: KIM EUNJI') && waug2.note.includes('호텔: Sheraton Waikiki Beach Resort'), waug2.note);

const waug3 = parseOtaEmail(
    `${waugHead}Order ID : 9198358<br />Product Option :<br />[❤️ 최저가] 선셋 프리미엄 크루즈 스노클링 Adult (만 8세 이상)*2 ([❤️ 최저가] 선셋 프리미엄 크루즈 스노클링 성인 (만 8세 이상)*2) 15:30-19:15<br />Visit Date : 2026-12-29<br />Visit Time : 15:30-19:15<br /><br /><b>[Customer Detail]</b><br />Full legal name as per passport(여권상 영문명) : KWON SUNGEUN<br />Mobile No.(휴대전화번호) : 8201046139474<br />Email address(이메일) : s-e0211@hanmail.net<br /><br /><b>[Reservation Detail]</b><br />Please enter the name of your hotel or resort in English.(호텔 혹은 리조트명을 영문으로 작성해주세요.) : 1920 Ala Moana Blvd, Honolulu, HI 96815 미국<br />Preferred messaging app(메신저 종류) : 카카오톡<br />Messenger ID(메신저 ID) : se0211<br />${waugTail}`,
    '[WAUG] New Booking Request (Order ID : 9198358)', waugFrom,
);
assert.ok(waug3, 'WAUG 9198358 파싱 실패');
assert.equal(waug3.option, '3부');
assert.equal(waug3.name, 'KWON SUNGEUN');

// 아동이 섞인 옵션 줄 — 영문 쪽만 센다
const waugKid = parseOtaEmail(
    `${waugHead}Order ID : 9200001<br />Product Option :<br />와이키키 해양 액티비티 투어 Adult (만 8세 이상)*2, Child (만 3-7세)*1 (와이키키 해양 액티비티 투어 성인 (만 8세 이상)*2, 아동 (만 3-7세)*1) 07:30-11:30<br />Visit Date : 2026-12-05<br />Visit Time : 07:30-11:30<br />Full legal name as per passport(여권상 영문명) : HONG GILDONG<br />Messenger ID(메신저 ID) : hong<br />${waugTail}`,
    '[WAUG] New Booking Request (Order ID : 9200001)', waugFrom,
);
assert.ok(waugKid, 'WAUG 아동 파싱 실패');
assert.equal(waugKid.pax, '3명');
assert.equal(waugKid.childCount, 1);
assert.ok(waugKid.note.startsWith('(아1)'), waugKid.note);

// 성인·어린이가 줄을 나눠 온다 (실제 메일 9306471 / 9300496 구조). 첫 줄만 읽으면 어린이가 빠진다.
const waugAdultLine = `[❤️ Lowest Price] Waikiki Marine Activity Tour Adult (Ages 8 and older)*7 ([❤️ 최저가] 와이키키 해양 액티비티 투어 성인 (만 8세 이상)*7) 07:30-11:30`;
const waugChildLine = `[❤️ Lowest Price] Waikiki Marine Activity Tour Child (Ages 3-7)*3 ([❤️ 최저가] 와이키키 해양 액티비티 투어 어린이 (만 3- 7세)*3) 07:30-11:30`;
for (const lines of [[waugAdultLine, waugChildLine], [waugChildLine, waugAdultLine]]) {
    const b = parseOtaEmail(
        `${waugHead}Order ID : 9200002<br />Product Option :<br />${lines.join('<br />')}<br />Visit Date : 2026-12-19<br />Visit Time : 07:30-11:30<br /><br /><b>[Customer Detail]</b><br />Full legal name as per passport(여권상 영문명) : HONG GILDONG<br />Messenger ID(메신저 ID) : hong<br />${waugTail}`,
        '[WAUG] New Booking Request (Order ID : 9200002)', waugFrom,
    );
    assert.ok(b, 'WAUG 성인·어린이 두 줄 파싱 실패');
    assert.equal(b.pax, '10명');
    assert.equal(b.adultCount, 7);
    assert.equal(b.childCount, 3);
    assert.equal(b.option, '1부');
    assert.ok(b.note.startsWith('(아3)'), b.note);
}

// 신규 요청이 아닌 WAUG 메일은 읽지 않는다(사람에게 한 번 알린다)
assert.equal(parseOtaEmail('<p>x</p>', '[WAUG] Booking Cancellation (Order ID : 9181379)', waugFrom), null);
console.log('OK — WAUG 신규 요청 메일 (1부/2부/선셋, 한글 중복 인원 안 셈, 국문명)');

// ---------------------------------------------------------------- 트리플 취소
// 실제로 온 577124 메일. 제목이 "취소 접수가 들어왔습니다" 라 '접수' 만 보면 신규로 읽힌다.
const tripleCancel = parseOtaEmail(
    `<div>
      <p>취소 접수</p>
      <p>확인 후 취소 처리해주세요.</p>
      <p>파트너 예약번호</p><p>577124</p>
      <p>예약확인번호</p><p>PROD:eb5676</p>
      <p>예약아이템 정보</p><p>[로맨틱 인기 상품] 선셋 크루즈 &amp; 거북이 스노클링</p>
      <p>성인 &#x2715; 2</p>
      <p>이용예정일 2026-10-28</p>
    </div>`,
    '577124 [와이키키 NO.1 거북이 스노클링]거북이 100% 보장 + 해양 5종 액티비티 (옵션: 선셋 스노쿨링) 취소 접수가 들어왔습니다.(Booking Cancellation Requested)',
    'NOL <confirmation.triple@nol-universe.com>',
);
assert.ok(tripleCancel, '트리플 취소 파싱 실패');
assert.equal(tripleCancel.kind, 'cancel');        // 'new' 로 읽히면 유령 예약이 생긴다
assert.equal(tripleCancel.orderId, '577124');
assert.equal(tripleCancel.name, '');              // 자리표시자 이름으로 엉뚱한 행을 취소하지 않게

// 신규 접수 메일은 그대로 신규여야 한다
const tripleNew = parseOtaEmail(
    `<div>
      <p>파트너 예약번호</p><p>834277</p>
      <p>예약아이템 정보</p><p>15000+리뷰 … - 2부 트립(10:30-2:30)</p>
      <p>성인 &#x2715; 2</p>
      <p>이용예정일 2026-10-27</p>
    </div>`,
    '834277 [와이키키 NO.1 거북이 스노클링] 예약 접수가 들어왔습니다.(Booking Received)',
    'NOL <confirmation.triple@nol-universe.com>',
);
assert.ok(tripleNew, '트리플 신규 파싱 실패');
assert.equal(tripleNew.kind, 'new');
assert.equal(tripleNew.orderId, '834277');
assert.equal(tripleNew.name, '(트리플 확인필요)');
assert.equal(tripleNew.option, '2부');

// ---------------------------------------------------------------- 제목에서 예약번호 뽑기
// 본문을 못 읽는 메일이라도 제목의 번호로 "이미 들어온 예약인지" 를 가린다.
for (const [subject, expected] of [
    ['필수 조치: 예약확정 요청 안내 (예약번호: YCP048073)', 'YCP048073'],   // 클룩 독촉 메일
    ['Amended Booking: Mon, Sep 28, 2026 (#BR-1450906377)', 'BR-1450906377'],
    ['577124 [와이키키 NO.1 거북이 스노클링] 취소 접수가 들어왔습니다.', '577124'],
    ['Booking detail change: - S257755 - GYG996VHXV85', 'GYG996VHXV85'],
    ['You have a message about a booking', undefined],
] as const) {
    assert.equal(orderIdFromSubject(subject), expected, `제목 파싱: ${subject}`);
}

// ---------------------------------------------------------------- 확정 처리 독촉
// 플랫폼에 들어가서 사람이 눌러야 하는 일. 못 읽은 메일로 묻히면 예약이 취소될 수 있다.
for (const subject of [
    '필수 조치: 예약확정 요청 안내 (예약번호: YCP048073)',
    '[Klook] 필수조치: 예약확정 요청 안내',
]) {
    assert.ok(isConfirmRequestSubject(subject), `확정 독촉으로 봐야 함: ${subject}`);
}
for (const subject of [
    '클룩 예약 요청',
    'You have a message about a booking',
    'Booking - S257755 - GYGLMRNQ4HWM',
]) {
    assert.ok(!isConfirmRequestSubject(subject), `확정 독촉이 아님: ${subject}`);
}

// ---------------------------------------------------------------- 클룩 포토리뷰 (끝 괄호에 부)
// 실제 메일. "요청 시간: NA" 라 시각이 없고, 여행자 줄 끝 괄호에만 부가 온다.
const klookPhoto = parseOtaEmail(
    `<table>
      ${row('예약 확인 ID', 'ABC123456')}
      ${row('요청 날짜', '2026-12-20')}
      ${row('요청 시간', 'NA')}
      ${row('패키지', '거북이 스노클링 + 해양 액티비티')}
      ${row('여행자', '5 x [📷 포토리뷰 특가] 성인(2부)')}
      ${row('영문 성', 'Mun')}
      ${row('영문 이름', 'Kichun')}
      ${row('숙박하시는 호텔 주소를 적어주세요.', '하얏트 플레이스 와이키키 비치')}
      ${row('전화번호', '+82-01043216331')}
      ${row('카카오톡', 'moondress')}
    </table>`,
    '클룩 예약 요청', 'Klook <noreply@klook.com>',
);
assert.ok(klookPhoto, '클룩 포토리뷰 파싱 실패');
assert.equal(klookPhoto.option, '2부');
assert.equal(klookPhoto.pax, '5명');
assert.equal(klookPhoto.name, 'Kichun Mun');

// 부가 여럿 섞인 그룹명은 믿지 않는다 (여기어때는 맨 뒤 시각이 진짜다)
assert.equal(optionFromTime('1부, 2부 선택 가능 / 거북이 스노클링'), '');
assert.equal(optionFromTime('1부, 2부 … / 크루즈 07:30'), '1부');   // 시각이 있으면 시각이 이긴다
assert.equal(optionFromTime('[로맨틱] 선셋 크루즈 & 거북이 스노클링'), '3부');
