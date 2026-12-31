/* Cookie-free statistics: daily totals only. Nothing is stored in the browser and no visitor ID is created. */
(function(){
  var live=/^(www\.)?warrenwill\.net$/.test(location.hostname), off=navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true;
  var page=(location.pathname.split('/').pop()||'index').replace(/\.html$/,'')||'index', q=new URLSearchParams(location.search), ref='';
  try{ref=document.referrer?new URL(document.referrer).hostname.replace(/^www\./,''):''}catch(_){}
  var inside=ref==='warrenwill.net', source=inside?'':(q.get('utm_source')||ref||'direct'), campaign=q.get('utm_campaign')||'';
  function hit(e,d){
    if(!live||off) return;
    try{fetch('https://tqwaepvdsvyyfgtlurkm.supabase.co/functions/v1/site-stats',{method:'POST',keepalive:true,credentials:'omit',referrerPolicy:'no-referrer',headers:{'Content-Type':'text/plain'},body:JSON.stringify({e:e,p:page,s:source,c:campaign,d:d||''})}).catch(function(){})}catch(_){}
  }
  window.wwStat=hit;
  hit('view'); if(!inside) hit('visit');
  document.addEventListener('click',function(ev){
    var a=ev.target.closest&&ev.target.closest('a[href]'); if(!a||a.hasAttribute('data-play')) return;
    var h=a.getAttribute('href');
    if(/wa\.me\//.test(h)) hit('whatsapp');
    else if(/soundcloud\.com/.test(h)) hit('open_soundcloud',h.split('?')[0].split('/').pop());
    else if(/#booking$/.test(h)) hit('book_click');
  },true);
})();
