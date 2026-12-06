"use strict";

const fs = require("node:fs/promises");
const crypto = require("node:crypto");
const path = require("node:path");
const { syncDirectory } = require("./restore-journal.cjs");

class BackupKeyring {
  constructor(dataDir) { this.directory = path.join(dataDir, "secrets", "backup-keys"); }

  async resolve(id) {
    if (!/^[a-f0-9]{64}$/.test(id || "")) throw new Error("Некорректный идентификатор ключа резервной копии.");
    const key = await fs.readFile(path.join(this.directory, id + ".key"), "utf8");
    if (!/^[a-f0-9]{64}$/.test(key) || crypto.createHash("sha256").update(key).digest("hex") !== id) {
      throw new Error("Повреждён ключ резервной копии.");
    }
    return key;
  }

  async active() {
    try {
      const id = (await fs.readFile(path.join(this.directory, "active"), "utf8")).trim();
      return { id, key: await this.resolve(id) };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      // Do not silently rotate if the active pointer exists but its key was lost.
      const pointer = await fs.stat(path.join(this.directory, "active")).catch((failure) => {
        if (failure.code === "ENOENT") return null;
        throw failure;
      });
      if (pointer) throw error;
      return this.rotate();
    }
  }

  async rotate() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const key = crypto.randomBytes(32).toString("hex");
    const id = crypto.createHash("sha256").update(key).digest("hex");
    const file = await fs.open(path.join(this.directory, id + ".key"), "wx", 0o600);
    try { await file.writeFile(key); await file.sync(); } finally { await file.close(); }
    await syncDirectory(this.directory);
    const temporary = path.join(this.directory, ".active-" + id);
    const pointer = await fs.open(temporary, "wx", 0o600);
    try { await pointer.writeFile(id); await pointer.sync(); } finally { await pointer.close(); }
    await fs.rename(temporary, path.join(this.directory, "active"));
    await syncDirectory(this.directory);
    await syncDirectory(path.dirname(this.directory));
    return { id, key };
  }
}

module.exports = { BackupKeyring };
