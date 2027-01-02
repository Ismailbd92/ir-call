// IR Call full Settings (WhatsApp-style structure, IR Call own branding).
// Every row opens a real screen. Settings persist in localStorage and sync
// to profiles.settings (jsonb) when supabase/settings-full.sql has been run;
// without that column everything still works on this device.
(function () {
'use strict';
const APP_VERSION = '1.4.0';
const DEFAULTS = {
  theme: 'light', wallpaper: 'beige', fontSize: 'medium', fontScale: 100,
  reduceAnimation: false, highContrast: false,
  securityNotif: true, twoStepHash: '', appLockHash: '', lockedChats: [],
  lastSeen: 'friends', photoPrivacy: 'friends', aboutPrivacy: 'friends',
  linksPrivacy: 'friends', statusPrivacy: 'friends', readReceipts: true,
  defaultTimer: 0, chatTimers: {}, groupsAdd: 'friends',
  avatarStickers: true, protectIp: false, linkPreviews: true,
  enterIsSend: true, mediaVisibility: true, keepArchived: true,
  conversationTones: true, messageNotif: true, groupNotif: true,
  callNotif: true, reactionNotif: true, tone: 'marimba',
  ringtone: 'brightMarimba', outgoingMusic: false,
  reminders: true,
  msgTone: 'marimba', msgVibrate: 'default', msgPopup: 'off',
  msgLight: 'white', msgHighPriority: true, msgReactionNotif: true,
  groupTone: 'chime', groupVibrate: 'default', groupPopup: 'off',
  groupLight: 'white', groupHighPriority: true, groupReactionNotif: true,
  callVibrate: 'default',
  statusTone: 'soft', statusVibrate: 'default',
  statusHighPriority: true, statusReactionNotif: true,
  appIconBadge: true, focusSchedules: [],
  autoDownload: 'wifi', uploadQuality: 'standard',
  appLanguage: 'en', appIcon: 'green', parental: { enabled: false, pinHash: '', blockRandom: true, blockLive: false },
  business: { name: '', category: '', description: '', hours: '' },
  catalog: []
};
let S = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem('ir_settings_v1') || '{}');
  S = { ...DEFAULTS, ...saved, business: { ...DEFAULTS.business, ...(saved.business || {}) } };
} catch {}
// migrate old prefs ONCE (never override later choices on every load)
if (!localStorage.getItem('ir_legacy_migrated_v47')) {
  localStorage.setItem('ir_legacy_migrated_v47', '1');
  if (localStorage.getItem('ir_pref_theme')) S.theme = localStorage.getItem('ir_pref_theme');
  if (localStorage.getItem('ir_pref_wallpaper')) S.wallpaper = localStorage.getItem('ir_pref_wallpaper');
  if (localStorage.getItem('ir_pref_ringtone') === 'off') S.callNotif = false;
  if (localStorage.getItem('ir_pref_notify') === 'off') S.messageNotif = false;
  if (localStorage.getItem('ir_pref_lastseen') === 'off') S.lastSeen = 'nobody';
}
// v40: loud bright-marimba defaults for everyone once (re-choosable in
// Settings > Notifications; every tone/ringtone is louder now).
if (!localStorage.getItem('ir_loud_sound_v40')) {
  localStorage.setItem('ir_loud_sound_v40', '1');
  S.ringtone = 'brightMarimba'; S.tone = 'marimba';
  try { localStorage.setItem('ir_settings_v1', JSON.stringify(S)); } catch {}
}

if (!localStorage.getItem('ir_notif_v44')) {
  localStorage.setItem('ir_notif_v44', '1');
  if (S.tone) S.msgTone = S.tone;
  S.msgReactionNotif = S.reactionNotif !== false;
  try { localStorage.setItem('ir_settings_v1', JSON.stringify(S)); } catch {}
}
let syncTimer = null, remoteLoaded = false;
function persist() {
  localStorage.setItem('ir_settings_v1', JSON.stringify(S));
  localStorage.setItem('ir_pref_theme', S.theme);
  localStorage.setItem('ir_pref_wallpaper', S.wallpaper);
  localStorage.setItem('ir_pref_ringtone', S.callNotif ? 'on' : 'off');
  localStorage.setItem('ir_pref_notify', S.messageNotif ? 'on' : 'off');
  localStorage.setItem('ir_pref_lastseen', S.lastSeen === 'nobody' ? 'off' : 'on');
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncRemote, 600);
}
async function syncRemote() {
  if (typeof me === 'undefined' || !me) return;
  try {
    // Never sync PIN hashes / locked-chat ids: profiles.settings is
    // readable by other users for privacy checks.
    const safe = { ...S, parental: { ...(S.parental || {}) } };
    delete safe.twoStepHash; delete safe.appLockHash; delete safe.lockedChats;
    delete safe.parental.pinHash;
    const { error } = await sb.from('profiles').update({ settings: safe }).eq('id', me.id);
    window.__irSettingsSynced = !error;
  } catch { window.__irSettingsSynced = false; }
}
async function loadRemote() {
  if (remoteLoaded || typeof me === 'undefined' || !me) return;
  remoteLoaded = true;
  try {
    const { data, error } = await sb.from('profiles').select('settings').eq('id', me.id).maybeSingle();
    if (!error && data && data.settings && Object.keys(data.settings).length) {
      S = { ...DEFAULTS, ...data.settings,
        business: { ...DEFAULTS.business, ...(data.settings.business || {}) },
        parental: { ...DEFAULTS.parental, ...(data.settings.parental || {}),
          pinHash: (S.parental || {}).pinHash || '' },
        twoStepHash: S.twoStepHash || '', appLockHash: S.appLockHash || '',
        lockedChats: S.lockedChats || [] };
      localStorage.setItem('ir_settings_v1', JSON.stringify(S));
      window.__irSettingsSynced = true;
    } else window.__irSettingsSynced = !error;
  } catch { window.__irSettingsSynced = false; }
  applyAll();
  maybeLock();
}
window.IRSettings = {
  get: k => S[k],
  set: (k, v) => { S[k] = v; persist(); applyAll(); },
  all: () => ({ ...S }),
  version: APP_VERSION
};

function applyAll() {
  document.body.classList.toggle('dark', S.theme === 'dark');
  document.body.classList.toggle('reduce-motion', !!S.reduceAnimation);
  document.body.classList.toggle('high-contrast', !!S.highContrast);
  const vc = document.getElementById('viewChat');
  if (vc) vc.className = S.wallpaper === 'beige' ? '' : 'wall-' + S.wallpaper;
  const sizes = { small: 14, medium: 16, large: 18 };
  document.documentElement.style.fontSize =
    Math.round((sizes[S.fontSize] || 16) * (S.fontScale || 100) / 100) + 'px';
  document.body.dataset.fontsize = S.fontSize;
  const st = document.getElementById('stickerBtn');
  if (st) st.style.display = S.avatarStickers ? '' : 'none';
}

// ------------------------------------------------------------ helpers
const body = () => document.getElementById('settingsBody');
const title = t => { document.getElementById('settingsTitle').textContent = t; };
function note(t) { return `<p class="note">${t}</p>`; }
function msgEl() { return document.getElementById('sMsg'); }
function setMsg(t) { const m = msgEl(); if (m) m.textContent = t; }
function row(icon, label, sub, onclick) {
  return `<button class="settings-row" type="button" onclick="${onclick}">
    <span class="sicon">${icon}</span>
    <span class="grow"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span>
    <span class="chev">›</span></button>`;
}
function toggle(key, label, sub) {
  return `<div class="toggle-row"><span class="grow"><b>${label}</b><small>${sub || ''}</small></span>
   <button class="switch ${S[key] ? 'on' : ''}" type="button" aria-label="${label}"
     onclick="irToggle('${key}',this)"></button></div>`;
}
window.irToggle = (key, btn) => {
  S[key] = !S[key];
  if (key === 'msgReactionNotif') S.reactionNotif = S[key];
  if (key === 'reactionNotif') S.msgReactionNotif = S[key];
  persist(); applyAll();
  btn.classList.toggle('on', !!S[key]);
  btn.setAttribute('aria-checked', S[key] ? 'true' : 'false');
  if (key === 'appIconBadge' && window.irUpdateBadge) irUpdateBadge(window.__irUnreadTotal || 0);
};
function choice(key, label, options) {
  return `<h3>${label}</h3><div class="choice-row">${options.map(([v, l]) =>
    `<button class="choice ${String(S[key]) === String(v) ? 'on' : ''}" type="button"
      onclick="irChoice('${key}','${v}')">${l}</button>`).join('')}</div>`;
}
window.irChoice = (key, v) => {
  if (['defaultTimer'].includes(key)) v = Number(v);
  S[key] = v; persist(); applyAll();
  if (window.__irRerender) window.__irRerender();
};
function panel(html) { body().innerHTML = `<div class="settings-panel">${html}<p id="sMsg" class="note"></p></div>`; }
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type || 'application/json' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ir-call:' + text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
// Notification chimes: distinct pleasant generated sounds (own).
// message = two-note ding per chosen tone; group = three-note rise;
// reaction = soft pop-chime. Shared unlocked AudioContext from calls.js.
const NOTIF_CHIMES = {
  ding: [[880,0,.35],[1318.5,.13,.45]],
  pop: [[523.25,0,.18],[783.99,.1,.3]],
  chime: [[659.25,0,.4],[880,.15,.4],[987.77,.3,.55]],
  soft: [[440,0,.45],[554.37,.18,.55]],
  group: [[659.25,0,.3],[783.99,.14,.3],[1046.5,.28,.5]],
  reaction: [[783.99,0,.2],[1174.66,.1,.4]],
  bell: [[1046.5,0,.7],[1568,.05,.5]],
  marimba: [[1046.5,0,.32],[1318.51,.15,.32],[1567.98,.3,.55]]
};
let notifMaster = null;
function playTone(kind, repeat) {
  try {
    if (window.irPrimeAudio) irPrimeAudio();
    const ctx = (window.irAudioCtx && irAudioCtx()) ||
      (playTone.ctx || (playTone.ctx = new (window.AudioContext || window.webkitAudioContext)()));
    if (ctx.state === 'suspended') ctx.resume();
    // Limiter + near-full master gain: as loud as possible, no clipping.
    if (!notifMaster || notifMaster.ctx !== ctx) {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -8; comp.knee.value = 6; comp.ratio.value = 16;
      comp.attack.value = 0.003; comp.release.value = 0.18;
      const master = ctx.createGain(); master.gain.value = 0.98;
      comp.connect(master).connect(ctx.destination);
      notifMaster = { ctx, input: comp };
    }
    const notes = NOTIF_CHIMES[kind || S.tone] || NOTIF_CHIMES.marimba;
    const base = ctx.currentTime + 0.01;
    const span = Math.max(...notes.map(n => n[1] + n[2]));
    const rounds = repeat === undefined ? 2 : repeat;
    for (let r = 0; r < rounds; r++) {
      notes.forEach(([f, at, dur]) => {
        // Bright marimba voice: fundamental + bar harmonics, sharp attack.
        [[1, 0.92, 1], [2, 0.16, 0.45], [3.92, 0.34, 0.3]].forEach(([mult, gv, dv]) => {
          const o = ctx.createOscillator(), g = ctx.createGain();
          o.frequency.value = f * mult; o.type = 'sine';
          const t0 = base + r * (span + 0.22) + at;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(gv, t0 + 0.006);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(0.08, dur * dv));
          o.connect(g).connect(notifMaster.input);
          o.start(t0); o.stop(t0 + dur + 0.05);
        });
      });
    }
  } catch {}
}
// ---- WhatsApp-style notification engine (own sounds/settings) ----
const TONE_OPTS = [['none','None'],['marimba','Marimba (loud)'],['ding','Ding'],
  ['pop','Pop'],['chime','Chime'],['soft','Soft'],['bell','Bell']];
const VIBRATE_OPTS = [['default','Default'],['short','Short'],['long','Long'],['off','Off']];
const POPUP_OPTS = [['off','No popup'],['screen','Only when screen on'],['always','Always show popup']];
const LIGHT_OPTS = [['white','White'],['green','Green'],['blue','Blue'],['red','Red'],
  ['purple','Purple'],['yellow','Yellow'],['none','None']];
const LIGHT_HEX = { white:'#ffffff', green:'#25d366', blue:'#53bdeb', red:'#ea0038',
  purple:'#a259ff', yellow:'#ffd60a', none:'transparent' };
const VIBRATE_PATTERNS = { default:[200,90,200], short:[90], long:[450,120,450], off:null };
const labelOf = (opts, v) => (opts.find(o => o[0] === v) || opts[0])[1];
function vibrateFor(mode, fallback) {
  const p = VIBRATE_PATTERNS[mode] !== undefined ? VIBRATE_PATTERNS[mode] : fallback;
  if (p && navigator.vibrate) { try { navigator.vibrate(p); } catch {} }
}
function inFocus(now) {
  const d = now || new Date();
  const mins = d.getHours() * 60 + d.getMinutes();
  return (S.focusSchedules || []).some(f => {
    if (!f || f.enabled === false) return false;
    const days = Array.isArray(f.days) && f.days.length ? f.days : [0,1,2,3,4,5,6];
    const [sh, sm] = String(f.start || '22:00').split(':').map(Number);
    const [eh, em] = String(f.end || '07:00').split(':').map(Number);
    const st = sh * 60 + (sm || 0), en = eh * 60 + (em || 0);
    if (st === en) return false;
    if (st < en) return days.includes(d.getDay()) && mins >= st && mins < en;
    // overnight: evening part belongs to start day, morning to previous day
    if (mins >= st) return days.includes(d.getDay());
    if (mins < en) return days.includes((d.getDay() + 6) % 7);
    return false;
  });
}
window.irInFocus = inFocus;
window.irUpdateBadge = n => {
  window.__irUnreadTotal = n || 0;
  try {
    if (!S.appIconBadge || !n) { if (navigator.clearAppBadge) navigator.clearAppBadge(); }
    else if (navigator.setAppBadge) navigator.setAppBadge(n);
  } catch {}
};
function popupBanner(text, light, high) {
  let el = document.getElementById('notifPopup');
  if (!el) { el = document.createElement('div'); el.id = 'notifPopup'; document.body.appendChild(el); }
  el.innerHTML = '<span class="notif-dot"></span><span class="grow"><b>IR Call</b><small></small></span>';
  el.querySelector('small').textContent = text;
  el.querySelector('.notif-dot').style.background = LIGHT_HEX[light] || '#fff';
  el.className = 'show' + (high ? ' high' : '');
  el.onclick = () => { el.className = ''; };
  clearTimeout(popupBanner.t);
  popupBanner.t = setTimeout(() => { el.className = ''; }, high ? 6000 : 3500);
}
function notify(titleText, text, opts) {
  opts = opts || {};
  if ('Notification' in window && Notification.permission === 'granted' &&
      (document.hidden || opts.always)) {
    try {
      new Notification(titleText, { body: text, icon: 'icon-192.png',
        tag: opts.tag || 'ir-call', renotify: true,
        requireInteraction: !!opts.high,
        vibrate: VIBRATE_PATTERNS[opts.vibrate] || undefined });
    } catch {}
  }
}
// Called by app.js realtime on each new incoming message/status/reaction.
window.irNotifySound = (kind, convId) => {
  try { if (convId && JSON.parse(localStorage.getItem('ir_muted_chats') || '[]').includes(convId)) return; } catch {}
  if (inFocus()) return; // Focus schedule: silent (badge still updates)
  const cfg = {
    message: { on: S.messageNotif, tone: S.msgTone, vib: S.msgVibrate,
      popup: S.msgPopup, light: S.msgLight, high: S.msgHighPriority, text: 'New message' },
    group: { on: S.groupNotif, tone: S.groupTone, vib: S.groupVibrate,
      popup: S.groupPopup, light: S.groupLight, high: S.groupHighPriority, text: 'New group message' },
    reaction: { on: S.msgReactionNotif && S.reactionNotif, tone: 'reaction', vib: 'short',
      popup: S.msgPopup, light: S.msgLight, high: S.msgHighPriority, text: 'New reaction' },
    status: { on: true, tone: S.statusTone, vib: S.statusVibrate,
      popup: 'off', light: 'white', high: S.statusHighPriority, text: 'New status update' },
    statusReaction: { on: S.statusReactionNotif, tone: 'reaction', vib: 'short',
      popup: 'off', light: 'white', high: S.statusHighPriority, text: 'New status reaction' }
  }[kind] || {};
  if (cfg.on === false) return;
  if (S.conversationTones && cfg.tone && cfg.tone !== 'none')
    playTone(cfg.tone, kind === 'reaction' || kind === 'statusReaction' ? 1 : 2);
  vibrateFor(cfg.vib, [200, 90, 200]);
  if (cfg.popup === 'always' || (cfg.popup === 'screen' && !document.hidden))
    popupBanner(cfg.text, cfg.light, cfg.high);
  if (cfg.high || document.hidden)
    notify('IR Call', cfg.text, { high: cfg.high, vibrate: cfg.vib,
      always: cfg.popup === 'always', tag: 'ir-' + kind });
};
window.irPlayTone = playTone;
window.irRingtoneChoice = choice => {
  S.ringtone = choice; persist();
  if (choice !== 'none' && window.irPreviewRingtone) irPreviewRingtone(choice);
  if (window.__irRerender) window.__irRerender();
};
// Reminders: occasional nudge about unread messages (WhatsApp-style).
setInterval(() => {
  try {
    if (!S.reminders || inFocus() || !document.hidden) return;
    if (!(window.__irUnreadTotal > 0)) return;
    const last = Number(localStorage.getItem('ir_reminder_last') || 0);
    if (Date.now() - last < 15 * 60 * 1000) return;
    localStorage.setItem('ir_reminder_last', String(Date.now()));
    if (S.conversationTones) playTone('soft', 1);
    vibrateFor(S.msgVibrate, [120]);
    notify('IR Call', 'You have unread messages', { high: false, tag: 'ir-reminder' });
  } catch {}
}, 60000);

// ------------------------------------------------------------ navigation
let stack = [];
window.openSettings = section => {
  const view = document.getElementById('settingsView');
  view.hidden = false;
  view.style.display = 'flex';
  view.style.zIndex = '999';
  stack = [];
  try {
    if (section) openSettingsSection(section); else renderHome();
  } catch (err) {
    document.getElementById('settingsTitle').textContent = 'Settings';
    body().innerHTML = '<div class="settings-panel"><p class="note">Settings could not load fully. Close and reopen the app, then try again.</p></div>';
  }
};
function closeSettings() { const v=document.getElementById('settingsView'); v.hidden = true; v.style.display='none'; stack = []; }
document.getElementById('settingsBack').onclick = () => {
  if (!stack.length) { closeSettings(); return; }
  stack.pop();
  const prev = stack[stack.length - 1];
  if (prev) render(prev, false); else renderHome();
};
function renderHome() {
  stack = [];
  title(nameOf(me));
  const photo = (typeof myPhoto === 'function') ? myPhoto() : '';
  const rows = [
    ['subscriptions', '<span class="ir-ic" data-ic="subscription"></span>', 'Subscriptions', 'Explore premium benefits'],
    ['linkedDevices', '<span class="ir-ic" data-ic="devices"></span>', 'Linked devices', 'Use IR Call on other devices'],
    ['account', '<span class="ir-ic" data-ic="key"></span>', 'Account', 'Security notifications, change number'],
    ['privacy', '<span class="ir-ic" data-ic="lock"></span>', 'Privacy', 'Blocked accounts, disappearing messages'],
    ['lists', '<span class="ir-ic" data-ic="lists"></span>', 'Lists', 'Manage people and groups'],
    ['chats', '<span class="ir-ic" data-ic="chat"></span>', 'Chats', 'Chat history, backup'],
    ['appearance', '<span class="ir-ic" data-ic="appearance"></span>', 'Appearance', 'Chat theme, app icon, app theme'],
    ['broadcasts', '<span class="ir-ic" data-ic="broadcast"></span>', 'Broadcasts', 'Manage lists and send broadcasts'],
    ['events', '<span class="ir-ic" data-ic="event"></span>', 'Events', 'View and manage events'],
    ['notifications', '<span class="ir-ic" data-ic="bell"></span>', 'Notifications', 'Message, group & call tones'],
    ['storage', '<span class="ir-ic" data-ic="storage"></span>', 'Storage and data', 'Network usage, auto-download'],
    ['parental', '<span class="ir-ic" data-ic="parental"></span>', 'Parental controls', 'Settings for your family'],
    ['accessibility', '<span class="ir-ic" data-ic="accessibility"></span>', 'Accessibility', 'Increase contrast, animation'],
    ['appLanguage', '<span class="ir-ic" data-ic="globe"></span>', 'App language', 'English (device\'s language)'],
    ['help', '<span class="ir-ic" data-ic="help"></span>', 'Help and feedback', 'Help Center, contact us, privacy policy'],
    ['invite', '<span class="ir-ic" data-ic="group"></span>', 'Invite a friend', ''],
    ['appUpdates', '<span class="ir-ic" data-ic="update"></span>', 'App updates', ''],
    ['accountsCenter', '<span class="ir-ic" data-ic="accounts"></span>', 'Accounts Center', 'Control your phone, email and Google logins'],
    ['business', '<span class="ir-ic" data-ic="business"></span>', 'Business', 'Profile, catalog and tools']
  ];
  body().innerHTML = `
   <button class="settings-profile-head" type="button" onclick="openSettingsSection('profile')">
    <span class="status-bubble">${esc((me && me.bio) || "Right now I'm…")}</span>
    <span class="avatar big-avatar" style="background:#d7e3e0;color:#8fa8a3">${photo ? `<img src="${esc(photo)}" alt="">` : '<span class="ir-ic" data-ic="contact"></span>'}</span>
    <span class="settings-name">${esc(nameOf(me))} <span class="chev">⌄</span></span>
   </button>
   <div class="settings-list">
    ${rows.map(r => row(r[1], r[2], r[3], `openSettingsSection('${r[0]}')`)).join('')}
    <button class="settings-row danger-row" type="button" onclick="document.getElementById('logout').click()">
     <span class="sicon"><span class="ir-ic" data-ic="logout"></span></span><span class="grow"><b>Log out</b><small>Sign out of this device</small></span>
     <span class="chev">›</span></button>
   </div>
   ${note('Settings save on this phone' + (window.__irSettingsSynced ? ' and sync to your account.' : '. Account sync needs one server update (settings-full.sql); until then they stay on this device.'))}`;
}
window.openSettingsSection = section => render(section, true);
function render(section, push) {
  if (push) stack.push(section);
  window.__irRerender = () => render(section, false);
  const fn = SECTIONS[section];
  if (fn) fn(); else renderHome();
  body().scrollTop = 0;
}
window.irOpenSub = section => render(section, true);

// ------------------------------------------------------------ sections
const SECTIONS = {};
SECTIONS.profile = () => {
  title('Profile');
  const photo = myPhoto();
  const phone = phoneOfEmail(me.email);
  panel(`
   <div style="text-align:center;padding:18px 0 6px">
    <div class="avatar call-avatar" style="margin:0 auto 10px">${photo ? `<img src="${esc(photo)}" alt="">` : esc(nameOf(me)[0].toUpperCase())}</div>
    <label class="primary small" style="display:inline-block;padding:9px 16px;border-radius:24px;color:#fff;background:#0b7a6e;cursor:pointer">
     Change photo<input id="sPhoto" type="file" accept="image/*" hidden></label></div>
   <label>Name<input id="sName" value="${esc(me.display_name || '')}"></label>
   <label>Username<input id="sUsername" value="${esc(me.username || '')}"></label>
   <label>Bio<input id="sBio" value="${esc(me.bio || '')}"></label>
   <label>${phone ? 'Phone' : 'Email'}<input value="${esc(phone || me.email || '')}" disabled></label>
   <button id="sSave" class="primary wide" type="button">Save</button>`);
  document.getElementById('sPhoto').onchange = async () => {
    const f = document.getElementById('sPhoto').files[0];
    if (!f) return;
    try {
      const ext = (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
      const path = `${me.id}/avatar-${Date.now()}.${ext || 'jpg'}`;
      const { error } = await sb.storage.from('media').upload(path, f, { contentType: f.type || undefined });
      if (error) throw error;
      const url = await signedUrl(path, 31536000);
      localStorage.setItem('ir_my_photo', url);
      const up = await sb.from('profiles').update({ avatar_url: url }).eq('id', me.id);
      if (!up.error) me.avatar_url = url;
      renderMyProfile(); render('profile', false);
      setMsg(up.error ? 'Photo saved on this device.' : 'Photo saved.');
    } catch (e) { setMsg(e.message); }
  };
  document.getElementById('sSave').onclick = async () => {
    document.getElementById('username').value = document.getElementById('sUsername').value;
    document.getElementById('displayName').value = document.getElementById('sName').value;
    document.getElementById('bio').value = document.getElementById('sBio').value;
    await document.getElementById('saveProfile').onclick();
    me.bio = document.getElementById('sBio').value.trim();
    setMsg(document.getElementById('error').textContent || 'Saved.');
  };
};

SECTIONS.account = () => {
  title('Account');
  body().innerHTML = `<div class="settings-list">
   ${row('<span class="ir-ic" data-ic="shield"></span>', 'Security notifications', S.securityNotif ? 'On' : 'Off', "irOpenSub('securityNotif')")}
   ${row('🔐', 'Passkeys', 'Sign in with fingerprint or face', "irOpenSub('passkeys')")}
   ${row('<span class="ir-ic" data-ic="mail"></span>', 'Email address', esc(isPhoneEmail(me.email) ? 'Not added' : me.email), "irOpenSub('email')")}
   ${row('2️⃣', 'Two-step verification', S.twoStepHash ? 'PIN is on' : 'Off', "irOpenSub('twoStep')")}
   ${row('<span class="ir-ic" data-ic="devices"></span>', 'Change number', esc(phoneOfEmail(me.email) || 'No phone number'), "irOpenSub('changeNumber')")}
   ${row('<span class="ir-ic" data-ic="key"></span>', 'Change password', '', "irOpenSub('password')")}
   ${row('<span class="ir-ic" data-ic="doc"></span>', 'Request account info', 'Download your IR Call data', "irOpenSub('accountInfo')")}
   ${row('🚩', 'Report', 'Report a person or a problem', "irOpenSub('report')")}
   ${row('<span class="ir-ic" data-ic="trash"></span>', 'Delete account', '', "irOpenSub('deleteAccount')")}
  </div>`;
};
SECTIONS.securityNotif = () => {
  title('Security notifications');
  panel(toggle('securityNotif', 'Security notifications',
    'Get an alert on this device when your password, email or PIN changes') +
    note('Alerts show on this phone. Push notifications to a closed app are coming soon.'));
};
SECTIONS.passkeys = async () => {
  title('Passkeys');
  let support = 'Checking this device…';
  panel(note('<span id="pkState">' + support + '</span>') +
    note('Passkeys let you log in with fingerprint, face or screen lock instead of a password. ' +
      'IR Call login does not use passkeys yet — this is coming soon. Phone + password, email code and Google work now.'));
  try {
    const ok = !!(window.PublicKeyCredential &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
    const el = document.getElementById('pkState');
    if (el) el.textContent = ok
      ? 'This device supports passkeys (fingerprint/face). IR Call will use them in a coming update.'
      : 'This browser/device does not offer a built-in passkey authenticator.';
  } catch {
    const el = document.getElementById('pkState');
    if (el) el.textContent = 'Could not check passkey support on this device.';
  }
};
SECTIONS.email = () => {
  title('Email address');
  const current = isPhoneEmail(me.email) ? '' : me.email;
  panel(`
   <label>Current email<input value="${esc(current || 'No email added yet')}" disabled></label>
   <label>${current ? 'New email' : 'Add email'}<input id="sEmail" type="email" placeholder="you@example.com"></label>
   <button id="sEmailBtn" class="primary wide" type="button">${current ? 'Change email' : 'Add email'}</button>
   ${note('We send a confirmation link to the new email. Tap it to finish. Your chats and friends stay the same.')}`);
  document.getElementById('sEmailBtn').onclick = async () => {
    const email = document.getElementById('sEmail').value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setMsg('Write a correct email address.');
    const { error } = await sb.auth.updateUser({ email });
    setMsg(error ? error.message
      : 'Confirmation link sent to ' + email + '. Open that email and tap the link.');
    if (!error && S.securityNotif) notify('IR Call security', 'Email change requested');
  };
};
function pinScreen(kind) {
  const isTwo = kind === 'twoStep';
  title(isTwo ? 'Two-step verification' : 'App lock');
  const has = isTwo ? !!S.twoStepHash : !!S.appLockHash;
  panel(`
   ${note(isTwo
     ? 'With two-step verification, IR Call asks for your 6-digit PIN every time you log in on a new device or after logging out.'
     : 'App lock asks for your PIN when IR Call opens on this phone. Chat lock (Privacy) can lock single chats too.')}
   <label>${has ? 'New PIN' : 'Create PIN'} (6 digits)<input id="sPin" inputmode="numeric" maxlength="6" type="password" placeholder="••••••"></label>
   <label>Write it again<input id="sPin2" inputmode="numeric" maxlength="6" type="password" placeholder="••••••"></label>
   ${has ? '<label>Current PIN<input id="sPinOld" inputmode="numeric" maxlength="6" type="password" placeholder="••••••"></label>' : ''}
   <button id="sPinBtn" class="primary wide" type="button">${has ? 'Change PIN' : 'Turn on'}</button>
   ${has ? '<button id="sPinOff" class="ghost wide" type="button">Turn off</button>' : ''}`);
  const key = isTwo ? 'twoStepHash' : 'appLockHash';
  document.getElementById('sPinBtn').onclick = async () => {
    const pin = document.getElementById('sPin').value;
    if (!/^\d{6}$/.test(pin)) return setMsg('PIN must be exactly 6 digits.');
    if (pin !== document.getElementById('sPin2').value) return setMsg('The two PINs do not match.');
    if (has && await sha256(document.getElementById('sPinOld').value) !== S[key])
      return setMsg('Current PIN is wrong.');
    S[key] = await sha256(pin); persist();
    sessionStorage.setItem('ir_unlocked', '1');
    if (S.securityNotif) notify('IR Call security', (isTwo ? 'Two-step PIN' : 'App lock PIN') + ' changed');
    render(kind, false); setMsg('PIN saved. Keep it safe — we cannot see it.');
  };
  const off = document.getElementById('sPinOff');
  if (off) off.onclick = async () => {
    if (await sha256(document.getElementById('sPinOld').value) !== S[key])
      return setMsg('Write your current PIN first, then tap Turn off.');
    S[key] = ''; persist(); render(kind, false); setMsg('Turned off.');
  };
}
SECTIONS.twoStep = () => pinScreen('twoStep');
SECTIONS.appLock = () => pinScreen('appLock');
SECTIONS.changeNumber = () => {
  title('Change number');
  const current = phoneOfEmail(me.email) || me.phone || '';
  panel(`
   <label>Current number<input value="${esc(current || 'No phone number on this account')}" disabled></label>
   <label>New number (with country code)<input id="sNumber" type="tel" placeholder="+8801XXXXXXXXX"></label>
   <button id="sNumberBtn" class="primary wide" type="button">Change number</button>
   ${note('Friends will find you by the new number. Your chats, groups and friends stay. ' +
     'Important: phone login uses your number + password. After changing, log in with the NEW number and the same password. ' +
     'If the change cannot finish, nothing is changed and we tell you here.')}`);
  document.getElementById('sNumberBtn').onclick = async () => {
    const digits = normalizePhone(document.getElementById('sNumber').value, '');
    if (!/^\d{8,15}$/.test(digits)) return setMsg('Write the full new number with country code.');
    if ('+' + digits === current) return setMsg('That is already your number.');
    setMsg('Changing…');
    // 1) profile phone (friend search / display)
    const prof = await sb.from('profiles').update({ phone: '+' + digits }).eq('id', me.id);
    // 2) login identity for phone accounts = synthetic email
    if (isPhoneEmail(me.email)) {
      const { error } = await sb.auth.updateUser({ email: phoneToEmail(digits) });
      if (error) {
        if (!prof.error) await sb.from('profiles')
          .update({ phone: current || null }).eq('id', me.id);
        return setMsg('Number not changed: ' + error.message +
          ' Your old number still works.');
      }
      me.email = phoneToEmail(digits);
    }
    me.phone = '+' + digits;
    renderMyProfile();
    setMsg(prof.error
      ? 'Login number changed. Profile number will update after the server update (settings-full.sql). Log in next time with +' + digits + '.'
      : 'Number changed to +' + digits + '. Log in next time with the new number, same password.');
    if (S.securityNotif) notify('IR Call security', 'Phone number changed');
  };
};
SECTIONS.password = () => {
  title('Change password');
  panel(`
   <label>New password<input id="sPassword" type="password" placeholder="At least 6 characters"></label>
   <button id="sPasswordBtn" class="primary wide" type="button">Change password</button>`);
  document.getElementById('sPasswordBtn').onclick = async () => {
    const pw = document.getElementById('sPassword').value;
    if (pw.length < 6) return setMsg('Password must be at least 6 characters.');
    const { error } = await sb.auth.updateUser({ password: pw });
    setMsg(error ? error.message : 'Password changed.');
    if (!error && S.securityNotif) notify('IR Call security', 'Password changed');
  };
};
async function collectMyData() {
  const ids = conversations.map(c => c.id);
  let messages = [];
  if (ids.length) {
    const { data } = await sb.from('messages')
      .select('id,conversation_id,sender_id,kind,body,created_at')
      .in('conversation_id', ids).order('created_at').limit(5000);
    messages = data || [];
  }
  return {
    app: 'IR Call', exportedAt: new Date().toISOString(),
    profile: { id: me.id, username: me.username, display_name: me.display_name,
      bio: me.bio, email: isPhoneEmail(me.email) ? null : me.email,
      phone: phoneOfEmail(me.email) || me.phone || null },
    settings: { ...S, twoStepHash: undefined, appLockHash: undefined },
    friends: friends.map(f => ({ username: f.username, display_name: f.display_name })),
    conversations: conversations.map(c => ({
      id: c.id, type: c.type, name: chatName(c),
      members: (c.memberProfiles || []).map(u => u.username)
    })),
    messages
  };
}
SECTIONS.accountInfo = () => {
  title('Request account info');
  panel(note('Download a file with your profile, settings, friends, chats list and messages. ' +
      'The file is made on your phone now — nothing is sent anywhere.') +
    '<button id="sInfoBtn" class="primary wide" type="button">Download my info</button>');
  document.getElementById('sInfoBtn').onclick = async () => {
    setMsg('Making your file…');
    try {
      download('ir-call-account-info.json', JSON.stringify(await collectMyData(), null, 2));
      setMsg('Downloaded. Check your downloads folder.');
    } catch (e) { setMsg(e.message); }
  };
};
SECTIONS.report = () => {
  title('Report');
  panel(`
   <label>Who are you reporting?<select id="sReportWho" style="max-width:100%">
     ${friends.map(f => `<option value="${f.id}">${esc(nameOf(f))} (@${esc(f.username || '')})</option>`).join('')}
     <option value="">A problem with IR Call (not a person)</option></select></label>
   <label>What happened?<input id="sReportWhy" placeholder="Write the reason"></label>
   <button id="sReportBtn" class="primary wide" type="button">Send report</button>
   ${note('Reports go to the IR Call team. The person is not told who reported them.')}`);
  document.getElementById('sReportBtn').onclick = async () => {
    const who = document.getElementById('sReportWho').value;
    const why = document.getElementById('sReportWhy').value.trim();
    if (!why) return setMsg('Write the reason first.');
    if (who) {
      const { error } = await sb.from('reports')
        .insert({ from_id: me.id, to_id: who, reason: why.slice(0, 500) });
      setMsg(error ? error.message : 'Report sent. Thank you.');
    } else {
      location.href = 'mailto:Winvo.info@gmail.com?subject=' +
        encodeURIComponent('IR Call problem report') + '&body=' + encodeURIComponent(why);
      setMsg('Your email app opened — press Send there to finish the report.');
    }
  };
};
SECTIONS.deleteAccount = () => {
  title('Delete account');
  panel(`
   ${note('<b>This deletes your IR Call profile, friends, chats and messages.</b> ' +
     'It cannot be undone. Groups you created stay for other members without you.')}
   <label>Type DELETE to continue<input id="sDeleteWord" placeholder="DELETE"></label>
   <button id="sDeleteBtn" class="danger wide" type="button">Delete my account</button>`);
  document.getElementById('sDeleteBtn').onclick = async () => {
    if (document.getElementById('sDeleteWord').value.trim() !== 'DELETE')
      return setMsg('Type DELETE first.');
    if (!confirm('Really delete your IR Call account? This cannot be undone.')) return;
    setMsg('Deleting…');
    // Server RPC (settings-full.sql) deletes profile + data; the auth login
    // itself needs the server key, so we also record the request + sign out.
    const rpc = await sb.rpc('delete_my_account');
    if (rpc.error) {
      const req = await sb.from('deletion_requests').insert({ user_id: me.id });
      if (req.error) {
        return setMsg('Delete is not ready on the server yet. Email Winvo.info@gmail.com ' +
          'from your account email/number and we will delete it. Nothing was deleted now.');
      }
      setMsg('Deletion request saved. Your account will be deleted by the team. Logging out…');
    } else setMsg('Account deleted. Logging out…');
    // Clear every local IR Call key + the saved login, so the deleted
    // account cannot silently sign back in on this phone.
    try {
      Object.keys(localStorage).filter(k => k.startsWith('ir_') || k.startsWith('sb-'))
        .forEach(k => localStorage.removeItem(k));
    } catch {}
    setTimeout(async () => {
      try { await sb.auth.signOut({ scope: 'local' }); } catch {}
      location.reload();
    }, 1600);
  };
};

const VIS = [['everyone', 'Everyone'], ['friends', 'My friends'], ['nobody', 'Nobody']];
SECTIONS.privacy = () => {
  title('Privacy');
  body().innerHTML = `<div class="settings-list">
   ${row('<span class="ir-ic" data-ic="clock"></span>', 'Last seen and online', S.lastSeen, "irOpenSub('lastSeen')")}
   ${row('<span class="ir-ic" data-ic="image"></span>', 'Profile photo', S.photoPrivacy, "irOpenSub('photoPrivacy')")}
   ${row('<span class="ir-ic" data-ic="info"></span>', 'About', S.aboutPrivacy, "irOpenSub('aboutPrivacy')")}
   ${row('<span class="ir-ic" data-ic="link"></span>', 'Links', S.linksPrivacy, "irOpenSub('linksPrivacy')")}
   ${row('⭕', 'Status', S.statusPrivacy, "irOpenSub('statusPrivacy')")}
   ${row('✓✓', 'Read receipts', S.readReceipts ? 'On' : 'Off', "irOpenSub('readReceipts')")}
   ${row('⏳', 'Default message timer', timerLabel(S.defaultTimer), "irOpenSub('defaultTimer')")}
   ${row('<span class="ir-ic" data-ic="group"></span>', 'Groups', 'Who can add you: ' + S.groupsAdd, "irOpenSub('groupsAdd')")}
   ${row('😀', 'Avatar stickers', S.avatarStickers ? 'On' : 'Off', "irOpenSub('avatarStickers')")}
   ${row('<span class="ir-ic" data-ic="location"></span>', 'Live location', liveWatch ? 'Sharing now' : 'Off', "irOpenSub('liveLocation')")}
   ${row('<span class="ir-ic" data-ic="block"></span>', 'Blocked contacts', '', "irOpenSub('blocked')")}
   ${row('<span class="ir-ic" data-ic="lock"></span>', 'App lock', S.appLockHash ? 'PIN is on' : 'Off', "irOpenSub('appLock')")}
   ${row('<span class="ir-ic" data-ic="chat"></span>', 'Chat lock', S.lockedChats.length + ' locked', "irOpenSub('chatLock')")}
   ${row('<span class="ir-ic" data-ic="shield"></span>', 'Advanced', 'Protect IP, link previews', "irOpenSub('advanced')")}
  </div>`;
};
function timerLabel(sec) {
  return !sec ? 'Off' : sec === 86400 ? '24 hours' : sec === 604800 ? '7 days' : '90 days';
}
function visScreen(key, label, sub) {
  title(label);
  panel(choice(key, 'Who can see', VIS) + note(sub));
}
SECTIONS.lastSeen = () => visScreen('lastSeen', 'Last seen and online',
  'If you choose Nobody, friends cannot see when you are online, and you cannot see theirs in chat headers.');
SECTIONS.photoPrivacy = () => visScreen('photoPrivacy', 'Profile photo',
  'Controls who sees your profile photo in IR Call.');
SECTIONS.aboutPrivacy = () => visScreen('aboutPrivacy', 'About',
  'Controls who sees your bio/about text.');
SECTIONS.linksPrivacy = () => visScreen('linksPrivacy', 'Links',
  'Controls who sees links you add to your profile.');
SECTIONS.statusPrivacy = () => visScreen('statusPrivacy', 'Status',
  'Controls who can see your status/story posts.');
SECTIONS.readReceipts = () => {
  title('Read receipts');
  panel(toggle('readReceipts', 'Read receipts',
    'Green ticks when friends see your messages. Offline = one tick, online = two ticks, seen = two green ticks. If off, no green ticks.') +
    note('In group chats, read ticks can still show.'));
};
SECTIONS.defaultTimer = () => {
  title('Default message timer');
  panel(choice('defaultTimer', 'New chats disappear after',
    [[0, 'Off'], [86400, '24 hours'], [604800, '7 days'], [7776000, '90 days']]) +
    note('Applies to new messages in chats without their own timer. ' +
      'You can set a different timer per chat in Chat history settings. ' +
      'Disappearing messages delete from IR Call, but someone could screenshot them.'));
};
SECTIONS.groupsAdd = () => {
  title('Groups');
  panel(choice('groupsAdd', 'Who can add you to groups', VIS) +
    note('People who cannot add you can still send you a private message.'));
};
SECTIONS.avatarStickers = () => {
  title('Avatar stickers');
  panel(toggle('avatarStickers', 'Avatar stickers',
    'Show the sticker button in chats'));
};
let liveWatch = null, liveTimer = null, liveChatId = null;
SECTIONS.liveLocation = () => {
  title('Live location');
  panel(note(liveWatch
      ? 'You are sharing live location in the open chat. It stops after 15 minutes or when you tap Stop.'
      : 'Share your moving location in the chat you have open, for 15 minutes.') +
    (liveWatch
      ? '<button id="sLiveStop" class="danger wide" type="button">Stop sharing</button>'
      : '<button id="sLiveStart" class="primary wide" type="button">Share in open chat</button>'));
  const start = document.getElementById('sLiveStart');
  if (start) start.onclick = () => {
    if (typeof currentChat === 'undefined' || !currentChat)
      return setMsg('Open a chat first, then come back here.');
    if (!navigator.geolocation) return setMsg('Location is not available on this device.');
    liveChatId = currentChat.id;
    const sendPos = pos => {
      if (typeof currentChat !== 'undefined' && currentChat && currentChat.id === liveChatId)
        sendMessage('location', pos.coords.latitude + ',' + pos.coords.longitude).catch(() => {});
    };
    navigator.geolocation.getCurrentPosition(sendPos,
      () => setMsg('Location not allowed.'), { enableHighAccuracy: true });
    let last = 0;
    liveWatch = navigator.geolocation.watchPosition(pos => {
      if (Date.now() - last < 30000) return;
      last = Date.now(); sendPos(pos);
    }, () => {}, { enableHighAccuracy: true });
    liveTimer = setTimeout(stopLive, 15 * 60 * 1000);
    render('liveLocation', false); setMsg('Sharing live location for 15 minutes.');
  };
  const stop = document.getElementById('sLiveStop');
  if (stop) stop.onclick = () => { stopLive(); render('liveLocation', false); setMsg('Stopped.'); };
};
function stopLive() {
  if (liveWatch !== null && navigator.geolocation) navigator.geolocation.clearWatch(liveWatch);
  liveWatch = null; clearTimeout(liveTimer);
}
SECTIONS.blocked = async () => {
  title('Blocked contacts');
  panel('<div id="blockedList"><p class="note">Loading…</p></div>' +
    note('Blocked people cannot message or call you, and cannot see your last seen.'));
  const { data: blocks } = await sb.from('blocks')
    .select('to_id, profiles!blocks_to_id_fkey(id,username,display_name)')
    .eq('from_id', me.id);
  const el = document.getElementById('blockedList');
  if (!el) return;
  el.innerHTML = (blocks && blocks.length) ? blocks.map(b => `
    <div class="item">${avatarHtml(nameOf(b.profiles))}
     <span class="grow"><span class="name">${esc(nameOf(b.profiles))}</span></span>
     <button class="small ghost" type="button" onclick="irUnblock('${b.to_id}')">Unblock</button></div>`).join('')
    : '<p class="note">No blocked people.</p>';
};
window.irUnblock = async id => {
  const { error } = await sb.from('blocks').delete().eq('from_id', me.id).eq('to_id', id);
  if (error) return setMsg(error.message);
  render('blocked', false); refresh();
};
SECTIONS.chatLock = () => {
  title('Chat lock');
  if (!S.appLockHash && !S.twoStepHash) {
    panel(note('First set a PIN in App lock, then choose chats to lock with the same PIN.') +
      '<button class="primary wide" type="button" onclick="irOpenSub(\'appLock\')">Set PIN</button>');
    return;
  }
  panel(note('Locked chats ask for your PIN before opening on this phone.') +
    conversations.map(c => `
     <div class="toggle-row"><span class="grow"><b>${esc(chatName(c))}</b>
      <small>${c.type === 'group' ? 'Group' : 'Chat'}</small></span>
      <button class="switch ${S.lockedChats.includes(c.id) ? 'on' : ''}" type="button"
        aria-label="Lock ${esc(chatName(c))}" onclick="irLockChat('${c.id}',this)"></button></div>`).join(''));
};
window.irLockChat = (id, btn) => {
  S.lockedChats = S.lockedChats.includes(id)
    ? S.lockedChats.filter(x => x !== id) : [...S.lockedChats, id];
  persist(); btn.classList.toggle('on', S.lockedChats.includes(id));
};
SECTIONS.advanced = () => {
  title('Advanced');
  panel(toggle('protectIp', 'Protect IP address in calls',
      'Relay calls so the other person cannot see your IP. Needs a relay server — calls may not connect until IR Call adds one.') +
    toggle('linkPreviews', 'Link previews',
      'Show a preview card under links in messages'));
};

SECTIONS.chats = () => {
  title('Chats');
  body().innerHTML = `<div class="settings-list">
   ${row('<span class="ir-ic" data-ic="appearance"></span>', 'Theme', S.theme, "irOpenSub('theme')")}
   ${row('<span class="ir-ic" data-ic="image"></span>', 'Chat wallpaper', S.wallpaper, "irOpenSub('wallpaper')")}
   ${row('↵', 'Enter is send', S.enterIsSend ? 'On' : 'Off', "irOpenSub('enterSend')")}
   ${row('<span class="ir-ic" data-ic="camera"></span>', 'Media visibility', S.mediaVisibility ? 'Save photos' : 'Off', "irOpenSub('mediaVisibility')")}
   ${row('<span class="ir-ic" data-ic="storage"></span>', 'Keep chats archived', S.keepArchived ? 'On' : 'Off', "irOpenSub('keepArchived')")}
   ${row('🔠', 'Font size', S.fontSize, "irOpenSub('fontSize')")}
   ${row('💾', 'Chat backup', 'Export or import a backup file', "irOpenSub('backup')")}
   ${row('🔁', 'Transfer chats', 'Move chats to another phone', "irOpenSub('transfer')")}
   ${row('🕘', 'Chat history', 'Export, archive, clear, delete', "irOpenSub('chatHistory')")}
  </div>`;
};
SECTIONS.theme = () => {
  title('Theme');
  panel(choice('theme', 'Appearance', [['light', '☀️ Light'], ['dark', '🌙 Dark']]));
};
SECTIONS.wallpaper = () => {
  title('Chat wallpaper');
  panel(choice('wallpaper', 'Wallpaper',
    [['beige', 'Beige'], ['green', 'Green'], ['blue', 'Blue'], ['plain', 'Plain']]));
};
SECTIONS.enterSend = () => {
  title('Enter is send');
  panel(toggle('enterIsSend', 'Enter is send',
    'Pressing Enter sends the message. Off: Enter does nothing, use the send button.'));
};
SECTIONS.mediaVisibility = () => {
  title('Media visibility');
  panel(toggle('mediaVisibility', 'Save to photos',
    'Show a Save button under photos in chats so you can keep them in your gallery/downloads'));
};
SECTIONS.keepArchived = () => {
  title('Keep chats archived');
  panel(toggle('keepArchived', 'Keep chats archived',
    'Archived chats stay archived when a new message arrives. Off: they come back to the chat list.'));
};
SECTIONS.fontSize = () => {
  title('Font size');
  panel(choice('fontSize', 'Font size',
    [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]));
};
async function exportBackup() {
  const data = await collectMyData();
  download('ir-call-backup.json', JSON.stringify({ backup: true, ...data }, null, 2));
}
SECTIONS.backup = () => {
  title('Chat backup');
  panel(note('Backup saves your profile, settings, friends list and messages to a file on your phone. ' +
      'Keep the file safe — anyone with it can read your messages.') +
    '<button id="sBackupBtn" class="primary wide" type="button">Back up now</button>' +
    '<label class="ghost wide" style="display:block;text-align:center;padding:11px;border-radius:24px;cursor:pointer;margin-top:12px">' +
    'Import backup<input id="sImport" type="file" accept="application/json" hidden></label>');
  document.getElementById('sBackupBtn').onclick = async () => {
    setMsg('Making backup…');
    try { await exportBackup(); setMsg('Backup downloaded.'); }
    catch (e) { setMsg(e.message); }
  };
  document.getElementById('sImport').onchange = () => importBackup(document.getElementById('sImport').files[0]);
};
SECTIONS.transfer = () => {
  title('Transfer chats');
  panel(note('To move to a new phone: 1) On the old phone, download the transfer file. ' +
      '2) Send the file to the new phone. 3) Log in on the new phone with the same number/email, ' +
      'then Import the file here. Your account chats also load from the server when you log in.') +
    '<button id="sTransferBtn" class="primary wide" type="button">Download transfer file</button>' +
    '<label class="ghost wide" style="display:block;text-align:center;padding:11px;border-radius:24px;cursor:pointer;margin-top:12px">' +
    'Import transfer file<input id="sImport2" type="file" accept="application/json" hidden></label>');
  document.getElementById('sTransferBtn').onclick = async () => {
    setMsg('Making transfer file…');
    try { await exportBackup(); setMsg('Transfer file downloaded.'); }
    catch (e) { setMsg(e.message); }
  };
  document.getElementById('sImport2').onchange = () =>
    importBackup(document.getElementById('sImport2').files[0]);
};
async function importBackup(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || data.app !== 'IR Call') return setMsg('That is not an IR Call backup file.');
    if (data.settings) {
      S = { ...DEFAULTS, ...data.settings,
        twoStepHash: S.twoStepHash, appLockHash: S.appLockHash };
      persist(); applyAll();
    }
    const count = (data.messages || []).length;
    setMsg('Backup imported: settings restored. ' + count +
      ' messages were in the file; your live chats load from your account.');
  } catch (e) { setMsg('Could not read that file: ' + e.message); }
}
function archivedIds() {
  try { return JSON.parse(localStorage.getItem('ir_archived') || '[]'); } catch { return []; }
}
function setArchived(ids) { localStorage.setItem('ir_archived', JSON.stringify(ids)); }
window.irVisibleChats = list => {
  let arch = archivedIds();
  if (!S.keepArchived) {
    const back = list.filter(c => arch.includes(c.id) && c.unread > 0).map(c => c.id);
    if (back.length) { arch = arch.filter(id => !back.includes(id)); setArchived(arch); }
  }
  return list.filter(c => !arch.includes(c.id));
};
SECTIONS.chatHistory = () => {
  title('Chat history');
  const arch = archivedIds();
  panel(
    '<button id="sExportAll" class="primary wide" type="button">Export all chats</button>' +
    '<button id="sClearAll" class="ghost wide" type="button">Clear all my messages</button>' +
    note('Clear deletes messages you sent. Delete chat removes you from the chat. ' +
      'Other people keep their copies.') +
    conversations.map(c => `
     <div class="item"><span class="grow"><span class="name">${esc(chatName(c))}</span>
      <span class="preview" style="display:block">${arch.includes(c.id) ? 'Archived' : (c.type === 'group' ? 'Group' : 'Chat')}
      · timer ${timerLabel(irTimerFor(c))}</span></span>
      <span class="actions">
       <button class="small ghost" type="button" onclick="irChatTimer('${c.id}')">Timer</button>
       <button class="small ghost" type="button" onclick="irArchiveChat('${c.id}')">${arch.includes(c.id) ? 'Unarchive' : 'Archive'}</button>
       <button class="small ghost" type="button" onclick="irExportChat('${c.id}')">Export</button>
       <button class="small ghost" type="button" onclick="irClearChat('${c.id}')">Clear</button>
       <button class="small ghost" type="button" onclick="irDeleteChat('${c.id}')">Delete</button>
      </span></div>`).join(''));
  document.getElementById('sExportAll').onclick = async () => {
    setMsg('Exporting…');
    try { await exportBackup(); setMsg('Export downloaded.'); }
    catch (e) { setMsg(e.message); }
  };
  document.getElementById('sClearAll').onclick = async () => {
    if (!confirm('Delete all messages you sent in every chat?')) return;
    const { error } = await sb.from('messages').delete().eq('sender_id', me.id);
    setMsg(error ? error.message : 'Your messages were cleared.');
    refresh();
  };
};
window.irTimerFor = c => {
  if (!c) return S.defaultTimer || 0;
  if (S.chatTimers && S.chatTimers[c.id] !== undefined) return S.chatTimers[c.id];
  if (c.disappearing_seconds) return c.disappearing_seconds;
  return S.defaultTimer || 0;
};
window.irChatTimer = async id => {
  const pick = prompt('Disappearing timer for this chat:\n0 = off, 1 = 24 hours, 7 = 7 days, 90 = 90 days', '0');
  if (pick === null) return;
  const sec = { '0': 0, '1': 86400, '7': 604800, '90': 7776000 }[pick.trim()];
  if (sec === undefined) return setMsg('Write 0, 1, 7 or 90.');
  S.chatTimers = { ...(S.chatTimers || {}), [id]: sec };
  persist();
  const up = await sb.from('conversations').update({ disappearing_seconds: sec || null }).eq('id', id);
  setMsg('Timer set to ' + timerLabel(sec) + ' for this chat.' +
    (up.error ? ' (Saved on this phone; server sync needs settings-full.sql.)' : ''));
  render('chatHistory', false);
};
window.irArchiveChat = id => {
  let arch = archivedIds();
  arch = arch.includes(id) ? arch.filter(x => x !== id) : [...arch, id];
  setArchived(arch);
  render('chatHistory', false); renderChats();
};
window.irExportChat = async id => {
  const c = conversations.find(x => x.id === id);
  const { data, error } = await sb.from('messages')
    .select('sender_id,kind,body,created_at').eq('conversation_id', id)
    .order('created_at').limit(5000);
  if (error) return setMsg(error.message);
  const names = {};
  (c.memberProfiles || []).forEach(u => names[u.id] = nameOf(u));
  const text = (data || []).map(m =>
    `[${new Date(m.created_at).toLocaleString()}] ${names[m.sender_id] || 'User'}: ` +
    (m.kind === 'text' || m.kind === 'sticker' ? m.body : '[' + m.kind + ']')).join('\n');
  download('ir-call-' + chatName(c).replace(/[^\w-]+/g, '_') + '.txt', text, 'text/plain');
  setMsg('Chat exported.');
};
window.irClearChat = async id => {
  if (!confirm('Delete your messages in this chat?')) return;
  const { error } = await sb.from('messages').delete()
    .eq('conversation_id', id).eq('sender_id', me.id);
  setMsg(error ? error.message : 'Your messages in this chat were cleared.');
  refresh();
};
window.irDeleteChat = async id => {
  if (!confirm('Delete this chat for you? You will leave the chat.')) return;
  const { error } = await sb.from('conversation_members').delete()
    .eq('conversation_id', id).eq('user_id', me.id);
  if (error) return setMsg(error.message);
  setArchived(archivedIds().filter(x => x !== id));
  setMsg('Chat deleted for you.');
  await refresh(); render('chatHistory', false);
};

// ---- Notifications: WhatsApp structure, IR Call own sounds ----
function waHead(t) { return `<h3 class="wa-head">${t}</h3>`; }
function waCheck(key, label, sub) {
  return `<div class="toggle-row wa-toggle"><span class="grow"><b>${label}</b>
   ${sub ? `<small>${sub}</small>` : ''}</span>
   <button class="wa-check ${S[key] ? 'on' : ''}" type="button" role="checkbox"
     aria-checked="${S[key] ? 'true' : 'false'}" aria-label="${label}"
     onclick="irToggle('${key}',this)"><span>✓</span></button></div>`;
}
function waRow(label, value, onclick) {
  return `<button class="wa-row" type="button" onclick="${onclick}">
   <span class="grow"><b>${label}</b><small>${value}</small></span></button>`;
}
let pickerCfg = null;
window.irOpenPicker = (key, titleText, kind) => {
  pickerCfg = { key, titleText, kind };
  render('notifPicker', true);
};
SECTIONS.notifPicker = () => {
  const c = pickerCfg || { key: 'msgTone', titleText: 'Notification tone', kind: 'tone' };
  title(c.titleText);
  let opts;
  if (c.kind === 'tone') opts = TONE_OPTS;
  else if (c.kind === 'vibrate') opts = VIBRATE_OPTS;
  else if (c.kind === 'popup') opts = POPUP_OPTS;
  else if (c.kind === 'light') opts = LIGHT_OPTS;
  else if (c.kind === 'ringtone') {
    const r = window.irRingtones || {};
    opts = [['none', 'None']].concat(Object.keys(r).map(k =>
      [k, r[k].label + (k === 'brightMarimba' ? ' (loud)' : '')]));
  } else opts = [];
  panel(opts.map(([v, l]) => `
   <button class="wa-row wa-pick" type="button" onclick="irNotifPick('${c.key}','${v}','${c.kind}')">
    <span class="wa-radio ${String(S[c.key]) === String(v) ? 'on' : ''}"><span></span></span>
    <span class="grow"><b>${l}</b></span>
    ${c.kind === 'light' ? `<span class="notif-dot" style="background:${LIGHT_HEX[v] || '#fff'}"></span>` : ''}
   </button>`).join('') +
   note(c.kind === 'tone' || c.kind === 'ringtone'
     ? 'Tap a tone to select it and hear it loud.'
     : c.kind === 'light'
       ? 'Light colour shows on the popup banner. A phone LED, if it has one, follows phone settings.'
       : 'Your choice saves and applies right away.'));
};
window.irNotifPick = (key, value, kind) => {
  S[key] = value;
  if (key === 'msgTone') S.tone = value;
  persist(); applyAll();
  // Loud preview so he hears exactly what will play.
  if (kind === 'tone' && value !== 'none') playTone(value, 2);
  else if (kind === 'ringtone' && value !== 'none' && window.irPreviewRingtone) irPreviewRingtone(value);
  else if (kind === 'vibrate') vibrateFor(value, [200, 90, 200]);
  else if (kind === 'light') popupBanner('New message', value, true);
  else if (kind === 'popup' && value !== 'off') popupBanner('New message', S.msgLight, true);
  render('notifPicker', false);
};
function notifBlock(prefix, reactionSub) {
  return waRow('Notification tone', labelOf(TONE_OPTS, S[prefix + 'Tone']),
      `irOpenPicker('${prefix}Tone','Notification tone','tone')`) +
    waRow('Vibrate', labelOf(VIBRATE_OPTS, S[prefix + 'Vibrate']),
      `irOpenPicker('${prefix}Vibrate','Vibrate','vibrate')`) +
    waRow('Pop-up notification', labelOf(POPUP_OPTS, S[prefix + 'Popup']),
      `irOpenPicker('${prefix}Popup','Pop-up notification','popup')`) +
    waRow('Light', labelOf(LIGHT_OPTS, S[prefix + 'Light']),
      `irOpenPicker('${prefix}Light','Light','light')`) +
    waCheck(prefix + 'HighPriority', 'Use high priority notifications',
      'Show previews of notifications at the top of the screen') +
    waCheck(prefix + 'ReactionNotif', 'Reaction notifications', reactionSub);
}
SECTIONS.notifications = () => {
  title('Notifications');
  const ringLabel = S.ringtone === 'none' ? 'None'
    : ((window.irRingtones || {})[S.ringtone] || {}).label || 'Bright Marimba';
  const focusOn = (S.focusSchedules || []).filter(f => f.enabled !== false).length;
  panel(
    waCheck('conversationTones', 'Conversation tones',
      'Play tones for incoming and outgoing messages') +
    waCheck('reminders', 'Reminders',
      "Get occasional reminders about messages or status updates you haven't seen") +
    waHead('Messages') +
    notifBlock('msg', 'Show notifications for reactions to messages you send') +
    waHead('Groups') +
    notifBlock('group', 'Show notifications for reactions to group messages you send') +
    waHead('Calls') +
    waRow('Ringtone', ringLabel + (S.ringtone === 'brightMarimba' ? ' (loud)' : ''),
      "irOpenPicker('ringtone','Ringtone','ringtone')") +
    waRow('Vibrate', labelOf(VIBRATE_OPTS, S.callVibrate),
      "irOpenPicker('callVibrate','Vibrate','vibrate')") +
    waCheck('outgoingMusic', 'Call waiting music',
      'Play your ringtone music while the other person rings') +
    waHead('Status') +
    waRow('Notification tone', labelOf(TONE_OPTS, S.statusTone),
      "irOpenPicker('statusTone','Notification tone','tone')") +
    waRow('Vibrate', labelOf(VIBRATE_OPTS, S.statusVibrate),
      "irOpenPicker('statusVibrate','Vibrate','vibrate')") +
    waCheck('statusHighPriority', 'Use high priority notifications',
      'Show previews of notifications at the top of the screen') +
    waCheck('statusReactionNotif', 'Reaction notifications',
      'Show notifications for reactions to status you post') +
    waCheck('appIconBadge', 'App icon badge',
      'Show the number of unread messages on the app icon') +
    waRow('Focus schedules',
      focusOn ? focusOn + ' schedule' + (focusOn > 1 ? 's' : '') + ' on' : 'Off',
      "irOpenSub('focusSchedules')") +
    waHead('Phone notifications') +
    waCheck('messageNotif', 'Message notifications', 'Alerts for new messages') +
    waCheck('groupNotif', 'Group notifications', 'Alerts for group messages') +
    waCheck('callNotif', 'Call notifications', 'Ringtone for incoming calls') +
    '<button id="sNotifyPerm" class="primary wide" type="button">Allow phone notifications</button>' +
    '<button id="sPushOn" class="primary wide" type="button">Turn on push for this phone</button>' +
    '<button id="sPushOff" class="ghost wide" type="button">Turn off push</button>' +
    note('Push alerts you for messages and calls even when IR Call is closed. Android: works in the installed app/browser. iPhone: add IR Call to the Home Screen first, then turn push on from there.'));
  document.getElementById('sPushOn').onclick = async () => {
    try { await window.irEnablePush(); setMsg('Push is ON for this phone.'); }
    catch (e) { setMsg(e.message); }
  };
  document.getElementById('sPushOff').onclick = async () => {
    try { await window.irDisablePush(); setMsg('Push is off for this phone.'); }
    catch (e) { setMsg(e.message); }
  };
  if (window.irPushState) irPushState().then(st =>
    setMsg(st === 'on' ? 'Push is ON for this phone.'
      : st === 'blocked' ? 'Push is blocked in phone settings.'
      : st === 'unsupported' ? 'Push is not supported here. On iPhone, add IR Call to the Home Screen first.'
      : 'Push is off. Tap Turn on push.'));
  document.getElementById('sNotifyPerm').onclick = async () => {
    if (!('Notification' in window)) return setMsg('This browser does not support notifications.');
    const r = await Notification.requestPermission();
    setMsg(r === 'granted' ? 'Notifications allowed on this device.'
      : 'Notifications not allowed. You can change this in phone settings.');
  };
};
SECTIONS.focusSchedules = () => {
  title('Focus schedules');
  const list = S.focusSchedules || [];
  const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  panel(
    note('During a focus schedule, message tones, vibration, popups and call ringtone stay silent. Calls and messages still arrive.') +
    (list.length ? list.map((f, i) => `
     <div class="toggle-row wa-toggle"><span class="grow"><b>${esc(f.name || 'Focus')}</b>
      <small>${f.start} – ${f.end} · ${(f.days && f.days.length ? f.days : [0,1,2,3,4,5,6]).map(d => dayNames[d]).join(' ')}</small></span>
      <button class="wa-check ${f.enabled !== false ? 'on' : ''}" type="button" role="checkbox"
        aria-checked="${f.enabled !== false}" aria-label="Enable ${esc(f.name || 'Focus')}"
        onclick="irFocusToggle(${i})"><span>✓</span></button>
      <button class="small ghost" type="button" onclick="irFocusDelete(${i})">Delete</button></div>`).join('')
      : note('No focus schedule yet. Add one below, for example Sleep 22:00 – 07:00.')) +
    waHead('Add schedule') +
    '<label class="wa-field">Name<input id="fName" type="text" placeholder="Sleep" maxlength="30"></label>' +
    '<label class="wa-field">Start<input id="fStart" type="time" value="22:00"></label>' +
    '<label class="wa-field">End<input id="fEnd" type="time" value="07:00"></label>' +
    '<div class="wa-days">' + [1,2,3,4,5,6,0].map(d =>
      `<label><input type="checkbox" class="fDay" value="${d}" checked> ${dayNames[d]}</label>`).join('') + '</div>' +
    '<button id="fAdd" class="primary wide" type="button">Add focus schedule</button>');
  document.getElementById('fAdd').onclick = () => {
    const name = document.getElementById('fName').value.trim() || 'Focus';
    const start = document.getElementById('fStart').value || '22:00';
    const end = document.getElementById('fEnd').value || '07:00';
    const days = [...document.querySelectorAll('.fDay:checked')].map(x => Number(x.value));
    if (start === end) return setMsg('Start and end cannot be the same time.');
    if (!days.length) return setMsg('Pick at least one day.');
    S.focusSchedules = [...(S.focusSchedules || []), { name, start, end, days, enabled: true }];
    persist(); render('focusSchedules', false);
  };
};
window.irFocusToggle = i => {
  const f = (S.focusSchedules || [])[i]; if (!f) return;
  f.enabled = f.enabled === false; persist(); render('focusSchedules', false);
};
window.irFocusDelete = i => {
  S.focusSchedules = (S.focusSchedules || []).filter((_, j) => j !== i);
  persist(); render('focusSchedules', false);
};
SECTIONS.storage = () => {
  title('Storage and data');
  body().innerHTML = `<div class="settings-list">
   ${row('<span class="ir-ic" data-ic="storage"></span>', 'Manage storage', '', "irOpenSub('manageStorage')")}
   ${row('📶', 'Network usage', '', "irOpenSub('networkUsage')")}
   ${row('<span class="ir-ic" data-ic="download"></span>', 'Media auto-download', S.autoDownload, "irOpenSub('autoDownload')")}
   ${row('<span class="ir-ic" data-ic="image"></span>', 'Upload quality', S.uploadQuality, "irOpenSub('uploadQuality')")}
   ${row('<span class="ir-ic" data-ic="shield"></span>', 'Proxy settings', 'Coming soon', "irOpenSub('proxy')")}
  </div>`;
};
SECTIONS.manageStorage = async () => {
  title('Manage storage');
  panel('<div id="storageInfo"><p class="note">Checking…</p></div>' +
    '<button id="sClearCache" class="primary wide" type="button">Clear cache</button>' +
    note('Clearing cache does not delete chats or log you out. Photos load again when you open chats.'));
  const fmt = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB'
    : b > 1024 ? Math.round(b / 1024) + ' KB' : b + ' B';
  let cacheBytes = 0, cacheCount = 0;
  try {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        cacheCount++;
        const res = await cache.match(req);
        if (res) cacheBytes += (await res.clone().blob()).size;
      }
    }
  } catch {}
  let estimate = '';
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      estimate = '<p class="note">This site uses about ' + fmt(e.usage || 0) + ' on this device.</p>';
    }
  } catch {}
  const localBytes = Object.keys(localStorage)
    .reduce((n, k) => n + k.length + (localStorage.getItem(k) || '').length, 0);
  const el = document.getElementById('storageInfo');
  if (el) el.innerHTML =
    `<p class="note">App cache: ${fmt(cacheBytes)} (${cacheCount} files)</p>` +
    `<p class="note">Settings &amp; local data: ${fmt(localBytes)}</p>` + estimate +
    `<p class="note">Chats and media are stored on the server, not counted here.</p>`;
  document.getElementById('sClearCache').onclick = async () => {
    try {
      for (const name of await caches.keys()) await caches.delete(name);
      setMsg('Cache cleared. Reopen the app to load the newest version.');
    } catch (e) { setMsg(e.message); }
  };
};
SECTIONS.networkUsage = () => {
  title('Network usage');
  let bytes = 0, count = 0;
  try {
    for (const e of performance.getEntriesByType('resource')) {
      bytes += e.transferSize || e.encodedBodySize || 0; count++;
    }
  } catch {}
  const conn = navigator.connection || {};
  panel(
    `<p class="note">This session downloaded about <b>${(bytes / 1048576).toFixed(2)} MB</b> (${count} files).</p>` +
    `<p class="note">Connection: ${esc(conn.effectiveType || 'unknown')}${conn.saveData ? ' · Data saver on' : ''}</p>` +
    note('Calls use your internet directly (peer to peer). A voice call uses much less data than video. ' +
      'Exact per-chat counting needs the phone app — coming soon.'));
};
SECTIONS.autoDownload = () => {
  title('Media auto-download');
  panel(choice('autoDownload', 'Download photos automatically',
    [['wifi', 'Wi-Fi only'], ['mobile', 'Wi-Fi + mobile'], ['never', 'Never']]) +
    note('When off for your connection, photos show a Tap to load button instead.'));
};
SECTIONS.uploadQuality = () => {
  title('Upload quality');
  panel(choice('uploadQuality', 'Photo upload quality',
    [['standard', 'Standard (smaller)'], ['high', 'High (bigger)']]) +
    note('Standard compresses photos before sending, saving data. High keeps more detail.'));
};
SECTIONS.proxy = () => {
  title('Proxy settings');
  panel(note('Proxy settings let IR Call connect through another server when your network blocks it. ' +
    'A web page cannot change your phone proxy — this needs the installed app and a proxy server. ' +
    '<b>Coming soon.</b> IR Call works on normal Wi-Fi and mobile data now.'));
};
SECTIONS.accessibility = () => {
  title('Accessibility');
  panel(
    choice('fontSize', 'Font size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]) +
    `<label>Display size <span id="scaleVal">${S.fontScale}%</span>
      <input id="sScale" type="range" min="85" max="130" step="5" value="${S.fontScale}" style="width:100%"></label>` +
    toggle('reduceAnimation', 'Reduce animation', 'Less movement in the app') +
    toggle('highContrast', 'High contrast', 'Stronger colours and borders') +
    note('Your phone accessibility settings (screen reader, system font) also work with IR Call.'));
  document.getElementById('sScale').oninput = e => {
    S.fontScale = Number(e.target.value);
    document.getElementById('scaleVal').textContent = S.fontScale + '%';
    persist(); applyAll();
  };
};
SECTIONS.help = () => {
  title('Help');
  body().innerHTML = `<div class="settings-list">
   ${row('<span class="ir-ic" data-ic="help"></span>', 'Help Center', 'Answers to common questions', "irOpenSub('helpCenter')")}
   ${row('<span class="ir-ic" data-ic="mail"></span>', 'Contact us', 'Winvo.info@gmail.com', "irOpenSub('contact')")}
   ${row('📜', 'Terms and Privacy Policy', '', "irOpenSub('terms')")}
   ${row('<span class="ir-ic" data-ic="info"></span>', 'App info', 'Version ' + APP_VERSION, "irOpenSub('appInfo')")}
  </div>`;
};
SECTIONS.helpCenter = () => {
  title('Help Center');
  panel(`
   <h3>How do I log in?</h3><p class="note">Phone number + password, email code, or Google. No SMS codes, free.</p>
   <h3>How do I call?</h3><p class="note">Contacts → add friend → Chats → phone or video icon. In a call, tap Add to bring more people in. Allow microphone/camera when asked.</p>
   <h3>Call has no sound?</h3><p class="note">Tap anywhere in the app once (browsers need a tap before sound), check the phone is not on silent, and turn on Settings → Notifications → Call notifications.</p>
   <h3>Group admin?</h3><p class="note">Tap the group name in a group chat to see members, who created it, and admins.</p>
   <h3>Forgot password?</h3><p class="note">Log in with email code or Google if you added them, or contact us.</p>
   <h3>Is it free?</h3><p class="note">Yes. Calls use your internet data.</p>`);
};
SECTIONS.contact = () => {
  title('Contact us');
  panel(note('Email us and we will reply: <b>Winvo.info@gmail.com</b>') +
    '<a class="primary wide" style="display:block;text-align:center;text-decoration:none" ' +
    'href="mailto:Winvo.info@gmail.com?subject=IR%20Call%20help">Write email</a>');
};
SECTIONS.terms = () => {
  title('Terms and Privacy Policy');
  panel(note('Read how IR Call works and how your data is used.') +
    '<p><a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a></p>' +
    '<p><a href="terms.html" target="_blank" rel="noopener">Terms of Service</a></p>');
};
SECTIONS.appInfo = () => {
  title('App info');
  panel(`<h3>IR Call</h3>
   <p class="note">Version ${APP_VERSION}</p>
   <p class="note">Chat, voice and video calls with friends. Free, no SMS codes.</p>
   <p class="note">Updates arrive automatically when you reopen the app — no reinstall needed.</p>`);
};
SECTIONS.invite = () => {
  title('Invite a friend');
  const link = location.origin + location.pathname;
  panel(note('Send this link to a friend. They log in free and search your username ' +
      '<b>@' + esc(me.username || '') + '</b>.') +
    `<label>Invite link<input id="sInviteLink" value="${esc(link)}" readonly></label>` +
    '<button id="sInviteShare" class="primary wide" type="button">Share invite</button>' +
    '<button id="sInviteCopy" class="ghost wide" type="button">Copy link</button>');
  document.getElementById('sInviteShare').onclick = async () => {
    const text = 'Chat and call me free on IR Call: ' + link + ' — my username is @' + (me.username || '');
    if (navigator.share) { try { await navigator.share({ title: 'IR Call', text, url: link }); } catch {} }
    else setMsg('Sharing is not available here — copy the link instead.');
  };
  document.getElementById('sInviteCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(link); setMsg('Link copied.'); }
    catch { document.getElementById('sInviteLink').select(); setMsg('Copy the link above.'); }
  };
};
SECTIONS.accountsCenter = () => {
  title('Accounts Center');
  const phone = phoneOfEmail(me.email) || me.phone || '';
  const email = isPhoneEmail(me.email) ? '' : me.email;
  panel(
    `<p class="note"><b>Username:</b> @${esc(me.username || '')}</p>` +
    `<p class="note"><b>Phone login:</b> ${phone ? esc(phone) + ' + password' : 'Not added'}</p>` +
    `<p class="note"><b>Email login:</b> ${email ? esc(email) : 'Not added'}</p>` +
    `<p class="note"><b>Google login:</b> ${email && /gmail\.com$/i.test(email) ? 'Use Continue with Google with this email' : 'Available on the login screen'}</p>` +
    note('All logins open the same IR Call account when they use the same email. ' +
      'Add an email in Account → Email address so you can also log in with a code.') +
    '<button class="primary wide" type="button" onclick="irOpenSub(\'email\')">Manage email</button>');
};
SECTIONS.business = () => {
  title('Business');
  body().innerHTML = `<div class="settings-list">
   ${row('<span class="ir-ic" data-ic="business"></span>', 'Business profile', esc(S.business.name || 'Not set up'), "irOpenSub('businessProfile')")}
   ${row('🛍️', 'Catalog', S.catalog.length + ' items', "irOpenSub('catalog')")}
   ${row('🧰', 'Business tools', 'Greeting, away message, labels', "irOpenSub('businessTools')")}
   ${row('<span class="ir-ic" data-ic="broadcast"></span>', 'Ads', 'Coming soon', "irOpenSub('businessAds')")}
   ${row('💳', 'Payments', 'Coming soon', "irOpenSub('businessPayments')")}
  </div>`;
};
SECTIONS.businessProfile = () => {
  title('Business profile');
  const b = S.business;
  panel(`
   <label>Business name<input id="bName" value="${esc(b.name)}" placeholder="Your shop name"></label>
   <label>Category<input id="bCategory" value="${esc(b.category)}" placeholder="Shop, restaurant, service…"></label>
   <label>Description<input id="bDesc" value="${esc(b.description)}" placeholder="What you sell or do"></label>
   <label>Opening hours<input id="bHours" value="${esc(b.hours)}" placeholder="Sat–Thu 9am–9pm"></label>
   <button id="bSave" class="primary wide" type="button">Save business profile</button>` +
   note('Saved to your account settings. Friends can ask you about your business in chat.'));
  document.getElementById('bSave').onclick = () => {
    S.business = {
      name: document.getElementById('bName').value.trim(),
      category: document.getElementById('bCategory').value.trim(),
      description: document.getElementById('bDesc').value.trim(),
      hours: document.getElementById('bHours').value.trim()
    };
    persist(); setMsg('Business profile saved.');
  };
};
SECTIONS.catalog = () => {
  title('Catalog');
  panel(
    (S.catalog.length ? S.catalog.map((item, i) => `
     <div class="item"><span class="grow"><span class="name">${esc(item.name)}</span>
      <span class="preview" style="display:block">${esc(item.price || '')} ${esc(item.desc || '')}</span></span>
      <span class="actions">
       <button class="small ghost" type="button" onclick="irCatalogSend(${i})">Send in chat</button>
       <button class="small ghost" type="button" onclick="irCatalogDelete(${i})">Delete</button>
      </span></div>`).join('') : note('No items yet. Add your first product below.')) +
    `<label>Item name<input id="cName" placeholder="Product name"></label>
     <label>Price<input id="cPrice" placeholder="৳500"></label>
     <label>Description<input id="cDesc" placeholder="Short description"></label>
     <button id="cAdd" class="primary wide" type="button">Add item</button>`);
  document.getElementById('cAdd').onclick = () => {
    const name = document.getElementById('cName').value.trim();
    if (!name) return setMsg('Write the item name.');
    S.catalog = [...S.catalog, {
      name, price: document.getElementById('cPrice').value.trim(),
      desc: document.getElementById('cDesc').value.trim()
    }];
    persist(); render('catalog', false); setMsg('Item added.');
  };
};
window.irCatalogDelete = i => {
  S.catalog = S.catalog.filter((_, x) => x !== i);
  persist(); render('catalog', false);
};
window.irCatalogSend = async i => {
  const item = S.catalog[i];
  if (!item) return;
  if (typeof currentChat === 'undefined' || !currentChat)
    return setMsg('Open a chat first, then send the item from here.');
  try {
    await sendMessage('text', '🛍️ ' + item.name +
      (item.price ? ' — ' + item.price : '') + (item.desc ? '\n' + item.desc : ''));
    setMsg('Sent to the open chat.');
  } catch (e) { setMsg(e.message); }
};
SECTIONS.businessTools = () => {
  title('Business tools');
  panel(
    `<label>Greeting message<input id="bGreeting" value="${esc(S.business.greeting || '')}"
       placeholder="Hello! Thanks for messaging us."></label>
     <label>Away message<input id="bAway" value="${esc(S.business.away || '')}"
       placeholder="We are closed now, we reply soon."></label>
     <button id="bToolsSave" class="primary wide" type="button">Save</button>
     <button id="bGreetingSend" class="ghost wide" type="button">Send greeting in open chat</button>` +
    note('Labels and automatic replies need a server worker — coming soon. ' +
      'Greeting/away texts save now and you can send them with one tap.'));
  document.getElementById('bToolsSave').onclick = () => {
    S.business.greeting = document.getElementById('bGreeting').value.trim();
    S.business.away = document.getElementById('bAway').value.trim();
    persist(); setMsg('Saved.');
  };
  document.getElementById('bGreetingSend').onclick = async () => {
    if (typeof currentChat === 'undefined' || !currentChat)
      return setMsg('Open a chat first.');
    const text = document.getElementById('bGreeting').value.trim();
    if (!text) return setMsg('Write a greeting first.');
    try { await sendMessage('text', text); setMsg('Greeting sent.'); }
    catch (e) { setMsg(e.message); }
  };
};
SECTIONS.businessAds = () => {
  title('Ads');
  panel(note('Advertising your business inside IR Call is <b>coming soon</b>. ' +
    'No money is taken now. You can share your catalog items in chats and groups free.'));
};
SECTIONS.businessPayments = () => {
  title('Payments');
  panel(note('Taking payments inside IR Call is <b>coming soon</b>. ' +
    'No payment is set up and no money moves through IR Call now. ' +
    'Agree payment with your customer outside the app until this launches.'));
};

// ------------------------------------------------------------ behaviour hooks
function otherSettings(u) { return (u && u.settings) || {}; }
window.irPresenceText = u => {
  const os = otherSettings(u);
  if (os.lastSeen === 'nobody') return '';
  if (S.lastSeen === 'nobody') return '';
  return isOnline(u) ? 'online'
    : (u.last_seen ? 'last seen ' + fmtTime(u.last_seen) : 'offline');
};
window.irPrivacyVisible = (author, key) => {
  if (!author || author.id === me.id) return true;
  const v = otherSettings(author)[key];
  return v !== 'nobody';
};
window.irStatusVisible = author => {
  if (!author || author.id === me.id) return true;
  const v = otherSettings(author).statusPrivacy;
  if (v === 'nobody') return false;
  return true; // friends-only is already enforced by server RLS
};
window.irLinkPreview = text => {
  if (!S.linkPreviews || !text) return '';
  const m = String(text).match(/https?:\/\/([^\s/]+)/i);
  if (!m) return '';
  return `<span class="link-preview"><span class="ir-ic" data-ic="link"></span> ${esc(m[1])}</span>`;
};
// read receipts: server read_at (settings-full.sql) + broadcast fallback
const readIds = new Set(JSON.parse(localStorage.getItem('ir_read_ids') || '[]'));
window.irWasRead = id => readIds.has(id);
window.irMarkRead = async messages => {
  if (!S.readReceipts || typeof currentChat === 'undefined' || !currentChat) return;
  const unread = (messages || []).filter(m => m.sender_id !== me.id && !m.read_at);
  if (!unread.length) return;
  try {
    await sb.from('messages').update({ read_at: new Date().toISOString() })
      .in('id', unread.map(m => m.id));
  } catch {}
  try {
    const ch = sb.channel('typing-' + currentChat.id);
    ch.httpSend('read', { from: me.id, ids: unread.map(m => m.id) }).catch(() => {});
  } catch {}
};
setInterval(() => {
  // listen for read broadcasts on open chat via typing channel topic reuse
  if (typeof currentChat === 'undefined' || !currentChat || window.__irReadConv === currentChat.id) return;
  window.__irReadConv = currentChat.id;
  sb.channel('read-' + currentChat.id, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'read' }, ({ payload }) => {
      (payload.ids || []).forEach(id => readIds.add(id));
      localStorage.setItem('ir_read_ids', JSON.stringify([...readIds].slice(-500)));
      if (typeof loadMessages === 'function') loadMessages();
    }).subscribe();
}, 3000);
// enter-is-send
document.addEventListener('keydown', e => {
  if (e.target && e.target.id === 'messageText' && e.key === 'Enter' && !S.enterIsSend) {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  }
}, true);
// photo compression by upload quality
window.irCompressImage = file => new Promise(resolve => {
  if (!file || !file.type.startsWith('image/') || file.type === 'image/gif') return resolve(file);
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    try {
      const max = S.uploadQuality === 'high' ? 1920 : 1280;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(b => { URL.revokeObjectURL(url); resolve(b || file); },
        'image/jpeg', S.uploadQuality === 'high' ? 0.9 : 0.72);
    } catch { URL.revokeObjectURL(url); resolve(file); }
  };
  img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
  img.src = url;
});
// media auto-download / save button in messages
function autoDownloadAllowed() {
  if (S.autoDownload === 'mobile') return true;
  if (S.autoDownload === 'never') return false;
  const conn = navigator.connection || {};
  if (conn.saveData) return false;
  return !conn.type || conn.type === 'wifi' || conn.type === 'ethernet';
}
const msgObserver = new MutationObserver(() => {
  document.querySelectorAll('#messages .msg img:not([data-ir])').forEach(img => {
    img.dataset.ir = '1';
    if (!autoDownloadAllowed()) {
      const src = img.src; img.removeAttribute('src');
      img.alt = 'Photo — tap to load';
      img.style.cssText = 'min-width:160px;min-height:100px;background:#e5e7eb;cursor:pointer';
      img.onclick = () => { img.src = src; img.onclick = null; };
    }
    if (S.mediaVisibility) {
      const a = document.createElement('a');
      a.innerHTML = '<span class="ir-ic" data-ic="download"></span> Save photo';
      a.href = img.src; a.download = 'ir-call-photo.jpg'; a.target = '_blank';
      a.className = 'media-save';
      img.after(a);
    }
  });
});
const messagesEl = document.getElementById('messages');
if (messagesEl) msgObserver.observe(messagesEl, { childList: true, subtree: true });
// live location button in attach row
(function addLiveBtn() {
  const rowEl = document.getElementById('attachRow');
  if (!rowEl || document.getElementById('liveLocationBtn')) return;
  const b = document.createElement('button');
  b.id = 'liveLocationBtn'; b.className = 'ghost small'; b.type = 'button';
  b.textContent = 'Live location';
  b.onclick = () => { openSettings(); render('liveLocation', true); };
  rowEl.appendChild(b);
})();
// Notification sounds fire from app.js realtime via irNotifySound.
// ------------------------------------------------------------ PIN lock
function lockOverlay(onUnlock) {
  if (document.getElementById('pinLock')) return;
  const el = document.createElement('div');
  el.id = 'pinLock';
  el.innerHTML = `<div class="pin-card">
    <div class="logo">IR</div><h2>IR Call locked</h2>
    <p class="muted">Write your 6-digit PIN</p>
    <input id="pinInput" inputmode="numeric" maxlength="6" type="password" placeholder="••••••">
    <button id="pinUnlock" class="primary wide" type="button">Unlock</button>
    <p id="pinMsg" class="error"></p>
    <button id="pinLogout" class="linkbtn" type="button">Forgot PIN? Log out</button></div>`;
  document.body.appendChild(el);
  const tryUnlock = async () => {
    const pin = document.getElementById('pinInput').value;
    const hash = await sha256(pin);
    if (hash === S.appLockHash || hash === S.twoStepHash) {
      sessionStorage.setItem('ir_unlocked', '1');
      el.remove(); if (onUnlock) onUnlock();
    } else document.getElementById('pinMsg').textContent = 'Wrong PIN.';
  };
  document.getElementById('pinUnlock').onclick = tryUnlock;
  document.getElementById('pinInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') tryUnlock();
  });
  document.getElementById('pinLogout').onclick = async () => {
    await sb.auth.signOut(); location.reload();
  };
  document.getElementById('pinInput').focus();
}
function maybeLock() {
  if ((S.appLockHash || S.twoStepHash) && !sessionStorage.getItem('ir_unlocked') &&
      typeof me !== 'undefined' && me) lockOverlay();
}
// locked chats: wrap openChat
const origOpenChat = window.openChat;
if (typeof origOpenChat === 'function') {
  window.openChat = (id, opts) => {
    if (S.lockedChats.includes(id) && !sessionStorage.getItem('ir_unlocked') &&
        (S.appLockHash || S.twoStepHash)) {
      lockOverlay(() => origOpenChat(id, opts));
      return;
    }
    return origOpenChat(id, opts);
  };
}

// ---- v17 sections ----
SECTIONS.subscriptions = () => {
  title('Subscriptions');
  panel(note('<span class="ir-ic" data-ic="star"></span> IR Call is <b>free</b> right now — chat, calls, groups, status and live. ' +
    'A premium plan may come later. Nothing to pay, no card needed.'));
};
SECTIONS.linkedDevices = () => {
  title('Linked devices');
  const ua = navigator.userAgent;
  const device = /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android phone' : 'This browser';
  panel(`<div class="item"><span class="sicon"><span class="ir-ic" data-ic="devices"></span></span>
    <span class="grow"><b>${esc(device)} — this device</b>
    <small style="display:block;color:#6b7280">Active now · ${esc(me.email || '')}</small></span></div>` +
    note('IR Call works in the browser and the Android app with the same account. ' +
      'Log in with your phone number + password, email code, or Google on another device to use it there too. ' +
      'Chats are on the server, so they appear on every device. ' +
      'To sign out everywhere, change your password in Account → Change password.'));
};
SECTIONS.lists = () => {
  title('Lists');
  const lists = window.irChatLists ? irChatLists() : [];
  const chats = (typeof conversations !== 'undefined' ? conversations : []);
  panel(lists.map(l => `<div class="toggle-row"><span class="grow"><b>${esc(l.name)}</b>
      <small>${(l.chatIds || []).length} chats</small></span>
      <button class="small ghost" type="button" onclick="irDeleteList('${l.id}')">Delete</button></div>`).join('')
    + `<label>New list name<input id="listName" placeholder="Family, Work…"></label>
       <h3>Add chats</h3>
       ${chats.map(c => `<label class="check-row"><input type="checkbox" class="list-chat" value="${c.id}"> ${esc(c.type === 'group' ? (c.name || 'Group') : nameOf((c.memberProfiles || []).find(u => u.id !== me.id) || {}))}</label>`).join('') || '<p class="empty">No chats yet.</p>'}
       <button id="listCreate" class="primary wide" type="button">Create list</button>`
    + note('Lists appear as filter chips at the top of Chats.'));
  document.getElementById('listCreate').onclick = () => {
    const name = document.getElementById('listName').value.trim();
    if (!name) return setMsg('Write a list name.');
    const chatIds = [...document.querySelectorAll('.list-chat:checked')].map(x => x.value);
    const all = window.irChatLists();
    all.push({ id: 'list-' + Date.now(), name, chatIds });
    window.irSaveChatLists(all);
    if (window.irRenderListChips) irRenderListChips();
    render('lists', false);
  };
};
window.irDeleteList = id => {
  window.irSaveChatLists(window.irChatLists().filter(l => l.id !== id));
  if (window.irRenderListChips) irRenderListChips();
  render('lists', false);
};
SECTIONS.appearance = () => {
  title('Appearance');
  body().innerHTML = `<div class="settings-list">
   ${row('<span class="ir-ic" data-ic="chat"></span>', 'Chat theme', S.wallpaper, "irOpenSub('wallpaper')")}
   ${row('🌙', 'App theme', S.theme === 'dark' ? 'Dark' : 'Light', "irOpenSub('theme')")}
   ${row('<span class="ir-ic" data-ic="appearance"></span>', 'App icon', S.appIcon || 'green', "irOpenSub('appIcon')")}
  </div>`;
};
SECTIONS.appIcon = () => {
  title('App icon');
  panel(choice('appIcon', 'App icon colour (home-screen icon changes after reinstall)',
    [['green', 'Green'], ['teal', 'Teal'], ['purple', 'Purple'], ['orange', 'Orange']]) +
    note('The colour is saved now. Browsers do not let a website change the home-screen icon by itself — remove and re-add IR Call to the home screen after an icon update.'));
};
SECTIONS.broadcasts = () => {
  title('Broadcasts');
  const fr = (typeof friends !== 'undefined' ? friends : []);
  panel(note('Send one message to many friends. Each friend gets it as a normal private message — they do not see each other.')
    + fr.map(f => `<label class="check-row"><input type="checkbox" class="bc-friend" value="${f.id}"> ${esc(nameOf(f))}</label>`).join('')
    + `<label>Message<input id="bcText" placeholder="Write broadcast message"></label>
       <button id="bcSend" class="primary wide" type="button">Send broadcast</button>`);
  document.getElementById('bcSend').onclick = async () => {
    const ids = [...document.querySelectorAll('.bc-friend:checked')].map(x => x.value);
    const text = document.getElementById('bcText').value.trim();
    if (!ids.length || !text) return setMsg('Pick friends and write a message.');
    let ok = 0;
    for (const id of ids) {
      const { data, error } = await sb.rpc('create_direct_conversation', { other_id: id });
      if (error) continue;
      const ins = await sb.from('messages').insert({
        conversation_id: data, sender_id: me.id, kind: 'text', body: text
      });
      if (!ins.error) ok++;
    }
    setMsg('Broadcast sent to ' + ok + ' friend' + (ok === 1 ? '' : 's') + '.');
    refresh();
  };
};
function myEvents() {
  try { return JSON.parse(localStorage.getItem('ir_events') || '[]'); } catch { return []; }
}
SECTIONS.events = () => {
  title('Events');
  const events = myEvents();
  const chats = (typeof conversations !== 'undefined' ? conversations : []);
  panel(events.map((e, i) => `<div class="toggle-row"><span class="grow"><b><span class="ir-ic" data-ic="event"></span> ${esc(e.title)}</b>
      <small>${esc(e.when)} ${esc(e.where || '')}</small></span>
      <button class="small ghost" type="button" onclick="irDeleteEvent(${i})">Delete</button></div>`).join('')
    + `<label>Event title<input id="evTitle" placeholder="Birthday, meeting…"></label>
       <label>Date and time<input id="evWhen" type="datetime-local"></label>
       <label>Place<input id="evWhere" placeholder="Place (optional)"></label>
       <label>Send to chat<select id="evChat">
         <option value="">Just save it</option>
         ${chats.map(c => `<option value="${c.id}">${esc(c.type === 'group' ? (c.name || 'Group') : nameOf((c.memberProfiles || []).find(u => u.id !== me.id) || {}))}</option>`).join('')}
       </select></label>
       <button id="evCreate" class="primary wide" type="button">Create event</button>`);
  document.getElementById('evCreate').onclick = async () => {
    const titleText = document.getElementById('evTitle').value.trim();
    const when = document.getElementById('evWhen').value;
    if (!titleText || !when) return setMsg('Write a title and pick date/time.');
    const ev = { title: titleText, when: new Date(when).toLocaleString(),
      where: document.getElementById('evWhere').value.trim() };
    const all = myEvents(); all.unshift(ev);
    localStorage.setItem('ir_events', JSON.stringify(all));
    const chatId = document.getElementById('evChat').value;
    if (chatId) {
      await sb.from('messages').insert({ conversation_id: chatId, sender_id: me.id,
        kind: 'text', body: `<span class="ir-ic" data-ic="event"></span> Event: ${ev.title}\n<span class="ir-ic" data-ic="clock"></span> ${ev.when}${ev.where ? '\n<span class="ir-ic" data-ic="location"></span> ' + ev.where : ''}` });
      refresh();
    }
    render('events', false);
  };
};
window.irDeleteEvent = i => {
  const all = myEvents(); all.splice(i, 1);
  localStorage.setItem('ir_events', JSON.stringify(all));
  render('events', false);
};
SECTIONS.parental = () => {
  title('Parental controls');
  const p = S.parental || {};
  panel(note('Family safety on this phone. A parent sets a PIN; random chat and live can be blocked. ' +
      'This protects this device only — it cannot control other phones or apps.')
    + `<div class="toggle-row"><span class="grow"><b>Parental controls</b><small>${p.enabled ? 'On' : 'Off'}</small></span>
       <button class="small ${p.enabled ? 'primary' : 'ghost'}" type="button" id="parToggle">${p.enabled ? 'On' : 'Off'}</button></div>
       <div class="toggle-row"><span class="grow"><b>Block random chat (18+)</b></span>
       <button class="small ${p.blockRandom ? 'primary' : 'ghost'}" type="button" id="parRandom">${p.blockRandom ? 'Blocked' : 'Allowed'}</button></div>
       <div class="toggle-row"><span class="grow"><b>Block going live</b></span>
       <button class="small ${p.blockLive ? 'primary' : 'ghost'}" type="button" id="parLive">${p.blockLive ? 'Blocked' : 'Allowed'}</button></div>
       <label>Parent PIN (4 digits)<input id="parPin" inputmode="numeric" maxlength="4" placeholder="Set PIN"></label>
       <button id="parSave" class="primary wide" type="button">Save</button>`);
  const upd = patch => { S.parental = { ...(S.parental || {}), ...patch }; persist(); render('parental', false); };
  const guard = async fn => {
    if (p.pinHash) {
      const pin = prompt('Enter parent PIN');
      if (!pin || await sha256(pin) !== p.pinHash) { setMsg('Wrong PIN.'); return; }
    }
    fn();
  };
  document.getElementById('parToggle').onclick = () => guard(() => upd({ enabled: !p.enabled }));
  document.getElementById('parRandom').onclick = () => guard(() => upd({ blockRandom: !p.blockRandom }));
  document.getElementById('parLive').onclick = () => guard(() => upd({ blockLive: !p.blockLive }));
  document.getElementById('parSave').onclick = async () => {
    const pin = document.getElementById('parPin').value.trim();
    if (!pin) return setMsg('Type a 4-digit PIN first.');
    if (!/^\d{4}$/.test(pin)) return setMsg('PIN must be 4 digits.');
    if (p.pinHash) {
      const old = prompt('Enter current parent PIN');
      if (!old || await sha256(old) !== p.pinHash) return setMsg('Wrong PIN.');
    }
    upd({ pinHash: await sha256(pin) });
    setMsg('PIN saved.');
  };
};
SECTIONS.appLanguage = () => {
  title('App language');
  panel(choice('appLanguage', 'Language', [['en', 'English'], ['bn', 'বাংলা (Bengali)'], ['it', 'Italiano']]) +
    note('Tabs and main labels change now. Chat messages stay in the language they were written.'));
  const orig = window.irChoice;
  document.querySelectorAll('[data-choice]').forEach(() => {});
};
const _irChoice = window.irChoice;
window.irChoice = (key, v) => {
  _irChoice(key, v);
  if (key === 'appLanguage' && window.irApplyLanguage) irApplyLanguage(v);
};
SECTIONS.appUpdates = async () => {
  title('App updates');
  panel(note('IR Call version <b>' + APP_VERSION + '</b>') +
    '<button id="updCheck" class="primary wide" type="button">Check for updates</button>' +
    note('IR Call updates itself when you close and reopen it. No download needed.'));
  document.getElementById('updCheck').onclick = async () => {
    setMsg('Checking…');
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
      const res = await fetch('sw.js?check=' + Date.now(), { cache: 'no-store' });
      const text = await res.text();
      const m = text.match(/ir-call-v(\d+)/);
      setMsg(m ? 'Latest version on server: v' + m[1] + '. Close and reopen IR Call to get it.'
               : 'You are up to date.');
    } catch { setMsg('Could not check. Check internet and try again.'); }
  };
};

// ------------------------------------------------------------ init
applyAll();
const initPoll = setInterval(() => {
  if (typeof me !== 'undefined' && me) {
    clearInterval(initPoll);
    loadRemote();
    if (S.securityNotif && !sessionStorage.getItem('ir_login_notified')) {
      sessionStorage.setItem('ir_login_notified', '1');
      notify('IR Call security', 'You logged in on this device');
    }
  }
}, 800);
window.__irSettingsSections = Object.keys(SECTIONS);
})();
