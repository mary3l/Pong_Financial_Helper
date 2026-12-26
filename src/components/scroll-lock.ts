import { useEffect } from "react";

// Keeps the page behind a sheet from scrolling. Sheets open on top of each
// other (an item, then the wallet it's paid from) and can close together in
// any order, so they share one lock: it lifts when the last one closes.

let open = 0;
let before = "";

/** While `on`, the page behind doesn't scroll. */
export function useScrollLock(on = true) {
  useEffect(() => {
    if (!on) return;
    const { style } = document.documentElement;
    if (open === 0) {
      before = style.overflow;
      style.overflow = "hidden";
    }
    open += 1;
    return () => {
      open -= 1;
      if (open === 0) style.overflow = before;
    };
  }, [on]);
}
