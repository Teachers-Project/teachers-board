import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import nodemailer from "nodemailer";
import { isAllowedTeacherEmail, normalizeEmail } from "./lib/domains.js";
import { CODE_TTL_MS, hashCode, judgeCode, makeCode } from "./lib/code.js";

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
