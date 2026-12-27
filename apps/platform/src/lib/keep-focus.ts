import { useEffect, useRef, type FocusEvent } from "react";

/**
 * For a part of the page whose own actions remove the control that was
 * pressed (a decision, an answered question): when that leaves the document
 * focused, the part takes the focus, so Tab goes on from there instead of
 * from the top of the page. Spread on the part's element.
 */
export function useKeepFocus<E extends HTMLElement>() {
  const ref = useRef<E>(null);
  const held = useRef(false);
  // After every render: the control can leave with any of them.
  useEffect(() => {
    if (held.current && document.activeElement === document.body)
      ref.current?.focus({ preventScroll: true });
  });
  return {
    ref,
    tabIndex: -1,
    onFocus: () => {
      held.current = true;
    },
    onBlur: (event: FocusEvent<E>) => {
      if (event.relatedTarget) held.current = false;
    },
  };
}
