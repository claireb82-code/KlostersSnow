// Daily backup of the accuracy log and the forecast snapshots, for the GitHub Action. Needs BACKUP_TOKEN (see lib/backup.mjs); without it this is a 404.
import { appStore } from '../lib/store.mjs';
import { backupResponse } from '../lib/backup.mjs';

export const config = { maxDuration: 30 };

export async function GET(request) {
  return backupResponse(request, appStore, process.env.BACKUP_TOKEN);
}
