/* Only explicitly published CRM gigs are public. Never expose fees or contacts. */
(async()=>{
 const host=document.getElementById('publicShows');if(!host)return;
 const status=document.getElementById('publicShowStatus');
 const de=document.documentElement.lang==='de',L=de?'de-DE':'en-GB';
 const T=de?{tba:'Wird noch bekannt gegeben',info:'Zum Event',next:'Nächster Gig:',ok:'Aus dem Booking-Kalender.',none:'Neue Termine folgen.',err:'Die Termine laden gerade nicht. Aktuelle Termine bekommst du unter booking@warrenwilliam.de.'}
  :{tba:'To be announced',info:'Event info',next:'Next:',ok:'Updated from the booking calendar.',none:'New dates coming soon.',err:'Dates are temporarily unavailable. Please contact booking for confirmed dates.'};
 const city=c=>de&&c==='Munich'?'München':c||'';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 /* Public event pages of regular hosts. Add a host here when it has its own event page. */
 const eventLink=g=>/^YE\b/.test(g.venues?.name||'')?'https://ye-munich.com/events':'';
 try{
 const r=await fetch('https://tqwaepvdsvyyfgtlurkm.supabase.co/functions/v1/artist-workspace?view=public-gigs',{cache:'no-store'});
 if(!r.ok)throw new Error();const d=await r.json();if(!d.ok||!Array.isArray(d.gigs))throw new Error();
 host.innerHTML=d.gigs.map(g=>{const date=new Date(g.date+'T12:00:00');return `<div class="gig-row"><div class="g-date"><span class="g-d">${date.getDate()}</span><span class="g-m">${date.toLocaleDateString(L,{month:'short'}).toUpperCase()}</span></div><div class="g-info"><h4>${esc(g.venues?.name||T.tba)}</h4><p>${esc(city(g.venues?.city))}${g.set_length?' · '+esc(g.set_length):''}</p></div>${eventLink(g)?`<a class="g-link" href="${eventLink(g)}" target="_blank" rel="noopener">${T.info}</a>`:'<span class="g-tag">Live</span>'}</div>`;}).join('');
 const next=document.getElementById('heroNext');
 if(next&&d.gigs.length){const g=d.gigs[0];next.innerHTML=`<b>${T.next} ${esc(new Date(g.date+'T12:00:00').toLocaleDateString(L,{day:'numeric',month:'short'}))}</b> ${esc(g.venues?.name||T.tba)}${g.venues?.city?', '+esc(city(g.venues.city)):''}`;next.hidden=false;}
 status.textContent=d.gigs.length?T.ok:T.none;
 }catch{host.replaceChildren();status.textContent=T.err;}
})();
