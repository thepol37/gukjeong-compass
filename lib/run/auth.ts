// Design Ref: §4.3 / §8 — 정기 실행 주소는 CRON_SECRET 이 맞아야만 동작한다.
// Vercel Cron 은 CRON_SECRET 환경 변수가 있으면 "Authorization: Bearer <값>" 헤더를 붙여 부른다.

import { timingSafeEqual } from "node:crypto";

/**
 * 요청의 Authorization 헤더가 "Bearer <CRON_SECRET>" 인지 확인한다.
 * 비밀 값이 설정되어 있지 않으면 누구도 통과시키지 않는다. (설정 실수로 주소가 열리는 일을 막는다)
 * 값은 시간차 공격을 피하려고 길이와 무관하게 같은 방식으로 비교한다.
 */
export function isAuthorized(authorization: string | null, secret: string | undefined): boolean {
  const expected = secret?.trim();
  if (!expected || !authorization) return false;
  const given = Buffer.from(authorization);
  const want = Buffer.from(`Bearer ${expected}`);
  // 길이가 다르면 timingSafeEqual 이 오류를 내므로, 같은 길이의 값으로 비교한 뒤 길이도 함께 확인한다.
  const sameLength = given.length === want.length;
  const equal = timingSafeEqual(sameLength ? given : want, want);
  return sameLength && equal;
}
