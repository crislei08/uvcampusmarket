// Prepares the seeded sample photos for the static assets folder.
// Source images live in the original XAMPP folders; output keeps the same
// file names so the imported listing rows keep pointing at their photos.
import sharp from 'sharp';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join, extname, basename } from 'node:path';

const jobs = [
  { from: 'uploads/listings', to: 'public/seed/listings', width: 1200, ids: false },
  { from: 'storage/profile_photos', to: 'public/seed/profile_photos', width: 800, ids: false },
  { from: 'img', to: 'public/img', width: 600, only: 'image.png' },
];

for (const job of jobs) {
  const files = await readdir(job.from).catch(() => null);
  if (!files) {
    // The original XAMPP folders are not kept in the repo; restore them from
    // git history at commit 2fd0fc6 if the sample photos need rebuilding.
    console.warn(`Skipping ${job.from}: source folder not present.`);
    continue;
  }
  await mkdir(job.to, { recursive: true });
  for (const file of files.filter((name) => name !== '.htaccess')) {
    if (job.only && file !== job.only) continue;
    const source = join(job.from, file);
    const target = join(job.to, file);
    const extension = extname(file).toLowerCase();
    const pipeline = sharp(source).rotate().resize({
      width: job.width,
      height: job.width,
      fit: 'inside',
      withoutEnlargement: true,
    });

    if (extension === '.png') {
      await pipeline.png({ compressionLevel: 9, quality: 82, palette: true }).toFile(target);
    } else if (extension === '.jpg' || extension === '.jpeg') {
      await pipeline.jpeg({ quality: 82, mozjpeg: true }).toFile(target);
    } else if (extension === '.webp') {
      await pipeline.webp({ quality: 82 }).toFile(target);
    }
  }
}

let total = 0;
for (const job of jobs) {
  for (const file of await readdir(job.to).catch(() => [])) {
    const info = await stat(join(job.to, file));
    total += info.size;
    console.log(`${(info.size / 1024).toFixed(0).padStart(6)} KB  ${join(job.to, basename(file))}`);
  }
}
console.log(`TOTAL: ${(total / (1024 * 1024)).toFixed(2)} MiB`);
