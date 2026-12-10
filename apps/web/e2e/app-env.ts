import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const APP_PORT = 8099;
export const APP_URL = `http://127.0.0.1:${APP_PORT}`;
/** Database, files and signed-in state of one run; emptied when the server starts. */
export const DATA_DIR = join(tmpdir(), 'itdesk-e2e');
export const ADMIN_STATE = join(DATA_DIR, 'admin.json');
/** Ids of the rows made by app.setup.ts, for pages that show one row. */
export const ROWS_FILE = join(DATA_DIR, 'rows.json');
