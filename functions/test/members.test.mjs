import assert from "node:assert/strict";
import test from "node:test";
import { EXPIRING_DAYS, judgeMember, nextExpiry } from "../lib/members.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

test("인증 기록이 없으면 none이다", () => {
  assert.equal(judgeMember({ expiresAtMs: null }, NOW), "none");
  assert.equal(judgeMember({ expiresAtMs: undefined }, NOW), "none");
});

test("만료 시각이 지났거나 지금이면 expired다", () => {
  assert.equal(judgeMember({ expiresAtMs: NOW - 1 }, NOW), "expired");
  assert.equal(judgeMember({ expiresAtMs: NOW }, NOW), "expired");
});

test("만료 14일 이내는 expiring, 그 밖은 active다", () => {
  assert.equal(judgeMember({ expiresAtMs: NOW + EXPIRING_DAYS * DAY }, NOW), "expiring");
  assert.equal(judgeMember({ expiresAtMs: NOW + EXPIRING_DAYS * DAY + 1 }, NOW), "active");
});

test("연장은 오늘부터 유효기간만큼, 해제는 지금이다", () => {
  assert.equal(nextExpiry("extend", NOW, 365), NOW + 365 * DAY);
  assert.equal(nextExpiry("revoke", NOW, 365), NOW);
  assert.equal(nextExpiry("other", NOW, 365), null);
});
