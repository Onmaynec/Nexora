"use strict";

const { installHubTables } = require("./community-hub.cjs");
const { installMessageTables } = require("./community-channel-messages.cjs");
const VERSION = 1;
function getVersion(db) {
  const value = db.prepare("SELECT value FROM meta WHERE key='communities_schema_version'").get()?.value;
  if (value == null) return 0;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Object.assign(new Error("Invalid Communities schema version"), { code:"COMMUNITIES_SCHEMA_INVALID" });
  return Number(value);
}
function addColumn(db, table, column, type) {
  if (!db.prepare("PRAGMA table_info("+table+")").all().some(row=>row.name===column)) db.exec("ALTER TABLE "+table+" ADD COLUMN "+column+" "+type);
}
function applyMigration(db, installTables, fault = () => {}) {
  const before = getVersion(db);
  if (before > VERSION) throw Object.assign(new Error("Communities schema is newer than supported"), { code:"COMMUNITIES_SCHEMA_NEWER" });
  if (before === VERSION) return false;
  db.exec("BEGIN IMMEDIATE");
  try {
    installTables(db);
    installHubTables(db);
    installMessageTables(db);
    addColumn(db,"community_channels","archived_at","TEXT");
    addColumn(db,"community_channels","restore_until","TEXT");
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS community_single_owner ON community_members(community_id) WHERE role='owner';
      CREATE INDEX IF NOT EXISTS community_member_cursor ON community_members(community_id,joined_at,user_id);
      CREATE INDEX IF NOT EXISTS community_reports_open_target ON community_reports(community_id,reporter_id,target_id) WHERE state='open';
      CREATE INDEX IF NOT EXISTS community_reports_cursor ON community_reports(community_id,created_at,id);
      CREATE INDEX IF NOT EXISTS community_reports_status_cursor ON community_reports(community_id,state,created_at,id);
      CREATE INDEX IF NOT EXISTS community_audit_cursor ON community_audit(community_id,created_at,id);
      CREATE INDEX IF NOT EXISTS community_active_messages ON community_channel_messages(community_id,channel_id) WHERE deleted_at IS NULL;
      CREATE INDEX IF NOT EXISTS community_tombstones ON community_channel_messages(community_id,channel_id,deleted_at,id) WHERE deleted_at IS NOT NULL;
      CREATE TABLE IF NOT EXISTS community_channel_sync (channel_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS community_channel_changes (channel_id TEXT NOT NULL, revision INTEGER NOT NULL, message_id TEXT NOT NULL, PRIMARY KEY(channel_id,revision));
      CREATE TABLE IF NOT EXISTS community_rate_buckets (scope TEXT NOT NULL, kind TEXT NOT NULL, window INTEGER NOT NULL, hits INTEGER NOT NULL, PRIMARY KEY(scope,kind));
    `);
    // Never auto-reassign corrupt legacy owner rows.
    const orphan = db.prepare("SELECT c.id FROM communities c WHERE NOT EXISTS (SELECT 1 FROM community_members m WHERE m.community_id=c.id AND m.user_id=c.owner_id AND m.role='owner') LIMIT 1").get();
    if (orphan) throw Object.assign(new Error("Communities owner invariant failed"), { code:"COMMUNITIES_OWNER_INVALID" });
    fault(db);
    db.prepare("INSERT INTO meta(key,value) VALUES ('communities_schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(VERSION));
    db.exec("COMMIT");
    return true;
  } catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}
async function upgradeCommunitySchema({store,maintenance,installTables,log=()=>{}}) {
  await store.flush();
  const before=getVersion(store.db);
  if(before>VERSION) throw Object.assign(new Error("Communities schema is newer than supported"),{code:"COMMUNITIES_SCHEMA_NEWER"});
  if(before===VERSION) return {from:before,to:VERSION,changed:false};
  // Managed encrypted backup includes DB and attachments. Failure prevents migration.
  const backup=await maintenance.createBackup({automatic:true,reason:"pre-communities-migration"});
  if(!backup.encrypted || backup.attachmentIntegrity!=="sha256") throw Object.assign(new Error("Communities migration backup not verified"),{code:"COMMUNITIES_BACKUP_FAILED"});
  applyMigration(store.db,installTables);
  log("Communities: миграция локальной подсхемы 1 завершена; зашифрованная копия создана.");
  return {from:before,to:VERSION,changed:true,backupCreated:true};
}
module.exports={VERSION,getVersion,applyMigration,upgradeCommunitySchema};
