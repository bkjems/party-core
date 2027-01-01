# party-core

The shared parts of the phone party games on Cloudflare Workers: rooms with 4-digit codes,
the lobby, WebSocket connections, reactions, the turn clock and banners. Each game supplies
its own rules and game screen.

Used by:
- **Farkle Party**: https://farkle.westons.org/ (`bkjems/farkle-mp`)
- **Liar's Dice**: https://liarsdice.westons.org/ (`bkjems/liars-dice`)
- **Ship, Captain & Crew**: https://crew.westons.org/ (`bkjems/ship-captain-crew`)
- **Bank**: https://bank.westons.org/ (`bkjems/bank`)
- **LCR**: https://lcr.westons.org/ (`bkjems/LCR`)
- **Tenzi**: https://tenzi.westons.org/ (`bkjems/tenzi`), where everyone plays at once: see its README for
  what that changes (`setPending` is released by any player's update)
- **High Rollers**: https://highrollers.westons.org/ (`bkjems/high-rollers`)

Start a new game from **`bkjems/party-game-template`**.

## What's in it

| File | Runs on | What it does |
|---|---|---|
| `server/worker.js` | Worker | `createWorker({ game, actions, roomOptions })` returns the fetch handler and the `Room` Durable Object: create/join (`/api/rooms`, `/api/rooms/:code/join`), the WebSocket (`/ws/:code`), per-IP rate limits, one socket per player, reconnect, host-only start / play again, leave, reactions, the alarm (game deadlines and freeing idle rooms), and sending **each phone its own view** |
| `server/players.js` | Worker | `playerByToken`, `hostId`, `joinError`, `removeFromLobby`, `dropGone` for a game's rules |
| `server/names.js` | Worker | `cleanName`: trims names, 15 characters max, profanity filter |
| `server/rng.js` | Worker | `rollDie` (unbiased, secure), `newToken`, `newCode` |
| `shared/icons.js` | both | the 24 player icons, the computer's 🤖, the 6 reactions |
| `client/party.js` | phone | `createParty({ key, title, onState, renderGame })`: home screen (name, icon, create/join, "No game with code 1234."), lobby, Share, connection and reconnect, reactions, `startClock`, `banner`, `dieHTML`/`dieEl` |
| `client/sound.js` | phone | Web Audio on/off switch, unlock on tap, `clack`, `thud`, `tone` |
| `copy-client.mjs` | build | copies `client/` and `shared/icons.js` into the game's `public/core/` |

## Using it in a game

`package.json`:
```json
"dependencies": { "@bkjems/party-core": "github:bkjems/party-core#v1.0.0" }
```

`wrangler.jsonc` (the build command runs on `wrangler dev` and `wrangler deploy`, including
Workers Builds; add `public/core/` to `.gitignore`):
```jsonc
"assets": { "directory": "./public", "binding": "ASSETS" },
"build": { "command": "node node_modules/@bkjems/party-core/copy-client.mjs" },
"durable_objects": { "bindings": [{ "name": "ROOMS", "class_name": "Room" }] },
"migrations": [{ "tag": "v1", "new_sqlite_classes": ["Room"] }],
"ratelimits": [
  { "name": "JOIN_LIMITER", "namespace_id": "<unique number>", "simple": { "limit": 20, "period": 60 } },
  { "name": "CREATE_LIMITER", "namespace_id": "<unique number>", "simple": { "limit": 10, "period": 60 } }
]
```

`src/worker.js`:
```js
import { createWorker } from '@bkjems/party-core/server/worker.js';
import * as G from './game.js';

const { worker, Room } = createWorker({
  game: G,
  actions: {                       // the game's own messages from phones
    roll: (s, id, msg, now, rng) => G.roll(s, id, now, rng),
    pick: { run: (s, id, msg) => G.pick(s, id, msg.i), persist: false },  // live, not saved
  },
  roomOptions: env => ({ decisionMs: Number(env.DECISION_MS) || undefined }),  // test-only --var settings
});
export default worker;
export { Room };
```

`public/app.js`:
```js
import { createParty, $, esc, icon, dieHTML } from './core/party.js';
let S = null, me = null;
const P = createParty({
  key: 'my-game', title: 'My Game',
  onState(s, meId, prev) { S = s; me = meId; /* banners, sounds on changes */ },
  renderGame() { /* draw the game screen from S; P.pending is true while a tap is in flight */ },
});
// taps: P.setPending(); P.send({ t: 'roll' });
```

### The game module (`src/game.js`)

Pure functions; no I/O. Every function gets `now` (and dice from `rng`) so tests control time
and dice. The room state `s` must have `phase` (`'lobby' | 'play' | 'over'`), `players`,
`tokens`, `seq` (bump on every change), `deadline` (ms or `null`) and `touched`.

| Export | Called when |
|---|---|
| `createRoom(code, now, options)` | a room is created |
| `addPlayer(s, name, token, { icon })` → `{ player }` or `{ error }` | create / join (use `joinError`) |
| `playerByToken`, `hostId` | re-export from `server/players.js` |
| `start(s, now, rng)` → changed | the host taps Start |
| `leave(s, id, now)` | a player leaves (use `removeFromLobby` in the lobby) |
| `reconnect(s, id, now)` | a phone (re)connects |
| `applyOfflineClock(s, now, isConnected)` → changed | after every change: shorten a disconnected player's clock |
| `tick(s, now, rng, isConnected)` → changed | `s.deadline` passed: timeouts, the computer's moves, pauses |
| `playAgain(s)` → changed | the host taps Play again (use `dropGone`) |
| `view(s, viewerId, isConnected, now)` | building what one phone is sent; leave out anything that player must not see |

### The page (`public/index.html`)

`createParty` expects these ids: `home`, `lobby`, `game`, `name`, `icons`, `code`,
`createBtn`, `joinBtn`, `homeErr`, `lobbyCode`, `shareBtn`, `roster`, `lobbyMsg`, `startBtn`,
`leaveLobby`, `leaveGame`, `net`, `over`, `banner`, `clock`, `bar`, `secs`, `secsDark`, plus
`.reacts` boxes for the reaction buttons. Styling is up to each game.

## Changing it

1. Change and test here (`npm test`).
2. Try it in a game with `"@bkjems/party-core": "file:../party-core"`, run its tests.
3. Commit, tag (`git tag v1.1.0 && git push --tags`), and point each game at the new tag.
   Games on an older tag keep working until they move.
