import {
  errorCodes,
  isErrorWithCode,
  pick,
  types,
} from '@react-native-documents/picker';
import NativeRemoteTerminal from '@/specs/NativeRemoteTerminal';
import { fromBase64 } from '@/services/remoteTerminal';

/** An image ready to send to the computer. */
export interface PickedImage {
  bytes: Uint8Array;
  mime: string;
}

export class ImageError extends Error {
  constructor(readonly code: 'not_image' | 'too_large' | 'read_failed') {
    super(code);
    this.name = 'ImageError';
  }
}

/** Android only for now (the native helper). */
export const imagesSupported = (): boolean => !!NativeRemoteTerminal;

const parse = (json: string): PickedImage | null => {
  if (!json) return null;
  const { data, mime } = JSON.parse(json) as { data: string; mime: string };
  const bytes = fromBase64(data);
  return bytes ? { bytes, mime } : null;
};

const asImageError = (error: unknown): ImageError => {
  const code = (error as { code?: string })?.code;
  return new ImageError(
    code === 'not_image' || code === 'too_large' ? code : 'read_failed',
  );
};

/** The image on the clipboard, or null when there is none. */
export async function clipboardImage(): Promise<PickedImage | null> {
  if (!NativeRemoteTerminal) return null;
  try {
    return parse(await NativeRemoteTerminal.readClipboardImage());
  } catch (error) {
    throw asImageError(error);
  }
}

/** A picture chosen with the system picker, or null when cancelled. */
export async function pickImage(): Promise<PickedImage | null> {
  if (!NativeRemoteTerminal) return null;
  let uri: string;
  try {
    const [file] = await pick({ type: [types.images] });
    if (!file || file.error) return null;
    uri = file.uri;
  } catch (error) {
    if (isErrorWithCode(error) && error.code === errorCodes.OPERATION_CANCELED)
      return null;
    throw new ImageError('read_failed');
  }
  try {
    return parse(await NativeRemoteTerminal.readImage(uri));
  } catch (error) {
    throw asImageError(error);
  }
}

/** Terminal text to the clipboard (marked sensitive). */
export async function copyText(text: string): Promise<boolean> {
  if (!NativeRemoteTerminal || !text) return false;
  try {
    return await NativeRemoteTerminal.copyText(text);
  } catch {
    return false;
  }
}
