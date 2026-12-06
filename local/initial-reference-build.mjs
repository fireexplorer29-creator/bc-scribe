// Compile only local, owner-maintained channel and listening-link references.
// No network access; refuse malformed or conflicting rows.
function csv(text){
  const rows=[];let row=[],field="",quoted=false,closed=false;
  const cell=()=>{row.push(field);field="";closed=false;};
  const line=()=>{cell();if(row.some(Boolean))rows.push(row);row=[];};
  text=String(text).replace(/^\uFEFF/,"").replace(/\r\n/g,"\n");
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
    if(c===","){cell();continue;}
    if(c==="\n"){line();continue;}
    if(closed)throw Error("unexpected CSV character");
    if(c==='"'){if(field)throw Error("invalid CSV quote");quoted=true;}else field+=c;
  }
  if(quoted)throw Error("unclosed CSV quote");
  if(field||row.length||closed)line();
  const header=rows.shift()||[];
  if(new Set(header).size!==header.length)throw Error("duplicate CSV header");
  return {header,rows:rows.map(r=>{if(r.length!==header.length)throw Error("CSV column mismatch");return Object.fromEntries(header.map((k,i)=>[k,r[i].trim()]));})};
}
const id=s=>/^[1-9]\d*$/.test(s||"")&&Number.isSafeInteger(Number(s));
export function compileInitialReferences(channelText,linkText){
  const ch=csv(channelText),links=csv(linkText);
  for(const [table,required] of [[ch,["system","label","role","can_start","default_place","system_ref","talkgroup_ref"]],[links,["feed_id","feed_name","url","system_ref","talkgroup_ref","enabled","feed_scope"]]])if(required.some(k=>!table.header.includes(k)))throw Error("missing required reference column");
  const channels={},feeds={};
  for(const r of ch.rows){
    if(!id(r.system_ref)||!id(r.talkgroup_ref)||!r.system||!r.label||!/^(YES|NO)(?:$|\s)/i.test(r.can_start))throw Error("invalid channel reference");
    const key=r.system_ref+"/"+r.talkgroup_ref;
    if(Object.hasOwn(channels,key))throw Error("duplicate channel reference");
    channels[key]={system:r.system,label:r.label,role:r.role,canStart:/^YES(?:$|\s)/i.test(r.can_start),defaultPlace:r.default_place};
  }
  for(const r of links.rows){
    if(!/^(true|false)$/i.test(r.enabled))throw Error("invalid feed enabled flag");
    if(r.enabled.toLowerCase()!=="true")continue;
    if(!id(r.system_ref)||!id(r.talkgroup_ref)||!r.feed_id||!r.feed_name||!["city","regional"].includes(r.feed_scope))throw Error("invalid listening reference");
    const url=new URL(r.url);
    if(url.origin!=="https://radio.bc-scanner.org"||url.username||url.password||url.search||url.hash||!/^\/l\/[a-zA-Z0-9_-]+$/.test(url.pathname))throw Error("unapproved listening URL");
    const key=r.system_ref+"/"+r.talkgroup_ref;
    const list=feeds[key]??=[];
    const feed={id:r.feed_id,name:r.feed_name,url:url.href,scope:r.feed_scope};
    const previous=list.find(x=>x.id===feed.id);
    if(previous&&JSON.stringify(previous)!==JSON.stringify(feed))throw Error("conflicting listening reference");
    if(!previous)list.push(feed);
  }
  return {channels,feeds};
}
