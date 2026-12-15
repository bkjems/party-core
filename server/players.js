// Player helpers every game's rules share. A room state `s` has `players` (seat order),
// `tokens` (secret token -> player id, never sent to phones) and `seq`.

export const playerByToken = (s, token) => s.players.find(p => p.id === s.tokens[token]) || null;

// Host: the first player in seat order who is still in and connected (the next one takes
// over when the host drops), else the first still in. The computer is never host.
export function hostId(s, isConnected) {
  const live = s.players.filter(p => !p.left && !p.ai);
  return (live.find(p => isConnected(p.id)) || live[0] || {}).id ?? null;
}

// Checks shared by every lobby: started, full, duplicate name. Returns an error string or null.
export function joinError(s, name, maxPlayers) {
  if (s.phase !== 'lobby') return 'That game has already started.';
  if (s.players.length >= maxPlayers) return `That room is full (${maxPlayers} players).`;
  if (s.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return 'That name is taken in this room.';
  return null;
}

// Leaving from the lobby frees the seat and the token; the game handles leaving mid-game.
export function removeFromLobby(s, id) {
  const i = s.players.findIndex(p => p.id === id);
  if (i < 0) return false;
  s.players.splice(i, 1);
  for (const t in s.tokens) if (s.tokens[t] === id) delete s.tokens[t];
  return true;
}

// Play again: drop the computer and players who left, and their tokens.
export function dropGone(s) {
  const gone = new Set(s.players.filter(p => p.ai || p.left).map(p => p.id));
  s.players = s.players.filter(p => !gone.has(p.id));
  for (const t in s.tokens) if (gone.has(s.tokens[t])) delete s.tokens[t];
}
