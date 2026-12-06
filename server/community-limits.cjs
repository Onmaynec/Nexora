"use strict";
const JOIN_LIMIT = 30;
const REQUEST_LIMIT = 60;
const REPORT_LIMIT = 5;
function consume(db,scope,kind,max,windowMs,fail,now=Date.now()) {
  const window=Math.floor(now/windowMs);
  const old=db.prepare("SELECT window,hits FROM community_rate_buckets WHERE scope=? AND kind=?").get(scope,kind);
  if(old?.window===window && old.hits>=max) fail("RATE_LIMITED",429);
  db.prepare("INSERT INTO community_rate_buckets(scope,kind,window,hits) VALUES (?,?,?,1) ON CONFLICT(scope,kind) DO UPDATE SET window=excluded.window,hits=CASE WHEN community_rate_buckets.window=excluded.window THEN community_rate_buckets.hits+1 ELSE 1 END").run(scope,kind,window);
}
function beforeJoin(db,id,fail){consume(db,id,"join",JOIN_LIMIT,60000,fail);}
function beforeRequest(db,id,fail){consume(db,id,"request",REQUEST_LIMIT,60000,fail);}
function beforeReport(db,id,userId,fail){consume(db,id+":"+userId,"report",REPORT_LIMIT,600000,fail);}
module.exports={beforeJoin,beforeRequest,beforeReport,JOIN_LIMIT,REQUEST_LIMIT,REPORT_LIMIT,consume};
