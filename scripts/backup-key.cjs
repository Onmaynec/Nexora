"use strict";
const path = require("node:path");
const { BackupKeyring } = require("../server/backup-keys.cjs");

async function main() {
  if (process.argv[2] !== "rotate" || !process.argv[3]) throw new Error("Usage: node scripts/backup-key.cjs rotate <dataDir> (server stopped)");
  const { id } = await new BackupKeyring(path.resolve(process.argv[3])).rotate();
  console.log("Active backup key ID: " + id + ". Preserve previous keys and export secrets separately.");
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
