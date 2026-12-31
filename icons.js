/* IR Call own drawn SVG icons (colorful badge style, own artwork) */
(function(){
'use strict';
const P={
camera:'<path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" fill="currentColor"/><circle cx="12" cy="13.5" r="3.4" fill="#fff"/><circle cx="12" cy="13.5" r="1.8" fill="currentColor"/>',
image:'<rect x="3" y="5" width="18" height="14" rx="2.5" fill="currentColor"/><circle cx="8.5" cy="10" r="1.8" fill="#fff"/><path d="M5 17l4.5-4.5 3 3L16 12l3 3v2a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" fill="#fff"/>',
mic:'<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M6 11a6 6 0 0 0 12 0h-2a4 4 0 0 1-8 0z" fill="currentColor"/><path d="M11 17h2v4h-2z" fill="currentColor"/>',
phone:'<path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z" fill="currentColor"/>',
video:'<rect x="3" y="7" width="13" height="10" rx="2.5" fill="currentColor"/><path d="M16 10.8l5-3.3v9l-5-3.3z" fill="currentColor"/>',
doc:'<path d="M7 3h7l4 4v14H7z" fill="currentColor"/><path d="M14 3v4h4" fill="#fff" opacity=".65"/><path d="M9.5 12h6M9.5 15.5h6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>',
location:'<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" fill="currentColor"/><circle cx="12" cy="10" r="2.8" fill="#fff"/>',
sticker:'<circle cx="12" cy="12" r="9" fill="currentColor"/><circle cx="8.8" cy="10" r="1.3" fill="#fff"/><circle cx="15.2" cy="10" r="1.3" fill="#fff"/><path d="M7.5 14.5c1.2 1.8 7.8 1.8 9 0" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round"/>',
gif:'<rect x="3" y="5" width="18" height="14" rx="3" fill="currentColor"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="800" fill="#fff" font-family="sans-serif">GIF</text>',
poll:'<path d="M5 20V10M11 20V4M17 20v-8" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/>',
event:'<rect x="3" y="5" width="18" height="16" rx="2.5" fill="currentColor"/><path d="M3 10h18" stroke="#fff" stroke-width="2"/><path d="M8 3v4M16 3v4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="15.5" r="2" fill="#fff"/>',
contact:'<circle cx="12" cy="8.5" r="4" fill="currentColor"/><path d="M4.5 20c1-4 14-4 15 0z" fill="currentColor"/>',
group:'<circle cx="9" cy="9" r="3.4" fill="currentColor"/><circle cx="16.5" cy="10" r="2.7" fill="currentColor" opacity=".65"/><path d="M2.5 19.5c.8-3.8 12.2-3.8 13 0z" fill="currentColor"/><path d="M15.5 15.8c2.8-.3 5.4.8 6 3.7h-4.4c-.3-1.6-.8-2.8-1.6-3.7z" fill="currentColor" opacity=".65"/>',
community:'<path d="M4 20V10l6-5 6 5v10h-4v-6H8v6z" fill="currentColor"/><path d="M16 20v-8l5 3.5V20z" fill="currentColor" opacity=".6"/>',
broadcast:'<path d="M4 10v4h3l7 5V5l-7 5z" fill="currentColor"/><path d="M17 9a4.5 4.5 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>',
lock:'<rect x="5" y="10" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 10V7a4 4 0 0 1 8 0v3h-2.4V7a1.6 1.6 0 0 0-3.2 0v3z" fill="currentColor"/><circle cx="12" cy="15" r="1.8" fill="#fff"/>',
key:'<circle cx="8" cy="14" r="4.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M11.5 10.5L20 2M16.5 5.5l3 3M14 8l2.4 2.4" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
bell:'<path d="M12 3a6 6 0 0 1 6 6c0 5 1.6 6.4 2.4 7H3.6C4.4 15.4 6 14 6 9a6 6 0 0 1 6-6z" fill="currentColor"/><circle cx="12" cy="19.5" r="2" fill="currentColor"/>',
gear:'<path d="M12 8.5A3.5 3.5 0 1 0 12 15.5 3.5 3.5 0 0 0 12 8.5zm9 3.5l-2 .4a7 7 0 0 1-.6 1.5l1.2 1.7-1.7 1.7-1.7-1.2a7 7 0 0 1-1.5.6L14.3 19h-2.6l-.4-2a7 7 0 0 1-1.5-.6L8.1 17.6 6.4 15.9l1.2-1.7a7 7 0 0 1-.6-1.5L5 12.3V9.7l2-.4a7 7 0 0 1 .6-1.5L6.4 6.1 8.1 4.4l1.7 1.2a7 7 0 0 1 1.5-.6l.4-2h2.6l.4 2a7 7 0 0 1 1.5.6l1.7-1.2 1.7 1.7-1.2 1.7a7 7 0 0 1 .6 1.5l2 .4z" fill="currentColor" transform="translate(-1 1)"/>',
logout:'<path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5v-2.5h3.5v-11H14z" fill="currentColor"/><path d="M11 7l5 5-5 5v-3.2H4v-3.6h7z" fill="currentColor"/>',
star:'<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-3-5.4 3 1.1-6L3.2 9.4l6.1-.8z" fill="currentColor"/>',
link:'<path d="M10.5 13.5a4 4 0 0 0 5.7 0l3-3a4 4 0 1 0-5.7-5.7l-1.5 1.5 1.8 1.8 1.4-1.4a1.5 1.5 0 0 1 2.1 2.1l-3 3a1.5 1.5 0 0 1-2.1 0zM13.5 10.5a4 4 0 0 0-5.7 0l-3 3a4 4 0 1 0 5.7 5.7l1.5-1.5-1.8-1.8-1.4 1.4a1.5 1.5 0 0 1-2.1-2.1l3-3a1.5 1.5 0 0 1 2.1 0z" fill="currentColor"/>',
headphone:'<path d="M5 15v-3a7 7 0 0 1 14 0v3h-2.6v-3a4.4 4.4 0 0 0-8.8 0v3z" fill="currentColor"/><rect x="3.5" y="13.5" width="4" height="6.5" rx="2" fill="currentColor"/><rect x="16.5" y="13.5" width="4" height="6.5" rx="2" fill="currentColor"/>',
screen:'<rect x="3" y="4.5" width="18" height="12" rx="2" fill="currentColor"/><path d="M9 20.5h6M12 16.5v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
flip:'<path d="M7 4a8 8 0 0 1 13 3.5L17.5 5v5h5L20 7.4A10 10 0 0 0 5.4 4.6zM17 20a8 8 0 0 1-13-3.5L6.5 19v-5h-5L4 16.6A10 10 0 0 0 18.6 19.4z" fill="currentColor"/>',
filter:'<circle cx="8" cy="14" r="4.5" fill="currentColor" opacity=".55"/><circle cx="16" cy="10" r="5" fill="currentColor" opacity=".8"/>',
pip:'<rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="12" y="11.5" width="6.5" height="5" rx="1" fill="currentColor"/>',
hold:'<rect x="6.5" y="5" width="4" height="14" rx="1.4" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1.4" fill="currentColor"/>',
trash:'<path d="M5 7h14l-1.2 13H6.2z" fill="currentColor"/><path d="M4 5.5h16M9.5 5.5V3.8h5v1.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
qr:'<path d="M3 3h8v8H3zM5.2 5.2v3.6h3.6V5.2zM13 3h8v8h-8zM15.2 5.2v3.6h3.6V5.2zM3 13h8v8H3zM5.2 15.2v3.6h3.6v-3.6zM13 13h3.4v3.4H13zM17.8 13H21v3.2h-3.2zM13 17.8h3.2V21H13zM17.8 17.8H21V21h-3.2z" fill="currentColor"/>',
note:'<path d="M6 3h9l4 4v14H6z" fill="currentColor"/><path d="M15 3v4h4" fill="#fff" opacity=".65"/><path d="M8.8 12h6.4M8.8 15.5h6.4" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>',
chat:'<path d="M4 3h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H8l-5 4V4a1 1 0 0 1 1-1z" fill="currentColor"/>',
globe:'<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M3 12h18M12 3c2.6 2.6 3.9 5.7 3.9 9S14.6 18.4 12 21c-2.6-2.6-3.9-5.7-3.9-9S9.4 5.6 12 3z" fill="none" stroke="currentColor" stroke-width="2"/>',
help:'<circle cx="12" cy="12" r="9.5" fill="currentColor"/><text x="12" y="16.5" text-anchor="middle" font-size="12" font-weight="800" fill="#fff" font-family="sans-serif">?</text>',
mail:'<rect x="3" y="5.5" width="18" height="13" rx="2.5" fill="currentColor"/><path d="M4 7l8 6 8-6" stroke="#fff" stroke-width="2" fill="none"/>',
update:'<path d="M12 19V6M6.5 11.5L12 6l5.5 5.5" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 20.5h15" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
accounts:'<circle cx="8.5" cy="12" r="5.5" fill="none" stroke="currentColor" stroke-width="2.6"/><circle cx="15.5" cy="12" r="5.5" fill="none" stroke="currentColor" stroke-width="2.6"/>',
business:'<path d="M4 20V9l8-5 8 5v11h-5.5v-6h-5v6z" fill="currentColor"/>',
appearance:'<circle cx="12" cy="12" r="9" fill="currentColor"/><circle cx="8.5" cy="9.5" r="1.7" fill="#fff"/><circle cx="15" cy="8.5" r="1.7" fill="#ffe082"/><circle cx="16" cy="14.5" r="1.7" fill="#a5d6a7"/>',
storage:'<ellipse cx="12" cy="5.5" rx="8" ry="3" fill="currentColor"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13c0 1.7-3.6 3-8 3s-8-1.3-8-3zm0 6.5c0 1.7 3.6 3 8 3s8-1.3 8-3" fill="currentColor" opacity=".75"/>',
accessibility:'<circle cx="12" cy="4.6" r="2.1" fill="currentColor"/><path d="M4 9.2c2.7.7 5.3 1 8 1s5.3-.3 8-1l-.6 2.3c-1.9.5-3.8.8-5.4.9V15l2.6 6h-2.7L12 16.6 10.1 21H7.4L10 15v-2.6c-1.6-.1-3.5-.4-5.4-.9z" fill="currentColor"/>',
parental:'<circle cx="8" cy="8" r="3.2" fill="currentColor"/><path d="M2.8 20c.7-4.4 9.7-4.4 10.4 0z" fill="currentColor"/><circle cx="16.8" cy="11" r="2.5" fill="currentColor" opacity=".65"/><path d="M14.6 20c.5-3.2 6.4-3.2 6.9 0z" fill="currentColor" opacity=".65"/>',
lists:'<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor"/><path d="M8 9h8M8 12.5h8M8 16h5" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
devices:'<rect x="3" y="5" width="13" height="10" rx="2" fill="currentColor"/><rect x="15.5" y="9" width="5.5" height="11" rx="1.6" fill="currentColor" opacity=".7"/>',
subscription:'<path d="M7 3h10l4 6-9 12L3 9z" fill="currentColor"/><path d="M3 9h18M12 21L8.5 9 12 3l3.5 6z" fill="none" stroke="#fff" stroke-width="1.4"/>',
eye:'<path d="M12 5c5 0 9 4.4 10 7-1 2.6-5 7-10 7S3 14.6 2 12c1-2.6 5-7 10-7z" fill="currentColor"/><circle cx="12" cy="12" r="3.2" fill="#fff"/>',
shield:'<path d="M12 3l8 3v6c0 4.8-3.4 7.8-8 9-4.6-1.2-8-4.2-8-9V6z" fill="currentColor"/><path d="M8.8 12l2.2 2.2 4.2-4.4" stroke="#fff" stroke-width="2" fill="none" stroke-linecap="round"/>',
clock:'<circle cx="12" cy="12" r="9" fill="currentColor"/><path d="M12 7v5l3.5 2" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
download:'<path d="M12 4v11M6.5 10.5L12 16l5.5-5.5" stroke="currentColor" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 20.5h15" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
block:'<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M6 6l12 12" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
pin:'<path d="M14 3l7 7-3.5.5L14 14l.5 4.5L12 16l-6 6-1.5-1.5 6-6-2.5-2.5L12.5 12 16 8.5z" fill="currentColor"/>',
satellite:'<circle cx="12" cy="12" r="2.4" fill="currentColor"/><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
avatar:'<circle cx="12" cy="9" r="4.6" fill="currentColor"/><path d="M4 21c1.2-4.6 14.8-4.6 16 0z" fill="currentColor"/><circle cx="18.5" cy="5.5" r="2.6" fill="#ffd54f"/>',
info:'<circle cx="12" cy="12" r="9.5" fill="currentColor"/><text x="12" y="16.5" text-anchor="middle" font-size="12" font-weight="800" fill="#fff" font-family="sans-serif">i</text>'
};
const C={camera:'#e91e63',image:'#7c4dff',mic:'#00a884',phone:'#25a244',video:'#e91e63',doc:'#5b6abf',location:'#25a244',sticker:'#f2a900',gif:'#7c4dff',poll:'#f2a900',event:'#e91e63',contact:'#0097a7',group:'#00a884',community:'#00a884',broadcast:'#f2a900',lock:'#54656f',key:'#54656f',bell:'#f2a900',gear:'#54656f',logout:'#ea0038',star:'#f2a900',link:'#0097a7',headphone:'#54656f',screen:'#54656f',flip:'#54656f',filter:'#54656f',pip:'#54656f',hold:'#54656f',trash:'#ea0038',qr:'#111b21',note:'#f2a900',chat:'#00a884',globe:'#0097a7',help:'#54656f',mail:'#0097a7',update:'#00a884',accounts:'#54656f',business:'#54656f',appearance:'#e91e63',storage:'#54656f',accessibility:'#0097a7',parental:'#54656f',lists:'#54656f',devices:'#54656f',subscription:'#7c4dff',eye:'#54656f',shield:'#00a884',clock:'#54656f',download:'#00a884',block:'#ea0038',pin:'#54656f',satellite:'#0097a7',avatar:'#e91e63',info:'#54656f'};
window.IRIcon=(name,size)=>`<svg class="ir-svg" viewBox="0 0 24 24" width="${size||26}" height="${size||26}" style="color:${C[name]||'#00a884'}" aria-hidden="true">${P[name]||P.chat}</svg>`;
function fill(root){(root||document).querySelectorAll('[data-ic]:not([data-ic-done])').forEach(el=>{
  el.dataset.icDone='1'; el.innerHTML=window.IRIcon(el.dataset.ic, el.dataset.icSize||26);});}
document.addEventListener('DOMContentLoaded',()=>fill());
new MutationObserver(ms=>ms.forEach(m=>m.addedNodes.forEach(n=>{if(n.nodeType===1)fill(n.parentNode||document);})))
  .observe(document.documentElement,{childList:true,subtree:true});
})();
