// ── Spotify PKCE OAuth ──────────────────────────────────────
// Developer Dashboard で作成したアプリの Client ID をここに入れる
const CLIENT_ID = 'da80b8467c8d4b51b3ac90c54f7ae3f9';
const REDIRECT_URI = 'https://vibe-coding-44.github.io/music-assistant';
const SCOPES = [
  'user-read-currently-playing',
  'user-read-recently-played',
  'user-read-playback-state',
].join(' ');

// ── PKCE ヘルパー ───────────────────────────────────────────
function generateRandom(len) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return btoa(String.fromCharCode(...arr))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

async function sha256b64url(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

// ── トークン管理 ────────────────────────────────────────────
function saveToken(data) {
  localStorage.setItem('sp_access_token', data.access_token);
  localStorage.setItem('sp_token_expiry', Date.now() + data.expires_in * 1000);
  if (data.refresh_token) localStorage.setItem('sp_refresh_token', data.refresh_token);
}

function getToken() {
  const token = localStorage.getItem('sp_access_token');
  const expiry = Number(localStorage.getItem('sp_token_expiry'));
  if (!token || Date.now() > expiry - 60000) return null;
  return token;
}

function clearToken() {
  ['sp_access_token', 'sp_token_expiry', 'sp_refresh_token',
   'sp_code_verifier'].forEach(k => localStorage.removeItem(k));
}

// ── ログインフロー ──────────────────────────────────────────
async function startLogin() {
  const verifier = generateRandom(64);
  const challenge = await sha256b64url(verifier);
  localStorage.setItem('sp_code_verifier', verifier);

  const url = new URL('https://accounts.spotify.com/authorize');
  url.searchParams.set('client_id', CLIENT_ID);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', REDIRECT_URI);
  url.searchParams.set('scope', SCOPES);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('code_challenge', challenge);
  window.location.href = url.toString();
}

async function exchangeCode(code) {
  const verifier = localStorage.getItem('sp_code_verifier');
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: CLIENT_ID,
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error('Token exchange failed');
  const data = await res.json();
  saveToken(data);
  localStorage.removeItem('sp_code_verifier');
  // URL からコードを消す
  window.history.replaceState({}, '', window.location.pathname);
}

// ── Spotify API ─────────────────────────────────────────────
async function spotifyFetch(path) {
  const token = getToken();
  if (!token) { clearToken(); showScreen('login'); return null; }
  const res = await fetch(`https://api.spotify.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) { clearToken(); showScreen('login'); return null; }
  if (res.status === 204) return null;
  return res.json();
}

// ── 画面切り替え ────────────────────────────────────────────
function showScreen(name) {
  document.getElementById('screen-login').classList.toggle('hidden', name !== 'login');
  document.getElementById('screen-main').classList.toggle('hidden', name !== 'main');
}

// ── 時間フォーマット ────────────────────────────────────────
function fmtMs(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function timeAgo(isoStr) {
  const diff = Date.now() - new Date(isoStr).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'たった今';
  if (m < 60) return `${m}分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}時間前`;
  return `${Math.floor(h / 24)}日前`;
}

// ── Now Playing 描画 ────────────────────────────────────────
function renderNowPlaying(data) {
  const card = document.getElementById('now-card');
  const empty = document.getElementById('now-empty');

  if (!data || !data.item) {
    card.classList.add('hidden');
    empty.classList.remove('hidden');
    return;
  }

  card.classList.remove('hidden');
  empty.classList.add('hidden');

  const item = data.item;
  const art = item.album?.images?.[0]?.url;
  const artImg = document.getElementById('now-art');
  const artPh = card.querySelector('.art-placeholder');

  if (art) {
    artImg.src = art;
    artImg.classList.remove('hidden');
    artPh.classList.add('hidden');
  } else {
    artImg.classList.add('hidden');
    artPh.classList.remove('hidden');
  }

  document.getElementById('now-track').textContent = item.name;
  document.getElementById('now-artist').textContent =
    item.artists?.map(a => a.name).join(', ') || '—';
  document.getElementById('now-album').textContent = item.album?.name || '—';

  const progressWrap = document.getElementById('progress-wrap');
  if (data.is_playing && data.progress_ms != null && item.duration_ms) {
    progressWrap.classList.remove('hidden');
    const pct = (data.progress_ms / item.duration_ms) * 100;
    document.getElementById('progress-fill').style.width = `${pct}%`;
    document.getElementById('time-current').textContent = fmtMs(data.progress_ms);
    document.getElementById('time-total').textContent = fmtMs(item.duration_ms);
  } else {
    progressWrap.classList.add('hidden');
  }
}

// ── Recently Played 描画 ────────────────────────────────────
function renderRecent(data) {
  const list = document.getElementById('recent-list');
  if (!data?.items?.length) {
    list.innerHTML = '<div class="loading">履歴なし</div>';
    return;
  }
  list.innerHTML = data.items.map(({ track, played_at }) => `
    <div class="track-item">
      <img class="thumb" src="${track.album?.images?.[1]?.url || ''}" alt="">
      <div class="track-item-info">
        <div class="name">${track.name}</div>
        <div class="sub">${track.artists?.map(a => a.name).join(', ')}</div>
      </div>
      <div class="track-item-time">${timeAgo(played_at)}</div>
    </div>
  `).join('');
}

// ── データ取得 ──────────────────────────────────────────────
async function fetchAll() {
  // Currently Playing
  const current = await spotifyFetch('/me/player/currently-playing');
  renderNowPlaying(current);

  // Recently Played (フォールバック兼サブリスト)
  const recent = await spotifyFetch('/me/player/recently-played?limit=20');
  renderRecent(recent);
}

// ── ポーリング ──────────────────────────────────────────────
let pollTimer = null;
function startPolling() {
  fetchAll();
  pollTimer = setInterval(fetchAll, 15000);
}
function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
}

// ── イベント ────────────────────────────────────────────────
document.getElementById('btn-login').addEventListener('click', startLogin);
document.getElementById('btn-logout').addEventListener('click', () => {
  stopPolling();
  clearToken();
  showScreen('login');
});

// ── 初期化 ──────────────────────────────────────────────────
async function init() {
  // OAuth コールバック処理
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (code) {
    try {
      await exchangeCode(code);
    } catch (e) {
      console.error(e);
      clearToken();
    }
  }

  if (getToken()) {
    showScreen('main');
    startPolling();
  } else {
    showScreen('login');
  }
}

init();
