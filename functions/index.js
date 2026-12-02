import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { setGlobalOptions } from "firebase-functions/v2";
import { onDocumentCreated, onDocumentDeleted } from "firebase-functions/v2/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import nodemailer from "nodemailer";
import { isAllowedTeacherEmail, normalizeEmail } from "./lib/domains.js";
import { CODE_TTL_MS, hashCode, judgeCode, makeCode } from "./lib/code.js";
import { judgeReport, reportKey, shouldHide } from "./lib/report.js";
import { banKey, judgeAccountDelete } from "./lib/account.js";
import { judgeRoom } from "./lib/rooms.js";
import { judgeMember, nextExpiry } from "./lib/members.js";

setGlobalOptions({ region: "asia-northeast3", maxInstances: 10 });
initializeApp();
const db = getFirestore();

const gmailUser = defineSecret("GMAIL_USER");
const gmailAppPassword = defineSecret("GMAIL_APP_PASSWORD");

const RESEND_WAIT_MS = 60 * 1000; // 재발송은 1분 뒤부터
const VERIFY_DAYS = 365;          // 교사 인증 유효기간 1년
const CONSENT_VERSION = "2026-12-01"; // 약관·개인정보 안내 시행일

// 교사 인증 만료 시각(ms)을 로그인 토큰에 심는다. 다른 서비스(생기부 도우미 API)가 토큰만 보고 교사 여부를 판단한다.
// 기존 클레임(관리자 등)은 그대로 두고 teacherUntil만 바꾼다. 토큰은 다시 발급받아야 반영된다.
async function setTeacherClaim(uid, untilMs) {
  const user = await getAuth().getUser(uid);
  await getAuth().setCustomUserClaims(uid, { ...(user.customClaims ?? {}), teacherUntil: untilMs });
}

function requireAuth(request) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "로그인한 뒤 이용해 주세요.");
  }
  return request.auth.uid;
}

export const sendTeacherCode = onCall({ secrets: [gmailUser, gmailAppPassword] }, async (request) => {
  const uid = requireAuth(request);
  const email = normalizeEmail(request.data?.email);
  if (!isAllowedTeacherEmail(email)) {
    throw new HttpsError("invalid-argument", "교육청 공직 메일(예: @sen.go.kr)만 사용할 수 있습니다.");
  }

  // 약관·개인정보 수집 동의와 만 14세 이상 확인이 없으면 메일 주소를 받지 않는다.
  const consent = request.data?.consent;
  if (!consent || consent.terms !== true || consent.privacy !== true || consent.age14 !== true || consent.version !== CONSENT_VERSION) {
    throw new HttpsError("failed-precondition", "이용약관과 개인정보 수집·이용에 동의해 주세요.");
  }

  // 제재로 삭제된 계정은 같은 구글 계정으로 다시 인증할 수 없다.
  const account = await getAuth().getUser(uid);
  if (account.email && (await db.doc(`bannedAccounts/${banKey(account.email)}`).get()).exists) {
    throw new HttpsError("permission-denied", "이용이 제한된 계정입니다. 문의: ybs8624@naver.com");
  }

  const ref = db.doc(`emailCodes/${uid}`);
  const previous = await ref.get();
  if (previous.exists && Date.now() - previous.data().sentAt.toMillis() < RESEND_WAIT_MS) {
    throw new HttpsError("resource-exhausted", "잠시 뒤에 다시 요청해 주세요.");
  }

  const code = makeCode();
  await ref.set({
    email,
    codeHash: hashCode(uid, code),
    sentAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + CODE_TTL_MS),
    consentVersion: CONSENT_VERSION,
    attempts: 0
  });

  // 에뮬레이터에서는 실제 메일을 보내지 않고, 번호를 콘솔에 출력한다(개발용).
  if (process.env.FUNCTIONS_EMULATOR === "true") {
    console.log(`[emulator] teacher code for ${email}: ${code}`);
    return { ok: true, expiresInSeconds: CODE_TTL_MS / 1000 };
  }

  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: { user: gmailUser.value(), pass: gmailAppPassword.value() }
  });
  await transport.sendMail({
    from: gmailUser.value(),
    to: email,
    subject: "[교무실 서랍] 교사 인증번호",
    text: `인증번호는 ${code} 입니다. 5분 안에 입력해 주세요.`
  });

  return { ok: true, expiresInSeconds: CODE_TTL_MS / 1000 };
});

export const verifyTeacherCode = onCall(async (request) => {
  const uid = requireAuth(request);
  const code = String(request.data?.code ?? "").trim();
  const ref = db.doc(`emailCodes/${uid}`);
  const snap = await ref.get();
  const data = snap.exists ? snap.data() : null;
  const record = data
    ? { codeHash: data.codeHash, attempts: data.attempts ?? 0, expiresAtMs: data.expiresAt.toMillis() }
    : null;

  const status = judgeCode(record, uid, code, Date.now());
  if (status === "format") {
    throw new HttpsError("invalid-argument", "인증번호 6자리를 입력해 주세요.");
  }
  if (status === "missing") {
    throw new HttpsError("not-found", "인증번호를 먼저 요청해 주세요.");
  }
  if (status === "expired") {
    await ref.delete();
    throw new HttpsError("failed-precondition", "인증번호가 만료되었습니다. 다시 요청해 주세요.");
  }
  if (status === "locked") {
    throw new HttpsError("resource-exhausted", "입력 횟수를 넘었습니다. 다시 요청해 주세요.");
  }
  if (status === "wrong") {
    await ref.update({ attempts: FieldValue.increment(1) });
    throw new HttpsError("invalid-argument", "인증번호가 맞지 않습니다.");
  }

  // 성공: 도메인과 만료일만 남기고 인증번호 기록은 지운다.
  const expiresMs = Date.now() + VERIFY_DAYS * 24 * 60 * 60 * 1000;
  const batch = db.batch();
  batch.set(db.doc(`teacherVerifications/${uid}`), {
    emailDomain: data.email.slice(data.email.lastIndexOf("@") + 1),
    verifiedAt: FieldValue.serverTimestamp(),
    consentAt: FieldValue.serverTimestamp(),
    consentVersion: data.consentVersion ?? CONSENT_VERSION,
    expiresAt: Timestamp.fromMillis(expiresMs)
  });
  batch.delete(ref);
  await batch.commit();
  await setTeacherClaim(uid, expiresMs);

  return { ok: true, validDays: VERIFY_DAYS };
});

// 이미 인증을 마친 교사의 토큰에 인증 만료일을 심는다(이 기능 도입 전에 인증한 계정, 재로그인 등).
// 클라이언트는 changed가 true이거나 토큰에 teacherUntil이 없으면 토큰을 새로 받아야 한다.
export const syncTeacherClaim = onCall(async (request) => {
  const uid = requireAuth(request);
  const snap = await db.doc(`teacherVerifications/${uid}`).get();
  const until = snap.exists ? snap.data().expiresAt.toMillis() : 0;
  if (until <= Date.now()) return { ok: true, valid: false };
  const user = await getAuth().getUser(uid);
  const changed = user.customClaims?.teacherUntil !== until;
  if (changed) await setTeacherClaim(uid, until);
  return { ok: true, valid: true, changed, teacherUntil: until };
});

// 교사가 글이나 공개 문제를 신고한다. 서로 다른 교사 3명이면 목록에서 숨긴다.
export const reportContent = onCall(async (request) => {
  const uid = requireAuth(request);
  const type = request.data?.type;
  const targetId = String(request.data?.id ?? "").trim();
  const postId = String(request.data?.postId ?? "").trim();
  const targetPath = type === "post" ? `posts/${targetId}`
    : type === "question" ? `public_questions/${targetId}`
    : type === "comment" && postId && !postId.includes("/") ? `posts/${postId}/comments/${targetId}`
    : null;
  if (!targetPath || !targetId || targetId.includes("/")) {
    throw new HttpsError("invalid-argument", "신고 대상이 올바르지 않습니다.");
  }

  const verification = await db.doc(`teacherVerifications/${uid}`).get();
  const verified = verification.exists && verification.data().expiresAt.toMillis() > Date.now();

  const targetRef = db.doc(targetPath);
  const reportRef = db.doc(`reports/${reportKey(type, targetId, uid)}`);

  const outcome = await db.runTransaction(async (tx) => {
    const target = await tx.get(targetRef);
    if (!target.exists) {
      return { status: "missing" };
    }
    const existing = await tx.get(reportRef);
    const decision = judgeReport({
      verified,
      isOwner: target.data().authorUid === uid,
      alreadyReported: existing.exists
    });
    if (decision !== "ok") {
      return { status: decision };
    }
    const count = (target.data().reportCount ?? 0) + 1;
    tx.set(reportRef, {
      type, targetId, reporterUid: uid, createdAt: FieldValue.serverTimestamp(), ...(type === "comment" ? { postId } : {})
    });
    const update = { reportCount: count };
    if (shouldHide(count)) {
      update.hidden = true;
      update.hiddenAt = FieldValue.serverTimestamp();
    }
    tx.update(targetRef, update);
    return { status: "ok", hidden: shouldHide(count) };
  });

  switch (outcome.status) {
    case "not-verified":
      throw new HttpsError("permission-denied", "교사 인증을 마친 계정만 신고할 수 있습니다.");
    case "missing":
      throw new HttpsError("not-found", "신고할 대상을 찾을 수 없습니다.");
    case "own":
      throw new HttpsError("failed-precondition", "본인이 쓴 글과 답변은 신고할 수 없습니다.");
    case "duplicate":
      return { ok: true, duplicate: true };
    default:
      return { ok: true, duplicate: false, hidden: outcome.hidden };
  }
});

// ---------- 계정 삭제 ----------
// 탈퇴(본인)와 제재(관리자)가 같은 절차를 쓴다. 글·답변·신고 기록·인증 기록을 지운 뒤 로그인 계정을 지운다.
async function purgeUser(uid) {
  // 내가 쓴 글(하위 답변 포함)
  const posts = await db.collection("posts").where("authorUid", "==", uid).get();
  for (const post of posts.docs) {
    await db.recursiveDelete(post.ref);
  }
  // 다른 사람 글에 단 내 답변
  const comments = await db.collectionGroup("comments").where("authorUid", "==", uid).get();
  for (const comment of comments.docs) {
    await comment.ref.delete();
  }
  // 내가 한 신고 기록
  const reports = await db.collection("reports").where("reporterUid", "==", uid).get();
  for (const report of reports.docs) {
    await report.ref.delete();
  }
  await db.doc(`teacherVerifications/${uid}`).delete();
  await db.doc(`emailCodes/${uid}`).delete();
  await db.doc(`users/${uid}`).delete();
  try {
    await getAuth().deleteUser(uid);
  } catch (error) {
    if (error?.code !== "auth/user-not-found") throw error;
  }
}

export const deleteMyAccount = onCall(async (request) => {
  const uid = requireAuth(request);
  await purgeUser(uid);
  return { ok: true };
});

export const adminDeleteAccount = onCall(async (request) => {
  const actorUid = requireAuth(request);
  const targetUid = String(request.data?.uid ?? "").trim();
  let targetIsAdmin = false;
  try {
    targetIsAdmin = (await getAuth().getUser(targetUid)).customClaims?.admin === true;
  } catch {
    targetIsAdmin = false;
  }
  const decision = judgeAccountDelete({
    actorUid,
    targetUid,
    actorIsAdmin: request.auth.token.admin === true,
    targetIsAdmin
  });
  if (decision === "invalid") throw new HttpsError("invalid-argument", "삭제할 계정이 올바르지 않습니다.");
  if (decision === "not-admin") throw new HttpsError("permission-denied", "관리자만 할 수 있습니다.");
  if (decision === "self") throw new HttpsError("failed-precondition", "내 계정은 탈퇴 화면에서 삭제해 주세요.");
  if (decision === "target-admin") throw new HttpsError("failed-precondition", "관리자 계정은 삭제할 수 없습니다.");

  // 삭제하기 전에 메일을 읽어 재가입 차단 기록(해시)을 남긴다.
  let targetEmail = "";
  try { targetEmail = (await getAuth().getUser(targetUid)).email ?? ""; } catch { targetEmail = ""; }
  await purgeUser(targetUid);
  if (targetEmail) {
    await db.doc(`bannedAccounts/${banKey(targetEmail)}`).set({ createdAt: FieldValue.serverTimestamp() });
  }
  await db.collection("moderationLog").add({
    adminUid: actorUid, action: "account-delete", targetType: "account", targetId: targetUid, title: "", createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true };
});

// ---------- 글·답변 정리 ----------
// 글이 지워지면(작성자·관리자·계정 삭제 어느 쪽이든) 달린 답변과 그 글에 대한 신고 기록을 함께 지운다.
export const onPostDeleted = onDocumentDeleted("posts/{postId}", async (event) => {
  const postId = event.params.postId;
  await db.recursiveDelete(db.collection(`posts/${postId}/comments`));
  const reports = await db.collection("reports").where("targetId", "==", postId).get();
  for (const report of reports.docs) await report.ref.delete();
  const replyReports = await db.collection("reports").where("postId", "==", postId).get();
  for (const report of replyReports.docs) await report.ref.delete();
});

// 답변 수는 서버가 센다. 글이 이미 지워졌으면 갱신하지 않는다.
async function bumpCommentCount(postId, delta) {
  try {
    await db.doc(`posts/${postId}`).update({ commentCount: FieldValue.increment(delta) });
  } catch (error) {
    if (error?.code !== 5) throw error; // 5: NOT_FOUND
  }
}
export const onCommentCreated = onDocumentCreated("posts/{postId}/comments/{commentId}", (event) => bumpCommentCount(event.params.postId, 1));
export const onCommentDeleted = onDocumentDeleted("posts/{postId}/comments/{commentId}", (event) => bumpCommentCount(event.params.postId, -1));

// ---------- 회원 관리(관리자) ----------
// 회원 목록은 익명을 지키려고 이메일 원문 없이 닉네임·이메일 도메인·가입일·인증 만료일만 돌려준다.
function requireAdmin(request) {
  const uid = requireAuth(request);
  if (request.auth.token.admin !== true) {
    throw new HttpsError("permission-denied", "관리자만 할 수 있습니다.");
  }
  return uid;
}

const MEMBER_LIMIT = 500;
export const adminListMembers = onCall(async (request) => {
  requireAdmin(request);
  const [snap, count] = await Promise.all([
    db.collection("users").orderBy("createdAt", "desc").limit(MEMBER_LIMIT).get(),
    db.collection("users").count().get()
  ]);
  const verifications = snap.docs.length
    ? await db.getAll(...snap.docs.map((d) => db.doc(`teacherVerifications/${d.id}`)))
    : [];
  const now = Date.now();
  const members = snap.docs.map((d, i) => {
    const v = verifications[i];
    const expiresAtMs = v.exists ? v.get("expiresAt")?.toMillis?.() ?? null : null;
    return {
      uid: d.id,
      nickname: d.get("nickname") ?? "",
      createdAt: d.get("createdAt")?.toMillis?.() ?? null,
      emailDomain: v.exists ? v.get("emailDomain") ?? "" : "",
      expiresAt: expiresAtMs,
      status: judgeMember({ expiresAtMs }, now)
    };
  });
  return { total: count.data().count, members };
});

// 교사 인증 연장(오늘부터 1년) 또는 해제(지금 끝냄). 기록은 남기고 만료일만 바꾼다.
export const adminSetVerification = onCall(async (request) => {
  const actorUid = requireAdmin(request);
  const uid = String(request.data?.uid ?? "").trim();
  const action = request.data?.action;
  const expiresMs = nextExpiry(action, Date.now(), VERIFY_DAYS);
  if (!uid || expiresMs === null) throw new HttpsError("invalid-argument", "요청이 올바르지 않습니다.");
  const ref = db.doc(`teacherVerifications/${uid}`);
  if (!(await ref.get()).exists) throw new HttpsError("not-found", "교사 인증 기록이 없는 회원입니다.");
  await ref.update({ expiresAt: Timestamp.fromMillis(expiresMs) });
  await setTeacherClaim(uid, expiresMs);
  await db.collection("moderationLog").add({
    adminUid: actorUid, action: action === "extend" ? "verify-extend" : "verify-revoke",
    targetType: "account", targetId: uid, title: "", createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true, expiresAt: expiresMs };
});

// ---------- 클래스벨 방 정리 ----------
// 교사가 방을 초기화하면 방 문서만 지워지고 참가자·답·결과 같은 하위 기록은 남는다. 방이 지워지면 하위 기록도 함께 지운다.
export const onRoomDeleted = onDocumentDeleted("rooms/{code}", async (event) => {
  await db.recursiveDelete(db.doc(`rooms/${event.params.code}`));
});

// 매일 새벽에 (1) 방 문서 없이 남은 하위 기록 (2) 만든 지 24시간 넘은 방을 지운다.
// 한 번에 지우는 방 수는 제한하고, 남은 것은 다음 날 이어서 지운다.
const ROOM_CLEAN_LIMIT = 300;
export const cleanOldRooms = onSchedule({ schedule: "every day 04:00", timeZone: "Asia/Seoul", timeoutSeconds: 540 }, async () => {
  const refs = await db.collection("rooms").listDocuments(); // 하위 컬렉션만 남은 방도 포함해 돌려준다
  const now = Date.now();
  let orphan = 0, stale = 0, left = ROOM_CLEAN_LIMIT;
  for (const ref of refs) {
    if (left <= 0) break;
    const snap = await ref.get();
    const createdAt = snap.exists ? snap.get("createdAt") : null;
    const verdict = judgeRoom({ exists: snap.exists, createdAtMs: createdAt?.toMillis?.() ?? null }, now);
    if (verdict === "keep") continue;
    await db.recursiveDelete(ref);
    left -= 1;
    if (verdict === "orphan") orphan += 1; else stale += 1;
  }
  console.log(`클래스벨 방 정리: 확인 ${refs.length}개, 고아 ${orphan}개, 오래된 방 ${stale}개 삭제`);
});
