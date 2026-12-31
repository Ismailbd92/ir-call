// IR Call calls: WebRTC peer-to-peer, 1:1 and small-group mesh
// (one connection per person; good for about 4-8 people).
// Signaling: Supabase Realtime private broadcast. Each user listens on
// topic "user-<their id>" (RLS in schema.sql) and sends to the other
// person's topic with httpSend.
// Free public STUN only. Some strict networks need a TURN relay, which
// costs money, so calls on those networks may fail until TURN is approved.
// Call UI: full-screen overlay for audio and video (WhatsApp/imo style).
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
function iceConfig() {
  // Privacy > Advanced > Protect IP: relay-only hides your IP, but needs a
  // TURN relay server; without one the call may not connect.
  if (window.IRSettings && IRSettings.get('protectIp'))
    return { ...ICE, iceTransportPolicy: 'relay' };
  return ICE;
}
let localStream = null, peers = {}, callVideo = true;
let pendingInvite = null, inCall = false, callParticipants = [];
let callNames = {};            // userId -> display name, for tiles/picker
let callStartedAt = null, callTimerInt = null;
let ringCtx = null, ringInt = null, ringTimeout = null;
let speakerOn = true;

async function signal(to, type, payload, conversationId) {
  const ch = sb.channel('user-' + to, { config: { private: true } });
  await ch.httpSend('signal', {
    from: me.id,
    fromName: nameOf(me),
    type,
    payload: payload || {},
    conversationId: conversationId || (currentChat ? currentChat.id : null)
  });
}

window.initSignaling = function () {
  sb.channel('user-' + me.id, { config: { private: true } })
    .on('broadcast', { event: 'signal' }, ({ payload }) => {
      handleSignal(payload).catch(() => {});
    })
    .subscribe();
};

// ---------------------------------------------------------- call screen UI
function setCallAvatar(el, name) {
  const n = String(name || '?').trim() || '?';
  let h = 0; for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  el.textContent = n[0].toUpperCase();
  el.style.background = AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function showCallScreen(name, video, status) {
  const area = $('callArea');
  area.classList.toggle('video-mode', !!video);
  area.classList.toggle('audio-mode', !video);
  $('callName').textContent = name || 'Call';
  setCallAvatar($('callAvatar'), name);
  $('callStatus').textContent = status || '';
  $('camBtn').parentElement.style.display = video ? '' : 'none';
  if (video) speakerOn = true; // video calls default to loudspeaker
  updateSpeakerUi();
  area.hidden = false;
  area.style.display = 'flex';
}

function hideCallScreen() {
  const area = $('callArea');
  area.hidden = true;
  area.style.display = 'none';
  $('addPicker').hidden = true;
}

function refreshGridMode() {
  const remotes = document.querySelectorAll('#videoGrid .tile:not(.me)');
  $('videoGrid').classList.toggle('multi', remotes.length > 1);
}

function videoTile(id, label, stream, muted) {
  let tile = document.getElementById('tile-' + id);
  if (!tile) {
    tile = document.createElement('div');
    tile.id = 'tile-' + id;
    tile.className = 'tile' + (id === 'me' ? ' me' : '');
    tile.innerHTML = `<video autoplay playsinline ${muted ? 'muted' : ''}></video><span>${esc(label)}</span>`;
    $('videoGrid').appendChild(tile);
  }
  const v = tile.querySelector('video');
  v.srcObject = stream;
  v.muted = !!muted;
  if (!muted) {
    v.volume = speakerOn ? 1 : 0.3;
    // Explicit play(): autoplay alone often left remote audio silent,
    // especially audio-only calls where the tile is invisible.
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
    applySpeakerTo(v);
  }
  refreshGridMode();
}

function startTimer() {
  if (callStartedAt) return;
  callStartedAt = Date.now();
  $('callTimer').hidden = false;
  const tick = () => {
    const s = Math.floor((Date.now() - callStartedAt) / 1000);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    $('callTimer').textContent = mm + ':' + ss;
  };
  tick();
  callTimerInt = setInterval(tick, 1000);
}

function stopTimer() {
  clearInterval(callTimerInt);
  callTimerInt = null;
  callStartedAt = null;
  $('callTimer').hidden = true;
  $('callTimer').textContent = '00:00';
}

// Ring sounds: generated tones, no audio files. Reliability (Ismail:
// "কল আসছে সাউন্ড হয়নি" — incoming call, no sound): unlock AudioContext on
// ANY first gesture and keep it unlocked, loud repeating incoming pattern,
// HTMLAudio WAV fallback, repeating vibration, and a one-time
// "Tap to enable sound" banner if the browser blocks autoplay.
let ringKind = null, ringAudioEl = null, vibrateInt = null, audioUnlocked = false;
// Built-in ringtone music: own generated melodies, no copyrighted tunes.
// notes: [frequency Hz, start sec, duration sec]
const RINGTONES = {
  classic: { label: 'Classic Ring', type: 'sine', notes: [
    [880, 0, .35], [660, .4, .35], [880, .8, .35], [660, 1.2, .35]] },
  softPiano: { label: 'Soft Piano', type: 'triangle', notes: [
    [523.25, 0, .55], [659.25, .45, .55], [783.99, .9, .7], [659.25, 1.5, .8]] },
  happy: { label: 'Happy Tune', type: 'sine', notes: [
    [523.25, 0, .28], [587.33, .3, .28], [659.25, .6, .28],
    [783.99, .9, .34], [880, 1.3, .34], [783.99, 1.7, .5]] },
  calmBells: { label: 'Calm Bells', type: 'sine', notes: [
    [659.25, 0, .9], [493.88, .7, .9], [523.25, 1.4, .9], [392, 2.1, 1.1]] },
  digital: { label: 'Digital Beat', type: 'square', notes: [
    [660, 0, .18], [880, .22, .18], [1100, .44, .18], [880, .66, .18],
    [660, .95, .18], [880, 1.17, .18], [1320, 1.39, .3]] }
};
function ringtoneChoice() {
  const c = window.IRSettings && IRSettings.get('ringtone');
  return RINGTONES[c] ? c : 'classic';
}
function melodyDuration(choice) {
  const m = RINGTONES[choice] || RINGTONES.classic;
  return Math.max(...m.notes.map(n => n[1] + n[2]));
}
function playMelody(choice, vol) {
  primeAudio();
  if (!ringCtx) return melodyDuration(choice);
  const m = RINGTONES[choice] || RINGTONES.classic;
  const t0 = ringCtx.currentTime + 0.02;
  m.notes.forEach(([f, start, dur]) => {
    const o = ringCtx.createOscillator(), g = ringCtx.createGain();
    o.frequency.value = f; o.type = m.type;
    const v = (vol || 0.4) * (m.type === 'square' ? 0.45 : 1);
    g.gain.setValueAtTime(0.0001, t0 + start);
    g.gain.exponentialRampToValueAtTime(v, t0 + start + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
    o.connect(g).connect(ringCtx.destination);
    o.start(t0 + start); o.stop(t0 + start + dur + 0.05);
  });
  return melodyDuration(choice);
}
window.irPreviewRingtone = choice => { stopRing(); playMelody(choice, 0.35); };
window.irRingtones = RINGTONES;
function ringWavUri(choice) {
  // WAV of the chosen melody, generated in code (fallback player).
  const m = RINGTONES[choice] || RINGTONES.classic;
  const rate = 8000, secs = melodyDuration(choice) + 0.6;
  const n = Math.floor(rate * secs), buf = new Int16Array(n);
  m.notes.forEach(([f, start, dur]) => {
    const from = Math.floor(start * rate), to = Math.min(n, Math.floor((start + dur) * rate));
    for (let i = from; i < to; i++) {
      const t = (i - from) / rate;
      const env = Math.min(1, t * 20) * Math.exp(-2.2 * t / dur);
      const wave = m.type === 'square'
        ? Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.5
        : Math.sin(2 * Math.PI * f * t);
      buf[i] += Math.round(wave * 0.8 * env * 32767);
    }
  });
  const bytes = new Uint8Array(44 + n * 2), dv = new DataView(bytes.buffer);
  const wstr = (o, t) => { for (let i = 0; i < t.length; i++) bytes[o + i] = t.charCodeAt(i); };
  wstr(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVEfmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  wstr(36, 'data'); dv.setUint32(40, n * 2, true);
  buf.forEach((v, i) => dv.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, v)), true));
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return 'data:audio/wav;base64,' + btoa(bin);
}
function soundBanner(show) {
  let el = document.getElementById('soundBanner');
  if (!show) { if (el) el.remove(); return; }
  if (el || localStorage.getItem('ir_sound_banner_done')) return;
  el = document.createElement('button');
  el.id = 'soundBanner'; el.type = 'button';
  el.textContent = '🔔 Tap to enable call sound';
  el.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(10px + env(safe-area-inset-top));' +
    'z-index:90;background:#0b7a6e;color:#fff;border:0;border-radius:14px;padding:14px;' +
    'font-size:16px;font-weight:700;box-shadow:0 6px 20px rgba(0,0,0,.3)';
  el.onclick = () => {
    localStorage.setItem('ir_sound_banner_done', '1');
    primeAudio(true);
    el.remove();
  };
  document.body.appendChild(el);
}
function primeAudio(testBeep) {
  try {
    if (!ringCtx) ringCtx = new (window.AudioContext || window.webkitAudioContext)();
    const done = () => {
      if (ringCtx.state === 'running') {
        audioUnlocked = true;
        soundBanner(false);
        if (testBeep) tone([880], 0.25, 0.25);
      }
    };
    if (ringCtx.state === 'suspended') {
      const p = ringCtx.resume();
      if (p && p.then) p.then(done).catch(() => soundBanner(true));
      // silent buffer unlocks iOS Safari audio
      const src = ringCtx.createBufferSource();
      src.buffer = ringCtx.createBuffer(1, 1, 22050);
      src.connect(ringCtx.destination); src.start(0);
    } else done();
  } catch { soundBanner(true); }
  return ringCtx;
}
// Unlock on the first gesture anywhere (login tap, any tap/key), keep trying
// on later gestures until running — never {once:true} only.
['pointerdown', 'touchstart', 'click', 'keydown'].forEach(ev =>
  document.addEventListener(ev, () => { if (!audioUnlocked) primeAudio(); },
    { capture: true, passive: true }));
setTimeout(() => { if (!audioUnlocked) soundBanner(true); }, 2500);

function tone(freqs, dur, vol) {
  if (!ringCtx) return;
  const t0 = ringCtx.currentTime;
  freqs.forEach(f => {
    const o = ringCtx.createOscillator(), g = ringCtx.createGain();
    o.frequency.value = f; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.03);
    g.gain.setValueAtTime(vol, t0 + Math.max(0.03, dur - 0.05));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(ringCtx.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  });
}

function startRing(kind) {
  stopRing();
  if (localStorage.getItem('ir_pref_ringtone') === 'off') return;
  if (window.IRSettings && !IRSettings.get('callNotif')) return;
  ringKind = kind || 'incoming';
  primeAudio();
  const choice = ringtoneChoice();
  if (ringKind === 'outgoing') {
    if (window.IRSettings && IRSettings.get('outgoingMusic')) {
      const play = () => playMelody(choice, 0.22);
      play();
      ringInt = setInterval(play, (melodyDuration(choice) + 0.8) * 1000);
    } else {
      const ring = () => tone([440, 480], 2, 0.12);
      ring();
      ringInt = setInterval(ring, 6000);
    }
    return;
  }
  // Incoming: chosen music, loud, repeating + HTMLAudio fallback + vibration.
  const play = () => playMelody(choice, 0.4);
  play();
  ringInt = setInterval(play, (melodyDuration(choice) + 0.7) * 1000);
  try {
    ringAudioEl = new Audio(ringWavUri(choice));
    ringAudioEl.loop = true;
    ringAudioEl.preload = 'auto';
    ringAudioEl.volume = 1;
    const p = ringAudioEl.play();
    if (p && p.catch) p.catch(() => { if (!audioUnlocked) soundBanner(true); });
  } catch { if (!audioUnlocked) soundBanner(true); }
  if (navigator.vibrate) {
    const buzz = () => navigator.vibrate([500, 250, 500, 250, 500]);
    buzz();
    vibrateInt = setInterval(buzz, 2400);
  }
  if (!audioUnlocked) soundBanner(true);
}

function stopRing() {
  clearInterval(ringInt);
  ringInt = null;
  clearInterval(vibrateInt);
  vibrateInt = null;
  ringKind = null;
  clearTimeout(ringTimeout);
  ringTimeout = null;
  if (ringAudioEl) { try { ringAudioEl.pause(); ringAudioEl.currentTime = 0; } catch {} }
  if (navigator.vibrate) navigator.vibrate(0);
  // Keep ringCtx alive (unlocked) for the next call; closing it would
  // require a new user gesture before any sound can play again.
}
window.irPrimeAudio = primeAudio;
window.irStartRing = startRing;
window.irStopRing = stopRing;

async function getMedia(video) {
  if (localStream) {
    // Upgrade an audio-only stream if this call needs camera.
    if (video && !localStream.getVideoTracks().length) {
      const extra = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
      extra.getVideoTracks().forEach(t => localStream.addTrack(t));
    }
    return localStream;
  }
  localStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: video ? { width: 640, height: 480 } : false
  });
  return localStream;
}

function makePeer(userId, label) {
  if (peers[userId]) return peers[userId];
  const pc = new RTCPeerConnection(iceConfig());
  peers[userId] = pc;
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  pc.onicecandidate = e => {
    if (e.candidate) signal(userId, 'ice', e.candidate).catch(() => {});
  };
  pc.ontrack = e => videoTile(userId, label || callNames[userId] || 'Friend', e.streams[0], false);
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      stopRing();
      $('callStatus').textContent = callVideo ? 'Video call' : 'Voice call';
      startTimer();
    } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
      $('callStatus').textContent = 'Reconnecting…';
    }
  };
  return pc;
}

async function callPeer(userId, label) {
  const pc = makePeer(userId, label);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await signal(userId, 'offer', { type: offer.type, sdp: offer.sdp });
}

async function startCall(video) {
  if (!currentChat) return showError(new Error('Pick a chat first.'));
  try {
    callVideo = video;
    inCall = true;
    await getMedia(video);
    const others = currentChat.memberProfiles.filter(u => u.id !== me.id);
    callParticipants = currentChat.memberProfiles.map(u => u.id);
    callNames = {};
    currentChat.memberProfiles.forEach(u => { callNames[u.id] = nameOf(u); });
    showCallScreen(chatName(currentChat), video,
      video ? 'Calling…' : 'Calling…');
    if (video) videoTile('me', 'You', localStream, true);
    for (const u of others) {
      await signal(u.id, 'call-invite', {
        video, chatName: chatName(currentChat), participants: callParticipants,
        names: callNames
      });
    }
    startRing('outgoing');
  } catch (e) {
    inCall = false;
    hideCallScreen();
    showError(new Error('Camera/microphone not allowed: ' + e.message));
  }
}

// Add a friend into the running call. The new person gets a normal
// call-invite with the full participant list; when they accept they
// signal call-accept to everyone, and each person offers to them,
// which extends the mesh. Existing participants get the updated list.
async function addParticipant(user) {
  if (!inCall || callParticipants.includes(user.id)) return;
  callParticipants.push(user.id);
  callNames[user.id] = nameOf(user);
  $('addPicker').hidden = true;
  $('callStatus').textContent = 'Adding ' + nameOf(user) + '…';
  if (!Object.keys(peers).length) startRing('outgoing');
  const payload = {
    video: callVideo,
    chatName: $('callName').textContent,
    participants: callParticipants,
    names: callNames
  };
  await signal(user.id, 'call-invite', payload).catch(() => {});
  for (const id of callParticipants) {
    if (id !== me.id && id !== user.id) {
      signal(id, 'call-participants', { participants: callParticipants, names: callNames })
        .catch(() => {});
    }
  }
}

function openAddPicker() {
  const list = $('addList');
  const groupMembers = (currentChat && currentChat.type === 'group')
    ? (currentChat.memberProfiles || []) : [];
  const byId = {};
  [...groupMembers, ...(friends || [])].forEach(u => { byId[u.id] = u; });
  const candidates = Object.values(byId)
    .filter(u => u.id !== me.id && !callParticipants.includes(u.id))
    .sort((a, b) => groupMembers.some(g => g.id === b.id) - groupMembers.some(g => g.id === a.id));
  list.innerHTML = candidates.length ? '' :
    '<p class="empty">No friends to add. Add friends in Contacts first.</p>';
  candidates.forEach(u => {
    const row = document.createElement('div');
    row.className = 'item clickable';
    row.innerHTML = `${avatarHtml(nameOf(u), isOnline(u))}
      <span class="grow"><span class="name">${esc(nameOf(u))}</span>
      <span class="preview" style="display:block">@${esc(u.username || '')}${groupMembers.some(g => g.id === u.id) ? ' · Group member' : ''}</span></span>
      <button class="primary small" type="button">Add</button>`;
    row.onclick = () => addParticipant(u);
    list.appendChild(row);
  });
  $('addPicker').hidden = false;
}

function endCall(notify) {
  stopRing();
  stopTimer();
  if (notify) {
    const targets = callParticipants.length
      ? callParticipants.filter(id => id !== me.id)
      : (currentChat ? currentChat.memberProfiles.filter(u => u.id !== me.id).map(u => u.id) : []);
    targets.forEach(id => signal(id, 'call-end', {}).catch(() => {}));
  }
  Object.values(peers).forEach(pc => pc.close());
  peers = {};
  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
  }
  $('videoGrid').innerHTML = '';
  hideCallScreen();
  inCall = false;
  callParticipants = [];
  callNames = {};
  $('muteBtn').classList.remove('active');
  $('camBtn').classList.remove('active');
}

window.startCall = startCall;
$('voiceCallBtn').onclick = () => { primeAudio(); startCall(false); };
$('videoCallBtn').onclick = () => { primeAudio(); startCall(true); };
$('endCallBtn').onclick = () => endCall(true);
$('muteBtn').onclick = () => {
  if (!localStream) return;
  const track = localStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  $('muteBtn').classList.toggle('active', !track.enabled);
};
$('camBtn').onclick = () => {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  $('camBtn').classList.toggle('active', !track.enabled);
};
function updateSpeakerUi() {
  const btn = $('speakerBtn');
  if (!btn) return;
  btn.classList.toggle('active', speakerOn);
  btn.setAttribute('aria-pressed', speakerOn ? 'true' : 'false');
  const label = $('speakerLabel');
  if (label) label.textContent = speakerOn ? 'Speaker' : 'Earpiece';
}
async function applySpeakerTo(el) {
  if (!el) return;
  el.muted = false;
  el.volume = speakerOn ? 1 : 0.3;
  if (el.setSinkId && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outs = devices.filter(d => d.kind === 'audiooutput');
      const pick = speakerOn
        ? (outs.find(d => /speaker|loud/i.test(d.label)) ||
           outs.find(d => d.deviceId === 'default') || outs[0])
        : (outs.find(d => /earpiece|receiver|handset/i.test(d.label)) ||
           outs.find(d => d.deviceId === 'communications') || outs[0]);
      if (pick && pick.deviceId) await el.setSinkId(pick.deviceId);
    } catch {}
  }
  const p = el.play && el.play();
  if (p && p.catch) p.catch(() => {});
}
async function applySpeaker() {
  updateSpeakerUi();
  const els = document.querySelectorAll('#videoGrid .tile:not(.me) video, #videoGrid .tile:not(.me) audio');
  for (const el of els) await applySpeakerTo(el);
  return els.length;
}
window.irApplySpeaker = applySpeaker;
window.irSpeakerOn = () => speakerOn;
$('speakerBtn').onclick = async () => {
  primeAudio();
  speakerOn = !speakerOn;
  await applySpeaker();
  $('callStatus').textContent = speakerOn ? 'Speaker on' : 'Earpiece';
};
$('addBtn').onclick = openAddPicker;
$('addClose').onclick = () => { $('addPicker').hidden = true; };

$('acceptCall').onclick = async () => {
  stopRing();
  $('incoming').hidden = true;
  if (!pendingInvite) return;
  const invite = pendingInvite;
  pendingInvite = null;
  try {
    callVideo = invite.payload.video;
    inCall = true;
    callParticipants = invite.payload.participants || [invite.from, me.id];
    callNames = invite.payload.names || {};
    callNames[invite.from] = invite.fromName || callNames[invite.from] || 'Friend';
    await getMedia(callVideo);
    showCallScreen(invite.payload.chatName || invite.fromName || 'Call',
      callVideo, 'Connecting…');
    if (callVideo) videoTile('me', 'You', localStream, true);
    if (invite.conversationId) {
      await refresh();
      if (conversations.some(c => c.id === invite.conversationId)) {
        openChat(invite.conversationId);
        // Call screen stays full-screen over the chat.
        showCallScreen(invite.payload.chatName || invite.fromName || 'Call',
          callVideo, 'Connecting…');
        if (callVideo) videoTile('me', 'You', localStream, true);
      }
    }
    // Tell everyone already in the call; each of them offers to us,
    // which builds the full group mesh.
    for (const id of callParticipants) {
      if (id !== me.id) await signal(id, 'call-accept', { video: callVideo }, invite.conversationId);
    }
  } catch (e) {
    inCall = false;
    hideCallScreen();
    showError(new Error('Camera/microphone not allowed: ' + e.message));
  }
};

$('rejectCall').onclick = async () => {
  stopRing();
  $('incoming').hidden = true;
  if (pendingInvite) await signal(pendingInvite.from, 'call-reject', {}).catch(() => {});
  pendingInvite = null;
};

async function handleSignal(s) {
  if (!s || !s.from || s.from === me.id) return;
  const label = s.fromName || 'Friend';
  if (s.type === 'call-invite') {
    if (inCall) { await signal(s.from, 'call-reject', {}).catch(() => {}); return; }
    pendingInvite = s;
    setCallAvatar($('incomingAvatar'), label);
    $('incomingText').textContent = label;
    $('incomingSub').textContent =
      'IR Call ' + (s.payload.video ? 'video' : 'voice') + ' call';
    $('incoming').hidden = false;
    startRing('incoming');
    ringTimeout = setTimeout(() => {
      if (pendingInvite === s) $('rejectCall').click();
    }, 45000);
  } else if (s.type === 'call-participants') {
    if (!inCall) return;
    callParticipants = s.payload.participants || callParticipants;
    callNames = Object.assign({}, callNames, s.payload.names || {});
  } else if (s.type === 'call-accept') {
    if (!inCall) return;
    stopRing();
    if (!callParticipants.includes(s.from)) callParticipants.push(s.from);
    callNames[s.from] = label;
    $('callStatus').textContent = 'Connecting…';
    await callPeer(s.from, label);
  } else if (s.type === 'offer') {
    if (!inCall) return; // only accept offers inside a call we joined
    if (!localStream) await getMedia(callVideo);
    if ($('callArea').hidden) {
      showCallScreen(label, callVideo, 'Connecting…');
      if (callVideo) videoTile('me', 'You', localStream, true);
    }
    const pc = makePeer(s.from, label);
    await pc.setRemoteDescription(new RTCSessionDescription(s.payload));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await signal(s.from, 'answer', { type: answer.type, sdp: answer.sdp });
  } else if (s.type === 'answer') {
    const pc = peers[s.from];
    if (pc) await pc.setRemoteDescription(new RTCSessionDescription(s.payload));
  } else if (s.type === 'ice') {
    const pc = peers[s.from];
    if (pc) {
      try { await pc.addIceCandidate(new RTCIceCandidate(s.payload)); } catch {}
    }
  } else if (s.type === 'call-reject') {
    stopRing();
    $('callStatus').textContent = label + ' declined the call.';
    if (!Object.keys(peers).length) setTimeout(() => { if (inCall) endCall(false); }, 1600);
  } else if (s.type === 'call-end') {
    if (peers[s.from]) { peers[s.from].close(); delete peers[s.from]; }
    const tile = document.getElementById('tile-' + s.from);
    if (tile) tile.remove();
    refreshGridMode();
    callParticipants = callParticipants.filter(id => id !== s.from);
    if (!Object.keys(peers).length) {
      $('callStatus').textContent = 'Call ended';
      setTimeout(() => endCall(false), 900);
    } else {
      $('callStatus').textContent = label + ' left the call.';
    }
  }
}
