import test from "node:test";
import assert from "node:assert/strict";
import { HIDE_THRESHOLD, judgeReport, reportKey, shouldHide } from "../lib/report.js";

test("기준은 서로 다른 교사 3명", () => {
  assert.equal(HIDE_THRESHOLD, 3);
  assert.equal(shouldHide(2), false);
  assert.equal(shouldHide(3), true);
  assert.equal(shouldHide(5), true);
});

test("인증되지 않은 교사는 신고할 수 없다", () => {
  assert.equal(judgeReport({ verified: false, isOwner: false, alreadyReported: false }), "not-verified");
});

test("본인 글은 신고할 수 없다", () => {
  assert.equal(judgeReport({ verified: true, isOwner: true, alreadyReported: false }), "own");
});

test("같은 교사의 중복 신고는 1건으로 본다", () => {
  assert.equal(judgeReport({ verified: true, isOwner: false, alreadyReported: true }), "duplicate");
});

test("정상 신고는 ok", () => {
  assert.equal(judgeReport({ verified: true, isOwner: false, alreadyReported: false }), "ok");
});

test("신고 문서 이름은 대상과 교사별로 다르다", () => {
  assert.equal(reportKey("post", "p1", "u1"), "post_p1_u1");
  assert.notEqual(reportKey("post", "p1", "u1"), reportKey("post", "p1", "u2"));
  assert.notEqual(reportKey("post", "p1", "u1"), reportKey("question", "p1", "u1"));
});
