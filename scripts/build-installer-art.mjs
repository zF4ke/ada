import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';

const version = JSON.parse(await readFile('package.json', 'utf8')).version;

function bitmap(canvas) {
  const width = canvas.width, height = canvas.height;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const stride = (width * 3 + 3) & ~3;
  const output = Buffer.alloc(54 + stride * height);
  output.write('BM', 0);
  output.writeUInt32LE(output.length, 2);
  output.writeUInt32LE(54, 10);
  output.writeUInt32LE(40, 14);
  output.writeInt32LE(width, 18);
  output.writeInt32LE(height, 22);
  output.writeUInt16LE(1, 26);
  output.writeUInt16LE(24, 28);
  output.writeUInt32LE(stride * height, 34);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const source = (y * width + x) * 4;
    const target = 54 + (height - 1 - y) * stride + x * 3;
    output[target] = pixels[source + 2];
    output[target + 1] = pixels[source + 1];
    output[target + 2] = pixels[source];
  }
  return output;
}

const sidebar = createCanvas(328, 628);
const side = sidebar.getContext('2d');
const ground = side.createLinearGradient(0, 0, 328, 628);
ground.addColorStop(0, '#1c2830');
ground.addColorStop(.55, '#111a21');
ground.addColorStop(1, '#0d151b');
side.fillStyle = ground;
side.fillRect(0, 0, 328, 628);

const glow = side.createRadialGradient(170, 275, 20, 170, 275, 260);
glow.addColorStop(0, '#65bfba38');
glow.addColorStop(.55, '#4eabb61c');
glow.addColorStop(1, '#4eabb600');
side.fillStyle = glow;
side.fillRect(0, 0, 328, 570);

side.save();
side.strokeStyle = '#9eddd628';
side.lineWidth = 1;
for (const radius of [145, 191, 240, 295]) {
  side.beginPath();
  side.arc(172, 285, radius, -Math.PI * .76, Math.PI * .67);
  side.stroke();
}
side.restore();

side.fillStyle = '#cdebe7';
side.font = '600 24px "Segoe UI Variable", "Segoe UI", sans-serif';
side.fillText('ada', 40, 61);
side.fillStyle = '#82cfc8';
side.fillRect(40, 78, 28, 2);

const mark = await loadImage('apps/desktop/assets/ada.png');
side.shadowColor = '#65d5c955';
side.shadowBlur = 34;
side.drawImage(mark, 74, 188, 180, 180);
side.shadowBlur = 0;

side.fillStyle = '#c7d9d9';
side.font = '500 19px "Segoe UI Variable", "Segoe UI", sans-serif';
side.fillText('Notes, tasks, tools.', 40, 496);
side.fillStyle = '#87a3aa';
side.font = '13px "Segoe UI Variable", "Segoe UI", sans-serif';
side.fillText(`DESKTOP  /  VERSION ${version}`, 40, 574);
side.fillStyle = '#7accc4';
side.fillRect(40, 592, 34, 2);

const header = createCanvas(300, 114);
const head = header.getContext('2d');
head.fillStyle = '#f5f8f8';
head.fillRect(0, 0, 300, 114);
head.drawImage(mark, 210, 26, 54, 54);
head.fillStyle = '#2c4349';
head.font = '600 22px "Segoe UI Variable", "Segoe UI", sans-serif';
head.fillText('ada', 159, 61);

await writeFile('apps/desktop/assets/installer-sidebar.bmp', bitmap(sidebar));
await writeFile('apps/desktop/assets/installer-header.bmp', bitmap(header));
