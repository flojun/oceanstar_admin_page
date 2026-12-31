/**
 * 마이리얼트립 상품 중 **스노클링 한 행으로 끝나지 않는 것**을 가려낸다.
 *
 *   콤보   [하와이 인기 액티비티를 한번에!] 거북이 스노클링+제트스키/패러세일링+왕복 픽업제공
 *          콤보패키지A: 거북이 스노클링 + 제트스키
 *          콤보패키지B: 거북이 스노클링 + 패러 세일링
 *          → 웹사이트 콤보처럼 두 행(스노클링 + 패러/제트). 패러/제트 날짜는 메일에 없다.
 *
 *   패키지 [와이키키 픽업 포함*신혼여행/ 커플 추천] 하와이 스릴 끝판왕 패러세일링/제트스키 패키지
 *          옵션: 패러세일링만 · 제트스키만 · 패러세일링 + 제트스키
 *          → 옵션을 넣지 않고 '확인필요' 로 보류한다.
 *
 * 판정은 옵션명 기준. 콤보 상품명에도 "제트스키/패러세일링" 이 둘 다 들어 있어 상품명으로는 못 가른다.
 */
export type MrtProductKind =
    | { kind: 'normal' }
    | { kind: 'combo'; activity: '패러' | '제트' | '패러및제트' }
    | { kind: 'package' };

export function classifyMrtProduct(productName: string, optionName: string): MrtProductKind {
    const opt = optionName.replace(/\s+/g, '');
    const para = /패러/.test(opt);
    const jet = /제트/.test(opt);

    if (/스노클링/.test(opt) && (para || jet)) {
        return { kind: 'combo', activity: para && jet ? '패러및제트' : para ? '패러' : '제트' };
    }
    // 옵션명에 종목이 빠진 콤보도 패키지 문자로 가린다 (A=스노클링+제트, B=스노클링+패러)
    const pkg = opt.match(/콤보패키지([AB])/i)?.[1]?.toUpperCase();
    if (pkg) return { kind: 'combo', activity: pkg === 'A' ? '제트' : '패러' };
    if (/스노클링/.test(opt)) return { kind: 'normal' };

    // 스노클링 없이 패러/제트만 있는 상품. 옵션명에 없으면 상품명으로 본다.
    if (para || jet || /패러|제트/.test(productName.replace(/\s+/g, ''))) return { kind: 'package' };
    return { kind: 'normal' };
}

/** 콤보의 패러/제트 행 메모에 붙는 표식. 취소 메일이 오면 이걸로 짝 행을 찾는다. */
export const comboPairTag = (orderNumber: string) => `[마이리얼트립 콤보 짝: ${orderNumber}]`;
