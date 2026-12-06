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
