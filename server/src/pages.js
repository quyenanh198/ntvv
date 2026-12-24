import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Both index pages with the version in their asset URLs. Without `release`, the version is a hash of the client.
export function readPages(publicDir, release) {
  // Client 3D: mọi file phẳng trong public/3d tính vào phiên bản, đổi file là tab đang mở tự tải lại.
  const view3dDir = join(publicDir, '3d');
  const view3dFiles = existsSync(view3dDir) ? readdirSync(view3dDir).filter((f) => /.(js|css|html)$/.test(f)).sort() : [];
  const assetHash = createHash('sha256')
    .update(readFileSync(join(publicDir, 'index.html')))
    .update(Buffer.concat(view3dFiles.map((f) => readFileSync(join(view3dDir, f)))))
    .update(readFileSync(join(publicDir, 'app.js')))
    .update(readFileSync(join(publicDir, 'audio.js')))
    .update(readFileSync(join(publicDir, 'style.css')))
    .digest('hex')
    .slice(0, 12);
  const BOOT_VERSION = release || assetHash;
  // Regex thay vì chuỗi cứng: index có thể đã mang sẵn ?v=... tay (bản
  // redesign từng hardcode v=3 khiến per-boot bust chết lặng — không tái diễn).
  const INDEX_HTML = readFileSync(join(publicDir, 'index.html'), 'utf8')
    .replace(/href="style\.css[^"]*"/, `href="style.css?v=${BOOT_VERSION}"`)
    .replace(/src="audio\.js[^"]*"/, `src="audio.js?v=${BOOT_VERSION}"`)
    .replace(/src="app\.js[^"]*"/, `src="app.js?v=${BOOT_VERSION}"`);

  const INDEX_3D_HTML = view3dFiles.includes('index.html')
    ? readFileSync(join(view3dDir, 'index.html'), 'utf8').replaceAll('__BOOT__', BOOT_VERSION)
    : null;

  return { version: BOOT_VERSION, classic: INDEX_HTML, view3d: INDEX_3D_HTML };
}
