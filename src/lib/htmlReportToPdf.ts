/**
 * Shared "render a styled HTML report straight to a downloaded PDF, no print
 * dialog" pipeline. Originally lived only in orders-export.ts; pulled out so
 * every report in the app (orders, buyer statements, …) can save a real PDF
 * file locally instead of routing through the browser's print dialog.
 *
 * Deliberately NOT html2canvas: html2canvas re-implements text layout itself
 * (drawing glyph-by-glyph onto a canvas 2D context), and it breaks Arabic
 * letter joining/ordering. A `<foreignObject>` is laid out and painted by the
 * browser's own text-shaping engine when the SVG is decoded as an image, so
 * RTL/Arabic comes out exactly as it renders on screen.
 */

/** Pulls the `<style>` rules and each `.sheet` card back out of a full report document, one per logical page. */
export function extractReportSheets(html: string): { styles: string; sheets: string[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const styleEl = doc.querySelector('style');
  const sheets = Array.from(doc.querySelectorAll('.sheet')).map(el => el.outerHTML);
  return {
    styles: styleEl?.textContent || '',
    sheets,
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const XHTML_NS = 'http://www.w3.org/1999/xhtml';

/**
 * Builds the `<svg><foreignObject>` wrapper through real DOM nodes and lets
 * the browser's own XMLSerializer produce the XML text, rather than
 * hand-concatenating a string. A statement can carry text pasted or
 * imported from elsewhere (WhatsApp, Excel, exchange data) that contains
 * characters our own `escapeHtml` — which only covers `& < > " '` — doesn't
 * account for; building through the DOM means whatever ends up in `html`
 * gets serialized back out correctly no matter what's in it, instead of
 * silently producing invalid XML that Chrome then refuses to decode as an
 * image ("EncodingError: The source image cannot be decoded").
 *
 * Deliberately a `data:` URI, not a `blob:` one — Chrome taints the canvas
 * ("SecurityError: Tainted canvases may not be exported" on the later
 * `toDataURL()`) for an SVG-with-foreignObject image loaded from a `blob:`
 * URL, even same-origin and with no external resources involved, but not
 * for the same content loaded from a `data:` URI.
 */
async function svgImageFromHtml(html: string, width: number, height: number): Promise<HTMLImageElement> {
  const svgEl = document.createElementNS(SVG_NS, 'svg');
  svgEl.setAttribute('width', String(width));
  svgEl.setAttribute('height', String(height));
  const foreignObject = document.createElementNS(SVG_NS, 'foreignObject');
  foreignObject.setAttribute('width', '100%');
  foreignObject.setAttribute('height', '100%');
  const container = document.createElementNS(XHTML_NS, 'div');
  container.innerHTML = html;
  foreignObject.appendChild(container);
  svgEl.appendChild(foreignObject);

  const svgString = new XMLSerializer().serializeToString(svgEl);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  try {
    await img.decode();
  } catch (err) {
    console.error('svgImageFromHtml decode failed', { width, height, svgLength: svgString.length });
    throw new Error(
      `${err instanceof Error ? err.message : String(err)} (w=${width} h=${height} svgLen=${svgString.length})`,
    );
  }
  return img;
}

export interface HtmlReportToPdfOptions {
  orientation?: 'portrait' | 'landscape';
  renderWidth?: number;
}

export interface HtmlReportToPngOptions {
  /** CSS pixels; the output is this width multiplied by `scale`. */
  width?: number;
  scale?: number;
}

/**
 * Rasterizes the first `.sheet` of a report document to a PNG. Uses the same
 * browser-layout `<foreignObject>` path as the PDF export, so Arabic joins
 * and RTL ordering are preserved instead of being redrawn glyph by glyph.
 */
export async function renderHtmlReportToPng(
  reportHtml: string,
  options: HtmlReportToPngOptions = {},
): Promise<Blob> {
  if (typeof document === 'undefined') throw new Error('PNG rendering needs a browser');
  const { styles, sheets } = extractReportSheets(reportHtml);
  const sheet = sheets[0];
  if (!sheet) throw new Error('The share document has no sheet');
  const width = options.width ?? 900;
  const scale = options.scale ?? 2;

  const measurer = document.createElement('div');
  measurer.style.cssText = `position:absolute;left:-9999px;top:0;width:${width}px;background:#fff;`;
  measurer.innerHTML = `<style>${styles}</style>${sheet}`;
  document.body.appendChild(measurer);
  const height = Math.max(1, Math.ceil(measurer.scrollHeight + 2));
  measurer.remove();

  const img = await svgImageFromHtml(`<style>${styles}</style>${sheet}`, width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Could not create the share image'));
    }, 'image/png');
  });
}

/** Elements that must never be sliced in half across a page break. */
const UNBREAKABLE_SELECTOR = 'tr, .card, .settlement, .legal, h2';

/**
 * Reads the top/bottom of every unbreakable element in the measured sheet,
 * in the same px coordinate space as `scrollHeight`. A mobile browser
 * substitutes different fonts than desktop for the 'Tahoma'/'Segoe UI'
 * stack (neither ships on Android), which changes Arabic line-height/row
 * height enough to push a sheet from fitting one page to spilling a few
 * rows onto a second — and without this, whichever pixel row the page-break
 * math lands on gets rendered cut in half, chopping a payment row or the
 * ledger total mid-cell instead of moving it cleanly to the next page.
 */
function measureUnbreakableRanges(measurer: HTMLElement): Array<[number, number]> {
  const containerTop = measurer.getBoundingClientRect().top;
  return Array.from(measurer.querySelectorAll(UNBREAKABLE_SELECTOR)).map(el => {
    const rect = el.getBoundingClientRect();
    return [rect.top - containerTop, rect.bottom - containerTop] as [number, number];
  });
}

// Generous on purpose: the off-screen measurer div and the actual
// foreignObject-rasterized image are two separate layout passes, and even
// on one device their row positions can disagree by a few px (subpixel
// font hinting, foreignObject's own nested viewport). A tight tolerance
// here was still letting a row's last couple of pixels peek through onto
// the wrong page instead of moving the whole row.
const ROW_SAFETY_PX = 6;

/**
 * Splits `totalHeight` px of content into page-sized slices (each capped at
 * `budget` px), nudging any slice boundary that would fall inside one of
 * `ranges` — expanded by `ROW_SAFETY_PX` on each side — back to that range's
 * start so a row/card/heading always moves to the next page whole rather
 * than being cut across the page break.
 */
export function computePageSlices(totalHeight: number, budget: number, ranges: Array<[number, number]>): number[] {
  const slices: number[] = [];
  let cursor = 0;
  while (cursor < totalHeight - 0.5) {
    const hardEnd = Math.min(cursor + budget, totalHeight);
    let end = hardEnd;
    // Nothing follows the last slice, so it needs no boundary adjustment.
    if (end < totalHeight) {
      // Repeated, not a single adjustment: pulling the boundary off one row
      // routinely lands it inside the row above (rows sit back to back, and
      // the pull is a whole row height plus the safety margin), which would
      // cut that row in half instead — the very thing being prevented.
      for (;;) {
        const hit = ranges.find(([top, bottom]) => end > top - ROW_SAFETY_PX && end < bottom + ROW_SAFETY_PX);
        if (!hit) break;
        const pulled = hit[0] - ROW_SAFETY_PX;
        if (pulled <= cursor) {
          // This element is taller than a whole page (or starts at the very
          // top of it), so it cannot be kept whole. Take the hard cut rather
          // than emitting an empty page and never advancing.
          end = hardEnd;
          break;
        }
        end = pulled;
      }
    }
    if (end <= cursor) end = hardEnd;
    slices.push(end - cursor);
    cursor = end;
  }
  return slices;
}

/**
 * Renders a full report HTML document to an actual PDF file and downloads it
 * directly — no print dialog. Each `.sheet` in the document becomes its own
 * PDF page (never merged with a neighboring sheet into one giant sliced
 * image — that produced a stray hard cut wherever the slice boundary landed
 * mid-table). A single sheet whose own content is still taller than one
 * physical page is sliced within itself, with slice boundaries nudged to
 * never fall inside a table row (or card/heading), so overflow content
 * moves to the next page intact instead of being rendered cut in half.
 */
export async function renderHtmlReportToPdf(
  reportHtml: string,
  filename: string,
  options: HtmlReportToPdfOptions = {},
): Promise<void> {
  if (typeof document === 'undefined') return;
  const { orientation = 'portrait', renderWidth = orientation === 'landscape' ? 1080 : 800 } = options;
  const { styles, sheets } = extractReportSheets(reportHtml);
  if (sheets.length === 0) return;

  const scale = 2;

  // Dynamically imported so jsPDF only loads into a device's bundle when a
  // PDF export is actually triggered.
  const { jsPDF } = await import('jspdf');
  // Compressed: the page image is lossless pixels, and left uncompressed a two-page report came to ~17 MB.
  const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4', compress: true });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  // A page-edge margin — the image used to be stretched flush to every
  // edge of the page, which read as a raw screenshot rather than a
  // printed document.
  const margin = 12;
  const usableWidth = pageWidth - margin * 2;
  const usableHeight = pageHeight - margin * 2;
  const ptPerPx = usableWidth / renderWidth;
  const budgetPx = usableHeight / ptPerPx;

  for (let i = 0; i < sheets.length; i++) {
    const sheetHtml = sheets[i];

    // Measure real layout height (and every unbreakable element's box) on
    // this same device before rasterizing — the SVG needs explicit
    // width/height up front, and foreignObject content doesn't reflow
    // after the fact.
    const measurer = document.createElement('div');
    measurer.style.cssText = `position:absolute;left:-9999px;top:0;width:${renderWidth}px;background:#fff;`;
    measurer.innerHTML = `<style>${styles}</style>${sheetHtml}`;
    document.body.appendChild(measurer);
    // A padded, not exact, canvas/SVG height: an off-screen measurer div and
    // the actual foreignObject rasterization are two separate layout
    // engines, and on some mobile browsers the real rendered content comes
    // out taller than `scrollHeight` reported — an SVG root clips to its own
    // height by default, so an under-measured height silently slices the
    // true bottom edge off the image (a table's last row/total showing cut
    // in half with blank canvas below it, never reaching the page-break
    // logic at all since the whole sheet still "fit" by the too-small
    // measurement). A flat 32px margin turned out not to be enough on some
    // devices — the two layout engines' disagreement is proportional to how
    // much content there is (every row can each be a little off), not a
    // fixed amount, so the padding scales with the measured height instead
    // of a flat constant. Inert extra white space when the measurement was
    // accurate.
    const RENDER_HEIGHT_PADDING_PX = Math.max(64, measurer.scrollHeight * 0.06);
    const renderHeight = measurer.scrollHeight + RENDER_HEIGHT_PADDING_PX;
    const unbreakableRanges = measureUnbreakableRanges(measurer);
    measurer.remove();

    const img = await svgImageFromHtml(`<style>${styles}</style>${sheetHtml}`, renderWidth, renderHeight);
    const canvas = document.createElement('canvas');
    canvas.width = renderWidth * scale;
    canvas.height = renderHeight * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, renderWidth, renderHeight);
    ctx.drawImage(img, 0, 0, renderWidth, renderHeight);

    const imgData = canvas.toDataURL('image/png');
    const imgWidth = usableWidth;
    const imgHeight = (canvas.height * imgWidth) / canvas.width;

    const slicesPx = computePageSlices(renderHeight, budgetPx, unbreakableRanges);

    if (i > 0) doc.addPage();
    let offsetPx = 0;
    for (let s = 0; s < slicesPx.length; s++) {
      if (s > 0) doc.addPage();
      doc.addImage(imgData, 'PNG', margin, margin - offsetPx * ptPerPx, imgWidth, imgHeight);
      // The whole page image is drawn on every page, so whatever lies past this slice's end (the next
      // slice, which starts on the next page) and whatever precedes its start (the previous slice) would
      // show again at the page's edges. Mask both so a page break is a clean break, not a repeat.
      const sliceBottom = margin + slicesPx[s] * ptPerPx;
      doc.setFillColor(255, 255, 255);
      if (sliceBottom < pageHeight) doc.rect(0, sliceBottom, pageWidth, pageHeight - sliceBottom, 'F');
      if (s > 0) doc.rect(0, 0, pageWidth, margin, 'F');
      offsetPx += slicesPx[s];
    }
  }

  doc.save(filename);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
}
