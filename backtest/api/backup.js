// Daily backup of the back-testing app's saved forecasts and readings, for the GitHub Action. Needs BACKUP_TOKEN (see lib/backup.mjs); without it this is a 404.
import { appStore } from '../../lib/store.mjs';
import { backtestBackupResponse } from '../lib/backup.mjs';

export const config = { maxDuration: 60 };

export async function GET(request) {
  return backtestBackupResponse(request, appStore, process.env.BACKUP_TOKEN);
}
