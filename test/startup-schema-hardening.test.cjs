"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { createNexoraServer } = require("../server/create-server-v31.cjs");
const { createNexoraServer: createBase } = require("../server/create-server.cjs");
const { initialState } = require("../server/store.cjs");
const { upgradeStoreToSchema7 } = require("../server/pulse-schema7.cjs");
const { upgradeStoreToSchema8 } = require("../server/trust-schema8.cjs");
const { upgradeStoreToSchema9 } = require("../server/mobile-continuity-schema9.cjs");

const opts = dataDir => ({dataDir, clientDir: dataDir, port: 0, host:"127.0.0.1", tls:false, redirect:false, quiet:true, experimentalCommunities:false});
const marker = db => db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value;
const metadata = db => JSON.parse(db.prepare("SELECT value FROM meta WHERE key='state_meta'").get().value);

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"nexora-startup-schema-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  return {dir, file:path.join(dir,"nexora.sqlite"), options:opts(dir)};
}

test("реальный startup отклоняет будущие и некорректные версии без изменения файла или создания миграционных копий", async t => {
  const f=await fixture(t);
  const server=await createNexoraServer(f.options);
  await server.close();
  const invalid=["11","", "NaN","10.5","1e1","-1","0"," 10","9007199254740992"];
  for(const value of invalid){
    const db=new DatabaseSync(f.file);
    db.prepare("UPDATE meta SET value=? WHERE key='schema_version'").run(value);
    db.close();
    const before=await fs.readFile(f.file), files=await fs.readdir(f.dir);
    await assert.rejects(createNexoraServer(f.options),{code:value==="11"?"DATABASE_SCHEMA_NEWER":"DATABASE_SCHEMA_INVALID"});
    assert.deepEqual(await fs.readFile(f.file), before, "SQLite bytes changed after rejection");
    assert.deepEqual((await fs.readdir(f.dir)).filter(n=>n.includes(".pre-schema-")&&n.endsWith(".bak")),files.filter(n=>n.includes(".pre-schema-")&&n.endsWith(".bak")));
    const checked=new DatabaseSync(f.file,{readOnly:true});
    assert.equal(marker(checked),value); checked.close();
  }
  const db=new DatabaseSync(f.file);
  db.prepare("UPDATE meta SET value='10' WHERE key='schema_version'").run();
  const meta=metadata(db);
  db.prepare("UPDATE meta SET value=? WHERE key='state_meta'").run(JSON.stringify({...meta,schemaVersion:11}));
  db.close();
  await assert.rejects(createNexoraServer(f.options),{code:"DATABASE_SCHEMA_NEWER"});
  const checked=new DatabaseSync(f.file,{readOnly:true});
  assert.equal(metadata(checked).schemaVersion,11);checked.close();
});

test("future marker in an uncheckpointed WAL is rejected and preserved",async t=>{
  const f=await fixture(t), server=await createNexoraServer(f.options);
  await server.close();
  const writer=new DatabaseSync(f.file);
  try{
    writer.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
    writer.prepare("UPDATE meta SET value='11' WHERE key='schema_version'").run();
    const wal=await fs.readFile(f.file+"-wal");
    await assert.rejects(createNexoraServer(f.options),{code:"DATABASE_SCHEMA_NEWER"});
    assert.equal(marker(writer),"11");
    assert.deepEqual(await fs.readFile(f.file+"-wal"),wal);
  }finally{writer.close();}
});

test("реальные схемы 6–10 мигрируют только вперёд; обычная транзакция не понижает marker",async t=>{
  for(let source=6;source<=10;source++)await t.test("schema "+source,async sub=>{
    const f=await fixture(sub);
    let server=source===10?await createNexoraServer(f.options):await createBase(f.options);
    let id;
    try{
      if(source<10){
        if(source>=7)await upgradeStoreToSchema7(server.store);
        if(source>=8)await upgradeStoreToSchema8(server.store);
        if(source>=9)await upgradeStoreToSchema9(server.store);
      }
      assert.equal(marker(server.store.db),String(source));
      await server.store.mutate(state=>{state.settings.storageQuotaBytes=987654321;});
      id=server.store.read(state=>state.meta.serverId);
    }finally{await server.close();}
    const filesBefore=(await fs.readdir(f.dir)).filter(n=>n.includes(".pre-schema-")&&n.endsWith(".bak")).sort();
    server=await createNexoraServer(f.options);
    try{
      assert.equal(marker(server.store.db),"10");
      assert.equal(metadata(server.store.db).schemaVersion,10);
      assert.equal(server.store.read(state=>state.meta.serverId),id);
      assert.equal(server.store.read(state=>state.settings.storageQuotaBytes),987654321);
      assert.equal(server.status().schemaVersion,10);
      await server.store.mutate(state=>{state.settings.storageQuotaBytes=987654322;},{
        beforeCommit(db){assert.equal(marker(db),"10");assert.equal(metadata(db).schemaVersion,10);}
      });
    }finally{await server.close();}
    const filesAfter=(await fs.readdir(f.dir)).filter(n=>n.includes(".pre-schema-")&&n.endsWith(".bak")).sort();
    const created=filesAfter.filter(n=>!filesBefore.includes(n));
    assert.deepEqual(created.map(n=>Number(n.match(/pre-schema-(\d+)-/)[1])).sort((a,b)=>a-b),Array.from({length:10-source},(_,i)=>source+1+i));
    if(source===10)await assert.rejects(createBase(f.options),{code:"DATABASE_SCHEMA_NEWER"});
  });
});

test("старый JSON мигрирует на full server, а пустая schema 10 не пересоздаёт serverId",async t=>{
  const f=await fixture(t), state=initialState();
  state.users.push({id:"old-user",username:"legacy",displayName:"Legacy",role:"server_admin",createdAt:"2026-01-01T00:00:00.000Z",passwordSalt:"salt",passwordHash:"hash",disabledAt:null});
  await fs.writeFile(path.join(f.dir,"nexora.json"),JSON.stringify(state));
  let server=await createNexoraServer(f.options);
  try{
    assert.equal(server.store.read(s=>s.users[0].username),"legacy");
    assert.equal(marker(server.store.db),"10");
  }finally{await server.close();}
  assert.ok((await fs.readdir(f.dir)).some(n=>n.startsWith("nexora.json.migrated-")));
  const fresh=await fixture(t);
  server=await createNexoraServer(fresh.options);
  const id=server.store.read(s=>s.meta.serverId);
  await server.close();
  server=await createNexoraServer(fresh.options);
  try{assert.equal(server.store.read(s=>s.meta.serverId),id);}finally{await server.close();}
});
