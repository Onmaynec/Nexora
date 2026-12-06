"use strict";

const { parentPort, workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");

let database;
try {
  database = new DatabaseSync(workerData.filePath, { readOnly: true });
  database.exec("PRAGMA busy_timeout = 5000");
  const rows = database.prepare("PRAGMA integrity_check").all();
  const details = rows.map((row) => Object.values(row)[0]).join("; ");
  parentPort.postMessage({ ok: details === "ok", details });
} catch (error) {
  parentPort.postMessage({ ok: false, details: error.message });
} finally {
  database?.close();
}
