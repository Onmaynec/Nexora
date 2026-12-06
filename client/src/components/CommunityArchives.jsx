import {useEffect,useRef,useState} from "react";
import {api,post} from "../api";
export default function CommunityArchives({community,showToast,onRefresh}){
  const root="/api/v3/communities/"+encodeURIComponent(community.id);
  const [items,setItems]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const generation=useRef(0);
  async function load(){
    const gen=++generation.current;setBusy(true);setError("");
    try{const data=await api(root+"/archives");if(generation.current===gen)setItems(data.channels||[]);}
    catch(e){if(generation.current===gen){setItems([]);setError(e.message);}}
    finally{if(generation.current===gen)setBusy(false);}
  }
  useEffect(()=>{load();return()=>{generation.current++;};},[root,community.revision,community.permissions.join(",")]);
  async function restore(item){
    if(busy)return;setBusy(true);setError("");
    try{await post(root+"/archives/"+encodeURIComponent(item.id)+"/restore",{});await onRefresh();showToast?.("Канал восстановлен");await load();}
    catch(e){setError(e.message);setBusy(false);}
  }
  async function purge(item){
    if(busy||!window.confirm("Безвозвратно удалить канал и его историю?"))return;
    setBusy(true);setError("");
    try{await api(root+"/archives/"+encodeURIComponent(item.id),{method:"DELETE",body:JSON.stringify({confirm:item.id})});showToast?.("Канал окончательно удалён");await load();}
    catch(e){setError(e.message);setBusy(false);}
  }
  return <section className="communities-manage"><h3>Архив каналов</h3>
    <p>Архив можно восстановить в течение 30 дней. Окончательное удаление доступно владельцу только после этого срока.</p>
    {error&&<p role="alert" className="communities-error">{error}</p>}
    <button type="button" onClick={load} disabled={busy}>Обновить архив</button>
    {!items.length&&!busy&&<p>Архив пуст.</p>}
    {items.map(item=><div className="communities-report" key={item.id}><div><strong>{item.name}</strong><small>Восстановление до {new Date(item.restoreUntil).toLocaleString("ru-RU")}</small></div>
      {Date.parse(item.restoreUntil)>Date.now()?<button type="button" disabled={busy} onClick={()=>restore(item)}>Восстановить</button>:community.viewerRole==="owner"&&<button type="button" disabled={busy} onClick={()=>purge(item)}>Удалить навсегда</button>}
    </div>)}
  </section>;
}
