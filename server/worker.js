// The Cloudflare Worker and the Room Durable Object every party game shares.
//
//   import { createWorker } from '@bkjems/party-core/server/worker.js';
//   import * as G from './game.js';
//   const { worker, Room } = createWorker({ game: G, actions: { roll: (s, id, msg, now, rng) => G.roll(s, id, now, rng) } });
//   export default worker;
//   export { Room };
//
// Each 4-digit room is one Durable Object that holds the game in memory, saves it after each
// change, and talks to every phone over hibernatable WebSockets. Each phone is sent its own
// view (game.view(state, playerId, isConnected, now)), so a game can keep things secret.
//
// The game module (pure functions, see README) provides: createRoom, addPlayer, playerByToken,
// hostId, start, leave, reconnect, applyOfflineClock, tick, playAgain, view.

import { DurableObject } from 'cloudflare:workers';
import { cleanName } from './names.js';
import { rollDie, newToken, newCode } from './rng.js';
import { REACTIONS, REACT_GAP_MS } from '../shared/icons.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});
const CODE_RE = /^\d{4}$/;

// How long a quiet room lives before its code is freed.
export const TTL = { lobby: 30 * 60_000, play: 2 * 60 * 60_000, over: 30 * 60_000 };

async function limited(env, binding, request) {
  if (env.NO_RATE_LIMIT === '1' || !env[binding]) return false;
  const key = request.headers.get('cf-connecting-ip') || 'unknown';
  const { success } = await env[binding].limit({ key });
  return !success;
}

// {name, icon} from the request body, or {error}
async function readName(request) {
  try {
    const body = await request.json();
    const n = cleanName(body.name);
    return n.error ? n : { ...n, icon: typeof body.icon === 'string' ? body.icon : '' };
  } catch { return { error: 'Enter a name.' }; }
}

/**
 * @param game     the game's rules module
 * @param actions  game messages: { type: (s, id, msg, now, rng) => changed }, or
 *                 { type: { run, persist: false } } for cheap live updates not worth saving
 * @param roomOptions  env -> options passed to game.createRoom (test-only `--var` settings)
 */
export function createWorker({ game: G, actions = {}, roomOptions = () => ({}) }) {
  const worker = {
    async fetch(request, env) {
      const url = new URL(request.url);
      const path = url.pathname;

      if (path === '/api/rooms' && request.method === 'POST') {
        if (await limited(env, 'CREATE_LIMITER', request)) return json({ error: 'Too many new rooms. Wait a minute and try again.' }, 429);
        const n = await readName(request);
        if (n.error) return json(n, 400);
        for (let i = 0; i < 30; i++) {
          const code = newCode();
          const res = await env.ROOMS.get(env.ROOMS.idFromName(code)).create(code, n.name, n.icon, roomOptions(env));
          if (!res.error) return json({ code, ...res });
        }
        return json({ error: 'Every room code is in use. Try again in a few minutes.' }, 503);
      }

      let m = path.match(/^\/api\/rooms\/([^/]+)\/join$/);
      if (m && request.method === 'POST') {
        if (await limited(env, 'JOIN_LIMITER', request)) return json({ error: 'Too many tries. Wait a minute and try again.' }, 429);
        if (!CODE_RE.test(m[1])) return json({ error: 'Room codes are 4 digits.' }, 400);
        const n = await readName(request);
        if (n.error) return json(n, 400);
        const res = await env.ROOMS.get(env.ROOMS.idFromName(m[1])).join(n.name, n.icon);
        return json(res, res.error ? (res.notFound ? 404 : 409) : 200);
      }

      m = path.match(/^\/ws\/(\d{4})$/);
      if (m) {
        if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
        return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
      }

      if (path.startsWith('/api/') || path.startsWith('/ws/')) return json({ error: 'Not found' }, 404);
      return env.ASSETS.fetch(request);
    },
  };

  class Room extends DurableObject {
    constructor(ctx, env) {
      super(ctx, env);
      this.s = null;
      this.reacted = new Map();   // player id -> last reaction time; lost on hibernation, which only resets the limit
      ctx.blockConcurrencyWhile(async () => { this.s = (await ctx.storage.get('s')) || null; });
      // phones send "ping" every 20 s; answered without waking the object
      ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    connected = id => this.ctx.getWebSockets(String(id)).some(ws => ws.readyState === WebSocket.OPEN);

    expired(now) { return !this.s || now - this.s.touched > TTL[this.s.phase]; }

    async create(code, name, icon, opts) {
      const now = Date.now();
      if (!this.expired(now)) return { error: 'taken' };
      await this.ctx.storage.deleteAll();
      this.s = G.createRoom(code, now, opts);
      const token = newToken();
      const { player } = G.addPlayer(this.s, name, token, { icon });
      await this.save(now);
      return { token, id: player.id };
    }

    async join(name, icon) {
      const now = Date.now();
      if (this.expired(now)) return { error: 'No game with that code.', notFound: true };
      const token = newToken();
      const res = G.addPlayer(this.s, name, token, { icon });
      if (res.error) return res;
      await this.save(now);
      this.broadcast(now);
      return { token, id: res.player.id };
    }

    async fetch(request) {
      const now = Date.now();
      const token = new URL(request.url).searchParams.get('t') || '';
      const p = !this.expired(now) && G.playerByToken(this.s, token);
      const [client, server] = Object.values(new WebSocketPair());
      if (!p || p.left) {
        // tell the phone plainly so it forgets this room instead of retrying forever
        server.accept();
        server.send('{"t":"gone"}');
        server.close(4001, 'Room closed');
        return new Response(null, { status: 101, webSocket: client });
      }
      // one live connection per player: close an older one (another tab, or a stale socket)
      for (const old of this.ctx.getWebSockets(String(p.id))) {
        try { old.close(4000, 'Opened somewhere else'); } catch {}
      }
      this.ctx.acceptWebSocket(server, [String(p.id)]);
      G.reconnect(this.s, p.id, now);
      await this.save(now);
      this.broadcast(now);
      return new Response(null, { status: 101, webSocket: client });
    }

    async webSocketMessage(ws, raw) {
      if (!this.s || typeof raw !== 'string' || raw.length > 256) return;
      let msg; try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg.t !== 'string') return;
      const id = Number(this.ctx.getTags(ws)[0]);
      const s = this.s, now = Date.now();
      let changed = false, persist = true;
      switch (msg.t) {
        case 'start':
          if (G.hostId(s, this.connected) === id) changed = G.start(s, now, rollDie);
          break;
        case 'again':
          if (G.hostId(s, this.connected) === id) changed = G.playAgain(s);
          break;
        case 'leave':
          G.leave(s, id, now); changed = true;
          ws.close(1000, 'Left');
          break;
        case 'sync': this.sendTo(ws, now); return;
        case 'react': {   // not game state: passed on to every phone, never saved
          const p = s.players.find(q => q.id === id);
          if (!p || p.left || !Object.hasOwn(REACTIONS, msg.r)) return;
          if (now - (this.reacted.get(id) || 0) < REACT_GAP_MS - 100) return;
          this.reacted.set(id, now);
          this.sendAll(`{"t":"react","id":${id},"r":"${msg.r}"}`);
          return;
        }
        default: {
          const a = Object.hasOwn(actions, msg.t) && actions[msg.t];
          if (!a) return;
          const run = typeof a === 'function' ? a : a.run;
          changed = !!run(s, id, msg, now, rollDie);
          if (a.persist === false) persist = false;
        }
      }
      if (!changed) return this.sendTo(ws, now); // rejected: resync that phone
      if (G.applyOfflineClock(s, now, this.connected)) persist = true;
      if (persist) await this.save(now); else s.touched = now;
      this.broadcast(now);
    }

    async webSocketClose(ws) { await this.dropped(ws); }
    async webSocketError(ws) { await this.dropped(ws); }

    // a phone went away: if it was that player's turn, their clock shortens
    async dropped(ws) {
      if (!this.s) return;
      const now = Date.now();
      const isOn = id => this.ctx.getWebSockets(String(id)).some(w => w !== ws && w.readyState === WebSocket.OPEN);
      if (G.applyOfflineClock(this.s, now, isOn)) await this.save(now);
      this.broadcast(now, ws);
    }

    async alarm() {
      const now = Date.now();
      if (!this.s) return;
      if (this.expired(now)) {
        for (const ws of this.ctx.getWebSockets()) { try { ws.close(4001, 'Room closed'); } catch {} }
        this.s = null;
        await this.ctx.storage.deleteAll();
        return;
      }
      if (G.tick(this.s, now, rollDie, this.connected)) {
        G.applyOfflineClock(this.s, now, this.connected);  // the next player may be offline too
        await this.save(now);
        this.broadcast(now);
      } else {
        await this.schedule();
      }
    }

    async save(now) {
      this.s.touched = now;
      await this.ctx.storage.put('s', this.s);
      await this.schedule();
    }

    // One alarm does both jobs: the next game deadline, or freeing an idle room.
    async schedule() {
      const s = this.s;
      const cleanup = s.touched + TTL[s.phase] + 1000;
      const at = s.deadline != null ? Math.min(s.deadline, cleanup) : cleanup;
      const cur = await this.ctx.storage.getAlarm();
      if (cur !== at) await this.ctx.storage.setAlarm(at);
    }

    // Every phone gets the whole game on each change, built for that player.
    broadcast(now, closing = null) {
      const isOn = id => this.ctx.getWebSockets(String(id)).some(ws => ws !== closing && ws.readyState === WebSocket.OPEN);
      for (const ws of this.ctx.getWebSockets()) {
        if (ws === closing) continue;
        this.sendTo(ws, now, isOn);
      }
    }

    sendAll(str) {
      for (const ws of this.ctx.getWebSockets()) { try { ws.send(str); } catch {} }
    }

    sendTo(ws, now, isOn = this.connected) {
      const me = Number(this.ctx.getTags(ws)[0]);
      const body = JSON.stringify(G.view(this.s, me, isOn, now));
      try { ws.send(`{"t":"state","me":${me},"s":${body}}`); } catch {}
    }
  }

  return { worker, Room };
}
