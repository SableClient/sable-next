import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';

import PdfViewer from './PdfViewer.svelte';

function onePagePdf(): string {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF`;
  return URL.createObjectURL(new Blob([body], { type: 'application/pdf' }));
}

async function zoomedPdf(zoom: number) {
  const host = document.createElement('div');
  host.style.cssText = 'width: 300px; height: 300px; display: flex';
  document.body.append(host);
  const screen = await render(PdfViewer, {
    target: host,
    props: { src: onePagePdf(), name: 'doc.pdf', zoom },
  });
  const frame = host.querySelector<HTMLElement>('.pdf-page-frame');
  if (!frame) throw new Error('the pdf frame is not rendered');
  await expect.poll(() => frame.scrollWidth).toBeGreaterThan(frame.clientWidth);
  return { host, frame, screen };
}

function pointer(target: HTMLElement, type: string, x: number, y: number): void {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: x,
      clientY: y,
    })
  );
}

test('dragging a zoomed page pans it without the click that ends the drag', async () => {
  const { host, frame } = await zoomedPdf(3);
  let clicks = 0;
  host.addEventListener('click', () => (clicks += 1));

  const start = { left: frame.scrollLeft, top: frame.scrollTop };
  pointer(frame, 'pointerdown', 200, 200);
  pointer(frame, 'pointermove', 150, 120);
  pointer(frame, 'pointerup', 150, 120);
  frame.dispatchEvent(new MouseEvent('click', { bubbles: true }));

  expect(frame.scrollLeft - start.left).toBe(50);
  expect(frame.scrollTop - start.top).toBe(80);
  expect(clicks).toBe(0);
});

test('zooming keeps the anchored point of the page in place', async () => {
  const { frame, screen } = await zoomedPdf(2);
  const canvas = frame.querySelector('canvas');
  if (!canvas) throw new Error('the page canvas is not rendered');
  const anchor = { x: 120, y: 90 };
  const fraction = (rect: DOMRect) => (anchor.x - rect.left) / rect.width;
  const before = fraction(canvas.getBoundingClientRect());
  const width = canvas.getBoundingClientRect().width;

  await screen.rerender({ zoom: 4, anchor });
  await expect.poll(() => canvas.getBoundingClientRect().width).toBeGreaterThan(width * 1.5);

  expect(fraction(canvas.getBoundingClientRect())).toBeCloseTo(before, 2);
});
