import { describe, expect, it } from 'vitest';
import { getImageRenditions, selectImageLadder } from './apiHelpers';

const SRC = '/uploads/images/products/chair.jpg';

const urls = (steps) => steps.map((step) => step.url);

describe('selectImageLadder', () => {
  const renditions = getImageRenditions(SRC);

  it('starts at the 320px rung and never includes the 32px file', () => {
    const steps = selectImageLadder(renditions, 80, 'auto');
    expect(urls(steps)).toEqual(['/uploads/images/products/chair.w320.webp']);
    expect(urls(steps).join(' ')).not.toContain('.w32.webp');
  });

  it('walks every intermediate width up to the slot and stops there', () => {
    expect(urls(selectImageLadder(renditions, 700, 'auto'))).toEqual([
      '/uploads/images/products/chair.w320.webp',
      '/uploads/images/products/chair.w640.webp',
      '/uploads/images/products/chair.w1024.webp',
    ]);
  });

  it('adds the full file only after the width ladder, and only when the slot needs it', () => {
    const capped = selectImageLadder(renditions, 2400, 'auto');
    expect(capped.map((step) => step.width)).toEqual([320, 640, 1024, 1600, 2400]);

    const oversized = selectImageLadder(renditions, 3000, 'auto');
    expect(oversized.map((step) => step.width)).toEqual([
      320, 640, 1024, 1600, 2400, Number.POSITIVE_INFINITY,
    ]);
    expect(oversized.at(-1).url).toBe('/uploads/images/products/chair.full.webp');
  });

  it('does not fetch the original when full resolution is turned off', () => {
    const steps = selectImageLadder(renditions, 4000, false);
    expect(steps.map((step) => step.width)).toEqual([320, 640, 1024, 1600, 2400]);
  });

  it('still walks the widths before a forced full-resolution file', () => {
    const steps = selectImageLadder(renditions, 100, true);
    expect(steps.map((step) => step.width)).toEqual([
      320, 640, 1024, 1600, 2400, Number.POSITIVE_INFINITY,
    ]);
  });
});
