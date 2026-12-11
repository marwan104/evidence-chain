import { detectFileType } from './file-signature';

describe('detectFileType', () => {
  it('recognises PNG, JPEG, WebP and PDF by their bytes', () => {
    expect(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))?.mime).toBe('image/png');
    expect(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))?.mime).toBe('image/jpeg');
    expect(detectFileType(Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'binary'))?.mime).toBe('image/webp');
    expect(detectFileType(Buffer.from('%PDF-1.7\n...'))?.mime).toBe('application/pdf');
  });

  it('rejects a script pretending to be an image', () => {
    expect(detectFileType(Buffer.from('#!/bin/sh\nrm -rf /'))).toBeNull();
  });

  it('rejects an empty buffer', () => {
    expect(detectFileType(Buffer.alloc(0))).toBeNull();
  });
});
