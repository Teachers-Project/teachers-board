import test from "node:test";
import assert from "node:assert/strict";
import { TEACHER_EMAIL_DOMAINS, isAllowedTeacherEmail } from "../lib/domains.js";

test("허용 도메인은 21개(강원 gwe, 전북 jbedu, 전남광주 jge 포함)", () => {
  assert.equal(TEACHER_EMAIL_DOMAINS.length, 21);
});

test("강원특별자치도교육청 gwe.go.kr 메일이 통과한다", () => {
  assert.equal(isAllowedTeacherEmail("teacher@gwe.go.kr"), true);
  assert.equal(isAllowedTeacherEmail("teacher@gwe.go.kr.evil.com"), false);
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

test("전북 jbedu.kr, 전남광주 jge.go.kr 메일이 통과한다", () => {
  assert.equal(isAllowedTeacherEmail("t@jbedu.kr"), true);
  assert.equal(isAllowedTeacherEmail("t@jge.go.kr"), true);
  assert.equal(isAllowedTeacherEmail("t@jbedu.kr.evil.com"), false);
});
