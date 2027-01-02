// IR Call extra features: push, random chat, live, call history,
// reactions/reply/forward/edit/delete, voice player, invite/QR,
// communities, lists filter, language. Own design/branding.
(function () {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IR = () => window.__ir || {};
const sb = () => IR().sb;
const me = () => IR().me;
const SITE = 'https://ismailbd92.github.io/ir-call/';

// ---------------------------------------------------------------- language
const STR = {
  en: { Chats:'Chats', Updates:'Updates', Communities:'Communities', Calls:'Calls', Search:'Search', Settings:'Settings' },
  bn: { Chats:'চ্যাট', Updates:'আপডেট', Communities:'কমিউনিটি', Calls:'কল', Search:'খুঁজুন', Settings:'সেটিংস' },
  it: { Chats:'Chat', Updates:'Aggiornamenti', Communities:'Community', Calls:'Chiamate', Search:'Cerca', Settings:'Impostazioni' }
};
window.irApplyLanguage = lang => {
  const t = STR[lang] || STR.en;
  document.querySelectorAll('#tabbar .tab').forEach(b => {
    const span = b.querySelector('span');
    if (span && t[b.dataset.tab]) span.textContent = t[b.dataset.tab];
  });
  const cs = $('chatSearch'); if (cs) cs.placeholder = t.Search;
  localStorage.setItem('ir_lang', lang);
};
window.irLanguage = () => localStorage.getItem('ir_lang') || 'en';

// ---------------------------------------------------------------- push
function urlB64ToUint8(base64) {
  const pad = '='.repeat((4 - base64.length % 4) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}
window.irPushState = async () => {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  if (!reg) return 'unsupported';
  const sub = await reg.pushManager.getSubscription().catch(() => null);
  return sub ? 'on' : (Notification.permission === 'denied' ? 'blocked' : 'off');
};
window.irEnablePush = async () => {
  if (!('serviceWorker' in navigator) || !('PushManager' in window))
    throw new Error('Push is not supported in this browser. On iPhone, add IR Call to the Home Screen first (Share → Add to Home Screen), then open it from there.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications not allowed. Turn them on in phone settings.');
  const reg = await navigator.serviceWorker.ready;
  const key = window.IRVOICE_CONFIG && window.IRVOICE_CONFIG.vapidPublicKey;
  if (!key) throw new Error('Push key missing in config.');
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: urlB64ToUint8(key)
  });
  const j = sub.toJSON();
  const { error } = await sb().from('push_subscriptions').upsert({
    user_id: me().id, endpoint: j.endpoint,
    p256dh: j.keys.p256dh, auth: j.keys.auth
  }, { onConflict: 'endpoint' });
  if (error) throw new Error('Saved on this phone, but server table is not ready yet (run supabase/remaining.sql). ' + error.message);
  return true;
};
window.irDisablePush = async () => {
  const reg = await navigator.serviceWorker.ready.catch(() => null);
  const sub = reg && await reg.pushManager.getSubscription().catch(() => null);
  if (sub) {
    await sb().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe().catch(() => {});
  }
  return true;
};
window.irPushNotify = (to, title, body, tag) => {
  // Fire-and-forget: needs the send-push Edge Function deployed.
  try {
    sb().functions.invoke('send-push', { body: { to, title, body, tag, url: './' } })
      .catch(() => {});
  } catch {}
};
window.irAfterSend = (kind, body) => {
  const chat = IR().currentChat;
  if (!chat) return;
  const text = kind === 'text' ? String(body).replace(/^↩ [^\n]*\n---\n/, '').slice(0, 90)
    : kind === 'image' ? '<span class="ir-ic" data-ic="camera"></span> Photo' : kind === 'voice' ? '<span class="ir-ic" data-ic="mic"></span> Voice message' : 'New message';
  (chat.memberProfiles || []).filter(u => u.id !== me().id)
    .forEach(u => window.irPushNotify(u.id, IR().nameOf(me()), text, 'msg-' + chat.id));
};

// ---------------------------------------------------------------- call history
const HIST_KEY = 'ir_call_history';
function callHistory() {
  try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); } catch { return []; }
}
window.irLogCall = entry => {
  const h = callHistory();
  const now = Date.now();
  // Dedupe: invite + accept/decline of the same call update one row.
  const existing = h.find(e => e.peerId && e.peerId === entry.peerId &&
    e.dir === entry.dir && now - e.at < 180000);
  if (existing) {
    existing.missed = !!entry.missed;
    existing.at = now;
    if (entry.name) existing.name = entry.name;
  } else {
    h.unshift({ ...entry, at: now, missed: !!entry.missed });
  }
  localStorage.setItem(HIST_KEY, JSON.stringify(h.slice(0, 100)));
  renderCallHistory();
};
window.irCallMissed = () => {
  const h = callHistory();
  if (h[0] && h[0].dir === 'incoming' && Date.now() - h[0].at < 120000) {
    h[0].missed = true;
    localStorage.setItem(HIST_KEY, JSON.stringify(h));
  }
  renderCallHistory();
};
function fmtWhen(ts) {
  const d = new Date(ts), now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return 'Today, ' + time;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday, ' + time;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' + time;
}
function renderCallHistory() {
  const el = $('callHistory'); if (!el) return;
  const h = callHistory();
  // group same person+dir+video like WhatsApp "Name (2)"
  const groups = [];
  for (const e of h) {
    const g = groups.find(x => x.name === e.name && x.dir === e.dir && x.video === e.video && x.missed === e.missed);
    if (g) g.count++; else groups.push({ ...e, count: 1 });
  }
  el.innerHTML = groups.map(e => {
    const arrow = e.missed ? '<span class="call-arrow missed">↙</span>'
      : e.dir === 'incoming' ? '<span class="call-arrow in">↙</span>'
      : '<span class="call-arrow out">↗</span>';
    const label = e.missed ? 'Missed' : e.dir === 'incoming' ? 'Incoming' : 'Outgoing';
    return `<div class="item">
      ${IR().avatarHtml ? IR().avatarHtml(e.name) : ''}
      <span class="grow"><span class="name ${e.missed ? 'missed-name' : ''}">${esc(e.name)}${e.count > 1 ? ' (' + e.count + ')' : ''}</span>
      <span class="preview" style="display:block">${arrow} ${fmtWhen(e.at)}</span></span>
      <span class="actions">
       <button class="iconbtn call-icon" aria-label="Call back" onclick="irCallBack('${e.peerId || ''}','${e.convId || ''}',${!!e.video})">${e.video ? '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 10.5l5-3v9l-5-3"/></svg>' : '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg>'}</button>
      </span></div>`;
  }).join('') || '<p class="empty">No calls yet. Tap the green button to start a call.</p>';
}
window.irCallBack = async (peerId, convId, video) => {
  if (convId && (IR().conversations || []).some(c => c.id === convId)) {
    IR().openChat(convId);
  } else if (peerId) {
    const { data, error } = await sb().rpc('create_direct_conversation', { other_id: peerId });
    if (error) return alert(error.message);
    await IR().refresh(); IR().openChat(data);
  } else return;
  setTimeout(() => window.startCall && startCall(video), 350);
};
window.irRenderCallHistory = renderCallHistory;

// ---------------------------------------------------------------- message actions
let replyTo = null; // {id, text}
window.irReplyPrefix = () => replyTo ? `↩ ${replyTo.text.slice(0, 100)}\n---\n` : '';
window.irReplyToId = () => replyTo ? replyTo.id : null;
window.irClearReply = () => clearReply();
function clearReply() {
  replyTo = null;
  const bar = $('replyBar'); if (bar) bar.hidden = true;
}
function showReplyBar(text) {
  let bar = $('replyBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'replyBar';
    const inputBar = $('inputBar');
    inputBar.parentNode.insertBefore(bar, inputBar);
  }
  bar.innerHTML = `<span class="grow">↩ ${esc(text.slice(0, 90))}</span>
    <button type="button" class="iconbtn" onclick="irClearReply()">✕</button>`;
  bar.hidden = false;
}
window.irClearReply = clearReply;
const origSend = () => {};
document.addEventListener('click', e => {
  if (e.target.id === 'sendMsg') setTimeout(clearReply, 300);
}, true);

let reactionsCache = {};
async function loadReactions(ids) {
  if (!ids.length) return;
  const { data, error } = await sb().from('message_reactions')
    .select('message_id,user_id,emoji').in('message_id', ids);
  if (error) return; // table not ready yet
  ids.forEach(id => { reactionsCache[id] = []; });
  (data || []).forEach(r => {
    (reactionsCache[r.message_id] = reactionsCache[r.message_id] || []).push(r);
  });
  document.querySelectorAll('[data-reactions]').forEach(el => {
    const list = reactionsCache[el.dataset.reactions] || [];
    const counts = {};
    list.forEach(r => counts[r.emoji] = (counts[r.emoji] || 0) + 1);
    el.innerHTML = Object.entries(counts)
      .map(([em, n]) => `<span class="reaction-chip">${em}${n > 1 ? ' ' + n : ''}</span>`).join('');
  });
}
window.irAfterMessages = msgs => {
  loadReactions((msgs || []).map(m => m.id));
  enhanceVoicePlayers();
};
// long-press / right-click menu on messages
let pressTimer = null;
document.addEventListener('contextmenu', e => {
  const msg = e.target.closest && e.target.closest('.msg[data-mid]');
  if (msg) { e.preventDefault(); openMsgMenu(msg); }
});
document.addEventListener('touchstart', e => {
  const msg = e.target.closest && e.target.closest('.msg[data-mid]');
  if (!msg) return;
  pressTimer = setTimeout(() => openMsgMenu(msg), 550);
}, { passive: true });
document.addEventListener('touchend', () => clearTimeout(pressTimer));
document.addEventListener('touchmove', () => clearTimeout(pressTimer));

function openMsgMenu(msgEl) {
  closeMsgMenu();
  const mid = msgEl.dataset.mid, mine = msgEl.dataset.sender === me().id;
  const body = msgEl.dataset.body || '';
  const menu = document.createElement('div');
  menu.id = 'msgMenu';
  menu.innerHTML = `
    <div class="msg-menu-card">
      <div class="react-row">${['❤️','😂','👍','😮','😢','🙏'].map(em =>
        `<button type="button" data-react="${em}">${em}</button>`).join('')}</div>
      <button type="button" data-act="reply">↩ Reply</button>
      <button type="button" data-act="forward">↪ Forward</button>
      ${mine ? '<button type="button" data-act="edit">✏️ Edit</button>' : ''}
      ${mine ? '<button type="button" data-act="delete" class="danger-text"><span class="ir-ic" data-ic="trash"></span> Delete</button>' : ''}
      <button type="button" data-act="close">Close</button>
    </div>`;
  document.body.appendChild(menu);
  menu.onclick = async e => {
    const react = e.target.dataset && e.target.dataset.react;
    const act = e.target.dataset && e.target.dataset.act;
    if (react) {
      closeMsgMenu();
      const { error } = await sb().from('message_reactions')
        .upsert({ message_id: mid, user_id: me().id, emoji: react },
          { onConflict: 'message_id,user_id' });
      if (error) alert('Reactions need the server update (supabase/remaining.sql).');
      else {
        loadReactions([mid]);
        const chat = IR().currentChat;
        (chat.memberProfiles || []).filter(u => u.id !== me().id)
          .forEach(u => window.irPushNotify(u.id, 'IR Call', IR().nameOf(me()) + ' reacted ' + react, 'react'));
      }
    } else if (act === 'reply') {
      replyTo = { id: mid, text: body || 'Message' };
      showReplyBar(replyTo.text);
      closeMsgMenu();
      $('messageText').focus();
    } else if (act === 'forward') {
      closeMsgMenu(); openForward(body);
    } else if (act === 'edit') {
      closeMsgMenu();
      const text = prompt('Edit message', body);
      if (text == null || !text.trim()) return;
      const { error } = await sb().from('messages')
        .update({ body: text.trim(), edited_at: new Date().toISOString() }).eq('id', mid);
      if (error) alert('Edit needs the server update (supabase/remaining.sql). ' + error.message);
      else IR().loadMessages();
    } else if (act === 'delete') {
      closeMsgMenu();
      if (!confirm('Delete this message for everyone?')) return;
      let { error } = await sb().from('messages')
        .update({ deleted: true, body: '' }).eq('id', mid);
      if (error) ({ error } = await sb().from('messages').delete().eq('id', mid));
      if (error) alert('Delete needs the server update (supabase/remaining.sql). ' + error.message);
      else IR().loadMessages();
    } else if (act === 'close' || e.target === menu) closeMsgMenu();
  };
}
function closeMsgMenu() { const m = $('msgMenu'); if (m) m.remove(); }
window.irOpenMsgMenu = openMsgMenu;
function openForward(body) {
  const menu = document.createElement('div');
  menu.id = 'msgMenu';
  const chats = IR().conversations || [];
  menu.innerHTML = `<div class="msg-menu-card"><h3>Forward to…</h3>
    ${chats.map(c => `<button type="button" data-fwd="${c.id}">${esc(IR().chatName ? chatNameOf(c) : 'Chat')}</button>`).join('')}
    <button type="button" data-act="close">Close</button></div>`;
  document.body.appendChild(menu);
  menu.onclick = async e => {
    const id = e.target.dataset && e.target.dataset.fwd;
    if (id) {
      const { error } = await sb().from('messages').insert({
        conversation_id: id, sender_id: me().id, kind: 'text', body: '↪ ' + body
      });
      closeMsgMenu();
      if (error) alert(error.message); else { IR().refresh(); alert('Forwarded.'); }
    } else if (e.target === menu || (e.target.dataset && e.target.dataset.act === 'close')) closeMsgMenu();
  };
}
function chatNameOf(c) {
  if (c.type === 'group') return c.name || 'Group';
  const o = (c.memberProfiles || []).find(u => u.id !== me().id);
  return o ? IR().nameOf(o) : 'Chat';
}

// voice message waveform + speed
function enhanceVoicePlayers() {
  document.querySelectorAll('.msg audio:not([data-enhanced])').forEach(audio => {
    audio.dataset.enhanced = '1';
    const wrap = document.createElement('div');
    wrap.className = 'voice-player';
    const bars = Array.from({ length: 24 }, (_, i) =>
      `<span style="height:${6 + Math.abs(Math.sin(i * 1.7)) * 20}px"></span>`).join('');
    wrap.innerHTML = `<button type="button" class="voice-play">▶</button>
      <div class="voice-bars">${bars}</div>
      <button type="button" class="voice-speed">1×</button>`;
    audio.style.display = 'none';
    audio.parentNode.insertBefore(wrap, audio);
    const playBtn = wrap.querySelector('.voice-play');
    const speedBtn = wrap.querySelector('.voice-speed');
    const barEls = wrap.querySelectorAll('.voice-bars span');
    playBtn.onclick = () => { audio.paused ? audio.play() : audio.pause(); };
    audio.onplay = () => playBtn.textContent = '⏸';
    audio.onpause = audio.onended = () => playBtn.textContent = '▶';
    audio.ontimeupdate = () => {
      const p = audio.duration ? audio.currentTime / audio.duration : 0;
      barEls.forEach((b, i) => b.classList.toggle('played', i / barEls.length <= p));
    };
    const speeds = [1, 1.5, 2];
    let si = 0;
    speedBtn.onclick = () => {
      si = (si + 1) % speeds.length;
      audio.playbackRate = speeds[si];
      speedBtn.textContent = speeds[si] + '×';
    };
  });
}

// ---------------------------------------------------------------- random chat
let random = null; // {pc, stream, partner}
function randomOverlay(html) {
  let el = $('randomView');
  if (!el) { el = document.createElement('div'); el.id = 'randomView'; document.body.appendChild(el); }
  el.innerHTML = html; el.hidden = false;
  return el;
}
window.openRandom = () => {
  const par = window.IRSettings && IRSettings.get('parental');
  if (par && par.enabled && par.blockRandom) { alert('Random chat is blocked by parental controls on this phone.'); return; }
  randomOverlay(`
   <div class="random-card">
    <h2>🎲 Random video chat</h2>
    <p class="random-18">18+ only</p>
    <ul class="random-rules">
      <li>You will meet a stranger by video. Be kind.</li>
      <li>No nudity, no hate, no recording. Calls are not recorded by IR Call.</li>
      <li>Use <b>Next</b> to skip, <b>Report</b> or <b>Block</b> if someone breaks rules.</li>
      <li>Never share your phone number, address or money details.</li>
    </ul>
    <label class="random-agree"><input type="checkbox" id="randomAge"> I am 18 or older and I agree to the rules</label>
    <button id="randomStart" class="primary wide" type="button">Start</button>
    <button id="randomClose" class="ghost wide" type="button">Close</button>
    <p id="randomMsg" class="note"></p>
   </div>`);
  $('randomClose').onclick = () => { $('randomView').hidden = true; };
  $('randomStart').onclick = () => {
    if (!$('randomAge').checked) {
      $('randomMsg').textContent = 'Please confirm you are 18+ first.';
      return;
    }
    startRandom();
  };
};
async function startRandom() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    random = { pc: null, stream, partner: null, searching: true, facing: 'user' };
    showRandomStage('Finding someone…');
    await queueRandom();
  } catch (e) {
    $('randomMsg').textContent = 'Camera/microphone not allowed.';
  }
}
function showRandomStage(status) {
  const el = randomOverlay(`
   <div class="random-stage">
    <canvas id="randomStatic" width="160" height="284" aria-hidden="true"></canvas>
    <video id="randomRemote" autoplay playsinline style="display:none"></video>
    <video id="randomLocal" autoplay playsinline muted></video>
    <div id="randomStatus">${esc(status)}</div>
    <div class="random-controls">
      <button id="randomFlip" class="ghost" type="button">🔄 Flip</button>
      <button id="randomNext" class="primary" type="button">Next ⏭</button>
      <button id="randomReport" class="ghost" type="button">Report</button>
      <button id="randomBlock" class="ghost" type="button">Block</button>
      <button id="randomStop" class="danger" type="button">Stop</button>
    </div>
   </div>`);
  $('randomLocal').srcObject = random.stream;
  $('randomLocal').style.transform = random.facing === 'user' ? 'scaleX(-1)' : 'none';
  startRandomStatic();
  $('randomFlip').onclick = () => flipRandomCamera();
  $('randomNext').onclick = () => nextRandom();
  $('randomStop').onclick = () => stopRandom(true);
  $('randomReport').onclick = async () => {
    if (random.partner) {
      await sb().from('reports').insert({
        from_id: me().id, to_id: random.partner, reason: 'Random chat report'
      });
    }
    nextRandom();
  };
  $('randomBlock').onclick = async () => {
    if (random.partner) {
      await sb().from('blocks').insert({ from_id: me().id, to_id: random.partner });
    }
    nextRandom();
  };
  return el;
}

// TV static (ঝিরঝিরানি) while finding someone: tiny canvas, ~12fps,
// stops itself when the stage is replaced or a stranger connects.
let randomStaticTimer = null;
function startRandomStatic() {
  clearInterval(randomStaticTimer);
  const cv = $('randomStatic');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(cv.width, cv.height);
  const draw = () => {
    if (!cv.isConnected || cv.style.display === 'none') { clearInterval(randomStaticTimer); return; }
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = (Math.random() * 255) | 0;
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };
  draw();
  randomStaticTimer = setInterval(draw, 85);
}
function stopRandomStatic() {
  clearInterval(randomStaticTimer);
  const cv = $('randomStatic');
  if (cv) cv.style.display = 'none';
}
// Front <-> rear camera in random video (also while still searching).
async function flipRandomCamera() {
  if (!random || !random.stream) return;
  const want = random.facing === 'user' ? 'environment' : 'user';
  try {
    let extra;
    try {
      extra = await navigator.mediaDevices.getUserMedia(
        { video: { facingMode: { exact: want }, width: 640, height: 480 } });
    } catch {
      extra = await navigator.mediaDevices.getUserMedia(
        { video: { facingMode: want, width: 640, height: 480 } });
    }
    const track = extra.getVideoTracks()[0];
    const old = random.stream.getVideoTracks()[0];
    if (random.pc) {
      const sender = random.pc.getSenders().find(x => x.track && x.track.kind === 'video');
      if (sender) await sender.replaceTrack(track).catch(() => {});
    }
    if (old) { random.stream.removeTrack(old); old.stop(); }
    random.stream.addTrack(track);
    random.facing = want;
    const lv = $('randomLocal');
    if (lv) { lv.srcObject = random.stream; lv.style.transform = want === 'user' ? 'scaleX(-1)' : 'none'; }
  } catch { alert('Other camera not available on this phone.'); }
}
async function queueRandom() {
  const { data: partner, error } = await sb().rpc('random_match');
  if (error) {
    const st = $('randomStatus');
    if (st) st.textContent = 'Random chat needs the server update (supabase/remaining.sql).';
    return;
  }
  if (partner) return connectRandom(partner, true);
  // wait to be matched: poll own queue row
  random.poll = setInterval(async () => {
    if (!random || !random.searching) return clearInterval(random && random.poll);
    const { data } = await sb().from('random_queue')
      .select('status,partner_id').eq('user_id', me().id).maybeSingle();
    if (data && data.status === 'matched' && data.partner_id) {
      clearInterval(random.poll);
      connectRandom(data.partner_id, false);
    }
  }, 2000);
}
function connectRandom(partner, iOffer) {
  if (!random) return;
  random.partner = partner; random.searching = false;
  const st = $('randomStatus'); if (st) st.textContent = 'Connected';
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  random.pc = pc;
  random.stream.getTracks().forEach(t => pc.addTrack(t, random.stream));
  pc.ontrack = e => { const v = $('randomRemote'); if (v) { v.srcObject = e.streams[0]; v.style.display = 'block'; } stopRandomStatic(); };
  pc.onicecandidate = e => {
    if (e.candidate) window.__irCall.signal(partner, 'random-ice', e.candidate).catch(() => {});
  };
  if (iOffer) {
    pc.createOffer().then(async offer => {
      await pc.setLocalDescription(offer);
      await window.__irCall.signal(partner, 'random-offer', { type: offer.type, sdp: offer.sdp });
    }).catch(() => {});
  }
}
async function nextRandom(noSignal) {
  if (!random) return;
  if (random.partner && !noSignal) window.__irCall.signal(random.partner, 'random-next', {}).catch(() => {});
  if (random.pc) random.pc.close();
  random.pc = null; random.partner = null; random.searching = true;
  await sb().from('random_queue').delete().eq('user_id', me().id);
  showRandomStage('Finding someone…');
  queueRandom();
}
async function stopRandom(hide) {
  if (!random) { if (hide) $('randomView').hidden = true; return; }
  clearInterval(random.poll); clearInterval(randomStaticTimer);
  if (random.partner) window.__irCall.signal(random.partner, 'random-next', {}).catch(() => {});
  if (random.pc) random.pc.close();
  random.stream.getTracks().forEach(t => t.stop());
  await sb().from('random_queue').delete().eq('user_id', me().id);
  random = null;
  if (hide) $('randomView').hidden = true;
}

// ---------------------------------------------------------------- live
let live = null; // {id, host, stream, peers:{}, poll}
window.openLiveHome = async () => {
  const par = window.IRSettings && IRSettings.get('parental');
  if (par && par.enabled && par.blockLive) { alert('Live is blocked by parental controls on this phone.'); return; }
  const el = randomOverlay(`
   <div class="random-card">
    <h2>🔴 Live</h2>
    <p class="note">Go live to your friends. Small live only (a few viewers) — free peer-to-peer, no server recording.</p>
    <label>Live title<input id="liveTitle" placeholder="My live"></label>
    <button id="liveStart" class="primary wide" type="button">Go live</button>
    <h3>Live now</h3>
    <div id="liveList"><p class="empty">Loading…</p></div>
    <button id="liveClose" class="ghost wide" type="button">Close</button>
   </div>`);
  $('liveClose').onclick = () => { el.hidden = true; };
  $('liveStart').onclick = startLive;
  const { data, error } = await sb().from('lives')
    .select('id,host_id,title,created_at,host:profiles!lives_host_id_fkey(display_name,username)')
    .eq('active', true).order('created_at', { ascending: false }).limit(20);
  $('liveList').innerHTML = error
    ? '<p class="empty">Live needs the server update (supabase/remaining.sql).</p>'
    : (data || []).filter(l => l.host_id !== me().id).map(l =>
      `<div class="item"><span class="grow"><span class="name">🔴 ${esc(l.title || 'Live')}</span>
       <span class="preview" style="display:block">${esc(l.host ? (l.host.display_name || l.host.username) : '')}</span></span>
       <button class="small primary" onclick="joinLive('${l.id}','${l.host_id}')">Watch</button></div>`).join('')
      || '<p class="empty">Nobody is live now.</p>';
};
function liveStage(title, isHost) {
  const el = randomOverlay(`
   <div class="random-stage">
    <video id="liveVideo" autoplay playsinline ${isHost ? 'muted' : ''}></video>
    <div id="randomStatus">🔴 ${esc(title)}</div>
    <div id="liveComments"></div>
    <div class="live-comment-bar">
      <input id="liveCommentText" placeholder="Comment…">
      <button id="liveCommentSend" class="primary small" type="button">Send</button>
    </div>
    <div class="random-controls">
      <button id="liveEnd" class="danger" type="button">${isHost ? 'End live' : 'Leave'}</button>
    </div>
   </div>`);
  $('liveEnd').onclick = endLive;
  $('liveCommentSend').onclick = async () => {
    const text = $('liveCommentText').value.trim();
    if (!text || !live) return;
    $('liveCommentText').value = '';
    await sb().from('live_comments').insert({ live_id: live.id, user_id: me().id, body: text });
    loadLiveComments();
  };
  return el;
}
async function loadLiveComments() {
  if (!live) return;
  const { data } = await sb().from('live_comments')
    .select('body,created_at,author:profiles!live_comments_user_id_fkey(display_name,username)')
    .eq('live_id', live.id).order('created_at', { ascending: false }).limit(50);
  const el = $('liveComments');
  if (el) el.innerHTML = (data || []).slice().reverse().map(c =>
    `<div class="live-comment"><b>${esc(c.author ? (c.author.display_name || c.author.username) : '')}</b> ${esc(c.body)}</div>`).join('');
  if (el) el.scrollTop = el.scrollHeight;
}
async function startLive() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    const title = $('liveTitle').value.trim() || 'My live';
    const { data, error } = await sb().from('lives')
      .insert({ host_id: me().id, title }).select('id').single();
    if (error) { stream.getTracks().forEach(t => t.stop());
      throw new Error('Live needs the server update (supabase/remaining.sql).'); }
    live = { id: data.id, host: true, stream, peers: {} };
    liveStage(title, true);
    $('liveVideo').srcObject = stream;
    live.poll = setInterval(loadLiveComments, 3000);
    (IR().friends || []).forEach(f =>
      window.irPushNotify(f.id, 'IR Call Live', IR().nameOf(me()) + ' is live: ' + title, 'live'));
  } catch (e) { alert(e.message); }
}
window.joinLive = async (liveId, hostId) => {
  live = { id: liveId, host: false, hostId, peers: {} };
  liveStage('Live', false);
  await window.__irCall.signal(hostId, 'live-join', { liveId });
  live.poll = setInterval(loadLiveComments, 3000);
  loadLiveComments();
};
async function endLive() {
  if (!live) { $('randomView').hidden = true; return; }
  clearInterval(live.poll);
  if (live.host) {
    await sb().from('lives').update({ active: false, ended_at: new Date().toISOString() }).eq('id', live.id);
    Object.keys(live.peers).forEach(uid =>
      window.__irCall.signal(uid, 'live-end', {}).catch(() => {}));
    Object.values(live.peers).forEach(pc => pc.close());
    if (live.stream) live.stream.getTracks().forEach(t => t.stop());
  } else {
    if (live.hostId) window.__irCall.signal(live.hostId, 'live-leave', {}).catch(() => {});
    if (live.pc) live.pc.close();
  }
  live = null;
  $('randomView').hidden = true;
}

// extra signaling: random + live
window.irExtraSignal = async s => {
  if (s.type && s.type.startsWith('random-')) {
    if (!random) return true;
    if (s.type === 'random-offer' && random.pc) {
      await random.pc.setRemoteDescription(new RTCSessionDescription(s.payload));
      const ans = await random.pc.createAnswer();
      await random.pc.setLocalDescription(ans);
      await window.__irCall.signal(s.from, 'random-answer', { type: ans.type, sdp: ans.sdp });
    } else if (s.type === 'random-answer' && random.pc) {
      await random.pc.setRemoteDescription(new RTCSessionDescription(s.payload));
    } else if (s.type === 'random-ice' && random.pc) {
      try { await random.pc.addIceCandidate(new RTCIceCandidate(s.payload)); } catch {}
    } else if (s.type === 'random-next') {
      // Only the current partner leaving counts; never signal back
      // (that caused an endless Next ping-pong between two phones).
      if (!random.partner || s.from !== random.partner) return true;
      const st = $('randomStatus');
      if (st) st.textContent = 'Stranger left. Finding someone…';
      nextRandom(true);
    }
    return true;
  }
  if (s.type && s.type.startsWith('live-')) {
    if (s.type === 'live-join' && live && live.host) {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      live.peers[s.from] = pc;
      live.stream.getTracks().forEach(t => pc.addTrack(t, live.stream));
      pc.onicecandidate = e => {
        if (e.candidate) window.__irCall.signal(s.from, 'live-ice', e.candidate).catch(() => {});
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await window.__irCall.signal(s.from, 'live-offer', { type: offer.type, sdp: offer.sdp });
    } else if (s.type === 'live-offer' && live && !live.host) {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      live.pc = pc;
      pc.ontrack = e => { const v = $('liveVideo'); if (v) v.srcObject = e.streams[0]; };
      pc.onicecandidate = e => {
        if (e.candidate) window.__irCall.signal(s.from, 'live-ice', e.candidate).catch(() => {});
      };
      await pc.setRemoteDescription(new RTCSessionDescription(s.payload));
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      await window.__irCall.signal(s.from, 'live-answer', { type: ans.type, sdp: ans.sdp });
    } else if (s.type === 'live-leave' && live && live.host && live.peers[s.from]) {
      live.peers[s.from].close(); delete live.peers[s.from];
    } else if (s.type === 'live-end' && live && !live.host) {
      if (live.pc) live.pc.close();
      clearInterval(live.poll); live = null;
      const lv = $('randomView'); if (lv) lv.hidden = true;
      alert('Live ended.');
    } else if (s.type === 'live-answer' && live && live.peers[s.from]) {
      await live.peers[s.from].setRemoteDescription(new RTCSessionDescription(s.payload));
    } else if (s.type === 'live-ice') {
      const pc = live && (live.host ? live.peers[s.from] : live.pc);
      if (pc) { try { await pc.addIceCandidate(new RTCIceCandidate(s.payload)); } catch {} }
    }
    return true;
  }
  return false;
};

// ---------------------------------------------------------------- invite / QR / profile share
function inviteLink() {
  const u = me() && me().username;
  return SITE + (u ? '?u=' + encodeURIComponent(u) : '');
}
window.irInviteLink = inviteLink;
// Self-contained QR encoder (byte mode, EC level M, versions 1-6).
// No CDN: the old lazy-loaded library failed in the Android WebView.
const QR_M = [null,
 {data:16, ec:10, blocks:1, align:[], rem:0},
 {data:28, ec:16, blocks:1, align:[6,18], rem:7},
 {data:44, ec:26, blocks:1, align:[6,22], rem:7},
 {data:64, ec:18, blocks:2, align:[6,26], rem:7},
 {data:86, ec:24, blocks:2, align:[6,30], rem:7},
 {data:108, ec:16, blocks:4, align:[6,34], rem:7}];
const GF_EXP = new Array(512), GF_LOG = new Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]; })();
const gfMul = (a, b) => a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;
function rsDivisor(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gfMul(poly[j], GF_EXP[i]);
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly; // coefficients low->high, leading 1 last
}
function rsRemainder(data, div) {
  const res = new Array(div.length - 1).fill(0);
  for (const b of data) {
    const factor = b ^ res.shift(); res.push(0);
    for (let i = 0; i < res.length; i++) res[i] ^= gfMul(div[div.length - 2 - i], factor);
  }
  return res;
}
function qrModules(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let ver = 0;
  for (let v = 1; v <= 6; v++) if (bytes.length + 2 <= QR_M[v].data) { ver = v; break; }
  if (!ver) throw new Error('Link too long for QR');
  const spec = QR_M[ver], size = ver * 4 + 17;
  // bitstream: mode 0100, length 8 bits (v<=9), data, terminator, pad
  const bits = [];
  const push = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  push(0b0100, 4); push(bytes.length, 8);
  bytes.forEach(b => push(b, 8));
  const cap = spec.data * 8;
  push(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < spec.data; pad ^= 0xec ^ 0x11) data.push(pad);
  // blocks + EC + interleave
  const per = spec.data / spec.blocks, div = rsDivisor(spec.ec);
  const blocks = [], ecs = [];
  for (let i = 0; i < spec.blocks; i++) {
    const blk = data.slice(i * per, (i + 1) * per);
    blocks.push(blk); ecs.push(rsRemainder(blk, div));
  }
  const codewords = [];
  for (let i = 0; i < per; i++) blocks.forEach(b => codewords.push(b[i]));
  for (let i = 0; i < spec.ec; i++) ecs.forEach(e => codewords.push(e[i]));
  const allBits = [];
  codewords.forEach(c => push2(allBits, c));
  function push2(arr, val) { for (let i = 7; i >= 0; i--) arr.push((val >>> i) & 1); }
  for (let i = 0; i < spec.rem; i++) allBits.push(0);
  // matrix
  const m = Array.from({ length: size }, () => new Array(size).fill(null));
  const set = (x, y, v) => { if (x >= 0 && x < size && y >= 0 && y < size) m[y][x] = v; };
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 3; dy++) for (let dx = -4; dx <= 3; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, d !== 2 && d !== 4 ? 1 : 0);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  for (let i = 0; i < size; i++) {
    if (m[6][i] === null) m[6][i] = i % 2 === 0 ? 1 : 0;
    if (m[i][6] === null) m[i][6] = i % 2 === 0 ? 1 : 0;
  }
  for (const cy of spec.align) for (const cx of spec.align) {
    if (m[cy][cx] !== null) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
      set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1 ? 1 : 0);
  }
  // reserve format areas
  for (let i = 0; i < 9; i++) { if (m[8][i] === null) m[8][i] = 0; if (m[i][8] === null) m[i][8] = 0; }
  for (let i = 0; i < 8; i++) { m[8][size - 1 - i] = 0; m[size - 1 - i][8] = 0; }
  m[size - 8][8] = 1; // dark module
  // data zigzag, mask 0: (r+c) even flips
  let bitIdx = 0, upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let i = 0; i < size; i++) {
      const row = upward ? size - 1 - i : i;
      for (const x of [col, col - 1]) {
        if (m[row][x] !== null) continue;
        let bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
        if ((row + x) % 2 === 0) bit ^= 1;
        m[row][x] = bit;
      }
    }
    upward = !upward;
  }
  // format info: EC M = 00, mask 0 -> data 00000, BCH(15,5) gen 0x537, xor 0x5412
  let fmtData = 0b00000, rem = fmtData;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >>> 9) & 1) ? 0x537 : 0);
  const fmt = ((fmtData << 10) | (rem & 0x3ff)) ^ 0x5412;
  const fbit = i => (fmt >>> i) & 1;
  for (let i = 0; i <= 5; i++) m[8][i] = fbit(i);
  m[8][7] = fbit(6); m[8][8] = fbit(7); m[7][8] = fbit(8);
  for (let i = 9; i < 15; i++) m[14 - i][8] = fbit(i);
  for (let i = 0; i < 8; i++) m[size - 1 - i][8] = fbit(i);
  for (let i = 8; i < 15; i++) m[8][size - 15 + i] = fbit(i);
  m[size - 8][8] = 1;
  return m;
}
window.irQrModules = qrModules;
function drawQr(canvas, text) {
  try {
    const m = qrModules(text), n = m.length, quiet = 4;
    const scale = Math.max(2, Math.floor(264 / (n + quiet * 2)));
    const px = (n + quiet * 2) * scale;
    canvas.width = px; canvas.height = px;
    canvas.style.width = '240px'; canvas.style.height = '240px';
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = '#111b21';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++)
      if (m[y][x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    return true;
  } catch (e) {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#111'; ctx.font = '13px sans-serif';
    ctx.fillText('QR failed. Use the link below.', 30, 120);
    return false;
  }
}
window.openProfileShare = async () => {
  const link = inviteLink();
  const el = randomOverlay(`
   <div class="random-card center-card share-card">
    <div class="share-head"><button class="iconbtn dark" type="button" onclick="document.getElementById('shareClose').click()" aria-label="Back">←</button><b>Profile sharing</b><span class="grow"></span><span class="dots">⋮</span></div>
    <div class="share-tabs">
      <button class="share-tab active" id="shareTabCode" type="button">Share profile</button>
      <button class="share-tab" id="shareTabScan" type="button">Scan code</button>
    </div>
    <div id="sharePane">
      <span class="share-avatar">${IR().avatarHtml ? IR().avatarHtml(IR().nameOf(me())) : ''}</span>
      <div class="share-name">@${esc(me().username || '')}</div>
      <canvas id="profileQr" width="240" height="240"></canvas>
      <p class="invite-link">${esc(link.replace('https://',''))}</p>
      <p class="share-note">Sharing your QR code lets someone add you as a contact. Sharing your link lets someone start a chat with you.</p>
      <div class="send-via">Send link via</div>
      <div class="send-row">
        <button id="shareLinkBtn" type="button"><span class="send-ic">↗</span>Share</button>
        <a class="btnlink" href="sms:?&body=${encodeURIComponent('Chat with me on IR Call: ' + link)}"><span class="send-ic"><span class="ir-ic" data-ic="chat"></span></span>SMS</a>
        <button id="copyLinkBtn" type="button"><span class="send-ic">⧉</span>Copy</button>
      </div>
    </div>
    <div id="scanPane" hidden>
      <video id="scanVideo" autoplay playsinline></video>
      <p class="note" id="scanMsg">Point the camera at an IR Call QR code.</p>
      <label>Or paste a profile link<input id="scanPaste" placeholder="https://…/?u=username"></label>
      <button id="scanPasteBtn" class="primary wide" type="button">Open profile</button>
      <label>Or choose a QR photo<input id="scanFile" type="file" accept="image/*"></label>
    </div>
    <button id="shareClose" class="ghost wide" type="button">Close</button>
   </div>`);
  drawQr($('profileQr'), link);
  $('shareClose').onclick = () => { stopScan(); el.hidden = true; };
  $('shareLinkBtn').onclick = async () => {
    if (navigator.share) navigator.share({ title: 'IR Call', text: 'Chat with me on IR Call', url: link }).catch(() => {});
    else { await navigator.clipboard.writeText(link).catch(() => {}); alert('Link copied.'); }
  };
  $('copyLinkBtn').onclick = async () => {
    await navigator.clipboard.writeText(link).catch(() => {});
    $('copyLinkBtn').textContent = 'Copied ✓';
  };
  $('shareTabCode').onclick = () => switchShareTab(true);
  $('shareTabScan').onclick = () => switchShareTab(false);
  $('scanPasteBtn').onclick = () => handleProfileLink($('scanPaste').value);
  $('scanFile').onchange = async () => {
    const f = $('scanFile').files[0]; if (!f) return;
    if (!('BarcodeDetector' in window)) { $('scanMsg').textContent = 'This browser cannot read QR photos. Paste the profile link instead.'; return; }
    try {
      const bmp = await createImageBitmap(f);
      const codes = await new BarcodeDetector({ formats: ['qr_code'] }).detect(bmp);
      if (codes.length) handleProfileLink(codes[0].rawValue);
      else $('scanMsg').textContent = 'No QR code found in that photo. Try a clearer photo or paste the link.';
    } catch { $('scanMsg').textContent = 'Could not read that photo. Paste the profile link instead.'; }
  };
  function switchShareTab(code) {
    $('sharePane').hidden = !code;
    $('scanPane').hidden = code;
    $('shareTabCode').classList.toggle('active', code);
    $('shareTabScan').classList.toggle('active', !code);
    if (code) stopScan(); else startScan();
  }
};
let scanStream = null, scanInt = null;
async function startScan() {
  const msg = $('scanMsg');
  if (!('BarcodeDetector' in window)) {
    msg.textContent = 'Camera scan is not supported in this browser. Paste the profile link or choose a QR photo below.';
    return;
  }
  try {
    const formats = BarcodeDetector.getSupportedFormats
      ? await BarcodeDetector.getSupportedFormats() : ['qr_code'];
    if (!formats.includes('qr_code')) throw new Error('no qr');
  } catch {
    msg.textContent = 'Camera QR scan is not supported here. Paste the profile link or choose a QR photo below.';
    return;
  }
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = $('scanVideo');
    video.srcObject = scanStream;
    await video.play().catch(() => {});
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    let busy = false;
    scanInt = setInterval(async () => {
      if (busy || video.readyState < 2) return;
      busy = true;
      try {
        const codes = await detector.detect(video);
        if (codes.length && codes[0].rawValue) { stopScan(); handleProfileLink(codes[0].rawValue); }
      } catch {} finally { busy = false; }
    }, 500);
  } catch {
    msg.textContent = 'Camera not allowed. Paste the profile link or choose a QR photo below.';
  }
}
function stopScan() {
  clearInterval(scanInt);
  if (scanStream) scanStream.getTracks().forEach(t => t.stop());
  scanStream = null;
}
async function handleProfileLink(text) {
  const raw = String(text || '').trim();
  const m = raw.match(/[?&]u=([^&#\s]+)/) || raw.match(/^@?([\w.]+)\/?$/);
  if (!m) { alert('That is not an IR Call profile link.'); return; }
  const username = decodeURIComponent(m[1]).toLowerCase();
  if (me() && username === me().username) { alert('This is your own profile.'); return; }
  const { data } = await sb().rpc('search_profiles', { q: username });
  const user = (data || []).find(u => (u.username || '').toLowerCase() === username) || (data || [])[0];
  if (!user) { alert('Profile not found: @' + username); return; }
  if (confirm('Send friend request to ' + IR().nameOf(user) + ' (@' + username + ')?')) {
    const { error } = await sb().from('friend_requests')
      .insert({ from_id: me().id, to_id: user.id });
    alert(error ? error.message : 'Friend request sent.');
  }
  const el = $('randomView'); if (el) el.hidden = true;
}
window.irHandleProfileLink = handleProfileLink;

// ---------------------------------------------------------------- communities
function localCommunities() {
  try { return JSON.parse(localStorage.getItem('ir_communities') || '[]'); } catch { return []; }
}
function saveLocalCommunities(list) {
  localStorage.setItem('ir_communities', JSON.stringify(list));
}
async function loadCommunities() {
  const { data, error } = await sb().from('communities')
    .select('id,owner_id,name,description,photo_url,announcement_conversation_id')
    .order('created_at', { ascending: false });
  if (!error && data) {
    const { data: cg } = await sb().from('community_groups').select('*');
    return data.map(c => ({
      ...c, server: true,
      groupIds: (cg || []).filter(x => x.community_id === c.id).map(x => x.conversation_id)
    }));
  }
  return localCommunities();
}
window.irRenderCommunities = async () => {
  const el = $('communitiesList'); if (!el || !me()) return;
  const list = await loadCommunities();
  const groups = (IR().conversations || []).filter(c => c.type === 'group');
  if (!list.length) {
    el.innerHTML = `
     <div class="community-empty">
       <div class="community-art"><svg viewBox="0 0 160 130" width="170" height="138"><rect x="18" y="18" width="72" height="96" rx="10" fill="#e8f7ee" stroke="#bfe6cf"/><circle cx="42" cy="48" r="9" fill="none" stroke="#075e54" stroke-width="3"/><circle cx="64" cy="48" r="9" fill="none" stroke="#075e54" stroke-width="3"/><path d="M28 78c4-10 24-10 28 0M52 78c4-10 24-10 28 0" fill="none" stroke="#075e54" stroke-width="3" stroke-linecap="round"/><rect x="86" y="8" width="26" height="66" rx="6" transform="rotate(28 99 41)" fill="#25d366"/><rect x="78" y="58" width="66" height="60" rx="10" fill="#00a884"/><path d="M94 76h14M101 69v14M122 92l12 12M134 92l-12 12" stroke="#064e3b" stroke-width="4" stroke-linecap="round"/><circle cx="52" cy="98" r="17" fill="#7ee787"/><path d="M52 82c2-8 10-12 16-11-1 8-7 13-16 11z" fill="#25d366"/></svg></div>
       <h3>Stay connected with a<br>community</h3>
       <p class="muted">Communities bring members together in topic-based groups, and make it easy to get admin announcements. Any community you're added to will appear here.</p>
       <button class="see-example" type="button" onclick="irCreateCommunity()">See example<br>communities <span>›</span></button>
       <button class="primary wide start-community" type="button" onclick="irCreateCommunity()">Start your community</button>
     </div>
     <h2 class="section">Your groups</h2>
     <div id="communityGroups"></div>`;
  } else {
    el.innerHTML = list.map(c => {
      const mine = c.owner_id === me().id;
      const memberCount = new Set(groups
        .filter(g => (c.groupIds || []).includes(g.id))
        .flatMap(g => (g.memberProfiles || []).map(u => u.id))).size;
      return `<div class="item">
        ${IR().avatarHtml(c.name, undefined, c.photo_url || '')}
        <span class="grow"><span class="name">${esc(c.name)}</span>
        <span class="preview" style="display:block">${esc(c.description || '')} ${memberCount ? '· ' + memberCount + ' members' : ''}</span></span>
        <span class="actions">
          ${c.announcement_conversation_id ? `<button class="small primary" onclick="openChat('${c.announcement_conversation_id}')">Announcements</button>` : ''}
          ${mine ? `<button class="small ghost" onclick="irManageCommunity('${c.id}')">Manage</button>` : ''}
        </span></div>
        ${(c.groupIds || []).map(gid => {
          const g = groups.find(x => x.id === gid);
          return g ? `<div class="item sub-item clickable" onclick="openChat('${g.id}')">
            ${IR().avatarHtml(chatNameOf(g))}
            <span class="grow"><span class="name">${esc(chatNameOf(g))}</span>
            <span class="preview" style="display:block">${(g.memberProfiles || []).length} members</span></span></div>` : '';
        }).join('')}`;
    }).join('') + `
     <div class="pad"><button class="primary wide" type="button" onclick="irCreateCommunity()">＋ New community</button></div>
     <h2 class="section">Your groups</h2><div id="communityGroups"></div>`;
  }
  const gg = $('communityGroups');
  if (gg) gg.innerHTML = groups.map(g => `
    <div class="item clickable" onclick="openChat('${g.id}')">
     ${IR().avatarHtml(chatNameOf(g))}
     <span class="grow"><span class="name">${esc(chatNameOf(g))}</span>
     <span class="preview" style="display:block">${(g.memberProfiles || []).length} members</span></span>
    </div>`).join('') || '<p class="empty">No groups yet.</p>';
};
window.irCreateCommunity = () => {
  const groups = (IR().conversations || []).filter(c => c.type === 'group');
  const el = randomOverlay(`
   <div class="random-card">
    <h2>Create community</h2>
    <label>Community name<input id="commName" placeholder="Community name"></label>
    <label>Description<input id="commDesc" placeholder="What is this community about?"></label>
    <label>Photo<input id="commPhoto" type="file" accept="image/*"></label>
    <h3>Add groups</h3>
    <div id="commGroupPick">${groups.map(g =>
      `<label class="check-row"><input type="checkbox" class="comm-g" value="${g.id}"> ${esc(chatNameOf(g))}</label>`).join('')
      || '<p class="empty">No groups yet — an announcement group will be made for you.</p>'}</div>
    <button id="commCreate" class="primary wide" type="button">Create</button>
    <button id="commCancel" class="ghost wide" type="button">Cancel</button>
    <p id="commMsg" class="note"></p>
   </div>`);
  $('commCancel').onclick = () => { el.hidden = true; };
  $('commCreate').onclick = async () => {
    const name = $('commName').value.trim();
    if (!name) { $('commMsg').textContent = 'Write a community name.'; return; }
    $('commCreate').disabled = true;
    try {
      // announcement group (existing group system)
      const friendIds = (IR().friends || []).map(f => f.id);
      let annId = null;
      if (friendIds.length) {
        const { data } = await sb().rpc('create_group_conversation', {
          group_name: name + ' Announcements', member_ids: friendIds
        });
        annId = data || null;
      }
      let photoUrl = '';
      const f = $('commPhoto').files[0];
      if (f) {
        const path = `${me().id}/community-${Date.now()}.jpg`;
        const up = await sb().storage.from('media').upload(path, f, { contentType: f.type });
        if (!up.error) photoUrl = await IR().signedUrl(path, 31536000);
      }
      const groupIds = [...document.querySelectorAll('.comm-g:checked')].map(x => x.value);
      if (annId) groupIds.unshift(annId);
      const row = {
        owner_id: me().id, name, description: $('commDesc').value.trim(),
        photo_url: photoUrl || null, announcement_conversation_id: annId
      };
      const { data: created, error } = await sb().from('communities')
        .insert(row).select('id').single();
      if (error) {
        const list = localCommunities();
        list.unshift({ id: 'local-' + Date.now(), ...row, groupIds });
        saveLocalCommunities(list);
        $('commMsg').textContent = 'Saved on this device. Run supabase/communities.sql to sync.';
      } else if (groupIds.length) {
        await sb().from('community_groups').insert(
          groupIds.map(gid => ({ community_id: created.id, conversation_id: gid })));
      }
      await IR().refresh();
      el.hidden = true;
      window.irRenderCommunities();
    } catch (e) {
      $('commMsg').textContent = e.message;
    } finally { $('commCreate').disabled = false; }
  };
};
window.irManageCommunity = async id => {
  const list = await loadCommunities();
  const c = list.find(x => x.id === id);
  if (!c) return;
  const groups = (IR().conversations || []).filter(g => g.type === 'group');
  const el = randomOverlay(`
   <div class="random-card">
    <h2>${esc(c.name)}</h2>
    <p class="muted">${esc(c.description || '')}</p>
    <h3>Groups in this community</h3>
    ${groups.map(g => `<label class="check-row">
      <input type="checkbox" class="comm-manage-g" value="${g.id}"
        ${(c.groupIds || []).includes(g.id) ? 'checked' : ''}> ${esc(chatNameOf(g))}</label>`).join('')}
    <button id="commSave" class="primary wide" type="button">Save</button>
    <button id="commAnnounce" class="ghost wide" type="button">Send announcement</button>
    <button id="commClose" class="ghost wide" type="button">Close</button>
   </div>`);
  $('commClose').onclick = () => { el.hidden = true; };
  $('commSave').onclick = async () => {
    const ids = [...document.querySelectorAll('.comm-manage-g:checked')].map(x => x.value);
    if (String(id).startsWith('local-')) {
      const all = localCommunities();
      const item = all.find(x => x.id === id);
      if (item) { item.groupIds = ids; saveLocalCommunities(all); }
    } else {
      await sb().from('community_groups').delete().eq('community_id', id);
      if (ids.length) await sb().from('community_groups')
        .insert(ids.map(gid => ({ community_id: id, conversation_id: gid })));
    }
    el.hidden = true;
    window.irRenderCommunities();
  };
  $('commAnnounce').onclick = () => {
    el.hidden = true;
    if (c.announcement_conversation_id) IR().openChat(c.announcement_conversation_id);
    else alert('No announcement group yet. Create the community again with friends added.');
  };
};

// ---------------------------------------------------------------- lists filter
window.irChatLists = () => {
  try { return JSON.parse(localStorage.getItem('ir_chat_lists') || '[]'); } catch { return []; }
};
window.irSaveChatLists = lists => localStorage.setItem('ir_chat_lists', JSON.stringify(lists));
let activeList = 'all';
window.irSetActiveList = id => {
  activeList = id;
  renderListChips();
  if (window.renderChats) renderChats();
};
function renderListChips() {
  const el = $('listChips'); if (!el) return;
  const lists = window.irChatLists();
  const preset = [['all', 'All'], ['unread', 'Unread'],
    ['favorites', 'Favorites'], ['groups', 'Groups']];
  el.innerHTML = [
    ...preset.map(([id, label]) =>
      `<button type="button" class="chip ${activeList === id ? 'sel' : ''}" onclick="irSetActiveList('${id}')">${label}</button>`),
    ...lists.map(l => `<button type="button" class="chip ${activeList === l.id ? 'sel' : ''}" onclick="irSetActiveList('${l.id}')">${esc(l.name)}</button>`)
  ].join('');
}
window.irRenderListChips = renderListChips;
const prevVisible = window.irVisibleChats;
window.irVisibleChats = list => {
  let out = prevVisible ? prevVisible(list) : list;
  if (activeList === 'unread') {
    const marked = window.irMarkedUnread ? irMarkedUnread() : [];
    out = out.filter(c => c.unread > 0 || marked.includes(c.id));
  } else if (activeList === 'favorites') {
    const favs = window.irFavorites ? irFavorites() : [];
    out = out.filter(c => favs.includes(c.id));
  } else if (activeList === 'groups') {
    out = out.filter(c => c.type === 'group');
  } else if (activeList !== 'all') {
    const l = window.irChatLists().find(x => x.id === activeList);
    if (l) out = out.filter(c => (l.chatIds || []).includes(c.id));
  }
  return out;
};

// ---------------------------------------------------------------- tab / enter hooks
window.irOnTab = name => {
  if (name === 'Calls') renderCallHistory();
  if (name === 'Communities') window.irRenderCommunities();
  if (name === 'Chats') renderListChips();
};
const prevIrOnEnter = window.irOnEnter;
window.irOnEnter = () => {
  if (prevIrOnEnter) prevIrOnEnter(); // call-link check from calls.js
  window.irApplyLanguage(window.irLanguage());
  renderCallHistory();
  renderListChips();
  const u = new URLSearchParams(location.search).get('u');
  if (u && me() && u.toLowerCase() !== (me().username || '').toLowerCase()) {
    history.replaceState({}, '', location.pathname);
    handleProfileLink('?u=' + u);
  }
};
document.addEventListener('DOMContentLoaded', () => {
  window.irApplyLanguage(window.irLanguage());
});
})();
