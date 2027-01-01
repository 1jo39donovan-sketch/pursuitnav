// A button that's pressed and held (EMER) must not turn into "select this
// text" on a phone's browser: iOS Safari did, and cancelled the hold (Josh's
// iPhone, 4 Dec). On the web this switches off text selection, the
// long-press menu and the callout for the element, and scrolling the page with
// a thumb that's holding it; elsewhere it does nothing.
import { useCallback } from "react";
import { Platform } from "react-native";

const block = (e: Event) => e.preventDefault();

export function useNoTextSelect(): (node: unknown) => void {
  return useCallback((node: unknown) => {
    if (Platform.OS !== "web" || !node || typeof (node as HTMLElement).addEventListener !== "function") return;
    const el = node as HTMLElement;
    const s = el.style as CSSStyleDeclaration & { webkitTouchCallout?: string; webkitUserSelect?: string };
    s.userSelect = "none";
    s.webkitUserSelect = "none";
    s.webkitTouchCallout = "none";
    s.touchAction = "none";
    el.addEventListener("contextmenu", block);
    el.addEventListener("selectstart", block);
  }, []);
}
