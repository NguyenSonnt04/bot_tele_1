import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const bannerDirectory = join(dirname(require.resolve('@bot/api/package.json')), 'uploads', 'category-banners');
export const bannerPrefix = '/api/category-banners/';

export function localBannerPath(url: string) {
  const name = url.slice(bannerPrefix.length);
  return url.startsWith(bannerPrefix) && /^[a-f0-9]{64}\.(jpg|png|gif|webp)$/.test(name)
    ? join(bannerDirectory, name) : null;
}

export async function storeBanner(bytes?: Buffer) {
  if (!bytes?.length) throw new BadRequestException('Chưa chọn ảnh.');
  let ext: string;
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) ext = 'png';
  else if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) ext = 'jpg';
  else if (/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) ext = 'gif';
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') ext = 'webp';
  else throw new BadRequestException('Ảnh phải là JPG, PNG, GIF hoặc WEBP.');
  const name = createHash('sha256').update(bytes).digest('hex') + '.' + ext;
  await mkdir(bannerDirectory, { recursive: true });
  await writeFile(join(bannerDirectory, name), bytes);
  return { url: bannerPrefix + name };
}
