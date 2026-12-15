// Player icons, shared by the phone (the picker) and the server (which accepts only these).
export const ICONS = ['🐸', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐷', '🐵', '🦄', '🐙',
  '🐢', '🦖', '🐳', '🦉', '🐝', '🦋', '🌵', '🍕', '🚀', '⚽', '🎸', '👑'];
export const AI_ICON = '🤖';
export const iconOr = icon => (ICONS.includes(icon) ? icon : ICONS[0]);

// Quick reactions a player can send to the room: the key goes over the wire, the server accepts only these.
export const REACTIONS = { nice: '👏', ouch: '😬', fire: '🔥', lol: '😂', hurry: '⏰', gg: '🤝' };
export const REACT_GAP_MS = 1_500;   // one reaction per player per 1.5 s
