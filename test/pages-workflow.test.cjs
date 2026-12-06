"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

test("Pages retries use one unique deployment artifact per workflow attempt", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "pages.yml"), "utf8");
  const upload = workflow.match(/uses: actions\/upload-pages-artifact@v4\s+with:\s+name: ([^\r\n]+)/);
  const deploy = workflow.match(/uses: actions\/deploy-pages@v4\s+with:\s+artifact_name: ([^\r\n]+)/);
  assert.ok(upload && deploy, "Upload and deploy must explicitly select an artifact.");
  assert.equal(upload[1], deploy[1]);
  assert.match(upload[1], /\$\{\{ github\.run_attempt \}\}/);
});
