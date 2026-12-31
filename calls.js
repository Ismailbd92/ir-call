// IR Call calls: WebRTC peer-to-peer, 1:1 and small-group mesh
// (one connection per person; good for about 4-8 people).
// Signaling: Supabase Realtime private broadcast. Each user listens on
// topic "user-<their id>" (RLS in schema.sql) and sends to the other
// person's topic with httpSend.
// Free public STUN only. Some strict networks need a TURN relay, which
// costs money, so calls on those networks may fail until TURN is approved.
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
let localStream = null, peers = {}, callVideo = true;
let pendingInvite = null, inCall = false, callParticipants = [];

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

function videoTile(id, label, stream, muted) {
  let tile = document.getElementById('tile-' + id);
  if (!tile) {
    tile = document.createElement('div');
    tile.id = 'tile-' + id;
    tile.className = 'tile';
    tile.innerHTML = `<video autoplay playsinline ${muted ? 'muted' : ''}></video><span>${esc(label)}</span>`;
    $('videoGrid').appendChild(tile);
  }
  tile.querySelector('video').srcObject = stream;
}

async function getMedia(video) {
  if (localStream) return localStream;
  localStream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: video ? { width: 640, height: 480 } : false
  });
  return localStream;
}

function makePeer(userId, label) {
  if (peers[userId]) return peers[userId];
  const pc = new RTCPeerConnection(ICE);
  peers[userId] = pc;
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  pc.onicecandidate = e => {
    if (e.candidate) signal(userId, 'ice', e.candidate).catch(() => {});
  };
  pc.ontrack = e => videoTile(userId, label || 'Friend', e.streams[0], false);
  pc.onconnectionstatechange = () => {
    $('callStatus').textContent = 'Call: ' + pc.connectionState;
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
    $('callArea').hidden = false;
    $('callStatus').textContent = video ? 'Starting video call…' : 'Starting voice call…';
    videoTile('me', 'You', localStream, true);
    const others = currentChat.memberProfiles.filter(u => u.id !== me.id);
    callParticipants = currentChat.memberProfiles.map(u => u.id);
    for (const u of others) {
      await signal(u.id, 'call-invite', {
        video, chatName: chatName(currentChat), participants: callParticipants
      });
    }
  } catch (e) {
    inCall = false;
    showError(new Error('Camera/microphone not allowed: ' + e.message));
  }
}

function endCall(notify) {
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
  $('callArea').hidden = true;
  inCall = false;
  callParticipants = [];
}

window.startCall = startCall;
$('voiceCallBtn').onclick = () => startCall(false);
$('videoCallBtn').onclick = () => startCall(true);
$('endCallBtn').onclick = () => endCall(true);
$('muteBtn').onclick = () => {
  if (localStream) localStream.getAudioTracks().forEach(t => t.enabled = !t.enabled);
};
$('camBtn').onclick = () => {
  if (localStream) localStream.getVideoTracks().forEach(t => t.enabled = !t.enabled);
};

$('acceptCall').onclick = async () => {
  $('incoming').hidden = true;
  if (!pendingInvite) return;
  const invite = pendingInvite;
  pendingInvite = null;
  try {
    callVideo = invite.payload.video;
    inCall = true;
    callParticipants = invite.payload.participants || [invite.from, me.id];
    await getMedia(callVideo);
    $('callArea').hidden = false;
    $('callStatus').textContent = 'Connecting…';
    videoTile('me', 'You', localStream, true);
    if (invite.conversationId) {
      await refresh();
      if (conversations.some(c => c.id === invite.conversationId)) {
        openChat(invite.conversationId);
        $('callArea').hidden = false;
      }
    }
    // Tell everyone already in the call; each of them offers to us,
    // which builds the full group mesh.
    for (const id of callParticipants) {
      if (id !== me.id) await signal(id, 'call-accept', { video: callVideo }, invite.conversationId);
    }
  } catch (e) {
    inCall = false;
    showError(new Error('Camera/microphone not allowed: ' + e.message));
  }
};

$('rejectCall').onclick = async () => {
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
    $('incomingText').textContent =
      `${label} is ${s.payload.video ? 'video' : 'voice'} calling you`;
    $('incoming').hidden = false;
  } else if (s.type === 'call-accept') {
    if (!inCall) return;
    $('callStatus').textContent = label + ' accepted. Connecting…';
    await callPeer(s.from, label);
  } else if (s.type === 'offer') {
    if (!inCall) return; // only accept offers inside a call we joined
    if (!localStream) await getMedia(callVideo);
    $('callArea').hidden = false;
    videoTile('me', 'You', localStream, true);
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
    $('callStatus').textContent = label + ' rejected the call.';
  } else if (s.type === 'call-end') {
    $('callStatus').textContent = label + ' ended the call.';
    endCall(false);
  }
}
