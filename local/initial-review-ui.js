async function showInitialReview(){
  setHeader("Initial Dispatch",false,true);
  const r=await api("initial-review");
  if(state.tab!=="initial-review"||location.hash)return;
  const date=n=>new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",dateStyle:"medium",timeStyle:"short"}).format(n);
  const entries=(items,render)=>items.map(render).join("")||'<div class="empty">No records.</div>';
  $("#main").innerHTML='<div class="box"><b>Processing mode</b><label for="bcModeSelect" class="small">Preferred processing mode</label><select id="bcModeSelect" '+(r.can_change_mode?'':'disabled')+'><option value="legacy" '+(r.preferred_mode==="legacy"?'selected':'')+'>Legacy Tracking</option><option value="initial" '+(r.preferred_mode==="initial"?'selected':'')+'>Initial Dispatch</option></select><button class="btn primary" id="bcModeSave" disabled>Save mode preference</button><div><b>Active mode: '+esc(r.mode==="initial"?"Initial Dispatch":"Legacy Tracking")+'</b></div><div>Automatic publishing: '+(r.auto_post?"On":"Off")+' · Event binding: '+(r.binding_ready?"Present":"Not configured")+'</div><div class="small">'+(r.can_change_mode?'Saved preference only until live integration is activated.':'Mode preference is read-only or locked in Cloudflare.')+' No automatic retry or scheduling. Refresh manually.</div><button class="btn" id="bcInitialRefresh">Refresh</button></div>'+
    '<div class="box"><b>Mode transition preflight</b><div class="small">'+(r.transition.local_clear?'Local queue checks clear.':'Resolve these local blockers before switching.')+'</div>'+entries(r.transition.blockers,a=>'<div>'+esc(a)+'</div>')+'<div class="small">External runner and in-flight requests must still be drained. This check does not switch engines or release queued posts.</div></div>'+
    '<div class="box"><b>Retained call states</b>'+entries(r.counts,a=>'<div>'+esc(a.state)+': '+esc(a.count)+'</div>')+'</div>'+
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
