// Live previews of the widget's Card and Expanded views: the same boxes as widget/layout.json, the
// same strings the Even app binds, drawn green on black and scaled to the phone's width.
import { LINE_H, type Payload, type View } from '../core/layout.ts';

export function renderView(host: HTMLElement, view: View, payload: Payload): void {
  host.replaceChildren();
  host.style.setProperty('--w', String(view.width));
  host.style.setProperty('--h', String(view.height));
  const canvas = document.createElement('div');
  canvas.className = 'g-canvas';
  canvas.style.width = `${view.width}px`;
  canvas.style.height = `${view.height}px`;
  for (const b of view.boxes) {
    const el = document.createElement('div');
    el.className = 'g-box';
    el.style.left = `${b.x}px`;
    el.style.top = `${b.y}px`;
    el.style.width = `${b.w}px`;
    el.style.height = `${b.lines * LINE_H}px`;
    el.textContent = payload[b.name] ?? '';
    canvas.append(el);
  }
  host.append(canvas);
  const fit = () => {
    const scale = Math.min(1, host.clientWidth / view.width);
    canvas.style.transform = `scale(${scale})`;
    host.style.height = `${view.height * scale}px`;
  };
  fit();
  new ResizeObserver(fit).observe(host);
}
