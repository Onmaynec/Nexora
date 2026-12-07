"use strict";

const fs = require("node:fs/promises");
const { createReadStream, createWriteStream } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const crypto = require("node:crypto");
const path = require("node:path");
const { promisify } = require("node:util");
const { SqliteStore } = require("./store.cjs");

const { pipeline } = require("node:stream/promises");
const { BackupKeyring } = require("./backup-keys.cjs");
const { journalPath, markRestore, recoverInterruptedRestore, syncFile, syncTree, syncDirectory } = require("./restore-journal.cjs");

const scrypt = promisify(crypto.scrypt);
const SECURITY_HISTORY_RETENTION_MS = 90 * 24 * 60 * 60_000;
const RATE_LIMIT_RETENTION_MS = 24 * 60 * 60_000;

function safeTimestamp(value = new Date()) {
  return value.toISOString().replace(/[:.]/g, "-");
}

async function exists(filePath) {
  return fs.access(filePath).then(() => true).catch(() => false);
}

async function directoryBytes(directory) {
  let total = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const itemPath = path.join(directory, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(itemPath);
    else if (entry.isFile()) total += Number((await fs.stat(itemPath)).size || 0);
  }
  return total;
}

async function regularFiles(directory) {
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const itemPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await regularFiles(itemPath));
    else if (entry.isFile()) files.push(itemPath);
    else throw new Error("Unsupported backup file type: " + entry.name);
  }
  return files;
}

async function sha256File(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function attachmentManifest(databasePath, uploadsPath) {
  // Read the copied database, not the live in-memory state, so the inventory
  // represents the exact SQLite snapshot being backed up.
  const snapshot = new DatabaseSync(databasePath, { readOnly: true });
  let rows;
  try {
    rows = snapshot.prepare("SELECT id,stored_name,size,data FROM files ORDER BY id").all();
  } finally { snapshot.close(); }
  const entries = [];
  for (const row of rows) {
    const record = JSON.parse(row.data);
    if (record.deletedAt) continue;
    const name = row.stored_name;
    if (typeof name !== "string" || !name || name === "." || name === ".." ||
        name.includes("/") || name.includes("\\") || path.basename(name) !== name) {
      throw new Error("Резервная копия содержит недопустимое имя вложения.");
    }
    const filename = path.join(uploadsPath, name);
    const stat = await fs.lstat(filename).catch(() => null);
    if (!stat?.isFile() || stat.size !== Number(row.size)) {
      throw Object.assign(new Error(`Резервная копия неполная или повреждена: вложение ${row.id} отсутствует либо имеет неверный размер.`), { code: "BACKUP_ATTACHMENT_INVALID" });
    }
    entries.push({ id: row.id, name, size: stat.size, sha256: await sha256File(filename) });
  }
  return entries;
}

async function deriveBackupKey(passphrase, salt) {
  if (String(passphrase || "").length < 10) throw new Error("Пароль резервной копии должен содержать минимум 10 символов.");
  return Buffer.from(await scrypt(String(passphrase), salt, 32));
}

class MaintenanceService {
  constructor({ store, dataDir, uploadsDir, appVersion, log = () => {} }) {
    this.store = store;
    this.dataDir = dataDir;
    this.uploadsDir = uploadsDir;
    this.backupsDir = path.join(dataDir, "backups");
    this.appVersion = appVersion;
    this.log = log;
    this.timer = null;
    this.fileQueue = Promise.resolve();
    this.backupKeys = new BackupKeyring(dataDir);
  }

  withFileLock(operation) {
    const run = this.fileQueue.catch(() => {}).then(operation);
    this.fileQueue = run.catch(() => {});
    return run;
  }

  async init() {
    await Promise.all([
      fs.mkdir(this.uploadsDir, { recursive: true }),
      fs.mkdir(path.join(this.uploadsDir, ".incoming"), { recursive: true }),
      fs.mkdir(this.backupsDir, { recursive: true }),
    ]);
    for (const entry of await fs.readdir(this.dataDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith(".backup-decrypt-")) await fs.rm(path.join(this.dataDir, entry.name), { recursive: true, force: true });
    }
    for (const entry of await fs.readdir(this.backupsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && /^\.nexora-.*\.tmp$/.test(entry.name)) await fs.rm(path.join(this.backupsDir, entry.name), { recursive: true, force: true });
    }
    await this.cleanupFiles();
    await this.cleanupSecurityState();
    await this.ensureAutomaticBackup();
    this.timer = setInterval(() => {
      this.store.refreshIntegrity?.().catch((error) => this.log("SQLite integrity: " + error.message, "warn"));
      this.cleanupFiles()
        .then(() => this.cleanupSecurityState())
        .then(() => this.ensureAutomaticBackup())
        .catch((error) => this.log(`Фоновое обслуживание: ${error.message}`, "warn"));
    }, 60 * 60 * 1000);
    this.timer.unref?.();
    return this;
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  async cleanupSecurityState({ now = Date.now() } = {}) {
    const securityCutoff = Number(now) - SECURITY_HISTORY_RETENTION_MS;
    const rateLimitCutoff = Number(now) - RATE_LIMIT_RETENTION_MS;
    let removed = { sessions: 0, loginAttempts: 0, rateLimits: 0 };
    await this.store.mutate((state) => {
      const sessions = Array.isArray(state.sessions) ? state.sessions : [];
      const loginAttempts = Array.isArray(state.loginAttempts) ? state.loginAttempts : [];
      const rateLimits = Array.isArray(state.rateLimits) ? state.rateLimits : [];
      const nextSessions = sessions.filter((item) => Date.parse(item.expiresAt) > Number(now));
      const nextLoginAttempts = loginAttempts.filter((item) => Date.parse(item.createdAt) >= securityCutoff);
      const nextRateLimits = rateLimits.filter((item) => Date.parse(item.windowStartedAt) >= rateLimitCutoff);
      removed = {
        sessions: sessions.length - nextSessions.length,
        loginAttempts: loginAttempts.length - nextLoginAttempts.length,
        rateLimits: rateLimits.length - nextRateLimits.length,
      };
      state.sessions = nextSessions;
      state.loginAttempts = nextLoginAttempts;
      state.rateLimits = nextRateLimits;
    });
    if (removed.sessions || removed.loginAttempts || removed.rateLimits) {
      this.log(`Очистка security state: сессий ${removed.sessions}, login history ${removed.loginAttempts}, rate-limit buckets ${removed.rateLimits}`);
    }
    return removed;
  }

  async cleanupFiles(options = {}) {
    if (!options.locked) return this.withFileLock(() => this.cleanupFiles({ locked: true }));
    await this.store.flush();
    const state = this.store.read();
    const now = Date.now();
    const retentionDays = Number(state.settings.fileRetentionDays) || 0;
    const retentionCutoff = retentionDays > 0 ? now - retentionDays * 24 * 60 * 60 * 1000 : 0;
    const activeFiles = state.files.filter((file) => !file.deletedAt);
    const expiredIds = new Set(activeFiles
      .filter((file) => file.kind !== "avatar" && retentionCutoff && Date.parse(file.createdAt) < retentionCutoff)
      .map((file) => file.id));
    const missingIds = new Set();

    for (const file of activeFiles) {
      if (expiredIds.has(file.id)) continue;
      if (!(await exists(path.join(this.uploadsDir, file.storedName)))) missingIds.add(file.id);
    }

    const removedIds = new Set([...expiredIds, ...missingIds]);
    if (removedIds.size) {
      const removedAt = new Date().toISOString();
      await this.store.mutate((draft) => {
        for (const file of draft.files) {
          if (removedIds.has(file.id)) file.deletedAt = removedAt;
        }
        for (const message of draft.messages) {
          if (removedIds.has(message.fileId) && !message.deletedAt) message.attachmentExpiredAt = removedAt;
        }
        for (const user of draft.users) {
          if (removedIds.has(user.avatarFileId)) user.avatarFileId = null;
        }
      });
    }

    const referenced = new Set(this.store.read((draft) => draft.files.filter((file) => !file.deletedAt).map((file) => file.storedName)));
    let deletedOrphans = 0;
    for (const entry of await fs.readdir(this.uploadsDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile() || referenced.has(entry.name)) continue;
      await fs.unlink(path.join(this.uploadsDir, entry.name)).catch(() => {});
      deletedOrphans += 1;
    }

    const incomingDir = path.join(this.uploadsDir, ".incoming");
    for (const entry of await fs.readdir(incomingDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isFile()) continue;
      const incomingPath = path.join(incomingDir, entry.name);
      const stat = await fs.stat(incomingPath).catch(() => null);
      if (stat && now - stat.mtimeMs > 60 * 60 * 1000) {
        await fs.unlink(incomingPath).catch(() => {});
        deletedOrphans += 1;
      }
    }

    if (removedIds.size || deletedOrphans) {
      this.log(`Очистка файлов: метаданных ${removedIds.size}, потерянных файлов ${deletedOrphans}`);
    }
    return { expired: expiredIds.size, missing: missingIds.size, orphans: deletedOrphans };
  }

  async backupList() {
    const backups = [];
    for (const entry of await fs.readdir(this.backupsDir, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const directory = path.join(this.backupsDir, entry.name);
      const manifest = await fs.readFile(path.join(directory, "manifest.json"), "utf8").then(JSON.parse).catch(() => null);
      if (!manifest) continue;
      backups.push({ ...manifest, directory, sizeBytes: await directoryBytes(directory) });
    }
    return backups.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async createBackup({ automatic = false, reason = automatic ? "automatic" : "manual", passphrase = "" } = {}, options = {}) {
    if (!options.locked) return this.withFileLock(() => this.createBackup({ automatic, reason, passphrase }, { locked: true }));
    const createdAt = new Date();
    const name = `nexora-${automatic ? "auto" : reason}-${safeTimestamp(createdAt)}`;
    const temporary = path.join(this.backupsDir, `.${name}.tmp`);
    const destination = path.join(this.backupsDir, name);
    await fs.rm(temporary, { recursive: true, force: true });
    await fs.mkdir(temporary, { recursive: true, mode: 0o700 });
    try {
      await this.store.backupDatabase(path.join(temporary, "nexora.sqlite"));
      await fs.cp(this.uploadsDir, path.join(temporary, "uploads"), {
        recursive: true,
        filter: (source) => path.basename(source) !== ".incoming",
      });
      let attachments = null;
      let attachmentIntegrity = "sha256";
      try {
        attachments = await attachmentManifest(path.join(temporary, "nexora.sqlite"), path.join(temporary, "uploads"));
      } catch (error) {
        // A pre-restore forensic snapshot must preserve the broken live state
        // without being advertised as a usable recovery point.
        if (!options.allowIncompletePreRestore || error.code !== "BACKUP_ATTACHMENT_INVALID") throw error;
        attachmentIntegrity = "incomplete";
        this.log("Предварительный снимок восстановления неполный: " + error.message, "warn");
      }
      let encryption = null;
      let keyId = null;
      if ((automatic || reason === "pre-restore") && !passphrase) {
        const managed = await this.backupKeys.active();
        keyId = managed.id;
        passphrase = managed.key;
      }
      if (passphrase) {
        const salt = crypto.randomBytes(16);
        const key = await deriveBackupKey(passphrase, salt);
        const encryptedFiles = [];
        for (const filePath of await regularFiles(temporary)) {
          const relativePath = path.relative(temporary, filePath).split(path.sep).join("/");
          const iv = crypto.randomBytes(12);
          const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
          const { size } = await fs.stat(filePath);
          const encryptedPath = `${filePath}.enc`;
          await pipeline(createReadStream(filePath), cipher, createWriteStream(encryptedPath, { mode: 0o600, flags: "wx" }));
          await fs.rm(filePath, { force: true });
          encryptedFiles.push({
            path: relativePath,
            encryptedPath: `${relativePath}.enc`,
            size,
            iv: iv.toString("base64"),
            tag: cipher.getAuthTag().toString("base64"),
          });
        }
        encryption = { algorithm: "aes-256-gcm", kdf: "scrypt", ...(keyId ? { keyId } : {}), salt: salt.toString("base64"), files: encryptedFiles };
      }
      const secretKeyFile = path.join(this.dataDir, "secrets", "local-secrets.key");
      const secretKeyFingerprint = await exists(secretKeyFile) ? await sha256File(secretKeyFile) : null;
      const manifest = {
        format: "nexora-sqlite-backup",
        formatVersion: 2,
        attachmentIntegrity,
        attachments,
        appVersion: this.appVersion,
        schemaVersion: this.store.stats().schemaVersion,
        createdAt: createdAt.toISOString(),
        automatic,
        reason,
        encrypted: Boolean(encryption),
        secretKeyFingerprint,
        encryption,
        stats: this.store.stats(),
      };
      await fs.writeFile(path.join(temporary, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
      await syncTree(temporary);
      await fs.rename(temporary, destination);
      await syncDirectory(this.backupsDir);
      this.log(`Создана ${automatic ? "автоматическая" : "ручная"} резервная копия: ${destination}`);
      if (automatic) await this.pruneAutomaticBackups();
      return { ...manifest, directory: destination, sizeBytes: await directoryBytes(destination) };
    } catch (error) {
      await fs.rm(temporary, { recursive: true, force: true });
      throw error;
    }
  }

  async ensureAutomaticBackup() {
    const settings = this.store.read((state) => state.settings);
    const hours = Math.max(1, Number(settings.automaticBackupHours) || 24);
    const latest = (await this.backupList()).find((backup) => backup.automatic && backup.encrypted && backup.encryption?.keyId);
    if (!latest || Date.now() - Date.parse(latest.createdAt) >= hours * 60 * 60 * 1000) {
      return this.createBackup({ automatic: true });
    }
    return latest;
  }

  async pruneAutomaticBackups() {
    const keep = Math.max(1, Number(this.store.read((state) => state.settings.automaticBackupKeep)) || 7);
    const automatic = (await this.backupList()).filter((backup) => backup.automatic);
    for (const backup of automatic.slice(keep)) await fs.rm(backup.directory, { recursive: true, force: true });
  }

  async materializeEncryptedBackup(directory, manifest, passphrase) {
    const temporary = path.join(this.dataDir, `.backup-decrypt-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`);
    await fs.mkdir(temporary, { recursive: true, mode: 0o700 });
    try {
      await fs.mkdir(path.join(temporary, "uploads"));
      if (!passphrase && manifest.encryption?.keyId) passphrase = await this.backupKeys.resolve(manifest.encryption.keyId);
      if (manifest.encryption?.algorithm !== "aes-256-gcm" || manifest.encryption?.kdf !== "scrypt") throw new Error("Unknown backup encryption");
      const salt = Buffer.from(manifest.encryption?.salt || "", "base64");
      const key = await deriveBackupKey(passphrase, salt);
      for (const item of manifest.encryption?.files ?? []) {
        const source = path.resolve(directory, item.encryptedPath);
        const destination = path.resolve(temporary, item.path);
        if (!source.startsWith(`${path.resolve(directory)}${path.sep}`) || !destination.startsWith(`${path.resolve(temporary)}${path.sep}`)) {
          throw new Error("Резервная копия содержит небезопасный путь.");
        }
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(item.iv, "base64"));
        decipher.setAuthTag(Buffer.from(item.tag, "base64"));
        if (!(await fs.lstat(source)).isFile()) throw new Error("Invalid encrypted file");
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await pipeline(createReadStream(source), decipher, createWriteStream(destination, { mode: 0o600, flags: "wx" }));
        if ((await fs.stat(destination)).size !== item.size) throw new Error("Encrypted backup size mismatch");
      }
      return temporary;
    } catch (error) {
      await fs.rm(temporary, { recursive: true, force: true });
      throw Object.assign(new Error("Не удалось расшифровать резервную копию. Проверьте пароль."), { cause: error });
    }
  }

  async validateBackup(directory, { passphrase = "" } = {}) {
    const resolved = path.resolve(directory);
    const manifest = await fs.readFile(path.join(resolved, "manifest.json"), "utf8").then(JSON.parse).catch(() => null);
    if (!manifest || manifest.format !== "nexora-sqlite-backup") throw new Error("Выбранная папка не является резервной копией Nexora.");
    if (manifest.attachmentIntegrity === "incomplete") throw new Error("Предварительный снимок неполный и не пригоден для восстановления.");
    const materialized = manifest.encrypted ? await this.materializeEncryptedBackup(resolved, manifest, passphrase) : resolved;
    const databasePath = path.join(materialized, "nexora.sqlite");
    try {
      const check = SqliteStore.checkDatabaseFile(databasePath);
      if (!check.ok) throw new Error(`Резервная копия повреждена: ${check.details}`);
      const uploadsPath = path.join(materialized, "uploads");
      if (!(await exists(uploadsPath))) throw new Error("В резервной копии отсутствует папка uploads.");
      const actual = await attachmentManifest(databasePath, uploadsPath);
      const formatVersion = manifest.formatVersion ?? 1;
      if (![1, 2].includes(formatVersion)) throw new Error("Неизвестный формат резервной копии.");
      if (formatVersion >= 2 && (!Array.isArray(manifest.attachments) ||
        JSON.stringify(actual) !== JSON.stringify(manifest.attachments))) {
        throw new Error("Контрольные суммы или состав вложений резервной копии не совпадают.");
      }
      return { manifest, databasePath, uploadsPath, directory: resolved, materialized: materialized !== resolved ? materialized : null,
        attachmentIntegrity: formatVersion >= 2 ? "sha256" : "legacy-size-only", attachmentCount: actual.length };
    } catch (error) {
      if (materialized !== resolved) await fs.rm(materialized, { recursive: true, force: true });
      throw error;
    }
  }

  async verifyBackup(directory, options = {}) {
    if (!options.locked) return this.withFileLock(() => this.verifyBackup(directory, { ...options, locked: true }));
    const backup = await this.validateBackup(directory, { passphrase: options.passphrase });
    try {
      return {
        backupId: path.basename(backup.directory),
        createdAt: backup.manifest.createdAt,
        appVersion: backup.manifest.appVersion || null,
        schemaVersion: backup.manifest.schemaVersion || null,
        encrypted: Boolean(backup.manifest.encrypted),
        databaseIntegrity: "ok",
        uploadsPresent: true,
        attachmentIntegrity: backup.attachmentIntegrity,
        attachmentCount: backup.attachmentCount,
        verifiedAt: new Date().toISOString(),
      };
    } finally {
      if (backup.materialized) await fs.rm(backup.materialized, { recursive: true, force: true });
    }
  }

  async restoreBackup(directory, options = {}) {
    if (!options.locked) return this.withFileLock(() => this.restoreBackup(directory, { ...options, locked: true }));
    const journal = journalPath(this.dataDir);
    if (await exists(journal)) throw new Error("Незавершённое восстановление. Перезапустите сервер.");
    const backup = await this.validateBackup(directory, { passphrase: options.passphrase });
    let prepared = false;
    let committed = false;
    let createdJournal = false;
    try {
      // Reject incompatible snapshots before staging or replacing live data.
      if (this.store.supportedSchemaVersion != null) {
        require("./schema-version.cjs").validateSchemaFile(backup.databasePath, this.store.supportedSchemaVersion);
      }
      if (backup.manifest.secretKeyFingerprint) {
        const key = path.join(this.dataDir, "secrets", "local-secrets.key");
        if (!(await exists(key)) || await sha256File(key) !== backup.manifest.secretKeyFingerprint) {
          throw new Error("Ключ локальных секретов не совпадает. Восстановите secrets отдельно и перезапустите сервер.");
        }
      }
      this.store.restoring = true;
      await this.store.flush();
      await this.createBackup({ automatic: false, reason: "pre-restore" }, { locked: true, allowIncompletePreRestore: true });
      await fs.mkdir(journal, { mode: 0o700 });
      createdJournal = true;
      const previous = path.join(journal, "previous.sqlite");
      const stagedUploads = path.join(journal, "new-uploads");
      await this.store.backupDatabase(previous);
      await syncFile(previous);
      await fs.cp(backup.uploadsPath, stagedUploads, { recursive: true });
      await fs.mkdir(path.join(stagedUploads, ".incoming"), { recursive: true });
      await syncTree(stagedUploads);
      prepared = true;
      await markRestore(journal, "prepared");
      await options.failpoint?.("prepared");
      await fs.rename(this.uploadsDir, path.join(journal, "old-uploads"));
      await syncDirectory(this.dataDir);
      await syncDirectory(journal);
      await options.failpoint?.("old-uploads");
      await fs.rename(stagedUploads, this.uploadsDir);
      await syncDirectory(this.dataDir);
      await syncDirectory(journal);
      await options.failpoint?.("new-uploads");
      await this.store.replaceDatabase(backup.databasePath);
      await this.store.flush();
      this.store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      await syncFile(this.store.filePath);
      await syncDirectory(this.dataDir);
      await options.failpoint?.("database");
      await markRestore(journal, "committed");
      committed = true;
      await options.failpoint?.("committed");
      await fs.rm(journal, { recursive: true, force: true });
      await syncDirectory(this.dataDir);
      this.log(`Сервер восстановлен из резервной копии ${backup.manifest.createdAt}`);
      return backup.manifest;
    } catch (error) {
      if (prepared && !committed) {
        try {
          this.store.db?.close();
          this.store.db = null;
          await recoverInterruptedRestore(this.dataDir, this.store.filePath, this.uploadsDir);
          this.store.open();
          if (!this.store.integrityCheck().ok) throw new Error("Rollback database failed integrity check");
          this.store.state = this.store.loadState();
          this.store.queue = Promise.resolve();
        } catch (rollbackError) {
          // Keep the journal and refuse further writes until recovery at restart.
          this.store.restoring = true;
          throw new AggregateError([error, rollbackError], "Восстановление прервано; требуется перезапуск.");
        }
      } else if (!prepared) {
        // Only discard staging we created, never an earlier prepared journal.
        if (createdJournal && await exists(journal)) await recoverInterruptedRestore(this.dataDir, this.store.filePath, this.uploadsDir);
      }
      throw error;
    } finally {
      if (this.store.db && (!prepared || committed || !(await exists(journal)))) this.store.restoring = false;
      if (backup.materialized) await fs.rm(backup.materialized, { recursive: true, force: true });
    }
  }
}

module.exports = { MaintenanceService, directoryBytes };
