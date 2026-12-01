import assert from "node:assert/strict";
import test from "node:test";
import { banKey, judgeAccountDelete } from "../lib/account.js";

test("본인 탈퇴는 관리자 여부와 상관없이 허용된다", () => {
  assert.equal(judgeAccountDelete({ actorUid: "a", targetUid: "a", actorIsAdmin: false, targetIsAdmin: false }), "self");
  assert.equal(judgeAccountDelete({ actorUid: "a", targetUid: "a", actorIsAdmin: true, targetIsAdmin: true }), "self");
});

test("관리자가 아니면 남의 계정을 지울 수 없다", () => {
  assert.equal(judgeAccountDelete({ actorUid: "a", targetUid: "b", actorIsAdmin: false, targetIsAdmin: false }), "not-admin");
});

test("관리자는 일반 교사 계정을 지울 수 있다", () => {
  assert.equal(judgeAccountDelete({ actorUid: "a", targetUid: "b", actorIsAdmin: true, targetIsAdmin: false }), "admin");
});

test("관리자는 다른 관리자 계정을 지울 수 없다", () => {
  assert.equal(judgeAccountDelete({ actorUid: "a", targetUid: "b", actorIsAdmin: true, targetIsAdmin: true }), "target-admin");
});

test("식별자가 없으면 거부한다", () => {
  assert.equal(judgeAccountDelete({ actorUid: "", targetUid: "b", actorIsAdmin: true, targetIsAdmin: false }), "invalid");
  assert.equal(judgeAccountDelete({ actorUid: "a", targetUid: "", actorIsAdmin: true, targetIsAdmin: false }), "invalid");
});

test("차단 키는 대소문자·공백과 상관없이 같고, 메일 원문을 담지 않는다", () => {
  assert.equal(banKey(" Teacher@Gmail.com "), banKey("teacher@gmail.com"));
  assert.notEqual(banKey("a@gmail.com"), banKey("b@gmail.com"));
  assert.match(banKey("a@gmail.com"), /^[0-9a-f]{64}$/);
  assert.ok(!banKey("a@gmail.com").includes("gmail"));
});
