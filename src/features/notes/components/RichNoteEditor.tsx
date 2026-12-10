import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension, type Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { FontSize, TextStyle } from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import FontFamily from '@tiptap/extension-font-family';
import Highlight from '@tiptap/extension-highlight';
import Placeholder from '@tiptap/extension-placeholder';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  CalendarDays,
  Check,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Palette,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Underline,
  Undo2,
  Unlink,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { noteBodyToHtml } from '@/lib/note-rich-text';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export interface RichNoteEditorHandle {
  getHTML: () => string;
  setHTML: (html: string) => void;
  isEmpty: () => boolean;
  focus: () => void;
}

interface RichNoteEditorProps {
  initialHtml: string;
  onChange: (html: string) => void;
  placeholder?: string;
  label?: string;
  autoFocus?: boolean;
  className?: string;
  minHeight?: number;
  onCompositionStart?: () => void;
  onCompositionEnd?: () => void;
  onSaveShortcut?: () => void;
}

const TEXT_COLORS = [
  '#111827', '#dc2626', '#ea580c', '#ca8a04', '#16a34a',
  '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#ffffff',
];

const HIGHLIGHT_COLORS = [
  '#fef08a', '#fdba74', '#fca5a5', '#bbf7d0',
  '#bfdbfe', '#ddd6fe', '#fbcfe8', '#e5e7eb',
];

const FONT_FAMILIES = [
  { value: '', label: 'Default' },
  { value: 'Tahoma, sans-serif', label: 'Tahoma' },
  { value: 'Arial, sans-serif', label: 'Arial' },
  { value: 'Georgia, serif', label: 'Georgia' },
  { value: '"Times New Roman", serif', label: 'Times New Roman' },
  { value: '"Courier New", monospace', label: 'Courier New' },
];

const FONT_SIZES = ['', '12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px'];

const IndentAttribute = Extension.create({
  name: 'indentAttribute',
  addGlobalAttributes() {
    return [{
      types: ['paragraph', 'heading'],
      attributes: {
        indent: {
          default: 0,
          parseHTML: element => {
            const margin = element.style.marginInlineStart || element.style.marginLeft;
            return margin ? Math.max(0, Math.min(8, Math.round(Number.parseFloat(margin) / 1.5) || 0)) : 0;
          },
          renderHTML: attributes => attributes.indent
            ? { style: `margin-inline-start: ${attributes.indent * 1.5}em` }
            : {},
        },
      },
    }];
  },
});

function ToolbarButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn('rich-tool', active && 'is-active')}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={event => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Separator() {
  return <span className="rich-toolbar-separator" aria-hidden="true" />;
}

function hexColor(value: string | undefined): string {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value : '#111827';
}

export const RichNoteEditor = forwardRef<RichNoteEditorHandle, RichNoteEditorProps>(function RichNoteEditor({
  initialHtml,
  onChange,
  placeholder,
  label,
  autoFocus,
  className,
  minHeight,
  onCompositionStart,
  onCompositionEnd,
  onSaveShortcut,
}, ref) {
  const t = useT();
  const [, forceRender] = useReducer((value: number) => value + 1, 0);
  const [colorOpen, setColorOpen] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const initialHtmlRef = useRef(initialHtml);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true },
      }),
      TextStyle,
      Color,
      FontFamily,
      FontSize,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Subscript,
      Superscript,
      Placeholder.configure({
        placeholder: placeholder || '',
        emptyEditorClass: 'is-editor-empty',
      }),
      IndentAttribute,
    ],
    content: noteBodyToHtml(initialHtml),
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: {
        class: 'rich-note-content',
        dir: 'auto',
        spellcheck: 'true',
        'aria-label': label || t('richEditorLabel'),
      },
    },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  });

  useEffect(() => {
    if (!editor) return undefined;
    const update = () => forceRender();
    editor.on('transaction', update);
    editor.on('selectionUpdate', update);
    return () => {
      editor.off('transaction', update);
      editor.off('selectionUpdate', update);
    };
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const next = noteBodyToHtml(initialHtml);
    if (next === editor.getHTML() || editor.isFocused) return;
    editor.commands.setContent(next, { emitUpdate: false });
    initialHtmlRef.current = initialHtml;
  }, [editor, initialHtml]);

  useImperativeHandle(ref, () => ({
    getHTML: () => editor?.getHTML() ?? noteBodyToHtml(initialHtmlRef.current),
    setHTML: html => {
      if (!editor) return;
      editor.commands.setContent(noteBodyToHtml(html), { emitUpdate: false });
      initialHtmlRef.current = html;
    },
    isEmpty: () => !editor || editor.isEmpty,
    focus: () => editor?.commands.focus(),
  }), [editor]);

  if (!editor) {
    return <div className={cn('rich-note-editor', className)} style={{ minHeight }} />;
  }

  const textStyle = editor.getAttributes('textStyle');
  const currentColor = hexColor(textStyle.color as string | undefined);
  const currentHighlight = hexColor((editor.getAttributes('highlight').color as string | undefined) || '#fef08a');
  const currentBlock = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
      ? 'h2'
      : editor.isActive('heading', { level: 3 })
        ? 'h3'
        : 'p';
  const currentIndent = Number(
    editor.getAttributes(editor.isActive('heading') ? 'heading' : 'paragraph').indent || 0,
  );

  const setBlock = (value: string) => {
    const chain = editor.chain().focus();
    if (value === 'p') chain.setParagraph().run();
    else chain.setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 }).run();
  };

  const setFontSize = (value: string) => {
    editor.chain().focus().setMark('textStyle', { fontSize: value || null }).run();
  };

  const setFontFamily = (value: string) => {
    editor.chain().focus().setMark('textStyle', { fontFamily: value || null }).run();
  };

  const setIndent = (delta: number) => {
    const type = editor.isActive('heading') ? 'heading' : 'paragraph';
    const next = Math.max(0, Math.min(8, currentIndent + delta));
    editor.chain().focus().updateAttributes(type, { indent: next }).run();
  };

  const applyLink = () => {
    const value = linkUrl.trim();
    if (!value) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const href = /^(https?:|mailto:|tel:)/i.test(value) ? value : `https://${value}`;
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setLinkOpen(false);
  };

  const clearFormatting = () => {
    editor.chain().focus().unsetAllMarks().clearNodes().updateAttributes('paragraph', { indent: 0 }).run();
  };

  const insertDate = () => {
    const locale = t.lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US';
    const date = new Intl.DateTimeFormat(locale, {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }).format(new Date());
    editor.chain().focus().insertContent(date).run();
  };

  return (
    <div className={cn('rich-note-editor', className)} style={{ minHeight }}>
      <div className="rich-note-toolbar" role="toolbar" aria-label={t('richToolbarLabel')}>
        <ToolbarButton label={t('richUndo')} disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
          <Undo2 />
        </ToolbarButton>
        <ToolbarButton label={t('richRedo')} disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
          <Redo2 />
        </ToolbarButton>

        <Separator />

        <select
          className="rich-select rich-block-select"
          value={currentBlock}
          aria-label={t('richParagraph')}
          title={t('richParagraph')}
          onChange={event => setBlock(event.target.value)}
        >
          <option value="p">{t('richNormal')}</option>
          <option value="h1">{t('richHeading1')}</option>
          <option value="h2">{t('richHeading2')}</option>
          <option value="h3">{t('richHeading3')}</option>
        </select>

        <select
          className="rich-select"
          value={(textStyle.fontFamily as string | undefined) || ''}
          aria-label={t('richFont')}
          title={t('richFont')}
          onChange={event => setFontFamily(event.target.value)}
        >
          {FONT_FAMILIES.map(font => (
            <option key={font.value || 'default'} value={font.value}>
              {font.value ? font.label : t('richFontDefault')}
            </option>
          ))}
        </select>

        <select
          className="rich-select rich-size-select"
          value={(textStyle.fontSize as string | undefined) || ''}
          aria-label={t('richFontSize')}
          title={t('richFontSize')}
          onChange={event => setFontSize(event.target.value)}
        >
          {FONT_SIZES.map(size => (
            <option key={size || 'default'} value={size}>
              {size ? size.replace('px', '') : t('richSizeDefault')}
            </option>
          ))}
        </select>

        <Separator />

        <ToolbarButton label={t('richBold')} active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold />
        </ToolbarButton>
        <ToolbarButton label={t('richItalic')} active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic />
        </ToolbarButton>
        <ToolbarButton label={t('richUnderline')} active={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <Underline />
        </ToolbarButton>
        <ToolbarButton label={t('richStrike')} active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <Strikethrough />
        </ToolbarButton>
        <ToolbarButton label={t('richSuperscript')} active={editor.isActive('superscript')} onClick={() => editor.chain().focus().toggleSuperscript().run()}>
          <SuperscriptIcon />
        </ToolbarButton>
        <ToolbarButton label={t('richSubscript')} active={editor.isActive('subscript')} onClick={() => editor.chain().focus().toggleSubscript().run()}>
          <SubscriptIcon />
        </ToolbarButton>

        <Separator />

        <Popover open={colorOpen} onOpenChange={setColorOpen}>
          <PopoverTrigger asChild>
            <button type="button" className="rich-tool rich-color-trigger" title={t('richTextColor')} aria-label={t('richTextColor')}>
              <Palette />
              <span className="rich-color-line" style={{ backgroundColor: currentColor }} />
            </button>
          </PopoverTrigger>
          <PopoverContent className="rich-color-popover" align="start">
            <div className="rich-color-grid">
              {TEXT_COLORS.map(color => (
                <button
                  key={color}
                  type="button"
                  className="rich-color-swatch"
                  style={{ backgroundColor: color }}
                  aria-label={color}
                  title={color}
                  onClick={() => {
                    editor.chain().focus().setColor(color).run();
                    setColorOpen(false);
                  }}
                />
              ))}
            </div>
            <label className="rich-color-custom">
              <input
                type="color"
                value={currentColor}
                aria-label={t('richCustomColor')}
                onChange={event => editor.chain().focus().setColor(event.target.value).run()}
              />
              <span>{t('richCustomColor')}</span>
            </label>
            <button type="button" className="rich-color-reset" onClick={() => { editor.chain().focus().unsetColor().run(); setColorOpen(false); }}>
              {t('richColorDefault')}
            </button>
          </PopoverContent>
        </Popover>

        <Popover open={highlightOpen} onOpenChange={setHighlightOpen}>
          <PopoverTrigger asChild>
            <button type="button" className="rich-tool rich-color-trigger" title={t('richHighlight')} aria-label={t('richHighlight')}>
              <Highlighter />
              <span className="rich-color-line" style={{ backgroundColor: currentHighlight }} />
            </button>
          </PopoverTrigger>
          <PopoverContent className="rich-color-popover" align="start">
            <div className="rich-color-grid">
              {HIGHLIGHT_COLORS.map(color => (
                <button
                  key={color}
                  type="button"
                  className="rich-color-swatch"
                  style={{ backgroundColor: color }}
                  aria-label={color}
                  title={color}
                  onClick={() => {
                    editor.chain().focus().toggleHighlight({ color }).run();
                    setHighlightOpen(false);
                  }}
                />
              ))}
            </div>
            <button type="button" className="rich-color-reset" onClick={() => { editor.chain().focus().unsetHighlight().run(); setHighlightOpen(false); }}>
              {t('richHighlightNone')}
            </button>
          </PopoverContent>
        </Popover>

        <Separator />

        <ToolbarButton label={t('richBulletList')} active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          <List />
        </ToolbarButton>
        <ToolbarButton label={t('richNumberedList')} active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
          <ListOrdered />
        </ToolbarButton>
        <ToolbarButton label={t('richQuote')} active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
          <Quote />
        </ToolbarButton>

        <Separator />

        <ToolbarButton label={t('richAlignLeft')} active={editor.isActive({ textAlign: 'left' })} onClick={() => editor.chain().focus().setTextAlign('left').run()}>
          <AlignLeft />
        </ToolbarButton>
        <ToolbarButton label={t('richAlignCenter')} active={editor.isActive({ textAlign: 'center' })} onClick={() => editor.chain().focus().setTextAlign('center').run()}>
          <AlignCenter />
        </ToolbarButton>
        <ToolbarButton label={t('richAlignRight')} active={editor.isActive({ textAlign: 'right' })} onClick={() => editor.chain().focus().setTextAlign('right').run()}>
          <AlignRight />
        </ToolbarButton>
        <ToolbarButton label={t('richAlignJustify')} active={editor.isActive({ textAlign: 'justify' })} onClick={() => editor.chain().focus().setTextAlign('justify').run()}>
          <AlignJustify />
        </ToolbarButton>

        <ToolbarButton label={t('richOutdent')} disabled={currentIndent === 0} onClick={() => setIndent(-1)}>
          <IndentDecrease />
        </ToolbarButton>
        <ToolbarButton label={t('richIndent')} disabled={currentIndent >= 8} onClick={() => setIndent(1)}>
          <IndentIncrease />
        </ToolbarButton>

        <Separator />

        <Popover open={linkOpen} onOpenChange={open => { setLinkOpen(open); if (open) setLinkUrl((editor.getAttributes('link').href as string | undefined) || ''); }}>
          <PopoverTrigger asChild>
            <button type="button" className={cn('rich-tool', editor.isActive('link') && 'is-active')} title={t('richLink')} aria-label={t('richLink')}>
              <Link2 />
            </button>
          </PopoverTrigger>
          <PopoverContent className="rich-link-popover" align="start">
            <input
              className="rich-link-input"
              value={linkUrl}
              onChange={event => setLinkUrl(event.target.value)}
              placeholder={t('richLinkPlaceholder')}
              aria-label={t('richLinkPlaceholder')}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyLink();
                }
              }}
            />
            <div className="rich-link-actions">
              <button type="button" className="rich-link-apply" onClick={applyLink}>
                <Check /> {t('richLinkApply')}
              </button>
              <button type="button" className="rich-link-remove" onClick={() => { editor.chain().focus().unsetLink().run(); setLinkOpen(false); }}>
                <Unlink /> {t('richUnlink')}
              </button>
            </div>
          </PopoverContent>
        </Popover>

        <ToolbarButton label={t('richHorizontalRule')} onClick={() => editor.chain().focus().setHorizontalRule().run()}>
          <Minus />
        </ToolbarButton>
        <ToolbarButton label={t('richClear')} onClick={clearFormatting}>
          <RemoveFormatting />
        </ToolbarButton>
        <ToolbarButton label={t('richInsertDate')} onClick={insertDate}>
          <CalendarDays />
        </ToolbarButton>
      </div>

      <div
        className="rich-note-scroll"
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            onSaveShortcut?.();
          }
        }}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
});
