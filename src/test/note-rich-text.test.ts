import { describe, expect, it } from 'vitest';
import {
  appendTextToNoteBody,
  isRichNoteHtml,
  noteBodyIsEmpty,
  noteBodyToHtml,
  noteBodyToText,
  noteHtmlToMarkdown,
  plainTextToNoteHtml,
  sanitizeNoteHtml,
} from '@/lib/note-rich-text';

describe('rich note helpers', () => {
  it('treats legacy text containing inline tags as plain text', () => {
    expect(isRichNoteHtml('<b>bold</b>')).toBe(false);
    expect(isRichNoteHtml('<p><b>bold</b></p>')).toBe(true);
    expect(noteBodyToHtml('a <b>c</b>')).toBe('<p>a &lt;b&gt;c&lt;/b&gt;</p>');
  });

  it('converts plain text into paragraphs and line breaks', () => {
    expect(plainTextToNoteHtml('one\ntwo\n\nthree')).toBe('<p>one<br>two</p><p>three</p>');
    expect(plainTextToNoteHtml('   ')).toBe('');
  });

  it('keeps supported Word-style formatting and drops unsafe markup', () => {
    const clean = sanitizeNoteHtml(
      '<p onclick="alert(1)" style="text-align: center; color: #dc2626; position: fixed">'
      + '<span style="font-size: 18px; font-family: Tahoma, sans-serif">Red</span>'
      + '<mark data-color="#fef08a" style="background-color: #fef08a">Hi</mark>'
      + '</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a>',
    );

    expect(clean).toContain('text-align: center');
    expect(clean).toContain('color: #dc2626');
    expect(clean).toContain('font-size: 18px');
    expect(clean).toContain('data-color="#fef08a"');
    expect(clean).not.toContain('position: fixed');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('javascript:');
  });

  it('turns rich HTML into readable text for search and previews', () => {
    expect(noteBodyToText('<p><strong>Hello</strong> world</p><ul><li>One</li><li>Two</li></ul>'))
      .toBe('Hello world\n\n• One\n• Two');
    expect(noteBodyToText('legacy line')).toBe('legacy line');
  });

  it('recognizes empty rich documents as empty', () => {
    expect(noteBodyIsEmpty('')).toBe(true);
    expect(noteBodyIsEmpty('   ')).toBe(true);
    expect(noteBodyIsEmpty('<p></p>')).toBe(true);
    expect(noteBodyIsEmpty('<p><br></p>')).toBe(true);
    expect(noteBodyIsEmpty('<p> </p>')).toBe(true);
    expect(noteBodyIsEmpty('<p>note</p>')).toBe(false);
  });

  it('appends captured text without losing existing formatting', () => {
    expect(appendTextToNoteBody('<p><strong>Hello</strong></p>', 'World\nNext'))
      .toBe('<p><strong>Hello</strong></p><p>World<br>Next</p>');
  });

  it('exports rich HTML as readable Markdown', () => {
    const markdown = noteHtmlToMarkdown(
      '<h2>Plan</h2><p><strong>Bold</strong> and <em>italic</em></p>'
      + '<ul><li>One</li><li>Two</li></ul>'
      + '<p><span style="color: #dc2626">Red</span></p>',
    );

    expect(markdown).toContain('## Plan');
    expect(markdown).toContain('**Bold** and *italic*');
    expect(markdown).toContain('- One');
    expect(markdown).toContain('- Two');
    expect(markdown).toContain('<span style="color: #dc2626">Red</span>');
  });
});
