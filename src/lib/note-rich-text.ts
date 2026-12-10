import DOMPurify from 'dompurify';

const RICH_BLOCK_TAG = /^\s*<(p|div|h[1-6]|ul|ol|blockquote|pre|hr)(\s|>)/i;

const ALLOWED_TAGS = [
  'p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
  'mark', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote', 'a', 'hr',
  'sub', 'sup', 'code', 'pre',
];

const ALLOWED_STYLE_PROPERTIES = new Set([
  'color',
  'background-color',
  'font-size',
  'font-family',
  'font-weight',
  'font-style',
  'text-align',
  'text-decoration',
  'text-decoration-line',
  'margin-inline-start',
  'margin-left',
  'vertical-align',
]);

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** True when a stored body came from the rich editor, not a legacy textarea. */
export function isRichNoteHtml(value: string | undefined): boolean {
  return Boolean(value && RICH_BLOCK_TAG.test(value));
}

/** Convert legacy plain text to paragraphs, preserving single and double line breaks. */
export function plainTextToNoteHtml(value: string | undefined): string {
  const text = (value || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return '';
  return text
    .split(/\n{2,}/)
    .map(block => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function cleanStyles(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[style]').forEach(element => {
    const safe = (element.getAttribute('style') || '')
      .split(';')
      .map(declaration => declaration.trim())
      .filter(Boolean)
      .filter(declaration => {
        const separator = declaration.indexOf(':');
        if (separator < 0) return false;
        const property = declaration.slice(0, separator).trim().toLowerCase();
        const value = declaration.slice(separator + 1).trim().toLowerCase();
        return ALLOWED_STYLE_PROPERTIES.has(property)
          && !/url\s*\(|expression\s*\(|javascript:|@import/.test(value);
      })
      .join('; ');
    if (safe) element.setAttribute('style', safe);
    else element.removeAttribute('style');
  });
}

/** Sanitize editor HTML before it is stored, rendered, or exported. */
export function sanitizeNoteHtml(value: string | undefined): string {
  const html = value || '';
  if (!html.trim()) return '';
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['style', 'href', 'target', 'rel', 'dir', 'data-color'],
    ALLOW_DATA_ATTR: false,
  });
  if (typeof DOMParser === 'undefined') return clean;
  const document = new DOMParser().parseFromString(clean, 'text/html');
  cleanStyles(document);
  document.querySelectorAll('a').forEach(link => {
    link.setAttribute('rel', 'noopener noreferrer');
    link.setAttribute('target', '_blank');
  });
  return document.body.innerHTML;
}

/** Accept either a legacy plain-text note or a rich HTML note. */
export function noteBodyToHtml(value: string | undefined): string {
  if (!value || !value.trim()) return '';
  return sanitizeNoteHtml(isRichNoteHtml(value) ? value : plainTextToNoteHtml(value));
}

function textFromNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const element = node as HTMLElement;
  const tag = element.tagName.toLowerCase();
  if (tag === 'br') return '\n';
  if (tag === 'ul') {
    return `${Array.from(element.children).map(child => `• ${textFromNode(child).trim()}`).join('\n')}\n`;
  }
  if (tag === 'ol') {
    return `${Array.from(element.children).map((child, index) => `${index + 1}. ${textFromNode(child).trim()}`).join('\n')}\n`;
  }
  if (tag === 'li') return Array.from(element.childNodes).map(textFromNode).join('');
  const inner = Array.from(element.childNodes).map(textFromNode).join('');
  if (['p', 'div', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre'].includes(tag)) {
    return `${inner}\n\n`;
  }
  return inner;
}

/** Readable plain text for search, copy, and previews. */
export function noteHtmlToText(value: string | undefined): string {
  const html = value || '';
  if (!html.trim()) return '';
  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const document = new DOMParser().parseFromString(html, 'text/html');
  return textFromNode(document.body).replace(/\n{3,}/g, '\n\n').trim();
}

export function noteBodyToText(value: string | undefined): string {
  return noteHtmlToText(noteBodyToHtml(value));
}

export function noteBodyIsEmpty(value: string | undefined): boolean {
  return !noteBodyToText(value);
}

/** Append captured voice/photo text as new paragraphs without losing rich content. */
export function appendTextToNoteBody(body: string | undefined, text: string): string {
  const existing = noteBodyToHtml(body);
  const addition = plainTextToNoteHtml(text);
  return sanitizeNoteHtml(`${existing}${addition}`);
}

function inlineMarkdown(element: HTMLElement): string {
  return Array.from(element.childNodes).map(node => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || '';
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const child = node as HTMLElement;
    const tag = child.tagName.toLowerCase();
    const inner = inlineMarkdown(child);
    if (tag === 'br') return '\n';
    if (tag === 'strong' || tag === 'b') return `**${inner}**`;
    if (tag === 'em' || tag === 'i') return `*${inner}*`;
    if (tag === 'u') return `<u>${inner}</u>`;
    if (tag === 's' || tag === 'strike' || tag === 'del') return `~~${inner}~~`;
    if (tag === 'mark') return `<mark>${inner}</mark>`;
    if (tag === 'sub') return `<sub>${inner}</sub>`;
    if (tag === 'sup') return `<sup>${inner}</sup>`;
    if (tag === 'a') {
      const href = child.getAttribute('href') || '';
      return href ? `[${inner}](${href})` : inner;
    }
    if (tag === 'span') {
      const style = (child.getAttribute('style') || '')
        .split(';')
        .map(part => part.trim())
        .filter(Boolean)
        .filter(part => /^(color|background-color|font-size|font-family)\s*:/i.test(part))
        .join('; ');
      return style ? `<span style="${escapeHtml(style)}">${inner}</span>` : inner;
    }
    return inner;
  }).join('');
}

function blockMarkdown(element: HTMLElement): string {
  const tag = element.tagName.toLowerCase();
  const inner = inlineMarkdown(element);
  if (tag === 'p') return `${inner}\n\n`;
  if (/^h[1-4]$/.test(tag)) return `${'#'.repeat(Number(tag[1]))} ${inner}\n\n`;
  if (tag === 'ul') {
    return `${Array.from(element.children).map(child => `- ${inlineMarkdown(child as HTMLElement).trim()}`).join('\n')}\n\n`;
  }
  if (tag === 'ol') {
    return `${Array.from(element.children).map((child, index) => `${index + 1}. ${inlineMarkdown(child as HTMLElement).trim()}`).join('\n')}\n\n`;
  }
  if (tag === 'blockquote') {
    return `${inner.split('\n').map(line => `> ${line}`).join('\n')}\n\n`;
  }
  if (tag === 'hr') return '---\n\n';
  if (tag === 'pre') return `\`\`\`\n${element.textContent || ''}\n\`\`\`\n\n`;
  return `${inner}\n\n`;
}

/** Markdown export that keeps the formatting users applied in the editor. */
export function noteHtmlToMarkdown(value: string | undefined): string {
  const html = noteBodyToHtml(value);
  if (!html.trim()) return '';
  if (typeof DOMParser === 'undefined') return noteHtmlToText(html);
  const document = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(document.body.children)
    .map(child => blockMarkdown(child as HTMLElement))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
