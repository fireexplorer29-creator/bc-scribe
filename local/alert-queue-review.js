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
