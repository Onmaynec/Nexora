"use strict";

// Real authenticated HTTP and WebSocket traffic over a synthetic SQLite history.
// No production data is used. Seed time and steady-state timings are separate.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const request = require("supertest");
const { io } = require("socket.io-client");
const { createNexoraServer } = require("../server/create-server-v31.cjs");

const count = Number(process.env.NEXORA_SCALE_MESSAGES || 100000);
const seconds = Number(process.env.NEXORA_SCALE_SECONDS || 15);
assert.ok(Number.isInteger(count) && count >= 1000 && count <= 1000000);
assert.ok(Number.isFinite(seconds) && seconds >= 5 && seconds <= 3600);
const samples = { reconnect: [], send: [], tail: [], around: [], read: [] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const measure = async (name, work) => {
  const started = performance.now();
  const result = await work();
  samples[name].push(performance.now()-started);
  return result;
};
function percentiles(values) {
  const sorted = [...values].sort((a,b)=>a-b);
  const at = p => Number(sorted[Math.ceil(sorted.length*p)-1].toFixed(3));
  return { samples: values.length, p95Ms: at(.95), p99Ms: at(.99) };
}
async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),"nexora-scale-"));
  let instance, socket;
  try {
    instance = await createNexoraServer({dataDir:directory,tls:false,redirect:false,port:0,host:"127.0.0.1",quiet:true,clientDir:path.join(__dirname,"..","client","dist")});
    const {port} = await instance.listen();
    const agent = request.agent(instance.app);
    const registration = await agent.post("/api/auth/register").send({displayName:"Scale",username:"scale-test",password:"ScaleStrongPass9!"}).expect(201);
    const cookie = registration.headers["set-cookie"][0].split(";")[0];
    const state=instance.store.read();
    const userId=state.users.find(u=>u.username==="scale-test").id;
    const conversationId=state.conversations.find(c=>c.roomId===state.rooms.find(r=>r.slug==="general").id).id;
    const db=instance.store.db;
    const baseline=db.prepare("SELECT count(*) AS n FROM messages").get().n;
    const insert=db.prepare("INSERT INTO messages(id,conversation_id,sender_id,client_id,type,text,created_at,data) VALUES(?,?,?,?,?,?,?,?)");
    const idAt=i=>"scale-"+String(i).padStart(8,"0");
    const start=Date.UTC(2025,0,1);
    const seedStart=performance.now();
    // Batch commits bound WAL growth; seed only, never the product write path.
    for(let offset=0;offset<count;offset+=10000){
      db.exec("BEGIN IMMEDIATE");
      try {
        for(let i=offset;i<Math.min(count,offset+10000);i++){
          const message={id:idAt(i),conversationId,senderId:userId,clientId:null,type:"text",text:"Synthetic history "+i,createdAt:new Date(start+i*1000).toISOString(),deletedAt:null,reactions:[],mentions:[]};
          insert.run(message.id,conversationId,userId,null,message.type,message.text,message.createdAt,JSON.stringify(message));
          instance.store.recordMessageAppend(message);
        }
        db.exec("COMMIT");
      }catch(error){db.exec("ROLLBACK");throw error;}
    }
    const seedMs=Math.round(performance.now()-seedStart);
    const seedRss=process.memoryUsage().rss;
    let peakRss=seedRss, cycles=0;
    const deadline=performance.now()+seconds*1000;
    while(performance.now()<deadline){
      const cycleStart=performance.now();
      await measure("reconnect",()=>new Promise((resolve,reject)=>{
        socket=io("http://127.0.0.1:"+port,{transports:["websocket"],extraHeaders:{Cookie:cookie},auth:{clientVersion:require("../package.json").version},autoConnect:false,reconnection:false});
        const timer=setTimeout(()=>reject(new Error("connect timeout")),10000);
        socket.once("connect_error",error=>{clearTimeout(timer);reject(error);});
        socket.once("connect",()=>{clearTimeout(timer);resolve();});
        socket.connect();
      }));
      const payload={conversationId,text:"Live "+cycles,clientId:"scale-live-"+cycles};
      const ack=await measure("send",()=>socket.timeout(10000).emitWithAck("message:send",payload));
      assert.equal(ack?.ok,true,JSON.stringify(ack));
      const tail=await measure("tail",()=>agent.get("/api/conversations/"+conversationId+"/messages").expect(200));
      assert.ok(tail.body.messages.some(m=>m.text===payload.text));
      const anchor=idAt((cycles*7919+Math.floor(count/2))%count);
      const around=await measure("around",()=>agent.get("/api/conversations/"+conversationId+"/messages").query({around:anchor}).expect(200));
      assert.ok(around.body.messages.some(m=>m.id===anchor));
      const read=await measure("read",()=>socket.timeout(10000).emitWithAck("conversation:read",{conversationId}));
      assert.equal(read?.ok,true);
      socket.disconnect();socket=null;
      cycles++;
      peakRss=Math.max(peakRss,process.memoryUsage().rss);
      await sleep(Math.max(0,600-(performance.now()-cycleStart)));
    }
    await instance.store.flush();
    const finalCount=db.prepare("SELECT count(*) AS n FROM messages").get().n;
    assert.equal(finalCount,baseline+count+cycles);
    assert.equal(instance.store.read().messages.length,finalCount);
    assert.equal(instance.store.integrityCheck().ok,true);
    assert.ok(cycles>=3,"Too few completed reconnect cycles");
    // Generous CI ceilings catch major regressions rather than asserting a hardware SLA.
    const timings=Object.fromEntries(Object.entries(samples).map(([name,values])=>[name,percentiles(values)]));
    for(const result of Object.values(timings)) assert.ok(result.p99Ms<5000,JSON.stringify(timings));
    console.log(JSON.stringify({node:process.version,platform:process.platform,seedMessages:count,seedMs,soakSeconds:seconds,cycles,finalCount,seedRssMiB:Math.round(seedRss/1048576),peakSampledRssMiB:Math.round(peakRss/1048576),integrity:"ok",timings},null,2));
  } finally{
    socket?.disconnect();
    await instance?.close();
    await fs.rm(directory,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
