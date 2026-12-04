// Draws the Profile's % card as a PNG to share on Reddit, WhatsApp or X. Browser only.
// Percentages only: nothing on it is ever a Rand or dollar amount.
import type { ShareableAllocation } from './portfolioMath';

const WIDTH = 1080;
const HEIGHT = 1350; // 4:5, shown uncropped in feeds
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Plus Jakarta Sans", sans-serif';
const BAR_COLORS = ['#007AFF', '#34C759', '#AF52DE', '#FF9500', '#FF3B30'];

interface CardOwner {
  name: string;
  handle: string;
  avatarUrl: string | null;
}

const font = (weight: number, size: number) => `${weight} ${size}px ${FONT}`;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Shortens text with an ellipsis so it fits `maxWidth` */
function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function loadAvatar(url: string | null): Promise<HTMLImageElement | null> {
  if (!url || !url.startsWith('data:image/')) return Promise.resolve(null); // only the stored data URL, never a remote image
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export async function renderAllocationCardPng(allocation: ShareableAllocation, owner: CardOwner): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error("This browser can't draw the card.");

  // Canvas and card
  ctx.fillStyle = '#F2F2F7';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const left = 60;
  const inner = WIDTH - left * 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.08)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, left, 60, inner, HEIGHT - 120, 56);
  ctx.fill();
  ctx.restore();

  const pad = left + 60;
  const contentWidth = WIDTH - pad * 2;
  ctx.textBaseline = 'alphabetic';

  // Owner: photo (or first-name initial), name and handle
  const avatar = await loadAvatar(owner.avatarUrl);
  const size = 128;
  const ay = 130;
  ctx.save();
  ctx.beginPath();
  ctx.arc(pad + size / 2, ay + size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) {
    ctx.drawImage(avatar, pad, ay, size, size);
  } else {
    const gradient = ctx.createLinearGradient(0, ay, 0, ay + size);
    gradient.addColorStop(0, '#A1A1A6');
    gradient.addColorStop(1, '#86868B');
    ctx.fillStyle = gradient;
    ctx.fillRect(pad, ay, size, size);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(600, 56);
    ctx.textAlign = 'center';
    ctx.fillText(owner.name.trim().charAt(0).toUpperCase() || '?', pad + size / 2, ay + size / 2 + 20);
    ctx.textAlign = 'left';
  }
  ctx.restore();
  const textLeft = pad + size + 36;
  ctx.fillStyle = '#000000';
  ctx.font = font(700, 52);
  ctx.fillText(fit(ctx, owner.name, contentWidth - size - 36), textLeft, ay + 58);
  ctx.fillStyle = '#8E8E93';
  ctx.font = font(500, 38);
  ctx.fillText(fit(ctx, owner.handle, contentWidth - size - 36), textLeft, ay + 108);

  const label = (text: string, y: number) => {
    ctx.fillStyle = '#8E8E93';
    ctx.font = font(600, 28);
    ctx.fillText(text.toUpperCase(), pad, y);
  };

  // True geographic exposure (the card runs from y = 60 to 1290)
  let y = 340;
  label('True geographic exposure', y);
  y += 70;
  ctx.font = font(700, 60);
  ctx.fillStyle = '#007AFF';
  const offshoreText = `${allocation.offshorePercent}%`;
  ctx.fillText(offshoreText, pad, y);
  const offshoreWidth = ctx.measureText(offshoreText).width;
  ctx.font = font(500, 34);
  ctx.fillStyle = '#8E8E93';
  ctx.fillText('Offshore', pad + offshoreWidth + 14, y);
  // "27.6% SA" on the right
  ctx.textAlign = 'right';
  ctx.font = font(500, 34);
  ctx.fillStyle = '#8E8E93';
  ctx.fillText('SA', pad + contentWidth, y);
  const saLabelWidth = ctx.measureText('SA').width;
  ctx.font = font(700, 60);
  ctx.fillStyle = '#248A3D';
  ctx.fillText(`${allocation.saPercent}%`, pad + contentWidth - saLabelWidth - 14, y);
  ctx.textAlign = 'left';
  y += 30;
  const barHeight = 28;
  ctx.save();
  roundRect(ctx, pad, y, contentWidth, barHeight, barHeight / 2);
  ctx.clip();
  ctx.fillStyle = '#34C759';
  ctx.fillRect(pad, y, contentWidth, barHeight);
  ctx.fillStyle = '#007AFF';
  ctx.fillRect(pad, y, (contentWidth * Math.min(100, Math.max(0, allocation.offshorePercent))) / 100, barHeight);
  ctx.restore();

  // Top 5 look-through companies
  y += 100;
  label('Top look-through holdings', y);
  y += 20;
  const ROW = 100;
  const maxPercent = Math.max(1, ...allocation.topCompanies.map((c) => c.percent));
  allocation.topCompanies.forEach((company, i) => {
    const rowTop = y + i * ROW;
    ctx.fillStyle = '#000000';
    ctx.font = font(700, 40);
    ctx.fillText(company.ticker, pad, rowTop + 50);
    const tickerWidth = ctx.measureText(company.ticker).width;
    ctx.textAlign = 'right';
    ctx.font = font(700, 40);
    const percentText = `${company.percent}%`;
    ctx.fillText(percentText, pad + contentWidth, rowTop + 50);
    const percentWidth = ctx.measureText(percentText).width;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#8E8E93';
    ctx.font = font(500, 30);
    ctx.fillText(fit(ctx, company.name, contentWidth - tickerWidth - percentWidth - 60), pad + tickerWidth + 20, rowTop + 50);
    ctx.fillStyle = '#E5E5EA';
    roundRect(ctx, pad, rowTop + 70, contentWidth, 10, 5);
    ctx.fill();
    ctx.fillStyle = BAR_COLORS[i % BAR_COLORS.length];
    roundRect(ctx, pad, rowTop + 70, Math.max(10, (contentWidth * company.percent) / maxPercent), 10, 5);
    ctx.fill();
  });

  // Weighted average TER (ends by y = 1170 with five companies)
  y += Math.max(1, allocation.topCompanies.length) * ROW + 20;
  ctx.fillStyle = '#F2F2F7';
  roundRect(ctx, pad, y, contentWidth, 90, 24);
  ctx.fill();
  ctx.fillStyle = '#000000';
  ctx.font = font(600, 34);
  ctx.fillText('Weighted avg TER', pad + 32, y + 57);
  ctx.textAlign = 'right';
  ctx.font = font(700, 40);
  ctx.fillText(`${allocation.avgTerPercent.toFixed(2)}%`, pad + contentWidth - 32, y + 59);
  ctx.textAlign = 'left';

  // Watermark, inside the card's bottom edge (y = 1290)
  ctx.textAlign = 'center';
  ctx.fillStyle = '#C7C7CC';
  ctx.font = font(700, 36);
  ctx.fillText('equilens', WIDTH / 2, HEIGHT - 130);
  ctx.font = font(500, 26);
  ctx.fillText('Percentages only · no Rand amounts', WIDTH / 2, HEIGHT - 92);
  ctx.textAlign = 'left';

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("This browser couldn't save the card."))), 'image/png')
  );
}
