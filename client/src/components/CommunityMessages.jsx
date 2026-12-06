import { useEffect, useRef, useState } from "react";
import { api, post, remove } from "../api";
import { getSocket } from "../socket";

const sortMessages = (items) => items.sort(
  (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
);

function mergeMessages(previous, incoming) {
  const byId = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) {
    // An older HTTP page cannot resurrect an already observed tombstone.
    if(byId.get(item.id)?.deletedAt && !item.deletedAt)continue;
    byId.set(item.id, item);
  }
  return sortMessages([...byId.values()]);
}

export default function CommunityMessages({ community, channel }) {
  const [messages, setMessages] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [olderLoading, setOlderLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [accessRevoked, setAccessRevoked] = useState(false);
  const nonceRef = useRef(null), deletedRef=useRef(new Set());
  const epoch=useRef(0), cursor=useRef(null), refreshRef=useRef(()=>{}), mounted=useRef(false);
  const socket=getSocket();
  const path = "/api/v3/communities/" + encodeURIComponent(community.id)
    + "/channels/" + encodeURIComponent(channel.id) + "/messages";
  const allowedToPost = !accessRevoked && (channel.kind !== "announcement" || community.permissions.includes("channel.announce"));
  const moderator = community.permissions.includes("members.moderate");
  function clearAccess(revoked=true) {
    epoch.current++;cursor.current=null;nonceRef.current=null;deletedRef.current.clear();
    setMessages([]);setNextCursor(null);setContent("");setAccessRevoked(revoked);
    setOlderLoading(false);setSending(false);setLoading(false);
  }
  function revokeIfDenied(failure) {
    if(["RESOURCE_NOT_FOUND","AUTH_REQUIRED"].includes(failure?.code)){
      clearAccess();return true;
    }
    return false;
  }

  useEffect(()=>{
    mounted.current=true;
    let active=true,inFlight=false,pending=false;
    const valid=gen=>active&&epoch.current===gen;
    async function refresh(reset=false){
      if(reset){clearAccess(false);setLoading(true);}
      if(inFlight){pending=true;return;}
      inFlight=true;
      const gen=epoch.current;
      try{
        if(cursor.current==null){
          const result=await api(path+"?limit=50");
          if(!valid(gen))return;
          setMessages(sortMessages([...(result.messages||[])]));
          setNextCursor(result.nextCursor||null);
          cursor.current=result.changeCursor??0;
        }else{
          let count=0;
          while(valid(gen)){
            const result=await api(path+"/changes?after="+cursor.current);
            if(!valid(gen))return;
            if(result.reset){
              clearAccess(false);setLoading(true);pending=true;return;
            }
            const changes=result.changes||[];
            for(const change of changes)if(!change.message||change.message.deletedAt)deletedRef.current.add(change.id);
            setMessages(old=>{
              let current=old;
              for(const change of changes){
                if(change.message)current=mergeMessages(current,[change.message]);
                else current=current.map(m=>m.id===change.id?{...m,body:"",deletedAt:m.deletedAt||new Date().toISOString()}:m);
              }
              return current;
            });
            cursor.current=result.changeCursor;
            if(!result.hasMore)break;
            if(++count>=10){pending=true;break;}
          }
        }
        if(valid(gen)){setAccessRevoked(false);setError("");}
      }catch(failure){
        if(valid(gen)){revokeIfDenied(failure);setError(failure?.message||"Не удалось получить сообщения.");}
      }finally{
        if(valid(gen))setLoading(false);
        inFlight=false;
        if(active&&pending){pending=false;refresh();}
      }
    }
    refreshRef.current=refresh;
    const event=payload=>{
      if(payload.communityId!==community.id||payload.channelId!==channel.id)return;
      if(payload.type==="revoked"){clearAccess();setLoading(false);return;}
      if(payload.type==="messages"||payload.type==="policy")refresh();
    };
    const connect=()=>refresh(true);
    const disconnect=()=>{clearAccess(false);setLoading(false);};
    socket.on("communities:change",event);socket.on("connect",connect);socket.on("disconnect",disconnect);
    refresh(true);
    // Fallback reconciles all retained changes, not merely the newest page.
    const poll=window.setInterval(()=>{if(!document.hidden)refresh();},15000);
    const visible=()=>{if(!document.hidden)refresh();};
    document.addEventListener("visibilitychange",visible);
    return()=>{active=false;mounted.current=false;epoch.current++;window.clearInterval(poll);document.removeEventListener("visibilitychange",visible);socket.off("communities:change",event);socket.off("connect",connect);socket.off("disconnect",disconnect);};
  },[path,socket,community.id,channel.id]);

  function maskDeleted(item){return deletedRef.current.has(item.id)&&!item.deletedAt?{...item,body:"",deletedAt:new Date().toISOString()}:item;}

  async function loadOlder() {
    if (!nextCursor || olderLoading || accessRevoked) return;
    const gen=epoch.current;
    setOlderLoading(true);
    try {
      const result = await api(path + "?limit=50&before=" + encodeURIComponent(nextCursor));
      if(!mounted.current||epoch.current!==gen)return;
      const items=(result.messages||[]).map(maskDeleted);
      setMessages((old) => mergeMessages(old, items));
      setNextCursor(result.nextCursor || null);
      refreshRef.current();
    } catch (failure) { if(mounted.current&&epoch.current===gen){revokeIfDenied(failure);setError(failure?.message || "Не удалось загрузить историю.");} }
    finally { if(mounted.current&&epoch.current===gen)setOlderLoading(false); }
  }

  async function send(event) {
    event.preventDefault();
    const body = content.trim();
    if (!allowedToPost || !body || sending) return;
    const gen=epoch.current;
    const clientNonce = nonceRef.current?.body === body
      ? nonceRef.current.clientNonce : crypto.randomUUID();
    nonceRef.current = { body, clientNonce };
    setSending(true);
    setError("");
    try {
      const result = await post(path, { body, clientNonce });
      if(!mounted.current||epoch.current!==gen)return;
      const item=maskDeleted(result.message);
      setMessages((old) => mergeMessages(old, [item]));
      setContent("");
      nonceRef.current = null;
      refreshRef.current();
    } catch (failure) { if(mounted.current&&epoch.current===gen){revokeIfDenied(failure);setError(failure?.message || "Сообщение не отправлено.");} }
    finally { if(mounted.current&&epoch.current===gen)setSending(false); }
  }

  async function erase(messageId) {
    const gen=epoch.current;
    setError("");
    try {
      await remove(path + "/" + encodeURIComponent(messageId));
      if(!mounted.current||epoch.current!==gen)return;
      deletedRef.current.add(messageId);
      setMessages((old) => old.map((item) => item.id === messageId
        ? { ...item, body: "", deletedAt: new Date().toISOString() } : item));
      refreshRef.current();
    } catch (failure) { if(mounted.current&&epoch.current===gen){revokeIfDenied(failure);setError(failure?.message || "Не удалось удалить сообщение.");} }
  }

  return <section className="communities-messages" aria-label={"Переписка: " + channel.name}>
    <header className="communities-messages-head">
      <div><h3># {channel.name}</h3><small>{channel.kind === "announcement" ? "Объявления" : "Текстовый канал"}</small></div>
      <span>Синхронизация в реальном времени</span>
    </header>
    {error && <p role="alert" className="communities-error">{error}</p>}
    {loading && <p role="status">Загружаем переписку…</p>}
    {accessRevoked && <p role="status" className="communities-readonly">Доступ к каналу больше не предоставляется.</p>}
    {nextCursor && <button type="button" className="communities-load-history" onClick={loadOlder} disabled={olderLoading}>
      {olderLoading ? "Загрузка…" : "Показать ранние сообщения"}
    </button>}
    <div className="communities-messages-list" role="log" aria-live="off">
      {!accessRevoked && !messages.length && !loading && <p className="communities-empty">Сообщений пока нет.</p>}
      {messages.map((message) => <article className="communities-message" key={message.id}>
        <div className="communities-message-meta">
          <strong>{message.mine ? "Вы" : "Участник " + message.authorId.slice(0, 8)}</strong>
          <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString("ru-RU")}</time>
          {!message.deletedAt && (message.mine || moderator)
            && <button type="button" onClick={() => erase(message.id)} aria-label="Удалить сообщение">Удалить</button>}
        </div>
        {message.deletedAt ? <em>Сообщение удалено</em> : <p>{message.body}</p>}
      </article>)}
    </div>
    {allowedToPost ? <form className="communities-send-message" onSubmit={send}>
      <label htmlFor="communities-message-input">Сообщение</label>
      <textarea id="communities-message-input" rows={2} maxLength={4000} placeholder="Написать сообщение…"
        value={content} onChange={(event) => { setContent(event.target.value); nonceRef.current = null; }}/>
      <button type="submit" disabled={sending || !content.trim()}>{sending ? "Отправка…" : "Отправить"}</button>
    </form> : !accessRevoked && <p className="communities-readonly">Публиковать объявления могут только уполномоченные участники.</p>}
  </section>;
}
