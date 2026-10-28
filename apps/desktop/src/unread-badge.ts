/** The overlay is 16 logical pixels, so counts above nine collapse to "9+". */
export function badgeLabel(count: number) { return count > 9 ? '9+' : String(Math.max(1, Math.floor(count))); }

/** Canvas drawing for the main renderer, which has the system UI font and anti-aliased text. */
export function badgeScript(label: string, size: number) {
  return `(() => {
    const size = ${size}, label = ${JSON.stringify(label)}, canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#b6e0da'; context.beginPath(); context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); context.fill();
    context.font = '700 ' + Math.round(size * (label.length > 1 ? .56 : .7)) + 'px "Segoe UI Variable Text", "Segoe UI", sans-serif';
    context.fillStyle = '#0a0a0a'; context.textAlign = 'center'; context.textBaseline = 'alphabetic';
    const metrics = context.measureText(label);
    context.fillText(label, size / 2, size / 2 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2);
    return canvas.toDataURL('image/png');
  })()`;
}
