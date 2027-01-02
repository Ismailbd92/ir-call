// IR Call chat tools: documents, contact, poll, event, mentions, view-once,
// GIF/sticker packs/custom sticker/avatar, star/pin/copy/delete-for-me,
// voice recorder (hold/slide-lock/pause/preview), HD media, live location,
// group voice chat room. Own design; encoded in message body so it works
// before supabase/tools.sql, which widens kinds/media types server-side.
(function () {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const IR = () => window.__ir || {};
const sb = () => IR().sb, me = () => IR().me;
let viewOnceNext = false, hdNext = false;

function sheet(html) {
  let el = $('toolsSheet');
  if (!el) { el = document.createElement('div'); el.id = 'toolsSheet'; document.body.appendChild(el); }
  el.innerHTML = `<div class="tools-card">${html}</div>`;
  el.hidden = false;
  el.onclick = e => { if (e.target === el) el.hidden = true; };
  return el;
}
const closeSheet = () => { const el = $('toolsSheet'); if (el) el.hidden = true; };
window.irCloseTools = closeSheet;

async function uploadAndSend(blob, ext, kind, label) {
  if (blob.size > 10 * 1024 * 1024) throw new Error('File is too big (max 10 MB).');
  const path = `${me().id}/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`;
  const baseType = (blob.type || '').split(';')[0].trim();
  const contentType = baseType === 'audio/x-m4a' || baseType === 'audio/aac' ? 'audio/mp4' : (baseType || undefined);
  const { error } = await sb().storage.from('media').upload(path, blob, { contentType });
  if (error) throw new Error('Upload blocked by server file types — run supabase/tools.sql once. (' + error.message + ')');
  try { await window.sendMessage(kind, label, path); }
  catch { await window.sendMessage('text', label, path); } // kind not widened yet
}

// ------------------------------------------------------------ attach sheet
function buildAttach() {
  const row = $('attachRow'); if (!row) return;
  row.innerHTML = `
   <div class="attach-grid">
    <button type="button" data-t="photo"><span class="ir-ic" data-ic="image"></span><span>Photo</span></button>
    <button type="button" data-t="video"><span class="ir-ic" data-ic="video"></span><span>Video</span></button>
    <button type="button" data-t="doc"><span class="ir-ic" data-ic="doc"></span><span>Document</span></button>
    <button type="button" data-t="contact"><span class="ir-ic" data-ic="contact"></span><span>Contact</span></button>
    <button type="button" data-t="poll"><span class="ir-ic" data-ic="poll"></span><span>Poll</span></button>
    <button type="button" data-t="event"><span class="ir-ic" data-ic="event"></span><span>Event</span></button>
    <button type="button" data-t="gif"><span class="ir-ic" data-ic="gif"></span><span>GIF</span></button>
    <button type="button" data-t="sticker"><span class="ir-ic" data-ic="sticker"></span><span>Stickers</span></button>
    <button type="button" data-t="location"><span class="ir-ic" data-ic="location"></span><span>Location</span></button>
    <button type="button" data-t="live"><span class="ir-ic" data-ic="satellite"></span><span>Live location</span></button>
    <button type="button" data-t="voicechat"><span class="ir-ic" data-ic="mic"></span><span>Voice chat</span></button>
    <button type="button" data-t="avatar"><span class="ir-ic" data-ic="appearance"></span><span>Avatar</span></button>
   </div>
   <div class="attach-toggles">
    <button type="button" id="hdToggle" class="chip">HD quality: Off</button>
    <button type="button" id="voToggle" class="chip"><span class="ir-ic" data-ic="eye"></span> View once: Off</button>
   </div>
   <input type="file" id="toolsFile" hidden>`;
  row.querySelectorAll('[data-t]').forEach(b => b.onclick = () => attachAction(b.dataset.t));
  $('hdToggle').onclick = e => { hdNext = !hdNext; e.target.textContent = 'HD quality: ' + (hdNext ? 'On' : 'Off'); e.target.classList.toggle('sel', hdNext); };
  $('voToggle').onclick = e => { viewOnceNext = !viewOnceNext; e.target.innerHTML = '<span class="ir-ic" data-ic="eye"></span> View once: ' + (viewOnceNext ? 'On' : 'Off'); e.target.classList.toggle('sel', viewOnceNext); };
}
function pickFile(accept, cb) {
  const inp = $('toolsFile'); inp.accept = accept; inp.value = '';
  inp.onchange = () => { if (inp.files[0]) cb(inp.files[0]); };
  inp.click();
}
const extOf = f => (f.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
async function sendMediaFile(f, kind) {
  try {
    let blob = f;
    if (kind === 'image' && !hdNext && window.irCompressImage) blob = await irCompressImage(f);
    const label = (viewOnceNext ? '<span class="ir-ic" data-ic="eye"></span>1|' : '') + f.name;
    await uploadAndSend(blob, blob.type === 'image/jpeg' ? 'jpg' : extOf(f), kind, label);
    viewOnceNext = false;
  } catch (e) { alert(e.message); }
}
function attachAction(t) {
  if (t === 'photo') pickFile('image/*', f => sendMediaFile(f, 'image'));
  else if (t === 'video') pickFile('video/*', f => sendMediaFile(f, 'video'));
  else if (t === 'doc') pickFile('.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.txt', async f => {
    try { await uploadAndSend(f, extOf(f), 'document', '<span class="ir-ic" data-ic="doc"></span>DOC|' + f.name + '|' + f.size); }
    catch (e) { alert(e.message); }
  });
  else if (t === 'contact') contactPicker();
  else if (t === 'poll') pollComposer();
  else if (t === 'event') eventComposer();
  else if (t === 'gif') gifPicker();
  else if (t === 'sticker') stickerPacks();
  else if (t === 'avatar') avatarMaker();
  else if (t === 'location') navigator.geolocation.getCurrentPosition(
    p => window.sendMessage('location', `${p.coords.latitude},${p.coords.longitude}`).catch(e => alert(e.message)),
    () => alert('Location not allowed.'));
  else if (t === 'live') liveLocation();
  else if (t === 'voicechat') window.irVoiceChat();
}

// ------------------------------------------------------------ contact card
function contactPicker() {
  const friends = IR().friends || [];
  const el = sheet(`<h3>Share contact</h3>
    ${friends.map(u => `<button type="button" class="tools-row" data-c="${u.id}">${IR().avatarHtml(IR().nameOf(u))}<span class="grow"><b>${esc(IR().nameOf(u))}</b><small>@${esc(u.username || '')}${u.phone ? ' · +' + esc(u.phone) : ''}</small></span></button>`).join('') || '<p class="empty">No friends yet.</p>'}
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  el.querySelectorAll('[data-c]').forEach(b => b.onclick = async () => {
    const u = friends.find(x => x.id === b.dataset.c);
    closeSheet();
    await window.sendMessage('text', '<span class="ir-ic" data-ic="contact"></span>CONTACT|' + JSON.stringify({
      name: IR().nameOf(u), username: u.username || '', phone: u.phone || '' })).catch(e => alert(e.message));
  });
}

// ------------------------------------------------------------ poll + event
function pollComposer() {
  const el = sheet(`<h3>Create poll</h3>
    <label>Question<input id="pollQ" placeholder="Poll question"></label>
    <div id="pollOpts">
      <label>Option 1<input class="poll-opt" placeholder="Option"></label>
      <label>Option 2<input class="poll-opt" placeholder="Option"></label>
    </div>
    <button type="button" class="ghost wide" id="pollAdd">＋ Add option</button>
    <button type="button" class="primary wide" id="pollSend">Send poll</button>
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  $('pollAdd').onclick = () => {
    const n = el.querySelectorAll('.poll-opt').length + 1;
    if (n > 6) return;
    const l = document.createElement('label');
    l.innerHTML = `Option ${n}<input class="poll-opt" placeholder="Option">`;
    $('pollOpts').appendChild(l);
  };
  $('pollSend').onclick = async () => {
    const q = $('pollQ').value.trim();
    const opts = [...el.querySelectorAll('.poll-opt')].map(i => i.value.trim()).filter(Boolean);
    if (!q || opts.length < 2) { alert('Write a question and at least 2 options.'); return; }
    closeSheet();
    await window.sendMessage('text', '<span class="ir-ic" data-ic="poll"></span>POLL|' + JSON.stringify({ q, opts })).catch(e => alert(e.message));
  };
}
function pollVotes() { try { return JSON.parse(localStorage.getItem('ir_poll_votes') || '{}'); } catch { return {}; } }
window.irVotePoll = async (mid, idx) => {
  const votes = pollVotes();
  votes[mid] = votes[mid] || {};
  votes[mid][me().id] = idx;
  localStorage.setItem('ir_poll_votes', JSON.stringify(votes));
  // server table if tools.sql ran; also signal members for live update
  sb().from('poll_votes').upsert({ message_id: mid, user_id: me().id, option_index: idx },
    { onConflict: 'message_id,user_id' }).then(() => {}, () => {});
  const chat = IR().currentChat;
  (chat.memberProfiles || []).filter(u => u.id !== me().id).forEach(u =>
    window.__irCall && __irCall.signal(u.id, 'poll-vote', { mid, idx }).catch(() => {}));
  IR().loadMessages();
};
async function loadPollVotes(ids) {
  if (!ids.length) return;
  const { data, error } = await sb().from('poll_votes').select('message_id,user_id,option_index').in('message_id', ids);
  if (error || !data) return;
  const votes = pollVotes();
  data.forEach(v => { votes[v.message_id] = votes[v.message_id] || {}; votes[v.message_id][v.user_id] = v.option_index; });
  localStorage.setItem('ir_poll_votes', JSON.stringify(votes));
  document.querySelectorAll('.poll-box').forEach(box => renderPollCounts(box));
}
function renderPollCounts(box) {
  const mid = box.dataset.mid, votes = (pollVotes()[mid] || {});
  const counts = {}, total = Object.keys(votes).length;
  Object.values(votes).forEach(i => counts[i] = (counts[i] || 0) + 1);
  box.querySelectorAll('[data-poll-opt]').forEach(btn => {
    const i = +btn.dataset.pollOpt, n = counts[i] || 0;
    const pct = total ? Math.round(n * 100 / total) : 0;
    btn.querySelector('.poll-bar').style.width = pct + '%';
    btn.querySelector('.poll-n').textContent = total ? `${n} · ${pct}%` : '';
    btn.classList.toggle('sel', votes[me().id] === i);
  });
  const t = box.querySelector('.poll-total');
  if (t) t.textContent = total + (total === 1 ? ' vote' : ' votes');
}
function eventComposer() {
  const el = sheet(`<h3>Create event</h3>
    <label>Event name<input id="evName" placeholder="Event name"></label>
    <label>Date & time<input id="evWhen" type="datetime-local"></label>
    <label>Place<input id="evPlace" placeholder="Place (optional)"></label>
    <label>Details<input id="evDesc" placeholder="Details (optional)"></label>
    <button type="button" class="primary wide" id="evSend">Send event</button>
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  $('evSend').onclick = async () => {
    const name = $('evName').value.trim(), when = $('evWhen').value;
    if (!name || !when) { alert('Write event name and date/time.'); return; }
    closeSheet();
    await window.sendMessage('text', '<span class="ir-ic" data-ic="event"></span>EVENT|' + JSON.stringify({
      name, when, place: $('evPlace').value.trim(), desc: $('evDesc').value.trim() }))
      .catch(e => alert(e.message));
  };
}
window.irRsvp = async (mid, ans) => {
  const key = 'ir_rsvp_' + mid;
  localStorage.setItem(key, ans);
  sb().from('event_rsvps').upsert({ message_id: mid, user_id: me().id, answer: ans },
    { onConflict: 'message_id,user_id' }).then(() => {}, () => {});
  alert(ans === 'yes' ? 'You are going ✓' : 'Marked not going');
  IR().loadMessages();
};

// ------------------------------------------------------------ GIF / stickers / avatar
const GIFS = ['🎉','😂','❤️','🔥','👏','🙏','😍','🥳','💃','🕺','🐱','🌹'];
function gifPicker() {
  const el = sheet(`<h3>GIF</h3><p class="note">Animated GIF-style stickers (own, no outside service).</p>
    <div class="gif-grid">${GIFS.map(g => `<button type="button" class="gif-cell" data-g="${g}">${g}</button>`).join('')}</div>
    <label>Or send a GIF file<input id="gifFile" type="file" accept="image/gif"></label>
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  el.querySelectorAll('[data-g]').forEach(b => b.onclick = async () => {
    closeSheet();
    await window.sendMessage('text', '<span class="ir-ic" data-ic="gif"></span>GIF|' + b.dataset.g).catch(e => alert(e.message));
  });
  $('gifFile').onchange = () => { if ($('gifFile').files[0]) { closeSheet(); sendMediaFile($('gifFile').files[0], 'image'); } };
}
const PACKS = {
  Smileys: ['😀','😂','😍','😢','😮','😴','🤔','🥳'],
  Love: ['❤️','💕','🌹','😘','💖','🥰'],
  Islamic: ['🤲','🕌','🌙','⭐','📿','☪️'],
  Animals: ['🐱','🐶','🐰','🐧','🦁','🐼']
};
function customStickers() { try { return JSON.parse(localStorage.getItem('ir_custom_stickers') || '[]'); } catch { return []; } }
function stickerPacks() {
  const custom = customStickers();
  const el = sheet(`<h3>Stickers</h3>
    ${Object.entries(PACKS).map(([name, list]) => `<h4>${name}</h4>
      <div class="sticker-grid">${list.map(s => `<button type="button" data-s="${s}">${s}</button>`).join('')}</div>`).join('')}
    ${custom.length ? `<h4>My stickers</h4><div class="sticker-grid">${custom.map((src, i) =>
      `<button type="button" data-custom="${i}"><img src="${src}" alt="sticker"></button>`).join('')}</div>` : ''}
    <label>Make sticker from photo<input id="stickerPhoto" type="file" accept="image/*"></label>
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  el.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { closeSheet(); window.sendSticker(b.dataset.s); });
  el.querySelectorAll('[data-custom]').forEach(b => b.onclick = async () => {
    closeSheet();
    const src = customStickers()[+b.dataset.custom];
    const blob = await (await fetch(src)).blob();
    try { await uploadAndSend(blob, 'png', 'image', 'Sticker'); } catch (e) { alert(e.message); }
  });
  $('stickerPhoto').onchange = () => {
    const f = $('stickerPhoto').files[0]; if (!f) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const side = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      const list = customStickers(); list.unshift(c.toDataURL('image/png'));
      localStorage.setItem('ir_custom_stickers', JSON.stringify(list.slice(0, 24)));
      stickerPacks();
    };
    img.src = URL.createObjectURL(f);
  };
}
function avatarMaker() {
  const faces = ['😀','😎','🧕','👳','👩','👨','🧑','👧','👦','🦸'];
  const bgs = ['#0b7a6e','#25d366','#f59e0b','#ec4899','#6366f1','#0ea5e9'];
  let face = faces[0], bg = bgs[0];
  const el = sheet(`<h3>Avatar maker</h3>
    <div id="avatarPrev" class="avatar-preview">${face}</div>
    <div class="sticker-grid">${faces.map(f => `<button type="button" data-face="${f}">${f}</button>`).join('')}</div>
    <div class="row">${bgs.map(c => `<button type="button" class="bg-dot" data-bg="${c}" style="background:${c}" aria-label="background"></button>`).join('')}</div>
    <button type="button" class="primary wide" id="avatarSend">Send avatar</button>
    <button type="button" class="ghost wide" id="avatarUse">Use as my profile photo</button>
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  const prev = () => { $('avatarPrev').textContent = face; $('avatarPrev').style.background = bg; };
  prev();
  el.querySelectorAll('[data-face]').forEach(b => b.onclick = () => { face = b.dataset.face; prev(); });
  el.querySelectorAll('[data-bg]').forEach(b => b.onclick = () => { bg = b.dataset.bg; prev(); });
  const makeBlob = () => new Promise(res => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d');
    x.fillStyle = bg; x.beginPath(); x.arc(128, 128, 128, 0, 7); x.fill();
    x.font = '150px serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(face, 128, 138);
    c.toBlob(res, 'image/png');
  });
  $('avatarSend').onclick = async () => {
    closeSheet();
    try { await uploadAndSend(await makeBlob(), 'png', 'image', 'Avatar'); } catch (e) { alert(e.message); }
  };
  $('avatarUse').onclick = async () => {
    try {
      const blob = await makeBlob();
      const path = `${me().id}/avatar-${Date.now()}.png`;
      const { error } = await sb().storage.from('media').upload(path, blob, { contentType: 'image/png' });
      if (error) throw error;
      const url = await IR().signedUrl(path);
      const up = await sb().from('profiles').update({ avatar_url: url }).eq('id', me().id);
      if (up.error) throw up.error;
      me().avatar_url = url;
      closeSheet(); alert('Profile photo updated ✓'); IR().refresh();
    } catch (e) { alert(e.message); }
  };
}

// ------------------------------------------------------------ live location
let liveLocTimer = null;
function liveLocation() {
  const el = sheet(`<h3>Share live location</h3>
    <p class="note">Your location updates in this chat for 15 minutes. You can stop any time.</p>
    <button type="button" class="primary wide" id="liveLocStart">Start 15 minutes</button>
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  $('liveLocStart').onclick = () => {
    closeSheet();
    const send = () => navigator.geolocation.getCurrentPosition(p =>
      window.sendMessage('location', `<span class="ir-ic" data-ic="satellite"></span>LIVE|${p.coords.latitude},${p.coords.longitude}`).catch(() => {}),
      () => { alert('Location not allowed.'); stopLiveLoc(); });
    send();
    stopLiveLoc();
    liveLocTimer = setInterval(send, 60000);
    setTimeout(stopLiveLoc, 15 * 60000);
    const bar = document.createElement('button');
    bar.id = 'liveLocBar'; bar.type = 'button';
    bar.innerHTML = '<span class="ir-ic" data-ic="satellite"></span> Sharing live location — tap to stop';
    bar.onclick = stopLiveLoc;
    document.body.appendChild(bar);
  };
}
function stopLiveLoc() {
  clearInterval(liveLocTimer); liveLocTimer = null;
  const bar = $('liveLocBar'); if (bar) bar.remove();
}

// ------------------------------------------------------------ message rendering
const prevAfter = window.irAfterMessages;
window.irAfterMessages = msgs => {
  if (prevAfter) prevAfter(msgs);
  enhanceMessages(msgs || []);
};
function deletedForMe() { try { return JSON.parse(localStorage.getItem('ir_deleted_me') || '[]'); } catch { return []; } }
function starred() { try { return JSON.parse(localStorage.getItem('ir_starred') || '[]'); } catch { return []; } }
function pinnedMsg() { try { return JSON.parse(localStorage.getItem('ir_pinned_msg') || '{}'); } catch { return {}; } }
function enhanceMessages(msgs) {
  const byId = {}; msgs.forEach(m => byId[m.id] = m);
  const del = deletedForMe(), star = starred();
  document.querySelectorAll('.msg[data-mid]').forEach(el => {
    const m = byId[el.dataset.mid]; if (!m) return;
    if (del.includes(m.id)) { el.remove(); return; }
    const rawBody = m.body || '';
    const body = rawBody.startsWith('↩ ') && rawBody.includes('\n---\n')
      ? rawBody.slice(rawBody.indexOf('\n---\n') + 5) : rawBody;
    // special encoded bodies
    if (body.startsWith('<span class="ir-ic" data-ic="poll"></span>POLL|')) {
      try {
        const p = JSON.parse(body.slice(body.indexOf('|') + 1));
        el.querySelector('.quote')?.remove();
        el.childNodes.forEach(n => { if (n.nodeType === 3) n.remove(); });
        const box = document.createElement('div');
        box.className = 'poll-box'; box.dataset.mid = m.id;
        box.innerHTML = `<b><span class="ir-ic" data-ic="poll"></span> ${esc(p.q)}</b>` + p.opts.map((o, i) =>
          `<button type="button" class="poll-opt-btn" data-poll-opt="${i}" onclick="irVotePoll('${m.id}',${i})">
             <span class="poll-bar"></span><span class="poll-label">${esc(o)}</span><span class="poll-n"></span></button>`).join('') +
          `<small class="poll-total"></small>`;
        el.insertBefore(box, el.querySelector('.mtime'));
        renderPollCounts(box);
      } catch {}
    } else if (body.startsWith('<span class="ir-ic" data-ic="event"></span>EVENT|')) {
      try {
        const ev = JSON.parse(body.slice(body.indexOf('|') + 1));
        el.childNodes.forEach(n => { if (n.nodeType === 3) n.remove(); });
        const box = document.createElement('div');
        box.className = 'event-box';
        const my = localStorage.getItem('ir_rsvp_' + m.id);
        box.innerHTML = `<b><span class="ir-ic" data-ic="event"></span> ${esc(ev.name)}</b><br>${esc(new Date(ev.when).toLocaleString())}` +
          (ev.place ? `<br><span class="ir-ic" data-ic="location"></span> ${esc(ev.place)}` : '') + (ev.desc ? `<br>${esc(ev.desc)}` : '') +
          `<div class="row"><button type="button" class="small ${my === 'yes' ? 'primary' : 'ghost'}" onclick="irRsvp('${m.id}','yes')">Going</button>
           <button type="button" class="small ${my === 'no' ? 'primary' : 'ghost'}" onclick="irRsvp('${m.id}','no')">Not going</button></div>`;
        el.insertBefore(box, el.querySelector('.mtime'));
      } catch {}
    } else if (body.startsWith('<span class="ir-ic" data-ic="contact"></span>CONTACT|')) {
      try {
        const c = JSON.parse(body.slice(body.indexOf('|') + 1));
        el.childNodes.forEach(n => { if (n.nodeType === 3) n.remove(); });
        const box = document.createElement('div');
        box.className = 'contact-box';
        box.innerHTML = `<b><span class="ir-ic" data-ic="contact"></span> ${esc(c.name)}</b><br><small>@${esc(c.username)}${c.phone ? ' · +' + esc(c.phone) : ''}</small>
          <div class="row"><button type="button" class="small primary" data-u="${esc(c.username)}" onclick="irHandleProfileLink && irHandleProfileLink('?u=' + encodeURIComponent(this.dataset.u))">Message / Add</button></div>`;
        el.insertBefore(box, el.querySelector('.mtime'));
      } catch {}
    } else if (body.startsWith('<span class="ir-ic" data-ic="gif"></span>GIF|')) {
      el.childNodes.forEach(n => { if (n.nodeType === 3) n.remove(); });
      const s = document.createElement('span');
      s.className = 'gif-anim'; s.textContent = body.slice(body.indexOf('|') + 1);
      el.insertBefore(s, el.querySelector('.mtime'));
    } else if (body.startsWith('<span class="ir-ic" data-ic="doc"></span>DOC|') && m.media_path) {
      const [, name, size] = body.split('|');
      el.childNodes.forEach(n => { if (n.nodeType === 3) n.remove(); });
      const box = document.createElement('div');
      box.className = 'doc-box';
      box.innerHTML = `<span class="ir-ic" data-ic="doc"></span> <b>${esc(name || 'Document')}</b> <small>${size ? Math.round(size / 1024) + ' KB' : ''}</small>
        <button type="button" class="small primary">Download</button>`;
      box.querySelector('button').onclick = async () => {
        const url = await IR().signedUrl(m.media_path);
        if (url) window.open(url, '_blank');
      };
      el.insertBefore(box, el.querySelector('.mtime'));
    } else if (m.kind === 'video' && m.media_path &&
        !(body.startsWith('<span class="ir-ic" data-ic="eye"></span>1|') &&
          m.sender_id !== me().id && !localStorage.getItem('ir_vo_seen_' + m.id))) {
      IR().signedUrl(m.media_path).then(url => {
        if (!url || el.querySelector('video')) return;
        const v = document.createElement('video');
        v.controls = true; v.playsInline = true; v.src = url; v.className = 'msg-video';
        el.insertBefore(v, el.querySelector('.mtime'));
      });
    }
    // view once media
    if (body.startsWith('<span class="ir-ic" data-ic="eye"></span>1|') && (m.kind === 'image' || m.kind === 'video' || m.kind === 'voice')) {
      const seenKey = 'ir_vo_seen_' + m.id;
      const mine = m.sender_id === me().id;
      if (!mine && localStorage.getItem(seenKey)) {
        el.innerHTML = '<i><span class="ir-ic" data-ic="eye"></span> View once — opened</i>';
      } else if (!mine) {
        const media = el.querySelector('.voice-player,img,video,audio');
        if (media) media.style.display = 'none';
        el.querySelectorAll('img,video,audio').forEach(x => x.style.display = 'none');
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'primary small';
        btn.innerHTML = '<span class="ir-ic" data-ic="eye"></span> View once — tap to open';
        btn.onclick = () => {
          localStorage.setItem(seenKey, '1');
          btn.remove();
          if (media) {
            media.style.display = '';
            el.querySelectorAll('img,video,audio').forEach(x => x.style.display = '');
            if (m.kind === 'video' && m.media_path && !el.querySelector('video')) {
              IR().signedUrl(m.media_path).then(url => {
                if (!url) return;
                const v = document.createElement('video');
                v.controls = true; v.playsInline = true; v.autoplay = true;
                v.src = url; v.className = 'msg-video';
                el.insertBefore(v, el.querySelector('.mtime'));
              });
            }
            setTimeout(() => { el.innerHTML = '<i><span class="ir-ic" data-ic="eye"></span> View once — opened</i>'; }, 15000);
          }
          alert('View once: it hides after 15 seconds. IR Call cannot stop screenshots.');
        };
        el.insertBefore(btn, el.querySelector('.mtime'));
      }
    }
    // @mention highlight
    if (me() && body.includes('@' + (me().username || '\0'))) el.classList.add('mentioned');
    if (star.includes(m.id)) el.classList.add('starred');
    // hover react button (Web behaviour; long-press still works on phone)
    if (!el.querySelector('.msg-react-btn')) {
      const rb = document.createElement('button');
      rb.type = 'button'; rb.className = 'msg-react-btn'; rb.textContent = '☺';
      rb.setAttribute('aria-label', 'React');
      rb.onclick = e => { e.stopPropagation(); if (window.irOpenMsgMenu) irOpenMsgMenu(el); };
      el.appendChild(rb);
    }
    // tools menu button
    if (!el.querySelector('.msg-tools-btn')) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'msg-tools-btn'; b.textContent = '⋯';
      b.setAttribute('aria-label', 'Message options');
      b.onclick = e => { e.stopPropagation(); msgToolsMenu(m, el); };
      el.appendChild(b);
    }
  });
  loadPollVotes(msgs.filter(m => (m.body || '').startsWith('<span class="ir-ic" data-ic="poll"></span>POLL|')).map(m => m.id));
  showPinnedBanner();
}
function showPinnedBanner() {
  const chat = IR().currentChat; if (!chat) return;
  const pin = pinnedMsg()[chat.id];
  let bar = $('pinnedMsgBar');
  if (!pin) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'pinnedMsgBar';
    const msgs = $('messages'); msgs.parentNode.insertBefore(bar, msgs);
  }
  bar.innerHTML = `<span class="ir-ic" data-ic="pin"></span> <span class="grow">${esc(pin.text.slice(0, 80))}</span>
    <button type="button" class="iconbtn" onclick="irUnpinMsg()">✕</button>`;
}
window.irUnpinMsg = () => {
  const pins = pinnedMsg(); delete pins[IR().currentChat.id];
  localStorage.setItem('ir_pinned_msg', JSON.stringify(pins));
  showPinnedBanner();
};
function msgToolsMenu(m, el) {
  const mine = m.sender_id === me().id;
  const ageMin = (Date.now() - new Date(m.created_at)) / 60000;
  const sheetEl = sheet(`<h3>Message</h3>
    <button type="button" class="tools-row" data-a="copy">📋 Copy</button>
    <button type="button" class="tools-row" data-a="star"><span class="ir-ic" data-ic="star"></span> ${starred().includes(m.id) ? 'Unstar' : 'Star'}</button>
    <button type="button" class="tools-row" data-a="pin"><span class="ir-ic" data-ic="pin"></span> Pin in chat</button>
    ${mine && ageMin <= 15 && m.kind === 'text' ? '<button type="button" class="tools-row" data-a="edit">✏️ Edit (15 min limit)</button>' : ''}
    <button type="button" class="tools-row" data-a="delme"><span class="ir-ic" data-ic="trash"></span> Delete for me</button>
    ${mine ? '<button type="button" class="tools-row danger-text" data-a="delevery"><span class="ir-ic" data-ic="trash"></span> Delete for everyone</button>' : ''}
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
  sheetEl.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    const a = b.dataset.a; closeSheet();
    if (a === 'copy') { await navigator.clipboard.writeText(m.body || '').catch(() => {}); alert('Copied ✓'); }
    else if (a === 'star') {
      let s = starred();
      s = s.includes(m.id) ? s.filter(x => x !== m.id) : [...s, m.id];
      localStorage.setItem('ir_starred', JSON.stringify(s));
      IR().loadMessages();
    } else if (a === 'pin') {
      const pins = pinnedMsg();
      pins[IR().currentChat.id] = { id: m.id, text: m.body || 'Message' };
      localStorage.setItem('ir_pinned_msg', JSON.stringify(pins));
      showPinnedBanner();
    } else if (a === 'edit') {
      const text = prompt('Edit message', m.body || '');
      if (text == null || !text.trim()) return;
      const { error } = await sb().from('messages')
        .update({ body: text.trim(), edited_at: new Date().toISOString() }).eq('id', m.id);
      if (error) alert(error.message); else IR().loadMessages();
    } else if (a === 'delme') {
      const d = deletedForMe(); d.push(m.id);
      localStorage.setItem('ir_deleted_me', JSON.stringify(d));
      el.remove();
    } else if (a === 'delevery') {
      if (!confirm('Delete for everyone?')) return;
      let { error } = await sb().from('messages').update({ deleted: true, body: '' }).eq('id', m.id);
      if (error) ({ error } = await sb().from('messages').delete().eq('id', m.id));
      if (error) alert(error.message); else IR().loadMessages();
    }
  });
}
window.irStarredList = () => {
  const s = starred();
  sheet(`<h3><span class="ir-ic" data-ic="star"></span> Starred messages</h3><p class="note">${s.length} starred on this phone. Open a chat to see them marked <span class="ir-ic" data-ic="star"></span>.</p>
    <button type="button" class="ghost wide" onclick="irCloseTools()">Close</button>`);
};

// ------------------------------------------------------------ mentions
function mentionAutocomplete() {
  const input = $('messageText'); if (!input) return;
  input.addEventListener('input', () => {
    const chat = IR().currentChat;
    const m = input.value.match(/@([\w.]*)$/);
    let box = $('mentionBox');
    if (!m || !chat || chat.type !== 'group') { if (box) box.hidden = true; return; }
    const q = m[1].toLowerCase();
    const members = (chat.memberProfiles || []).filter(u =>
      u.id !== me().id && ((u.username || '').toLowerCase().startsWith(q) ||
        IR().nameOf(u).toLowerCase().includes(q)));
    if (!members.length) { if (box) box.hidden = true; return; }
    if (!box) {
      box = document.createElement('div'); box.id = 'mentionBox';
      input.parentNode.parentNode.insertBefore(box, input.parentNode);
    }
    box.hidden = false;
    box.innerHTML = members.map(u =>
      `<button type="button" data-u="${esc(u.username || '')}">${IR().avatarHtml(IR().nameOf(u))}<span class="grow"><b>${esc(IR().nameOf(u))}</b><small>@${esc(u.username || '')}</small></span></button>`).join('');
    box.querySelectorAll('[data-u]').forEach(b => b.onclick = () => {
      input.value = input.value.replace(/@([\w.]*)$/, '@' + b.dataset.u + ' ');
      box.hidden = true; input.focus();
    });
  });
}
const prevAfterSend = window.irAfterSend;
window.irAfterSend = (kind, body) => {
  if (prevAfterSend) prevAfterSend(kind, body);
  if (kind !== 'text') return;
  const chat = IR().currentChat; if (!chat) return;
  (chat.memberProfiles || []).forEach(u => {
    if (u.id !== me().id && u.username && String(body).includes('@' + u.username) && window.irPushNotify)
      irPushNotify(u.id, 'IR Call', IR().nameOf(me()) + ' mentioned you', 'mention');
  });
};

// ------------------------------------------------------------ voice recorder
let rec = null;
function voiceBar(html) {
  let bar = $('voiceRecBar');
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'voiceRecBar';
    const ib = $('inputBar'); ib.parentNode.insertBefore(bar, ib);
  }
  bar.innerHTML = html; bar.hidden = false;
  return bar;
}
function voiceToast(text) {
  let el = $('voiceToast');
  if (!el) { el = document.createElement('div'); el.id = 'voiceToast'; document.body.appendChild(el); }
  el.textContent = text; el.hidden = false;
  clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 4200);
}
window.irVoiceToast = voiceToast;
// Pure tap/hold decision, unit-testable: quick tap locks (tap-to-record),
// long hold release goes to preview, tap while locked stops to preview.
window.irVoiceTapDecision = (downAt, upAt, locked) => {
  if (locked) return 'stop-preview';
  return (upAt - downAt) < 450 ? 'lock' : 'preview';
};
function pickVoiceMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const cands = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/aac'];
  for (const c of cands) { try { if (MediaRecorder.isTypeSupported(c)) return c; } catch {} }
  return ''; // browser default
}
let recStarting = false, recPendingLock = false;
async function startRecording(locked) {
  if (rec || recStarting) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    voiceToast('Voice recording is not supported in this browser.'); return;
  }
  recStarting = true; recPendingLock = !!locked;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = pickVoiceMime();
    let mr;
    try { mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); }
    catch { mr = new MediaRecorder(stream); }
    rec = { mr, stream, chunks: [], locked: !!locked || recPendingLock, started: Date.now(), pausedAt: 0, blob: null };
    mr.ondataavailable = e => { if (e.data && e.data.size) rec.chunks.push(e.data); };
    mr.onerror = () => voiceToast('Recording failed on this phone. Try again.');
    mr.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      if (!rec) return;
      const rawType = (mr.mimeType || mime || 'audio/webm').split(';')[0];
      const type = rawType === 'audio/x-m4a' || rawType === 'audio/aac' ? 'audio/mp4' : rawType;
      rec.blob = new Blob(rec.chunks, { type });
      rec.ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : type.includes('mpeg') ? 'mp3' : 'webm';
      const secs = (Date.now() - rec.started - rec.pausedAt) / 1000;
      if (!rec.blob.size || secs < 0.4) {
        rec = null; const b = $('voiceRecBar'); if (b) b.hidden = true;
        voiceToast('Too short — hold the mic or tap it, speak, then tap send.');
        return;
      }
      showPreview();
    };
    mr.start(250);
    showRecording();
  } catch (e) {
    voiceToast(e && e.name === 'NotAllowedError'
      ? 'Microphone permission is off. Allow microphone for IR Call in phone Settings, then try again.'
      : 'Microphone could not start: ' + ((e && e.message) || e));
  } finally { recStarting = false; }
}
const recDots = () => '<span class="rec-dots">' + Array.from({length:28},(_,i)=>`<i style="animation-delay:${(i%7)*0.12}s"></i>`).join('') + '</span>';
const voBtnHtml = () => `<button type="button" id="recVo" class="rec-vo ${viewOnceNext?'on':''}" aria-label="View once" title="View once">1</button>`;
function bindVoBtn() { const b=$('recVo'); if(b) b.onclick=()=>{ viewOnceNext=!viewOnceNext; b.classList.toggle('on',viewOnceNext); }; }
function showRecording() {
  const bar = voiceBar(`<div class="rec-top"><span id="recTime">0:00</span>${recDots()}${voBtnHtml()}</div>
    <div class="rec-bottom">
     <button type="button" class="rec-trash" id="recCancel" aria-label="Delete recording"><svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M6 7h12l-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7zm3-4h6l1 2h4v2H4V5h4l1-2z"/></svg></button>
     <button type="button" class="rec-pause-pill" id="recPause"><span class="rec-pause-ic">❚❚</span> Pause</button>
     <button type="button" class="rec-send" id="recStop" aria-label="Send voice message"><svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M3 20v-6l8-2-8-2V4l19 8-19 8z"/></svg></button>
    </div>
    <div class="rec-hint">${rec.locked ? 'Locked' : 'Slide up to lock · slide left to cancel'}</div>`);
  bindVoBtn();
  const upd=()=>{ const el=$('recTime'); if(!el||!rec) return;
    const s=Math.floor((Date.now()-rec.started-rec.pausedAt)/1000);
    el.textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0'); };
  upd(); rec.timer=setInterval(upd,250);
  $('recPause').onclick=()=>{
    if(rec.mr.state==='recording'){ rec.mr.pause(); rec.pauseStart=Date.now(); $('recPause').innerHTML='<span class="rec-pause-ic">▶</span> Resume'; bar.classList.add('paused'); }
    else if(rec.mr.state==='paused'){ rec.mr.resume(); rec.pausedAt+=Date.now()-rec.pauseStart; $('recPause').innerHTML='<span class="rec-pause-ic">❚❚</span> Pause'; bar.classList.remove('paused'); }
  };
  $('recCancel').onclick=cancelRecording;
  $('recStop').onclick=()=>{ rec.autoSend=true; clearInterval(rec.timer); rec.mr.stop(); };
}
function showPreview() {
  if (!rec || !rec.blob) return;
  if (rec.autoSend) { const {blob,ext}=rec; rec=null; const b=$('voiceRecBar'); if(b)b.hidden=true;
    uploadAndSend(blob,ext,'voice',(viewOnceNext?'<span class="ir-ic" data-ic="eye"></span>1|':'')+'Voice message').then(()=>{viewOnceNext=false;}).catch(e=>voiceToast('Voice send failed: '+e.message)); return; }
  const url = URL.createObjectURL(rec.blob);
  const secs = Math.max(1, Math.round((Date.now()-rec.started-rec.pausedAt)/1000));
  const bar = voiceBar(`<audio id="recAudio" src="${url}"></audio>
    <div class="rec-top"><button type="button" class="rec-play" id="recPlay" aria-label="Play">▶</button><span id="recTime">0:${String(secs%60).padStart(2,'0')}</span>${recDots()}${voBtnHtml()}</div>
    <div class="rec-bottom">
     <button type="button" class="rec-trash" id="recDiscard" aria-label="Delete recording"><svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M6 7h12l-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7zm3-4h6l1 2h4v2H4V5h4l1-2z"/></svg></button>
     <button type="button" class="rec-pause-pill" id="recPause"><span class="rec-pause-ic">❚❚</span> Pause</button>
     <button type="button" class="rec-send" id="recSend" aria-label="Send voice message"><svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor"><path d="M3 20v-6l8-2-8-2V4l19 8-19 8z"/></svg></button>
    </div>`);
  bindVoBtn();
  const au=$('recAudio');
  $('recPlay').onclick=()=>{ if(au.paused){au.play();$('recPlay').textContent='❚❚';}else{au.pause();$('recPlay').textContent='▶';} };
  au.onended=()=>{ $('recPlay').textContent='▶'; };
  $('recPause').onclick=()=>{ au.pause(); $('recPlay').textContent='▶'; };
  $('recDiscard').onclick=()=>{ rec=null; bar.hidden=true; };
  $('recSend').onclick=async()=>{ const {blob,ext}=rec; rec=null; bar.hidden=true;
    try{ await uploadAndSend(blob,ext,'voice',(viewOnceNext?'<span class="ir-ic" data-ic="eye"></span>1|':'')+'Voice message'); viewOnceNext=false; }
    catch(e){ voiceToast('Voice send failed: '+e.message); } };
}
function cancelRecording() {
  if (!rec) return;
  clearInterval(rec.timer);
  const mr = rec.mr, stream = rec.stream; rec = null;
  try { mr.onstop = () => {}; if (mr.state !== 'inactive') mr.stop(); } catch {}
  try { stream.getTracks().forEach(tr => tr.stop()); } catch {}
  const bar = $('voiceRecBar'); if (bar) bar.hidden = true;
}
function bindVoiceButton() {
  const btn = $('voiceMsgBtn'); if (!btn) return;
  let startY = 0, startX = 0, holding = false, downAt = 0;
  btn.onclick = e => e.preventDefault();
  btn.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (rec && rec.locked) { // tap again while tap-recording -> preview
      clearInterval(rec.timer); if (rec.mr.state !== 'inactive') rec.mr.stop();
      return;
    }
    if (rec || recStarting) return;
    holding = true; downAt = Date.now(); startY = e.clientY; startX = e.clientX;
    startRecording(false);
  });
  btn.addEventListener('pointermove', e => {
    if (!holding) return;
    if (startY - e.clientY > 70) { recPendingLock = true; if (rec && !rec.locked) { rec.locked = true; showRecording(); } }
    if (startX - e.clientX > 90) { holding = false; recPendingLock = false; cancelRecording(); }
  });
  const release = () => {
    if (!holding) return;
    holding = false;
    const decision = window.irVoiceTapDecision(downAt, Date.now(), false);
    if (decision === 'lock') {
      // Tap-to-record: keep recording hands-free until send/trash/mic tap.
      recPendingLock = true;
      if (rec) { rec.locked = true; showRecording(); }
      return;
    }
    if (rec && !rec.locked && rec.mr.state !== 'inactive') {
      clearInterval(rec.timer); rec.mr.stop(); // hold release -> preview
    } else if (!rec && recStarting) {
      recPendingLock = true; // permission took long; lock when it starts
    }
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
}
// ------------------------------------------------------------ group voice chat room
let vc = null;
window.irVoiceChat = async () => {
  const chat = IR().currentChat;
  if (!chat || chat.type !== 'group') { alert('Open a group chat first, then tap Voice chat. Nobody gets a ring — members join when they want.'); return; }
  if (vc) { showVoiceChat(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    vc = { stream, peers: {}, members: {}, muted: false, convId: chat.id };
    showVoiceChat();
    (chat.memberProfiles || []).filter(u => u.id !== me().id).forEach(u =>
      window.__irCall.signal(u.id, 'vc-join', { convId: chat.id }).catch(() => {}));
    window.sendMessage('text', '<span class="ir-ic" data-ic="mic"></span> Voice chat started — open this group and tap ＋ → Voice chat to join (no ring).').catch(() => {});
  } catch { alert('Microphone not allowed.'); }
};
function showVoiceChat() {
  const chat = IR().currentChat;
  const names = [IR().nameOf(me()) + ' (you)', ...Object.values(vc.members)];
  const el = sheet(`<h3><span class="ir-ic" data-ic="mic"></span> Voice chat</h3>
    <p class="note">${esc(chat ? chat.name || 'Group' : '')} · no ring, join/leave any time</p>
    <div id="vcMembers">${names.map(n => `<div class="item">${IR().avatarHtml(n)}<span class="grow"><b>${esc(n)}</b></span>🔊</div>`).join('')}</div>
    <div id="vcAudios"></div>
    <div class="row">
      <button type="button" class="ghost" id="vcMute">${vc.muted ? '🔇 Unmute' : '<span class="ir-ic" data-ic="mic"></span> Mute'}</button>
      <button type="button" class="danger" id="vcLeave">Leave</button>
    </div>`);
  $('vcMute').onclick = () => {
    vc.muted = !vc.muted;
    vc.stream.getAudioTracks().forEach(t => t.enabled = !vc.muted);
    showVoiceChat();
  };
  $('vcLeave').onclick = leaveVoiceChat;
  return el;
}
function leaveVoiceChat() {
  if (!vc) return;
  const chat = IR().currentChat;
  if (chat) (chat.memberProfiles || []).filter(u => u.id !== me().id).forEach(u =>
    window.__irCall.signal(u.id, 'vc-leave', { convId: vc.convId }).catch(() => {}));
  Object.values(vc.peers).forEach(pc => pc.close());
  vc.stream.getTracks().forEach(t => t.stop());
  const box = $('vcAudioBox'); if (box) box.remove();
  vc = null; closeSheet();
}
function vcPeer(userId, label) {
  if (vc.peers[userId]) return vc.peers[userId];
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  vc.peers[userId] = pc;
  vc.stream.getTracks().forEach(t => pc.addTrack(t, vc.stream));
  pc.onicecandidate = e => { if (e.candidate) window.__irCall.signal(userId, 'vc-ice', e.candidate).catch(() => {}); };
  pc.ontrack = e => {
    // Persistent audio elements OUTSIDE the sheet: re-rendering the
    // member list used to wipe them, so the second joiner heard nothing.
    let box = $('vcAudioBox');
    if (!box) { box = document.createElement('div'); box.id = 'vcAudioBox';
      box.style.display = 'none'; document.body.appendChild(box); }
    let a = box.querySelector('audio[data-uid="' + userId + '"]');
    if (!a) { a = document.createElement('audio'); a.dataset.uid = userId;
      a.autoplay = true; a.playsInline = true; box.appendChild(a); }
    a.srcObject = e.streams[0]; a.play().catch(() => {});
  };
  vc.members[userId] = label;
  if (!$('toolsSheet').hidden) showVoiceChat();
  return pc;
}
const prevExtra = window.irExtraSignal;
window.irExtraSignal = async s => {
  if (s.type === 'poll-vote') {
    const votes = pollVotes();
    votes[s.payload.mid] = votes[s.payload.mid] || {};
    votes[s.payload.mid][s.from] = s.payload.idx;
    localStorage.setItem('ir_poll_votes', JSON.stringify(votes));
    document.querySelectorAll('.poll-box').forEach(renderPollCounts);
    return true;
  }
  if (s.type && s.type.startsWith('vc-')) {
    if (s.type === 'vc-join') {
      if (vc && vc.convId === s.payload.convId) {
        const pc = vcPeer(s.from, s.fromName || 'Friend');
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await window.__irCall.signal(s.from, 'vc-offer', { type: offer.type, sdp: offer.sdp });
      } else if (window.irNotify) irNotify('<span class="ir-ic" data-ic="mic"></span> Voice chat', (s.fromName || 'Someone') + ' started a voice chat in your group');
      return true;
    }
    if (!vc) return true;
    if (s.type === 'vc-offer') {
      const pc = vcPeer(s.from, s.fromName || 'Friend');
      await pc.setRemoteDescription(new RTCSessionDescription(s.payload));
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      await window.__irCall.signal(s.from, 'vc-answer', { type: ans.type, sdp: ans.sdp });
    } else if (s.type === 'vc-answer' && vc.peers[s.from]) {
      await vc.peers[s.from].setRemoteDescription(new RTCSessionDescription(s.payload));
    } else if (s.type === 'vc-ice' && vc.peers[s.from]) {
      try { await vc.peers[s.from].addIceCandidate(new RTCIceCandidate(s.payload)); } catch {}
    } else if (s.type === 'vc-leave') {
      if (vc.peers[s.from]) { vc.peers[s.from].close(); delete vc.peers[s.from]; }
      const ab = $('vcAudioBox');
      if (ab) { const el = ab.querySelector('audio[data-uid="' + s.from + '"]');
        if (el) el.remove(); }
      delete vc.members[s.from];
      if (!$('toolsSheet').hidden) showVoiceChat();
    }
    return true;
  }
  return prevExtra ? prevExtra(s) : false;
};

// ------------------------------------------------------------ init

// ------------------------------------------------------------ emoji panel
const EMOJI_CATS = [
 ['Smileys & People','😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥸 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 ☹️ 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 👹 👺 🤡 💩 👻 💀 ☠️ 👽 👾 🤖 🎃 😺 😸 😹 😻 😼 😽 🙀 😿 😾 👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 🖕 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾 🦿 🦵 🦶 👂 🦻 👃 🧠 🫀 🫁 🦷 🦴 👀 👁️ 👅 👄 💋 🩸'],
 ['Animals & Nature','🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐒 🐔 🐧 🐦 🐤 🐣 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🪱 🐛 🦋 🐌 🐞 🐜 🪰 🪲 🪳 🦟 🦗 🕷️ 🦂 🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🦧 🐘 🦛 🦏 🐪 🐫 🦒 🦘 🐃 🐂 🐄 🐎 🐖 🐏 🐑 🦙 🐐 🦌 🐕 🐩 🦮 🐕‍🦺 🐈 🐈‍⬛ 🪶 🐓 🦃 🦤 🦚 🦜 🦢 🦩 🕊️ 🐇 🦝 🦨 🦡 🦫 🦦 🦥 🐁 🐀 🐿️ 🦔 🌵 🎄 🌲 🌳 🌴 🪵 🌱 🌿 ☘️ 🍀 🎍 🪴 🎋 🍃 🍂 🍁 🍄 🐚 🪨 🌾 💐 🌷 🌹 🥀 🌺 🌸 🌼 🌻 🌞 🌝 🌛 🌜 🌚 🌕 🌖 🌗 🌘 🌑 🌒 🌓 🌔 🌙 🌎 🌍 🌏 🪐 💫 ⭐ 🌟 ✨ ⚡ ☄️ 💥 🔥 🌪️ 🌈 ☀️ 🌤️ ⛅ 🌥️ ☁️ 🌦️ 🌧️ ⛈️ 🌩️ 🌨️ ❄️ ☃️ ⛄ 🌬️ 💨 💧 💦 ☔ ☂️ 🌊 🌫️'],
 ['Food & Drink','🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🫒 🧄 🧅 🥔 🍠 🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧈 🥞 🧇 🥓 🥩 🍗 🍖 🦴 🌭 🍔 🍟 🍕 🫓 🥪 🥙 🧆 🌮 🌯 🫔 🥗 🥘 🫕 🥫 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🦪 🍤 🍙 🍚 🍘 🍥 🥠 🥮 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 🍼 ☕ 🍵 🧃 🥤 🧋 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊 🥄 🍴 🍽️ 🥣 🥡 🥢 🧂'],
 ['Activities','⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🥏 🎱 🪀 🏓 🏸 🏒 🏑 🥍 🏏 🪃 🥅 ⛳ 🪁 🏹 🎣 🤿 🥊 🥋 🎽 🛹 🛼 🛷 ⛸️ 🥌 🎿 ⛷️ 🏂 🪂 🏋️ 🤼 🤸 ⛹️ 🤺 🤾 🏌️ 🏇 🧘 🏄 🏊 🤽 🚣 🧗 🚵 🚴 🏆 🥇 🥈 🥉 🏅 🎖️ 🏵️ 🎗️ 🎫 🎟️ 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🪘 🎷 🎺 🪗 🎸 🪕 🎻 🎲 ♟️ 🎯 🎳 🎮 🎰 🧩'],
 ['Travel & Places','🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🦽 🦼 🛴 🚲 🛵 🏍️ 🛺 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 🛩️ 💺 🛰️ 🚀 🛸 🚁 🛶 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ 🪝 ⛽ 🚧 🚦 🚥 🗺️ 🗿 🗽 🗼 🏰 🏯 🏟️ 🎡 🎢 🎠 ⛲ ⛱️ 🏖️ 🏝️ 🏜️ 🌋 ⛰️ 🏔️ 🗻 🏕️ ⛺ 🏠 🏡 🏘️ 🏚️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ ⛪ 🕌 🕍 🛕 🕋 ⛩️ 🛤️ 🛣️ 🗾 🎑 🏞️ 🌅 🌄 🌠 🎇 🎆 🌇 🌆 🏙️ 🌃 🌌 🌉 🌁'],
 ['Objects','⌚ 📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 🖲️ 🕹️ 🗜️ 💽 💾 💿 📀 📼 📷 📸 📹 🎥 📽️ 🎞️ 📞 ☎️ 📟 📠 📺 📻 🎙️ 🎚️ 🎛️ 🧭 ⏱️ ⏲️ ⏰ 🕰️ ⌛ ⏳ 📡 🔋 🔌 💡 🔦 🕯️ 🪔 🧯 🛢️ 💸 💵 💴 💶 💷 🪙 💰 💳 💎 ⚖️ 🪜 🧰 🔧 🔨 ⚒️ 🛠️ ⛏️ 🔩 ⚙️ 🧱 ⛓️ 🧲 🔫 💣 🧨 🪓 🔪 🗡️ ⚔️ 🛡️ 🚬 ⚰️ 🪦 ⚱️ 🏺 🔮 📿 🧿 💈 ⚗️ 🔭 🔬 🕳️ 🩹 🩺 💊 💉 🩸 🧬 🦠 🧫 🧪 🌡️ 🧹 🪠 🧺 🧻 🚽 🚰 🚿 🛁 🛀 🧼 🪥 🪒 🧽 🪣 🧴 🛎️ 🔑 🗝️ 🚪 🪑 🛏️ 🛋️ 🪞 🪟 🧳 🛍️ 🛒 🎁 🎈 🎏 🎀 🪄 🪅 🎊 🎉 🎎 🏮 🎐 🧧 ✉️ 📩 📨 📧 💌 📥 📤 📦 🏷️ 📪 📫 📬 📭 📮 📯 📜 📃 📄 📑 🧾 📊 📈 📉 🗒️ 🗓️ 📆 📅 🗑️ 📇 🗃️ 🗳️ 🗄️ 📋 📁 📂 🗂️ 🗞️ 📰 📓 📔 📒 📕 📗 📘 📙 📚 📖 🔖 🧷 🔗 📎 🖇️ 📐 📏 🧮 📌 📍 ✂️ 🖊️ 🖋️ ✒️ 🖌️ 🖍️ 📝 ✏️ 🔍 🔎 🔏 🔐 🔒 🔓'],
 ['Symbols','❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ☮️ ✝️ ☪️ 🕉️ ☸️ ✡️ 🔯 🕎 ☯️ ☦️ 🛐 ⛎ ♈ ♉ ♊ ♋ ♌ ♍ ♎ ♏ ♐ ♑ ♒ ♓ 🆔 ⚛️ 🉑 ☢️ ☣️ 📴 📳 🈶 🈚 🈸 🈺 🈷️ ✴️ 🆚 💮 🉐 ㊙️ ㊗️ 🈴 🈵 🈹 🈲 🅰️ 🅱️ 🆎 🆑 🅾️ 🆘 ❌ ⭕ 🛑 ⛔ 📛 🚫 💯 💢 ♨️ 🚷 🚯 🚳 🚱 🔞 📵 🚭 ❗ ❕ ❓ ❔ ‼️ ⁉️ 🔅 🔆 〽️ ⚠️ 🚸 🔱 ⚜️ 🔰 ♻️ ✅ 🈯 💹 ❇️ ✳️ ❎ 🌐 💠 Ⓜ️ 🌀 💤 🏧 🚾 ♿ 🅿️ 🛗 🈳 🈂️ 🛂 🛃 🛄 🛅 🚹 🚺 🚼 🚻 🚮 🎦 📶 🈁 🔣 ℹ️ 🔤 🔡 🔠 🆖 🆗 🆙 🆒 🆕 🆓 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 🔢 #️⃣ *️⃣ ⏏️ ▶️ ⏸️ ⏯️ ⏹️ ⏺️ ⏭️ ⏮️ ⏩ ⏪ ⏫ ⏬ ◀️ 🔼 🔽 ➡️ ⬅️ ⬆️ ⬇️ ↗️ ↘️ ↙️ ↖️ ↕️ ↔️ ↪️ ↩️ ⤴️ ⤵️ 🔀 🔁 🔂 🔄 🔃 🎵 🎶 ➕ ➖ ➗ ✖️ ♾️ 💲 💱 ™️ ©️ ®️ 👁️‍🗨️ 🔚 🔙 🔛 🔝 🔜 〰️ ➰ ➿ ✔️ ☑️ 🔘 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 🔺 🔻 🔸 🔹 🔶 🔷 🔳 🔲 ▪️ ▫️ ◾ ◽ ◼️ ◻️ 🟥 🟧 🟨 🟩 🟦 🟪 ⬛ ⬜ 🟫'],
 ['Flags','🏁 🚩 🎌 🏴 🏳️ 🏳️‍🌈 🏳️‍⚧️ 🏴‍☠️ 🇧🇩 🇮🇳 🇵🇰 🇮🇹 🇬🇧 🇺🇸 🇨🇦 🇦🇺 🇩🇪 🇫🇷 🇪🇸 🇵🇹 🇳🇱 🇧🇪 🇨🇭 🇦🇹 🇸🇪 🇳🇴 🇩🇰 🇫🇮 🇮🇪 🇬🇷 🇹🇷 🇸🇦 🇦🇪 🇶🇦 🇰🇼 🇴🇲 🇧🇭 🇯🇴 🇱🇧 🇪🇬 🇲🇦 🇩🇿 🇹🇳 🇱🇾 🇸🇩 🇪🇹 🇰🇪 🇳🇬 🇬🇭 🇿🇦 🇨🇳 🇯🇵 🇰🇷 🇮🇩 🇲🇾 🇸🇬 🇹🇭 🇻🇳 🇵🇭 🇲🇲 🇳🇵 🇱🇰 🇦🇫 🇮🇷 🇮🇶 🇾🇪 🇸🇾 🇵🇸 🇮🇱 🇷🇺 🇺🇦 🇵🇱 🇨🇿 🇸🇰 🇭🇺 🇷🇴 🇧🇬 🇭🇷 🇷🇸 🇧🇦 🇦🇱 🇲🇽 🇧🇷 🇦🇷 🇨🇱 🇵🇪 🇨🇴 🇻🇪 🇳🇿']
];
function emojiRecents(){ try{return JSON.parse(localStorage.getItem('ir_emoji_recents')||'[]');}catch{return[];} }
function buildEmojiPanel(){
  const p=$('emojiPanel'); if(!p||p.dataset.built) return; p.dataset.built='1';
  p.innerHTML=`<div class="ep-search"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="epSearch" placeholder="Search emoji"></div>
   <div class="ep-tabs"><button type="button" data-ep="emoji" class="sel" aria-label="Emoji">😊</button><button type="button" data-ep="gif">GIF</button><button type="button" data-ep="sticker" aria-label="Stickers">▦</button><span class="grow"></span><button type="button" id="epClose" aria-label="Close">⌫</button></div>
   <div class="ep-body" id="epBody"></div>
   <div class="ep-cats">${['🕘','😊','🐶','🍔','⚽','🚗','💡','❤️','🏁'].map((c,i)=>`<button type="button" data-cat="${i}">${c}</button>`).join('')}</div>`;
  const body=$('epBody');
  const renderEmoji=(q)=>{
    const rec=emojiRecents();
    let html='';
    if(!q && rec.length) html+=`<div class="ep-head" id="ep-cat-0">Recents</div><div class="ep-grid">${rec.map(e=>`<button type="button" data-em="${e}">${e}</button>`).join('')}</div>`;
    EMOJI_CATS.forEach(([name,list],i)=>{
      const items=list.split(' ').filter(e=>e && (!q || name.toLowerCase().includes(q)));
      if(q && !name.toLowerCase().includes(q)) return;
      html+=`<div class="ep-head" id="ep-cat-${i+1}">${name}</div><div class="ep-grid">${items.map(e=>`<button type="button" data-em="${e}">${e}</button>`).join('')}</div>`;
    });
    body.innerHTML=html||'<p class="empty">No emoji found.</p>';
    body.querySelectorAll('[data-em]').forEach(b=>b.onclick=()=>{
      const inp=$('messageText'); inp.value+=b.dataset.em;
      inp.dispatchEvent(new Event('input',{bubbles:true}));
      let r=emojiRecents().filter(x=>x!==b.dataset.em); r.unshift(b.dataset.em);
      localStorage.setItem('ir_emoji_recents',JSON.stringify(r.slice(0,24)));
    });
  };
  renderEmoji('');
  $('epSearch').addEventListener('input',e=>renderEmoji(e.target.value.trim().toLowerCase()));
  p.querySelectorAll('[data-cat]').forEach(b=>b.onclick=()=>{
    const el=document.getElementById('ep-cat-'+b.dataset.cat);
    if(el) body.scrollTop=el.offsetTop-body.offsetTop;
  });
  $('epClose').onclick=()=>{ p.hidden=true; };
  p.querySelectorAll('[data-ep]').forEach(b=>b.onclick=()=>{
    p.querySelectorAll('[data-ep]').forEach(x=>x.classList.toggle('sel',x===b));
    if(b.dataset.ep==='emoji'){ renderEmoji($('epSearch').value.trim().toLowerCase()); }
    else if(b.dataset.ep==='gif'){
      body.innerHTML=`<div class="ep-head">GIF</div><div class="gif-grid">${GIFS.map(g=>`<button type="button" class="gif-cell" data-g="${g}">${g}</button>`).join('')}</div>`;
      body.querySelectorAll('[data-g]').forEach(x=>x.onclick=async()=>{ p.hidden=true;
        await window.sendMessage('text','<span class="ir-ic" data-ic="gif"></span>GIF|'+x.dataset.g).catch(e=>alert(e.message)); });
    } else {
      body.innerHTML=Object.entries(PACKS).map(([name,list])=>`<div class="ep-head">${name}</div><div class="ep-grid ep-stickers">${list.map(s=>`<button type="button" data-st="${s}">${s}</button>`).join('')}</div>`).join('');
      body.querySelectorAll('[data-st]').forEach(x=>x.onclick=async()=>{ p.hidden=true;
        await window.sendMessage('sticker',x.dataset.st).catch(e=>alert(e.message)); });
    }
  });
}
function bindInputBar(){
  buildEmojiPanel();
  const inp=$('messageText'), mic=$('voiceMsgBtn'), send=$('sendMsg');
  const toggle=()=>{ const has=!!inp.value.trim(); send.hidden=!has; mic.hidden=has; };
  inp.addEventListener('input',toggle); toggle();
  const eb=$('emojiBtn');
  if(eb) eb.onclick=()=>{ const p=$('emojiPanel'); p.hidden=!p.hidden;
    const ar=$('attachRow'); if(ar&&!p.hidden) ar.hidden=true; };
  const cb=$('cameraBtn');
  if(cb) cb.onclick=()=>{ const fi=$('fileInput'); if(fi) fi.click(); };
  const ab=$('attachBtn');
  if(ab) ab.addEventListener('click',()=>{ const p=$('emojiPanel'); if(p) p.hidden=true; });
  inp.addEventListener('focus',()=>{ const p=$('emojiPanel'); if(p) p.hidden=true; });
}

function init() {
  buildAttach();
  mentionAutocomplete();
  bindVoiceButton();
  bindInputBar();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
window.irToolsInit = init;
})();
