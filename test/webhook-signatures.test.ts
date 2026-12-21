import { test } from "node:test";
import assert from "node:assert/strict";
import { signMeta, signStripe, verifyMeta, verifyStripe } from "../src/webhook-signatures.ts";

test("stripe signature: valid, tampered body, wrong secret, stale timestamp", () => {
  const body = '{"id":"evt_1"}';
  const now = 1_700_000_000_000;
  const h = signStripe(body, "whsec_a", Math.floor(now / 1000));
  assert.ok(verifyStripe(body, h, "whsec_a", 300, now));
  assert.ok(!verifyStripe(body + " ", h, "whsec_a", 300, now));
  assert.ok(!verifyStripe(body, h, "whsec_b", 300, now));
  assert.ok(!verifyStripe(body, h, "whsec_a", 300, now + 10 * 60_000));
  assert.ok(!verifyStripe(body, null, "whsec_a"));
  assert.ok(!verifyStripe(body, "garbage", "whsec_a"));
});

test("meta signature: valid, tampered, missing prefix", () => {
  const body = '{"object":"page"}';
  const h = signMeta(body, "secret");
  assert.ok(verifyMeta(body, h, "secret"));
  assert.ok(!verifyMeta(body + "x", h, "secret"));
  assert.ok(!verifyMeta(body, h.replace("sha256=", ""), "secret"));
  assert.ok(!verifyMeta(body, undefined, "secret"));
});
