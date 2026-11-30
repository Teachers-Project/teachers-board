import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import nodemailer from "nodemailer";
import { isAllowedTeacherEmail, normalizeEmail } from "./lib/domains.js";
import { CODE_TTL_MS, hashCode, judgeCode, makeCode } from "./lib/code.js";
import { judgeReport, reportKey, shouldHide } from "./lib/report.js";

setGlobalOptions({ region: "asia-northeast3", maxInstances: 10 });
initializeApp();
const db = getFirestore();

const gmailUser = defineSecret("GMAIL_USER");
const gmailAppPassword = defineSecret("GMAIL_APP_PASSWORD");

const RESEND_WAIT_MS = 60 * 1000; // 재발송은 1분 뒤부터
const VERIFY_DAYS = 365;          // 교사 인증 유효기간 1년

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
    subject: "[클래스벨] 교사 인증번호",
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
  const batch = db.batch();
  batch.set(db.doc(`teacherVerifications/${uid}`), {
    emailDomain: data.email.slice(data.email.lastIndexOf("@") + 1),
    verifiedAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + VERIFY_DAYS * 24 * 60 * 60 * 1000)
  });
  batch.delete(ref);
  await batch.commit();

  return { ok: true, validDays: VERIFY_DAYS };
});

// 교사가 글이나 공개 문제를 신고한다. 서로 다른 교사 3명이면 목록에서 숨긴다.
export const reportContent = onCall(async (request) => {
  const uid = requireAuth(request);
  const type = request.data?.type;
  const targetId = String(request.data?.id ?? "").trim();
  const collection = type === "post" ? "posts" : type === "question" ? "public_questions" : null;
  if (!collection || !targetId) {
    throw new HttpsError("invalid-argument", "신고 대상이 올바르지 않습니다.");
  }

  const verification = await db.doc(`teacherVerifications/${uid}`).get();
  const verified = verification.exists && verification.data().expiresAt.toMillis() > Date.now();

  const targetRef = db.doc(`${collection}/${targetId}`);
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
    tx.set(reportRef, { type, targetId, reporterUid: uid, createdAt: FieldValue.serverTimestamp() });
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
      throw new HttpsError("not-found", "신고할 글을 찾을 수 없습니다.");
    case "own":
      throw new HttpsError("failed-precondition", "본인 글은 신고할 수 없습니다.");
    case "duplicate":
      return { ok: true, duplicate: true };
    default:
      return { ok: true, duplicate: false, hidden: outcome.hidden };
  }
});
