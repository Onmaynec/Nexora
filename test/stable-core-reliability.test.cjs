"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { MaintenanceService } = require("../server/maintenance.cjs");
const { upgradeStoreToSchema7 } = require("../server/pulse-schema7.cjs");
const { applySchema8Migration, readSchemaVersion } = require("../server/trust-schema8.cjs");
const { SqliteStore, initialState } = require("../server/store.cjs");

async function createFixture(prefix) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const uploadsDir = path.join(dataDir, "uploads");
  const store = new SqliteStore(path.join(dataDir, "nexora.sqlite"), {
    legacyJsonPath: path.join(dataDir, "nexora.json"),
  });
  await store.init();
  const createdAt = "2026-07-24T00:00:00.000Z";
  await store.mutate((state) => {
    Object.assign(state, initialState());
    state.users.push({
      id: "user-1",
      username: "stable-core",
      displayName: "Stable Core",
      status: "",
      avatarFileId: null,
      notificationSound: "subtle",
      passwordSalt: "salt",
      passwordHash: "hash",
      role: "server_admin",
      createdAt,
      disabledAt: null,
    });
  });
  await fs.mkdir(uploadsDir, { recursive: true });
  await fs.writeFile(path.join(uploadsDir, "state.txt"), "original", "utf8");
  const maintenance = new MaintenanceService({ store, dataDir, uploadsDir, appVersion: "3.4.0" });
  await fs.mkdir(maintenance.backupsDir, { recursive: true });
  return { dataDir, uploadsDir, store, maintenance };
}

async function cleanupFixture(fixture) {
  fixture.maintenance.stop();
  await fixture.store.close().catch(() => {});
  await fs.rm(fixture.dataDir, { recursive: true, force: true });
}

test("verifyBackup performs integrity checks without mutating the live database or file store", async (context) => {
  const fixture = await createFixture("nexora-backup-verify-");
  context.after(() => cleanupFixture(fixture));

  const backup = await fixture.maintenance.createBackup({ automatic: false, reason: "verification" });
  await fixture.store.mutate((state) => { state.users[0].displayName = "Live state"; });
  await fs.writeFile(path.join(fixture.uploadsDir, "state.txt"), "live", "utf8");

  const result = await fixture.maintenance.verifyBackup(backup.directory);
  assert.equal(result.backupId, path.basename(backup.directory));
  assert.equal(result.databaseIntegrity, "ok");
  assert.equal(result.uploadsPresent, true);
  assert.equal(result.schemaVersion, 6);
  assert.equal(fixture.store.read((state) => state.users[0].displayName), "Live state");
  assert.equal(await fs.readFile(path.join(fixture.uploadsDir, "state.txt"), "utf8"), "live");
});

test("encrypted backup verification removes materialized temporary data on success and failure", async (context) => {
  const fixture = await createFixture("nexora-backup-encrypted-verify-");
  context.after(() => cleanupFixture(fixture));

  const backup = await fixture.maintenance.createBackup({
    automatic: false,
    reason: "encrypted-verification",
    passphrase: "StrongBackupPassword123!",
  });
  const before = (await fs.readdir(fixture.dataDir)).filter((name) => name.startsWith(".backup-decrypt-"));
  assert.deepEqual(before, []);

  const verified = await fixture.maintenance.verifyBackup(backup.directory, { passphrase: "StrongBackupPassword123!" });
  assert.equal(verified.encrypted, true);
  assert.deepEqual((await fs.readdir(fixture.dataDir)).filter((name) => name.startsWith(".backup-decrypt-")), []);

  await assert.rejects(
    fixture.maintenance.verifyBackup(backup.directory, { passphrase: "WrongBackupPassword123!" }),
    /расшифровать/i,
  );
  assert.deepEqual((await fs.readdir(fixture.dataDir)).filter((name) => name.startsWith(".backup-decrypt-")), []);
});

test("restore failure never leaves a mixed database and uploads state", async (context) => {
  const fixture = await createFixture("nexora-restore-rollback-");
  context.after(() => cleanupFixture(fixture));

  const backup = await fixture.maintenance.createBackup({ automatic: false, reason: "rollback-source" });
  await fixture.store.mutate((state) => { state.users[0].displayName = "Current database"; });
  await fs.writeFile(path.join(fixture.uploadsDir, "state.txt"), "current uploads", "utf8");

  const originalReplaceDatabase = fixture.store.replaceDatabase.bind(fixture.store);
  fixture.store.replaceDatabase = async () => {
    throw Object.assign(new Error("Injected restore database failure"), { code: "RESTORE_FAILPOINT" });
  };
  await assert.rejects(fixture.maintenance.restoreBackup(backup.directory), /Injected restore database failure/);
  fixture.store.replaceDatabase = originalReplaceDatabase;

  assert.equal(fixture.store.read((state) => state.users[0].displayName), "Current database");
  assert.equal(await fs.readFile(path.join(fixture.uploadsDir, "state.txt"), "utf8"), "current uploads");
  assert.equal(fixture.store.integrityCheck().ok, true);
  assert.deepEqual((await fs.readdir(fixture.dataDir)).filter((name) => name.startsWith(".uploads-restore-")), []);
});

test("schema 8 migration blocks future schemas before mutation", async (context) => {
  const fixture = await createFixture("nexora-future-schema-");
  context.after(() => cleanupFixture(fixture));
  await upgradeStoreToSchema7(fixture.store, { databaseFile: fixture.store.filePath });
  fixture.store.db.prepare("UPDATE meta SET value=? WHERE key='schema_version'").run("999");

  await assert.rejects(
    applySchema8Migration({ store: fixture.store, databaseFile: fixture.store.filePath }),
    (error) => error?.code === "DATABASE_SCHEMA_NEWER" && error?.details?.current === 999,
  );
  assert.equal(readSchemaVersion(fixture.store.db), 999);
});

test("schema 8 migration fails before transaction when free space is insufficient", async (context) => {
  const fixture = await createFixture("nexora-disk-full-migration-");
  context.after(() => cleanupFixture(fixture));
  await upgradeStoreToSchema7(fixture.store, { databaseFile: fixture.store.filePath });

  const originalStatfs = fs.statfs;
  fs.statfs = async () => ({ bavail: 1, bfree: 1, bsize: 1 });
  try {
    await assert.rejects(
      applySchema8Migration({ store: fixture.store, databaseFile: fixture.store.filePath }),
      (error) => error?.code === "MIGRATION_DISK_SPACE_LOW" && error?.details?.required > error?.details?.available,
    );
  } finally {
    fs.statfs = originalStatfs;
  }
  assert.equal(readSchemaVersion(fixture.store.db), 7);
  assert.equal(fixture.store.integrityCheck().ok, true);
});

test("stats cache eliminates full integrity checks from the request path and refresh is explicit", async (context) => {
  const fixture = await createFixture("nexora-integrity-cache-");
  context.after(() => cleanupFixture(fixture));
  const original = fixture.store.integrityCheck.bind(fixture.store);
  fixture.store.integrityCheck = () => { throw new Error("hot path must not scan SQLite"); };
  for (let index = 0; index < 100; index++) assert.equal(fixture.store.stats().integrity, "ok");
  assert.equal(fixture.store.integrityStatus(Date.now() + 71 * 60_000), "stale");
  assert.equal((await fixture.store.refreshIntegrity()).ok, true);
  assert.equal(fixture.store.stats().integrity, "ok");
  fixture.store.integrityCheck = original;
});

test("managed backups stream encryption, retain old keys, and restore on a fresh machine", async (context) => {
  const source = await createFixture("nexora-key-source-");
  const target = await createFixture("nexora-key-target-");
  context.after(async () => { await cleanupFixture(source); await cleanupFixture(target); });
  await fs.writeFile(path.join(source.uploadsDir, "big.bin"), Buffer.alloc(2 * 1024 * 1024, 17));
  await fs.mkdir(path.join(source.dataDir, "secrets"), { recursive: true });
  const totp = await require("../server/totp.cjs").createTotpService({ keyFile: path.join(source.dataDir, "secrets", "local-secrets.key") });
  const secret = "JBSWY3DPEHPK3PXP";
  await source.store.mutate(state => { state.users[0].totpSecret = totp.encrypt(secret); state.users[0].totpEnabled = true; });
  const first = await source.maintenance.createBackup({ automatic: true });
  assert.equal(first.encrypted, true);
  assert.ok(first.encryption.keyId);
  assert.ok(!await fs.stat(path.join(first.directory, "nexora.sqlite")).catch(() => null));
  const rotated = await source.maintenance.backupKeys.rotate();
  assert.notEqual(rotated.id, first.encryption.keyId);
  assert.equal((await source.maintenance.verifyBackup(first.directory)).databaseIntegrity, "ok");
  await assert.rejects(target.maintenance.verifyBackup(first.directory), /расшифровать/);
  await fs.cp(path.join(source.dataDir, "secrets"), path.join(target.dataDir, "secrets"), { recursive: true });
  await target.maintenance.restoreBackup(first.directory);
  assert.equal((await fs.stat(path.join(target.uploadsDir, "big.bin"))).size, 2 * 1024 * 1024);
  const targetTotp = await require("../server/totp.cjs").createTotpService({ keyFile: path.join(target.dataDir, "secrets", "local-secrets.key") });
  assert.equal(targetTotp.decrypt(target.store.read(state => state.users[0].totpSecret)), secret);
});

test("restore journal rolls back every precommit failpoint and retains committed state", async (context) => {
  const fixture = await createFixture("nexora-journal-");
  context.after(() => cleanupFixture(fixture));
  const backup = await fixture.maintenance.createBackup({ reason: "journal" });
  await fixture.store.mutate((state) => { state.users[0].displayName = "current"; });
  await fs.writeFile(path.join(fixture.uploadsDir, "state.txt"), "current");
  for (const phase of ["prepared", "old-uploads", "new-uploads", "database", "committed"]) {
    await assert.rejects(fixture.maintenance.restoreBackup(backup.directory, {
      failpoint: (step) => { if (step === phase) throw new Error("injected " + phase); },
    }), /injected/);
    const committed = phase === "committed";
    assert.equal(fixture.store.read((state) => state.users[0].displayName), committed ? "Stable Core" : "current");
    assert.equal(await fs.readFile(path.join(fixture.uploadsDir, "state.txt"), "utf8"), committed ? "original" : "current");
    assert.equal(fixture.store.integrityCheck().ok, true);
  }
  await fixture.store.close();
  await require("../server/restore-journal.cjs").recoverInterruptedRestore(fixture.dataDir, fixture.store.filePath, fixture.uploadsDir);
  await fixture.store.init();
  assert.equal(fixture.store.read((state) => state.users[0].displayName), "Stable Core");
});

test("abrupt process exit during restore is recovered before SQLite opens", async (context) => {
  const fixture = await createFixture("nexora-restore-crash-");
  context.after(() => cleanupFixture(fixture));
  const backup = await fixture.maintenance.createBackup({ reason: "crash" });
  await fixture.store.mutate((state) => { state.users[0].displayName = "current"; });
  await fs.writeFile(path.join(fixture.uploadsDir, "state.txt"), "current");
  const { spawnSync } = require("node:child_process");
  await fixture.store.close();
  for (const phase of ["prepared", "old-uploads", "new-uploads", "database", "committed"]) {
    const child = spawnSync(process.execPath, ["-e", `
      const path = require("node:path");
      const { SqliteStore } = require("./server/store.cjs");
      const { MaintenanceService } = require("./server/maintenance.cjs");
      (async () => {
        const [dir, backup, phase] = process.argv.slice(1);
        const store = new SqliteStore(path.join(dir, "nexora.sqlite"));
        await store.init();
        const maintenance = new MaintenanceService({store, dataDir: dir, uploadsDir: path.join(dir, "uploads"), appVersion: "3.6.1"});
        await maintenance.restoreBackup(backup, {failpoint: step => {if (step === phase) process.exit(97)}});
      })().catch(error => { console.error(error); process.exit(1); });
    `, fixture.dataDir, backup.directory, phase], { cwd: path.join(__dirname, ".."), encoding: "utf8", timeout: 30000 });
    assert.equal(child.status, 97, child.stderr);
    await require("../server/restore-journal.cjs").recoverInterruptedRestore(fixture.dataDir, fixture.store.filePath, fixture.uploadsDir);
    await fixture.store.init();
    assert.equal(fixture.store.read(state => state.users[0].displayName), phase === "committed" ? "Stable Core" : "current");
    assert.equal(await fs.readFile(path.join(fixture.uploadsDir, "state.txt"), "utf8"), phase === "committed" ? "original" : "current");
    await fixture.store.close();
  }
});
