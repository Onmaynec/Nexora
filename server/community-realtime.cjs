"use strict";
const {VERSION,getVersion}=require("./community-schema.cjs");
const EVENT="communities:change";
function createCommunityRealtime({io,store,db,access,permissions,validId}){
  const subscriptions=new Map();
  const byCommunity=new Map();
  function remove(socketId){
    const scope=subscriptions.get(socketId);
    if(!scope)return;
    subscriptions.delete(socketId);
    const group=byCommunity.get(scope.communityId);
    if(!group)return;
    group.all.delete(socketId);
    if(scope.channelId){
      const ids=group.channels.get(scope.channelId);
      ids?.delete(socketId);
      if(!ids?.size)group.channels.delete(scope.channelId);
    }
    if(!group.all.size)byCommunity.delete(scope.communityId);
  }
  function add(socketId,scope){
    let group=byCommunity.get(scope.communityId);
    if(!group)byCommunity.set(scope.communityId,group={all:new Set(),channels:new Map()});
    group.all.add(socketId);
    if(scope.channelId){
      let ids=group.channels.get(scope.channelId);
      if(!ids)group.channels.set(scope.channelId,ids=new Set());
      ids.add(socketId);
    }
    subscriptions.set(socketId,scope);
  }
  let activeDb=store.db;
  function session(socket){
    if(store.restoring||store.db!==activeDb||!store.db||getVersion(store.db)!==VERSION)return null;
    const id=socket.data.user?.id, sessionId=socket.data.sessionId;
    if(!id||!sessionId)return null;
    // Both lookups use primary keys. Do not scan the legacy users/sessions
    // projections on every recipient or keep a stale authorization cache.
    const row=store.db.prepare("SELECT u.data AS userData,s.expires_at AS expiresAt FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.user_id=?").get(sessionId,id);
    if(!row||!(Date.parse(row.expiresAt)>Date.now()))return null;
    const user=JSON.parse(row.userData);
    return user?.id===id&&!user.disabledAt&&!user.mustChangePassword?id:null;
  }
  function permitted(socket,scope){
    try{
      const userId=session(socket);
      if(!userId)return false;
      const current=access(db,scope.communityId,userId);
      if(!scope.channelId)return true;
      const channel=db.prepare("SELECT is_private FROM community_channels WHERE id=? AND community_id=? AND archived_at IS NULL").get(scope.channelId,scope.communityId);
      return Boolean(channel&&(!channel.is_private||permissions(db,scope.communityId,userId,current.role).has("channel.view_private")));
    }catch{return false;}
  }
  function revoke(socket,scope){
    remove(socket.id);
    // Only the identifiers already supplied by this socket; no message or metadata.
    socket.emit(EVENT,{type:"revoked",communityId:scope.communityId,channelId:scope.channelId});
  }
  function refreshDb(){
    if(activeDb!==store.db||store.restoring){
      for(const [id,scope] of subscriptions){const socket=io?.sockets.sockets.get(id);if(socket)revoke(socket,scope);}
      subscriptions.clear();byCommunity.clear();activeDb=store.db;
    }
  }
  function onConnection(socket){
    let windowStart=0,hits=0;
    socket.on("communities:subscribe",(payload,ack=()=>{})=>{
      if(typeof ack!=="function")ack=()=>{};
      const now=Date.now();
      if(now-windowStart>=60000){windowStart=now;hits=0;}
      if(++hits>60)return ack({ok:false,code:"RATE_LIMITED"});
      refreshDb();
      remove(socket.id);
      try{
        const scope={communityId:validId(payload?.communityId),channelId:payload?.channelId==null?null:validId(payload.channelId)};
        if(!permitted(socket,scope))return ack({ok:false,code:"RESOURCE_NOT_FOUND"});
        add(socket.id,scope);
        ack({ok:true});
      }catch{ack({ok:false,code:"VALIDATION_FAILED"});}
    });
    socket.on("communities:unsubscribe",payload=>{
      const scope=subscriptions.get(socket.id);
      if(scope&&scope.communityId===payload?.communityId&&scope.channelId===(payload?.channelId??null))remove(socket.id);
    });
    socket.once("disconnect",()=>remove(socket.id));
  }
  io?.on("connection",onConnection);
  // Admission is per active socket, not per 10,000-member table; never use a broad room.
  function changed(communityId,channelId=null){
    refreshDb();
    const group=byCommunity.get(communityId);
    const recipients=channelId?group?.channels.get(channelId):group?.all;
    if(!recipients)return;
    for(const socketId of recipients){
      const scope=subscriptions.get(socketId);
      const socket=io?.sockets.sockets.get(socketId);
      if(!socket){remove(socketId);continue;}
      if(!permitted(socket,scope)){revoke(socket,scope);continue;}
      socket.emit(EVENT,{type:channelId?"messages":"policy",communityId,channelId:scope.channelId});
    }
  }
  const sweep=setInterval(()=>{
    refreshDb();
    for(const [id,scope] of subscriptions){const socket=io?.sockets.sockets.get(id);if(!socket)remove(id);else if(!permitted(socket,scope))revoke(socket,scope);}
  },1000);sweep.unref?.();
  return {changed,close(){clearInterval(sweep);io?.off("connection",onConnection);subscriptions.clear();byCommunity.clear();}};
}
module.exports={createCommunityRealtime,EVENT};
