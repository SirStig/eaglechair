import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ViewOnSiteLink from './ViewOnSiteLink';

describe('ViewOnSiteLink', () => {
  it('opens a same-origin path in a new tab and hides when there is no href', () => {
    const html = renderToStaticMarkup(<ViewOnSiteLink href="/products/bistro" label="View Product" />);
    expect(html).toContain('href="/products/bistro"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('View Product');
    expect(renderToStaticMarkup(<ViewOnSiteLink href="" label="View Product" />)).toBe('');
  });
});
