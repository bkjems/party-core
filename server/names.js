// Player-name cleanup and a small profanity filter.

const NAME_MAX = 15;

// Words blocked anywhere in a name (long enough not to hit ordinary words).
const ANYWHERE = ['fuck', 'shit', 'bitch', 'cunt', 'nigger', 'nigga', 'faggot', 'whore', 'slut', 'pussy',
  'bastard', 'asshole', 'retard', 'penis', 'vagina', 'porn', 'twat', 'wank', 'jizz', 'dildo', 'boob'];
// Words blocked only as a whole word, so real names like Cassie, Dickens or Hancock still work.
const WHOLE = ['dick', 'cock', 'rape', 'ass', 'fag', 'tit', 'tits', 'cum', 'sex', 'nazi', 'kkk', 'hitler', 'arse', 'piss', 'damn', 'hell', 'crap'];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't' };

function normalize(text) {
  return text.toLowerCase().replace(/[0134578@$!|+]/g, ch => LEET[ch] || ch);
}

export function isProfane(name) {
  const norm = normalize(name);
  const squashed = norm.replace(/[^a-z]/g, '');              // "f.u.c.k" -> "fuck"
  const deduped = squashed.replace(/(.)\1+/g, '$1');          // "fuuuck" -> "fuck"
  for (const w of ANYWHERE) {
    const wd = w.replace(/(.)\1+/g, '$1');
    // only compare the squashed-repeats form when it is still a long, distinctive word ("boob" -> "bob" is not)
    if (squashed.includes(w) || (wd.length >= 4 && deduped.includes(wd))) return true;
  }
  const words = norm.split(/[^a-z]+/).filter(Boolean);
  if (words.some(w => WHOLE.includes(w) || WHOLE.includes(w.replace(/(.)\1+/g, '$1')))) return true;
  return WHOLE.includes(squashed);
}

// Returns {name} or {error}.
export function cleanName(raw) {
  if (typeof raw !== 'string') return { error: 'Enter a name.' };
  // drop control and invisible characters, collapse spaces
  const name = raw.normalize('NFC').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim();
  if (!name) return { error: 'Enter a name.' };
  if ([...name].length > NAME_MAX) return { error: `Names are at most ${NAME_MAX} characters.` };
  if (isProfane(name)) return { error: 'Please pick a different name.' };
  return { name };
}
