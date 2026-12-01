// 계정 삭제 판단. 탈퇴(본인)와 제재(관리자) 모두 같은 삭제 절차를 쓰고, 누가 누구를 지울 수 있는지만 여기서 정한다.

// 본인 탈퇴는 항상 가능하다. 관리자가 남의 계정을 지울 때는 자기 자신과 다른 관리자는 지울 수 없다.
export function judgeAccountDelete({ actorUid, targetUid, actorIsAdmin, targetIsAdmin }) {
  if (!actorUid || !targetUid) return "invalid";
  if (actorUid === targetUid) return "self";
  if (!actorIsAdmin) return "not-admin";
  if (targetIsAdmin) return "target-admin";
  return "admin";
}
