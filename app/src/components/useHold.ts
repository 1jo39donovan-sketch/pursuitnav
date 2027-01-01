// A button's press-and-hold (holdPress.ts) with its filling bar.
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, type GestureResponderEvent, Platform, Vibration } from "react-native";

import { HOLD_TO_SEND_MS, HoldPress } from "./holdPress";

const stampOf = (e: GestureResponderEvent): number | undefined => {
  const t = Number(e?.nativeEvent?.timestamp);
  return Number.isFinite(t) && t > 0 ? t : undefined;
};
const nothing = () => {};

export function useHold(on: { held: () => void; early?: () => void; tap?: () => void; start?: () => void }) {
  const latest = useRef(on);
  useEffect(() => {
    latest.current = on;
  });
  const [progress] = useState(() => new Animated.Value(0));
  const [holding, setHolding] = useState(false);
  const press = useRef<HoldPress | null>(null);
  useEffect(() => {
    const p = new HoldPress({
      held: () => {
        // Felt without looking: it can be let go.
        if (Platform.OS !== "web") Vibration.vibrate(80);
        latest.current.held();
      },
      early: () => latest.current.early?.(),
    });
    press.current = p;
    return () => p.cancel();
  }, []);

  const handlers = {
    onPressIn: (e: GestureResponderEvent) => {
      latest.current.start?.();
      setHolding(true);
      press.current?.press(stampOf(e));
      progress.setValue(0);
      // Even all the way, so it looks full only when it is.
      Animated.timing(progress, {
        toValue: 1,
        duration: HOLD_TO_SEND_MS,
        easing: Easing.linear,
        useNativeDriver: false,
      }).start();
    },
    onPressOut: (e: GestureResponderEvent) => {
      press.current?.release(stampOf(e));
      setHolding(false);
      progress.stopAnimation();
      progress.setValue(0);
    },
    onPress: (e: GestureResponderEvent) => {
      if (press.current?.isTap(stampOf(e))) latest.current.tap?.();
    },
    // Not used, but without one a browser's own long-press menu ends the press.
    onLongPress: nothing,
    delayLongPress: 60_000,
    // The page around it can't take the touch to scroll with.
    cancelable: false,
    ...({ blockNativeResponder: true } as object),
    // A thumb rolls: still held this far outside the button.
    pressRetentionOffset: { top: 50, bottom: 50, left: 50, right: 50 },
  };
  const width = progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });
  return { handlers, holding, width };
}
