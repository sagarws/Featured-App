import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * Codegen spec for Remote Terminal's clipboard / image helper
 * (android/app/src/main/java/com/rnboilerplate/remoteterminal/RemoteTerminalModule.kt).
 *
 * Only the remoteTerminal feature's service layer may import this file.
 * Android only: on iOS (and under Jest) the module is absent and `get`
 * returns null.
 *
 * Images are returned as JSON `{"data": "<base64>", "mime": "image/png"}`:
 * PNG, JPEG, GIF and WebP up to 5 MB as they are; anything else the system
 * can decode (HEIC, very large photos) re-encoded as JPEG, at most 2560 px
 * on the long side. Nothing here is logged.
 */
export interface Spec extends TurboModule {
  /** Copies terminal text, marked sensitive (no clipboard preview). */
  copyText(text: string): Promise<boolean>;
  /** The image on the clipboard as JSON (see above), or '' when there is none. */
  readClipboardImage(): Promise<string>;
  /** Reads a picked image (`content://` or `file://`) as JSON (see above). Rejects `not_image` / `too_large` / `read_failed`. */
  readImage(uri: string): Promise<string>;
}

export default TurboModuleRegistry.get<Spec>('RemoteTerminal');
