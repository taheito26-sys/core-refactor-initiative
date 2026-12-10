import "@testing-library/jest-dom";

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// ProseMirror measures selections when it focuses or scrolls the editor.
// jsdom has no layout engine, so return empty geometry instead of throwing.
const emptyRect = {
  x: 0, y: 0, width: 0, height: 0,
  top: 0, right: 0, bottom: 0, left: 0,
  toJSON: () => ({}),
} as DOMRect;

Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
Element.prototype.getBoundingClientRect = () => emptyRect;
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => emptyRect;
