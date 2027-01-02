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
let localStream = null, peers = {}, pendingIce = {}, callVideo = true;
let noiseCancelOn = localStorage.getItem('ir_noise_cancel') !== '0';
let pendingInvite = null, inCall = false, callParticipants = [];
let callNames = {};            // userId -> display name, for tiles/picker
let callStartedAt = null, callTimerInt = null;
let callLogInfo = null; // {convId,video,dir,logged} caller inserts chat bubble
let ringCtx = null, ringInt = null, ringTimeout = null;
let speakerOn = false; // audio calls start on earpiece

async function signal(to, type, payload, conversationId) {
  const msg = {
    from: me.id,
    fromName: nameOf(me),
    type,
    payload: payload || {},
    conversationId: conversationId || (currentChat ? currentChat.id : null)
  };
  // Direct REST broadcast with the session token first: httpSend on a
  // never-joined private channel can go out without the user token and
  // be rejected by the realtime RLS insert policy, which silently ate
  // call-accept signals (caller never saw the answer).
  try {
    const { data } = await sb.auth.getSession();
    const tok = data && data.session && data.session.access_token;
    const cfg = window.IRVOICE_CONFIG || {};
    if (tok && cfg.supabaseUrl) {
      const r = await fetch(cfg.supabaseUrl + '/realtime/v1/api/broadcast', {
        method: 'POST',
        headers: {
          apikey: cfg.supabasePublishableKey,
          Authorization: 'Bearer ' + tok,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ messages: [{ topic: 'user-' + to, event: 'signal', private: true, payload: msg }] })
      });
      if (r.ok) return;
    }
  } catch (e) { /* fall through to httpSend */ }
  const ch = sb.channel('user-' + to, { config: { private: true } });
  await ch.httpSend('signal', msg);
}

window.__irCall={signal:(to,t,pl,c)=>signal(to,t,pl,c),get inCall(){return inCall},end:()=>endCall(true)};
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
  $('camBtn').parentElement.style.display = '';
  speakerOn = !!video; // video = loudspeaker, voice = earpiece
  updateSpeakerUi();
  area.hidden = false;
  area.style.display = 'flex';
}

function hideCallScreen() {
  const area = $('callArea');
  area.hidden = true;
  area.style.display = 'none';
  const ap=$('addPicker'); if(ap) ap.hidden=true;
  const gb=$('callGreenBar'); if(gb) gb.hidden=true;
  const cf=$('callFloat'); if(cf) cf.hidden=true;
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
    tile.innerHTML = `<video autoplay playsinline ${muted ? 'muted' : ''}></video><span>${esc(label)}</span>` + (id === 'me' ? '<div class="pip-tools"><button type="button" aria-label="Flip camera" onclick="document.getElementById(\'flipBtn\').click()"><span class="ir-ic" data-ic="flip"></span></button><button type="button" aria-label="Filter" onclick="document.getElementById(\'filterBtn\').click()"><span class="ir-ic" data-ic="filter"></span></button></div>' : '');
    $('videoGrid').appendChild(tile);
    if (id === 'me') makePreviewDraggable(tile);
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

// Own camera preview: tap = small/medium/large, drag = move it.
function makePreviewDraggable(tile) {
  if (tile.dataset.dragReady) return;
  tile.dataset.dragReady = '1';
  tile.style.touchAction = 'none';
  const sizes = [[96,136],[144,204],[200,284]];
  let sizeIdx = 0, startX = 0, startY = 0, origX = 0, origY = 0, moved = false;
  tile.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    const r = tile.getBoundingClientRect();
    startX = e.clientX; startY = e.clientY; origX = r.left; origY = r.top; moved = false;
    tile.setPointerCapture && e.pointerId !== undefined && tile.setPointerCapture(e.pointerId);
  });
  tile.addEventListener('pointermove', e => {
    if (!startX && !startY) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (Math.abs(dx) + Math.abs(dy) > 8) moved = true;
    if (!moved) return;
    const w = tile.offsetWidth, h = tile.offsetHeight;
    const x = Math.min(Math.max(4, origX + dx), innerWidth - w - 4);
    const y = Math.min(Math.max(4, origY + dy), innerHeight - h - 4);
    tile.style.setProperty('left', x + 'px', 'important');
    tile.style.setProperty('top', y + 'px', 'important');
    tile.style.setProperty('right', 'auto', 'important');
  });
  tile.addEventListener('pointerup', e => {
    if (e.target.closest('button')) return;
    if (!moved && (startX || startY)) {
      sizeIdx = (sizeIdx + 1) % sizes.length;
      tile.style.setProperty('width', sizes[sizeIdx][0] + 'px', 'important');
      tile.style.setProperty('height', sizes[sizeIdx][1] + 'px', 'important');
    }
    startX = 0; startY = 0; moved = false;
  });
  tile.addEventListener('pointercancel', () => { startX = 0; startY = 0; moved = false; });
}

function startTimer() {
  if (callStartedAt) return;
  callStartedAt = Date.now();
  $('callTimer').hidden = false;
  const tick = () => {
    const s = Math.floor((Date.now() - callStartedAt) / 1000);
    const mm = String(Math.floor(s / 60));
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
let ringNodes = [];
// Built-in ringtone music: own generated melodies, no copyrighted tunes.
// notes: [frequency Hz, start sec, duration sec]
const RINGTONES = {
  // Default: own bright marimba melody (iPhone-like brightness, original
  // tune), high notes that cut through, loops until answered.
  brightMarimba: { label: 'Bright Marimba', type: 'marimba', notes: [
    [523.25,0,.5,.55],[1046.5,0,.42],[1318.51,.19,.42],[1567.98,.38,.5],
    [1318.51,.62,.42],[1760,.81,.55],[1567.98,1.08,.5],[1318.51,1.32,.42],
    [392,1.56,.5,.55],[1174.66,1.56,.42],[1567.98,1.75,.42],[2093,1.94,.6],
    [1567.98,2.24,.5],[1318.51,2.48,.42],[1174.66,2.67,.42],[1046.5,2.86,.7],
    [523.25,3.3,.5,.55],[1046.5,3.3,.42],[1567.98,3.49,.42],[2093,3.68,.65],
    [1760,4.02,.5],[1567.98,4.26,.75]] },
  // Musical phrases (melody + soft harmony), NOT tu-tu beeps. Ismail
  // 2026-12-31: "কল আসলে টু টু টু করে শুদু" — incoming must be music.
  softPiano: { label: 'Soft Piano', type: 'triangle', notes: [
    [261.63,0,1.6,.35],[329.63,0,1.6,.3],[392,0,1.6,.3],
    [523.25,.1,.6],[659.25,.55,.6],[783.99,1,.75],[659.25,1.65,.85],
    [349.23,2.3,1.6,.35],[440,2.3,1.6,.3],[523.25,2.3,1.6,.3],
    [698.46,2.4,.6],[659.25,2.95,.6],[587.33,3.4,.7],[523.25,4,.95]] },
  happy: { label: 'Happy Tune', type: 'sine', notes: [
    [523.25,0,.3],[587.33,.32,.3],[659.25,.64,.3],[783.99,.96,.42],
    [880,1.44,.34],[783.99,1.82,.34],[659.25,2.2,.42],[587.33,2.68,.34],
    [523.25,3.06,.34],[659.25,3.44,.55],[783.99,4.04,.8]] },
  classic: { label: 'Classic Ring', type: 'sine', notes: [
    [659.25,0,.45],[783.99,.5,.45],[880,1,.6],[783.99,1.7,.45],
    [659.25,2.2,.45],[587.33,2.7,.45],[523.25,3.2,.9]] },
  calmBells: { label: 'Calm Bells', type: 'sine', notes: [
    [659.25,0,1.1],[493.88,.75,1.1],[523.25,1.5,1.1],[392,2.25,1.3],
    [440,3.3,1.1],[523.25,4.05,1.4]] },
  digital: { label: 'Digital Beat', type: 'triangle', notes: [
    [523.25,0,.22],[659.25,.26,.22],[783.99,.52,.22],[1046.5,.78,.34],
    [783.99,1.2,.22],[880,1.46,.22],[1046.5,1.72,.5],
    [659.25,2.35,.22],[783.99,.0+2.61,.22],[523.25,2.87,.6]] },
  morningBirds: { label: 'Morning Birds', type: 'sine', notes: [
    [1318.5,0,.16],[1568,.18,.16],[1318.5,.36,.24],[1760,.72,.18],
    [1568,.92,.18],[1318.5,1.12,.3],[1174.66,1.6,.16],[1318.5,1.78,.16],
    [1568,1.96,.34],[1318.5,2.5,.55]] },
  oceanWave: { label: 'Ocean Wave', type: 'sine', notes: [
    [196,0,2.2,.4],[293.66,0,2.2,.3],[392,.3,1.9,.3],
    [523.25,.9,1.1,.45],[659.25,1.5,.9,.4],[587.33,2.2,1.2,.45],
    [440,3,1.4,.4],[392,3.9,1.6,.45]] },
  guitarStrum: { label: 'Guitar Strum', type: 'triangle', notes: [
    [164.81,0,.9,.5],[246.94,.07,.9,.45],[329.63,.14,.9,.45],
    [415.3,.21,.9,.4],[493.88,.28,1,.4],[659.25,.35,1.1,.45],
    [146.83,1.6,.9,.5],[220,1.67,.9,.45],[293.66,1.74,.9,.45],
    [369.99,1.81,.9,.4],[440,1.88,1,.4],[587.33,1.95,1.2,.45]] },
  marimbaPop: { label: 'Marimba Pop', type: 'sine', notes: [
    [523.25,0,.32],[659.25,.34,.32],[783.99,.68,.32],[659.25,1.02,.32],
    [880,1.36,.4],[783.99,1.8,.32],[659.25,2.14,.32],[523.25,2.48,.55],
    [587.33,3.15,.32],[659.25,3.49,.7]] },
  sweetViolin: { label: 'Sweet Violin', type: 'sawtooth', notes: [
    [440,0,1.1,.32],[523.25,1.05,1.1,.32],[659.25,2.1,1.3,.34],
    [587.33,3.35,1.1,.32],[523.25,4.4,1.5,.34]] }
};
function ringtoneChoice() {
  const c = window.IRSettings && IRSettings.get('ringtone');
  if (c === 'none') return 'none';
  return RINGTONES[c] ? c : 'brightMarimba';
}
function melodyDuration(choice) {
  const m = RINGTONES[choice] || RINGTONES.brightMarimba;
  return Math.max(...m.notes.map(n => n[1] + n[2]));
}
let ringMaster = null;
function ringInput() {
  // Limiter + near-full master: maximum loudness without clipping, even
  // when marimba notes overlap.
  if (!ringMaster || ringMaster.ctx !== ringCtx) {
    const comp = ringCtx.createDynamicsCompressor();
    comp.threshold.value = -8; comp.knee.value = 6; comp.ratio.value = 16;
    comp.attack.value = 0.003; comp.release.value = 0.18;
    const master = ringCtx.createGain(); master.gain.value = 0.98;
    comp.connect(master).connect(ringCtx.destination);
    ringMaster = { ctx: ringCtx, input: comp };
  }
  return ringMaster.input;
}
function playMelody(choice, vol) {
  primeAudio();
  if (!ringCtx) return melodyDuration(choice);
  if (choice === 'none') return 0;
  const m = RINGTONES[choice] || RINGTONES.brightMarimba;
  const t0 = ringCtx.currentTime + 0.02;
  const out = ringInput();
  m.notes.forEach(([f, start, dur, nv]) => {
    const v = (vol || 0.9) * (nv || 1) * (m.type === 'square' ? 0.45 : m.type === 'sawtooth' ? 0.4 : 1);
    // Marimba = fundamental + bar harmonics, sharp attack, fast decay.
    const partials = m.type === 'marimba'
      ? [[1, 1, 1], [2, 0.16, 0.45], [3.92, 0.34, 0.3]]
      : [[1, 1, 1]];
    partials.forEach(([mult, gv, dv]) => {
      const o = ringCtx.createOscillator(), g = ringCtx.createGain();
      o.frequency.value = f * mult;
      o.type = m.type === 'marimba' ? 'sine' : m.type;
      g.gain.setValueAtTime(0.0001, t0 + start);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v * gv), t0 + start + (m.type === 'marimba' ? 0.006 : 0.03));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + Math.max(0.08, dur * dv));
      o.connect(g).connect(out); ringNodes.push(o);
      o.start(t0 + start); o.stop(t0 + start + dur + 0.05);
    });
  });
  return melodyDuration(choice);
}
window.irPreviewRingtone = choice => { stopRing(); playMelody(choice, 0.95); };
window.irRingtones = RINGTONES;
function ringWavUri(choice) {
  // WAV of the chosen melody, generated in code (fallback player).
  const m = RINGTONES[choice] || RINGTONES.brightMarimba;
  const rate = 8000, secs = melodyDuration(choice) + 0.6;
  const n = Math.floor(rate * secs), mix = new Float32Array(n);
  m.notes.forEach(([f, start, dur, nv]) => {
    const from = Math.floor(start * rate), to = Math.min(n, Math.floor((start + dur) * rate));
    for (let i = from; i < to; i++) {
      const t = (i - from) / rate;
      const env = Math.min(1, t * 160) * Math.exp(-3.2 * t / dur);
      let wave;
      if (m.type === 'marimba') {
        wave = Math.sin(2 * Math.PI * f * t)
          + 0.16 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-4 * t)
          + 0.34 * Math.sin(2 * Math.PI * f * 3.92 * t) * Math.exp(-7 * t);
      } else if (m.type === 'square') {
        wave = Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.5;
      } else wave = Math.sin(2 * Math.PI * f * t);
      mix[i] += wave * (nv || 1) * env;
    }
  });
  // Peak-normalize: loudest possible WAV without clipping.
  let peak = 0;
  mix.forEach(v => { peak = Math.max(peak, Math.abs(v)); });
  const scale = peak > 0 ? 0.97 / peak : 1;
  const buf = new Int16Array(n);
  mix.forEach((v, i) => { buf[i] = Math.round(v * scale * 32767); });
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
  el.innerHTML = '<span class="ir-ic" data-ic="bell"></span> Tap to enable call sound';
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
        if (testBeep) tone([880], 0.25, 0.6);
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
    o.connect(g).connect(ringInput()); ringNodes.push(o);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  });
}

function startRing(kind) {
  stopRing();
  ringKind = kind || 'incoming';
  const ringMuted = localStorage.getItem('ir_pref_ringtone') === 'off' ||
    (window.IRSettings && !IRSettings.get('callNotif'));
  primeAudio();
  const choice = ringtoneChoice();
  if (ringKind === 'outgoing') {
    if (window.IRSettings && IRSettings.get('outgoingMusic')) {
      const play = () => playMelody(choice, 0.55);
      play();
      ringInt = setInterval(play, (melodyDuration(choice) + 0.8) * 1000);
    } else {
      const ring = () => tone([440, 480], 2, 0.32);
      ring();
      ringInt = setInterval(ring, 6000);
    }
    return;
  }
  if (window.irInFocus && irInFocus()) return; // focus schedule: silent ring
  // Incoming: chosen MUSIC melody, loud, looping. ONE source only —
  // playing WebAudio + WAV together made a muddy tu-tu beep. WebAudio
  // when unlocked; WAV loop only as fallback when context is blocked.
  const ctxReady = ringCtx && ringCtx.state === 'running';
  if (choice === 'none' || ringMuted) { /* silent ringtone: vibration only */ }
  else if (ctxReady) {
    const play = () => playMelody(choice, 0.95);
    play();
    ringInt = setInterval(play, (melodyDuration(choice) + 0.45) * 1000);
  } else {
    try {
      ringAudioEl = new Audio(ringWavUri(choice));
      ringAudioEl.loop = true;
      ringAudioEl.preload = 'auto';
      ringAudioEl.volume = 1;
      const p = ringAudioEl.play();
      if (p && p.catch) p.catch(() => soundBanner(true));
    } catch { soundBanner(true); }
  }
  const vibMode = (window.IRSettings && IRSettings.get('callVibrate')) || 'default';
  const vibPattern = { default: [500,250,500,250,500], short: [200,150,200],
    long: [900,200,900], off: null }[vibMode];
  if (navigator.vibrate && vibPattern) {
    const buzz = () => navigator.vibrate(vibPattern);
    buzz();
    vibrateInt = setInterval(buzz, 2400);
  }
  if (!audioUnlocked) soundBanner(true);
}

function stopRing() {
  ringNodes.forEach(o => { try { o.stop(); } catch {} });
  ringNodes = [];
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
window.irAudioCtx = () => ringCtx;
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
    audio: { echoCancellation: true, noiseSuppression: noiseCancelOn },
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
  pc.onnegotiationneeded = async () => {
    try {
      if (pc.signalingState !== 'stable') return;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await signal(userId, 'offer', { type: offer.type, sdp: offer.sdp });
    } catch {}
  };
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

let outgoingTimeout = null;
async function startCall(video) {
  if (inCall) return;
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
    callLogInfo = { convId: currentChat.id, video: !!video, dir: 'outgoing', logged: false };
    startRing('outgoing');
    clearTimeout(outgoingTimeout);
    outgoingTimeout = setTimeout(() => {
      if (inCall && !Object.keys(peers).length) {
        $('callStatus').textContent = 'No answer';
        setTimeout(() => { if (inCall && !Object.keys(peers).length) endCall(true); }, 1200);
      }
    }, 45000);
    if (window.irLogCall) irLogCall({dir:'outgoing',video,name:chatName(currentChat),peerId:others[0]&&others[0].id,convId:currentChat.id});
    if (window.irPushNotify) others.forEach(u=>irPushNotify(u.id,'IR Call','Incoming '+(video?'video':'voice')+' call from '+nameOf(me),'call'));
  } catch (e) {
    const invited = (callParticipants || []).filter(id => me && id !== me.id);
    inCall = false;
    if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
    invited.forEach(id => signal(id, 'call-end', {}).catch(() => {}));
    hideCallScreen();
    showError(new Error('Call could not start: ' + e.message));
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
  const groupMembers = (currentChat && currentChat.type === 'group') ? (currentChat.memberProfiles || []) : [];
  const byId = {};
  [...groupMembers, ...(friends || [])].forEach(u => { byId[u.id] = u; });
  const candidates = Object.values(byId)
    .filter(u => u.id !== me.id && !callParticipants.includes(u.id))
    .sort((a, b) => groupMembers.some(g => g.id === b.id) - groupMembers.some(g => g.id === a.id));
  list.innerHTML = candidates.length ? '' : '<p class="empty">No friends to add. Add friends in Contacts first.</p>';
  candidates.forEach(u => {
    const row = document.createElement('div');
    row.className = 'item clickable';
    row.innerHTML = `${avatarHtml(nameOf(u), isOnline(u))}<span class="grow"><span class="name">${esc(nameOf(u))}</span><span class="preview" style="display:block">@${esc(u.username || '')}</span></span><button class="primary small" type="button">Add</button>`;
    row.onclick = () => addParticipant(u);
    list.appendChild(row);
  });
  $('addPicker').hidden = false;
}

function endCall(notify) {
  stopRing();
  const durSec = callStartedAt ? Math.floor((Date.now() - callStartedAt) / 1000) : 0;
  if (callLogInfo && !callLogInfo.logged && callLogInfo.dir === 'outgoing' && callLogInfo.convId) {
    callLogInfo.logged = true;
    const body = 'CALLLOG|' + JSON.stringify({ video: callLogInfo.video, dur: durSec, missed: durSec === 0 });
    sb.from('messages').insert({ conversation_id: callLogInfo.convId, sender_id: me.id, kind: 'text', body })
      .then(() => { if (currentChat && currentChat.id === callLogInfo.convId) loadMessages(); }, () => {});
  }
  callLogInfo = null;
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
  clearTimeout(outgoingTimeout); pendingIce = {};
  onHold = false; filterMode = 'none'; cancelAnimationFrame(filterRaf); filterRaf = null; if (typeof filterOutTrack !== 'undefined' && filterOutTrack) { try { filterOutTrack.stop(); } catch {} filterOutTrack = null; }
  if (screenStream) { screenStream.getTracks().forEach(t => t.stop()); screenStream = null; }
  const jb = document.getElementById('joinableBar'); if (jb) jb.hidden = true;
  ['holdBtn','filterBtn','screenBtn'].forEach(id => { const b = $(id); if (b) b.classList.remove('active'); });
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
$('camBtn').onclick = async () => {
  if (!localStream) return;
  let track = localStream.getVideoTracks()[0];
  if (!track) {
    try {
      const extra = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
      track = extra.getVideoTracks()[0];
      localStream.addTrack(track);
      Object.values(peers).forEach(pc => { try { pc.addTrack(track, localStream); } catch (e) {} });
      callVideo = true;
      $('callArea').classList.add('video-mode'); $('callArea').classList.remove('audio-mode');
      videoTile('me', 'You', localStream, true);
      $('camBtn').classList.add('active');
    } catch (e) { irToast('Camera could not start.'); }
    return;
  }
  track.enabled = !track.enabled;
  $('camBtn').classList.toggle('active', track.enabled);
};
function updateSpeakerUi() {
  const btn = $('speakerBtn');
  if (!btn) return;
  btn.classList.toggle('active', speakerOn);
  btn.setAttribute('aria-pressed', speakerOn ? 'true' : 'false');
  const label = $('speakerLabel');
  if (label) label.textContent = speakerOn ? 'Speaker' : 'Earpiece';
}
const speakerGain = () => speakerOn ? 1.0 : 0.35;
window.irSpeakerGain = speakerGain;
let speakerCtx = null;
const speakerChains = new WeakMap();
function ensureSpeakerChain(el) {
  // Android Chrome often ignores <video>.volume for WebRTC audio, so route
  // the remote stream through a WebAudio gain node: earpiece 0.35, speaker 1.
  if (!el.srcObject || !(window.AudioContext || window.webkitAudioContext)) return null;
  let chain = speakerChains.get(el);
  if (chain && chain.stream === el.srcObject) return chain;
  try {
    if (!speakerCtx) speakerCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = speakerCtx.createMediaStreamSource(el.srcObject);
    const gain = speakerCtx.createGain();
    gain.gain.value = speakerGain();
    source.connect(gain); gain.connect(speakerCtx.destination);
    chain = { source, gain, stream: el.srcObject };
    speakerChains.set(el, chain);
    return chain;
  } catch (e) { return null; }
}
async function pickOutputDevice() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return null;
  try {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'audiooutput');
    return speakerOn
      ? (outs.find(x => /speaker|loud/i.test(x.label)) || outs.find(x => x.deviceId === 'default') || outs[0])
      : (outs.find(x => /earpiece|receiver|handset/i.test(x.label)) ||
         outs.find(x => x.deviceId === 'communications') || outs[0]);
  } catch (e) { return null; }
}
async function applySpeakerTo(el) {
  if (!el) return;
  const chain = ensureSpeakerChain(el);
  if (chain && speakerCtx.state === 'running') {
    // Gain node carries the audio; mute the element to avoid double sound.
    el.muted = true; el.volume = 0;
    chain.gain.gain.setTargetAtTime(speakerGain(), speakerCtx.currentTime, 0.03);
    const pick = await pickOutputDevice();
    if (pick && pick.deviceId && speakerCtx.setSinkId) {
      try { await speakerCtx.setSinkId(pick.deviceId); } catch (e) {}
    }
  } else {
    // AudioContext not running yet: keep element audible (never silent),
    // resume and re-apply gain routing once it unlocks.
    el.muted = false;
    el.volume = speakerGain();
    if (chain && speakerCtx.state === 'suspended')
      speakerCtx.resume().then(() => applySpeakerTo(el)).catch(() => {});
    const pick = await pickOutputDevice();
    if (pick && pick.deviceId && el.setSinkId) {
      try { await el.setSinkId(pick.deviceId); } catch (e) {}
    }
    const p = el.play && el.play();
    if (p && p.catch) p.catch(() => {});
  }
}
async function applySpeaker() {
  updateSpeakerUi();
  const els = document.querySelectorAll('#videoGrid .tile:not(.me) video, #videoGrid .tile:not(.me) audio');
  for (const el of els) await applySpeakerTo(el);
  return els.length;
}
window.irApplySpeaker = applySpeaker;
window.irSpeakerOn = () => speakerOn;
$('addClose').onclick = () => { $('addPicker').hidden = true; };
$('speakerBtn').onclick = async () => {
  primeAudio();
  speakerOn = !speakerOn;
  await applySpeaker();
  $('callStatus').textContent = speakerOn ? 'Speaker on 🔊' : 'Earpiece';
};

$('acceptCall').onclick = async () => {
  if (pendingInvite && window.irLogCall) irLogCall({dir:'incoming',video:!!pendingInvite.payload.video,name:pendingInvite.fromName||'Friend',peerId:pendingInvite.from,convId:pendingInvite.conversationId,missed:false});
  stopRing();
  $('incoming').hidden = true;
  if (!pendingInvite) return;
  const invite = pendingInvite;
  pendingInvite = null;
  try {
    callLogInfo = { convId: invite.conversationId || null, video: !!invite.payload.video, dir: 'incoming', logged: true };
    callVideo = invite.payload.video && !incomingVideoOff; stopIncomingPreview();
    inCall = true;
    callParticipants = invite.payload.participants || [invite.from, me.id];
    callNames = invite.payload.names || {};
    callNames[invite.from] = invite.fromName || callNames[invite.from] || 'Friend';
    showCallScreen(invite.payload.chatName || invite.fromName || 'Call',
      callVideo, 'Connecting…');
    // Signal accept FIRST, before mic/camera and chat refresh: if any of
    // those hung or failed, the caller never learned we answered and the
    // call died ringing on their side while we sat on "Connecting…".
    for (const id of callParticipants) {
      if (id !== me.id) signal(id, 'call-accept', { video: callVideo }, invite.conversationId).catch(() => {});
    }
    // Re-send once shortly after, in case the first packet was lost
    // while the socket was waking up. Duplicate accepts are harmless:
    // makePeer reuses the existing peer.
    setTimeout(() => {
      if (!inCall) return;
      for (const id of callParticipants) {
        if (id !== me.id && !peers[id]) signal(id, 'call-accept', { video: callVideo }, invite.conversationId).catch(() => {});
      }
    }, 2500);
    await getMedia(callVideo);
    if (callVideo) videoTile('me', 'You', localStream, true);
    if (invite.conversationId) {
      try {
        await refresh();
        if (conversations.some(c => c.id === invite.conversationId)) {
          openChat(invite.conversationId);
          // Call screen stays full-screen over the chat.
          showCallScreen(invite.payload.chatName || invite.fromName || 'Call',
            callVideo, 'Connecting…');
          if (callVideo) videoTile('me', 'You', localStream, true);
        }
      } catch (e) { /* chat refresh must not kill an answered call */ }
    }
  } catch (e) {
    inCall = false;
    hideCallScreen();
    showError(new Error('Camera/microphone not allowed: ' + e.message));
  }
};

$('rejectCall').onclick = async () => { stopIncomingPreview(); if (pendingInvite && window.irLogCall) irLogCall({dir:'incoming',video:!!pendingInvite.payload.video,name:pendingInvite.fromName||'Friend',peerId:pendingInvite.from,convId:pendingInvite.conversationId,missed:true});
  if (window.irCallMissed) irCallMissed();
  stopRing();
  $('incoming').hidden = true;
  if (pendingInvite) await signal(pendingInvite.from, 'call-reject', {}).catch(() => {});
  pendingInvite = null;
};

async function handleSignal(s) {
  if (!s || !s.from || s.from === me.id) return;
  if (window.irExtraSignal && await irExtraSignal(s)) return;
  const label = s.fromName || 'Friend';
  if (s.type === 'call-invite') {
    if (inCall) { showJoinable(s); return; }
    pendingInvite = s; startIncomingPreview(!!s.payload.video);
    if (window.irLogCall) irLogCall({dir:'incoming',video:!!s.payload.video,name:label,peerId:s.from,convId:s.conversationId});
    setCallAvatar($('incomingAvatar'), label);
    $('incomingText').textContent = label;
    $('incomingSub').textContent =
      'IR Call ' + (s.payload.video ? 'video' : 'voice') + ' call';
    $('incoming').hidden = false;
    startRing('incoming');
    ringTimeout = setTimeout(() => {
      if (pendingInvite === s) $('rejectCall').click();
    }, 45000);
  } else if (s.type === 'call-reaction') { showCallReaction(s.payload.emoji); } else if (s.type === 'call-hold') {
    $('callStatus').textContent = s.payload.on ? label + ' put you on hold ⏸' : 'Voice call';
  } else if (s.type === 'call-link-request') {
    if (!s.payload.code || s.payload.code !== localStorage.getItem('ir_call_link')) return;
    if (inCall) {
      if (confirm(label + ' wants to join this call. Add them?'))
        addParticipant({ id: s.from, username: '', display_name: label });
    } else if (confirm(label + ' wants to join your call link. Start call?')) {
      callVideo = !!s.payload.video; inCall = true;
      callParticipants = [me.id, s.from]; callNames = { [s.from]: label };
      await getMedia(callVideo);
      showCallScreen(label, callVideo, 'Calling…');
      if (callVideo) videoTile('me', 'You', localStream, true);
      await signal(s.from, 'call-invite', { video: callVideo, chatName: nameOf(me),
        participants: callParticipants, names: { [me.id]: nameOf(me) } });
      startRing('outgoing');
    }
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
    for (const cand of pendingIce[s.from] || []) { try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {} }
    delete pendingIce[s.from];
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await signal(s.from, 'answer', { type: answer.type, sdp: answer.sdp });
  } else if (s.type === 'answer') {
    const pc = peers[s.from];
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(s.payload));
      for (const cand of pendingIce[s.from] || []) { try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {} }
      delete pendingIce[s.from];
    }
  } else if (s.type === 'ice') {
    const pc = peers[s.from];
    if (pc && pc.remoteDescription) {
      try { await pc.addIceCandidate(new RTCIceCandidate(s.payload)); } catch {}
    } else {
      (pendingIce[s.from] = pendingIce[s.from] || []).push(s.payload);
    }
  } else if (s.type === 'call-reject') {
    if (!inCall) return;
    callParticipants = callParticipants.filter(id => id !== s.from);
    $('callStatus').textContent = label + ' declined the call.';
    if (!Object.keys(peers).length && callParticipants.length <= 1) {
      stopRing();
      setTimeout(() => { if (inCall && !Object.keys(peers).length) endCall(false); }, 1600);
    }
  } else if (s.type === 'call-end') {
    if (!inCall && !(pendingInvite && pendingInvite.from === s.from)) return;
    if (pendingInvite && pendingInvite.from === s.from) {
      // Caller hung up before answer = missed call in history.
      if (window.irLogCall) irLogCall({dir:'incoming',video:!!pendingInvite.payload.video,name:pendingInvite.fromName||label,peerId:s.from,convId:pendingInvite.conversationId,missed:true});
      pendingInvite = null; stopRing(); stopIncomingPreview(); $('incoming').hidden = true;
    }
    if (peers[s.from]) { peers[s.from].close(); delete peers[s.from]; }
    const tile = document.getElementById('tile-' + s.from);
    if (tile) tile.remove();
    refreshGridMode();
    callParticipants = callParticipants.filter(id => id !== s.from);
    if (!Object.keys(peers).length && callParticipants.length <= 1) {
      $('callStatus').textContent = 'Call ended';
      setTimeout(() => { if (inCall && !Object.keys(peers).length) endCall(false); }, 900);
    } else if (!Object.keys(peers).length) {
      $('callStatus').textContent = label + ' left. Still calling others…';
    } else {
      $('callStatus').textContent = label + ' left the call.';
    }
  }
}

// ------------------------------------------------ call tools (hold/flip/filter/PiP/screen/output/link)
let onHold = false, facing = 'user', filterMode = 'none', filterRaf = null, screenStream = null;
function replaceVideoTrack(track) {
  Object.values(peers).forEach(pc => {
    const sender = pc.getSenders().find(x => x.track && x.track.kind === 'video');
    if (sender) sender.replaceTrack(track).catch(() => {});
  });
  const meTile = document.querySelector('#tile-me video');
  if (meTile && localStream) {
    const ms = new MediaStream([track, ...localStream.getAudioTracks()]);
    meTile.srcObject = ms;
  }
}
// Small in-app toast (no ugly browser alert in calls)
let irToastTimer = null;
function irToast(msg) {
  let el = document.getElementById('irToast');
  if (!el) { el = document.createElement('div'); el.id = 'irToast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(irToastTimer);
  irToastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}
window.showJoinable = s => {
  let bar = document.getElementById('joinableBar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'joinableBar'; document.body.appendChild(bar); }
  bar.innerHTML = `<span><span class="ir-ic" data-ic="phone"></span> ${esc(s.fromName || 'Friend')} is calling — join them into this call?</span>
    <button type="button" class="small primary" id="joinableYes">Join</button>
    <button type="button" class="small ghost" id="joinableNo">Decline</button>`;
  bar.hidden = false;
  document.getElementById('joinableYes').onclick = async () => {
    bar.hidden = true;
    await addParticipant({ id: s.from, username: '', display_name: s.fromName || 'Friend' });
  };
  document.getElementById('joinableNo').onclick = async () => {
    bar.hidden = true;
    await signal(s.from, 'call-reject', {}).catch(() => {});
  };
  setTimeout(() => { bar.hidden = true; }, 30000);
};
$('holdBtn').onclick = () => {
  if (!localStream) return;
  onHold = !onHold;
  localStream.getTracks().forEach(t => { t.enabled = !onHold; });
  $('holdBtn').classList.toggle('active', onHold);
  $('callStatus').textContent = onHold ? 'On hold ⏸' : (callVideo ? 'Video call' : 'Voice call');
  callParticipants.filter(id => id !== me.id)
    .forEach(id => signal(id, 'call-hold', { on: onHold }).catch(() => {}));
};
$('flipBtn').onclick = async () => {
  if (!localStream || !localStream.getVideoTracks().length) { irToast('Flip works in a video call.'); return; }
  try {
    const want = facing === 'user' ? 'environment' : 'user';
    let extra;
    try {
      extra = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: want }, width: 640, height: 480 } });
    } catch {
      extra = await navigator.mediaDevices.getUserMedia({ video: { facingMode: want, width: 640, height: 480 } });
    }
    facing = want;
    const track = extra.getVideoTracks()[0];
    const old = localStream.getVideoTracks()[0];
    localStream.removeTrack(old); old.stop();
    localStream.addTrack(track);
    if (filterMode !== 'none' && !screenStream) applyFilter(filterMode);
    else replaceVideoTrack(track);
    const meV = document.querySelector('#tile-me video');
    if (meV) meV.style.transform = facing === 'user' ? 'scaleX(-1)' : 'none';
  } catch { irToast('Other camera not available on this phone.'); }
};
// Filters are COLOUR only. Canvas keeps the camera's real size/aspect
// (portrait on phones) and draws the full frame — no zoom, no crop,
// no dark circle/vignette. Same track goes to preview and the peer.
const IR_FILTERS = [
  // Filters tab (colour only)
  { id:'none', name:'None', css:'none', sw:'linear-gradient(135deg,#9db8a6,#5b7a68)' },
  { id:'bright', name:'Bright', css:'brightness(1.18) contrast(1.05)', sw:'linear-gradient(135deg,#ffe9b8,#f5c542)' },
  { id:'warm', name:'Warm', css:'sepia(.4) saturate(1.35) brightness(1.05)', sw:'linear-gradient(135deg,#f2a65a,#c96f2e)' },
  { id:'cool', name:'Cool', css:'hue-rotate(18deg) saturate(1.2) brightness(1.05)', sw:'linear-gradient(135deg,#a8e6ff,#3a7bd5)' },
  { id:'vivid', name:'Vivid', css:'saturate(1.55) contrast(1.12)', sw:'linear-gradient(135deg,#37c978,#1f7ae0)' },
  { id:'soft', name:'Soft', css:'brightness(1.1) contrast(.92) saturate(1.1)', sw:'linear-gradient(135deg,#f6d5e0,#c9a7eb)' },
  { id:'mono', name:'Mono', css:'grayscale(1) brightness(1.1) contrast(1.15)', sw:'linear-gradient(135deg,#f5f5f5,#222)' },
  { id:'sepia', name:'Sepia', css:'sepia(.75) contrast(1.05)', sw:'linear-gradient(135deg,#e8c39e,#8b5a2b)' },
  { id:'golden', name:'Golden', css:'sepia(.55) saturate(1.5) brightness(1.12) hue-rotate(-8deg)', sw:'linear-gradient(135deg,#ffd700,#b8860b)' },
  { id:'rose', name:'Rose', css:'sepia(.3) hue-rotate(-22deg) saturate(1.45) brightness(1.08)', sw:'linear-gradient(135deg,#ffb6c9,#e75480)' },
  { id:'ocean', name:'Ocean', css:'hue-rotate(28deg) saturate(1.35) brightness(1.02)', sw:'linear-gradient(135deg,#4fd1c5,#2563eb)' },
  { id:'forest', name:'Forest', css:'hue-rotate(-18deg) saturate(1.4) contrast(1.05)', sw:'linear-gradient(135deg,#86efac,#166534)' },
  { id:'sunset', name:'Sunset', css:'sepia(.45) hue-rotate(-16deg) saturate(1.6) brightness(1.06)', sw:'linear-gradient(135deg,#ffb347,#e94f37)' },
  { id:'fresh', name:'Fresh', css:'brightness(1.14) saturate(1.25) contrast(1.02)', sw:'linear-gradient(135deg,#d9f99d,#22c55e)' },
  { id:'vintage', name:'Vintage', css:'sepia(.6) contrast(.92) brightness(1.04) saturate(.85)', sw:'linear-gradient(135deg,#d6c7a8,#7c6a4f)' },
  { id:'bw', name:'B&W', css:'grayscale(1) contrast(1.08)', sw:'linear-gradient(135deg,#e8e8e8,#555)' },
  // Effects tab (light animated overlays drawn on the sent video)
  { id:'fx-hearts', name:'Hearts', css:'brightness(1.06)', overlay:'hearts', tab:'effects', sw:'linear-gradient(135deg,#ffb6c9,#e11d48)' },
  { id:'fx-stars', name:'Stars', css:'brightness(1.05)', overlay:'stars', tab:'effects', sw:'linear-gradient(135deg,#fef08a,#eab308)' },
  { id:'fx-snow', name:'Snow', css:'brightness(1.08)', overlay:'snow', tab:'effects', sw:'linear-gradient(135deg,#f0f9ff,#7dd3fc)' },
  { id:'fx-bubbles', name:'Bubbles', css:'saturate(1.2)', overlay:'bubbles', tab:'effects', sw:'linear-gradient(135deg,#bae6fd,#38bdf8)' },
  { id:'fx-petals', name:'Petals', css:'sepia(.2) saturate(1.3)', overlay:'petals', tab:'effects', sw:'linear-gradient(135deg,#fbcfe8,#ec4899)' },
  { id:'fx-confetti', name:'Confetti', css:'saturate(1.35)', overlay:'confetti', tab:'effects', sw:'linear-gradient(135deg,#fca5a5,#facc15 50%,#4ade80)' },
  { id:'fx-sparkle', name:'Sparkle', css:'brightness(1.16) saturate(1.2)', overlay:'sparkle', tab:'effects', sw:'linear-gradient(135deg,#fff7cc,#f59e0b)' },
  { id:'fx-fireflies', name:'Fireflies', css:'brightness(.98) saturate(1.25)', overlay:'fireflies', tab:'effects', sw:'linear-gradient(135deg,#365314,#a3e635)' },
  { id:'fx-glow', name:'Glow', css:'brightness(1.22) saturate(1.3) contrast(.95)', tab:'effects', sw:'linear-gradient(135deg,#fff3c4,#ffb84d)' },
  // Background tab (blur / colour / gradient mood over full frame)
  { id:'bgblur', name:'Blur', css:'blur(14px)', tab:'background', sw:'linear-gradient(135deg,#cfe8d8,#7fb69e)' },
  { id:'bgsoftblur', name:'Soft blur', css:'blur(6px) brightness(1.05)', tab:'background', sw:'linear-gradient(135deg,#e0f2fe,#93c5fd)' },
  { id:'bgdim', name:'Dim', css:'brightness(.72)', tab:'background', sw:'linear-gradient(135deg,#4a5568,#1a202c)' },
  { id:'bggreen', name:'Green', css:'none', tint:'rgba(0,150,90,.28)', tab:'background', sw:'linear-gradient(135deg,#34d399,#065f46)' },
  { id:'bgblue', name:'Blue', css:'none', tint:'rgba(30,100,220,.28)', tab:'background', sw:'linear-gradient(135deg,#60a5fa,#1e3a8a)' },
  { id:'bgpink', name:'Pink', css:'none', tint:'rgba(236,72,153,.26)', tab:'background', sw:'linear-gradient(135deg,#f9a8d4,#be185d)' },
  { id:'bgpurple', name:'Purple', css:'none', tint:'rgba(124,58,237,.28)', tab:'background', sw:'linear-gradient(135deg,#c4b5fd,#5b21b6)' },
  { id:'bgorange', name:'Orange', css:'none', tint:'rgba(249,115,22,.26)', tab:'background', sw:'linear-gradient(135deg,#fdba74,#c2410c)' },
  { id:'bgteal', name:'Teal', css:'none', tint:'rgba(13,148,136,.28)', tab:'background', sw:'linear-gradient(135deg,#5eead4,#0f766e)' },
  { id:'bgsunset', name:'Sunset sky', css:'none', grad:['rgba(255,140,60,.34)','rgba(120,40,160,.30)'], tab:'background', sw:'linear-gradient(180deg,#ffb347,#7c3aed)' },
  { id:'bgocean', name:'Ocean', css:'none', grad:['rgba(56,189,248,.30)','rgba(8,80,160,.34)'], tab:'background', sw:'linear-gradient(180deg,#7dd3fc,#075985)' },
  { id:'bgforest', name:'Forest', css:'none', grad:['rgba(74,222,128,.26)','rgba(20,83,45,.36)'], tab:'background', sw:'linear-gradient(180deg,#86efac,#14532d)' },
  { id:'bgnight', name:'Night', css:'brightness(.82) saturate(1.1)', grad:['rgba(20,30,90,.30)','rgba(0,0,20,.38)'], tab:'background', sw:'linear-gradient(180deg,#1e3a8a,#020617)' },
  { id:'bgrose', name:'Rose', css:'none', grad:['rgba(255,182,201,.30)','rgba(190,24,93,.28)'], tab:'background', sw:'linear-gradient(180deg,#fbcfe8,#be185d)' },
];
let filterOutTrack = null, filterLightOn = false;

// Light animated overlays (few particles, cheap) — sent to the peer too.
function drawFilterOverlay(ctx, w, h, kind) {
  const t = performance.now() / 1000;
  const N = 22;
  ctx.save();
  for (let i = 0; i < N; i++) {
    const seed = (i * 137.5) % 1, seed2 = (i * 71.3) % 1;
    const speed = 0.05 + seed2 * 0.06;
    let x, y;
    if (kind === 'hearts' || kind === 'bubbles' || kind === 'fireflies') {
      y = h * (1 - ((t * speed + seed) % 1));
      x = w * seed2 + Math.sin(t * 1.4 + i) * 14;
    } else {
      y = h * ((t * speed + seed) % 1);
      x = w * seed2 + Math.sin(t + i * 2) * 10;
    }
    const r = 5 + seed * 9;
    const tw = 0.55 + 0.45 * Math.sin(t * 3 + i * 1.7);
    if (kind === 'hearts') {
      ctx.fillStyle = `rgba(244,63,94,${0.75 * tw})`;
      ctx.beginPath();
      ctx.moveTo(x, y + r * 0.9);
      ctx.bezierCurveTo(x - r * 1.4, y - r * 0.2, x - r * 0.6, y - r * 1.3, x, y - r * 0.4);
      ctx.bezierCurveTo(x + r * 0.6, y - r * 1.3, x + r * 1.4, y - r * 0.2, x, y + r * 0.9);
      ctx.fill();
    } else if (kind === 'stars' || kind === 'sparkle') {
      ctx.fillStyle = `rgba(250,204,21,${tw})`;
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4, rr = k % 2 ? r * 0.4 : r;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath(); ctx.fill();
    } else if (kind === 'snow') {
      ctx.fillStyle = `rgba(255,255,255,${0.85 * tw})`;
      ctx.beginPath(); ctx.arc(x, y, r * 0.45, 0, 7); ctx.fill();
    } else if (kind === 'bubbles') {
      ctx.strokeStyle = `rgba(186,230,253,${0.8 * tw})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
    } else if (kind === 'petals') {
      ctx.fillStyle = `rgba(249,168,212,${0.8 * tw})`;
      ctx.save(); ctx.translate(x, y); ctx.rotate(t + i);
      ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.55, 0, 0, 7); ctx.fill(); ctx.restore();
    } else if (kind === 'confetti') {
      const cols = ['#f87171', '#facc15', '#4ade80', '#60a5fa', '#e879f9'];
      ctx.fillStyle = cols[i % cols.length];
      ctx.save(); ctx.translate(x, y); ctx.rotate(t * 2 + i);
      ctx.fillRect(-r * 0.6, -r * 0.3, r * 1.2, r * 0.6); ctx.restore();
    } else if (kind === 'fireflies') {
      ctx.fillStyle = `rgba(190,242,100,${tw})`;
      ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 7); ctx.fill();
    }
  }
  ctx.restore();
}

function stopFilterTrack() {
  cancelAnimationFrame(filterRaf); filterRaf = null;
  if (filterOutTrack) { try { filterOutTrack.stop(); } catch {} filterOutTrack = null; }
}
function applyFilter(mode) {
  filterMode = mode;
  const btn = $('filterBtn');
  if (btn) btn.classList.toggle('active', mode !== 'none');
  stopFilterTrack();
  if (!localStream || !localStream.getVideoTracks().length) {
    if (mode !== 'none') irToast('Filter works in a video call.');
    return;
  }
  const srcTrack = localStream.getVideoTracks()[0];
  if (mode === 'none' && !filterLightOn) { replaceVideoTrack(srcTrack); $('callStatus').textContent = 'Filter: Normal'; return; }
  const def = IR_FILTERS.find(f => f.id === mode) || IR_FILTERS[0];
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true;
  video.srcObject = new MediaStream([srcTrack]);
  video.play().catch(() => {});
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const sizeCanvas = () => {
    let w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) { const st = srcTrack.getSettings ? srcTrack.getSettings() : {}; w = st.width || 480; h = st.height || 640; }
    const scale = Math.min(1, 960 / Math.max(w, h));
    canvas.width = Math.max(2, Math.round(w * scale / 2) * 2);
    canvas.height = Math.max(2, Math.round(h * scale / 2) * 2);
  };
  sizeCanvas();
  video.addEventListener('loadedmetadata', sizeCanvas);
  const draw = () => {
    if (filterMode !== mode) return;
    if (video.videoWidth && (canvas.width === 0 || Math.abs(canvas.width / canvas.height - video.videoWidth / video.videoHeight) > 0.02)) sizeCanvas();
    ctx.filter = (def.css === 'none' ? '' : def.css + ' ') + (filterLightOn ? 'brightness(1.28)' : '') || 'none';
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height); // full frame, no zoom/crop
    ctx.filter = 'none';
    if (def.tint) { ctx.fillStyle = def.tint; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    if (def.grad) { const g = ctx.createLinearGradient(0, 0, 0, canvas.height); g.addColorStop(0, def.grad[0]); g.addColorStop(1, def.grad[1]); ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    if (def.overlay) drawFilterOverlay(ctx, canvas.width, canvas.height, def.overlay);
    filterRaf = requestAnimationFrame(draw);
  };
  draw();
  const out = canvas.captureStream(24).getVideoTracks()[0];
  if (out) { filterOutTrack = out; replaceVideoTrack(out); }
  $('callStatus').textContent = 'Filter: ' + def.name;
}
// Filter screen (reference layout, own code/icons)
let filterTab = 'filters';
function openFilterScreen() {
  let scr = document.getElementById('filterScreen');
  if (!scr) {
    scr = document.createElement('div'); scr.id = 'filterScreen';
    scr.innerHTML = `
      <div class="fs-top">
        <button type="button" id="fsBack" aria-label="Back"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M20 12H5M11 6l-6 6 6 6"/></svg></button>
        <span class="fs-spacer"></span>
        <button type="button" id="fsFlip" aria-label="Flip camera"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2"/><path d="M20 4v4h-4M4 20v-4h4"/></svg></button>
        <button type="button" id="fsLight" aria-label="Light"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 1 4 10.5c-.7.6-1 1.4-1 2.5H9c0-1.1-.3-1.9-1-2.5A6 6 0 0 1 12 3z"/></svg></button>
        <button type="button" id="fsEffects" aria-label="Effects"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8zM19 15l.9 3.1L23 19l-3.1.9L19 23l-.9-3.1L15 19l3.1-.9z"/></svg></button>
      </div>
      <div class="fs-preview"><video id="fsVideo" autoplay playsinline muted></video></div>
      <div class="fs-label" id="fsLabel">None</div>
      <div class="fs-row" id="fsRow"></div>
      <div class="fs-tabs">
        <button type="button" data-tab="effects">Effects</button>
        <button type="button" data-tab="filters">Filters</button>
        <button type="button" data-tab="background">Background</button>
        <button type="button" id="fsFlip2" aria-label="Flip camera"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2"/><path d="M20 4v4h-4M4 20v-4h4"/></svg></button>
      </div>`;
    document.body.appendChild(scr);
    scr.querySelector('#fsBack').onclick = () => { scr.hidden = true; };
    const doFlip = async () => { $('flipBtn').click(); setTimeout(paintFilterScreen, 500); };
    scr.querySelector('#fsFlip').onclick = doFlip;
    scr.querySelector('#fsFlip2').onclick = doFlip;
    scr.querySelector('#fsLight').onclick = () => {
      filterLightOn = !filterLightOn;
      scr.querySelector('#fsLight').classList.toggle('on', filterLightOn);
      applyFilter(filterMode); setTimeout(paintFilterScreen, 200);
    };
    scr.querySelector('#fsEffects').onclick = () => { filterTab = 'effects'; paintFilterScreen(); };
    scr.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { filterTab = b.dataset.tab; paintFilterScreen(); });
  }
  scr.hidden = false;
  paintFilterScreen();
}
function paintFilterScreen() {
  const scr = document.getElementById('filterScreen'); if (!scr || scr.hidden) return;
  const meV = document.querySelector('#tile-me video');
  const pv = scr.querySelector('#fsVideo');
  if (meV && pv.srcObject !== meV.srcObject) pv.srcObject = meV.srcObject;
  pv.style.transform = facing === 'user' ? 'scaleX(-1)' : 'none';
  if (pv.play) pv.play().catch(() => {});
  const cur = IR_FILTERS.find(f => f.id === filterMode);
  scr.querySelector('#fsLabel').textContent = filterMode === 'none' ? 'None' : (cur ? cur.name : 'None');
  scr.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('sel', b.dataset.tab === filterTab));
  const items = IR_FILTERS.filter(f => filterTab === 'filters' ? !f.tab : (f.id === 'none' || f.tab === filterTab));
  const row = scr.querySelector('#fsRow');
  row.innerHTML = items.map(f =>
    `<button type="button" class="fs-opt${f.id === filterMode ? ' sel' : ''}" data-f="${f.id}" aria-label="${f.name}"><span class="fs-circle" style="background:${f.sw}">${f.id === 'none' ? '⊖' : ''}</span><small>${f.id === 'none' ? 'None' : f.name}</small></button>`).join('');
  row.querySelectorAll('[data-f]').forEach(b => b.onclick = () => {
    applyFilter(b.dataset.f);
    setTimeout(paintFilterScreen, 200);
  });
}
$('filterBtn').onclick = () => {
  if (!localStream || !localStream.getVideoTracks().length) { irToast('Filter works in a video call.'); return; }
  openFilterScreen();
};
$('screenBtn').onclick = async () => {
  if (screenStream) {
    screenStream.getTracks().forEach(t => t.stop()); screenStream = null;
    const cam = localStream && localStream.getVideoTracks()[0];
    if (cam && filterMode !== 'none') applyFilter(filterMode);
    else if (cam) replaceVideoTrack(cam);
    $('screenBtn').classList.remove('active');
    $('callStatus').textContent = 'Screen sharing stopped';
    return;
  }
  if (!navigator.mediaDevices.getDisplayMedia) {
    irToast('Screen sharing works on a computer browser.');
    return;
  }
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    stopFilterTrack();
    const track = screenStream.getVideoTracks()[0];
    track.onended = () => $('screenBtn').click();
    replaceVideoTrack(track);
    $('screenBtn').classList.add('active');
    $('callStatus').textContent = 'Sharing your screen';
  } catch { irToast('Screen sharing was cancelled or blocked.'); }
};
window.irCreateCallLink = async (video) => {
  const code = Math.random().toString(36).slice(2, 8);
  const link = 'https://ismailbd92.github.io/ir-call/?call=' + code +
    '&host=' + encodeURIComponent(me.username || '') + (video ? '&video=1' : '');
  localStorage.setItem('ir_call_link', code);
  if (navigator.share) navigator.share({ title: 'IR Call link', text: 'Join my IR Call', url: link }).catch(() => {});
  else { await navigator.clipboard.writeText(link).catch(() => {}); irToast('Call link copied'); }
  return link;
};
// Join via call link after login
window.irCheckCallLink = async () => {
  const q = new URLSearchParams(location.search);
  const code = q.get('call'), host = q.get('host');
  if (!code || !host || !me) return;
  history.replaceState({}, '', location.pathname);
  if ((me.username || '').toLowerCase() === host.toLowerCase()) return;
  if (!confirm('Join @' + host + "'s IR Call?")) return;
  const { data } = await sb.rpc('search_profiles', { q: host });
  const user = (data || []).find(u => (u.username || '').toLowerCase() === host.toLowerCase()) || (data || [])[0];
  if (!user) { irToast('Call link host not found.'); return; }
  await signal(user.id, 'call-link-request', { code, video: q.get('video') === '1' });
  irToast('Request sent. Wait for @' + host + ' to accept.');
};
const prevOnEnter = window.irOnEnter;
window.irOnEnter = () => { if (prevOnEnter) prevOnEnter(); window.irCheckCallLink(); };

// Call screen layout (reference): minimize -> green bar + floating
// window over chat; More = reactions + Share/Send message/Noise.
(function(){
  const area=document.getElementById('callArea'); if(!area) return;
  const mini=document.getElementById('callMini');
  const green=document.getElementById('callGreenBar');
  const floatBox=document.getElementById('callFloat');
  document.body.appendChild(green); document.body.appendChild(floatBox);
  let greenTimer=null;
  const paintGreen=()=>{
    const t=document.getElementById('callTimer');
    document.getElementById('callGreenText').textContent=
      document.getElementById('callName').textContent + (t && !t.hidden ? '  ·  ' + t.textContent : '');
  };
  window.irMinimizeCall=()=>{
    area.classList.add('minimized'); mini.hidden=true;
    green.hidden=false; floatBox.hidden=false; paintGreen();
    clearInterval(greenTimer); greenTimer=setInterval(paintGreen,1000);
    const remote=document.querySelector('#videoGrid .tile:not(.me) video');
    const meV=document.querySelector('#tile-me video');
    const fr=document.getElementById('callFloatRemote'), fm=document.getElementById('callFloatMe');
    fr.srcObject=remote?remote.srcObject:null;
    fm.srcObject=meV?meV.srcObject:null;
    document.getElementById('callFloatAvatar').hidden=!!(remote&&remote.srcObject&&remote.videoWidth);
    fr.play&&fr.play().catch(()=>{}); fm.play&&fm.play().catch(()=>{});
  };
  window.irExpandCall=()=>{
    area.classList.remove('minimized'); mini.hidden=true;
    green.hidden=true; floatBox.hidden=true; clearInterval(greenTimer);
  };
  document.getElementById('callMinBtn').onclick=()=>window.irMinimizeCall();
  mini.onclick=()=>window.irExpandCall();
  floatBox.onclick=()=>window.irExpandCall();
  green.onclick=e=>{ if(!e.target.closest('button')) window.irExpandCall(); };
  document.getElementById('callGreenMute').onclick=()=>document.getElementById('muteBtn').click();
  document.getElementById('callGreenEnd').onclick=()=>document.getElementById('endCallBtn').click();
  const sheet=document.getElementById('callMoreSheet');
  document.getElementById('callAddTopBtn').onclick=()=>openAddPicker();
  document.getElementById('moreCallBtn').onclick=()=>{ sheet.hidden=!sheet.hidden; };
  document.getElementById('callMsgBtn').onclick=()=>{
    sheet.hidden=true; window.irMinimizeCall();
    const input=document.getElementById('messageText')||document.querySelector('#viewChat input, #viewChat textarea');
    if(input) setTimeout(()=>input.focus(),150);
  };
  const noiseBtn=document.getElementById('noiseBtn'), sw=document.getElementById('noiseSwitch');
  const paint=()=>{ sw.classList.toggle('on',noiseCancelOn); noiseBtn.setAttribute('aria-pressed',String(noiseCancelOn)); };
  paint();
  noiseBtn.onclick=async()=>{
    noiseCancelOn=!noiseCancelOn;
    localStorage.setItem('ir_noise_cancel',noiseCancelOn?'1':'0'); paint();
    const track=localStream&&localStream.getAudioTracks()[0];
    if(track&&track.applyConstraints){
      try{ await track.applyConstraints({echoCancellation:true,noiseSuppression:noiseCancelOn}); }catch(e){}
    }
  };
  const origHide=hideCallScreen;
  hideCallScreen=function(){ window.irExpandCall(); sheet.hidden=true; origHide(); };
})();

// Remote video off -> big round avatar over their tile
setInterval(()=>{
  document.querySelectorAll('#videoGrid .tile:not(.me)').forEach(tile=>{
    const v=tile.querySelector('video'); if(!v) return;
    let av=tile.querySelector('.tile-avatar');
    if(!av){ av=document.createElement('div'); av.className='tile-avatar'; av.innerHTML='<svg viewBox="0 0 24 24" width="84" height="84" fill="#fff"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z"/></svg>'; tile.appendChild(av); }
    const track=v.srcObject&&v.srcObject.getVideoTracks&&v.srcObject.getVideoTracks()[0];
    const off=!track||track.muted||track.readyState==='ended'||!v.videoWidth;
    av.hidden=!off;
  });
},1000);

// Incoming preview / swipe accept / message / reactions / share row
let incomingPreviewStream=null, incomingVideoOff=false, incomingPreviewToken=0;
async function startIncomingPreview(video){
  incomingVideoOff=false;
  const btn=document.getElementById('incomingVideoOff'), pv=document.getElementById('incomingPreview');
  btn.hidden=!video; btn.textContent='Turn off your video'; pv.hidden=true;
  if(!video) return;
  const token=++incomingPreviewToken;
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{width:640,height:480},audio:false});
    if(token!==incomingPreviewToken){ stream.getTracks().forEach(t=>t.stop()); return; }
    incomingPreviewStream=stream;
    pv.srcObject=incomingPreviewStream; pv.hidden=false;
  }catch(e){}
}
function stopIncomingPreview(){
  incomingPreviewToken++;
  if(incomingPreviewStream){incomingPreviewStream.getTracks().forEach(t=>t.stop());incomingPreviewStream=null;}
  const pv=document.getElementById('incomingPreview'); pv.srcObject=null; pv.hidden=true;
}
function showCallReaction(emoji){
  const el=document.createElement('div'); el.className='call-reaction-float'; el.textContent=emoji||'❤️';
  document.getElementById('callArea').appendChild(el); setTimeout(()=>el.remove(),2500);
}
(function(){
  const vo=document.getElementById('incomingVideoOff');
  vo.onclick=()=>{
    incomingVideoOff=!incomingVideoOff;
    vo.textContent=incomingVideoOff?'Turn on your video':'Turn off your video';
    const pv=document.getElementById('incomingPreview');
    if(incomingPreviewStream) incomingPreviewStream.getVideoTracks().forEach(t=>t.enabled=!incomingVideoOff);
    pv.style.opacity=incomingVideoOff?'0':'1';
  };
  let startY=null;
  const inc=document.getElementById('incoming');
  inc.addEventListener('touchstart',e=>{startY=e.touches[0].clientY;},{passive:true});
  inc.addEventListener('touchend',e=>{
    if(startY===null) return;
    const dy=e.changedTouches[0].clientY-startY; startY=null;
    if(dy<-60) document.getElementById('acceptCall').click();
  },{passive:true});
  document.getElementById('incomingMsgBtn').onclick=async()=>{
    const convId=pendingInvite&&pendingInvite.conversationId;
    document.getElementById('rejectCall').click();
    if(convId){ await refresh(); if(conversations.some(c=>c.id===convId)) openChat(convId); }
  };
  document.getElementById('callShareBtn').onclick=()=>{
    document.getElementById('callMoreSheet').hidden=true;
    document.getElementById('screenBtn').click();
  };
  document.querySelectorAll('#callReactions button').forEach(b=>b.onclick=async()=>{
    if(b.id==='reactPlus'){ irToast('More reactions coming soon'); return; }
    const emoji=b.textContent.trim(); showCallReaction(emoji);
    document.getElementById('callMoreSheet').hidden=true;
    for(const id of callParticipants) if(id!==me.id) signal(id,'call-reaction',{emoji}).catch(()=>{});
  });
})();
