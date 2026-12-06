import { useEffect, useRef, useState } from "react";
import { api, patch } from "../api";

const STATUS = {open:"Открытые",resolved:"Закрытые",rejected:"Отклонённые",all:"Все"};
const append = (old, incoming) => [...new Map([...old,...incoming].map(x=>[x.id,x])).values()];

export default function CommunityModeration({ communityId, showToast }) {
  const root="/api/v3/communities/"+encodeURIComponent(communityId);
  const [filter,setFilter]=useState("open");
  const [reports,setReports]=useState([]),[audit,setAudit]=useState([]);
  const [reportCursor,setReportCursor]=useState(null),[auditCursor,setAuditCursor]=useState(null);
  const [reportBusy,setReportBusy]=useState(false),[auditBusy,setAuditBusy]=useState(false);
  const [error,setError]=useState("");
  const reportGeneration=useRef(0),auditGeneration=useRef(0);
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;reportGeneration.current++;auditGeneration.current++;};},[]);
  const denied=e=>["RESOURCE_NOT_FOUND","FORBIDDEN","AUTH_REQUIRED"].includes(e?.code);
  async function loadReports(cursor=null,state=filter){
    const gen=++reportGeneration.current;
    setReportBusy(true);setError("");
    if(!cursor){setReports([]);setReportCursor(null);}
    try{
      const data=await api(root+"/reports?limit=50&state="+state+(cursor?"&cursor="+encodeURIComponent(cursor):""));
      if(gen!==reportGeneration.current||!mounted.current)return;
      setReports(old=>cursor?append(old,data.reports||[]):data.reports||[]);setReportCursor(data.nextCursor||null);
    }catch(e){if(gen===reportGeneration.current&&mounted.current){if(denied(e)){setReports([]);setReportCursor(null);}setError(e.message);}}
    finally{if(gen===reportGeneration.current&&mounted.current)setReportBusy(false);}
  }
  async function loadAudit(cursor=null){
    const gen=++auditGeneration.current;
    setAuditBusy(true);setError("");
    if(!cursor){setAudit([]);setAuditCursor(null);}
    try{
      const data=await api(root+"/audit?limit=50"+(cursor?"&cursor="+encodeURIComponent(cursor):""));
      if(gen!==auditGeneration.current||!mounted.current)return;
      setAudit(old=>cursor?append(old,data.entries||[]):data.entries||[]);setAuditCursor(data.nextCursor||null);
    }catch(e){if(gen===auditGeneration.current&&mounted.current){if(denied(e)){setAudit([]);setAuditCursor(null);}setError(e.message);}}
    finally{if(gen===auditGeneration.current&&mounted.current)setAuditBusy(false);}
  }
  useEffect(()=>{loadReports(null,filter);return()=>{reportGeneration.current++;};},[root,filter]);
  useEffect(()=>{loadAudit();return()=>{auditGeneration.current++;};},[root]);
  async function resolve(id,state){
    if(reportBusy)return;
    const gen=reportGeneration.current;
    setReportBusy(true);
    try{
      await patch(root+"/reports/"+encodeURIComponent(id),{state});
      if(mounted.current&&gen===reportGeneration.current){showToast?.("Жалоба обработана");await Promise.all([loadReports(),loadAudit()]);}
    }catch(e){if(mounted.current&&gen===reportGeneration.current){if(denied(e)){setReports([]);setAudit([]);setReportCursor(null);setAuditCursor(null);}setError(e.message);setReportBusy(false);}}
  }
  return <section className="communities-manage">
    {error&&<p role="alert" className="communities-error">{error}</p>}
    <h3>Жалобы</h3>
    <div className="communities-horizontal">
      <label>Статус<select value={filter} onChange={e=>setFilter(e.target.value)}>{Object.entries(STATUS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <button type="button" disabled={reportBusy} onClick={()=>loadReports()}>Обновить</button>
    </div>
    {reports.map(item=><div className="communities-report" key={item.id}>
      <div><strong>{item.reason}</strong><small>На участника: {item.targetId} · {STATUS[item.state]} · {new Date(item.createdAt).toLocaleString("ru-RU")}</small></div>
      {item.state==="open"&&<><button type="button" disabled={reportBusy} onClick={()=>resolve(item.id,"resolved")}>Закрыть</button>
        <button type="button" disabled={reportBusy} onClick={()=>resolve(item.id,"rejected")}>Отклонить</button></>}
    </div>)}
    {reportBusy&&<p role="status">Загружаем жалобы…</p>}
    {!reports.length&&!reportBusy&&<p>Жалоб с таким статусом нет.</p>}
    {reportCursor&&<button type="button" disabled={reportBusy} onClick={()=>loadReports(reportCursor)}>Показать ещё жалобы</button>}
    <h3>Журнал действий</h3>
    <button type="button" disabled={auditBusy} onClick={()=>loadAudit()}>Обновить журнал</button>
    {audit.map(item=><p className="communities-audit" key={item.id}>{item.action} · {new Date(item.createdAt).toLocaleString("ru-RU")} · {item.actorId}{item.targetId?" → "+item.targetId:""}</p>)}
    {auditBusy&&<p role="status">Загружаем журнал…</p>}
    {!audit.length&&!auditBusy&&<p>Нет доступных событий.</p>}
    {auditCursor&&<button type="button" disabled={auditBusy} onClick={()=>loadAudit(auditCursor)}>Показать ещё действия</button>}
  </section>;
}
