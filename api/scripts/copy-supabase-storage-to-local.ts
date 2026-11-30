/**
 * Download every object from the Supabase Storage buckets into the folder the
 * local storage driver serves, keeping the same object keys.
 *
 *   public bucket  (SUPABASE_STORAGE_BUCKET, default `uploads`)
 *     → <target>/uploads/<key>
 *   private bucket (SUPABASE_STORAGE_PRIVATE_BUCKET, default `PPIA_Private`)
 *     → <target>/storage/private/<key>
 *
 * This matches what `STORAGE_DRIVER=local` with `STORAGE_LOCAL_DIR=<target>`
 * reads (see src/lib/storage.ts), so after the copy the API serves the same
 * keys from disk. Supabase is only read; nothing there is changed or deleted.
 *
 * Usage (from api/):
 *   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
 *   npm run storage:copy-to-local -- /home/USER/ppia-storage
 *
 * The target defaults to STORAGE_LOCAL_DIR. Files that already exist with the
 * same size are skipped, so the script can be re-run to pick up new uploads.
 */
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import { existsSync, statSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';

const PAGE_SIZE = 1000;

function read(name: string): string {
  return (process.env[name] || '').split('#')[0].trim();
}

const supabaseUrl = read('SUPABASE_URL');
const serviceKey = read('SUPABASE_SERVICE_ROLE_KEY');
const target = process.argv.slice(2).find((arg) => !arg.startsWith('--')) || read('STORAGE_LOCAL_DIR');

if (!supabaseUrl || !serviceKey || !target) {
  console.error(
    'Usage: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run storage:copy-to-local -- <target dir>\n' +
      '(the target defaults to STORAGE_LOCAL_DIR)'
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

interface Entry {
  key: string;
  size: number | null;
}

/** Every object key in a bucket, walking folders recursively. */
async function listAll(bucket: string, prefix = ''): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(prefix, { limit: PAGE_SIZE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`Listing ${bucket}/${prefix}: ${error.message}`);
    for (const item of data ?? []) {
      const key = prefix ? `${prefix}/${item.name}` : item.name;
      // Folders have no id; placeholder files keep empty folders alive.
      if (item.id === null) entries.push(...(await listAll(bucket, key)));
      else if (item.name !== '.emptyFolderPlaceholder') {
        const size = (item.metadata as { size?: number } | null)?.size ?? null;
        entries.push({ key, size });
      }
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
  return entries;
}

async function copyBucket(bucket: string, destination: string): Promise<{ copied: number; skipped: number; failed: number }> {
  const entries = await listAll(bucket);
  console.log(`\n${bucket}: ${entries.length} objects → ${destination}`);
  let copied = 0;
  let skipped = 0;
  let failed = 0;

  for (const { key, size } of entries) {
    const file = path.join(destination, key);
    if (!file.startsWith(destination + path.sep)) {
      console.error(`  ✖ ${key}: refusing a key outside the target folder`);
      failed += 1;
      continue;
    }
    if (size !== null && existsSync(file) && statSync(file).size === size) {
      skipped += 1;
      continue;
    }
    const { data, error } = await supabase.storage.from(bucket).download(key);
    if (error || !data) {
      console.error(`  ✖ ${key}: ${error?.message ?? 'no data'}`);
      failed += 1;
      continue;
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, Buffer.from(await data.arrayBuffer()));
    copied += 1;
    if (copied % 50 === 0) console.log(`  … ${copied} copied`);
  }

  console.log(`  ✓ ${copied} copied, ${skipped} already present, ${failed} failed`);
  return { copied, skipped, failed };
}

async function main(): Promise<void> {
  const base = path.resolve(target);
  const publicBucket = read('SUPABASE_STORAGE_BUCKET') || 'uploads';
  const privateBucket = read('SUPABASE_STORAGE_PRIVATE_BUCKET') || 'PPIA_Private';

  const results = [
    await copyBucket(publicBucket, path.join(base, 'uploads')),
    await copyBucket(privateBucket, path.join(base, 'storage', 'private')),
  ];
  const failed = results.reduce((sum, r) => sum + r.failed, 0);
  if (failed > 0) {
    console.error(`\n✖ ${failed} object(s) failed. Re-run to retry; existing files are skipped.`);
    process.exit(1);
  }
  console.log(`\n✓ Done. Use STORAGE_DRIVER=local and STORAGE_LOCAL_DIR=${base} on the API.`);
}

main().catch((error) => {
  console.error('Copy failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
