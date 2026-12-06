"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { checkReleaseConsistency } = require("../scripts/check-release-consistency.cjs");

const root = path.resolve(__dirname, "..");
const version = require("../package.json").version;
const fixtureFiles = [
  "package.json",
  "package-lock.json",
  "client/src/api.js",
  "android/app/build.gradle.kts",
  "android/README.md",
  "README.md",
  "PROJECT_INDEX.md",
  "docs/README.md",
  "docs/ARCHITECTURE.md",
  "docs/SECURITY_MODEL.md",
  "docs/releases/README.md",
  "SECURITY.md",
  "SECURITY_AUDIT.md",
  "SUPPORT.md",
  "CONTRIBUTING.md",
  "ADMIN_GUIDE.md",
  "TESTER_GUIDE.md",
  "BRANCH_STATUS.md",
  "BRANCHES.md",
  "docs/PRODUCT_OVERVIEW.md",
  "docs/OPERATIONS_RUNBOOK.md",
  "docs/DEPLOYMENT.md",
  "docs/RELEASE_POLICY.md",
  "docs/GITHUB_RELEASE.md",
  "docs/RELEASE_CHECKLIST.md",
  ".github/ISSUE_TEMPLATE/bug_report.yml",
  ".github/workflows/release.yml",
  "website/index.html",
  "website/app.js",
  "website/site-fixes.js",
  "CHANGELOG.md",
  "release-evidence/current.json",
  `release-evidence/independent-security-review-${version}.json`,
  `release-evidence/windows-acceptance-${version}.json`,
  `release-evidence/android-acceptance-${version}.json`,
  `release-evidence/pwa-acceptance-${version}.json`,
  `release-evidence/connect-cross-platform-acceptance-${version}.json`,
  `RELEASE_NOTES_${version}.md`,
  `RELEASE_VERIFICATION_${version}.md`,
  `docs/releases/${version}/RELEASE_NOTES.md`,
  `docs/releases/${version}/RELEASE_VERIFICATION.md`,
];

function copyFixture() {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "nexora-release-consistency-"));
  for (const relativePath of fixtureFiles) {
    const source = path.join(root, relativePath);
    const destination = path.join(target, relativePath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
  }
  // Negative-case fixtures always exercise the candidate contract, even if the
  // checked-out source has been explicitly approved for signed publication.
  const evidenceFile = path.join(target, "release-evidence/current.json");
  const evidence = JSON.parse(fs.readFileSync(evidenceFile, "utf8"));
  Object.assign(evidence, {status:"implementation-candidate", published:false, signed:false, distribution:"signed-stable-pending-evidence", releaseBlockers:["synthetic test blocker"]});
  evidence.publicationPolicy.updaterMetadataPublished = false;
  fs.writeFileSync(evidenceFile, JSON.stringify(evidence));
  return target;
}

function withFixture(callback) {
  const fixture = copyFixture();
  try {
    callback(fixture);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

test("release metadata and every current documentation surface use one version", () => {
  const result = checkReleaseConsistency(root);
  assert.equal(result.version, version);
  assert.equal(result.currentDocumentCount, 25);
  assert.ok(["implementation-candidate", "release-approved"].includes(result.releaseStatus));
  assert.equal(result.releaseBlockerCount === 0, result.releaseStatus === "release-approved");
});

test("release consistency gate rejects Android metadata drift", () => {
  withFixture((fixture) => {
    const gradle = path.join(fixture, "android/app/build.gradle.kts");
    fs.writeFileSync(gradle, fs.readFileSync(gradle, "utf8").replace(/versionName\s*=\s*"[^"]+"/, 'versionName = "0.0.0"'));
    assert.throws(() => checkReleaseConsistency(fixture), /versionName/);
  });
});

test("release consistency gate rejects a stale current Security Policy version", () => {
  withFixture((fixture) => {
    const policy = path.join(fixture, "SECURITY.md");
    const before = fs.readFileSync(policy, "utf8");
    const marker = `| \`${version}\` | Scalability & Core Reliability implementation candidate`;
    assert.ok(before.includes(marker), "current Security Policy marker must exist before mutation");
    fs.writeFileSync(policy, before.replace(marker, "| `0.0.0` | Scalability & Core Reliability implementation candidate"));
    assert.throws(() => checkReleaseConsistency(fixture), /SECURITY\.md supported version/);
  });
});

test("release consistency gate rejects obsolete current verification links", () => {
  withFixture((fixture) => {
    const support = path.join(fixture, "SUPPORT.md");
    fs.appendFileSync(support, "\n[obsolete](docs/releases/3.2.4/RELEASE_VERIFICATION.md)\n", "utf8");
    assert.throws(() => checkReleaseConsistency(fixture), /obsolete current verification document/);
  });
});

test("release consistency gate rejects duplicated canonical release content in a root pointer", () => {
  withFixture((fixture) => {
    const pointer = path.join(fixture, `RELEASE_NOTES_${version}.md`);
    fs.writeFileSync(pointer, fs.readFileSync(path.join(fixture, `docs/releases/${version}/RELEASE_NOTES.md`), "utf8"));
    assert.throws(() => checkReleaseConsistency(fixture), /compatibility pointer/);
  });
});

test("release consistency gate rejects a candidate that hides release blockers", () => {
  withFixture((fixture) => {
    const evidencePath = path.join(fixture, "release-evidence/current.json");
    const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
    evidence.releaseBlockers = [];
    fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    assert.throws(() => checkReleaseConsistency(fixture), /release blockers/);
  });
});

test("release consistency gate rejects unsigned stable publication policy", () => {
  withFixture((fixture) => {
    const evidencePath = path.join(fixture, "release-evidence/current.json");
    const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
    evidence.publicationPolicy.requiresSignedArtifacts = false;
    fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    assert.throws(() => checkReleaseConsistency(fixture), /publication policy/);
  });
});

test("release consistency gate rejects a passed external acceptance record without completion time", () => {
  withFixture((fixture) => {
    const evidencePath = path.join(fixture, `release-evidence/windows-acceptance-${version}.json`);
    const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
    evidence.status = "passed";
    evidence.completedAt = null;
    fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    assert.throws(() => checkReleaseConsistency(fixture), /passed without completedAt/);
  });
});

test("release consistency gate requires signed updater assets for current version", () => {
  withFixture((fixture) => {
    const evidencePath = path.join(fixture, "release-evidence/current.json");
    const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
    evidence.plannedAssets = evidence.plannedAssets.filter((asset) => asset !== "latest.yml");
    fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    assert.throws(() => checkReleaseConsistency(fixture), /latest.yml/);
  });
});

test("release consistency gate requires the fail-closed signed publication workflow", () => {
  withFixture((fixture) => {
    const workflow = path.join(fixture, ".github/workflows/release.yml");
    fs.writeFileSync(workflow, fs.readFileSync(workflow, "utf8").replace("environment: nexora-production-release", "environment: unprotected"));
    assert.throws(() => checkReleaseConsistency(fixture), /nexora-production-release/);
  });
});


test("signed approval requires completed external evidence, unlike a source candidate", () => {
  withFixture((fixture) => {
    const file = path.join(fixture, "release-evidence/current.json");
    const evidence = JSON.parse(fs.readFileSync(file, "utf8"));
    Object.assign(evidence, {status:"release-approved", published:false, signed:true, distribution:"signed-stable", releaseBlockers:[]});
    evidence.publicationPolicy.updaterMetadataPublished = true;
    fs.writeFileSync(file, JSON.stringify(evidence));
    assert.throws(() => checkReleaseConsistency(fixture), /approval requires completed external evidence/);
    for (const relativePath of fixtureFiles.filter(f => f.startsWith("release-evidence/") && f !== "release-evidence/current.json")) {
      const file = path.join(fixture, relativePath);
      const item = JSON.parse(fs.readFileSync(file, "utf8"));
      Object.assign(item, { status:"passed", completedAt:"2026-01-01T00:00:00Z", results:["synthetic test fixture only"] });
      fs.writeFileSync(file, JSON.stringify(item));
    }
    assert.equal(checkReleaseConsistency(fixture).releaseStatus, "release-approved");
  });
});
