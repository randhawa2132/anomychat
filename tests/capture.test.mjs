import test from "node:test";
import assert from "node:assert/strict";
import { captureKind, captureText, isCaptureShortcut } from "../src/capture.ts";

const keys = (key, code, metaKey = false, shiftKey = false) => ({ key, code, metaKey, shiftKey });

test("recognises capture shortcuts and leaves ordinary typing alone", () => {
  assert.equal(isCaptureShortcut(keys("PrintScreen", "PrintScreen")), true);
  assert.equal(isCaptureShortcut(keys("S", "KeyS", true, true)), true);
  assert.equal(isCaptureShortcut(keys("$", "Digit4", true, true)), true);
  assert.equal(isCaptureShortcut(keys("S", "KeyS", false, true)), false);
  assert.equal(isCaptureShortcut(keys("s", "KeyS", true, false)), false);
});

test("unknown kinds read as a plain screenshot", () => {
  assert.equal(captureKind("print"), "print");
  for (const value of [undefined, null, 5, "toString", "<b>"]) assert.equal(captureKind(value), "screenshot");
  assert.equal(captureText("shortcut"), "may have taken a screenshot");
});
