// Daily backup of the accuracy log, for the GitHub Action. Needs BACKUP_TOKEN (see lib/backup.mjs); without it this is a 404.
import { blobStore } from '../lib/store.mjs';
import { backupResponse } from '../lib/backup.mjs';

export const config = { maxDuration: 30 };

export async function GET(request) {
  return backupResponse(request, blobStore, process.env.BACKUP_TOKEN);
}
