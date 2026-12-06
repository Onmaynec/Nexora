"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const journalPath = (dataDir) => path.join(dataDir, ".restore-transaction");
const exists = async (file) => fs.stat(file).then(() => true, (error) => {
  if (error.code === "ENOENT") return false;
  throw error;
});

async function syncFile(file) {
  // FlushFileBuffers on Windows requires a writable handle.
  const handle = await fs.open(file, process.platform === "win32" ? "r+" : "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

async function syncDirectory(directory) {
  // Windows cannot open directories for fsync with Node's file API.
  if (process.platform !== "win32") await syncFile(directory);
}

async function syncTree(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await syncTree(file);
    else if (entry.isFile()) await syncFile(file);
    else throw new Error("Restore staging contains unsupported file type.");
  }
  await syncDirectory(directory);
}

async function markRestore(directory, phase) {
  const temporary = path.join(directory, "phase.tmp");
  await fs.writeFile(temporary, phase, { mode: 0o600 });
  await syncFile(temporary);
  await fs.rename(temporary, path.join(directory, "phase"));
  await syncDirectory(directory);
  await syncDirectory(path.dirname(directory));
}

// Must run before opening SQLite, or with all live access stopped.
async function recoverInterruptedRestore(dataDir, databaseFile, uploadsDir) {
  const directory = journalPath(dataDir);
  if (!(await exists(directory))) return false;
  const phase = await fs.readFile(path.join(directory, "phase"), "utf8").catch((error) => {
    if (error.code === "ENOENT") return "staging";
    throw error;
  });
  if (phase === "prepared") {
    const previous = path.join(directory, "previous.sqlite");
    const temporary = path.join(directory, "rollback.sqlite");
    await fs.copyFile(previous, temporary);
    await syncFile(temporary);
    for (const suffix of ["-wal", "-shm"]) await fs.rm(databaseFile + suffix, { force: true });
    await fs.rename(temporary, databaseFile);
    await syncDirectory(path.dirname(databaseFile));
    const oldUploads = path.join(directory, "old-uploads");
    if (await exists(oldUploads)) {
      await fs.rm(uploadsDir, { recursive: true, force: true });
      await fs.rename(oldUploads, uploadsDir);
      await syncDirectory(dataDir);
      await syncDirectory(directory);
    }
    // A restart after this marker never needs the rollback data again.
    await markRestore(directory, "rolled-back");
  } else if (!["staging", "committed", "rolled-back"].includes(phase)) {
    throw new Error("Unknown restore journal phase; preserve journal for manual recovery.");
  }
  await fs.rm(directory, { recursive: true, force: true });
  await syncDirectory(dataDir);
  return phase !== "staging";
}

module.exports = { journalPath, markRestore, recoverInterruptedRestore, syncFile, syncTree, syncDirectory };
