import { open } from 'node:fs/promises';

/**
 * fsyncs a directory so a rename or removal inside it is recorded by the file system before the next step.
 * POSIX only: on Windows, directories cannot be opened this way and this is a no-op. This orders steps against a
 * process or OS crash on file systems that honour fsync; it is not a guarantee against power loss (on macOS, fsync
 * does not flush the drive cache, which would need F_FULLFSYNC).
 */
export async function syncDirectory(path: string) {
  if (process.platform === 'win32') return;
  const handle = await open(path, 'r');
  try { await handle.sync(); }
  catch (error) {
    // Some file systems refuse fsync on a directory; there is nothing stronger to do there.
    if (!(typeof error === 'object' && error !== null && ['EINVAL', 'ENOTSUP'].includes((error as { code?: string }).code ?? '')))
      throw error;
  } finally { await handle.close(); }
}
