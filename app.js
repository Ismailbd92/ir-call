// IR Call — Supabase static site.
// Auth (all free, no SMS): 1) phone number + password, 2) email code/link,
// 3) Google one-tap. Phone login uses a synthetic internal email
// (<digits>@users.ircall.app) with Supabase email+password auth, so no SMS
// is sent and no real email is needed. This needs "Confirm email" OFF in
// Supabase Auth settings, otherwise phone sign-up cannot log in.
// Data: Postgres tables + RLS (see ../supabase/schema.sql).
// Calls: WebRTC, signaling over Supabase Realtime private broadcast (calls.js).
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const sb = window.supabase.createClient(
  window.IRVOICE_CONFIG.supabaseUrl,
  window.IRVOICE_CONFIG.supabasePublishableKey,
  { auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      // v51: the default Web-Locks lock can hang forever in some phone
      // WebViews / restored tabs, so getSession and sign-in never
      // return and the app "won't open". A no-op lock removes that hang.
      lock: async (_name, _acquireTimeout, fn) => fn()
  } }
);
window.__irBoot = true;

let me = null;            // my profile row (+ email from auth)
let friends = [];         // accepted friends' profiles
let conversations = [];   // my conversations with memberProfiles + lastMessage
let channels = [];
let currentChat = null;   // open conversation
let currentChannel = null;// open channel (posts shown in the chat pane)
let entered = false;

// Never hang forever on a slow/stuck network call while entering the
// app: after `ms`, reject so the user sees a message and can retry
// instead of staring at the login screen ("app won't open").
function withTimeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(message)), ms))
  ]);
}

function showError(e) { $('error').textContent = (e && e.message) || String(e); }
function nameOf(u) { return u ? (u.display_name || u.username || 'User') : 'User'; }
function isOnline(u) {
  return u && u.last_seen && (Date.now() - new Date(u.last_seen).getTime() < 120000);
}

// Tick logic (Ismail 2026-12-31): recipient offline = one tick ✓ grey;
// recipient online / delivered = two ticks ✓✓ grey; seen = ✓✓ GREEN.
// Read-receipts privacy off = never green.
function tickHtml(conv, m) {
  if (!m || !me || m.sender_id !== me.id) return '';
  const seen = (m.read_at || (window.irWasRead && window.irWasRead(m.id))) &&
    (!window.IRSettings || window.IRSettings.get('readReceipts'));
  if (seen) return '<span class="ticks ticks-read" title="Seen">✓✓</span>';
  const others = ((conv && conv.memberProfiles) || []).filter(u => u.id !== me.id);
  const online = others.some(u => isOnline(u));
  return online ? '<span class="ticks" title="Delivered">✓✓</span>'
                : '<span class="ticks" title="Sent">✓</span>';
}
window.irTickHtml = tickHtml;
window.__ir={get me(){return me},get friends(){return friends},get conversations(){return conversations},get currentChat(){return currentChat},get sb(){return sb},esc,nameOf,isOnline,avatarHtml,fmtTime,previewOf,chatName:typeof chatName!=='undefined'?chatName:null,refresh:()=>refresh(),openChat:id=>openChat(id),loadMessages:()=>loadMessages(),signedUrl:(p,s)=>signedUrl(p,s)};
const AVATAR_COLORS = ['#0b7a6e','#128c7e','#25a244','#6a7ba2','#8e6cc8','#c86a5e','#4a90d9','#b07d2b','#5b8c5a','#946b9e'];
function avatarHtml(name, online, photo) {
  const n = String(name || '?').trim() || '?';
  let h = 0; for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const inner = photo ? `<img src="${esc(photo)}" alt="" onerror="this.parentNode.textContent='${esc(n[0].toUpperCase())}'">` : esc(n[0]);
  return `<div class="avatar" style="background:${AVATAR_COLORS[h % AVATAR_COLORS.length]}">${inner}` +
    (online !== undefined ? `<span class="presence ${online ? 'on' : ''}"></span>` : '') + '</div>';
}
function groupPhoto(c) {
  return (c && c.avatar_url) ||
    (c ? localStorage.getItem('ir_group_photo_' + c.id) || '' : '');
}
function chatPhoto(c) {
  const other0 = c && c.type !== 'group'
    ? (c.memberProfiles || []).find(u => me && u.id !== me.id) : null;
  if (other0 && window.irPrivacyVisible && !irPrivacyVisible(other0, 'photoPrivacy')) return '';
  if (!c) return '';
  if (c.type === 'group') return groupPhoto(c);
  const o = (c.memberProfiles || []).find(u => u.id !== me.id);
  return (o && o.avatar_url) || '';
}
function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function previewOf(m) {
  if (!m) return '';
  if (m.deleted) return '🚫 This message was deleted';
  const body = String(m.body || '').replace(/^↩ [^\n]*\n---\n/, '');
  if (body.startsWith('CALLLOG|')) { try { const c = JSON.parse(body.slice(8)); return (c.video ? '📹 Video call' : '📞 Voice call') + (c.missed ? ' · No answer' : ''); } catch {} }
  if (body.includes('POLL|')) { try { return '📊 ' + JSON.parse(body.slice(body.indexOf('POLL|') + 5)).q; } catch { return '📊 Poll'; } }
  if (body.includes('EVENT|')) { try { return '📅 ' + JSON.parse(body.slice(body.indexOf('EVENT|') + 6)).name; } catch { return '📅 Event'; } }
  if (body.includes('CONTACT|')) return '👤 Contact';
  if (body.includes('GIF|')) return 'GIF ' + body.slice(body.indexOf('GIF|') + 4);
  if (body.includes('DOC|')) return '📄 ' + (body.split('|')[1] || 'Document');
  if (body.includes('1|') && (m.kind === 'image' || m.kind === 'video' || m.kind === 'voice')) return '👁 View once';
  if (m.kind === 'image') return '📷 Photo';
  if (m.kind === 'video') return '🎥 Video';
  if (m.kind === 'voice') return '🎤 Voice message';
  if (m.kind === 'document' || m.kind === 'file') return '📄 Document';
  if (m.kind === 'call') return '📞 ' + (body || 'Call');
  if (m.kind === 'sticker') return body || 'Sticker';
  if (m.kind === 'location') return '📍 Location';
  // Never leak encoded icon HTML into previews.
  return body.replace(/<span class="ir-ic"[^>]*><\/span>/g, '').replace(/<[^>]+>/g, '');
}

// ------------------------------------------------------------- navigation
const VIEWS = ['Chats', 'Updates', 'Communities', 'Contacts', 'Calls', 'Profile'];
let currentTab = 'Chats';
// History-based navigation so the Android hardware back button (WebView
// canGoBack/goBack) and browser back move inside the app instead of
// exiting: chat -> previous tab, other tab -> Chats.
function pushNav(state) {
  const cur = history.state;
  if (cur && cur.view === state.view && !!cur.chat === !!state.chat &&
      cur.chatId === state.chatId && cur.channelId === state.channelId) return;
  history.pushState(state, '');
}
history.replaceState({ view: 'Chats', chat: false }, '');
// Explicit display control, not only the hidden attribute: a stale cached
// stylesheet (#viewChat{display:flex} without a [hidden] rule) once left the
// chat pane covering Home with the default "Chat / ?" header, and Back could
// never hide it. Inline display wins over any cached CSS.
function setShown(el, shown, display) {
  el.hidden = !shown;
  el.style.display = shown ? (display || '') : 'none';
}
function closeChatPane() {
  document.body.classList.remove('chat-open');
  // Messages seen while the chat was open must not become unread on exit.
  if (currentChat) {
    localStorage.setItem('ir_seen_' + currentChat.id, String(Date.now()));
    currentChat.unread = 0;
  }
  currentChat = null;
  currentChannel = null;
  setShown($('viewChat'), false);
  setShown($('stickers'), false);
  setShown($('attachRow'), false);
}
function showTab(name, opts) {
  currentTab = name;
  closeChatPane();
  for (const v of VIEWS) $('view' + v).hidden = v !== name;
  document.querySelectorAll('#tabbar .tab').forEach(t =>
    t.classList.toggle('active', t.dataset.tab === name));
  setShown($('fabNew'), name === 'Chats', 'flex');
  const t = $('appTitle');
  if (t) { t.textContent = name === 'Chats' ? 'IR Call' : name === 'Contacts' ? 'Select contact' : name; t.classList.toggle('wa-title', name !== 'Chats'); }
  setShown($('headerCamera'), name === 'Chats', 'flex');
  setShown($('headerAvatar'), name === 'Chats', 'flex');
  setShown($('headerSearch'), name !== 'Chats', 'flex');
  setShown($('appBack'), name === 'Contacts', 'flex');
  const sub = $('appSub');
  if (sub) { sub.hidden = name !== 'Contacts';
    sub.textContent = friends.length + ' contact' + (friends.length === 1 ? '' : 's'); }
  if (name === 'Contacts' && window.renderContactGroups) renderContactGroups();
  if (window.irOnTab) irOnTab(name);
  setShown($('menuDrop'), false);
  if (entered && !(opts && opts.fromPop)) pushNav({ view: name, chat: false });
}
window.showTab = showTab;
window.addEventListener('popstate', e => {
  if (!entered) return;
  const st = e.state || { view: 'Chats', chat: false };
  // Hardware/browser back must always land on a tab list, never re-open a
  // chat (that trapped the user on the chat screen with no way Home).
  showTab(VIEWS.includes(st.view) ? st.view : 'Chats', { fromPop: true });
});
function goHome() {
  // Back arrow: go straight to the Chats list even if the history stack is
  // empty or points at a chat entry; do not rely on history.back() alone.
  showTab('Chats', { fromPop: true });
  history.replaceState({ view: 'Chats', chat: false }, '');
}
window.goHome = goHome;
document.querySelectorAll('#tabbar .tab').forEach(t =>
  t.onclick = () => showTab(t.dataset.tab));
$('backBtn').onclick = () => goHome();
$('fabNew').onclick = () => showTab('Contacts');
$('menuBtn').addEventListener('click', e => {
  e.stopPropagation();
  const m = $('menuDrop');
  m.hidden = !m.hidden;
  if (!m.hidden) m.style.display = 'block';
});
document.addEventListener('click', e => {
  if (!$('menuDrop').hidden && !e.target.closest('#menuDrop')) $('menuDrop').hidden = true;
});
// Delegated (capture) so Settings works even if menu buttons are re-rendered
// or another handler stops propagation.
$('menuDrop').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  $('menuDrop').hidden = true;
  const act = b.dataset.menu;
  if (act === 'Settings') { e.preventDefault(); openSettings(); }
  else if (act === 'group') openNewGroup();
  else if (act === 'broadcasts') openSettings('broadcasts');
  else if (act === 'linkedDevices') openSettings('linkedDevices');
  else if (act === 'events') openSettings('events');
  else if (act === 'starred') { if (window.irStarredList) irStarredList(); }
  else if (act === 'readAll') irReadAll();
}, true);
// Long-press the IR Call title also opens Settings.
let titlePress = null;
const appTitleEl = $('appTitle');
if (appTitleEl) {
  appTitleEl.addEventListener('touchstart', () => { titlePress = setTimeout(() => openSettings(), 600); }, { passive: true });
  ['touchend','touchmove','touchcancel'].forEach(ev => appTitleEl.addEventListener(ev, () => clearTimeout(titlePress), { passive: true }));
}
$('headerCamera').onclick = () => openAddStatusSheet();
$('attachBtn').onclick = () => setShown($('attachRow'), $('attachRow').hidden, 'flex');
$('chatSearch').addEventListener('input', () => renderChats());

// ------------------------------------------------------------------- auth
const PHONE_DOMAIN = 'users.ircall.app';
const isPhoneEmail = e => !!e && e.endsWith('@' + PHONE_DOMAIN);
const phoneOfEmail = e => isPhoneEmail(e) ? '+' + e.split('@')[0] : '';

// Normalize to international digits, e.g. BD 01XXXXXXXXX + 880 -> 8801XXXXXXXXX.
function normalizePhone(raw, countryCode) {
  const s = String(raw || '').trim();
  let digits = s.replace(/\D/g, '');
  if (s.startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  digits = digits.replace(/^0+/, '');
  if (countryCode && digits.startsWith(countryCode) && digits.length > 10) return digits;
  return (countryCode || '') + digits;
}
const phoneToEmail = digits => digits + '@' + PHONE_DOMAIN;

// One simple form: Continue logs in, or opens a new account automatically
// if this number has none yet. No Log in / Sign up tabs.
$('useEmail').onclick = () => {
  $('phonePane').hidden = true;
  $('emailPane').hidden = false;
  $('useEmail').hidden = true;
  $('loginError').textContent = '';
  $('email').focus();
};
$('usePhone').onclick = () => {
  $('emailPane').hidden = true;
  $('phonePane').hidden = false;
  $('useEmail').hidden = false;
  $('loginError').textContent = '';
};

$('phoneSubmit').onclick = async () => {
  $('loginError').textContent = '';
  const digits = normalizePhone($('phone').value, $('countryCode').value);
  const password = $('phonePassword').value;
  const displayName = $('phoneName').value.trim();
  if (!/^\d{8,15}$/.test(digits)) {
    $('loginError').textContent = 'Write your full phone number.';
    return;
  }
  if (password.length < 6) {
    $('loginError').textContent = 'Password must be at least 6 characters.';
    return;
  }
  const email = phoneToEmail(digits);
  $('phoneSubmit').disabled = true;
  try {
    localStorage.setItem('ir_last_phone', $('phone').value.trim());
    localStorage.setItem('ir_last_country', $('countryCode').value);
    // 1) Existing account? Log in. Also try the number as typed and with
    // the other common country code, in case the wrong country is
    // selected (that looked like "cannot enter the app").
    const cand = [digits];
    for (const cc of ['', '880', '39']) {
      const alt = normalizePhone($('phone').value, cc);
      if (/^\d{8,15}$/.test(alt) && !cand.includes(alt)) cand.push(alt);
    }
    let data = null, error = null;
    for (const c of cand) {
      ({ data, error } = await withTimeout(
        sb.auth.signInWithPassword({ email: phoneToEmail(c), password }), 20000,
        'Internet is slow. Please check your connection and tap Continue again.'));
      if (!error && data.user) break;
      if (error && /confirm/i.test(error.message || '')) break;
    }
    if (!error && data.user) { enter(data.user); return; }
    if (error && /confirm/i.test(error.message || '')) {
      $('loginError').textContent = 'Login is not ready yet. Please try again shortly.';
      return;
    }
    // Sign-in failed: either wrong password, or no account yet for this
    // number. A name is needed to open a new account.
    if (!displayName) {
      $('loginError').textContent =
        'Wrong password, or new here? Please write your name to open a new account.';
      $('phoneName').focus();
      return;
    }
    // 2) Try opening a new account. If the number already has one,
    // Supabase refuses (user_already_exists) and nothing is created,
    // so a wrong password never makes a duplicate account.
    const up = await sb.auth.signUp({
      email, password,
      options: { data: { phone: '+' + digits, display_name: displayName } }
    });
    if (up.error) {
      $('loginError').textContent =
        /already registered|already exists/i.test(up.error.message || '')
          ? 'This number already has an account, but the password is wrong. Check your password and try again.'
          : (up.error.message || String(up.error));
      return;
    }
    if (up.data.user && Array.isArray(up.data.user.identities)
        && up.data.user.identities.length === 0) {
      $('loginError').textContent =
        'This number already has an account, but the password is wrong. Check your password and try again.';
      return;
    }
    if (up.data.session && up.data.session.user) { enter(up.data.session.user); return; }
    $('loginError').textContent =
      'Account made, but login is not ready yet. Please tap Continue again shortly.';
  } catch (e) {
    $('loginError').textContent = e.message || String(e);
  } finally {
    $('phoneSubmit').disabled = false;
  }
};
$('phonePassword').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('phoneSubmit').click();
});

$('googleLogin').onclick = async () => {
  $('loginError').textContent = '';
  $('googleLogin').disabled = true;
  try {
    // Only start OAuth when the Google provider is actually enabled in
    // Supabase; otherwise show a friendly message instead of a raw error.
    const res = await fetch(
      window.IRVOICE_CONFIG.supabaseUrl + '/auth/v1/settings',
      { headers: { apikey: window.IRVOICE_CONFIG.supabasePublishableKey } });
    const settings = await res.json().catch(() => null);
    if (!settings || !settings.external || !settings.external.google) {
      $('loginError').textContent = 'Google login is coming soon. Use phone number or email for now.';
      return;
    }
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname }
    });
    if (error) $('loginError').textContent = error.message;
  } catch {
    $('loginError').textContent = 'Google login is coming soon. Use phone number or email for now.';
  } finally {
    $('googleLogin').disabled = false;
  }
};

$('sendCode').onclick = async () => {
  $('loginError').textContent = '';
  const email = $('email').value.trim();
  if (!email) { $('loginError').textContent = 'Write your email first.'; return; }
  $('sendCode').disabled = true;
  const { error } = await sb.auth.signInWithOtp({
    email, options: { shouldCreateUser: true }
  });
  $('sendCode').disabled = false;
  if (error) { $('loginError').textContent = error.message; return; }
  $('codeBox').hidden = false;
  $('code').focus();
};

$('verify').onclick = async () => {
  $('loginError').textContent = '';
  const email = $('email').value.trim();
  const token = $('code').value.trim();
  const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
  if (error) { $('loginError').textContent = error.message; return; }
  if (data.user) enter(data.user);
};

$('logout').onclick = async () => { await sb.auth.signOut(); location.reload(); };

async function ensureProfile(user) {
  let cols = 'id,username,display_name,bio,last_seen,avatar_url,phone,settings';
  let { data, error: colsErr } = await sb.from('profiles').select(cols).eq('id', user.id).maybeSingle();
  if (colsErr) { cols = 'id,username,display_name,bio,last_seen'; ({ data } = await sb.from('profiles').select(cols).eq('id', user.id).maybeSingle()); }
  if (data) return { ...data, email: user.email };
  const meta = user.user_metadata || {};
  const phone = meta.phone || phoneOfEmail(user.email);
  const base = (isPhoneEmail(user.email)
    ? 'u' + user.email.split('@')[0]
    : (user.email.split('@')[0] || 'user')).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const displayName = meta.display_name || meta.full_name || meta.name
    || (phone ? phone : base);
  for (let i = 0; i < 5; i++) {
    const username = i === 0 ? base : base + '_' + Math.random().toString(36).slice(2, 7);
    const row = {
      id: user.id, email: user.email, username, display_name: displayName, bio: ''
    };
    // Store the phone number if the profiles.phone column exists
    // (supabase/phone-login.sql); without it, the number still lives in the
    // synthetic email, and friend search by number works through that.
    let { error } = phone
      ? await sb.from('profiles').insert({ ...row, phone })
      : await sb.from('profiles').insert(row);
    if (error && phone && !/duplicate|unique/i.test(error.message)) {
      // Any failure storing the phone (missing column, missing grant,
      // permission denied) must not block signup: retry without it.
      ({ error } = await sb.from('profiles').insert(row));
    }
    if (!error) {
      const { data: saved } = await sb.from('profiles').select(cols).eq('id', user.id).maybeSingle();
      return saved ? { ...saved, email: user.email }
        : { id: user.id, username, display_name: displayName, bio: '', email: user.email };
    }
    if (!/duplicate|unique/i.test(error.message)) {
      throw new Error('Could not open your account. Please try again in a moment.');
    }
  }
  throw new Error('Could not create your profile. Try again.');
}

async function enter(user) {
  if (entered) return;
  entered = true;
  try {
    me = await withTimeout(ensureProfile(user), 15000,
      'Internet is slow. Please check your connection and tap Continue again.');
  } catch (e) {
    entered = false;
    $('loginError').textContent = e.message;
    return;
  }
  // Every load/login starts on the Chats list: never auto-open a
  // chat/channel/profile, whatever state the page was restored in.
  try { enterUi(); } catch (e) {
    // Never leave a blank white screen: back to login with a message.
    entered = false;
    setShown($('main'), false);
    setShown($('login'), true, 'flex');
    $('loginError').textContent = 'Something went wrong opening the app. Please tap Continue again.';
    return;
  }
  try { if (window.initSignaling) window.initSignaling(); } catch {}
  try { subscribeRealtime(); } catch {}
  try {
    await withTimeout(refresh(), 20000, 'slow');
  } catch { /* chats load again on next refresh; app stays open */ }
  if (!currentChat && !currentChannel) showTab(currentTab, { fromPop: true });
  try { loadStoriesChannels(); } catch {}
  try { if (window.irOnEnter) irOnEnter(); } catch {}
}
function enterUi() {
  closeChatPane();
  history.replaceState({ view: 'Chats', chat: false }, '');
  setShown($('login'), false);
  setShown($('main'), true, 'flex');
  $('meLabel').textContent = '';
  $('username').value = me.username || '';
  $('displayName').value = me.display_name || '';
  $('bio').value = me.bio || '';
  renderMyProfile();
  showTab('Chats');
  heartbeat();
  setInterval(heartbeat, 30000);
}

function myPhoto() {
  return (me && me.avatar_url) || localStorage.getItem('ir_my_photo') || '';
}
function renderMyProfile() {
  if (!me) return;
  $('myName').textContent = nameOf(me);
  const photo = myPhoto();
  $('myAvatar').outerHTML = photo
    ? `<div id="myAvatar" class="avatar big"><img src="${esc(photo)}" alt=""></div>`
    : avatarHtml(nameOf(me)).replace('class="avatar"', 'id="myAvatar" class="avatar big"');
  const ha = $('headerAvatar');
  if (ha) {
    ha.innerHTML = photo ? `<img src="${esc(photo)}" alt="" onerror="this.parentNode.textContent='${esc(nameOf(me)[0].toUpperCase())}'">` : esc(nameOf(me)[0].toUpperCase());
  }
  const ra = $('railAvatar');
  if (ra) ra.innerHTML = photo ? `<img src="${esc(photo)}" alt="">` : esc(nameOf(me)[0].toUpperCase());
  $('myPhone').textContent =
    (phoneOfEmail(me.email) || me.email || '') + (me.username ? '  ·  @' + me.username : '');
}

async function heartbeat() {
  if (!me) return;
  if (window.IRSettings && IRSettings.get('lastSeen') === 'nobody') return;
  await sb.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', me.id);
}

withTimeout(sb.auth.getSession(), 8000, 'slow').then(({ data }) => {
  if (data.session && data.session.user) enter(data.session.user);
}).catch(() => {
  // Session check stuck (slow network): stay on login, user can log in
  // manually; onAuthStateChange still enters if a session arrives.
  if (!entered)
    $('loginError').textContent =
      'Internet is slow. Please write your number and password and tap Continue.';
});
try {
  const lp = localStorage.getItem('ir_last_phone');
  const lc = localStorage.getItem('ir_last_country');
  if (lp) $('phone').value = lp;
  if (lc && [...$('countryCode').options].some(o => o.value === lc))
    $('countryCode').value = lc;
} catch {}
sb.auth.onAuthStateChange((_event, session) => {
  if (session && session.user && !entered) enter(session.user);
});

// ---------------------------------------------------------------- profile
$('saveProfile').onclick = async () => {
  const username = $('username').value.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,30}$/.test(username)) {
    return showError(new Error('Username: 3-30 letters, numbers or _.'));
  }
  const { error } = await sb.from('profiles').update({
    username,
    display_name: $('displayName').value.trim(),
    bio: $('bio').value.trim()
  }).eq('id', me.id);
  if (error) {
    return showError(new Error(/duplicate|unique/i.test(error.message)
      ? 'That username is taken.' : error.message));
  }
  me.username = username;
  me.display_name = $('displayName').value.trim();
  renderMyProfile();
  $('error').textContent = '';
  refresh();
};

// ---------------------------------------------------------------- friends
$('searchBtn').onclick = async () => {
  const q = $('searchQ').value.trim();
  if (!q) return;
  // Phone-number search: phone accounts store the number in their synthetic
  // email, and search_profiles matches email exactly, so translate the
  // number to that form. Try as typed (international) and as a local
  // Bangladesh number, then merge.
  const queries = [q];
  if (/^\+?[\d\s()-]+$/.test(q) && q.replace(/\D/g, '').length >= 7) {
    const intl = normalizePhone(q, '');
    const local = normalizePhone(q, '880');
    for (const d of [intl, local]) {
      const e = phoneToEmail(d);
      if (!queries.includes(e)) queries.push(e);
    }
  }
  const seen = new Set();
  const data = [];
  for (const query of queries) {
    const { data: rows, error } = await sb.rpc('search_profiles', { q: query });
    if (error) return showError(error);
    for (const u of rows || []) {
      if (!seen.has(u.id)) { seen.add(u.id); data.push(u); }
    }
  }
  $('searchResults').innerHTML = (data || []).map(u => `
    <div class="item">${avatarHtml(nameOf(u))}
    <span class="grow"><span class="name">${esc(nameOf(u))}</span>
    <span class="preview" style="display:block">@${esc(u.username || '')}</span></span>
    <span class="actions">${u.is_friend ? '<span class="muted">Friend</span>'
      : u.request_pending ? '<span class="muted">Pending</span>'
      : `<button class="small primary" onclick="addFriend('${u.id}')">Add</button>`}
    <button class="small ghost" onclick="blockUser('${u.id}')">Block</button>
    <button class="small ghost" onclick="reportUser('${u.id}')">Report</button></span></div>`
  ).join('') || '<p class="empty">No one found.</p>';
};

window.addFriend = async id => {
  const { error } = await sb.from('friend_requests')
    .insert({ from_id: me.id, to_id: id, status: 'pending' });
  if (error) return showError(new Error(/duplicate|unique/i.test(error.message)
    ? 'Request already sent.' : error.message));
  alert('Friend request sent.');
  $('searchBtn').click();
};

window.respond = async (requestId, accept) => {
  const q = accept
    ? sb.from('friend_requests').update({ status: 'accepted' }).eq('id', requestId)
    : sb.from('friend_requests').delete().eq('id', requestId);
  const { error } = await q;
  if (error) return showError(error);
  refresh();
};

window.blockUser = async id => {
  if (!confirm('Block this person? They cannot message or call you.')) return;
  const { error } = await sb.from('blocks').insert({ from_id: me.id, to_id: id });
  if (error && !/duplicate|unique/i.test(error.message)) return showError(error);
  alert('Blocked.');
  refresh();
};

window.reportUser = async id => {
  const reason = prompt('Why are you reporting this person?');
  if (reason === null) return;
  const { error } = await sb.from('reports')
    .insert({ from_id: me.id, to_id: id, reason: reason.slice(0, 500) });
  if (error) return showError(error);
  alert('Report sent. Thank you.');
};

// ----------------------------------------------------------- conversations
function isGroupChat(c) { return !!c && c.type === 'group'; }
function isDirectChat(c) { return !!c && c.type !== 'group'; }
window.irIsGroupChat = isGroupChat; window.irIsDirectChat = isDirectChat;
function chatName(c) {
  if (c.type === 'group') return c.name || 'Group';
  const o = (c.memberProfiles || []).find(u => u.id !== me.id);
  return o ? nameOf(o) : 'Chat';
}

async function loadConversations() {
  const { data: mine, error } = await sb.from('conversation_members')
    .select('conversation_id').eq('user_id', me.id);
  if (error) throw error;
  const ids = (mine || []).map(r => r.conversation_id);
  if (!ids.length) { conversations = []; return; }
  let membersRes = await sb.from('conversation_members')
    .select('conversation_id, role, joined_at, profiles(id,username,display_name,bio,last_seen,avatar_url,settings)')
    .in('conversation_id', ids);
  if (membersRes.error) {
    membersRes = await sb.from('conversation_members')
      .select('conversation_id, role, joined_at, profiles(id,username,display_name,last_seen)')
      .in('conversation_id', ids);
  }
  if (membersRes.error) {
    membersRes = await sb.from('conversation_members')
      .select('conversation_id, joined_at, profiles(id,username,display_name,last_seen)')
      .in('conversation_id', ids);
  }
  let convRes = await sb.from('conversations')
    .select('id,type,name,created_by,created_at,disappearing_seconds,avatar_url').in('id', ids);
  if (convRes.error) convRes = await sb.from('conversations')
    .select('id,type,name,created_by,created_at,disappearing_seconds').in('id', ids);
  if (convRes.error) convRes = await sb.from('conversations')
    .select('id,type,name,created_by,created_at').in('id', ids);
  const convs = convRes.data;
  const members = membersRes.data;
  conversations = (convs || []).map(c => ({
    ...c,
    memberProfiles: (members || [])
      .filter(m => m.conversation_id === c.id && m.profiles)
      .map(m => ({ ...m.profiles, role: m.role || (m.profiles.id === c.created_by ? 'admin' : 'member'), joined_at: m.joined_at })),
    lastMessage: null,
    unread: 0
  }));
  const { data: last } = await sb.from('messages')
    .select('id,conversation_id,sender_id,kind,body,created_at,read_at')
    .in('conversation_id', ids)
    .order('created_at', { ascending: false }).limit(1000);
  for (const m of last || []) {
    const c = conversations.find(x => x.id === m.conversation_id);
    if (!c) continue;
    if (!c.lastMessage) c.lastMessage = m;
    const seenAt = Number(localStorage.getItem('ir_seen_' + c.id) || 0);
    // Unread = from someone else, not read on server, after last open.
    // Own messages and already-read messages never count (badge fix).
    if (m.sender_id !== me.id && !m.read_at &&
        new Date(m.created_at).getTime() > seenAt &&
        (!currentChat || currentChat.id !== c.id)) c.unread++;
  }
  if (currentChat) {
    const fresh = conversations.find(c => c.id === currentChat.id);
    if (fresh) currentChat = fresh;
  }
}

async function refresh() {
  if (!me) return;
  try {
    const { data: reqs, error } = await sb.from('friend_requests')
      .select(`id,from_id,to_id,status,
               from_profile:profiles!friend_requests_from_id_fkey(id,username,display_name,last_seen),
               to_profile:profiles!friend_requests_to_id_fkey(id,username,display_name,last_seen)`)
      .or(`from_id.eq.${me.id},to_id.eq.${me.id}`);
    if (error) throw error;
    const incoming = (reqs || []).filter(r => r.to_id === me.id && r.status === 'pending');
    friends = (reqs || []).filter(r => r.status === 'accepted')
      .map(r => r.from_id === me.id ? r.to_profile : r.from_profile)
      .filter(Boolean);

    $('requests').innerHTML = incoming.map(r => `
      <div class="item">${avatarHtml(nameOf(r.from_profile), isOnline(r.from_profile))}
      <span class="grow"><span class="name">${esc(nameOf(r.from_profile))}</span>
      <span class="preview" style="display:block">wants to be your friend</span></span>
      <span class="actions">
       <button class="small primary" onclick="respond('${r.id}',true)">Accept</button>
       <button class="small ghost" onclick="respond('${r.id}',false)">No</button>
      </span></div>`).join('') || '<p class="empty">No requests.</p>';

    const friendRow = u => `
      <div class="item clickable" onclick="openDirect('${u.id}')">
      ${avatarHtml(nameOf(u), isOnline(u))}
      <span class="grow"><span class="name">${esc(nameOf(u))}</span>
      <span class="preview" style="display:block">${esc(u.bio || '@' + (u.username || ''))}</span></span>
      </div>`;
    $('friends').innerHTML = friends.map(friendRow).join('')
      || '<p class="empty">No friends yet. Use New contact to find friends.</p>';

    $('callFriends').innerHTML = friends.map(u => `
      <div class="item">${avatarHtml(nameOf(u), isOnline(u))}
      <span class="grow"><span class="name">${esc(nameOf(u))}</span>
      <span class="preview" style="display:block">${isOnline(u) ? 'Online' : 'Offline'}</span></span>
      <span class="actions">
       <button class="iconbtn" style="color:#0b7a6e" aria-label="Voice call" onclick="callFriend('${u.id}',false)">
        <svg viewBox="0 0 24 24" width="23" height="23" fill="currentColor"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg></button>
       <button class="iconbtn" style="color:#0b7a6e" aria-label="Video call" onclick="callFriend('${u.id}',true)">
        <svg viewBox="0 0 24 24" width="25" height="25" fill="currentColor"><path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z"/></svg></button>
      </span></div>`).join('')
      || '<p class="empty">No friends yet. Add friends in Contacts, then call them here.</p>';

    renderNgMembers('');

    await loadConversations();
    renderChats();
  } catch (e) { showError(e); }
}

function pinnedIds() {
  try { return JSON.parse(localStorage.getItem('ir_pinned') || '[]'); } catch { return []; }
}
window.togglePin = (ev, id) => {
  ev.stopPropagation();
  let pins = pinnedIds();
  pins = pins.includes(id) ? pins.filter(x => x !== id) : [...pins, id];
  localStorage.setItem('ir_pinned', JSON.stringify(pins));
  renderChats();
};


// ---- Web-style chat organisation: favorites, marked-unread, row menu ----
function irIdList(key) { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } }
function irToggleId(key, id) {
  let ids = irIdList(key);
  const on = !ids.includes(id);
  ids = on ? [...ids, id] : ids.filter(x => x !== id);
  localStorage.setItem(key, JSON.stringify(ids));
  return on;
}
window.irFavorites = () => irIdList('ir_favorites');
window.irMarkedUnread = () => irIdList('ir_marked_unread');
function clearMarkedUnread(id) {
  const ids = irIdList('ir_marked_unread');
  if (ids.includes(id)) localStorage.setItem('ir_marked_unread',
    JSON.stringify(ids.filter(x => x !== id)));
}
window.irMarkChatRead = async id => {
  clearMarkedUnread(id);
  const c = conversations.find(x => x.id === id);
  if (c) c.unread = 0;
  localStorage.setItem('ir_seen_' + id, String(Date.now()));
  renderChats();
  try {
    if (me) await sb.from('messages').update({ read_at: new Date().toISOString() })
      .eq('conversation_id', id).neq('sender_id', me.id).is('read_at', null);
  } catch {}
};
window.irChatRowMenu = (ev, id) => {
  ev.preventDefault(); ev.stopPropagation();
  const old = document.getElementById('chatRowMenu'); if (old) old.remove();
  const c = conversations.find(x => x.id === id); if (!c) return;
  const arch = irIdList('ir_archived').includes(id);
  const muted = irIdList('ir_muted_chats').includes(id);
  const fav = window.irFavorites().includes(id);
  const pinned = pinnedIds().includes(id);
  const unread = c.unread > 0 || window.irMarkedUnread().includes(id);
  const menu = document.createElement('div');
  menu.id = 'chatRowMenu';
  menu.innerHTML =
    `<button type="button" data-a="open">Open chat</button>` +
    `<button type="button" data-a="read">${unread ? 'Mark as read' : 'Mark as unread'}</button>` +
    `<button type="button" data-a="pin">${pinned ? 'Unpin chat' : 'Pin chat'}</button>` +
    `<button type="button" data-a="mute">${muted ? 'Unmute notifications' : 'Mute notifications'}</button>` +
    `<button type="button" data-a="fav">${fav ? 'Remove from Favorites' : 'Add to Favorites'}</button>` +
    `<button type="button" data-a="archive">${arch ? 'Unarchive chat' : 'Archive chat'}</button>` +
    `<button type="button" data-a="delete" class="danger-text">Delete chat</button>`;
  document.body.appendChild(menu);
  const x = Math.min(ev.clientX || 40, innerWidth - 240);
  const y = Math.min(ev.clientY || 80, innerHeight - menu.offsetHeight - 12);
  menu.style.left = Math.max(8, x) + 'px';
  menu.style.top = Math.max(8, y) + 'px';
  menu.onclick = e => {
    const a = e.target.dataset && e.target.dataset.a;
    menu.remove();
    if (a === 'open') openChat(id);
    else if (a === 'read') {
      if (unread) irMarkChatRead(id);
      else { irToggleId('ir_marked_unread', id); renderChats(); }
    } else if (a === 'pin') togglePin({ stopPropagation() {} }, id);
    else if (a === 'mute') swipeMute(id);
    else if (a === 'fav') { irToggleId('ir_favorites', id); renderChats(); }
    else if (a === 'archive') {
      if (arch) {
        localStorage.setItem('ir_archived',
          JSON.stringify(irIdList('ir_archived').filter(x => x !== id)));
        renderChats();
      } else swipeArchive(id);
    } else if (a === 'delete') swipeDelete(id);
  };
  setTimeout(() => document.addEventListener('click', function h(e2) {
    if (!menu.contains(e2.target)) { menu.remove(); document.removeEventListener('click', h); }
  }), 0);
};
window.irOpenArchived = () => {
  let v = document.getElementById('archivedView');
  if (!v) {
    v = document.createElement('div'); v.id = 'archivedView';
    document.body.appendChild(v);
  }
  const arch = irIdList('ir_archived');
  const rows = conversations.filter(c => arch.includes(c.id));
  v.innerHTML = `<header class="overlay-bar wa-bar">
      <button class="iconbtn dark" type="button" aria-label="Back"
        onclick="document.getElementById('archivedView').hidden=true">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg></button>
      <div class="chat-head-text"><div class="overlay-title">Archived</div>
      <div class="overlay-sub">${rows.length} chat${rows.length === 1 ? '' : 's'}</div></div></header>
    <div class="overlay-body"><div class="list">` +
    (rows.map(c => `<div class="item clickable" onclick="document.getElementById('archivedView').hidden=true;openChat('${c.id}')">
        ${avatarHtml(chatName(c), undefined, chatPhoto(c))}
        <span class="grow"><span class="name">${esc(chatName(c))}</span>
        <span class="preview" style="display:block">${esc(previewOf(c.lastMessage))}</span></span>
        <button class="small ghost" type="button"
          onclick="event.stopPropagation();irUnarchiveChat('${c.id}')">Unarchive</button>
      </div>`).join('') ||
      '<p class="empty">No archived chats. Right-click a chat (or swipe right on phone) to archive it.</p>') +
    '</div></div>';
  v.hidden = false;
};
window.irUnarchiveChat = id => {
  localStorage.setItem('ir_archived',
    JSON.stringify(irIdList('ir_archived').filter(x => x !== id)));
  renderChats(); irOpenArchived();
};

function renderChats() {
  const q = ($('chatSearch').value || '').trim().toLowerCase();
  const pins = pinnedIds();
  const sorted = [...conversations].sort((x, y) =>
    (pins.includes(y.id) - pins.includes(x.id)) ||
    new Date(y.lastMessage?.created_at || 0) - new Date(x.lastMessage?.created_at || 0));
  const visible = window.irVisibleChats ? irVisibleChats(sorted) : sorted;
  const rows = visible.filter(c => !q || chatName(c).toLowerCase().includes(q) ||
    previewOf(c.lastMessage).toLowerCase().includes(q));
  const archRow = $('archivedRow');
  if (archRow) {
    const archCount = conversations.filter(c => irIdList('ir_archived').includes(c.id)).length;
    archRow.innerHTML = archCount && !q
      ? `<div class="item clickable archived-row" onclick="irOpenArchived()">
           <span class="arch-ic"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/></svg></span>
           <span class="grow"><span class="name">Archived</span></span>
           <span class="arch-count">${archCount}</span></div>`
      : '';
  }
  $('chats').innerHTML = rows.map(c => {
    const other = c.type === 'group' ? null
      : (c.memberProfiles || []).find(u => u.id !== me.id);
    const preview = tickHtml(c, c.lastMessage) + (c.lastMessage && c.lastMessage.sender_id === me.id ? ' ' : '') + esc(previewOf(c.lastMessage));
    const muted = (() => { try { return JSON.parse(localStorage.getItem('ir_muted_chats') || '[]').includes(c.id); } catch { return false; } })();
    return `
    <div class="swipe-wrap" data-conv="${c.id}">
     <div class="swipe-actions swipe-right-actions">
       <button type="button" class="sw-archive" onclick="event.stopPropagation();swipeArchive('${c.id}')">Archive</button>
       <button type="button" class="sw-mute" onclick="event.stopPropagation();swipeMute('${c.id}')">${muted ? 'Unmute' : 'Mute'}</button>
     </div>
     <div class="swipe-actions swipe-left-actions">
       <button type="button" class="sw-delete" onclick="event.stopPropagation();swipeDelete('${c.id}')">Delete</button>
     </div>
     <div class="item clickable chat-row ${currentChat && currentChat.id === c.id ? 'sel' : ''}" data-conv="${c.id}" onclick="openChat('${c.id}')" oncontextmenu="irChatRowMenu(event,'${c.id}')">
      ${avatarHtml(chatName(c), other ? isOnline(other) : undefined, chatPhoto(c))}
      <span class="grow"><span class="name">${esc(chatName(c))}${c.type === 'group' ? ' <span class="group-tag">Group</span>' : ''}${muted ? ' 🔕' : ''}</span>
      <span class="preview" style="display:block">${preview}</span></span>
      <span class="unread-wrap">
       <span class="time ${c.unread ? 'unread-time' : ''}">${fmtTime(c.lastMessage?.created_at)}</span>
       ${c.unread ? `<span class="badge">${c.unread}</span>`
         : (window.irMarkedUnread().includes(c.id) ? '<span class="badge dot-badge" title="Marked as unread"></span>' : '')}
       <button class="row-chevron" type="button" aria-label="Chat options" title="Chat options"
         onclick="irChatRowMenu(event,'${c.id}')">⌄</button>
       <button class="pinbtn ${pins.includes(c.id) ? 'pinned' : ''}" title="Pin chat"
         onclick="togglePin(event,'${c.id}')"><span class="ir-ic" data-ic="pin"></span></button>
      </span>
     </div>
    </div>`;
  }).join('') || `<p class="empty">${q ? 'No chats found.' : 'No chats yet. Tap the green button to start chatting.'}</p>`;
  bindSwipeRows();
  if (window.irUpdateBadge)
    irUpdateBadge(conversations.reduce((n, c) => n + (c.unread || 0), 0));
  if (window.irRenderCommunities) irRenderCommunities();
}

window.irReadAll = async () => {
  const now = Date.now();
  conversations.forEach(c => { c.unread = 0; localStorage.setItem('ir_seen_' + c.id, String(now)); });
  renderChats();
  try {
    const ids = conversations.map(c => c.id);
    if (ids.length && me) await sb.from('messages')
      .update({ read_at: new Date().toISOString() })
      .in('conversation_id', ids).neq('sender_id', me.id).is('read_at', null);
  } catch {}
  if (window.irVoiceToast) irVoiceToast('All chats marked as read ✓');
};
window.callFriend = async (userId, video) => {
  await openDirect(userId);
  if (window.startCall) window.startCall(video);
};

window.openNotes = () => {
  let el = $('notesView');
  if (!el) {
    el = document.createElement('div'); el.id = 'notesView';
    el.innerHTML = `<header class="overlay-bar wa-bar">
      <button class="iconbtn dark" type="button" onclick="document.getElementById('notesView').hidden=true" aria-label="Back">←</button>
      <div class="chat-head-text"><div class="overlay-title">You</div><div class="overlay-sub">Personal notes</div></div></header>
     <div class="overlay-body pad">
      <textarea id="notesText" rows="14" style="width:100%;border:0;outline:none;font-size:16px;font-family:inherit" placeholder="Write your personal notes…"></textarea>
      <p class="note">Saved on this phone only.</p></div>`;
    document.body.appendChild(el);
    el.querySelector('#notesText').addEventListener('input', e =>
      localStorage.setItem('ir_personal_notes', e.target.value));
  }
  el.querySelector('#notesText').value = localStorage.getItem('ir_personal_notes') || '';
  el.hidden = false;
};
window.openDirect = async userId => {
  // Always the 1:1 (direct) conversation with this person — never a group
  // that happens to contain them. RPC is keyed by the pair of user ids.
  const { data, error } = await sb.rpc('create_direct_conversation', { other_id: userId });
  if (error) return showError(error);
  await refresh();
  const conv = conversations.find(c => c.id === data);
  if (conv && conv.type === 'group') return showError(new Error('That opened a group, not a 1:1 chat.'));
  openChat(data);
};

let ngSelected = new Set();
function renderNgMembers(q) {
  const list = friends.filter(u => !q || nameOf(u).toLowerCase().includes(q));
  $('groupMembers').innerHTML = list.map(u => `
    <div class="item clickable ng-row ${ngSelected.has(u.id) ? 'sel' : ''}" onclick="toggleNgMember('${u.id}')">
     <span class="ng-av">${avatarHtml(nameOf(u), isOnline(u))}${ngSelected.has(u.id) ? '<span class="ng-check">✓</span>' : ''}</span>
     <span class="grow"><span class="name">${esc(nameOf(u))}</span>
     <span class="preview" style="display:block">${esc(u.bio || '@' + (u.username || ''))}</span></span>
    </div>`).join('') || '<p class="empty">No friends yet. Add friends first, then make a group.</p>';
  $('ngSelected').innerHTML = [...ngSelected].map(id => {
    const u = friends.find(f => f.id === id); if (!u) return '';
    return `<span class="ng-chip" onclick="toggleNgMember('${id}')">${avatarHtml(nameOf(u))}${esc(nameOf(u))} ✕</span>`;
  }).join('');
  $('ngNext').hidden = !ngSelected.size;
  $('newGroupSub').textContent = ngSelected.size ? ngSelected.size + ' selected' : 'Add members';
}
window.toggleNgMember = id => {
  ngSelected.has(id) ? ngSelected.delete(id) : ngSelected.add(id);
  renderNgMembers(($('ngSearch').value || '').trim().toLowerCase());
};
window.openNewGroup = () => {
  ngSelected = new Set();
  $('ngStep1').hidden = false; $('ngStep2').hidden = true;
  $('newGroupTitle').textContent = 'New group';
  $('ngSearch').value = ''; $('groupName').value = ''; $('ngError').textContent = '';
  renderNgMembers('');
  $('newGroupView').hidden = false;
};
$('newGroupBack').onclick = () => {
  if (!$('ngStep2').hidden) {
    $('ngStep2').hidden = true; $('ngStep1').hidden = false;
    $('newGroupTitle').textContent = 'New group'; renderNgMembers('');
  } else $('newGroupView').hidden = true;
};
$('ngSearch').addEventListener('input', () =>
  renderNgMembers($('ngSearch').value.trim().toLowerCase()));
$('ngNext').onclick = () => {
  $('ngStep1').hidden = true; $('ngStep2').hidden = false;
  $('newGroupTitle').textContent = 'New group';
  $('newGroupSub').textContent = 'Add subject';
  $('ngMembersPreview').innerHTML = [...ngSelected].map(id => {
    const u = friends.find(f => f.id === id);
    return u ? `<div class="item">${avatarHtml(nameOf(u))}<span class="grow"><span class="name">${esc(nameOf(u))}</span></span></div>` : '';
  }).join('');
  $('groupName').focus();
};
$('createGroup').onclick = async () => {
  const memberIds = [...ngSelected];
  if (!$('groupName').value.trim()) { $('ngError').textContent = 'Write a group name.'; return; }
  const blockedAdd = memberIds.map(id => friends.find(f => f.id === id))
    .find(f => f && f.settings && f.settings.groupsAdd === 'nobody');
  if (blockedAdd) return showError(new Error(nameOf(blockedAdd) + ' does not allow anyone to add them to groups.'));
  const { data, error } = await sb.rpc('create_group_conversation', {
    group_name: $('groupName').value, member_ids: memberIds
  });
  if (error) return showError(error);
  $('groupName').value = '';
  $('newGroupView').hidden = true;
  await refresh();
  openChat(data);
};

window.openChat = async (id, opts) => {
  currentChannel = null;
  if (window.irClearReply) irClearReply();
  ['attachBtn','cameraBtn','emojiBtn','micBtn'].forEach(i => { const b = $(i); if (b) b.hidden = false; });
  currentChat = conversations.find(c => c.id === id) || null;
  const title = currentChat ? chatName(currentChat) : 'Chat';
  $('chatTitle').textContent = title;
  $('chatAvatar').outerHTML =
    avatarHtml(title, undefined, chatPhoto(currentChat))
      .replace('class="avatar"', 'id="chatAvatar" class="avatar"');
  if (currentChat) {
    localStorage.setItem('ir_seen_' + currentChat.id, String(Date.now()));
    currentChat.unread = 0;
  }
  if (currentChat && currentChat.type === 'group') {
    const names = (currentChat.memberProfiles || []).map(u => nameOf(u));
    $('chatStatus').textContent =
      names.length + ' members · ' + names.join(', ') + '  (tap for group info)';
  } else {
    const other = currentChat
      ? (currentChat.memberProfiles || []).find(u => u.id !== me.id) : null;
    $('chatStatus').textContent = other
      ? (window.irPresenceText ? irPresenceText(other)
        : (isOnline(other) ? 'online'
        : (other.last_seen ? 'last seen ' + fmtTime(other.last_seen) : 'offline')))
      : '';
  }
  subscribeTyping();
  $('voiceCallBtn').hidden = $('videoCallBtn').hidden = false;
  setShown($('stickers'), false);
  setShown($('attachRow'), false);
  setShown($('viewChat'), true, 'flex');
  document.body.classList.add('chat-open');
  clearMarkedUnread(id);
  renderChats();
  if (!(opts && opts.fromPop)) pushNav({ view: currentTab, chat: true, chatId: id });
  loadMessages();
};

async function signedUrl(path, secs) {
  let { data } = await sb.storage.from('media').createSignedUrl(path, secs || 3600);
  if (!data && secs) ({ data } = await sb.storage.from('media').createSignedUrl(path, 3600));
  return data ? data.signedUrl : '';
}

async function loadMessages() {
  if (!currentChat) return;
  let msgRes = await sb.from('messages')
    .select('id,sender_id,kind,body,media_path,created_at,read_at,expires_at,reply_to,edited_at,deleted')
    .eq('conversation_id', currentChat.id)
    .order('created_at', { ascending: false }).limit(300);
  if (msgRes.error) msgRes = await sb.from('messages')
    .select('id,sender_id,kind,body,media_path,created_at')
    .eq('conversation_id', currentChat.id)
    .order('created_at', { ascending: false }).limit(300);
  const { error } = msgRes;
  const data = (msgRes.data || []).slice().reverse();
  if (error) return showError(error);
  const clearedAt = Number(localStorage.getItem('ir_cleared_' + currentChat.id) || 0);
  const liveData = (data || []).filter(m => new Date(m.created_at).getTime() > clearedAt && (!m.expires_at || new Date(m.expires_at) > new Date()));
  if (window.irMarkRead) irMarkRead(liveData);
  const names = {};
  (currentChat.memberProfiles || []).forEach(u => names[u.id] = nameOf(u));
  const parts = [];
  let lastDay = '';
  for (const m of liveData) {
    const day = new Date(m.created_at).toDateString();
    if (day !== lastDay) {
      lastDay = day;
      const today = new Date().toDateString();
      const yest = new Date(Date.now() - 86400000).toDateString();
      const label = day === today ? 'Today' : day === yest ? 'Yesterday'
        : new Date(m.created_at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
      parts.push(`<div class="date-chip">${esc(label)}</div>`);
    }
    let bodyText = m.body || '';
    let quoteHtml = '';
    const qm = bodyText.match(/^↩ ([^\n]{1,120})\n---\n([\s\S]*)$/);
    if (qm) { quoteHtml = `<div class="quote">${esc(qm[1])}</div>`; bodyText = qm[2]; }
    let inner = m.deleted ? '<i class="deleted-msg"><span class="ir-ic" data-ic="block"></span> This message was deleted</i>' : esc(bodyText);
    if (!m.deleted && m.kind === 'text' && window.irLinkPreview) inner += irLinkPreview(bodyText);
    let callLog = null;
    if (!m.deleted && bodyText.startsWith('CALLLOG|')) { try { callLog = JSON.parse(bodyText.slice(8)); } catch {} }
    if (callLog) {
      const dur = callLog.dur || 0;
      const durTxt = callLog.missed || !dur ? 'No answer'
        : dur >= 60 ? Math.floor(dur / 60) + ' min' + (dur % 60 ? ' ' + (dur % 60) + ' sec' : '')
        : dur + ' sec';
      const ic = callLog.video
        ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z"/></svg>'
        : '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg>';
      inner = `<span class="call-log"><span class="call-log-ic ${callLog.missed ? 'missed' : ''}">${ic}</span><span class="call-log-txt"><b>${callLog.video ? 'Video' : 'Voice'} call</b><small>${durTxt}</small></span></span>`;
    } else if (m.kind === 'sticker') inner = `<span style="font-size:44px">${esc(bodyText)}</span>`;
    else if (m.kind === 'image' && m.media_path) {
      const url = await signedUrl(m.media_path);
      inner = url ? `<img src="${esc(url)}" alt="Photo">` : 'Photo';
    } else if (m.kind === 'voice' && m.media_path) {
      const url = await signedUrl(m.media_path);
      inner = url ? `<audio controls src="${esc(url)}"></audio>` : 'Voice message';
    } else if (m.kind === 'location') {
      inner = `<span class="ir-ic" data-ic="location"></span> <a href="https://maps.google.com/?q=${encodeURIComponent(m.body || '')}"
                 target="_blank" rel="noopener" style="color:#0b7a6e">Open location</a>`;
    }
    const emojiOnly = !m.deleted && m.kind === 'text' && !quoteHtml &&
      /^\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*$/u.test(bodyText.trim());
    if (emojiOnly) inner = `<span class="emoji-big">${esc(bodyText.trim())}</span>`;
    const showName = currentChat && currentChat.type === 'group' && (currentChat.memberProfiles || []).length > 2 && m.sender_id !== me.id;
    const ticks = tickHtml(currentChat, m);
    parts.push(`<div class="msg ${m.sender_id === me.id ? 'mine' : ''} ${emojiOnly ? 'msg-emoji' : ''}" data-mid="${m.id}" data-sender="${m.sender_id}" data-kind="${esc(m.kind)}" data-body="${esc(bodyText)}">
      ${showName ? `<small>${esc(names[m.sender_id] || '')}</small>` : ''}${quoteHtml}${inner}${m.edited_at && !m.deleted ? ' <span class="edited">(edited)</span>' : ''}
      <span class="mtime">${fmtTime(m.created_at)}${ticks}</span><span class="reactions" data-reactions="${m.id}"></span></div>`);
  }
  $('messages').innerHTML = parts.join('');
  $('messages').scrollTop = $('messages').scrollHeight;
  if (window.irAfterMessages) irAfterMessages(liveData);
}

let sendBusy = false;
async function sendMessage(kind, body, mediaPath) {
  if (sendBusy) return; sendBusy = true;
  try { return await sendMessageInner(kind, body, mediaPath); }
  finally { sendBusy = false; }
}
async function sendMessageInner(kind, body, mediaPath) {
  if (currentChannel) {
    if (kind !== 'text') throw new Error('Channels take text posts only for now.');
    const { error } = await sb.from('channel_posts').insert({
      channel_id: currentChannel.id, author_id: me.id, body
    });
    if (error) throw new Error(/row-level|policy/i.test(error.message)
      ? 'Only the channel owner can post here.' : error.message);
    return loadChannelPosts();
  }
  if (!currentChat) throw new Error('Pick a chat first.');
  if (kind === 'text' && window.irReplyPrefix) body = irReplyPrefix() + body;
  const row = {
    conversation_id: currentChat.id, sender_id: me.id,
    kind, body, media_path: mediaPath || null
  };
  if (window.irReplyToId) row.reply_to = irReplyToId();
  const timerSec = window.irTimerFor ? irTimerFor(currentChat) : 0;
  if (timerSec) row.expires_at = new Date(Date.now() + timerSec * 1000).toISOString();
  let { error } = await sb.from('messages').insert(row);
  if (error && (row.expires_at || row.reply_to)) { delete row.expires_at; delete row.reply_to; ({ error } = await sb.from('messages').insert(row)); }
  if (error) throw error;
  if (window.irAfterSend) irAfterSend(kind, body);
  await loadMessages();
  refresh();
}
window.sendMessage = sendMessage;

$('sendMsg').onclick = async () => {
  const text = $('messageText').value.trim();
  if (!text) return;
  try {
    await sendMessage('text', text);
    $('messageText').value = ''; $('messageText').dispatchEvent(new Event('input'));
  } catch (e) { showError(e); }
};
$('messageText').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('sendMsg').click();
});

// ------------------------------------------------------- photo/voice/etc
const STICKERS = ['😀', '😂', '❤️', '👍', '🙏', '🎉', '😢', '🔥', '🌹', '👏'];
$('stickers').innerHTML = STICKERS.map(s =>
  `<button class="ghost" onclick="sendSticker('${s}')">${s}</button>`).join(' ');
window.sendSticker = s => sendMessage('sticker', s).catch(showError);
$('stickerBtn').onclick = () => setShown($('stickers'), $('stickers').hidden, 'flex');

async function uploadMedia(blob, ext, kind, label) {
  if (blob.size > 10 * 1024 * 1024) throw new Error('File is too big (max 10 MB).');
  const path = `${me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`;
  const { error } = await sb.storage.from('media')
    .upload(path, blob, { contentType: blob.type || undefined });
  if (error) throw error;
  await sendMessage(kind, label, path);
}

$('photoBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = () => {
  const f = $('fileInput').files[0];
  if (!f) return;
  const ext = (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  (window.irCompressImage ? irCompressImage(f) : Promise.resolve(f))
    .then(blob => uploadMedia(blob, blob.type === 'image/jpeg' ? 'jpg' : (ext || 'jpg'), 'image', f.name))
    .catch(showError);
  $('fileInput').value = '';
};

$('locationBtn').onclick = () => navigator.geolocation.getCurrentPosition(
  pos => sendMessage('location', `${pos.coords.latitude},${pos.coords.longitude}`).catch(showError),
  () => showError(new Error('Location not allowed.')));

let recorder = null, recChunks = [];
$('voiceMsgBtn').onclick = async () => {
  if (recorder && recorder.state === 'recording') {
    recorder.stop();
    $('voiceMsgBtn').classList.remove('recording');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    recChunks = [];
    recorder.ondataavailable = e => recChunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const type = recorder.mimeType || 'audio/webm';
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      uploadMedia(new Blob(recChunks, { type }), ext, 'voice', 'Voice message')
        .catch(showError);
    };
    recorder.start();
    $('voiceMsgBtn').classList.add('recording');
  } catch {
    showError(new Error('Microphone not allowed.'));
  }
};

// ------------------------------------------------- status (stories) + channels
// Updates tab = Status on top, Channels below (Ismail 2026-12-31).
let storiesData = [], storyIndex = 0, storyTimer = null, storyFile = null;
async function loadStoriesChannels() {
  if (!me) return;
  try {
    let storyRes = await sb.from('stories')
      .select('id,user_id,body,media_path,created_at, author:profiles!stories_user_id_fkey(id,username,display_name,settings)')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false }).limit(50);
    if (storyRes.error) storyRes = await sb.from('stories')
      .select('id,user_id,body,media_path,created_at, author:profiles!stories_user_id_fkey(id,username,display_name)')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false }).limit(50);
    storiesData = (storyRes.data || []).filter(st =>
      !window.irStatusVisible || irStatusVisible(st.author));
    const mine = storiesData.filter(st => st.user_id === me.id);
    const photo = myPhoto();
    // Own status views (story_views table; 0 until supabase/status-views.sql runs)
    let myViews = 0;
    if (mine.length) {
      try {
        const { data: vs } = await sb.from('story_views')
          .select('story_id,viewer_id').in('story_id', mine.map(st => st.id));
        const seen = new Set((vs || []).map(v => v.story_id + ':' + v.viewer_id));
        myViews = seen.size;
      } catch {}
    }
    window.__irMyStatusViews = myViews;
    const addRow = `
      <div class="item clickable add-status" onclick="openAddStatusSheet()">
       <span class="add-status-av">${photo ? `<img src="${esc(photo)}" alt="">` : `<span class="person-ic"><span class="ir-ic" data-ic="contact"></span></span>`}<span class="story-plus">+</span></span>
       <span class="grow"><span class="name">Add status</span>
       <span class="preview" style="display:block">${mine.length ? 'Tap to add more' : 'Last photo you took?'}</span></span>
      </div>`;
    const myStatus = mine.length ? `
      <div class="item clickable my-status" onclick="openStory(${storiesData.indexOf(mine[0])})">
       <span class="status-ring add-status-av">${photo ? `<img src="${esc(photo)}" alt="">` : avatarHtml(nameOf(me))}<span class="story-plus" onclick="event.stopPropagation();openAddStatusSheet()">+</span></span>
       <span class="grow"><span class="name">My status</span>
       <span class="preview" style="display:block">👁 ${myViews} view${myViews === 1 ? '' : 's'} · ${fmtTime(mine[0].created_at)}</span></span>
      </div>` + addRow : addRow;
    const others = storiesData.filter(st => st.user_id !== me.id);
    const seenAuthors = new Set(); const uniq = others.filter(st => !seenAuthors.has(st.user_id) && seenAuthors.add(st.user_id));
    $('stories').innerHTML = myStatus + uniq.map(st => {
      const i = storiesData.indexOf(st);
      return `
      <div class="item clickable" onclick="openStory(${i})">
       <span class="status-ring">${avatarHtml(nameOf(st.author))}</span>
       <span class="grow"><span class="name">${esc(nameOf(st.author))}</span>
       <span class="preview" style="display:block">${fmtTime(st.created_at)}</span></span>
      </div>`;
    }).join('');
  
    const [{ data: chs }, { data: mems }] = await Promise.all([
      sb.from('channels').select('id,name,description,owner_id')
        .order('created_at', { ascending: false }).limit(50),
      sb.from('channel_members').select('channel_id,user_id')
    ]);
    channels = (chs || []).map(c => ({
      ...c,
      memberCount: (mems || []).filter(m => m.channel_id === c.id).length,
      joined: (mems || []).some(m => m.channel_id === c.id && m.user_id === me.id)
    }));
    $('channels').innerHTML = channels.map(c => `
      <div class="item">${avatarHtml(c.name)}
      <span class="grow"><span class="name">${esc(c.name)}</span>
      <span class="preview" style="display:block">${c.memberCount} member${c.memberCount === 1 ? '' : 's'}${c.owner_id === me.id ? ' · Your channel' : ''}</span></span>
      <span class="actions">
       ${c.joined ? `<button class="small primary" onclick="openChannel('${c.id}')">Open</button>`
                  : `<button class="small primary" onclick="joinChannel('${c.id}')">Join</button>`}
      </span></div>`).join('') || '<p class="empty">No channels yet.</p>';
  } catch (e) { showError(e); }
}

// ---- Status composer (WhatsApp-like full screen, IR Call own design) ----
let storyBg = '#0b7a6e', storyFont = 'sans', storyPrivacy = 'friends';
const STORY_BGS = ['#0b7a6e','#7c3aed','#db2777','#ea580c','#2563eb','#111827','#b45309','#047857','#be123c','#4338ca'];
const STORY_FONTS = { sans:'system-ui,sans-serif', serif:'Georgia,serif', bold:'system-ui,sans-serif', mono:'ui-monospace,monospace' };
let storyMusic = '';
function storyStylePrefix() {
  const m = storyMusic ? `;music=${storyMusic}` : '';
  return storyFile ? (storyMusic ? `[[music=${storyMusic}]]` : '')
    : `[[bg=${storyBg};font=${storyFont}${m}]]`;
}
function paintStoryComposer() {
  const stage = $('storyStage'); if (!stage) return;
  const text = $('storyText').value;
  stage.style.background = storyFile ? '#000' : storyBg;
  const big = $('storyBigText');
  big.textContent = text || 'Tap to type status';
  big.style.fontFamily = STORY_FONTS[storyFont];
  big.style.fontWeight = storyFont === 'bold' ? '800' : '600';
  big.style.opacity = text ? '1' : '.75';
  document.querySelectorAll('.story-bg-dot').forEach(d =>
    d.classList.toggle('sel', d.dataset.bg === storyBg));
  document.querySelectorAll('.story-font-btn').forEach(d =>
    d.classList.toggle('sel', d.dataset.font === storyFont));
  const pv = $('storyPrivacyBtn');
  if (pv) pv.innerHTML = (window.IRIcon ? IRIcon('group',20) : '') + '<span>' + ({friends:'My friends',everyone:'Everyone',nobody:'Only me'}[storyPrivacy] || 'My friends') + '</span>';
}
window.openStoryComposer = (mode) => {
  $('storyComposer').hidden = false;
  $('storyMsg').textContent = '';
  storyPrivacy = (window.IRSettings && IRSettings.get('statusPrivacy')) || 'friends';
  paintStoryComposer();
  if (mode === 'camera') $('storyCamera').click();
  else if (mode === 'gallery') $('storyFile').click();
  else setTimeout(() => $('storyText').focus(), 60);
};
function closeStoryComposer() {
  $('storyComposer').hidden = true;
  const cam = $('storyCamVideo');
  if (cam && cam.srcObject) { cam.srcObject.getTracks().forEach(t => t.stop()); cam.srcObject = null; cam.hidden = true; }
}
$('storyComposerBack').onclick = closeStoryComposer;
$('channelsBack').onclick = () => { $('channelsView').hidden = true; };
document.querySelectorAll('.story-bg-dot').forEach(d =>
  d.onclick = () => { storyBg = d.dataset.bg; paintStoryComposer(); });
document.querySelectorAll('.story-font-btn').forEach(d =>
  d.onclick = () => { storyFont = d.dataset.font; paintStoryComposer(); });
$('storyText').addEventListener('input', paintStoryComposer);
$('storyPrivacyBtn').onclick = () => {
  storyPrivacy = storyPrivacy === 'friends' ? 'everyone'
    : storyPrivacy === 'everyone' ? 'nobody' : 'friends';
  if (window.IRSettings) IRSettings.set('statusPrivacy', storyPrivacy);
  paintStoryComposer();
};
$('storyLiveCam').onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    const cam = $('storyCamVideo');
    cam.srcObject = stream; cam.hidden = false;
    $('storyStage').style.background = '#000';
    $('storySnap').hidden = false;
  } catch { $('storyCamera').click(); }
};
$('storySnap').onclick = () => {
  const cam = $('storyCamVideo'); if (!cam.videoWidth) return;
  const cv = document.createElement('canvas');
  cv.width = cam.videoWidth; cv.height = cam.videoHeight;
  cv.getContext('2d').drawImage(cam, 0, 0);
  cv.toBlob(b => {
    pickStoryFile(new File([b], 'status.jpg', { type: 'image/jpeg' }));
    closeStoryCamOnly();
  }, 'image/jpeg', 0.9);
};
function closeStoryCamOnly() {
  const cam = $('storyCamVideo');
  if (cam.srcObject) cam.srcObject.getTracks().forEach(t => t.stop());
  cam.srcObject = null; cam.hidden = true; $('storySnap').hidden = true;
}
function pickStoryFile(file) {
  storyFile = file || null;
  const prev = $('storyMediaPrev');
  if (!file) { prev.innerHTML = ''; prev.hidden = true; paintStoryComposer(); return; }
  const url = URL.createObjectURL(file);
  prev.hidden = false;
  prev.innerHTML = file.type.startsWith('video/')
    ? `<video src="${url}" controls playsinline></video>`
    : file.type.startsWith('audio/')
    ? `<div class="story-voice-wrap"><span class="as-circle">♪</span><audio src="${url}" controls></audio></div>`
    : `<img src="${url}" alt="Status preview">`;
  $('storyStage').style.background = '#000';
}
$('storyCamera').onchange = () => pickStoryFile($('storyCamera').files[0]);
$('storyFile').onchange = () => pickStoryFile($('storyFile').files[0]);
$('storyClearMedia').onclick = () => {
  pickStoryFile(null); $('storyCamera').value = ''; $('storyFile').value = '';
};

$('postStory').onclick = async () => {
  const caption = $('storyText').value.trim();
  if (!caption && !storyFile) {
    $('storyMsg').textContent = 'Write something or add a photo/video first.';
    return;
  }
  $('postStory').disabled = true;
  try {
    let mediaPath = null;
    if (storyFile) {
      if (storyFile.size > 10 * 1024 * 1024) throw new Error('File is too big (max 10 MB).');
      const ext = (storyFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
      mediaPath = `${me.id}/story-${Date.now()}.${ext || 'jpg'}`;
      const { error } = await sb.storage.from('media')
        .upload(mediaPath, storyFile, { contentType: storyFile.type || undefined });
      if (error) throw error;
    }
    const body = storyStylePrefix() + caption;
    const { error } = await sb.from('stories')
      .insert({ user_id: me.id, body, media_path: mediaPath });
    if (error) throw error;
    $('storyText').value = ''; storyMusic = '';
    pickStoryFile(null);
    $('storyCamera').value = ''; $('storyFile').value = '';
    closeStoryComposer();
    showTab('Updates');
    await loadStoriesChannels();
  } catch (e) {
    $('storyMsg').textContent = e.message;
  } finally {
    $('postStory').disabled = false;
  }
};

window.openStory = async index => {
  if (!storiesData.length) return;
  storyIndex = Math.max(0, Math.min(index, storiesData.length - 1));
  const st = storiesData[storyIndex];
  $('storyViewer').hidden = false;
  $('storyViewerName').textContent = nameOf(st.author);
  $('storyViewerTime').textContent = fmtTime(st.created_at);
  $('storyViewerAvatar').outerHTML =
    avatarHtml(nameOf(st.author)).replace('class="avatar"', 'id="storyViewerAvatar" class="avatar"');
  $('storyReply').value = '';
  $('storyReply').placeholder = st.user_id === me.id
    ? 'Your status' : 'Reply to ' + nameOf(st.author) + '…';
  $('storyReplyBar').style.display = st.user_id === me.id ? 'none' : 'flex';
  const viewsBar = $('storyViewsBar');
  if (viewsBar) {
    viewsBar.hidden = st.user_id !== me.id;
    if (st.user_id === me.id) {
      viewsBar.textContent = '👁 … views';
      try {
        const { data: vs } = await sb.from('story_views')
          .select('viewer_id').eq('story_id', st.id);
        const n = new Set((vs || []).map(v => v.viewer_id)).size;
        viewsBar.textContent = '👁 ' + n + ' view' + (n === 1 ? '' : 's');
      } catch { viewsBar.textContent = '👁 0 views'; }
    } else {
      // Record my view of someone else's status (ignore if table not set up yet)
      try { await sb.from('story_views').upsert(
        { story_id: st.id, viewer_id: me.id },
        { onConflict: 'story_id,viewer_id', ignoreDuplicates: true }); } catch {}
    }
  }
  let stBody = st.body || '', stStyle = '', stMusic = '';
  const sm = stBody.match(/^\[\[(?:bg=([^;\]]+);font=(\w+)(?:;music=(\w+))?|music=(\w+))\]\]([\s\S]*)$/);
  if (sm) { stBody = sm[5]; stMusic = sm[3] || sm[4] || '';
    if (sm[1]) stStyle = ` style="background:${esc(sm[1])};font-family:${{sans:'system-ui',serif:'Georgia,serif',bold:'system-ui',mono:'monospace'}[sm[2]] || 'system-ui'};${sm[2]==='bold'?'font-weight:800':''}"`; }
  let inner = stBody ? `<div class="story-text"${st.media_path ? '' : stStyle}>${esc(stBody)}</div>` : '';
  if (st.media_path) {
    const url = await signedUrl(st.media_path);
    const isVideo = /\.(mp4|mov|m4v)$/i.test(st.media_path) || (/\.webm$/i.test(st.media_path) && !/voice-/.test(st.media_path));
    const isAudio = /\.(webm|m4a|mp3|ogg|wav|aac)$/i.test(st.media_path) && !isVideo;
    inner = (url
      ? (isAudio
        ? `<div class="story-voice-wrap"><span class="as-circle"><svg viewBox="0 0 24 24" width="44" height="44" fill="currentColor"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0h-2a4 4 0 0 1-8 0z"/><path d="M11 17h2v4h-2z"/></svg></span><audio src="${esc(url)}" autoplay controls></audio></div>`
        : isVideo
        ? `<video src="${esc(url)}" autoplay controls playsinline></video>`
        : `<img src="${esc(url)}" alt="Status">`)
      : '<div class="story-text">Media</div>') + inner;
  }
  if (stMusic && window.STATUS_MUSIC && STATUS_MUSIC[stMusic])
    inner += `<div class="story-music-tag">♪ ${esc(STATUS_MUSIC[stMusic].label)}</div>`;
  $('storyViewerBody').innerHTML = inner || '<div class="story-text">Status</div>';
  if (window.statusMusicPlay) statusMusicPlay(stMusic);
  const bar = $('storyProgress');
  bar.style.transition = 'none'; bar.style.width = '0%';
  requestAnimationFrame(() => {
    bar.style.transition = 'width 5s linear'; bar.style.width = '100%';
  });
  clearTimeout(storyTimer);
  storyTimer = setTimeout(() => {
    if (storyIndex < storiesData.length - 1) openStory(storyIndex + 1);
    else closeStoryViewer();
  }, 5000);
};
function closeStoryViewer() {
  if (window.statusMusicStop) statusMusicStop();
  clearTimeout(storyTimer);
  $('storyViewer').hidden = true;
}
$('storyViewerClose').onclick = closeStoryViewer;
$('storyViewerBody').onclick = e => {
  if (e.target.closest('video')) return;
  const r = $('storyViewerBody').getBoundingClientRect();
  if (e.clientX - r.left < r.width / 3) {
    if (storyIndex > 0) openStory(storyIndex - 1);
  } else if (storyIndex < storiesData.length - 1) openStory(storyIndex + 1);
  else closeStoryViewer();
};
$('storyReplySend').onclick = async () => {
  const text = $('storyReply').value.trim();
  const st = storiesData[storyIndex];
  if (!text || !st || st.user_id === me.id) return;
  try {
    const { data, error } = await sb.rpc('create_direct_conversation', { other_id: st.user_id });
    if (error) throw error;
    const { error: mErr } = await sb.from('messages').insert({
      conversation_id: data, sender_id: me.id, kind: 'text',
      body: '↩ Status reply: ' + text
    });
    if (mErr) throw mErr;
    closeStoryViewer();
    await refresh();
    openChat(data);
  } catch (e) { showError(e); }
};

// ---- Add status bottom sheet: Text / Music / Voice + gallery ----
// Own generated music tracks (WebAudio melodies, no copyrighted audio).
const STATUS_MUSIC = {
  sunrise: { label: 'Sunrise Melody', type: 'triangle', notes: [[261.63,0,.5],[329.63,.5,.5],[392,1,.5],[523.25,1.5,.9],[392,2.5,.5],[440,3,.5],[523.25,3.5,1.1]] },
  river:   { label: 'River Flow', type: 'sine', notes: [[293.66,0,.8],[369.99,.7,.8],[440,1.4,.8],[369.99,2.1,.8],[293.66,2.8,.8],[246.94,3.5,1.2]] },
  happyDay:{ label: 'Happy Day', type: 'sine', notes: [[523.25,0,.3],[659.25,.32,.3],[783.99,.64,.3],[1046.5,.96,.5],[783.99,1.55,.3],[880,1.87,.3],[783.99,2.19,.7]] },
  nightSky:{ label: 'Night Sky', type: 'sine', notes: [[440,0,1.1],[523.25,.9,1.1],[659.25,1.8,1.3],[587.33,3,1.1],[440,4,1.5]] },
  garden:  { label: 'Garden Breeze', type: 'triangle', notes: [[329.63,0,.45],[392,.45,.45],[493.88,.9,.45],[587.33,1.35,.7],[493.88,2.1,.45],[392,2.55,.45],[329.63,3,.9]] },
  celebration:{ label: 'Celebration', type: 'triangle', notes: [[392,0,.28],[523.25,.3,.28],[659.25,.6,.28],[783.99,.9,.5],[659.25,1.5,.28],[783.99,1.8,.28],[1046.5,2.1,.8]] }
};
window.STATUS_MUSIC = STATUS_MUSIC;
let asCtx = null, asMusicTimer = null, asPlaying = '';
function asAudio() {
  if (!asCtx) asCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (asCtx.state === 'suspended') asCtx.resume();
  return asCtx;
}
function asPlayOnce(id, vol) {
  const m = STATUS_MUSIC[id]; if (!m) return 0;
  const ctx = asAudio(), t0 = ctx.currentTime + 0.03;
  m.notes.forEach(([f, st, dur]) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = m.type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + st);
    g.gain.exponentialRampToValueAtTime(vol || 0.32, t0 + st + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + st + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + st); o.stop(t0 + st + dur + 0.05);
  });
  return Math.max(...m.notes.map(n => n[1] + n[2]));
}
window.statusMusicStop = () => { clearInterval(asMusicTimer); asMusicTimer = null; asPlaying = ''; };
window.statusMusicPlay = id => {
  statusMusicStop();
  if (!id || !STATUS_MUSIC[id]) return;
  asPlaying = id;
  const dur = asPlayOnce(id, 0.3);
  asMusicTimer = setInterval(() => { if (asPlaying === id) asPlayOnce(id, 0.3); }, (dur + 0.4) * 1000);
};

let asMode = '', asFiles = [], asSelected = new Set(), asMulti = false;
window.openAddStatusSheet = () => {
  $('addStatusSheet').hidden = false;
  asRenderMusic(); asRenderGrid();
};
window.closeAddStatusSheet = () => {
  $('addStatusSheet').hidden = true;
  if (asVoiceRec && asVoiceRec.state === 'recording') asVoiceRec.stop();
  if (!storyMusic) statusMusicStop();
};
window.asChoose = mode => {
  asMode = mode;
  document.querySelectorAll('.as-opt').forEach(b => b.classList.remove('sel'));
  $('asMusicPanel').hidden = mode !== 'music';
  $('asVoicePanel').hidden = mode !== 'voice';
  if (mode === 'text') { closeAddStatusSheet(); openStoryComposer('text'); return; }
  if (mode === 'music') $('asOptMusic').classList.add('sel');
  asRenderGrid();
};
function asRenderMusic() {
  $('asMusicList').innerHTML = Object.entries(STATUS_MUSIC).map(([id, m]) => `
   <button type="button" class="as-track ${storyMusic === id ? 'sel' : ''}" onclick="asPickMusic('${id}')">
    <span class="as-note">♪</span>
    <span class="grow"><b>${esc(m.label)}</b><small>${storyMusic === id ? 'Selected — plays in your status' : 'Tap to hear & select'}</small></span>
    <span>${storyMusic === id ? '✓' : '▶'}</span></button>`).join('');
}
window.asPickMusic = id => {
  storyMusic = storyMusic === id ? '' : id;
  asRenderMusic();
  if (storyMusic) statusMusicPlay(id); else statusMusicStop();
  $('asMusicHint').textContent = storyMusic
    ? 'Music added. Now pick a photo below, or tap Text.'
    : 'Pick a track, then choose a photo below — or tap Text for a music text status.';
};
window.asToggleMulti = () => {
  asMulti = !asMulti;
  $('asMultiBtn').classList.toggle('on', asMulti);
  if (!asMulti && asSelected.size > 1) {
    const first = [...asSelected][0]; asSelected = new Set([first]);
  }
  asRenderGrid();
};
function asRenderGrid() {
  const grid = $('asGrid'); if (!grid) return;
  const filter = ($('asFilter') || {}).value || 'all';
  const camTile = `<button type="button" class="as-tile" onclick="document.getElementById('asCamFile').click()">
    <span class="as-cam-ic"><svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zm8 2a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/></svg></span>Camera</button>`;
  const galTile = `<button type="button" class="as-tile" onclick="document.getElementById('asFiles').click()">
    <span class="as-cam-ic"><svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="10" r="1.8" fill="#fff"/><path d="M5 17l4.5-4.5 3 3L16 12l3 3v2a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" fill="#fff"/></svg></span>Gallery</button>`;
  const tiles = asFiles.map((f, i) => {
    if (filter !== 'all' && !f.type.startsWith(filter + '/')) return '';
    const sel = asSelected.has(i);
    const order = sel ? [...asSelected].indexOf(i) + 1 : '';
    const media = f.type.startsWith('video/')
      ? `<video src="${f._url}" muted playsinline preload="metadata"></video><span class="as-vid-badge">▶ Video</span>`
      : `<img src="${f._url}" alt="">`;
    return `<button type="button" class="as-tile ${sel ? 'sel' : ''}" onclick="asTapFile(${i})">${media}${sel ? `<span class="as-check">${asMulti ? order : '✓'}</span>` : ''}</button>`;
  }).join('');
  grid.innerHTML = camTile + tiles + galTile;
  $('asSelCount').textContent = asSelected.size ? asSelected.size + ' selected' : '';
  $('asNext').hidden = !asSelected.size;
  $('asNext').textContent = 'Next ›';
}
window.asRenderGrid = asRenderGrid;
window.asTapFile = i => {
  if (asMulti) {
    if (asSelected.has(i)) asSelected.delete(i);
    else asSelected.add(i);
    asRenderGrid();
  } else {
    asSelected = new Set([i]); asNext();
  }
};
$('asFiles').onchange = () => {
  [...$('asFiles').files].forEach(f => { f._url = URL.createObjectURL(f); asFiles.unshift(f); });
  $('asFiles').value = '';
  if (asFiles.length && !asMulti) asSelected = new Set([0]);
  asRenderGrid();
};
$('asCamFile').onchange = () => {
  const f = $('asCamFile').files[0]; $('asCamFile').value = '';
  if (!f) return;
  f._url = URL.createObjectURL(f); asFiles.unshift(f);
  asSelected = new Set([0]); asNext();
};
window.asNext = async () => {
  const picked = [...asSelected].map(i => asFiles[i]).filter(Boolean);
  if (!picked.length) return;
  closeAddStatusSheet();
  openStoryComposer('media');
  pickStoryFile(picked[0]);
  if (picked.length > 1)
    $('storyMsg').textContent = 'First photo added.';
};

// Voice status recording
let asVoiceRec = null, asVoiceChunks = [], asVoiceBlob = null, asVoiceTimer = null, asVoiceStart = 0;
window.asVoiceToggle = async () => {
  if (asVoiceRec && asVoiceRec.state === 'recording') { asVoiceRec.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    asVoiceChunks = []; asVoiceBlob = null;
    asVoiceRec = new MediaRecorder(stream);
    asVoiceRec.ondataavailable = e => { if (e.data.size) asVoiceChunks.push(e.data); };
    asVoiceRec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      clearInterval(asVoiceTimer);
      asVoiceBlob = new Blob(asVoiceChunks, { type: asVoiceRec.mimeType || 'audio/webm' });
      const prev = $('asVoicePrev');
      prev.src = URL.createObjectURL(asVoiceBlob); prev.hidden = false;
      $('asVoicePost').hidden = false;
      $('asVoiceBtn').classList.remove('rec');
      $('asVoiceState').textContent = 'Recorded. Listen, then use it.';
    };
    asVoiceRec.start();
    asVoiceStart = Date.now();
    $('asVoiceBtn').classList.add('rec');
    $('asVoiceState').textContent = 'Recording… tap to stop';
    $('asVoicePost').hidden = true; $('asVoicePrev').hidden = true;
    asVoiceTimer = setInterval(() => {
      const s = Math.floor((Date.now() - asVoiceStart) / 1000);
      $('asVoiceTime').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (s >= 60 && asVoiceRec.state === 'recording') asVoiceRec.stop();
    }, 250);
  } catch { $('asVoiceState').textContent = 'Microphone not allowed.'; }
};
window.asVoiceUse = () => {
  if (!asVoiceBlob) return;
  const ext = /mp4|m4a/.test(asVoiceBlob.type) ? 'm4a' : 'webm';
  const file = new File([asVoiceBlob], 'voice-status.' + ext, { type: asVoiceBlob.type });
  closeAddStatusSheet();
  openStoryComposer('media');
  pickStoryFile(file);
  $('storyMsg').textContent = 'Voice status ready — tap send to post.';
};

// Green + button group options: existing groups in Select contact +
// Communities options sheet (open group / create group / community).
function groupRowHtml(g) {
  return `<div class="item clickable" onclick="closeGroupOptions();openChat('${g.id}')">
   ${avatarHtml(chatName(g), undefined, groupPhoto(g))}
   <span class="grow"><span class="name">${esc(chatName(g))}</span>
   <span class="preview" style="display:block">${(g.memberProfiles || []).length} members</span></span></div>`;
}
window.renderContactGroups = () => {
  const el = $('contactGroups'); if (!el) return;
  const groups = conversations.filter(c => c.type === 'group');
  el.innerHTML = groups.map(groupRowHtml).join('') ||
    '<p class="empty">No groups yet. Tap New group above to create one.</p>';
};
window.openCommunityOptions = () => {
  const groups = conversations.filter(c => c.type === 'group');
  $('groupOptionsList').innerHTML = groups.map(groupRowHtml).join('') ||
    '<p class="empty">No groups yet. Create one above.</p>';
  $('groupOptionsSheet').hidden = false;
};
window.closeGroupOptions = () => { $('groupOptionsSheet').hidden = true; };

$('createChannel').onclick = async () => {
  const { error } = await sb.rpc('create_channel', {
    channel_name: $('channelName').value, channel_description: ''
  });
  if (error) return showError(error);
  $('channelName').value = '';
  loadStoriesChannels();
};

window.joinChannel = async id => {
  const { error } = await sb.from('channel_members')
    .insert({ channel_id: id, user_id: me.id });
  if (error && !/duplicate|unique/i.test(error.message)) return showError(error);
  await loadStoriesChannels();
  openChannel(id);
};

window.openChannel = async (id, opts) => {
  currentChat = null;
  if (window.irClearReply) irClearReply();
  // Channel posts are text-only for now: hide media buttons that cannot work.
  ['attachBtn','cameraBtn','emojiBtn','micBtn'].forEach(i => { const b = $(i); if (b) b.hidden = true; });
  currentChannel = channels.find(c => c.id === id) || { id, name: 'Channel' };
  $('chatTitle').textContent = currentChannel.name;
  $('chatStatus').textContent = 'Channel';
  $('chatAvatar').outerHTML =
    avatarHtml(currentChannel.name).replace('class="avatar"', 'id="chatAvatar" class="avatar"');
  $('voiceCallBtn').hidden = $('videoCallBtn').hidden = true;
  setShown($('stickers'), false);
  setShown($('attachRow'), false);
  setShown($('viewChat'), true, 'flex');
  document.body.classList.add('chat-open');
  if (!(opts && opts.fromPop)) pushNav({ view: currentTab, chat: true, channelId: id });
  loadChannelPosts();
};

async function loadChannelPosts() {
  if (!currentChannel) return;
  const { data, error } = await sb.from('channel_posts')
    .select('id,body,created_at').eq('channel_id', currentChannel.id)
    .order('created_at', { ascending: false }).limit(200);
  if (error) return showError(error);
  $('messages').innerHTML = (data || []).slice().reverse().map(p =>
    `<div class="msg"><small>${esc(currentChannel.name)}</small>${esc(p.body)}
     <span class="mtime">${fmtTime(p.created_at)}</span></div>`
  ).join('') || '<p class="empty">No posts yet.</p>';
  $('messages').scrollTop = $('messages').scrollHeight;
  }

// ---------------------------------------------------------------- realtime
function subscribeRealtime() {
  sb.channel('irvoice-db')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' },
      payload => {
        const m = payload.new;
        if (currentChat && m.conversation_id === currentChat.id
            && m.sender_id !== me.id) loadMessages();
        // Notification sound: not for own messages, not while that
        // chat is open on screen; group gets its own chime.
        if (m.sender_id !== me.id && window.irNotifySound) {
          const openHere = currentChat && m.conversation_id === currentChat.id
            && !document.hidden;
          if (!openHere) {
            const conv = conversations.find(c => c.id === m.conversation_id);
            irNotifySound(conv && conv.type === 'group' ? 'group' : 'message', m.conversation_id);
          }
        }
        refresh();
      })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' },
      payload => {
        if (currentChat && payload.new.conversation_id === currentChat.id) loadMessages();
        refresh();
      })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests' },
      () => refresh())
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stories' },
      payload => {
        loadStoriesChannels();
        if (payload.new && payload.new.user_id !== me.id && window.irNotifySound)
          irNotifySound('status');
      })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'channel_posts' },
      payload => {
        if (currentChannel && payload.new.channel_id === currentChannel.id) loadChannelPosts();
      })
    .subscribe();
  // presence dots refresh
  setInterval(() => { if (me) refresh(); }, 60000);
}


// ------------------------------------------------------------- typing
let typingChannel = null, typingTimer = null, lastTypingSent = 0;
function subscribeTyping() {
  if (typingChannel) { sb.removeChannel(typingChannel); typingChannel = null; }
  if (!currentChat) return;
  const convId = currentChat.id;
  typingChannel = sb.channel('typing-' + convId, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      if (!currentChat || currentChat.id !== convId || payload.from === me.id) return;
      const prev = $('chatStatus').textContent;
      $('chatStatus').textContent = (payload.name || 'Someone') + ' is typing…';
      if (!$('typingBubble')) {
        const b = document.createElement('div');
        b.id = 'typingBubble';
        b.className = 'typing-bubble';
        b.textContent = '•••';
        $('messages').appendChild(b);
        $('messages').scrollTop = $('messages').scrollHeight;
      }
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => {
        const b = $('typingBubble'); if (b) b.remove();
        if (currentChat && currentChat.id === convId) openChatStatusOnly();
      }, 2500);
    })
    .subscribe();
}
function openChatStatusOnly() {
  if (!currentChat) return;
  if (currentChat.type === 'group') {
    const names = (currentChat.memberProfiles || []).map(u => nameOf(u));
    $('chatStatus').textContent = names.length + ' members · ' + names.join(', ') + '  (tap for group info)';
  } else {
    const other = (currentChat.memberProfiles || []).find(u => u.id !== me.id);
    $('chatStatus').textContent = other
      ? (window.irPresenceText ? irPresenceText(other)
        : (isOnline(other) ? 'online' : (other.last_seen ? 'last seen ' + fmtTime(other.last_seen) : 'offline'))) : '';
  }
}
$('messageText').addEventListener('input', () => {
  if (!typingChannel || !currentChat) return;
  const now = Date.now();
  if (now - lastTypingSent < 1500) return;
  lastTypingSent = now;
  typingChannel.send({ type: 'broadcast', event: 'typing',
    payload: { from: me.id, name: nameOf(me) } }).catch(() => {});
});

// ------------------------------------------------------------- group info
function groupIsAdmin(c) {
  if (!c) return false;
  if (c.created_by === me.id) return true;
  const mine = (c.memberProfiles || []).find(u => u.id === me.id);
  return !!(mine && mine.role === 'admin');
}

function openGroupInfo() {
  if (!currentChat || currentChat.type !== 'group') return;
  renderGroupInfo();
  $('groupInfo').hidden = false;
}
function closeGroupInfo() { $('groupInfo').hidden = true; }
$('groupInfoBack').onclick = closeGroupInfo;
document.addEventListener('click', e => {
  if (!e.target.closest('#chatbar')) return;
  if (e.target.closest('.chat-head-text') || e.target.closest('#chatAvatar')) {
    if (currentChat && currentChat.type === 'group') openGroupInfo();
    else openContactInfo();
  }
});

function renderGroupInfo() {
  const c = currentChat;
  if (!c) return;
  const members = [...(c.memberProfiles || [])].sort((a, b) =>
    (b.id === c.created_by) - (a.id === c.created_by) ||
    ((b.role === 'admin') - (a.role === 'admin')) ||
    nameOf(a).localeCompare(nameOf(b)));
  const creator = members.find(u => u.id === c.created_by);
  const admin = groupIsAdmin(c);
  const gPhoto = groupPhoto(c);
  $('groupAvatar').outerHTML =
    avatarHtml(chatName(c), undefined, gPhoto)
      .replace('class="avatar"', 'id="groupAvatar" class="avatar call-avatar"');
  const head = document.querySelector('.group-head');
  if (head) {
    head.style.backgroundImage = gPhoto
      ? `linear-gradient(rgba(0,0,0,.35),rgba(0,0,0,.35)),url("${gPhoto}")` : '';
    head.style.backgroundSize = 'cover';
    head.style.backgroundPosition = 'center';
    head.style.color = gPhoto ? '#fff' : '';
  }
  $('groupPhotoRow').style.display = admin ? '' : 'none';
  $('groupNameBig').textContent = chatName(c);
  $('groupMeta').textContent = 'Group · ' + members.length + ' members';
  $('groupCreated').textContent = creator
    ? 'Created by ' + nameOf(creator) +
      (c.created_at ? ' · ' + new Date(c.created_at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }) : '')
    : '';
  $('groupMembersTitle').textContent = members.length + ' members';
  $('groupAddRow').style.display = admin ? '' : 'none';
  $('groupMembersList').innerHTML = members.map(u => {
    const isCreator = u.id === c.created_by;
    const isAdm = isCreator || u.role === 'admin';
    const badges = (isCreator ? '<span class="role-badge creator">Creator</span> ' : '') +
      (isAdm ? '<span class="role-badge">Admin</span>' : '');
    const actions = (admin && u.id !== me.id && !isCreator) ? `
      <span class="actions">
       <button class="small ghost" onclick="toggleAdmin('${u.id}',${u.role !== 'admin'})">${u.role === 'admin' ? 'Remove admin' : 'Make admin'}</button>
       <button class="small ghost" onclick="removeMember('${u.id}')">Remove</button>
      </span>` : '';
    return `<div class="item">${avatarHtml(nameOf(u), isOnline(u))}
      <span class="grow"><span class="name">${esc(nameOf(u))}${u.id === me.id ? ' (You)' : ''}</span>
      <span class="preview" style="display:block">@${esc(u.username || '')} · ${isOnline(u) ? 'Online' : 'Offline'}</span></span>
      ${badges}${actions}</div>`;
  }).join('');
  // add-participant picker (friends not in group)
  const memberIds = new Set(members.map(u => u.id));
  const candidates = friends.filter(u => !memberIds.has(u.id));
  $('groupAddList').innerHTML = candidates.length ? candidates.map(u => `
    <div class="item">${avatarHtml(nameOf(u), isOnline(u))}
     <span class="grow"><span class="name">${esc(nameOf(u))}</span>
     <span class="preview" style="display:block">@${esc(u.username || '')}</span></span>
     <button class="small primary" onclick="addGroupMember('${u.id}')">Add</button></div>`).join('')
    : '<p class="empty">All your friends are already in this group.</p>';
}

$('groupAddRow').onclick = () => {
  $('groupAddList').hidden = !$('groupAddList').hidden;
};
$('groupPhotoInput').onchange = async () => {
  const f = $('groupPhotoInput').files[0];
  if (!f || !currentChat || currentChat.type !== 'group') return;
  const msg = $('groupPhotoMsg');
  try {
    if (f.size > 10 * 1024 * 1024) throw new Error('Photo is too big (max 10 MB).');
    msg.textContent = 'Uploading group photo…';
    const ext = (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `${me.id}/group-${currentChat.id}-${Date.now()}.${ext || 'jpg'}`;
    const { error } = await sb.storage.from('media')
      .upload(path, f, { contentType: f.type || undefined });
    if (error) throw error;
    const url = await signedUrl(path, 31536000);
    const up = await sb.from('conversations')
      .update({ avatar_url: url }).eq('id', currentChat.id);
    if (up.error) {
      localStorage.setItem('ir_group_photo_' + currentChat.id, url);
      currentChat.avatar_url = url;
      msg.textContent = 'Photo saved on this phone. Run supabase/group-cover.sql once so everyone sees it.';
    } else {
      currentChat.avatar_url = url;
      msg.textContent = 'Group photo saved.';
    }
    renderGroupInfo();
    renderChats();
    $('chatAvatar').outerHTML =
      avatarHtml(chatName(currentChat), undefined, url)
        .replace('class="avatar"', 'id="chatAvatar" class="avatar"');
  } catch (e) {
    msg.textContent = e.message;
  } finally {
    $('groupPhotoInput').value = '';
  }
};

function groupInfoFail(e) {
  $('groupInfoError').textContent =
    /row-level|policy|role|column/i.test(e.message || '')
      ? 'Admin setting is not on yet. Run supabase/group-admin.sql once in Supabase, then try again.'
      : e.message;
}

window.addGroupMember = async userId => {
  const { error } = await sb.from('conversation_members')
    .insert({ conversation_id: currentChat.id, user_id: userId });
  if (error) return groupInfoFail(error);
  $('groupInfoError').textContent = '';
  await refresh();
  renderGroupInfo();
};
window.removeMember = async userId => {
  if (!confirm('Remove this member from the group?')) return;
  const { error } = await sb.from('conversation_members').delete()
    .eq('conversation_id', currentChat.id).eq('user_id', userId);
  if (error) return groupInfoFail(error);
  await refresh();
  renderGroupInfo();
};
window.toggleAdmin = async (userId, makeAdmin) => {
  const { error } = await sb.from('conversation_members')
    .update({ role: makeAdmin ? 'admin' : 'member' })
    .eq('conversation_id', currentChat.id).eq('user_id', userId);
  if (error) return groupInfoFail(error);
  await refresh();
  renderGroupInfo();
};
$('leaveGroup').onclick = async () => {
  if (!confirm('Leave this group?')) return;
  const { error } = await sb.from('conversation_members').delete()
    .eq('conversation_id', currentChat.id).eq('user_id', me.id);
  if (error) return groupInfoFail(error);
  closeGroupInfo();
  currentChat = null;
  setShown($('viewChat'), false);
  await refresh();
  showTab('Chats');
};


// ------------------------------------------------------------- settings
let settingsSection = null;
function pref(key, fallback) {
  const v = localStorage.getItem('ir_pref_' + key);
  return v === null ? fallback : v;
}
function setPref(key, v) { localStorage.setItem('ir_pref_' + key, String(v)); }
function applyPrefs() {
  document.body.classList.toggle('dark', pref('theme', 'light') === 'dark');
  const wall = pref('wallpaper', 'beige');
  $('viewChat').className = wall === 'beige' ? '' : 'wall-' + wall;
}
applyPrefs();

window.openSettings = section => {
  $('settingsView').hidden = false;
  if (section) openSettingsSection(section);
  else renderSettingsHome();
};
function closeSettings() { $('settingsView').hidden = true; settingsSection = null; }
$('settingsBack').onclick = () => {
  if (settingsSection) renderSettingsHome();
  else closeSettings();
};
$('headerAvatar').onclick = () => openSettings();
document.addEventListener('click', e => {
  if (e.target.closest('#myAvatar')) openSettings('profile');
});

const SETTINGS_ROWS = [
  ['profile', '<span class="ir-ic" data-ic="contact"></span>', 'Profile', 'Photo, name, username, bio'],
  ['account', '<span class="ir-ic" data-ic="key"></span>', 'Account', 'Phone, email, password'],
  ['privacy', '<span class="ir-ic" data-ic="lock"></span>', 'Privacy', 'Last seen, photo, blocked'],
  ['chats', '<span class="ir-ic" data-ic="chat"></span>', 'Chats', 'Theme and wallpaper'],
  ['notifications', '<span class="ir-ic" data-ic="bell"></span>', 'Notifications', 'Message and call alerts'],
  ['help', '<span class="ir-ic" data-ic="help"></span>', 'Help', 'About IR Call and contact']
];

function renderSettingsHome() {
  settingsSection = null;
  $('settingsTitle').textContent = 'Settings';
  const photo = myPhoto();
  $('settingsBody').innerHTML = `
   <button class="settings-profile-head" onclick="openSettingsSection('profile')">
    <span class="avatar" style="background:#0b7a6e">${photo ? `<img src="${esc(photo)}" alt="">` : esc(nameOf(me)[0].toUpperCase())}</span>
    <span class="grow" style="flex:1"><b style="font-size:19px">${esc(nameOf(me))}</b>
    <small style="display:block;color:#6b7280">${esc(me.bio || 'Tap to edit profile')}</small></span>
    <span class="chev">›</span>
   </button>
   <div class="settings-list">
    ${SETTINGS_ROWS.map(r => `
     <button class="settings-row" onclick="openSettingsSection('${r[0]}')">
      <span class="sicon">${r[1]}</span>
      <span class="grow"><b>${r[2]}</b><small>${r[3]}</small></span>
      <span class="chev">›</span></button>`).join('')}
    <button class="settings-row danger-row" onclick="document.getElementById('logout').click()">
     <span class="sicon"><span class="ir-ic" data-ic="logout"></span></span><span class="grow"><b>Log out</b><small>Sign out of this device</small></span>
     <span class="chev">›</span></button>
   </div>`;
}

window.openSettingsSection = async section => {
  settingsSection = section;
  const row = SETTINGS_ROWS.find(r => r[0] === section);
  $('settingsTitle').textContent = row ? row[2] : 'Settings';
  const body = $('settingsBody');
  const phone = phoneOfEmail(me.email);
  if (section === 'profile') {
    const photo = myPhoto();
    body.innerHTML = `<div class="settings-panel">
     <div style="text-align:center;padding:18px 0 6px">
      <div class="avatar call-avatar" style="margin:0 auto 10px">${photo ? `<img src="${esc(photo)}" alt="">` : esc(nameOf(me)[0].toUpperCase())}</div>
      <label class="primary small" style="display:inline-block;padding:9px 16px;border-radius:24px;color:#fff;background:#0b7a6e;cursor:pointer">
       Change photo<input id="sPhoto" type="file" accept="image/*" hidden></label>
     </div>
     <label>Name<input id="sName" value="${esc(me.display_name || '')}"></label>
     <label>Username<input id="sUsername" value="${esc(me.username || '')}"></label>
     <label>Bio<input id="sBio" value="${esc(me.bio || '')}"></label>
     <label>${phone ? 'Phone' : 'Email'}<input value="${esc(phone || me.email || '')}" disabled></label>
     <button id="sSave" class="primary wide">Save</button>
     <p id="sMsg" class="note"></p></div>`;
    $('sPhoto').onchange = async () => {
      const f = $('sPhoto').files[0];
      if (!f) return;
      try {
        const ext = (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = `${me.id}/avatar-${Date.now()}.${ext || 'jpg'}`;
        const { error } = await sb.storage.from('media')
          .upload(path, f, { contentType: f.type || undefined });
        if (error) throw error;
        const url = await signedUrl(path);
        localStorage.setItem('ir_my_photo', url);
        const up = await sb.from('profiles').update({ avatar_url: url }).eq('id', me.id);
        if (!up.error) me.avatar_url = url;
        renderMyProfile();
        $('sMsg').textContent = up.error
          ? 'Photo saved on this device. Run supabase/settings.sql once so everyone can see it.'
          : 'Photo saved.';
        openSettingsSection('profile');
      } catch (e) { $('sMsg').textContent = e.message; }
    };
    $('sSave').onclick = async () => {
      $('username').value = $('sUsername').value;
      $('displayName').value = $('sName').value;
      $('bio').value = $('sBio').value;
      await $('saveProfile').onclick();
      $('sMsg').textContent = $('error').textContent || 'Saved.';
    };
  } else if (section === 'account') {
    body.innerHTML = `<div class="settings-panel">
     <label>${phone ? 'Phone number' : 'Email'}<input value="${esc(phone || me.email || '')}" disabled></label>
     <label>Username<input value="@${esc(me.username || '')}" disabled></label>
     <label>New password<input id="sPassword" type="password" placeholder="At least 6 characters"></label>
     <button id="sPasswordBtn" class="primary wide">Change password</button>
     <p id="sMsg" class="note"></p>
     <p class="note">Delete account: coming soon. For now, contact ircall.info@gmail.com and we will delete your account and data.</p>
    </div>`;
    $('sPasswordBtn').onclick = async () => {
      const pw = $('sPassword').value;
      if (pw.length < 6) { $('sMsg').textContent = 'Password must be at least 6 characters.'; return; }
      const { error } = await sb.auth.updateUser({ password: pw });
      $('sMsg').textContent = error ? error.message : 'Password changed.';
      if (!error) $('sPassword').value = '';
    };
  } else if (section === 'privacy') {
    const toggle = (key, label, sub) => `
     <div class="toggle-row"><span class="grow"><b>${label}</b><small>${sub}</small></span>
      <button class="switch ${pref(key, 'on') === 'on' ? 'on' : ''}" onclick="togglePref('${key}',this)" aria-label="${label}"></button></div>`;
    body.innerHTML = `<div class="settings-panel">
     ${toggle('lastseen', 'Last seen', 'Friends can see when you were online')}
     ${toggle('photo', 'Profile photo', 'Friends can see your photo')}
     ${toggle('about', 'About', 'Friends can see your bio')}
     <p class="note">These switches are saved on this device now; server-side hiding for everyone is coming soon.</p>
     <h3>Blocked</h3><div id="blockedList"><p class="note">Loading…</p></div>
    </div>`;
    const { data: blocks } = await sb.from('blocks')
      .select('to_id, profiles!blocks_to_id_fkey(id,username,display_name)')
      .eq('from_id', me.id);
    $('blockedList').innerHTML = (blocks && blocks.length) ? blocks.map(b => `
      <div class="item">${avatarHtml(nameOf(b.profiles))}
       <span class="grow"><span class="name">${esc(nameOf(b.profiles))}</span></span>
       <button class="small ghost" onclick="unblockUser('${b.to_id}')">Unblock</button></div>`).join('')
      : '<p class="note">No blocked people.</p>';
  } else if (section === 'chats') {
    const theme = pref('theme', 'light'), wall = pref('wallpaper', 'beige');
    body.innerHTML = `<div class="settings-panel">
     <h3>Theme</h3>
     <div class="choice-row">
      <button class="choice ${theme === 'light' ? 'on' : ''}" onclick="setTheme('light')">☀️ Light</button>
      <button class="choice ${theme === 'dark' ? 'on' : ''}" onclick="setTheme('dark')">🌙 Dark</button>
     </div>
     <h3>Chat wallpaper</h3>
     <div class="choice-row">
      ${['beige', 'green', 'blue', 'plain'].map(w =>
        `<button class="choice ${wall === w ? 'on' : ''}" onclick="setWallpaper('${w}')">${w[0].toUpperCase() + w.slice(1)}</button>`).join('')}
     </div>
     <p class="note">Theme and wallpaper are saved on this device.</p>
    </div>`;
  } else if (section === 'notifications') {
    body.innerHTML = `<div class="settings-panel">
     <div class="toggle-row"><span class="grow"><b>Message notifications</b><small>Alert for new messages</small></span>
      <button class="switch ${pref('notify', 'on') === 'on' ? 'on' : ''}" onclick="togglePref('notify',this)" aria-label="Message notifications"></button></div>
     <div class="toggle-row"><span class="grow"><b>Call ringtone</b><small>Ring for incoming calls</small></span>
      <button class="switch ${pref('ringtone', 'on') === 'on' ? 'on' : ''}" onclick="togglePref('ringtone',this)" aria-label="Call ringtone"></button></div>
     <button id="sNotifyPerm" class="primary wide">Allow phone notifications</button>
     <p id="sMsg" class="note">Phone push notifications are coming soon; in-app alerts and ringtone work now.</p>
    </div>`;
    $('sNotifyPerm').onclick = async () => {
      if (!('Notification' in window)) { $('sMsg').textContent = 'This browser does not support notifications.'; return; }
      const r = await Notification.requestPermission();
      $('sMsg').textContent = r === 'granted'
        ? 'Notifications allowed on this device.' : 'Notifications not allowed. You can change this in phone settings.';
    };
  } else if (section === 'help') {
    body.innerHTML = `<div class="settings-panel">
     <h3>IR Call</h3>
     <p class="note">Chat, voice and video calls with friends. Log in free with phone number + password, email code, or Google. No SMS codes.</p>
     <p class="note"><b>Call a friend:</b> Contacts → add friend → Chats → phone or video icon. In a call, tap Add to bring more people in.</p>
     <p class="note"><b>Group admin:</b> tap the group name in a group chat to see members, who created it, and admins.</p>
     <p class="note"><a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a></p>
     <p class="note">Contact: ircall.info@gmail.com</p>
    </div>`;
  }
};

window.togglePref = (key, btn) => {
  const on = pref(key, 'on') !== 'on';
  setPref(key, on ? 'on' : 'off');
  btn.classList.toggle('on', on);
};
window.setTheme = t => { setPref('theme', t); applyPrefs(); openSettingsSection('chats'); };
window.setWallpaper = w => { setPref('wallpaper', w); applyPrefs(); openSettingsSection('chats'); };
window.unblockUser = async id => {
  const { error } = await sb.from('blocks').delete()
    .eq('from_id', me.id).eq('to_id', id);
  if (error) return showError(error);
  openSettingsSection('privacy');
  refresh();
};


// ---- Chat contact info + three-dot menu (Block/Report/Delete/Clear/Mute/Search/Media) ----
function chatOther() {
  return currentChat ? (currentChat.memberProfiles || []).find(u => u.id !== me.id) : null;
}
function mutedChatIds() {
  try { return JSON.parse(localStorage.getItem('ir_muted_chats') || '[]'); } catch { return []; }
}
function isChatMuted(id) { return mutedChatIds().includes(id); }
window.toggleChatMute = () => {
  if (!currentChat) return;
  let ids = mutedChatIds();
  const on = !ids.includes(currentChat.id);
  ids = on ? [...ids, currentChat.id] : ids.filter(x => x !== currentChat.id);
  localStorage.setItem('ir_muted_chats', JSON.stringify(ids));
  alert(on ? 'Notifications muted for this chat.' : 'Notifications unmuted for this chat.');
  renderChatMenu(); renderContactInfo();
};
async function chatBlockState() {
  const o = chatOther(); if (!o) return false;
  const { data } = await sb.from('blocks').select('to_id')
    .eq('from_id', me.id).eq('to_id', o.id).maybeSingle();
  return !!data;
}
window.chatBlockToggle = async () => {
  const o = chatOther(); if (!o) return;
  const blocked = await chatBlockState();
  if (blocked) {
    if (!confirm('Unblock ' + nameOf(o) + '?')) return;
    const { error } = await sb.from('blocks').delete().eq('from_id', me.id).eq('to_id', o.id);
    if (error) return showError(error);
    alert('Unblocked.');
  } else {
    if (!confirm('Block ' + nameOf(o) + '? They cannot message or call you.')) return;
    const { error } = await sb.from('blocks').insert({ from_id: me.id, to_id: o.id });
    if (error && !/duplicate|unique/i.test(error.message)) return showError(error);
    alert('Blocked.');
    closeContactInfo(); goHome();
  }
  await refresh(); renderChatMenu(); renderContactInfo();
};
window.chatReport = () => { const o = chatOther(); if (o) reportUser(o.id); };
window.chatClear = async () => {
  if (!currentChat) return;
  if (!confirm('Clear this chat? Messages will be removed from your screen, and messages you sent will be deleted.')) return;
  localStorage.setItem('ir_cleared_' + currentChat.id, String(Date.now()));
  const { error } = await sb.from('messages').delete()
    .eq('conversation_id', currentChat.id).eq('sender_id', me.id);
  $('messages').innerHTML = '';
  closeContactInfo(); hideChatMenu();
  if (error) showError(error); else alert('Chat cleared.');
  refresh();
};
window.chatDelete = async () => {
  if (!currentChat) return;
  if (!confirm('Delete this chat for you? You will leave the chat and it will disappear from your list.')) return;
  const id = currentChat.id;
  const { error } = await sb.from('conversation_members').delete()
    .eq('conversation_id', id).eq('user_id', me.id);
  if (error) return showError(error);
  conversations = conversations.filter(c => c.id !== id);
  closeContactInfo(); hideChatMenu(); goHome();
  alert('Chat deleted for you.');
  refresh();
};
function hideChatMenu() { const m = $('chatMenuDrop'); if (m) { m.hidden = true; m.style.display = 'none'; } }
async function renderChatMenu() {
  const m = $('chatMenuDrop'); if (!m || !currentChat) return;
  const group = currentChat.type === 'group';
  const blocked = group ? false : await chatBlockState();
  m.innerHTML =
    `<button type="button" onclick="hideChatMenu();${group ? 'openGroupInfo()' : 'openContactInfo()'}">${group ? 'Group info' : 'Contact info'}</button>` +
    `<button type="button" onclick="hideChatMenu();openChatSearch()">Search</button>` +
    `<button type="button" onclick="hideChatMenu();openChatMedia()">Media</button>` +
    `<button type="button" onclick="hideChatMenu();toggleChatMute()">${isChatMuted(currentChat.id) ? 'Unmute notifications' : 'Mute notifications'}</button>` +
    `<button type="button" onclick="hideChatMenu();chatClear()">Clear chat</button>` +
    `<button type="button" onclick="hideChatMenu();chatDelete()">Delete chat</button>` +
    (group ? '' :
      `<button type="button" onclick="hideChatMenu();chatBlockToggle()">${blocked ? 'Unblock' : 'Block'}</button>` +
      `<button type="button" onclick="hideChatMenu();chatReport()">Report</button>`) +
    `<button type="button" onclick="hideChatMenu();goHome()">Close chat</button>`;
}
window.hideChatMenu = hideChatMenu;
window.toggleChatMenu = async e => {
  e.stopPropagation();
  const m = $('chatMenuDrop'); if (!m) return;
  if (!m.hidden) { hideChatMenu(); return; }
  await renderChatMenu();
  m.hidden = false; m.style.display = 'block';
};
document.addEventListener('click', e => {
  if (!e.target.closest('#chatMenuDrop') && !e.target.closest('#chatMenuBtn')) hideChatMenu();
});
// Search inside chat
window.openChatSearch = () => {
  let bar = $('chatSearchBar');
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'chatSearchBar';
    bar.innerHTML = `<input id="chatSearchInput" placeholder="Search in chat">
      <span id="chatSearchCount"></span>
      <button type="button" onclick="chatSearchStep(-1)" aria-label="Previous">↑</button>
      <button type="button" onclick="chatSearchStep(1)" aria-label="Next">↓</button>
      <button type="button" onclick="closeChatSearch()" aria-label="Close">✕</button>`;
    $('messages').before(bar);
    $('chatSearchInput').addEventListener('input', () => runChatSearch());
  }
  bar.hidden = false; bar.style.display = 'flex';
  $('chatSearchInput').focus();
};
let chatSearchHits = [], chatSearchAt = -1;
function runChatSearch() {
  const q = $('chatSearchInput').value.trim().toLowerCase();
  document.querySelectorAll('#messages .msg.search-hit').forEach(el => el.classList.remove('search-hit'));
  chatSearchHits = q ? [...document.querySelectorAll('#messages .msg')]
    .filter(el => el.textContent.toLowerCase().includes(q)) : [];
  chatSearchHits.forEach(el => el.classList.add('search-hit'));
  chatSearchAt = chatSearchHits.length ? 0 : -1;
  $('chatSearchCount').textContent = q ? (chatSearchHits.length ? '1/' + chatSearchHits.length : '0') : '';
  if (chatSearchHits.length) chatSearchHits[0].scrollIntoView({ block: 'center' });
}
window.chatSearchStep = d => {
  if (!chatSearchHits.length) return;
  chatSearchAt = (chatSearchAt + d + chatSearchHits.length) % chatSearchHits.length;
  chatSearchHits[chatSearchAt].scrollIntoView({ block: 'center' });
  $('chatSearchCount').textContent = (chatSearchAt + 1) + '/' + chatSearchHits.length;
};
window.closeChatSearch = () => {
  const bar = $('chatSearchBar'); if (bar) { bar.hidden = true; bar.style.display = 'none'; }
  document.querySelectorAll('#messages .msg.search-hit').forEach(el => el.classList.remove('search-hit'));
};
// Media in chat
window.openChatMedia = async () => {
  if (!currentChat) return;
  let view = $('chatMediaView');
  if (!view) {
    view = document.createElement('div'); view.id = 'chatMediaView';
    document.body.appendChild(view);
  }
  view.hidden = false; view.style.display = 'flex';
  view.innerHTML = `<header class="overlay-bar wa-bar">
    <button class="iconbtn dark" type="button" onclick="document.getElementById('chatMediaView').hidden=true" aria-label="Back">←</button>
    <div class="chat-head-text"><div class="overlay-title">Media</div></div></header>
    <div class="overlay-body"><p class="empty">Loading…</p></div>`;
  const { data, error } = await sb.from('messages')
    .select('id,kind,body,media_path,created_at').eq('conversation_id', currentChat.id)
    .in('kind', ['image', 'video', 'document', 'voice'])
    .order('created_at', { ascending: false }).limit(200);
  const body = view.querySelector('.overlay-body');
  if (error) { body.innerHTML = `<p class="empty">${esc(error.message)}</p>`; return; }
  if (!data || !data.length) { body.innerHTML = '<p class="empty">No media in this chat yet.</p>'; return; }
  const cells = [];
  for (const m of data) {
    const url = m.media_path ? await signedUrl(m.media_path) : '';
    if (m.kind === 'image' && url) cells.push(`<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="Photo"></a>`);
    else if (m.kind === 'video' && url) cells.push(`<video src="${esc(url)}" controls playsinline></video>`);
    else if (m.kind === 'voice' && url) cells.push(`<div class="media-file">🎤 Voice<br><audio controls src="${esc(url)}"></audio></div>`);
    else cells.push(`<div class="media-file">📄 ${esc(m.body || 'Document')}${url ? `<br><a href="${esc(url)}" target="_blank" rel="noopener">Download</a>` : ''}</div>`);
  }
  body.innerHTML = `<div class="media-grid">${cells.join('')}</div>`;
};
// Contact info (1:1)
function closeContactInfo() { const v = $('contactInfoView'); if (v) { v.hidden = true; v.style.display = 'none'; } }
window.closeContactInfo = closeContactInfo;
async function renderContactInfo() {
  const v = $('contactInfoView');
  if (!v || v.hidden || !currentChat || currentChat.type === 'group') return;
  const o = chatOther(); if (!o) return;
  const blocked = await chatBlockState();
  const row = (icon, label, fn, danger) =>
    `<button class="settings-row${danger ? ' danger-row' : ''}" type="button" onclick="${fn}"><span class="sicon"><span class="ir-ic" data-ic="${icon}"></span></span><span class="grow"><b>${label}</b></span><span class="chev">›</span></button>`;
  v.innerHTML = `<header class="overlay-bar wa-bar">
    <button class="iconbtn dark" type="button" onclick="closeContactInfo()" aria-label="Back">←</button>
    <div class="chat-head-text"><div class="overlay-title">Contact info</div></div></header>
   <div class="overlay-body">
    <div class="contact-head">${avatarHtml(nameOf(o), undefined, o.avatar_url || '').replace('class="avatar"', 'class="avatar call-avatar"')}
      <div class="contact-name">${esc(nameOf(o))}</div>
      <div class="muted">@${esc(o.username || '')} · ${isOnline(o) ? 'Online' : 'Offline'}</div>
      ${o.bio ? `<div class="contact-bio">${esc(o.bio)}</div>` : ''}
    </div>
    <div class="settings-list">
      ${row('image', 'Media', 'closeContactInfo();openChatMedia()')}
      ${row('chat', 'Search', 'closeContactInfo();openChatSearch()')}
      ${row('bell', isChatMuted(currentChat.id) ? 'Unmute notifications' : 'Mute notifications', 'toggleChatMute()')}
      ${row('trash', 'Clear chat', 'chatClear()')}
      ${row('trash', 'Delete chat', 'chatDelete()', true)}
      ${row('block', blocked ? 'Unblock' : 'Block', 'chatBlockToggle()', true)}
      ${row('info', 'Report', 'chatReport()', true)}
    </div>
   </div>`;
}
window.openContactInfo = () => {
  if (!currentChat) return;
  if (currentChat.type === 'group') return openGroupInfo();
  let v = $('contactInfoView');
  if (!v) { v = document.createElement('div'); v.id = 'contactInfoView'; document.body.appendChild(v); }
  v.hidden = false; v.style.display = 'flex';
  renderContactInfo();
};


// ---- Swipe chat rows: left = Delete (red), right = Archive + Mute ----
window.swipeArchive = id => {
  let arch = []; try { arch = JSON.parse(localStorage.getItem('ir_archived') || '[]'); } catch {}
  if (!arch.includes(id)) arch.push(id);
  localStorage.setItem('ir_archived', JSON.stringify(arch));
  renderChats(); alert('Chat archived.');
};
window.swipeMute = id => {
  let ids = []; try { ids = JSON.parse(localStorage.getItem('ir_muted_chats') || '[]'); } catch {}
  const on = !ids.includes(id);
  ids = on ? [...ids, id] : ids.filter(x => x !== id);
  localStorage.setItem('ir_muted_chats', JSON.stringify(ids));
  renderChats(); alert(on ? 'Notifications muted for this chat.' : 'Notifications unmuted for this chat.');
};
window.swipeDelete = async id => {
  const c = conversations.find(x => x.id === id);
  if (!confirm('Delete chat' + (c ? ' with ' + chatName(c) : '') + '? You will leave the chat and it will disappear from your list.')) { renderChats(); return; }
  const { error } = await sb.from('conversation_members').delete()
    .eq('conversation_id', id).eq('user_id', me.id);
  if (error) { showError(error); renderChats(); return; }
  conversations = conversations.filter(x => x.id !== id);
  renderChats(); alert('Chat deleted for you.'); refresh();
};
function bindSwipeRows() {
  document.querySelectorAll('#chats .chat-row').forEach(row => {
    let startX = 0, startY = 0, dx = 0, dragging = false, moved = false;
    row.style.touchAction = 'pan-y';
    row.addEventListener('pointerdown', e => {
      startX = e.clientX; startY = e.clientY; dx = 0; dragging = true; moved = false;
      row.style.transition = 'none';
    });
    row.addEventListener('pointermove', e => {
      if (!dragging) return;
      dx = e.clientX - startX;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - startY)) {
        moved = true;
        const clamped = Math.max(-110, Math.min(150, dx));
        row.style.transform = `translateX(${clamped}px)`;
      }
    });
    const end = () => {
      if (!dragging) return; dragging = false;
      row.style.transition = 'transform .18s ease';
      if (dx <= -70) row.style.transform = 'translateX(-96px)';       // reveal Delete
      else if (dx >= 70) row.style.transform = 'translateX(150px)';   // reveal Archive+Mute
      else row.style.transform = '';
      if (moved) {
        const block = ev => { ev.stopPropagation(); ev.preventDefault(); row.removeEventListener('click', block, true); };
        row.addEventListener('click', block, true);
        setTimeout(() => row.removeEventListener('click', block, true), 350);
      }
    };
    row.addEventListener('pointerup', end);
    row.addEventListener('pointercancel', end);
  });
}


// ---- Web behaviours: keyboard shortcuts, drag & drop, paste, scroll btn ----
document.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName || '');
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') {
    const rm = document.getElementById('chatRowMenu'); if (rm) { rm.remove(); return; }
    if (!$('menuDrop').hidden) { $('menuDrop').hidden = true; return; }
    if (currentChat && !$('viewChat').hidden) { goHome(); return; }
    return;
  }
  if (!mod || !$('main') || $('main').hidden) return;
  const k = e.key.toLowerCase();
  if (e.altKey && e.shiftKey && k === 'n') { e.preventDefault(); openNewGroup(); }
  else if (e.altKey && k === 'n') { e.preventDefault(); showTab('Contacts'); }
  else if (k === 'k' || (e.altKey && k === '/')) {
    e.preventDefault(); showTab('Chats'); setTimeout(() => $('chatSearch').focus(), 30);
  } else if (e.shiftKey && k === 'f' && currentChat) {
    e.preventDefault(); openChatSearch();
  } else if (e.altKey && e.shiftKey && currentChat && k === 'p') {
    e.preventDefault(); togglePin({ stopPropagation() {} }, currentChat.id);
  } else if (e.altKey && e.shiftKey && currentChat && k === 'm') {
    e.preventDefault(); swipeMute(currentChat.id);
  } else if (e.altKey && e.shiftKey && currentChat && k === 'e') {
    e.preventDefault(); swipeArchive(currentChat.id); goHome();
  } else if (e.altKey && e.shiftKey && currentChat && k === 'u') {
    e.preventDefault(); irToggleId('ir_marked_unread', currentChat.id); goHome();
  }
});
async function irSendDroppedFile(f) {
  if (!currentChat) throw new Error('Open a chat first, then drop the file.');
  const ext = (f.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  if (f.type.startsWith('image/')) {
    const blob = window.irCompressImage ? await irCompressImage(f) : f;
    await uploadMedia(blob, blob.type === 'image/jpeg' ? 'jpg' : ext, 'image', f.name || 'Photo');
  } else if (f.type.startsWith('video/')) {
    await uploadMedia(f, ext, 'video', f.name);
  } else if (f.type.startsWith('audio/')) {
    await uploadMedia(f, ext, 'voice', f.name);
  } else {
    await uploadMedia(f, ext, 'document',
      '<span class="ir-ic" data-ic="doc"></span>DOC|' + f.name + '|' + f.size);
  }
}
window.irSendDroppedFile = irSendDroppedFile;
['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => {
  if (currentChat && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
    e.preventDefault();
    $('viewChat').classList.add('drop-over');
  }
}));
document.addEventListener('dragleave', e => {
  if (!e.relatedTarget) $('viewChat').classList.remove('drop-over');
});
document.addEventListener('drop', e => {
  $('viewChat').classList.remove('drop-over');
  if (!currentChat || !e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  [...e.dataTransfer.files].slice(0, 5).forEach(f =>
    irSendDroppedFile(f).catch(showError));
});
document.addEventListener('paste', e => {
  if (!currentChat || document.activeElement !== $('messageText')) return;
  const f = [...(e.clipboardData || {}).files || []][0];
  if (f && f.type.startsWith('image/')) {
    e.preventDefault();
    irSendDroppedFile(new File([f], 'pasted-photo.png', { type: f.type })).catch(showError);
  }
});
// Scroll-to-bottom button appears when reading older messages.
(function () {
  const msgs = $('messages'); if (!msgs) return;
  const btn = document.createElement('button');
  btn.id = 'scrollBottomBtn'; btn.type = 'button';
  btn.setAttribute('aria-label', 'Scroll to latest messages');
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 9l7 7 7-7"/></svg>';
  btn.hidden = true;
  $('viewChat').appendChild(btn);
  btn.onclick = () => msgs.scrollTo({ top: msgs.scrollHeight, behavior: 'smooth' });
  msgs.addEventListener('scroll', () => {
    btn.hidden = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 240;
  }, { passive: true });
})();
