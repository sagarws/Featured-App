import type { TFunction } from 'i18next';
import type { ConnectionError } from '@/services/remoteTerminal';

/** A connection error in the user's language; the computer's own text when there is no translation. */
export function errorText(t: TFunction, error: ConnectionError): string {
  const key = `remoteTerminal.errors.${error.code}`;
  const text = t(key);
  return text === key ? error.message : text;
}
