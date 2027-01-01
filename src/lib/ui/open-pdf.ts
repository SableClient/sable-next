import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerSrc from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

export function openPdf(url: string): { document: Promise<PDFDocumentProxy>; destroy(): void } {
  const task = import('pdfjs-dist/legacy/build/pdf.mjs').then((pdfjsLib) => {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;
    return pdfjsLib.getDocument({ url });
  });

  return {
    document: task.then((loading) => loading.promise),
    destroy: () => void task.then((loading) => loading.destroy()),
  };
}
