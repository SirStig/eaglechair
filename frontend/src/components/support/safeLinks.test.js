import { describe, expect, it } from 'vitest';
import { safeHref, safeImage } from './safeLinks';

describe('safeHref', () => {
  it.each([
    ['route', '/products/seating/side/6246', true],
    ['route', '/find-a-rep?state=TX', true],
    ['route', 'https://evil.example/products', false],
    ['route', '//evil.example/products', false],
    ['route', '/admin/products', false],
    ['route', 'javascript:alert(1)', false],
    ['route', '/products\\@evil', false],
    ['file', '/uploads/spec/6246.pdf', true],
    ['file', '/uploads/../.env', false],
    ['file', 'https://evil.example/x.pdf', false],
    ['tel', 'tel:7135550100', true],
    ['tel', 'tel:javascript:alert(1)', false],
    ['mailto', 'mailto:sales@example.com', true],
    ['mailto', 'mailto:a@b.co?bcc=x@y.z', false],
    ['unknown', '/products', false],
  ])('%s %s -> %s', (kind, href, ok) => {
    expect(safeHref(kind, href) !== null).toBe(ok);
  });
});

describe('safeImage', () => {
  it('keeps our paths and https, drops script and protocol-relative', () => {
    expect(safeImage('/uploads/images/a.webp')).toBe('/uploads/images/a.webp');
    expect(safeImage('https://cdn.example/a.jpg')).toBe('https://cdn.example/a.jpg');
    expect(safeImage('javascript:alert(1)')).toBeNull();
    expect(safeImage('//evil.example/a.jpg')).toBeNull();
    expect(safeImage(null)).toBeNull();
  });
});
