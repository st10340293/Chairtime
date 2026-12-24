// South African phone numbers to E.164. Returns null when invalid.
// Accepts: 082 123 4567, 27821234567, +27 82 123 4567, 0027821234567.

export function normalisePhone(input) {
  if (typeof input !== 'string') return null;
  let s = input.replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  else if (s.startsWith('00')) s = s.slice(2);
  else if (s.startsWith('0')) s = '27' + s.slice(1);

  // 27 + 9 digits; first digit 1-8 covers landlines and mobiles
  return /^27[1-8]\d{8}$/.test(s) ? '+' + s : null;
}
