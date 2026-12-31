/**
 * Pure char-code string helpers used by reversion-fallback.js.
 * Zero RegExp / String.prototype.replace / Array.from / Symbol.iterator dependencies,
 * making them both prototype-tamper-proof and directly unit-testable.
 */

const DEFAULT_PRIMITIVES = {
  strCharCodeAt: (s, i) => s.charCodeAt(i),
  strSlice: (s, a, b) => s.slice(a, b),
  strTrim: (s) => s.trim(),
  arrPush: (arr, v) => arr.push(v),
  arrJoin: (arr, sep) => arr.join(sep),
};

export function normalizePastedText(stripNewlines, rawText, p = DEFAULT_PRIMITIVES) {
  const s = typeof rawText === 'string' ? rawText : '';
  // Fast path: zero allocations when no CR (or LF when stripping) is present
  let needsRewrite = false;
  for (let i = 0; i < s.length; i++) {
    const c = p.strCharCodeAt(s, i);
    if (c === 13 || (stripNewlines && c === 10)) {
      needsRewrite = true;
      break;
    }
  }
  if (!needsRewrite) return s;

  const out = [];
  for (let i = 0; i < s.length; i++) {
    const c = p.strCharCodeAt(s, i);
    if (c === 13) {
      if (i + 1 < s.length && p.strCharCodeAt(s, i + 1) === 10) {
        i += 1;
      }
      if (!stripNewlines) p.arrPush(out, '\n');
    } else if (c === 10) {
      if (!stripNewlines) p.arrPush(out, '\n');
    } else {
      p.arrPush(out, p.strSlice(s, i, i + 1));
    }
  }
  return p.arrJoin(out, '');
}

/**
 * Pure char-code numeric check equivalent to HTML5 floating-point number syntax
 * (requires at least one significand digit; rejects "", "-", ".", "-.", "e5").
 */
export function isNumericString(raw, p = DEFAULT_PRIMITIVES) {
  const s = p.strTrim(typeof raw === 'string' ? raw : '');
  const len = s.length;
  if (len === 0) return false;
  let i = 0;
  let hasDigits = false;
  if (i < len && p.strCharCodeAt(s, i) === 45) i += 1; // '-'
  while (i < len) {
    const c = p.strCharCodeAt(s, i);
    if (c >= 48 && c <= 57) {
      hasDigits = true;
      i += 1;
    } else {
      break;
    }
  }
  if (i < len && p.strCharCodeAt(s, i) === 46) {
    i += 1;
    while (i < len) {
      const c = p.strCharCodeAt(s, i);
      if (c >= 48 && c <= 57) {
        hasDigits = true;
        i += 1;
      } else {
        break;
      }
    }
  }
  if (!hasDigits) return false;
  if (i < len) {
    const c = p.strCharCodeAt(s, i);
    if (c === 101 || c === 69) {
      i += 1;
      if (i < len) {
        const sign = p.strCharCodeAt(s, i);
        if (sign === 43 || sign === 45) i += 1;
      }
      let expDigits = 0;
      while (i < len) {
        const d = p.strCharCodeAt(s, i);
        if (d >= 48 && d <= 57) {
          i += 1;
          expDigits += 1;
        } else {
          break;
        }
      }
      if (expDigits === 0) return false;
    }
  }
  return i === len;
}

/**
 * Bounded UTF-16 code-point slicer (handles surrogate pairs, avoids unbounded Array.from).
 */
export function sliceCodePoints(str, limit, p = DEFAULT_PRIMITIVES) {
  const s = typeof str === 'string' ? str : '';
  const chars = [];
  let idx = 0;
  let count = 0;
  while (idx < s.length && count < limit) {
    const code = p.strCharCodeAt(s, idx);
    let step = 1;
    if (code >= 0xd800 && code <= 0xdbff && idx + 1 < s.length) {
      const next = p.strCharCodeAt(s, idx + 1);
      if (next >= 0xdc00 && next <= 0xdfff) step = 2;
    }
    p.arrPush(chars, p.strSlice(s, idx, idx + step));
    idx += step;
    count += 1;
  }
  const rest = idx < s.length ? p.strSlice(s, idx) : '';
  return { chars, rest };
}
