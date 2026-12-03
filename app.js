const $=id=>document.getElementById(id);
let me=null, poller=null;
async function api(url,opts={}) {
 const res=await fetch(url,{...opts,headers:{"Content-Type":"application/json",...(opts.headers||{})}});
 const data=await res.json().catch(()=>({}));
 if(!res.ok) throw new Error(data.error||"Алдаа гарлаа.");
 return data;
}
function toast(msg){$("toast").textContent=msg;$("toast").style.display="block";setTimeout(()=>$("toast").style.display="none",3000)}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>{
 document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));b.classList.add("active");
 document.querySelectorAll(".view").forEach(x=>x.classList.add("hidden"));$(b.dataset.tab).classList.remove("hidden");
 if(b.dataset.tab==="rank")loadRank();if(b.dataset.tab==="matches")loadMatches();
});
$("loginForm").onsubmit=async e=>{
 e.preventDefault();
 try{const d=await api("/api/login",{method:"POST",body:JSON.stringify({nickname:$("nickname").value,gameId:$("gameId").value,role:$("role").value})});me=d.player;showPlayer();toast("Амжилттай нэвтэрлээ!")}
 catch(err){toast(err.message)}
};
async function boot(){try{const d=await api("/api/me");me=d.player;showPlayer()}catch{}loadRank()}
function showPlayer(){
 $("loginPanel").classList.add("hidden");$("playerPanel").classList.remove("hidden");$("userTag").textContent=me.nickname.toUpperCase();
 $("hello").textContent=me.nickname;$("profileMeta").textContent=`MLBB ID: ${me.gameId} · ${me.role}`;
 $("myElo").textContent=me.elo;$("myWins").textContent=me.wins;$("myLosses").textContent=me.losses;
 updateQueue();if(poller)clearInterval(poller);poller=setInterval(async()=>{try{me=(await api("/api/me")).player;showStatsOnly();await updateQueue()}catch{}},4000);
}
function showStatsOnly(){$("myElo").textContent=me.elo;$("myWins").textContent=me.wins;$("myLosses").textContent=me.losses}
$("logout").onclick=async()=>{await api("/api/logout",{method:"POST"});me=null;if(poller)clearInterval(poller);$("playerPanel").classList.add("hidden");$("loginPanel").classList.remove("hidden");$("userTag").textContent="GUEST MATCHMAKING"};
$("joinQueue").onclick=async()=>{try{await api("/api/queue/join",{method:"POST"});toast("Matchmaking дараалалд орлоо!");await updateQueue()}catch(e){toast(e.message)}};
$("leaveQueue").onclick=async()=>{try{await api("/api/queue/leave",{method:"POST"});await updateQueue()}catch(e){toast(e.message)}};
async function updateQueue(){
 if(!me)return;const q=await api("/api/queue");
 $("queueCount").textContent=q.queueCount;$("queueProgress").style.width=Math.min(100,q.queueCount*10)+"%";
 $("joinQueue").classList.toggle("hidden",q.inQueue);$("leaveQueue").classList.toggle("hidden",!q.inQueue);
 $("queueMessage").textContent=q.matchId?`Match #${q.matchId} үүссэн. Admin үр дүн баталгаажуулах хүртэл хүлээнэ үү.`:q.inQueue?"10 тоглогч бүрдэхийг хүлээж байна.":"FIND MATCH дарж дараалалд орно уу.";
 if(q.matchId)renderCurrentMatch(q.matchId);else $("currentMatch").innerHTML="";
}
async function renderCurrentMatch(id){
 const list=await api("/api/matches/mine");const m=list.find(x=>x.id===id);if(!m)return;
 $("currentMatch").innerHTML=matchHtml(m);
}
function matchHtml(m){
 const team=(arr,label,cl)=>`<div class="team ${cl}"><h3>${label}</h3>${arr.map(p=>`<div class="playerRow"><span>${escapeHtml(p.nickname)} <small>${p.role}</small></span><b class="elo">${p.eloBefore}</b></div>`).join("")}</div>`;
 return `<div class="panel"><div class="row spread"><h2>Match #${m.id}</h2><span class="pill">${m.status==="completed"?"COMPLETED":"ADMIN REVIEW"}</span></div><div class="teamGrid">${team(m.teams.A,"TEAM A","a")}${team(m.teams.B,"TEAM B","b")}</div>${m.status==="completed"?`<p class="muted">Winner: TEAM ${m.result}</p>`:"<p class='muted'>Admin үр дүнг баталгаажуулсны дараа ELO шинэчлэгдэнэ.</p>"}</div>`;
}
async function loadRank(){try{const list=await api("/api/leaderboard");$("leaderboard").innerHTML=list.map((p,i)=>`<div class="playerRow"><div><b>#${i+1} ${escapeHtml(p.nickname)}</b><br><small>${p.role} · ${p.wins}W / ${p.losses}L</small></div><b class="elo">${p.elo} ELO</b></div>`).join("")||"Одоогоор тоглогч алга."}catch(e){toast(e.message)}}
$("refreshRank").onclick=loadRank;
async function loadMatches(){if(!me){$("myMatches").textContent="Нэвтэрсний дараа match history харагдана.";return}try{const list=await api("/api/matches/mine");$("myMatches").innerHTML=list.map(matchHtml).join("")||"Match history хоосон."}catch(e){toast(e.message)}}
$("adminLoad").onclick=async()=>{
 const key=$("adminKey").value;if(!key)return toast("Admin key оруулна уу.");
 try{
 const [stats,list]=await Promise.all([
  api("/api/admin/stats",{headers:{"x-admin-key":key}}),
  api("/api/admin/matches",{headers:{"x-admin-key":key}})
 ]);
 $("adminStats").innerHTML=`<div class="stats"><div><small>Players</small><strong>${stats.players}</strong></div><div><small>Queued</small><strong>${stats.queued}</strong></div><div><small>Pending</small><strong>${stats.pending}</strong></div></div>`;
 $("pendingMatches").innerHTML=list.map(m=>`<div class="panel"><h3>Match #${m.id}</h3><div class="teamGrid"><div class="team"><h3>TEAM A · ${m.teams.A.reduce((s,p)=>s+p.eloBefore,0)}</h3>${m.teams.A.map(p=>`<p>${escapeHtml(p.nickname)} · ${p.eloBefore}</p>`).join("")}</div><div class="team b"><h3>TEAM B · ${m.teams.B.reduce((s,p)=>s+p.eloBefore,0)}</h3>${m.teams.B.map(p=>`<p>${escapeHtml(p.nickname)} · ${p.eloBefore}</p>`).join("")}</div></div><div class="row"><button class="primary" onclick="approve(${m.id},'A')">TEAM A WIN</button><button class="primary" onclick="approve(${m.id},'B')">TEAM B WIN</button></div></div>`).join("")||"<p class='muted'>Баталгаажуулах match алга.</p>";
 }catch(e){toast(e.message)}
};
async function approve(id,winner){const key=$("adminKey").value;if(!confirm(`TEAM ${winner}-г ялагчаар батлах уу? ELO өөрчлөгдөнө.`))return;try{await api(`/api/admin/matches/${id}/result`,{method:"POST",headers:{"x-admin-key":key},body:JSON.stringify({winner})});toast("Үр дүн баталгаажлаа. ELO шинэчлэгдэв.");$("adminLoad").click()}catch(e){toast(e.message)}}
boot();
