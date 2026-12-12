/**
 * Terminal key sequences for the on-screen key bar, and the Ctrl / Alt
 * modifiers it holds for the next key (from react-native-app's Remote Terminal).
 */

export interface Mods {
  ctrl: boolean;
  alt: boolean;
}

export const NO_MODS: Mods = { ctrl: false, alt: false };

const CTRL_MAP: Record<string, string> = {
  '@': '\x00',
  ' ': '\x00',
  '[': '\x1b',
  '\\': '\x1c',
  ']': '\x1d',
  '^': '\x1e',
  _: '\x1f',
  '?': '\x7f',
};

/** One typed character with the held modifiers applied. */
export function applyMods(data: string, mods: Mods): string {
  if (!mods.ctrl && !mods.alt) return data;
  let out = data;
  if (data.length === 1 && mods.ctrl) {
    const ch = data.toLowerCase();
    if (ch >= 'a' && ch <= 'z') out = String.fromCharCode(ch.charCodeAt(0) - 96);
    else if (CTRL_MAP[data]) out = CTRL_MAP[data];
  }
  return mods.alt ? `\x1b${out}` : out;
}

export type Arrow = 'up' | 'down' | 'right' | 'left';
const ARROW_CODE: Record<Arrow, string> = { up: 'A', down: 'B', right: 'C', left: 'D' };

export function arrowKey(dir: Arrow, mods: Mods): string {
  const mod = 1 + (mods.alt ? 2 : 0) + (mods.ctrl ? 4 : 0);
  return mod === 1 ? `\x1b[${ARROW_CODE[dir]}` : `\x1b[1;${mod}${ARROW_CODE[dir]}`;
}

/**
 * Text from the input box. Bracketed paste when the program asked for it
 * (Claude Code, zsh): a multi-line prompt arrives whole, then Enter submits.
 */
export function promptInput(text: string, bracketedPaste: boolean): { body: string; enter: boolean } {
  if (bracketedPaste) return { body: `\x1b[200~${text}\x1b[201~`, enter: true };
  return { body: `${text.replace(/\r?\n/g, '\r')}\r`, enter: false };
}

/** Pasted text: bracketed when the program asked for it, otherwise newlines as CR. */
export function pasteInput(text: string, bracketedPaste: boolean): string {
  return bracketedPaste ? `\x1b[200~${text}\x1b[201~` : text.replace(/\r?\n/g, '\r');
}
