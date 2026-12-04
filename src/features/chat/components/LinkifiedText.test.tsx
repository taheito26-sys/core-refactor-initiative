import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LinkifiedText } from './LinkifiedText';

describe('LinkifiedText', () => {
  it('renders the complete Arabic message without truncation', () => {
    const content = 'قاروره كبيره لو عندك';

    render(<LinkifiedText text={content} />);

    expect(screen.getByText(content)).toBeInTheDocument();
  });
});
