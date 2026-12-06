"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const crypto=require("node:crypto");
const {test}=require("node:test");
const {SqliteStore}=require("../server/store.cjs");

async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"nexora-scale-"));
  const file=path.join(dir,"db.sqlite");
  let store=new SqliteStore(file);
  await store.init();
  t.after(async()=>{await store.close().catch(()=>{});await fs.rm(dir,{recursive:true,force:true});});
  await store.mutate(s=>{s.users.push({id:"alice",username:"alice",displayName:"Alice"},{id:"bob",username:"bob",displayName:"Bob"});s.conversations.push({id:"room",type:"dm",userIds:["alice","bob"],createdAt:new Date().toISOString()});});
  return {get store(){return store;},async reopen(){await store.close();store=new SqliteStore(file);await store.init();return store;}};
}
function plan(id,extra={}){
  const message={id,conversationId:"room",senderId:"alice",clientId:"client-"+id,type:"text",text:"needle "+id,createdAt:"2026-12-06T00:00:00.000Z",...extra};
  return {message,event:{type:"message.created",actorId:message.senderId,conversationId:message.conversationId,payload:{messageId:id}},notifications:[{id:"notice-"+id,userId:"bob",type:"message.new",createdAt:message.createdAt,readAt:null,messageId:id}],result:{duplicate:false}};
}
test("targeted append is atomic, serializes with legacy writes and retains event order after restart",async t=>{
  const f=await fixture(t);const store=f.store;const rows=store.state.messages;
  await store.messages.append(()=>plan("one"));
  assert.equal(store.state.messages,rows);
  const oldMeta=structuredClone(store.state.meta);
  store.db.exec("CREATE TEMP TRIGGER fail_event BEFORE INSERT ON v3_entities WHEN new.collection='events' BEGIN SELECT RAISE(ABORT,'fault'); END");
  await assert.rejects(store.messages.append(()=>plan("rollback")),/fault/);
  assert.equal(store.messages.findById("rollback"),null);
  assert.equal(store.state.messages.length,1);
  assert.deepEqual(store.state.meta,oldMeta);
  assert.equal(store.db.prepare("SELECT count(*) n FROM notification_events").get().n,1);
  assert.equal(store.db.prepare("SELECT count(*) n FROM messages_fts WHERE message_id='rollback'").get().n,0);
  store.db.exec("DROP TRIGGER fail_event");
  await Promise.all([store.messages.append(()=>plan("two")),store.mutate(s=>{s.settings.test=true;}),store.messages.append(()=>plan("three"))]);
  assert.equal(store.state.meta.lastEventSequence,3);
  assert.equal(store.state.messages,rows);
  const reopened=await f.reopen();
  assert.equal(reopened.messages.findByClientId("alice","client-three").id,"three");
  assert.deepEqual(reopened.state.events.map(e=>e.sequence),[1,2,3]);
  assert.equal(reopened.state.notificationEvents.length,3);
  assert.equal(reopened.state.settings.test,true);
  assert.equal(reopened.integrityCheck().ok,true);
});
test("lazy draft skips untouched history, and touched rows remain isolated on failure",async t=>{
  const {store}=await fixture(t);
  await store.messages.append(()=>plan("initial"));
  const original=store.state.messages;
  await store.mutate(s=>{s.users[0].displayName="Changed";});
  assert.equal(store.state.messages,original);
  await assert.rejects(store.mutate(s=>{s.messages[0].text="bad";throw new Error("rollback");}),/rollback/);
  assert.equal(original[0].text,"needle initial");
  await store.mutate(s=>{s.messages[0].deletedAt=new Date().toISOString();});
  assert.notEqual(store.state.messages,original);
  assert.equal(store.stats().messages,0);
  assert.equal(store.messages.findById("initial").deletedAt,store.state.messages[0].deletedAt);
});
test("around/history/summary/search enforce visibility, deterministic ties and room scope",async t=>{
  const {store}=await fixture(t);
  for(let i=0;i<11;i++)await store.messages.append(()=>plan(String(i).padStart(2,"0"),{pendingApproval:i===5}));
  await store.messages.append(()=>plan("private",{conversationId:"private",pendingApproval:false}));
  const params={viewerId:"bob",canReview:false,limit:4};
  assert.equal(store.messages.readAround("room",{...params,anchorId:"05"}),null);
  assert.equal(store.messages.readAround("room",{...params,anchorId:"private"}),null);
  const page=store.messages.readAround("room",{...params,anchorId:"06"});
  assert.deepEqual(page.messages.map(m=>m.id),["03","04","06","07"]);
  assert.equal(page.hasMore,true);assert.equal(page.hasMoreAfter,true);
  assert.deepEqual(store.messages.readAround("room",{...params,anchorId:"00"}).messages.map(m=>m.id),["00","01","02","03"]);
  assert.equal(store.messages.readAround("room",{...params,anchorId:"10"}).hasMoreAfter,false);
  assert.equal(store.messages.readAround("room",{...params,viewerId:"alice",anchorId:"05"}).messages.some(m=>m.id==="05"),true);
  assert.equal(store.messages.summary("room",{...params,readAt:null}).unreadCount,10);
  const found=store.messages.search({query:"needle",conversationIds:["room"],senderId:null,type:null,before:Infinity,after:-Infinity});
  assert.equal(found.length,10);assert.ok(found.every(m=>m.conversationId==="room"&&!m.pendingApproval));
});
test("narrow read/session transactions fail closed and keep monotonic read markers",async t=>{
  const {store}=await fixture(t);
  await store.mutate(s=>s.sessions.push({id:"session",userId:"alice",tokenHash:"token",expiresAt:"2099-01-01T00:00:00.000Z",lastSeenAt:"2026-01-01T00:00:00.000Z"}));
  const history=store.state.messages;
  await store.touchSession("session","alice","2026-12-06T00:00:00.000Z",()=>{});
  await store.markConversationRead("room","alice","2026-12-06T00:00:00.000Z",()=>{});
  await store.markConversationRead("room","alice","2026-12-05T00:00:00.000Z",()=>{});
  assert.equal(store.state.reads[0].lastReadAt,"2026-12-06T00:00:00.000Z");
  await assert.rejects(store.markConversationRead("room","bob","2026-12-06T00:00:00.000Z",()=>{throw new Error("denied");}),/denied/);
  assert.equal(store.state.reads.length,1);assert.equal(store.state.messages,history);
  assert.equal(JSON.parse(store.db.prepare("SELECT data FROM sessions WHERE id='session'").get().data).lastSeenAt,"2026-12-06T00:00:00.000Z");
});
test("append trims retained events transactionally at the boundary",async t=>{
  const {store}=await fixture(t);
  const {appendEvent}=require("../server/events.cjs");
  await store.mutate(s=>{
    s.settings.eventRetentionLimit=1000;
    for(let i=0;i<1000;i++)appendEvent(s,{type:"test",global:true});
  });
  const first=store.state.events[0].id;
  await store.messages.append(()=>plan("overflow"));
  assert.equal(store.state.events.length,1000);
  assert.equal(store.state.meta.firstRetainedEventSequence,2);
  assert.equal(store.state.meta.lastEventSequence,1001);
  assert.equal(store.db.prepare("SELECT count(*) n FROM v3_entities WHERE collection='events' AND id=?").get(first).n,0);
  assert.equal(store.db.prepare("SELECT count(*) n FROM v3_entities WHERE collection='events'").get().n,1000);
});
test("search filters apply before limit and file hits share the same scope",async t=>{
  const {store}=await fixture(t);
  for(let i=0;i<6;i++)await store.messages.append(()=>plan("other-"+i,{conversationId:"other",createdAt:"2026-12-06T01:00:00.000Z"}));
  await store.messages.append(()=>plan("valid",{senderId:"alice"}));
  await store.messages.append(()=>plan("file",{type:"file",fileId:"f1",text:"attachment"}));
  await store.messages.append(()=>plan("hidden-file",{conversationId:"other",type:"file",fileId:"f1",text:"attachment"}));
  let found=store.messages.search({query:"needle",conversationIds:["room"],senderId:"alice",type:"text",before:Infinity,after:-Infinity,limit:1});
  assert.deepEqual(found.map(m=>m.id),["valid"]);
  found=store.messages.search({query:"file-name",conversationIds:["room"],type:"media",fileIds:["f1"],before:Infinity,after:-Infinity,limit:1});
  assert.deepEqual(found.map(m=>m.id),["file"]);
});
