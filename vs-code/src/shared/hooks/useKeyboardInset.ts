import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  Keyboard,
  Platform,
  StatusBar,
  type KeyboardEvent,
  type View,
} from 'react-native';

/**
 * (From react-native-app's Remote Terminal, with the status-bar offset fix.)
 * How far the keyboard covers `ref`'s view, to pad its bottom by. Measured
 * rather than assumed: Android 15+ apps are drawn edge to edge and the window
 * no longer shrinks for the keyboard (adjustResize does nothing), while older
 * Android versions still shrink it. Measuring the overlap gives the right
 * padding on both, and on iOS, without padding twice.
 */
export function useKeyboardInset(ref: RefObject<View | null>): number {
  const [inset, setInset] = useState(0);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    const measure = (e: KeyboardEvent) => {
      // screenY is in screen coordinates; measureInWindow on Android is relative to the
      // area below the status bar (a view drawn under it reports y = -statusBarHeight).
      const keyboardTop = e.endCoordinates.screenY - (Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 0);
      const height = e.endCoordinates.height;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      // Wait a frame: on resizing windows the layout settles after the event.
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        const node = ref.current;
        if (!node) return setInset(height);
        node.measureInWindow((_x, y, _w, h) => {
          if (!h) return setInset(height);
          const overlap = Math.round(y + h - keyboardTop);
          // The keyboard may sit above a navigation bar the view extends under: allow for it.
          setInset(Math.max(0, Math.min(overlap, height + 64)));
        });
      });
    };
    const hide = () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      setInset(0);
    };
    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subs = [
      Keyboard.addListener(showEvent, measure),
      Keyboard.addListener(hideEvent, hide),
      ...(Platform.OS === 'ios'
        ? [Keyboard.addListener('keyboardWillChangeFrame', measure)]
        : []),
    ];
    return () => {
      subs.forEach(s => s.remove());
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [ref]);

  return inset;
}
