export type SafeAreaSide = 'top' | 'right' | 'bottom' | 'left';

/** CSS inset that a native shell or a test can override without touching layout code. */
export const safeAreaInset = (side: SafeAreaSide) =>
  `var(--safe-area-inset-${side}, env(safe-area-inset-${side}, 0px))`;

/** A bottom sheet's backdrop keeps at least 12px between the sheet and every edge. */
export const MOBILE_MODAL_PADDING =
  `max(12px, ${safeAreaInset('top')}) max(12px, ${safeAreaInset('right')}) max(12px, ${safeAreaInset('bottom')}) max(12px, ${safeAreaInset('left')})`;

/** The sheet's own content also clears the home indicator. */
export const MOBILE_SHEET_PADDING = `16px 14px calc(16px + ${safeAreaInset('bottom')})`;

/** Leave the top and bottom insets plus the 12px backdrop gutter inside 100dvh. */
export const MOBILE_SHEET_MAX_HEIGHT =
  `calc(100dvh - 24px - ${safeAreaInset('top')} - ${safeAreaInset('bottom')})`;

/** Keep the sheet inside the visual viewport too, so an open keyboard cannot cover it. */
export const mobileSheetMaxHeight = (visualViewportHeight: number | null) =>
  visualViewportHeight
    ? `min(${MOBILE_SHEET_MAX_HEIGHT}, calc(${visualViewportHeight}px - 24px - ${safeAreaInset('top')} - ${safeAreaInset('bottom')}))`
    : MOBILE_SHEET_MAX_HEIGHT;

/**
 * How much of the layout viewport the keyboard (and any visual-viewport pan)
 * covers. Fixed bottom sheets are positioned against the layout viewport, so
 * they need this offset as well as the reduced max height.
 */
export const keyboardInset = (layoutHeight: number, visualHeight: number, visualOffsetTop = 0) =>
  Math.max(0, layoutHeight - visualHeight - visualOffsetTop);
