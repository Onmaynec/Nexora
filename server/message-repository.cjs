"use strict";

const { createEvent, retentionLimit } = require("./events.cjs");

// All writes go through the store queue. SQL is committed before the existing
// in-memory compatibility projection is updated; no await occurs in between.
const VISIBILITY = "(?=1 OR COALESCE(json_extract(data,'$.pendingApproval'),0)=0 OR sender_id=?)";
const INSERT_MESSAGE = `INSERT INTO messages
  (id,conversation_id,sender_id,client_id,type,text,created_at,data) VALUES (?,?,?,?,?,?,?,?)`;
const INSERT_NOTIFICATION = `INSERT INTO notification_events
  (id,user_id,type,created_at,read_at,data) VALUES (?,?,?,?,?,?)`;
const INSERT_EVENT = `INSERT INTO v3_entities
  (collection,id,scope_id,created_at,data) VALUES ('events',?,?,?,?)`;

function decode(row) { return row ? JSON.parse(row.data) : null; }
function visibilityParams(conversationId, viewerId, canReview) { return [conversationId, canReview ? 1 : 0, viewerId]; }
function writeMeta(db, meta) {
  db.prepare("INSERT INTO meta(key,value) VALUES ('state_meta',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(meta));
}
function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try { const result = work(); db.exec("COMMIT"); return result; }
  catch (error) { try { db.exec("ROLLBACK"); } catch {} throw error; }
}

class MessageRepository {
  constructor(store) { this.store = store; }
  get db() { return this.store.db; }

  findById(id) {
    return id ? decode(this.db.prepare("SELECT data FROM messages WHERE id=?").get(id)) : null;
  }

  findByClientId(senderId, clientId) {
    return clientId ? decode(this.db.prepare("SELECT data FROM messages WHERE sender_id=? AND client_id=?").get(senderId, clientId)) : null;
  }

  latestBySender(conversationId, senderId) {
    return decode(this.db.prepare(`SELECT data FROM messages WHERE conversation_id=? AND sender_id=?
      AND type!='system' AND json_extract(data,'$.deletedAt') IS NULL
      ORDER BY created_at DESC,id DESC LIMIT 1`).get(conversationId,senderId));
  }

  readPage(conversationId, { viewerId, canReview, before, beforeId, limit }) {
    const params = visibilityParams(conversationId, viewerId, canReview);
    let cursor = "";
    if (Number.isFinite(before)) {
      const timestamp = new Date(before).toISOString();
      cursor = beforeId == null ? " AND created_at < ?" : " AND (created_at,id) < (?,?)";
      params.push(timestamp);
      if (beforeId != null) params.push(beforeId);
    }
    const rows = this.db.prepare(`SELECT data FROM messages WHERE conversation_id=? AND ${VISIBILITY}
      ${cursor} ORDER BY created_at DESC,id DESC LIMIT ?`).all(...params, limit+1);
    return { messages: rows.slice(0,limit).reverse().map(decode), hasMore: rows.length>limit };
  }

  readAround(conversationId, { viewerId, canReview, anchorId, limit }) {
    const params = visibilityParams(conversationId,viewerId,canReview);
    const anchor = this.db.prepare(`SELECT id,created_at FROM messages WHERE conversation_id=? AND ${VISIBILITY} AND id=?`).get(...params,anchorId);
    if (!anchor) return null;
    const half = Math.floor(limit/2);
    const left = this.db.prepare(`SELECT data FROM messages WHERE conversation_id=? AND ${VISIBILITY}
      AND (created_at,id)<(?,?) ORDER BY created_at DESC,id DESC LIMIT ?`).all(...params,anchor.created_at,anchor.id,half+1);
    const before = left.slice(0,half).reverse().map(decode);
    const remaining = limit-before.length;
    const right = this.db.prepare(`SELECT data FROM messages WHERE conversation_id=? AND ${VISIBILITY}
      AND (created_at,id)>=(?,?) ORDER BY created_at,id LIMIT ?`).all(...params,anchor.created_at,anchor.id,remaining+1);
    return { messages:[...before,...right.slice(0,remaining).map(decode)],hasMore:left.length>half,hasMoreAfter:right.length>remaining };
  }

  // This method is deliberately read-only and scoped to a conversation that
  // the caller has already authorized. Only selected rows are materialized.
  summary(conversationId,{viewerId,canReview,readAt}) {
    const params=visibilityParams(conversationId,viewerId,canReview);
    const lastMessage=decode(this.db.prepare(`SELECT data FROM messages WHERE conversation_id=? AND ${VISIBILITY}
      ORDER BY created_at DESC,id DESC LIMIT 1`).get(...params));
    const unreadFilter=`conversation_id=? AND ${VISIBILITY} AND sender_id!=? AND json_extract(data,'$.deletedAt') IS NULL${readAt?" AND created_at>?":""}`;
    const unreadParams=[...params,viewerId,...(readAt?[readAt]:[])];
    const unreadCount=Number(this.db.prepare(`SELECT count(*) AS count FROM messages WHERE ${unreadFilter}`).get(...unreadParams).count);
    const firstUnreadMessageId=this.db.prepare(`SELECT id FROM messages WHERE ${unreadFilter} ORDER BY created_at,id LIMIT 1`).get(...unreadParams)?.id??null;
    const pinned=this.db.prepare(`SELECT data FROM messages WHERE conversation_id=? AND ${VISIBILITY}
      AND json_extract(data,'$.pinnedAt') IS NOT NULL AND json_extract(data,'$.deletedAt') IS NULL
      ORDER BY json_extract(data,'$.pinnedAt') DESC,id`).all(...params).map(decode);
    return {lastMessage,unreadCount,firstUnreadMessageId,pinned};
  }

  search({query,conversationIds,senderId,type,before,after,fileIds=[],limit=80}) {
    if(!conversationIds.length || Number.isNaN(before) || Number.isNaN(after)) return [];
    const tokens=String(query||"").normalize("NFKC").match(/[\p{L}\p{N}_-]+/gu)?.slice(0,12)??[];
    const expression=tokens.map(token=>`"${token.replace(/"/g,'""')}"*`).join(" AND ");
    const found=new Map();
    const placeholders=(values)=>values.map(()=>"?").join(",");
    for(let offset=0;offset<conversationIds.length;offset+=200){
      const ids=conversationIds.slice(offset,offset+200);
      const params=[...ids];
      let filter=`m.conversation_id IN (${placeholders(ids)})
        AND json_extract(m.data,'$.deletedAt') IS NULL AND COALESCE(json_extract(m.data,'$.pendingApproval'),0)=0`;
      if(senderId){filter+=" AND m.sender_id=?";params.push(senderId);}
      if(type==="media")filter+=" AND m.type IN ('image','file','voice','media')";
      else if(type){filter+=" AND m.type=?";params.push(type);}
      if(Number.isFinite(before)){filter+=" AND m.created_at<?";params.push(new Date(before).toISOString());}
      if(Number.isFinite(after)){filter+=" AND m.created_at>?";params.push(new Date(after).toISOString());}
      const tail=" ORDER BY m.created_at DESC,m.id DESC LIMIT ?";
      const collect=rows=>{for(const row of rows){const message=decode(row);found.set(message.id,message);}};
      if(expression) collect(this.db.prepare(`SELECT m.data FROM messages_fts JOIN messages m ON m.id=messages_fts.message_id
        WHERE messages_fts MATCH ? AND ${filter}${tail}`).all(expression,...params,limit));
      for(let fileOffset=0;fileOffset<fileIds.length;fileOffset+=200){
        const files=fileIds.slice(fileOffset,fileOffset+200);
        collect(this.db.prepare(`SELECT m.data FROM messages m WHERE json_extract(m.data,'$.fileId') IN (${placeholders(files)}) AND ${filter}${tail}`).all(...files,...params,limit));
      }
    }
    return [...found.values()].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||(a.id>b.id?-1:a.id<b.id?1:0)).slice(0,limit);
  }

  // The synchronous planner must not modify the live state. It returns new
  // records only. Duplicate sends return a result without any writes/events.
  append(plan) {
    const store=this.store;
    return store.runSerialized(() => {
      const state=store.state;
      const proposal=plan(state,this);
      if (proposal.duplicate) return structuredClone(proposal.result);
      const message=structuredClone(proposal.message);
      const notifications=structuredClone(proposal.notifications??[]);
      const event=createEvent(Number(state.meta.lastEventSequence||0)+1,proposal.event);
      const overflow=Math.max(0,state.events.length+1-retentionLimit(state));
      const expired=state.events.slice(0,overflow);
      const meta={...state.meta,lastEventSequence:event.sequence,firstRetainedEventSequence:state.events[overflow]?.sequence??event.sequence};
      const result=structuredClone({...proposal.result,message,event});
      transaction(this.db,()=>{
        this.db.prepare(INSERT_MESSAGE).run(message.id,message.conversationId,message.senderId,message.clientId??null,message.type,message.text??"",message.createdAt,JSON.stringify(message));
        const addNotification=this.db.prepare(INSERT_NOTIFICATION);
        for(const row of notifications) addNotification.run(row.id,row.userId,row.type,row.createdAt,row.readAt??null,JSON.stringify(row));
        this.db.prepare(INSERT_EVENT).run(event.id,event.roomId??event.conversationId??null,event.createdAt,JSON.stringify(event));
        const remove=this.db.prepare("DELETE FROM v3_entities WHERE collection='events' AND id=?");
        for(const row of expired) remove.run(row.id);
        writeMeta(this.db,meta);
      });
      // Existing code consumes a live read projection. Do not copy the history
      // or modify an already published message record on an append.
      store.recordMessageAppend(message);
      state.events.splice(0,overflow);
      state.events.push(event);
      for(const row of notifications) state.notificationEvents.push(row);
      state.meta=meta;
      store.emit("changed");
      return result;
    });
  }
}

module.exports={MessageRepository,transaction,writeMeta};
