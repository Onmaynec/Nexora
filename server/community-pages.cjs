"use strict";
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function parsePage(query,scope,filter,fail,validId){
  const limit=query.limit==null?50:Number(query.limit);
  if(!Number.isSafeInteger(limit)||limit<1||limit>100 || Array.isArray(query.limit))fail("VALIDATION_FAILED");
  let cursor=null;
  if(query.cursor!=null&&query.cursor!==""){
    if(typeof query.cursor!=="string"||query.cursor.length>1024||!/^[A-Za-z0-9_-]+$/.test(query.cursor))fail("VALIDATION_FAILED");
    try{cursor=JSON.parse(Buffer.from(query.cursor,"base64url").toString("utf8"));}catch{fail("VALIDATION_FAILED");}
    if(!cursor||cursor.scope!==scope||cursor.filter!==filter||typeof cursor.createdAt!=="string"||!ISO.test(cursor.createdAt)||!Number.isFinite(Date.parse(cursor.createdAt))||new Date(cursor.createdAt).toISOString()!==cursor.createdAt)fail("VALIDATION_FAILED");
    validId(cursor.id);
  }
  return {limit,cursor,clause:cursor?" AND (created_at,id)<(?,?)":"",args:cursor?[cursor.createdAt,cursor.id,limit+1]:[limit+1],
    finish(rows){const page=rows.slice(0,limit),last=page.at(-1);return {page,nextCursor:rows.length>limit?Buffer.from(JSON.stringify({scope,filter,createdAt:last.createdAt,id:last.id})).toString("base64url"):null};}};
}
module.exports={parsePage};
