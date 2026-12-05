import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';

const send = vi.fn();
vi.mock('../../services/supportChatService', () => ({ default: { send: (...args) => send(...args) } }));
vi.mock('../../utils/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../../hooks/useContent', () => ({ useSiteSettings: () => ({ data: { salesPhone: '713-555-0100' } }) }));
vi.mock('../../hooks/useSpecProfile', () => ({ default: () => null }));
vi.mock('../ui/ResponsiveImage', () => ({ default: ({ src, alt }) => <img src={src} alt={alt} /> }));

import { SupportChatProvider } from './SupportChatProvider';
import SupportChat from './SupportChat';

const PRODUCT = {
  id: 7,
  name: 'Bistro Side Chair',
  model_number: '6246',
  category: 'Side Chairs',
  notes: ['Wood frame'],
  lead_time: 'About 4 weeks',
  image: '/uploads/images/6246.webp',
  url: '/products/seating/side/bistro',
};

const welcome = {
  blocks: [
    { type: 'text', text: 'Welcome text from template' },
    { type: 'links', links: [
      { label: 'Evil', kind: 'route', href: 'https://evil.example/products' },
      { label: 'Script', kind: 'route', href: 'javascript:alert(1)' },
      { label: 'Catalog', kind: 'route', href: '/products' },
    ] },
    { type: 'product_cards', products: [PRODUCT, { ...PRODUCT, id: 8, name: 'Offsite Chair', url: 'https://evil.example/x' }] },
    { type: 'html', html: '<img src=x onerror=alert(1)>' },
  ],
  input: { mode: 'text' },
  quote_items: 0,
  track: [],
};

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const Shell = () => (
  <SupportChatProvider>
    <Outlet />
    <Where />
    <SupportChat />
  </SupportChatProvider>
);

const renderSite = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route element={<Shell />}>
          <Route path="/" element={<p>Home</p>} />
          <Route path="/products/*" element={<p>Product page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

afterEach(cleanup);

beforeEach(() => {
  send.mockReset();
  window.matchMedia = window.matchMedia || ((query) => ({
    matches: query.includes('min-width: 1024px'),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

describe('Eagle Bot widget', () => {
  it('never opens by itself', () => {
    renderSite();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('drops off-site links and unknown blocks, keeps the thread across routes', async () => {
    send.mockImplementation(async (action) => {
      if (action.type === 'open') return welcome;
      if (action.type === 'product_detail') {
        return { blocks: [], detail: { ...PRODUCT, specs: {}, documents: [], options: { finishes: [], upholsteries: [] }, images: [] } };
      }
      return { blocks: [], input: { mode: 'text' } };
    });
    renderSite();
    fireEvent.click(screen.getByRole('button', { name: /^Ask Eagle Bot/ }));
    await screen.findByText('Welcome text from template');

    expect(screen.queryByText('Evil')).toBeNull();
    expect(screen.queryByText('Script')).toBeNull();
    expect(screen.getByRole('link', { name: 'Catalog' }).getAttribute('href')).toBe('/products');
    expect(document.querySelector('img[src="x"]')).toBeNull();
    // The card with an off-site url renders its name without a link
    expect(screen.getByRole('link', { name: 'Bistro Side Chair' }).getAttribute('href')).toBe('/products/seating/side/bistro');
    expect(screen.queryByRole('link', { name: 'Offsite Chair' })).toBeNull();
    expect(screen.getAllByText('Offsite Chair').length).toBeGreaterThan(0);
    // Match reasons show; prices never do
    expect(screen.getAllByText('Wood frame').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/\$|List price/);

    // Expand and quick view don't navigate
    fireEvent.click(screen.getAllByRole('button', { name: /Details/ })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Quick view' })[0]);
    await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'product_detail', product_id: 7 }));
    expect(screen.getByTestId('where').textContent).toBe('/');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    // Following the product link keeps Eagle Bot and its thread
    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Bistro Side Chair' }));
    });
    expect(screen.getByTestId('where').textContent).toBe('/products/seating/side/bistro');
    expect(screen.getByText('Welcome text from template')).toBeTruthy();
    expect(send.mock.calls.filter(([a]) => a.type === 'open')).toHaveLength(1);
  });

  it('adds a card to the quote with a structured action', async () => {
    send.mockImplementation(async (action) => (action.type === 'open' ? welcome : { blocks: [], quote_items: 1 }));
    renderSite();
    fireEvent.click(screen.getByRole('button', { name: /^Ask Eagle Bot/ }));
    await screen.findByText('Welcome text from template');
    fireEvent.click(screen.getAllByRole('button', { name: /Add to quote/ })[0]);
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({ type: 'add_item', product_id: 7, quantity: 1 }),
    );
  });

  it('Escape closes the panel', async () => {
    send.mockResolvedValue(welcome);
    renderSite();
    fireEvent.click(screen.getByRole('button', { name: /^Ask Eagle Bot/ }));
    await screen.findByRole('dialog');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
