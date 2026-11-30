import { createHash, randomInt, timingSafeEqual } from "node:crypto";

export const CODE_TTL_MS = 5 * 60 * 1000; // 인증번호 5분
export const MAX_ATTEMPTS = 5;            // 틀린 횟수 5번이면 번호 무효

// 6자리 인증번호를 만든다. 앞자리 0도 유지한다.
export function makeCode() {
  return String(randomInt(0, 1000000)).padStart(6, "0");
}

// 번호 원문은 저장하지 않는다. uid를 섞어 해시로만 보관한다.
export function hashCode(uid, code) {
  return createHash("sha256").update(`${uid}:${code}`).digest("hex");
}

function sameHash(uid, code, savedHash) {
  const given = Buffer.from(hashCode(uid, code));
  const saved = Buffer.from(String(savedHash ?? ""));
  return given.length === saved.length && timingSafeEqual(given, saved);
}

// 입력 한 번을 판정한다. 결과는 "format" | "missing" | "expired" | "locked" | "wrong" | "ok".
// record = { codeHash, attempts, expiresAtMs } 또는 null
export function judgeCode(record, uid, code, nowMs) {
  const value = String(code ?? "");
  if (!/^\d{6}$/.test(value)) return "format";
  if (!record) return "missing";
  if (record.expiresAtMs < nowMs) return "expired";
  if ((record.attempts ?? 0) >= MAX_ATTEMPTS) return "locked";
  return sameHash(uid, value, record.codeHash) ? "ok" : "wrong";
}
