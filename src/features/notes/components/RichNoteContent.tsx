import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { noteBodyToHtml } from '@/lib/note-rich-text';

interface RichNoteContentProps {
  html: string;
  className?: string;
}

/** Render stored note HTML with the same formatting users see in the editor. */
export function RichNoteContent({ html, className }: RichNoteContentProps) {
  const clean = useMemo(() => noteBodyToHtml(html), [html]);
  return (
    <div
      className={cn('rich-note-content', className)}
      dir="auto"
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}
