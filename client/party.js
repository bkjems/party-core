// The phone side every party game shares: the home screen (name, icon, create/join), the
// lobby, the WebSocket connection, reactions, the turn clock and banners. The game supplies
// its game screen. Copied into each game's public/core/ at build time (see copy-client.mjs).
//
//   import { createParty, $, esc } from './core/party.js';
//   let S = null, me = null;
//   const P = createParty({
//     key: 'liars-dice', title: "Liar's Dice",
//     onState(s, meId, prev) { S = s; me = meId; /* banners, sounds */ },
//     renderGame() { /* draw the game screen from S */ },
//   });
//
// Page elements it expects (ids): home, lobby, game, name, icons, code, createBtn, joinBtn,
// homeErr, lobbyCode, shareBtn, roster, lobbyMsg, startBtn, leaveLobby, leaveGame, net,
// over, banner, clock, bar, secs, secsDark; and .reacts containers for reaction buttons.

import { ICONS, REACTIONS, REACT_GAP_MS } from './icons.js';

export const $ = id => document.getElementById(id);
export const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// the icon doubles as the connection light: greyed out while the player is disconnected
export const icon = p => `<span class="av${p.on ? '' : ' off'}" title="${p.on ? 'Connected' : 'Disconnected'}">${p.icon || '🎲'}</span>`;

const PIPS = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
// a die face as HTML; v = 0 is a hidden die
export function dieHTML(v, cls = '') {
  if (!v) return `<div class="die hid ${cls}"></div>`;
  let h = `<div class="die ${cls}" data-v="${v}">`;
  for (let i = 0; i < 9; i++) h += PIPS[v].includes(i) ? '<div class="pip"></div>' : '<div></div>';
  return h + '</div>';
}
export function dieEl(v) {
  const t = document.createElement('template');
  t.innerHTML = dieHTML(v);
  return t.content.firstElementChild;
}

/**
 * @param key         localStorage prefix, e.g. 'liars-dice' (keep it stable: it holds the session)
 * @param title       game name, used by Share
 * @param maxPlayers  shown in the lobby ("3 of 8 joined")
 * @param startLabel  n players -> START button text
 * @param onState     (s, me, prev) each time a state arrives, before rendering
 * @param renderGame  () draws the game screen (phase play or over)
 */
export function createParty({ key, title, maxPlayers = 8, startLabel = n => (n === 1 ? 'PLAY VS COMPUTER' : 'START GAME'), onState, renderGame }) {
  const NAME_KEY = `${key}-name`, ICON_KEY = `${key}-icon`;
  let sess = load();      // {code, token, id} for the room this phone is in
  let ws = null, pendingTimer = 0, retry = 0, lastMsgAt = 0, deadlineAt = 0, lastReactAt = 0;
  const reacts = new Map(); // player id -> {r, until}

  const P = {
    S: null, me: null, pending: false,
    player: id => P.S?.players.find(p => p.id === id),
    send, setPending, render, banner, startClock, bubble, leaveRoom,
  };

  function load() { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
  function save() { try { localStorage.setItem(key, JSON.stringify(sess)); } catch {} }
  function forget() { sess = null; P.S = null; try { localStorage.removeItem(key); } catch {} }
  const screens = ['home', 'lobby', 'game'];
  function show(name) { for (const s of screens) $(s).hidden = s !== name; }

  /* ---------- home ---------- */
  $('name').value = localStorage.getItem(NAME_KEY) || '';
  let myIcon = localStorage.getItem(ICON_KEY);
  if (!ICONS.includes(myIcon)) myIcon = ICONS[Math.floor(Math.random() * ICONS.length)];
  function renderIcons() {
    $('icons').innerHTML = ICONS.map(i => `<button type="button" role="radio" aria-checked="${i === myIcon}" class="ic${i === myIcon ? ' on' : ''}">${i}</button>`).join('');
  }
  $('icons').onclick = e => {
    const b = e.target.closest('.ic');
    if (!b) return;
    myIcon = b.textContent;
    try { localStorage.setItem(ICON_KEY, myIcon); } catch {}
    renderIcons();
  };
  renderIcons();
  const joinParam = new URLSearchParams(location.search).get('join');
  if (/^\d{4}$/.test(joinParam || '')) $('code').value = joinParam;
  $('code').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });

  function homeError(msg) { $('homeErr').textContent = msg || ''; }
  function busy(on) { $('createBtn').disabled = $('joinBtn').disabled = on; }

  async function api(path, body) {
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok && !j.error) j.error = 'Something went wrong. Try again.';
      return j;
    } catch { return { error: 'No connection. Check your internet and try again.' }; }
  }

  function readName() {
    const name = $('name').value.trim();
    if (!name) { homeError('Enter your name first.'); $('name').focus(); return null; }
    localStorage.setItem(NAME_KEY, name);
    return name;
  }

  async function enter(path, body) {
    busy(true); homeError('');
    const j = await api(path, body);
    busy(false);
    if (j.notFound && body.code) {
      // say which code failed, and clear the box for another try
      homeError(`No game with code ${body.code}.`);
      $('code').value = '';
      $('code').focus();
      return;
    }
    if (j.error) return homeError(j.error);
    sess = { code: j.code || body.code, token: j.token, id: j.id };
    save();
    history.replaceState(null, '', '/');
    connect();
  }
  $('createBtn').onclick = () => { const name = readName(); if (name) enter('/api/rooms', { name, icon: myIcon }); };
  $('joinBtn').onclick = () => {
    const code = $('code').value;
    if (!/^\d{4}$/.test(code)) { homeError('Enter the 4-digit room code.'); $('code').focus(); return; }
    const name = readName();
    if (name) enter(`/api/rooms/${code}/join`, { name, code, icon: myIcon });
  };
  $('code').addEventListener('keydown', e => { if (e.key === 'Enter') $('joinBtn').click(); });

  /* ---------- connection ---------- */
  function connect() {
    if (!sess) return;
    if (ws) { ws.onclose = null; try { ws.close(); } catch {} }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sock = ws = new WebSocket(`${proto}//${location.host}/ws/${sess.code}?t=${sess.token}`);
    sock.onopen = () => { retry = 0; lastMsgAt = Date.now(); $('net').hidden = true; };
    sock.onmessage = e => {
      lastMsgAt = Date.now();
      if (e.data === 'pong') return;
      const msg = JSON.parse(e.data);
      if (msg.t === 'gone') { forget(); show('home'); homeError('That game has ended.'); return; }
      if (msg.t === 'state') gotState(msg.s, msg.me);
      if (msg.t === 'react' && REACTIONS[msg.r]) {
        reacts.set(msg.id, { r: msg.r, until: Date.now() + 3000 });
        render(); setTimeout(render, 3100);
      }
    };
    sock.onclose = e => {
      if (sock !== ws) return;
      ws = null;
      if (e.code === 4001 || !sess) { if (sess) { forget(); show('home'); homeError('That game has ended.'); } return; }
      if (e.code === 4000) { $('net').textContent = 'Opened on another tab or phone'; $('net').hidden = false; return; }
      $('net').textContent = 'Reconnecting…'; $('net').hidden = false;
      setTimeout(connect, Math.min(5000, 400 * 2 ** retry++));
    };
  }
  // keep-alive: the server answers "ping" without waking up; no answer for 45 s means a dead link
  setInterval(() => {
    if (ws?.readyState === 1) {
      if (Date.now() - lastMsgAt > 45_000) ws.close(); else ws.send('ping');
    }
  }, 20_000);
  // phones drop sockets when the screen locks: check right away when the page comes back
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !sess) return;
    if (!ws || ws.readyState > 1) connect(); else ws.send('ping');
  });
  function send(obj) { if (ws?.readyState === 1) ws.send(JSON.stringify(obj)); }
  // waiting for the server to answer a tap; released by the answer, or after 2 s if it was lost
  function setPending() {
    P.pending = true;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => { P.pending = false; render(); send({ t: 'sync' }); }, 2000);
  }

  function gotState(s, meId) {
    const prev = P.S;
    if (!prev || s.seq !== prev.seq) { P.pending = false; clearTimeout(pendingTimer); }
    P.S = s; P.me = meId;
    if (s.remaining !== null && s.remaining !== undefined) deadlineAt = performance.now() + s.remaining;
    onState?.(s, meId, prev);
    render();
  }

  function render() {
    const S = P.S;
    if (!S) return;
    if (S.phase !== 'over') $('over')?.classList.remove('open');
    if (S.phase === 'lobby') return renderLobby();
    show('game');
    renderGame();
  }

  /* ---------- reactions ---------- */
  function bubble(p) {
    const r = reacts.get(p.id);
    if (!r || Date.now() >= r.until) return '';
    // rows are rebuilt on every update: pick the animation up where it was, not from the start
    const delay = Date.now() - r.until + 3000;
    return `<span class="react" style="animation-delay:-${delay}ms" aria-label="${esc(p.name)} reacted ${REACTIONS[r.r]}">${REACTIONS[r.r]}</span>`;
  }
  for (const box of document.querySelectorAll('.reacts')) {
    for (const [k, emoji] of Object.entries(REACTIONS)) {
      const b = document.createElement('button');
      b.className = 'rx'; b.textContent = emoji; b.dataset.r = k; b.setAttribute('aria-label', `React ${emoji}`);
      b.onclick = () => {
        // the buttons stay live; a tap inside the gap is simply not sent
        if (Date.now() - lastReactAt < REACT_GAP_MS) return;
        lastReactAt = Date.now();
        send({ t: 'react', r: k });
      };
      box.append(b);
    }
  }

  /* ---------- lobby ---------- */
  function renderLobby() {
    const S = P.S, me = P.me;
    show('lobby');
    $('lobbyCode').textContent = S.code;
    $('roster').innerHTML = S.players.map(p => `<li class="${[p.id === me && 'me', !p.on && 'offline'].filter(Boolean).join(' ')}">${icon(p)}
      <span>${esc(p.name)}${p.id === me ? ' (you)' : ''}</span>${p.id === S.host ? '<span class="tagx">👑 HOST</span>' : ''}${bubble(p)}</li>`).join('');
    const host = P.player(S.host);
    const n = S.players.length;
    const isHost = S.host === me;
    $('startBtn').hidden = !isHost;
    $('startBtn').textContent = startLabel(n);
    $('startBtn').disabled = P.pending;
    $('lobbyMsg').textContent = isHost
      ? (n < maxPlayers ? `${n} of ${maxPlayers} joined. Share the code, then start.` : 'The room is full. Start when ready!')
      : `Waiting for ${host ? host.name : 'the host'} to start…`;
  }
  $('startBtn').onclick = () => { setPending(); send({ t: 'start' }); renderLobby(); };
  $('shareBtn').onclick = async () => {
    const url = `${location.origin}/?join=${P.S.code}`;
    const text = `Join my ${title} game! Code ${P.S.code}`;
    try {
      if (navigator.share) await navigator.share({ title, text, url });
      else { await navigator.clipboard.writeText(`${text} ${url}`); $('shareBtn').textContent = 'COPIED'; }
    } catch {}
  };
  function leave() {
    if (!confirm('Leave this game?')) return;
    send({ t: 'leave' });
    forget(); show('home');
  }
  $('leaveLobby').onclick = leave;
  $('leaveGame').onclick = leave;
  // from the game-over card: leave without asking
  function leaveRoom() {
    $('over')?.classList.remove('open');
    send({ t: 'leave' });
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    forget(); show('home'); homeError('');
  }

  /* ---------- turn clock and banners ---------- */
  // the bar shrinks with one CSS transition; the number ticks 4x a second
  let clockTimer = 0, clockFor = -1;
  function startClock(full) {
    const left = Math.max(0, deadlineAt - performance.now());
    if (clockFor !== P.S.seq) {
      clockFor = P.S.seq;
      const bar = $('bar'), dark = $('secsDark');
      const f = Math.min(1, left / (full || 60_000));
      // the dark copy of the number is clipped to the bar, shrinking with it on the same timing
      bar.style.transition = dark.style.transition = 'none';
      bar.style.transform = `scaleX(${f})`;
      dark.style.clipPath = `inset(0 ${(1 - f) * 100}% 0 0)`;
      void bar.offsetWidth;
      bar.style.transition = `transform ${left}ms linear`;
      dark.style.transition = `clip-path ${left}ms linear`;
      bar.style.transform = 'scaleX(0)';
      dark.style.clipPath = 'inset(0 100% 0 0)';
    }
    clearInterval(clockTimer);
    const tick = () => {
      const s = Math.max(0, Math.ceil((deadlineAt - performance.now()) / 1000));
      $('secs').textContent = $('secsDark').textContent = s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`;
      $('clock').classList.toggle('low', s <= 10);
      if (s === 0) clearInterval(clockTimer);
    };
    tick();
    clockTimer = setInterval(tick, 250);
  }

  function banner(text, cls) {
    const b = $('banner');
    b.className = 'banner'; b.textContent = text;
    void b.offsetWidth;
    b.className = `banner show ${cls || ''}`;
  }

  /* ---------- start ---------- */
  // after the game has set itself up (so its handlers exist before the first state arrives)
  queueMicrotask(() => {
    show('home');
    if (sess) { $('net').textContent = 'Reconnecting…'; $('net').hidden = false; connect(); }
  });
  return P;
}
