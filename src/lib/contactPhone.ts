/**
 * 연락처 칸에 카톡 ID 와 번호가 같이 있으면("카톡 : abcd / 연락처 : 010…", 클룩) 번호 부분만.
 * 그 밖에는 칸 그대로. 알림톡 발송(alimtalk.ts)과 수기 예약 매칭(check-ota-emails)이 쓴다.
 */
export function phonePartOf(contact: string): string {
    return contact.match(/연락처\s*[:：]\s*([^/]+)/)?.[1]?.trim() ?? contact;
}
