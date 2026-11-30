// 신고 기준: 서로 다른 교사 3명이 신고하면 목록에서 숨긴다.
export const HIDE_THRESHOLD = 3;

// 신고 한 건의 가능 여부를 판정한다.
// 결과: "not-verified" | "own" | "duplicate" | "ok"
export function judgeReport({ verified, isOwner, alreadyReported }) {
  if (!verified) return "not-verified";
  if (isOwner) return "own";
  if (alreadyReported) return "duplicate";
  return "ok";
}

// 신고 문서 이름: 대상 하나에 교사 한 명당 한 건만 남도록 한다.
export function reportKey(type, targetId, uid) {
  return `${type}_${targetId}_${uid}`;
}

export function shouldHide(reportCount, threshold = HIDE_THRESHOLD) {
  return reportCount >= threshold;
}
