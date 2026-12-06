"use strict";

const fs = require("node:fs");
const path = require("node:path");

function resolveReleaseEvidenceState(version, current) {
  if (current?.version !== version || current.tag !== `v${version}`) {
    throw new Error("Release evidence identity mismatch");
  }
  if (current.status === "published" && current.published !== false) return "published";
  if (current.published === false && ["implementation-candidate", "release-approved"].includes(current.status)) {
    return "unpublished";
  }
  throw new Error("Unknown or contradictory release evidence state");
}

if (require.main === module) {
  const root = path.join(__dirname, "..");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const current = JSON.parse(fs.readFileSync(path.join(root, "release-evidence/current.json"), "utf8"));
  console.log(resolveReleaseEvidenceState(pkg.version, current));
}

module.exports = { resolveReleaseEvidenceState };
