import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ViewOnSiteLink from './ViewOnSiteLink';

const renderLink = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('ViewOnSiteLink', () => {
  it('opens a same-origin path in this tab and hides when there is no href', () => {
    renderLink(<ViewOnSiteLink href="/products/bistro" label="View Product" />);
    const anchor = screen.getByRole('link', { name: 'View Product' });
    expect(anchor.getAttribute('href')).toBe('/products/bistro');
    expect(anchor.hasAttribute('target')).toBe(false);
    expect(anchor.hasAttribute('rel')).toBe(false);

    const { container } = renderLink(<ViewOnSiteLink href="" label="View Product" />);
    expect(container.querySelector('a')).toBeNull();
  });
});
