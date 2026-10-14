/** Electron bitmap pixels use BGRA. Draw a compact count without font dependencies. */
export function unreadBitmap(count: number): Buffer {
  const pixels = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if ((x - 15.5) ** 2 + (y - 15.5) ** 2 <= 15 ** 2) {
    const at = (y * 32 + x) * 4; pixels[at] = 178; pixels[at + 1] = 192; pixels[at + 2] = 35; pixels[at + 3] = 255;
  }
  const glyphs = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];
  const text = String(Math.min(99, Math.max(1, Math.floor(count))));
  const start = text.length === 1 ? 13 : 9;
  [...text].forEach((digit, index) => [...glyphs[Number(digit)]!].forEach((bit, point) => {
    if (bit !== '1') return;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const at = ((11 + Math.floor(point / 3) * 2 + dy) * 32 + start + index * 8 + point % 3 * 2 + dx) * 4;
      pixels[at] = 24; pixels[at + 1] = 24; pixels[at + 2] = 24; pixels[at + 3] = 255;
    }
  }));
  return pixels;
}