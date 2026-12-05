import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ResponsiveImage from './ResponsiveImage';

const pending = [];

describe('ResponsiveImage', () => {
  afterEach(() => {
    cleanup();
    pending.length = 0;
    vi.unstubAllGlobals();
    delete HTMLImageElement.prototype.decode;
  });

  const installLoader = () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.stubGlobal('ResizeObserver', undefined);
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.innerWidth = 800;
    HTMLImageElement.prototype.decode = function decode() {
      const src = this.src;
      return new Promise((resolve) => {
        pending.push({ src, resolve });
      });
    };
  };

  it('shows a sharp lower rung and steps up without a blur filter', async () => {
    installLoader();
    render(
      <ResponsiveImage
        src="/uploads/images/products/side-chair.jpg"
        sizes="100vw"
        alt="Side chair"
        width={800}
        height={1000}
      />
    );

    const img = await screen.findByRole('img', { name: 'Side chair' });
    await waitFor(() => {
      expect(img.getAttribute('src') || '').toContain('.w320.webp');
    });
    expect(img.getAttribute('src')).not.toContain('.w32.webp');
    expect(img.style.filter).not.toMatch(/blur/);
    expect(img.getAttribute('width')).toBe('800');
    expect(img.getAttribute('height')).toBe('1000');
    expect(img.getAttribute('srcset')).toBeNull();

    const rung = (width) => pending.find((item) => item.src.includes(`.w${width}.webp`));
    await waitFor(() => expect(rung(640)).toBeTruthy());
    await act(async () => { rung(640).resolve(); });
    await waitFor(() => expect(img.getAttribute('src')).toContain('.w640.webp'));
    expect(img.style.filter).not.toMatch(/blur/);

    await act(async () => { rung(1024).resolve(); });
    await waitFor(() => expect(img.getAttribute('src')).toContain('.w1024.webp'));

    expect(pending.some((item) => item.src.includes('.w32.webp'))).toBe(false);
    expect(pending.some((item) => item.src.includes('.full.webp'))).toBe(false);
    expect(pending.some((item) => item.src.includes('.w2400.webp'))).toBe(false);
  });

  it('does not request the ladder until a lazy image is near the viewport', async () => {
    const observers = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('ResizeObserver', undefined);
    HTMLImageElement.prototype.decode = () => new Promise(() => {});

    render(
      <ResponsiveImage src="/uploads/images/products/ottoman.jpg" sizes="320px" alt="Ottoman" />
    );
    const img = screen.getByRole('img', { name: 'Ottoman' });
    expect(img.getAttribute('src')).toBeNull();

    await act(async () => {
      observers[0].callback([{ isIntersecting: true }]);
    });
    await waitFor(() => expect(img.getAttribute('src') || '').toContain('.w320.webp'));
  });

  it('leaves images without renditions untouched', () => {
    render(<ResponsiveImage src="/assets/eagle-chair-logo-white.png" alt="Eagle Chair" />);
    const img = screen.getByRole('img', { name: 'Eagle Chair' });
    expect(img.getAttribute('src')).toBe('/assets/eagle-chair-logo-white.png');
    expect(img.style.filter).not.toMatch(/blur/);
    expect(img.getAttribute('srcset')).toBeNull();
  });
});
