"use strict";
const {findUser}=require("./model.cjs");
const {VERSION,getVersion}=require("./community-schema.cjs");
const EVENT="communities:change";
function createCommunityRealtime({io,store,db,access,permissions,validId}){
  const subscriptions=new Map();
  let activeDb=store.db;
  function session(socket){
    if(store.restoring||store.db!==activeDb||!store.db||getVersion(store.db)!==VERSION)return null;
    const id=socket.data.user?.id, sessionId=socket.data.sessionId;
    return store.read(state=>{
      const user=findUser(state,id);
      return user&&!user.mustChangePassword&&state.sessions.some(s=>s.id===sessionId&&s.userId===id&&Date.parse(s.expiresAt)>Date.now())?id:null;
    });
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
    subscriptions.delete(socket.id);
    // Only the identifiers already supplied by this socket; no message or metadata.
    socket.emit(EVENT,{type:"revoked",communityId:scope.communityId,channelId:scope.channelId});
  }
  function refreshDb(){
    if(activeDb!==store.db||store.restoring){
      for(const [id,scope] of subscriptions){const socket=io?.sockets.sockets.get(id);if(socket)revoke(socket,scope);}
      subscriptions.clear();activeDb=store.db;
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
      subscriptions.delete(socket.id);
      try{
        const scope={communityId:validId(payload?.communityId),channelId:payload?.channelId==null?null:validId(payload.channelId)};
        if(!permitted(socket,scope))return ack({ok:false,code:"RESOURCE_NOT_FOUND"});
        subscriptions.set(socket.id,scope);
        ack({ok:true});
      }catch{ack({ok:false,code:"VALIDATION_FAILED"});}
    });
    socket.on("communities:unsubscribe",payload=>{
      const scope=subscriptions.get(socket.id);
      if(scope&&scope.communityId===payload?.communityId&&scope.channelId===(payload?.channelId??null))subscriptions.delete(socket.id);
    });
    socket.once("disconnect",()=>subscriptions.delete(socket.id));
  }
  io?.on("connection",onConnection);
  // Admission is per active socket, not per 10,000-member table; never use a broad room.
  function changed(communityId,channelId=null){
    refreshDb();
    for(const [socketId,scope] of subscriptions){
      if(scope.communityId!==communityId)continue;
      if(channelId&&scope.channelId!==channelId)continue;
      const socket=io?.sockets.sockets.get(socketId);
      if(!socket){subscriptions.delete(socketId);continue;}
      if(!permitted(socket,scope)){revoke(socket,scope);continue;}
      socket.emit(EVENT,{type:channelId?"messages":"policy",communityId,channelId:scope.channelId});
    }
  }
  const sweep=setInterval(()=>{
    refreshDb();
    for(const [id,scope] of subscriptions){const socket=io?.sockets.sockets.get(id);if(!socket)subscriptions.delete(id);else if(!permitted(socket,scope))revoke(socket,scope);}
  },1000);sweep.unref?.();
  return {changed,close(){clearInterval(sweep);io?.off("connection",onConnection);subscriptions.clear();}};
}
module.exports={createCommunityRealtime,EVENT};
