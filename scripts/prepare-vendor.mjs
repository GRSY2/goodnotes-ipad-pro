import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const vendorDir = path.join(rootDir, 'www', 'vendor');

fs.mkdirSync(vendorDir, { recursive: true });

// Use .js extension so Capacitor iOS WKWebView CAPAssetHandler always serves application/javascript MIME
const filesToCopy = [
  {
    src: path.join(rootDir, 'node_modules', 'pdfjs-dist', 'build', 'pdf.min.mjs'),
    dest: path.join(vendorDir, 'pdf.min.js')
  },
  {
    src: path.join(rootDir, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
    dest: path.join(vendorDir, 'pdf.worker.min.js')
  },
  {
    src: path.join(rootDir, 'node_modules', 'pdf-lib', 'dist', 'pdf-lib.min.js'),
    dest: path.join(vendorDir, 'pdf-lib.min.js')
  },
  {
    src: path.join(rootDir, 'node_modules', 'fflate', 'esm', 'browser.js'),
    dest: path.join(vendorDir, 'fflate.js')
  }
];

for (const item of filesToCopy) {
  if (fs.existsSync(item.src)) {
    fs.copyFileSync(item.src, item.dest);
    console.log(`Copied: ${path.basename(item.dest)}`);
  } else {
    console.warn(`Warning: ${item.src} not found, skipping.`);
  }
}
