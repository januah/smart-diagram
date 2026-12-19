/**
 * Zero-dependency JSON tokenizer and cross-browser syntax error locator (UX-20).
 *
 * Works identically in Chromium, Firefox, and Safari/WebKit without relying on
 * engine-specific `SyntaxError.message` formats like `"at position N"`.
 */

export interface JsonToken {
  type: 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct' | 'plain';
  text: string;
}

export interface JsonSyntaxLocation {
  line: number;
  column: number;
  offset: number;
  message: string;
}

function offsetToLineCol(src: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, src.length));
  let line = 1;
  let col = 1;
  for (let i = 0; i < clamped; i++) {
    if (src[i] === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, column: col };
}

/**
 * Deterministic RFC 8259 recursive-descent JSON scanner that returns the exact
 * line/column of the first syntax error, or null when valid.
 */
export function findJsonSyntaxError(input: string): JsonSyntaxLocation | null {
  try {
    JSON.parse(input);
    return null;
  } catch (err) {
    // Use our scanner for a consistent cross-browser line/column location.
    const fallbackMsg = err instanceof Error ? err.message : 'Invalid JSON';
    let pos = 0;
    const len = input.length;

    const fail = (at: number, reason: string): JsonSyntaxLocation => {
      const { line, column } = offsetToLineCol(input, at);
      return { line, column, offset: at, message: reason };
    };

    const skipWs = (): void => {
      while (pos < len) {
        const c = input[pos];
        if (c === ' ' || c === '\t' || c === '\n' || c === '\r') pos++;
        else break;
      }
    };

    const parseString = (): JsonSyntaxLocation | null => {
      if (input[pos] !== '"') return fail(pos, 'Expected string opening quote');
      pos++;
      while (pos < len) {
        const c = input[pos]!;
        const code = input.charCodeAt(pos);
        if (c === '"') {
          pos++;
          return null;
        }
        if (c === '\\') {
          pos++;
          if (pos >= len) return fail(pos, 'Unterminated escape sequence');
          const esc = input[pos]!;
          if (esc === 'u') {
            if (!/^[0-9a-fA-F]{4}$/.test(input.slice(pos + 1, pos + 5))) {
              return fail(pos, 'Invalid \\u escape sequence');
            }
            pos += 5;
          } else if ('"\\/bfnrt'.includes(esc)) {
            pos++;
          } else {
            return fail(pos, `Invalid escape "\\${esc}"`);
          }
          continue;
        }
        if (code < 0x20) {
          return fail(pos, 'Unescaped control character in string');
        }
        pos++;
      }
      return fail(pos, 'Unterminated string literal');
    };

    const parseNumber = (): JsonSyntaxLocation | null => {
      const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(input.slice(pos));
      if (!m) return fail(pos, 'Invalid number');
      pos += m[0].length;
      return null;
    };

    const parseValue = (): JsonSyntaxLocation | null => {
      skipWs();
      if (pos >= len) return fail(pos, 'Unexpected end of JSON input');
      const ch = input[pos]!;
      if (ch === '"') return parseString();
      if (ch === '{') {
        pos++;
        skipWs();
        if (pos < len && input[pos] === '}') {
          pos++;
          return null;
        }
        for (;;) {
          skipWs();
          if (pos >= len) return fail(pos, 'Expected object key or "}"');
          if (input[pos] !== '"') return fail(pos, `Expected quoted property name, got "${input[pos]}"`);
          const ke = parseString();
          if (ke) return ke;
          skipWs();
          if (input[pos] !== ':') return fail(pos, `Expected ":" after property name`);
          pos++;
          const ve = parseValue();
          if (ve) return ve;
          skipWs();
          if (pos >= len) return fail(pos, 'Expected "," or "}"');
          if (input[pos] === '}') {
            pos++;
            return null;
          }
          if (input[pos] !== ',') return fail(pos, `Expected "," or "}", got "${input[pos]}"`);
          pos++;
        }
      }
      if (ch === '[') {
        pos++;
        skipWs();
        if (pos < len && input[pos] === ']') {
          pos++;
          return null;
        }
        for (;;) {
          const ve = parseValue();
          if (ve) return ve;
          skipWs();
          if (pos >= len) return fail(pos, 'Expected "," or "]"');
          if (input[pos] === ']') {
            pos++;
            return null;
          }
          if (input[pos] !== ',') return fail(pos, `Expected "," or "]", got "${input[pos]}"`);
          pos++;
        }
      }
      if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber();
      for (const lit of ['true', 'false', 'null'] as const) {
        if (input.startsWith(lit, pos)) {
          pos += lit.length;
          return null;
        }
      }
      return fail(pos, `Unexpected token "${ch}"`);
    };

    const errLoc = parseValue();
    if (errLoc) return errLoc;
    skipWs();
    if (pos < len) {
      return fail(pos, `Unexpected trailing token "${input[pos]}"`);
    }
    const { line, column } = offsetToLineCol(input, len);
    return { line, column, offset: len, message: fallbackMsg };
  }
}

/** Tokenize raw JSON text for syntax highlighting (no dangerouslySetInnerHTML). */
export function tokenizeJson(input: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  const re =
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\],:]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'plain', text: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      if (match[2] !== undefined) {
        tokens.push({ type: 'key', text: match[1] });
        tokens.push({ type: 'plain', text: match[2] });
      } else {
        tokens.push({ type: 'string', text: match[1] });
      }
    } else if (match[3] !== undefined) {
      tokens.push({ type: 'boolean', text: match[3] });
    } else if (match[0] === 'null') {
      tokens.push({ type: 'null', text: 'null' });
    } else if (/^-?\d/.test(match[0])) {
      tokens.push({ type: 'number', text: match[0] });
    } else {
      tokens.push({ type: 'punct', text: match[0] });
    }
    lastIndex = re.lastIndex;
  }
  if (lastIndex < input.length) {
    tokens.push({ type: 'plain', text: input.slice(lastIndex) });
  }
  return tokens;
}
