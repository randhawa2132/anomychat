import test from "node:test";
import assert from "node:assert/strict";
import { cleanRefs, sameRefs } from "../src/refs.ts";

test("saved message references are checked, unique and limited", () => {
  assert.deepEqual(cleanRefs([["!a:x", "$1"], ["!b:x", "$1"], ["a", "$2"], ["!a:x", "2"], null, "x", ["!a:x", "$3", "extra"]]), [["!a:x", "$1"], ["!a:x", "$3"]]);
  assert.deepEqual(cleanRefs("nonsense"), []);
  assert.equal(cleanRefs(Array.from({ length: 2000 }, (_, n) => ["!a:x", `$${n}`])).length, 600);
  assert.equal(sameRefs([["!a:x", "$1"], ["!a:x", "$2"]], [["!a:x", "$2"], ["!a:x", "$1"]]), true);
  assert.equal(sameRefs([["!a:x", "$1"]], [["!a:x", "$2"]]), false);
});
