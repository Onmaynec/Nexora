"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveReleaseEvidenceState } = require("../scripts/resolve-release-evidence-state.cjs");

const identity = { version: "3.6.0", tag: "v3.6.0" };
const resolve = (evidence) => resolveReleaseEvidenceState("3.6.0", { ...identity, ...evidence });

test("post-release gate does not require artifact evidence for an unpublished candidate", () => {
  assert.equal(resolve({ status: "implementation-candidate", published: false }), "unpublished");
  assert.equal(resolve({ status: "release-approved", published: false }), "unpublished");
});

test("post-release gate keeps published and historical release checks enabled", () => {
  assert.equal(resolve({ status: "published", published: true }), "published");
  assert.equal(resolve({ status: "published" }), "published");
});

test("post-release gate fails closed on unknown, contradictory and mismatched evidence", () => {
  for (const evidence of [
    { status: "unknown", published: false },
    { status: "implementation-candidate", published: true },
    { status: "published", published: false },
    { status: "implementation-candidate", published: false, tag: "v3.5.0" },
  ]) assert.throws(() => resolve(evidence));
});
