import assert from "node:assert/strict";
import test from "node:test";
import { ROOM_MAX_AGE_MS, judgeRoom } from "../lib/rooms.js";

const NOW = 10 * ROOM_MAX_AGE_MS;

test("방 문서가 없고 하위 기록만 남았으면 고아다", () => {
  assert.equal(judgeRoom({ exists: false, createdAtMs: null }, NOW), "orphan");
});

test("만든 지 24시간이 지난 방은 정리 대상이다", () => {
  assert.equal(judgeRoom({ exists: true, createdAtMs: NOW - ROOM_MAX_AGE_MS - 1 }, NOW), "stale");
});

test("24시간 이내의 방은 그대로 둔다", () => {
  assert.equal(judgeRoom({ exists: true, createdAtMs: NOW - ROOM_MAX_AGE_MS }, NOW), "keep");
  assert.equal(judgeRoom({ exists: true, createdAtMs: NOW - 1000 }, NOW), "keep");
});

test("만든 시각을 모르는 방은 건드리지 않는다", () => {
  assert.equal(judgeRoom({ exists: true, createdAtMs: null }, NOW), "keep");
  assert.equal(judgeRoom({ exists: true, createdAtMs: undefined }, NOW), "keep");
});
