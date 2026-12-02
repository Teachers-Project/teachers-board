// 관리자 회원 관리 판단. 회원의 교사 인증 상태와 인증 연장·해제 시 새 만료 시각을 정한다.

const DAY_MS = 24 * 60 * 60 * 1000;
export const EXPIRING_DAYS = 14; // 만료 14일 전부터 "곧 만료"로 본다

// 돌려주는 값: "none" 인증 기록 없음 / "expired" 만료 / "expiring" 곧 만료 / "active" 유효
export function judgeMember({ expiresAtMs }, nowMs) {
  if (!Number.isFinite(expiresAtMs)) return "none";
  if (expiresAtMs <= nowMs) return "expired";
  return expiresAtMs - nowMs <= EXPIRING_DAYS * DAY_MS ? "expiring" : "active";
}

// extend: 오늘부터 validDays일 / revoke: 지금 끝낸다. 그 밖의 값은 null.
export function nextExpiry(action, nowMs, validDays) {
  if (action === "extend") return nowMs + validDays * DAY_MS;
  if (action === "revoke") return nowMs;
  return null;
}
