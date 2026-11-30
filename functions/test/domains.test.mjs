import test from "node:test";
import assert from "node:assert/strict";
import { TEACHER_EMAIL_DOMAINS, isAllowedTeacherEmail } from "../lib/domains.js";

test("허용 도메인은 온도와 같은 18개", () => {
  assert.equal(TEACHER_EMAIL_DOMAINS.length, 18);
});

test("교육청 공직 메일만 통과한다", () => {
  assert.equal(isAllowedTeacherEmail("Teacher@sen.go.kr"), true);
  assert.equal(isAllowedTeacherEmail("  kim@goe.go.kr "), true);
  assert.equal(isAllowedTeacherEmail("a@gmail.com"), false);
  assert.equal(isAllowedTeacherEmail("a@sen.go.kr.evil.com"), false);
  assert.equal(isAllowedTeacherEmail("@sen.go.kr"), false);
  assert.equal(isAllowedTeacherEmail("a@"), false);
  assert.equal(isAllowedTeacherEmail(undefined), false);
});
