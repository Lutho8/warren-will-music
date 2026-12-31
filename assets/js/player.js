/* On-page SoundCloud player. Nothing loads from SoundCloud until someone presses play. */
(function(){
  var css='#wwPlayer{position:fixed;left:0;right:0;bottom:0;z-index:120;background:#0d0c0a;border-top:1px solid #c8a96e;color:#ece7db;font-family:"Space Grotesk",sans-serif;padding:10px clamp(12px,3vw,32px) calc(10px + env(safe-area-inset-bottom))}'
   +'#wwPlayer[hidden]{display:none}#wwPlayer .wp-in{max-width:1180px;margin:0 auto}#wwPlayer .wp-top{display:flex;align-items:center;gap:12px;min-height:44px}'
   +'#wwPlayer .wp-t{flex:1;min-width:0;font-size:16px;line-height:1.3;font-weight:500}#wwPlayer a,#wwPlayer button{font:500 14px "Space Grotesk",sans-serif;min-height:44px;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;cursor:pointer}'
   +'#wwPlayer .wp-b{background:#c8a96e;color:#050505;padding:0 16px;white-space:nowrap}#wwPlayer button{background:none;border:1px solid rgba(236,231,219,.35);color:#ece7db;width:44px;font-size:18px}'
   +'#wwPlayer iframe{display:block;width:100%;height:120px;border:0;margin-top:8px}#wwPlayer :focus-visible{outline:2px solid #ece7db;outline-offset:2px}'
   +'body.ww-playing{padding-bottom:210px}body.ww-playing #mCta,body.ww-playing #waFloat{display:none!important}';
  var bar,last,de=document.documentElement.lang==='de';
  function build(){
    var s=document.createElement('style');s.textContent=css;document.head.appendChild(s);
    bar=document.createElement('section');bar.id='wwPlayer';bar.hidden=true;bar.setAttribute('aria-label',de?'Musikplayer':'Music player');
    bar.innerHTML='<div class="wp-in"><div class="wp-top"><span class="wp-t"></span><a class="wp-b"></a><button type="button">✕</button></div><div class="wp-f"></div></div>';
    var b=bar.querySelector('.wp-b');b.textContent=de?'Warren buchen':'Book Warren';b.href=document.getElementById('booking')?'#booking':(de?'/de#booking':'/#booking');
    var x=bar.querySelector('button');x.setAttribute('aria-label',de?'Player schließen':'Close player');x.addEventListener('click',close);
    document.body.appendChild(bar);
  }
  function close(){bar.querySelector('.wp-f').innerHTML='';bar.hidden=true;document.body.classList.remove('ww-playing');if(last)last.focus({preventScroll:true})}
  document.addEventListener('click',function(ev){
    var a=ev.target.closest&&ev.target.closest('a[data-play]');
    if(!a||ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.button) return;
    ev.preventDefault();last=a;if(!bar)build();
    var t=a.getAttribute('data-play'),f=document.createElement('iframe');
    f.allow='autoplay; encrypted-media';f.title=t+' (SoundCloud)';
    f.src='https://w.soundcloud.com/player/?url='+encodeURIComponent(a.href.split('?')[0])+'&auto_play=true&color=%23c8a96e&hide_related=true&show_comments=false&show_reposts=false&visual=false';
    bar.querySelector('.wp-t').textContent=t;var w=bar.querySelector('.wp-f');w.innerHTML='';w.appendChild(f);
    bar.hidden=false;document.body.classList.add('ww-playing');
    if(window.wwStat) wwStat('play_set',a.href.split('?')[0].split('/').pop());
  });
})();
