// 클래스벨 방 정리 판단. 방 문서가 지워져도 하위 컬렉션(참가자·답·결과 등)은 남기 때문에,
// 서버가 주기적으로 고아 기록과 오래된 방을 찾아 지운다.

export const ROOM_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 방은 만든 지 24시간 뒤 정리한다

// exists: 방 문서가 있는지, createdAtMs: 방을 만든 시각(ms, 없으면 null)
// 돌려주는 값: "orphan" 방 문서는 없고 하위 기록만 남음 / "stale" 오래된 방 / "keep" 그대로 둠
export function judgeRoom({ exists, createdAtMs }, nowMs, maxAgeMs = ROOM_MAX_AGE_MS) {
  if (!exists) return "orphan";
  if (!Number.isFinite(createdAtMs)) return "keep"; // 만든 시각을 모르면 건드리지 않는다
  return nowMs - createdAtMs > maxAgeMs ? "stale" : "keep";
}
