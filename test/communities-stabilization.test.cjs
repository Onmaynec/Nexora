"use strict";
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {test}=require("node:test");
const request=require("supertest");
const {io}=require("socket.io-client");
const {createNexoraServer}=require("../server/create-server-v31.cjs");
const {installTables,withTransaction}=require("../server/communities.cjs");
const {installHubTables}=require("../server/community-hub.cjs");
const {installMessageTables,recordChange}=require("../server/community-channel-messages.cjs");
const {getVersion,applyMigration}=require("../server/community-schema.cjs");
const {consume}=require("../server/community-limits.cjs");
const uuid=()=>crypto.randomUUID();
const timestamp="2025-01-01T00:00:00.000Z";
const ROOT="/api/v3/communities";
const version=require("../package.json").version;

async function fixture(t,enabled=true){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"nexora-communities-v37-"));
  await fs.mkdir(path.join(dir,"client"));
  await fs.writeFile(path.join(dir,"client","index.html"),"<html>test</html>");
  let server;
  t.after(async()=>{try{if(server)await server.close();}finally{await fs.rm(dir,{recursive:true,force:true});}});
  const start=async(flag)=>{
    server=await createNexoraServer({dataDir:dir,clientDir:path.join(dir,"client"),port:0,host:"127.0.0.1",tls:false,redirect:false,quiet:true,experimentalCommunities:flag,pushTokenKey:"community-stability-push-secret-testing",turnSecret:"community-stability-turn-secret-testing"});
    await server.listen();return server;
  };
  return {server:await start(enabled),restart:async(flag)=>{await server.close();server=null;return start(flag);}};
}
async function account(server,label){
  const agent=request.agent(server.app);
  let csrf="",cookie="";
  const call=(method,url,body)=>{
    let req=agent[method](url).set("X-Nexora-Client-Version",version).set("X-Nexora-Device-ID","communities-stability-test").set("X-Nexora-Device-Name","Communities test").set("X-Nexora-Platform","web");
    if(method!=="get")req=req.set("X-Nexora-CSRF",csrf);
    return body===undefined?req:req.send(body);
  };
  const created=await call("post","/api/auth/register",{username:label+"_"+crypto.randomBytes(3).toString("hex"),displayName:label,password:"CommunitiesTest123!"}).expect(201);
  csrf=created.body.csrfToken;cookie=created.headers["set-cookie"].map(x=>x.split(";")[0]).join("; ");
  return {id:created.body.user.id,get:url=>call("get",url),post:(url,body)=>call("post",url,body),patch:(url,body)=>call("patch",url,body),put:(url,body)=>call("put",url,body),remove:(url,body)=>call("delete",url,body),cookie};
}
async function create(owner){
  const id=(await owner.post(ROOT,{name:"Test community"}).expect(201)).body.community.id;
  return {id,root:ROOT+"/"+id};
}
async function invite(owner,root,maxUses=10){return (await owner.post(root+"/invites",{maxUses,expiresInHours:2}).expect(201)).body.code;}
async function channel(owner,root,isPrivate=false){return (await owner.post(root+"/channels",{name:isPrivate?"Private":"General",isPrivate}).expect(201)).body.channel.id;}
async function grant(owner,root,guest,permissions){
  const id=(await owner.post(root+"/roles",{name:"Test role",permissions}).expect(201)).body.role.id;
  await owner.put(root+"/members/"+guest.id+"/roles/"+id,{}).expect(200);return id;
}
const insertMsg=(db)=>db.prepare("INSERT INTO community_channel_messages VALUES (?,?,?,?,?,?,?,?)");
const send=(user,url,body="Text")=>user.post(url,{body,clientNonce:uuid()});
async function connect(t,server,user){
  const socket=io("http://127.0.0.1:"+server.status().port,{transports:["websocket"],extraHeaders:{Cookie:user.cookie},auth:{clientVersion:version},reconnection:false,forceNew:true});
  t.after(()=>socket.disconnect());
  await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error("Socket connection timed out")),5000);socket.once("connect",()=>{clearTimeout(timeout);resolve();});socket.once("connect_error",e=>{clearTimeout(timeout);reject(e);});});
  return socket;
}
function event(socket,predicate){
  return new Promise((resolve,reject)=>{
    const listener=value=>{if(predicate(value)){clearTimeout(timer);socket.off("communities:change",listener);resolve(value);}};
    const timer=setTimeout(()=>{socket.off("communities:change",listener);reject(new Error("Missing scoped realtime event"));},5000);
    socket.on("communities:change",listener);
  });
}
async function collect(user,url,field,extra={}){
  const seen=new Set(),rows=[];
  let cursor=null;
  do{
    const response=(await user.get(url).query({limit:100,...extra,...(cursor?{cursor}:{})}).expect(200)).body;
    for(const row of response[field]){const id=row.id||row.userId;assert.ok(!seen.has(id),"duplicate page row");seen.add(id);rows.push(row);}
    cursor=response.nextCursor;
  }while(cursor);
  return rows;
}

test("Communities migration is transactional, versioned and backed up before enabling",async t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY,value TEXT NOT NULL)");
  installTables(db);installHubTables(db);installMessageTables(db);
  const community=uuid(),owner=uuid();
  db.prepare("INSERT INTO communities VALUES (?,?,?,?,?,?)").run(community,owner,"Legacy","",0,timestamp);
  db.prepare("INSERT INTO community_members VALUES (?,?,?,?)").run(community,owner,"owner",timestamp);
  assert.throws(()=>applyMigration(db,installTables,()=>{throw new Error("Injected failure");}),/Injected failure/);
  assert.equal(getVersion(db),0);
  assert.ok(!db.prepare("PRAGMA table_info(community_channels)").all().some(x=>x.name==="archived_at"));
  assert.equal(db.prepare("SELECT count(*) n FROM community_members").get().n,1);
  assert.equal(applyMigration(db,installTables),true);assert.equal(getVersion(db),1);
  assert.equal(applyMigration(db,installTables),false);
  assert.throws(()=>db.prepare("INSERT INTO community_members VALUES (?,?,?,?)").run(community,uuid(),"owner",timestamp),/UNIQUE/);
  db.prepare("UPDATE meta SET value='2' WHERE key='communities_schema_version'").run();
  assert.throws(()=>applyMigration(db,installTables),{code:"COMMUNITIES_SCHEMA_NEWER"});
  const f=await fixture(t,false),legacy=await account(f.server,"legacy");
  const old=f.server.store.db;installTables(old);installHubTables(old);installMessageTables(old);
  const legacyCommunity=uuid(),legacyChannel=uuid(),legacyMsg=uuid();
  old.prepare("INSERT INTO communities VALUES (?,?,?,?,?,?)").run(legacyCommunity,legacy.id,"Legacy","",0,timestamp);
  old.prepare("INSERT INTO community_members VALUES (?,?,?,?)").run(legacyCommunity,legacy.id,"owner",timestamp);
  old.prepare("INSERT INTO community_channels VALUES (?,?,?,?,?,?,?)").run(legacyChannel,legacyCommunity,null,"Legacy","text",0,0);
  insertMsg(old).run(legacyMsg,legacyCommunity,legacyChannel,legacy.id,uuid(),"Legacy history",timestamp,null);
  assert.equal(getVersion(old),0);
  const upgraded=await f.restart(true);
  assert.equal(upgraded.status().communityMigration.backupCreated,true);
  assert.equal(upgraded.store.db.prepare("SELECT body FROM community_channel_messages WHERE id=?").get(legacyMsg).body,"Legacy history");
  assert.equal(getVersion(upgraded.store.db),1);
  const migrationBackup=(await upgraded.listBackups()).find(x=>x.reason==="pre-communities-migration");
  assert.ok(migrationBackup?.encrypted);assert.equal(migrationBackup.attachmentIntegrity,"sha256");
  const reboot=await f.restart(true);
  assert.equal(reboot.status().communityMigration.changed,false);
  // Real operator rollback of the managed encrypted archive; the opt-in API must
  // not silently operate on a version-0 database until the next migration.
  await reboot.restoreBackup(migrationBackup.directory);
  assert.equal(getVersion(reboot.store.db),0);
  assert.equal(reboot.store.db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value,"10");
  await request(reboot.app).get(ROOT+"/"+legacyCommunity).set("Cookie",legacy.cookie).set("X-Nexora-Client-Version",version).expect(503);
  assert.equal(reboot.store.db.prepare("SELECT body FROM community_channel_messages WHERE id=?").get(legacyMsg).body,"Legacy history");
  const restored=await f.restart(true);
  assert.equal(restored.status().communityMigration.changed,true);
  assert.equal(restored.store.db.prepare("SELECT body FROM community_channel_messages WHERE id=?").get(legacyMsg).body,"Legacy history");
  const restoredDB=restored.store.db;
  restoredDB.prepare("UPDATE meta SET value='11' WHERE key='schema_version'").run();
  const future=await restored.createBackup();
  restoredDB.prepare("UPDATE meta SET value='10' WHERE key='schema_version'").run();
  await assert.rejects(restored.restoreBackup(future.directory),{code:"DATABASE_SCHEMA_NEWER"});
  assert.equal(restored.store.db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value,"10");
  assert.equal(getVersion(restored.store.db),1);
  assert.equal(restored.store.db.prepare("SELECT body FROM community_channel_messages WHERE id=?").get(legacyMsg).body,"Legacy history");
});

test("moderation keysets reach old unresolved complaints and all authorized audit rows",async t=>{
  const {server}=await fixture(t);
  const owner=await account(server,"owner"),guest=await account(server,"guest"),stranger=await account(server,"stranger");
  const {id,root}=await create(owner);
  await guest.post(ROOT+"/join",{code:await invite(owner,root)}).expect(200);
  await grant(owner,root,guest,["reports.manage"]);
  const privateId=await channel(owner,root,true);
  const db=server.store.db,old=uuid();
  withTransaction(db,()=>{
    const report=db.prepare("INSERT INTO community_reports VALUES (?,?,?,?,?,?,?,?)");
    report.run(old,id,guest.id,owner.id,"Old unresolved","open",timestamp,null);
    for(let i=0;i<150;i++){
      report.run(uuid(),id,guest.id,owner.id,"Handled","resolved","2026-01-01T00:00:00.000Z",owner.id);
      db.prepare("INSERT INTO community_audit VALUES (?,?,?,?,?,?)").run(uuid(),id,owner.id,"member.joined",null,timestamp);
    }
  });
  const open=(await owner.get(root+"/reports").expect(200)).body;
  assert.deepEqual(open.reports.map(x=>x.id),[old]);assert.equal(open.nextCursor,null);
  const first=(await owner.get(root+"/reports").query({state:"all",limit:100}).expect(200)).body;
  assert.ok(first.nextCursor);
  await owner.get(root+"/reports").query({state:"resolved",cursor:first.nextCursor}).expect(400);
  await owner.get(root+"/reports").query({cursor:"bad!"}).expect(400);
  assert.equal((await collect(owner,root+"/reports","reports",{state:"all"})).length,151);
  assert.equal((await collect(owner,root+"/reports","reports",{state:"resolved"})).length,150);
  await owner.patch(root+"/reports/"+old,{state:"resolved"}).expect(200);
  assert.equal((await owner.get(root+"/reports").expect(200)).body.reports.length,0);
  const audit=await collect(owner,root+"/audit","entries");
  assert.ok(audit.length>150);assert.ok(audit.some(x=>x.targetId===privateId));
  const limited=await collect(guest,root+"/audit","entries");
  assert.ok(limited.length>=150);assert.ok(!limited.some(x=>x.targetId===privateId));
  await stranger.get(root+"/audit").expect(404);
  await stranger.get(root+"/reports").expect(404);
  await owner.get(root+"/audit").query({cursor:first.nextCursor}).expect(400);
});

test("realtime reconciling old deletions, permission revocation, archiving and expiry",async t=>{
  const {server}=await fixture(t);
  const owner=await account(server,"owner"),guest=await account(server,"guest"),stranger=await account(server,"stranger");
  const {id,root}=await create(owner);
  const privateId=await channel(owner,root,true),publicId=await channel(owner,root);
  const msg=root+"/channels/"+privateId+"/messages";
  await guest.post(ROOT+"/join",{code:await invite(owner,root)}).expect(200);
  const guestSocket=await connect(t,server,guest),strangerSocket=await connect(t,server,stranger);
  const scope={communityId:id,channelId:privateId};
  const subscribe=(socket,scope)=>socket.timeout(4000).emitWithAck("communities:subscribe",scope);
  assert.equal((await subscribe(guestSocket,scope)).ok,false);
  assert.equal((await subscribe(strangerSocket,scope)).ok,false);
  let strangerEvents=0;strangerSocket.on("communities:change",()=>strangerEvents++);
  const role=await grant(owner,root,guest,["channel.view_private"]);
  assert.equal((await subscribe(guestSocket,scope)).ok,true);
  let pending=event(guestSocket,x=>x.type==="messages");
  const old=(await send(owner,msg,"Old secret").expect(201)).body.message.id;
  assert.deepEqual(await pending,{type:"messages",communityId:id,channelId:privateId});
  const db=server.store.db;
  withTransaction(db,()=>{
    const insert=insertMsg(db);
    db.prepare("UPDATE community_channel_messages SET created_at=? WHERE id=?").run(timestamp,old);
    for(let i=0;i<60;i++)insert.run(uuid(),id,privateId,owner.id,uuid(),"Newer","2026-01-01T00:00:00.000Z",null);
  });
  const snapshot=(await guest.get(msg).expect(200)).body;
  assert.ok(!snapshot.messages.some(m=>m.id===old));
  pending=event(guestSocket,x=>x.type==="messages");
  await owner.remove(msg+"/"+old).expect(200);await pending;
  const delta=(await guest.get(msg+"/changes").query({after:snapshot.changeCursor}).expect(200)).body;
  assert.equal(delta.changes[0].id,old);assert.equal(delta.changes[0].message.body,"");assert.ok(delta.changes[0].message.deletedAt);
  assert.equal((await guest.get(msg+"/changes?after=999999").expect(200)).body.reset,true);
  await guest.get(msg+"/changes?after=invalid").expect(400);
  withTransaction(db,()=>{for(let i=0;i<1001;i++)recordChange(db,privateId,old);});
  assert.equal(db.prepare("SELECT count(*) n FROM community_channel_changes WHERE channel_id=?").get(privateId).n,1000);
  assert.equal((await guest.get(msg+"/changes?after="+snapshot.changeCursor).expect(200)).body.reset,true);
  const current=db.prepare("SELECT revision FROM community_channel_sync WHERE channel_id=?").get(privateId).revision;
  const first=(await guest.get(msg+"/changes?after="+(current-1000)).expect(200)).body;
  assert.equal(first.changes.length,100);assert.equal(first.hasMore,true);
  assert.equal(first.changeCursor,current-900);
  pending=event(guestSocket,x=>x.type==="revoked");
  await owner.remove(root+"/members/"+guest.id+"/roles/"+role).expect(200);await pending;
  await guest.get(msg+"/changes?after=0").expect(404);
  assert.equal(strangerEvents,0);
  assert.equal((await subscribe(guestSocket,{communityId:id,channelId:publicId})).ok,true);
  pending=event(guestSocket,x=>x.type==="revoked");
  await owner.remove(root+"/channels/"+publicId).expect(200);await pending;
  await guest.get(root+"/channels/"+publicId+"/messages").expect(404);
  await owner.remove(root+"/channels/"+privateId).expect(200);
  const archives=(await owner.get(root+"/archives").expect(200)).body.channels;
  assert.equal(archives.length,2);
  await grant(owner,root,guest,["channel.create"]);
  assert.deepEqual((await guest.get(root+"/archives").expect(200)).body.channels.map(c=>c.id),[publicId]);
  await guest.post(root+"/archives/"+privateId+"/restore",{}).expect(404);
  await owner.remove(root+"/archives/"+privateId,{confirm:privateId}).expect(409);
  await owner.post(root+"/archives/"+privateId+"/restore",{}).expect(200);
  assert.equal(db.prepare("SELECT count(*) n FROM community_channel_messages WHERE channel_id=?").get(privateId).n,61);
  await owner.remove(root+"/channels/"+privateId).expect(200);
  db.prepare("UPDATE community_channels SET restore_until=? WHERE id=?").run(timestamp,privateId);
  await owner.post(root+"/archives/"+privateId+"/restore",{}).expect(409);
  await owner.remove(root+"/archives/"+privateId,{confirm:"wrong"}).expect(400);
  await owner.remove(root+"/archives/"+privateId,{confirm:privateId}).expect(200);
  assert.equal(db.prepare("SELECT count(*) n FROM community_channel_messages WHERE channel_id=?").get(privateId).n,0);
  await owner.post(root+"/archives/"+publicId+"/restore",{}).expect(200);
  assert.equal((await subscribe(guestSocket,{communityId:id,channelId:publicId})).ok,true);
  pending=event(guestSocket,x=>x.type==="revoked");
  await owner.post(root+"/bans/"+guest.id,{reason:"Test ban"}).expect(200);await pending;
  assert.equal((await subscribe(guestSocket,{communityId:id,channelId:publicId})).ok,false);
});

test("50,000 active messages exclude bounded, expiring tombstones",async t=>{
  const {server}=await fixture(t),owner=await account(server,"owner");
  const {id,root}=await create(owner),ch=await channel(owner,root),url=root+"/channels/"+ch+"/messages",db=server.store.db;
  const first=uuid(),expired=uuid(),recent=new Date().toISOString();
  withTransaction(db,()=>{
    const add=insertMsg(db);
    add.run(first,id,ch,owner.id,uuid(),"First",timestamp,null);
    for(let i=1;i<50000;i++)add.run(uuid(),id,ch,owner.id,uuid(),"Live",timestamp,null);
    add.run(expired,id,ch,owner.id,uuid(),"",timestamp,timestamp);
    for(let i=0;i<10001;i++)add.run(uuid(),id,ch,owner.id,uuid(),"",timestamp,recent);
  });
  await send(owner,url).expect(409);
  await owner.remove(url+"/"+first).expect(200);
  await send(owner,url).expect(201);
  assert.equal(db.prepare("SELECT count(*) n FROM community_channel_messages WHERE channel_id=? AND deleted_at IS NULL").get(ch).n,50000);
  assert.equal(db.prepare("SELECT count(*) n FROM community_channel_messages WHERE channel_id=? AND deleted_at IS NOT NULL").get(ch).n,10000);
  assert.equal(db.prepare("SELECT id FROM community_channel_messages WHERE id=?").get(expired),undefined);
});

test("10,000-member boundary and last invitation slot are atomic; admission and report buckets persist",async t=>{
  const {server}=await fixture(t),owner=await account(server,"owner"),a=await account(server,"guestA"),b=await account(server,"guestB");
  const {id,root}=await create(owner),db=server.store.db;
  withTransaction(db,()=>{
    const add=db.prepare("INSERT INTO community_members VALUES (?,?,?,?)");
    for(let i=0;i<9998;i++)add.run(id,uuid(),"member",timestamp);
  });
  const code=await invite(owner,root,1);
  const joined=await Promise.all([a.post(ROOT+"/join",{code}),b.post(ROOT+"/join",{code})]);
  assert.deepEqual(joined.map(x=>x.status).sort(),[200,409]);
  assert.equal(db.prepare("SELECT count(*) n FROM community_members WHERE community_id=?").get(id).n,10000);
  const loser=joined[0].status===409?a:b;
  await loser.post(ROOT+"/join",{code:await invite(owner,root)}).expect(409);
  assert.equal((await collect(owner,root+"/members","members")).length,10000);
  const fail=(code,status)=>{throw Object.assign(new Error(code),{status});};
  // Durable fixed windows, scoped to community and activity, independent of process memory.
  withTransaction(db,()=>{for(let i=0;i<30;i++)consume(db,"admission","join",30,60000,fail,0);});
  assert.throws(()=>consume(db,"admission","join",30,60000,fail,1),{status:429});
  consume(db,"admission","join",30,60000,fail,60000);
  for(let i=0;i<5;i++)consume(db,"reporter","report",5,600000,fail,0);
  assert.throws(()=>consume(db,"reporter","report",5,600000,fail,1),{status:429});
  // Check real routes against the same fixed window without boundary flakiness.
  const fixed=Date.now();
  t.mock.method(Date,"now",()=>fixed);
  const other=await create(owner),otherCode=await invite(owner,other.root);
  await owner.patch(other.root+"/hub",{discoverable:true}).expect(200);
  await loser.post(other.root+"/hub/join-requests",{}).expect(201);
  db.prepare("INSERT INTO community_rate_buckets VALUES (?,?,?,?)").run(other.id,"join",Math.floor(fixed/60000),30);
  await loser.post(ROOT+"/join",{code:otherCode}).expect(429);
  await owner.patch(other.root+"/hub/join-requests/"+loser.id,{decision:"approve"}).expect(429);
  assert.equal(db.prepare("SELECT state FROM community_join_requests WHERE community_id=? AND user_id=?").get(other.id,loser.id).state,"open");
  assert.equal(db.prepare("SELECT count(*) n FROM community_members WHERE community_id=?").get(other.id).n,1);
  const targets=db.prepare("SELECT user_id AS id FROM community_members WHERE community_id=? AND role='member' LIMIT 6").all(id);
  await owner.post(root+"/reports",{userId:targets[0].id,reason:"Report 1"}).expect(201);
  await owner.post(root+"/reports",{userId:targets[0].id,reason:"Duplicate"}).expect(409);
  for(const target of targets.slice(1,5))await owner.post(root+"/reports",{userId:target.id,reason:"Test report"}).expect(201);
  await owner.post(root+"/reports",{userId:targets[5].id,reason:"Over limit"}).expect(429);
  assert.equal(db.prepare("SELECT count(*) n FROM community_reports WHERE community_id=?").get(id).n,5);
});
