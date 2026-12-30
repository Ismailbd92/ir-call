// IR Voice — Supabase static site.
// Auth: email OTP code (code arrives by email only, never shown on screen).
// Data: Postgres tables + RLS (see ../supabase/schema.sql).
// Calls: WebRTC, signaling over Supabase Realtime private broadcast (calls.js).
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const sb = window.supabase.createClient(
  window.IRVOICE_CONFIG.supabaseUrl,
  window.IRVOICE_CONFIG.supabasePublishableKey
);

let me = null;            // my profile row (+ email from auth)
let friends = [];         // accepted friends' profiles
let conversations = [];   // my conversations with memberProfiles + lastMessage
let channels = [];
let currentChat = null;   // open conversation
let currentChannel = null;// open channel (posts shown in the chat pane)
let entered = false;

function showError(e) { $('error').textContent = (e && e.message) || String(e); }
function nameOf(u) { return u ? (u.display_name || u.username || 'User') : 'User'; }
function isOnline(u) {
  return u && u.last_seen && (Date.now() - new Date(u.last_seen).getTime() < 120000);
}

// ------------------------------------------------------------------- auth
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
  const cols = 'id,username,display_name,bio,last_seen';
  const { data } = await sb.from('profiles').select(cols).eq('id', user.id).maybeSingle();
  if (data) return { ...data, email: user.email };
  const base = (user.email.split('@')[0] || 'user').toLowerCase().replace(/[^a-z0-9_]/g, '_');
  for (let i = 0; i < 5; i++) {
    const username = i === 0 ? base : base + '_' + Math.random().toString(36).slice(2, 7);
    const { error } = await sb.from('profiles').insert({
      id: user.id, email: user.email, username, display_name: base, bio: ''
    });
    if (!error) {
      const { data: row } = await sb.from('profiles').select(cols).eq('id', user.id).single();
      return { ...row, email: user.email };
    }
    if (!/duplicate|unique/i.test(error.message)) throw error;
  }
  throw new Error('Could not create your profile. Try again.');
}

async function enter(user) {
  if (entered) return;
  entered = true;
  try {
    me = await ensureProfile(user);
  } catch (e) {
    entered = false;
    $('loginError').textContent = e.message;
    return;
  }
  $('login').hidden = true;
  $('main').hidden = false;
  $('meLabel').textContent = me.username ? '@' + me.username : me.email;
  $('username').value = me.username || '';
  $('displayName').value = me.display_name || '';
  $('bio').value = me.bio || '';
  heartbeat();
  setInterval(heartbeat, 30000);
  if (window.initSignaling) window.initSignaling();
  subscribeRealtime();
  await refresh();
  loadStoriesChannels();
}

async function heartbeat() {
  if (!me) return;
  await sb.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', me.id);
}

sb.auth.getSession().then(({ data }) => {
  if (data.session && data.session.user) enter(data.session.user);
});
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
  $('meLabel').textContent = '@' + username;
  $('error').textContent = '';
  refresh();
};

// ---------------------------------------------------------------- friends
$('searchBtn').onclick = async () => {
  const q = $('searchQ').value.trim();
  if (!q) return;
  const { data, error } = await sb.rpc('search_profiles', { q });
  if (error) return showError(error);
  $('searchResults').innerHTML = (data || []).map(u => `
    <div class="item"><span>${esc(nameOf(u))}<br><small>@${esc(u.username || '')}</small></span>
    <span class="actions">${u.is_friend ? '<span>Friend</span>'
      : u.request_pending ? '<span class="muted">Pending</span>'
      : `<button class="small" onclick="addFriend('${u.id}')">Add</button>`}
    <button class="small ghost" onclick="blockUser('${u.id}')">Block</button>
    <button class="small ghost" onclick="reportUser('${u.id}')">Report</button></span></div>`
  ).join('') || '<p class="muted">No one found.</p>';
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
  const [{ data: convs }, { data: members }] = await Promise.all([
    sb.from('conversations').select('id,type,name,created_by').in('id', ids),
    sb.from('conversation_members')
      .select('conversation_id, profiles(id,username,display_name,last_seen)')
      .in('conversation_id', ids)
  ]);
  conversations = (convs || []).map(c => ({
    ...c,
    memberProfiles: (members || [])
      .filter(m => m.conversation_id === c.id && m.profiles)
      .map(m => m.profiles),
    lastMessage: null
  }));
  const { data: last } = await sb.from('messages')
    .select('conversation_id,kind,body,created_at')
    .in('conversation_id', ids)
    .order('created_at', { ascending: false }).limit(200);
  for (const m of last || []) {
    const c = conversations.find(x => x.id === m.conversation_id);
    if (c && !c.lastMessage) c.lastMessage = m;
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
      <div class="item"><span>${esc(nameOf(r.from_profile))}</span>
      <span class="actions">
       <button class="small" onclick="respond('${r.id}',true)">Accept</button>
       <button class="small ghost" onclick="respond('${r.id}',false)">No</button>
      </span></div>`).join('') || '<p class="muted">No requests.</p>';

    $('friends').innerHTML = friends.map(u => `
      <div class="item"><span><span class="dot ${isOnline(u) ? 'on' : ''}"></span>${esc(nameOf(u))}
       <br><small>${isOnline(u) ? 'Online' : 'Offline'}</small></span>
      <span class="actions">
       <button class="small" onclick="openDirect('${u.id}')">Chat</button>
       <button class="small ghost" onclick="blockUser('${u.id}')">Block</button>
       <button class="small ghost" onclick="reportUser('${u.id}')">Report</button>
      </span></div>`).join('') || '<p class="muted">No friends yet. Search above.</p>';

    $('groupMembers').innerHTML = friends.map(u =>
      `<label><input type="checkbox" class="gm" value="${u.id}"> ${esc(nameOf(u))}</label>`).join('');

    await loadConversations();
    $('chats').innerHTML = conversations.map(c => `
      <div class="item"><span>${esc(chatName(c))}<br>
       <small>${esc(c.lastMessage ? (c.lastMessage.body || c.lastMessage.kind) : '')}</small></span>
      <button class="small" onclick="openChat('${c.id}')">Open</button></div>`
    ).join('') || '<p class="muted">No chats yet.</p>';
  } catch (e) { showError(e); }
}

window.openDirect = async userId => {
  const { data, error } = await sb.rpc('create_direct_conversation', { other_id: userId });
  if (error) return showError(error);
  await refresh();
  openChat(data);
};

$('createGroup').onclick = async () => {
  const memberIds = [...document.querySelectorAll('.gm:checked')].map(x => x.value);
  const { data, error } = await sb.rpc('create_group_conversation', {
    group_name: $('groupName').value, member_ids: memberIds
  });
  if (error) return showError(error);
  $('groupName').value = '';
  await refresh();
  openChat(data);
};

window.openChat = async id => {
  currentChannel = null;
  currentChat = conversations.find(c => c.id === id) || null;
  $('chatTitle').textContent = currentChat ? chatName(currentChat) : 'Chat';
  $('voiceCallBtn').hidden = $('videoCallBtn').hidden = false;
  loadMessages();
};

async function signedUrl(path) {
  const { data } = await sb.storage.from('media').createSignedUrl(path, 3600);
  return data ? data.signedUrl : '';
}

async function loadMessages() {
  if (!currentChat) return;
  const { data, error } = await sb.from('messages')
    .select('id,sender_id,kind,body,media_path,created_at')
    .eq('conversation_id', currentChat.id)
    .order('created_at', { ascending: true }).limit(300);
  if (error) return showError(error);
  const names = {};
  (currentChat.memberProfiles || []).forEach(u => names[u.id] = nameOf(u));
  const parts = [];
  for (const m of data || []) {
    let inner = esc(m.body);
    if (m.kind === 'sticker') inner = `<span style="font-size:44px">${esc(m.body)}</span>`;
    else if (m.kind === 'image' && m.media_path) {
      const url = await signedUrl(m.media_path);
      inner = url ? `<img src="${esc(url)}" alt="Photo">` : 'Photo';
    } else if (m.kind === 'voice' && m.media_path) {
      const url = await signedUrl(m.media_path);
      inner = url ? `<audio controls src="${esc(url)}"></audio>` : 'Voice message';
    } else if (m.kind === 'location') {
      inner = `📍 <a href="https://maps.google.com/?q=${encodeURIComponent(m.body || '')}"
                 target="_blank" rel="noopener" style="color:#93c5fd">Open location</a>`;
    }
    parts.push(`<div class="msg ${m.sender_id === me.id ? 'mine' : ''}">
      <small>${esc(names[m.sender_id] || '')}</small>${inner}</div>`);
  }
  $('messages').innerHTML = parts.join('');
  $('messages').scrollTop = $('messages').scrollHeight;
}

async function sendMessage(kind, body, mediaPath) {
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
  const { error } = await sb.from('messages').insert({
    conversation_id: currentChat.id, sender_id: me.id,
    kind, body, media_path: mediaPath || null
  });
  if (error) throw error;
  await loadMessages();
  refresh();
}
window.sendMessage = sendMessage;

$('sendMsg').onclick = async () => {
  const text = $('messageText').value.trim();
  if (!text) return;
  try {
    await sendMessage('text', text);
    $('messageText').value = '';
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
$('stickerBtn').onclick = () => { $('stickers').hidden = !$('stickers').hidden; };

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
  uploadMedia(f, ext || 'jpg', 'image', f.name).catch(showError);
  $('fileInput').value = '';
};

$('locationBtn').onclick = () => navigator.geolocation.getCurrentPosition(
  pos => sendMessage('location', `${pos.coords.latitude},${pos.coords.longitude}`).catch(showError),
  () => showError(new Error('Location not allowed.')));

let recorder = null, recChunks = [];
$('voiceMsgBtn').onclick = async () => {
  if (recorder && recorder.state === 'recording') {
    recorder.stop();
    $('voiceMsgBtn').textContent = 'Voice';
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
    $('voiceMsgBtn').textContent = 'Stop';
  } catch {
    showError(new Error('Microphone not allowed.'));
  }
};

// --------------------------------------------------------- stories/channels
async function loadStoriesChannels() {
  if (!me) return;
  try {
    const { data: stories } = await sb.from('stories')
      .select('id,body,created_at, author:profiles!stories_user_id_fkey(id,username,display_name)')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false }).limit(50);
    $('stories').innerHTML = (stories || []).map(s => `
      <div class="item"><span><strong>${esc(nameOf(s.author))}</strong><br>${esc(s.body)}</span></div>`
    ).join('') || '<p class="muted">No stories yet.</p>';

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
      <div class="item"><span><strong>${esc(c.name)}</strong> (${c.memberCount})
       ${c.owner_id === me.id ? '<br><small>Your channel</small>' : ''}</span>
      <span class="actions">
       ${c.joined ? `<button class="small" onclick="openChannel('${c.id}')">Open</button>`
                  : `<button class="small" onclick="joinChannel('${c.id}')">Join</button>`}
      </span></div>`).join('') || '<p class="muted">No channels yet.</p>';
  } catch (e) { showError(e); }
}

$('postStory').onclick = async () => {
  const body = $('storyText').value.trim();
  if (!body) return;
  const { error } = await sb.from('stories').insert({ user_id: me.id, body });
  if (error) return showError(error);
  $('storyText').value = '';
  loadStoriesChannels();
};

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

window.openChannel = async id => {
  currentChat = null;
  currentChannel = channels.find(c => c.id === id) || { id, name: 'Channel' };
  $('chatTitle').textContent = currentChannel.name;
  $('voiceCallBtn').hidden = $('videoCallBtn').hidden = true;
  loadChannelPosts();
};

async function loadChannelPosts() {
  if (!currentChannel) return;
  const { data, error } = await sb.from('channel_posts')
    .select('id,body,created_at').eq('channel_id', currentChannel.id)
    .order('created_at', { ascending: true }).limit(200);
  if (error) return showError(error);
  $('messages').innerHTML = (data || []).map(p =>
    `<div class="msg"><small>${esc(currentChannel.name)}</small>${esc(p.body)}</div>`
  ).join('') || '<p class="muted">No posts yet.</p>';
  $('messages').scrollTop = $('messages').scrollHeight;
}

// ---------------------------------------------------------------- realtime
function subscribeRealtime() {
  sb.channel('irvoice-db')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' },
      payload => {
        if (currentChat && payload.new.conversation_id === currentChat.id
            && payload.new.sender_id !== me.id) loadMessages();
        refresh();
      })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests' },
      () => refresh())
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stories' },
      () => loadStoriesChannels())
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'channel_posts' },
      payload => {
        if (currentChannel && payload.new.channel_id === currentChannel.id) loadChannelPosts();
      })
    .subscribe();
  // presence dots refresh
  setInterval(() => { if (me) refresh(); }, 60000);
}
