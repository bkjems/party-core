// Randomness from the platform's secure source: dice, secret player tokens, room codes.

// Unbiased die roll, 1-6.
export function rollDie() {
  const b = new Uint8Array(1);
  do crypto.getRandomValues(b); while (b[0] >= 252);
  return (b[0] % 6) + 1;
}

export const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
export const newCode = () => String(crypto.getRandomValues(new Uint16Array(1))[0] % 10000).padStart(4, '0');
