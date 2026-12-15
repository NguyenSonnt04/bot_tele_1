import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import jsQR from 'jsqr';
import QRCode from 'qrcode';

const cardSize = 640;
const qrFrameSize = 440;
const qrFrameTop = 106;
const quietZone = 4;

let logoUrl: string | undefined;
let markUrl: string | undefined;

function assetUrl(filename: string) {
  return 'data:image/svg+xml;base64,' + readFileSync(join(__dirname, 'assets', filename)).toString('base64');
}

function escapeXml(text: string) {
  return text.replace(/[<>&]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[char]!);
}

export function renderVietQrCard(payload: string, bankName: string): Buffer {
  logoUrl ??= assetUrl('vietqr.svg');
  markUrl ??= assetUrl('vietqr-mark.svg');
  const { modules } = QRCode.create(payload, { errorCorrectionLevel: 'H' });
  const moduleSize = Math.floor((qrFrameSize - 8) / (modules.size + quietZone * 2));
  const offset = Math.floor((qrFrameSize - modules.size * moduleSize) / 2);
  const x = (cardSize - qrFrameSize) / 2 + offset;
  const y = qrFrameTop + offset;
  const path: string[] = [];
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (modules.get(row, col)) {
        path.push(`M${x + col * moduleSize} ${y + row * moduleSize}h${moduleSize}v${moduleSize}h-${moduleSize}z`);
      }
    }
  }

  const label = [...bankName.trim()].slice(0, 30).join('');
  const bankFontSize = Math.min(38, Math.floor(365 / Math.max(label.length, 1)));
  const center = qrFrameTop + qrFrameSize / 2;
  const mark = `<rect x="293" y="${center - 27}" width="54" height="54" rx="7" fill="#fdfefe"/>
    <image x="299" y="${center - 21}" width="42" height="42" xlink:href="${markUrl}"/>`;
  const svg = (centerMark: string) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${cardSize}" height="${cardSize}" viewBox="0 0 ${cardSize} ${cardSize}">
    <rect width="640" height="640" fill="#f5f8fc"/>
    <rect x="8" y="8" width="624" height="624" rx="24" fill="#fdfefe" stroke="#d6dfeb" stroke-width="2"/>
    <image x="205" y="26" width="230" height="66" xlink:href="${logoUrl}"/>
    <rect x="100" y="106" width="440" height="440" fill="#fdfefe" stroke="#26477e" stroke-width="2"/>
    <path d="${path.join('')}" fill="#101419" shape-rendering="crispEdges"/>
    ${centerMark}
    <g font-family="Arial, sans-serif" font-weight="bold">
      <text x="293" y="600" text-anchor="end" font-size="29" font-style="italic" fill="#173f78">napas<tspan fill="#008cb1">24</tspan><tspan fill="#78b935">7</tspan></text>
      <path d="M320 568v43" stroke="#a7b7cc" stroke-width="2"/>
      <text x="344" y="600" font-size="${bankFontSize}" fill="#26477e">${escapeXml(label)}</text>
    </g>
  </svg>`;
  const branded = svg(mark);
  const preview = new Resvg(branded, {
    fitTo: { mode: 'width', value: 320 },
    font: { loadSystemFonts: false },
  }).render();
  const pixels = preview.pixels;
  const decoded = jsQR(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength), preview.width, preview.height);
  return new Resvg(decoded?.data === payload ? branded : svg('')).render().asPng();
}
