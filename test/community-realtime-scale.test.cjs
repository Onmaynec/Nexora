"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {EventEmitter}=require("node:events");
const {DatabaseSync}=require("node:sqlite");
const {createCommunityRealtime,EVENT}=require("../server/community-realtime.cjs");

test("scoped realtime indexes 10,000 synthetic subscriptions and checks live SQL authorization",t=>{
  const db=new DatabaseSync(":memory:");t.after(()=>db.close());
  db.exec(`
    CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);
    INSERT INTO meta VALUES('communities_schema_version','1');
    CREATE TABLE users(id TEXT PRIMARY KEY,data TEXT);
    CREATE TABLE sessions(id TEXT PRIMARY KEY,user_id TEXT,expires_at TEXT);
    CREATE TABLE community_channels(id TEXT PRIMARY KEY,community_id TEXT,is_private INTEGER,archived_at TEXT);
  `);
  const store={db,read(){throw Error("Realtime must not scan legacy state");}};
  const io=new EventEmitter();io.sockets={sockets:new Map()};
  let checks=0;
  let privateAllowed=true;
  const realtime=createCommunityRealtime({io,store,db,
    validId:v=>{if(typeof v!=="string"||!v)throw Error("bad id");return v;},
    access(){checks++;return {role:"member"};},permissions(){return new Set(privateAllowed?["channel.view_private"]:[]);}
  });
  t.after(()=>realtime.close());
  const users=db.prepare("INSERT INTO users VALUES (?,?)"),sessions=db.prepare("INSERT INTO sessions VALUES (?,?,?)");
  const channels=db.prepare("INSERT INTO community_channels VALUES (?,?,?,NULL)");
  db.exec("BEGIN");
  for(let k=0;k<100;k++)channels.run("channel-"+k,"community-"+k,1);
  for(let i=0;i<10000;i++){users.run("u"+i,JSON.stringify({id:"u"+i}));sessions.run("s"+i,"u"+i,"2099-01-01T00:00:00.000Z");}
  db.exec("COMMIT");
  const received=new Map();
  function subscribe(socket,scope){let reply;socket.emit("communities:subscribe",scope,result=>{reply=result;});assert.deepEqual(reply,{ok:true});}
  for(let i=0;i<10000;i++){
    const socket=new EventEmitter();socket.id="socket"+i;socket.data={user:{id:"u"+i},sessionId:"s"+i};
    socket.on(EVENT,event=>{const list=received.get(i)||[];list.push(event);received.set(i,list);});
    io.sockets.sockets.set(socket.id,socket);io.emit("connection",socket);
    subscribe(socket,{communityId:"community-"+(i%100),channelId:"channel-"+(i%100)});
  }
  const first=io.sockets.sockets.get("socket0");
  subscribe(first,{communityId:"community-1",channelId:"channel-1"});
  const second=io.sockets.sockets.get("socket100");
  second.emit("communities:unsubscribe",{communityId:"community-0",channelId:"channel-0"});
  io.sockets.sockets.get("socket200").emit("disconnect");
  // A deleted session and disabled user must receive only revocation.
  db.prepare("DELETE FROM sessions WHERE id='s300'").run();
  db.prepare("UPDATE users SET data=? WHERE id='u400'").run(JSON.stringify({id:"u400",disabledAt:"2026-01-01"}));
  checks=0;
  realtime.changed("community-0","channel-0");
  assert.equal(received.size,97);
  assert.equal(checks,95);
  assert.ok(!received.has(0)&&!received.has(100)&&!received.has(200));
  assert.equal(received.get(300)[0].type,"revoked");
  assert.equal(received.get(400)[0].type,"revoked");
  assert.equal(received.get(500)[0].type,"messages");
  assert.equal(received.get(1),undefined);
  received.clear();privateAllowed=false;
  realtime.changed("community-1");
  assert.equal(received.size,101);
  assert.ok([...received.values()].every(events=>events.length===1&&events[0].type==="revoked"));
  received.clear();realtime.changed("community-1","channel-1");
  assert.equal(received.size,0,"revoked entries must be removed from every scope index");
});
