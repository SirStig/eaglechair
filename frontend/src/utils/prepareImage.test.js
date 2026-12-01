import { describe, expect, it } from 'vitest';
import { routeImage } from './prepareImage';

const MB = 1024 * 1024;

describe('routeImage', () => {
  it('leaves web-safe images as a pass through', () => {
    expect(routeImage({ name: 'chair.jpg', size: 1000, header: new Uint8Array([0xff, 0xd8, 0xff]) })).toBe('passthrough');
    expect(routeImage({ name: 'chair.jpg', size: 60 * MB, header: new Uint8Array([0xff, 0xd8, 0xff]) })).toBe('passthrough');
    expect(routeImage({ name: 'mark.svg', size: 100 })).toBe('passthrough');
    expect(routeImage({ name: 'anim.gif', size: 100, header: new TextEncoder().encode('GIF89a') })).toBe('passthrough');
  });

  it('sends browser-decodable formats to the matching decoder', () => {
    expect(routeImage({ name: 'scan.tif', size: 1000 })).toBe('utif');
    expect(routeImage({ name: 'scan.tiff', header: new Uint8Array([0x49, 0x49, 0x2a, 0x00]) })).toBe('utif');
    expect(routeImage({ name: 'icon.bmp', size: 100 })).toBe('canvas');
    expect(routeImage({ name: 'icon.ico', header: new Uint8Array([0x00, 0x00, 0x01, 0x00]) })).toBe('canvas');
    expect(routeImage({ name: 'photo.heic', size: 100 })).toBe('heic');
    expect(routeImage({ name: 'art.psd', header: new TextEncoder().encode('8BPS') })).toBe('psd');
    expect(routeImage({ name: 'art.psb', size: 100 })).toBe('psd');
    expect(routeImage({ name: 'logo.ai', header: new TextEncoder().encode('%PDF-1.6') })).toBe('pdfjs');
  });

  it('sends RAW, EPS, and non-PDF Illustrator files to the server', () => {
    expect(routeImage({ name: 'shot.cr2', size: 1000 })).toBe('original');
    expect(routeImage({ name: 'shot.nef', size: 1000 })).toBe('original');
    expect(routeImage({ name: 'plate.eps', header: new TextEncoder().encode('%!PS-Adobe') })).toBe('original');
    expect(routeImage({ name: 'logo.ai', size: 1000 })).toBe('original');
  });

  it('refuses a PDF that is not an Illustrator file and unknown types', () => {
    expect(routeImage({ name: 'spec.pdf', header: new TextEncoder().encode('%PDF-1.4') })).toBe('reject');
    expect(routeImage({ name: 'notes.txt', size: 10 })).toBe('reject');
  });

  it('will not decode a file large enough to crash the tab', () => {
    expect(routeImage({ name: 'huge.psd', size: 201 * MB })).toBe('too-large');
    expect(routeImage({ name: 'huge.cr2', size: 80 * MB })).toBe('too-large');
    expect(routeImage({ name: 'ok.psd', size: 80 * MB })).toBe('psd');
  });

  it('trusts the file header over a misleading name', () => {
    expect(routeImage({ name: 'fake.psd', header: new Uint8Array([0xff, 0xd8, 0xff, 0x00]) })).toBe('passthrough');
  });
});
