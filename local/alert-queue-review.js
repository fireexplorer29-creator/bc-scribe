// Read-only queue. Refresh on demand; no new background polling.
async function showAlerts() {
  setHeader("Alerts", false, true);
  const filter = state.alertFilter || "all", before = state.alertBefore || null;
  const r = await api("alert-queue?status="+encodeURIComponent(filter)+(before ? "&before="+encodeURIComponent(before) : ""));
  if (state.tab !== "alerts" || location.hash || filter !== (state.alertFilter || "all") || before !== (state.alertBefore || null)) return;
  const c = r.counts;
  const stat = (label, n) => '<div class="box" style="gap:3px"><span class="small">'+esc(label)+'</span><strong style="font-size:25px">'+esc(n)+'</strong></div>';
  const status = a => a.status==="new" ? "Waiting" : a.status==="claimed" ? (a.reclaimable ? "Claim expired · eligible again" : "Claimed") : a.status==="done" ? "Processed" : a.status;
  const cards = r.alerts.map(a=>'<div class="box"><div class="row"><b>Alert #'+esc(a.id)+'</b><span style="text-align:right" class="small">'+esc(status(a))+'</span></div>'+
    '<div class="small">Saved '+esc(a.saved)+(a.urgent ? " · Priority flag" : "")+'</div>'+
    (a.status==="claimed" && a.claimed ? '<div class="small">Claimed '+esc(a.claimed)+'</div>' : "")+
    (a.processed ? '<div class="small">Processed '+esc(a.processed)+'</div>' : "")+
    (a.outcome ? '<div><b>Outcome:</b> '+esc(a.outcome)+'</div>' : "")+
    '<div class="log" style="overflow-wrap:anywhere">'+esc(a.body)+(a.truncated ? "\n[Display truncated]" : "")+'</div></div>').join("");
  $("#main").innerHTML = '<div class="row">'+stat("Waiting",c.waiting)+stat("Claimed",c.claimed)+stat("Processed",c.processed)+'</div>'+
    '<div class="box small"><b>'+esc(c.waiting+c.claimed)+' unprocessed of '+esc(c.total)+' retained alerts</b>'+
    '<div>Expired claims eligible again: '+esc(c.stale_claims)+'</div>'+
    '<div>Latest saved alert: '+esc(r.latest_saved || "None")+'</div>'+
    '<div>Oldest pending: '+esc(r.oldest_pending || "None")+'</div>'+
    '<div>Last saved run log: '+esc(r.last_runlog || "None")+'</div>'+
    '<div>Cloudflare dispatch: '+(r.dispatch_enabled ? "Enabled" : "Disabled")+' · Automatic publishing: '+(r.auto_post ? "On" : "Off")+'</div>'+
    '<div>GitHub processing and budget status: <a href="https://github.com/fireexplorer29-creator/bc-scribe/actions/workflows/tlr-scribe.yml" target="_blank" rel="noopener noreferrer">Check workflow</a></div>'+
    '<div>Retention: '+esc(r.retention_days)+' days from receipt, including unprocessed alerts. Counts are retained records, not lifetime totals.</div>'+
    '<div>Checked '+esc(r.checked_at)+' · Refresh manually. Private transcripts; read-only.</div></div>'+
    '<div class="row"><select id="bcAlertFilter" aria-label="Alert status">'+[["all","All alerts"],["new","Waiting"],["claimed","Claimed"],["done","Processed"]].map(([v,t])=>'<option value="'+v+'"'+(filter===v?" selected":"")+'>'+t+'</option>').join("")+'</select>'+
    '<button class="btn" id="bcAlertLatest">Latest / refresh</button></div>'+
    (cards || '<div class="empty">No alerts in this view.</div>')+
    (r.next_before ? '<button class="btn" id="bcAlertOlder">Older alerts</button>' : "");
  $("#bcAlertFilter").onchange = e=>{state.alertFilter=e.target.value;state.alertBefore=null;route();};
  $("#bcAlertLatest").onclick = ()=>{state.alertBefore=null;route();};
  if (r.next_before) $("#bcAlertOlder").onclick = ()=>{state.alertBefore=r.next_before;route();};
}

// Private, manual refresh. Historical reservations are not provider invoices.
async function showAiCost() {
  setHeader("AI Costs",false,true);
  const r=await api("ai-cost");
  if(state.tab!=="ai-cost"||location.hash)return;
  if(!r.available){$("#main").innerHTML='<div class="box">'+esc(r.reason||"Budget ledger unavailable")+'</div>';return;}
  const usd=n=>"$"+(n/1000000).toFixed(4);
  const stat=(label,n)=>'<div class="box" style="gap:3px"><span class="small">'+esc(label)+'</span><strong style="font-size:24px">'+esc(n)+'</strong></div>';
  const today=r.today,m=r.month_to_date;
  const used=today.settled_micros+today.reserved_micros;
  const pct=100*used/r.daily_limit_micros;
  const daily=r.days.map(x=>'<div class="box"><div class="row"><b>'+esc(x.day)+'</b><span>'+esc(usd(x.settled_micros))+'</span></div><div class="small">'+esc(x.settled_requests)+' settled of '+esc(x.requests)+' reserved requests · '+esc(usd(x.reserved_micros))+' unsettled</div></div>').join("");
  $("#main").innerHTML='<div class="row">'+stat("Today · settled estimate",usd(today.settled_micros))+stat("Month to date · settled estimate",usd(m.settled_micros))+'</div>'+
    '<div class="row">'+stat("Remaining daily budget",usd(r.remaining_micros))+stat("Today · unsettled reservations",usd(today.reserved_micros))+'</div>'+
    '<div class="box"><b>Daily budget utilization: '+esc(pct.toFixed(1))+'%</b><progress aria-label="Daily budget utilization" max="100" value="'+Math.min(100,pct)+'" style="width:100%"></progress>'+
    '<div class="small">'+esc(usd(used))+' of '+esc(usd(r.daily_limit_micros))+' accounted for today · Central time</div>'+
    '<div>Today: '+esc(today.settled_requests)+' settled of '+esc(today.requests)+' reserved requests</div>'+
    '<div>Month: '+esc(m.settled_requests)+' settled of '+esc(m.requests)+' reserved requests · '+esc(usd(m.reserved_micros))+' unsettled</div>'+
    '<div>Average per settled request this month: '+esc(m.settled_requests?usd(m.settled_micros/m.settled_requests):"Unavailable")+'</div>'+
    (r.initial_usage?'<div class="box"><b>Initial Dispatch · month to date</b><div>AI-processed alerts with settled usage: '+esc(r.initial_usage.alerts)+'</div><div>Input tokens: '+esc(r.initial_usage.input_tokens.toLocaleString())+' · Output tokens: '+esc(r.initial_usage.output_tokens.toLocaleString())+'</div><div>Average settled cost per AI-processed alert: '+esc(usd(r.initial_usage.settled_micros/r.initial_usage.alerts))+'</div></div>':'<div class="small">No attributed initial-mode usage recorded yet.</div>')+
    '<div class="small">Conservative internal ledger estimates, not provider invoices. Unsettled reservations count against the budget but may not represent billed usage. Initial-mode token totals and averages cover only settled attributed requests, including rejected candidates, not all alerts or legacy requests. Requests outside this ledger and non-AI expenses are excluded.</div>'+
    '<div class="small">Checked '+esc(r.checked_at)+' · Refresh manually.</div><button class="btn" id="bcCostRefresh">Refresh</button></div>'+
    '<h3>Daily ledger · '+esc(r.month)+'</h3>'+(daily||'<div class="empty">No recorded requests this month.</div>');
  $("#bcCostRefresh").onclick=()=>route();
}


async function showInitialReview(){
  setHeader("Initial Dispatch",false,true);
  const r=await api("initial-review");
  if(state.tab!=="initial-review"||location.hash)return;
  const date=n=>new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",dateStyle:"medium",timeStyle:"short"}).format(n);
  const entries=(items,render)=>items.map(render).join("")||'<div class="empty">No records.</div>';
  $("#main").innerHTML='<div class="box"><b>Processing mode</b><label for="bcModeSelect" class="small">Preferred processing mode</label><select id="bcModeSelect" '+(r.can_change_mode?'':'disabled')+'><option value="legacy" '+(r.preferred_mode==="legacy"?'selected':'')+'>Legacy Tracking</option><option value="initial" '+(r.preferred_mode==="initial"?'selected':'')+'>Initial Dispatch</option></select><button class="btn primary" id="bcModeSave" disabled>Save mode preference</button><div><b>Active mode: '+esc(r.mode==="initial"?"Initial Dispatch":"Legacy Tracking")+'</b></div><div>Automatic publishing: '+(r.auto_post?"On":"Off")+' · Event binding: '+(r.binding_ready?"Present":"Not configured")+'</div><div class="small">'+(r.can_change_mode?'Saved preference only until live integration is activated.':'Mode preference is read-only or locked in Cloudflare.')+' No automatic retry or scheduling. Refresh manually.</div><button class="btn" id="bcInitialRefresh">Refresh</button></div>'+
    '<div class="box"><b>Mode transition preflight</b><div class="small">'+(r.transition.local_clear?'Local queue checks clear.':'Resolve these local blockers before switching.')+'</div>'+entries(r.transition.blockers,a=>'<div>'+esc(a)+'</div>')+'<div class="small">External runner and in-flight requests must still be drained. This check does not switch engines or release queued posts.</div></div>'+
    '<div class="box"><b>Retained call states</b>'+entries(r.counts,a=>'<div>'+esc(a.state)+': '+esc(a.count)+'</div>')+'</div>'+
    '<h3>Expired transition alerts · latest 50</h3><div class="small">Private review only. These alerts missed their original dispatch deadline and cannot be automatically published here.</div>'+entries(r.expired_held_reviews||[],a=>'<div class="box"><b>Expired dispatch alert</b><div>Received: '+esc(date(a.received_at))+'</div><div>'+esc(a.reason)+'</div><div class="small">Storage status: '+esc(a.state)+' · Event '+esc(a.event_id)+'</div></div>')+
    '<h3>Owner review · latest 50</h3>'+entries(r.reviews,a=>'<div class="box"><b>Call '+esc(a.call_id)+'</b><div class="small">'+esc(date(a.created_at))+'</div><div>'+esc(a.reason)+'</div>'+(a.text?'<div class="log">'+esc(a.text)+'</div>':'<div class="small">No verified public draft.</div>')+(a.dismissed_at?'<div class="small">Dismissed '+esc(date(a.dismissed_at))+'</div>':r.can_dismiss&&a.call_state==="held"?'<button class="btn bcDismissReview" data-call="'+esc(a.call_id)+'">Dismiss review</button>':'')+'</div>')+
    '<h3>Photo publication attempts · latest 50</h3>'+entries(r.publications,a=>'<div class="box"><b>'+esc(a.state)+' · Call '+esc(a.call_id)+'</b><div class="small">'+esc(date(a.reserved_at))+'</div><div class="log">'+esc(a.text)+'</div>'+(a.fb_id?'<div>Facebook ID: '+esc(a.fb_id)+'</div>':'<div class="small">No confirmed Facebook ID. Check Facebook before manual action.</div>')+'</div>')+
    '<h3>Second-tone attempts · latest 50</h3>'+entries(r.comments,a=>'<div class="box"><b>'+esc(a.state)+' · Call '+esc(a.call_id)+'</b><div>Original call '+esc(a.original_call_id)+'</div><div class="small">'+esc(date(a.reserved_at))+'</div></div>');
  const modeSelect=$("#bcModeSelect"),modeSave=$("#bcModeSave");
  modeSelect.onchange=()=>{modeSave.disabled=!r.can_change_mode||modeSelect.value===r.preferred_mode;};
  modeSave.onclick=async()=>{
    const mode=modeSelect.value;
    if(!r.can_change_mode||!["legacy","initial"].includes(mode)||mode===r.preferred_mode)return;
    modeSave.disabled=true;modeSelect.disabled=true;
    try{
      await api("settings/save",{changes:{BC_REQUESTED_PROCESSING_MODE:mode}});
      toast("Mode preference saved. Active engine unchanged.");
      if(state.tab==="initial-review"&&!location.hash)await route();
    }catch(e){modeSelect.disabled=false;modeSave.disabled=false;toast(e.message,8000);}
  };
  $("#bcInitialRefresh").onclick=()=>route();
  for(const btn of document.querySelectorAll(".bcDismissReview"))btn.onclick=async()=>{if(!confirm("Dismiss this review? It will not be published."))return;btn.disabled=true;try{await api("initial-review/dismiss",{call_id:btn.dataset.call});await route();}catch(e){btn.disabled=false;alert(e.message);}};
}
