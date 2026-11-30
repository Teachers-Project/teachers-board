import test from "node:test";
import assert from "node:assert/strict";
import { CODE_TTL_MS, MAX_ATTEMPTS, hashCode, judgeCode, makeCode } from "../lib/code.js";

const UID = "teacher-1";
const NOW = 1_000_000_000_000;
const fresh = (code, overrides = {}) => ({
  codeHash: hashCode(UID, code),
  attempts: 0,
  expiresAtMs: NOW + CODE_TTL_MS,
  ...overrides,
});

test("설정값은 5분, 5회", () => {
  assert.equal(CODE_TTL_MS, 5 * 60 * 1000);
  assert.equal(MAX_ATTEMPTS, 5);
});

test("인증번호는 항상 6자리 숫자이고 앞자리 0도 유지된다", () => {
  for (let i = 0; i < 500; i += 1) {
    assert.match(makeCode(), /^\d{6}$/);
  }
});

test("해시는 같은 입력에 같고, uid가 다르면 다르다", () => {
  assert.equal(hashCode(UID, "123456"), hashCode(UID, "123456"));
  assert.notEqual(hashCode(UID, "123456"), hashCode("other", "123456"));
  assert.notEqual(hashCode(UID, "123456"), "123456");
});

test("형식이 틀리면 format", () => {
  assert.equal(judgeCode(fresh("123456"), UID, "12345", NOW), "format");
  assert.equal(judgeCode(fresh("123456"), UID, "abcdef", NOW), "format");
  assert.equal(judgeCode(fresh("123456"), UID, "1234567", NOW), "format");
  assert.equal(judgeCode(fresh("123456"), UID, undefined, NOW), "format");
});

test("기록이 없으면 missing", () => {
  assert.equal(judgeCode(null, UID, "123456", NOW), "missing");
});

test("만료 시각이 지나면 expired", () => {
  const record = fresh("123456", { expiresAtMs: NOW - 1 });
  assert.equal(judgeCode(record, UID, "123456", NOW), "expired");
});

test("틀린 횟수가 5회에 닿으면 올바른 번호여도 locked", () => {
  const record = fresh("123456", { attempts: MAX_ATTEMPTS });
  assert.equal(judgeCode(record, UID, "123456", NOW), "locked");
});

test("4회까지는 아직 입력할 수 있다", () => {
  const record = fresh("123456", { attempts: MAX_ATTEMPTS - 1 });
  assert.equal(judgeCode(record, UID, "123456", NOW), "ok");
});

test("번호가 틀리면 wrong, 맞으면 ok", () => {
  assert.equal(judgeCode(fresh("123456"), UID, "654321", NOW), "wrong");
  assert.equal(judgeCode(fresh("123456"), UID, "123456", NOW), "ok");
});

test("다른 uid의 입력은 같은 번호여도 wrong", () => {
  assert.equal(judgeCode(fresh("123456"), "someone-else", "123456", NOW), "wrong");
});

test("만료 직전(같은 시각)에는 아직 유효하다", () => {
  const record = fresh("123456", { expiresAtMs: NOW });
  assert.equal(judgeCode(record, UID, "123456", NOW), "ok");
});
