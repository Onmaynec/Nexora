"use strict";

const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");

function invalid() {
  return Object.assign(new Error("Некорректная версия схемы SQLite."), { code: "DATABASE_SCHEMA_INVALID" });
}

function parseVersion(value) {
  if (!["string", "number"].includes(typeof value) || !/^[1-9]\d*$/.test(String(value))) throw invalid();
  const version = Number(value);
  if (!Number.isSafeInteger(version)) throw invalid();
  return version;
}

// A missing marker is the legacy, unversioned schema. An existing malformed
// marker is never treated as legacy (including whitespace, NaN and overflow).
function readSchemaVersion(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get()) return 0;
  const row = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
  return row ? parseVersion(row.value) : 0;
}

function assertSupported(version, supported) {
  if (version > supported) {
    throw Object.assign(new Error("Локальная база создана более новой версией Nexora."), {
      code: "DATABASE_SCHEMA_NEWER", details: { current: version, supported },
    });
  }
  return version;
}

function validateSchema(db, supported) {
  const version = assertSupported(readSchemaVersion(db), supported);
  // Older builds wrote state_meta separately. Tolerate supported stale values,
  // but never erase a future or malformed version in either representation.
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get()) {
    const row = db.prepare("SELECT value FROM meta WHERE key='state_meta'").get();
    if (row) {
      let meta;
      try { meta = JSON.parse(row.value); } catch { throw invalid(); }
      if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw invalid();
      if (Object.hasOwn(meta, "schemaVersion")) {
        assertSupported(parseVersion(meta.schemaVersion), supported);
      }
    }
  }
  return version;
}

function validateSchemaFile(filePath, supported) {
  const stat = fs.statSync(filePath, { throwIfNoEntry: false });
  if (!stat?.size) return 0;
  const db = new DatabaseSync(filePath, { readOnly: true });
  try { return validateSchema(db, supported); }
  finally { db.close(); }
}

module.exports = { parseVersion, readSchemaVersion, assertSupported, validateSchema, validateSchemaFile };
