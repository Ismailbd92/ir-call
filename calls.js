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
  if (!muted) v.volume = 1;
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
function ringWavUri() {
  // 2.4s WAV: 880/660Hz beeps, generated in code (no file, no copyright).
  const rate = 8000, secs = 2.4, n = Math.floor(rate * secs);
  const buf = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate, seg = t % 1.2;
    const f = seg < 0.35 ? 880 : seg < 0.7 ? 660 : 0;
    const env = f ? Math.min(1, (seg % 0.35) * 20, (0.35 - (seg % 0.35)) * 20) : 0;
    buf[i] = f ? Math.round(Math.sin(2 * Math.PI * f * t) * 0.85 * env * 32767) : 0;
  }
  const bytes = new Uint8Array(44 + n * 2), dv = new DataView(bytes.buffer);
  const wstr = (o, t) => { for (let i = 0; i < t.length; i++) bytes[o + i] = t.charCodeAt(i); };
  wstr(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVEfmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  wstr(36, 'data'); dv.setUint32(40, n * 2, true);
  buf.forEach((v, i) => dv.setInt16(44 + i * 2, v, true));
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
  if (ringKind === 'outgoing') {
    const ring = () => tone([440, 480], 2, 0.12);
    ring();
    ringInt = setInterval(ring, 6000);
    return;
  }
  // Incoming: loud repeating pattern + HTMLAudio fallback + vibration.
  const beep = () => {
    tone([880], 0.35, 0.4);
    setTimeout(() => tone([660], 0.35, 0.4), 400);
    setTimeout(() => tone([880], 0.35, 0.4), 800);
  };
  beep();
  ringInt = setInterval(beep, 2400);
  try {
    if (!ringAudioEl) {
      ringAudioEl = new Audio(ringWavUri());
      ringAudioEl.loop = true;
      ringAudioEl.preload = 'auto';
    }
    ringAudioEl.volume = 1;
    ringAudioEl.currentTime = 0;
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
$('speakerBtn').onclick = async () => {
  speakerOn = !speakerOn;
  $('speakerBtn').classList.toggle('active', speakerOn);
  // Best effort: route remote audio to speaker/earpiece where the
  // browser supports output selection; otherwise volume only.
  const videos = document.querySelectorAll('#videoGrid .tile:not(.me) video');
  for (const v of videos) {
    v.volume = speakerOn ? 1 : 0.35;
    if (v.setSinkId && navigator.mediaDevices.enumerateDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const outs = devices.filter(d => d.kind === 'audiooutput');
        const pick = speakerOn
          ? (outs.find(d => /speaker/i.test(d.label)) || outs[0])
          : (outs.find(d => /earpiece|receiver/i.test(d.label)) || outs[0]);
        if (pick) await v.setSinkId(pick.deviceId);
      } catch {}
    }
  }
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
