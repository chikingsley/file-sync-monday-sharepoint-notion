/**
 * File sync service: Monday -> SharePoint + Notion
 */
import { Database } from "bun:sqlite";
import * as monday from "./monday";
import * as notion from "./notion";
import { sharepoint } from "./sharepoint";

const db = new Database(process.env.DB_PATH || "requests.db");

// Ensure sync_files table exists
db.run(`
  CREATE TABLE IF NOT EXISTS sync_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    monday_item_id TEXT NOT NULL,
    monday_item_name TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_column TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    sharepoint_url TEXT,
    notion_page_id TEXT,
    error TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

export type SyncJob = {
  id: number;
  mondayItemId: string;
  mondayItemName: string;
  fileName: string;
  fileColumn: string;
  status: "pending" | "processing" | "completed" | "failed";
  sharepointUrl: string | null;
  notionPageId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

type DbRow = {
  id: number;
  monday_item_id: string;
  monday_item_name: string;
  file_name: string;
  file_column: string;
  status: string;
  sharepoint_url: string | null;
  notion_page_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

function rowToJob(row: DbRow): SyncJob {
  return {
    id: row.id,
    mondayItemId: row.monday_item_id,
    mondayItemName: row.monday_item_name,
    fileName: row.file_name,
    fileColumn: row.file_column,
    status: row.status as SyncJob["status"],
    sharepointUrl: row.sharepoint_url,
    notionPageId: row.notion_page_id,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getAllSyncJobs(): SyncJob[] {
  const rows = db.query("SELECT * FROM sync_files ORDER BY created_at DESC LIMIT 100").all() as DbRow[];
  return rows.map(rowToJob);
}

export function getSyncStats() {
  const total = (db.query("SELECT COUNT(*) as c FROM sync_files").get() as { c: number }).c;
  const pending = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='pending'").get() as { c: number }).c;
  const processing = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='processing'").get() as { c: number }).c;
  const completed = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='completed'").get() as { c: number }).c;
  const failed = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='failed'").get() as { c: number }).c;
  return { total, pending, processing, completed, failed };
}

export function clearSyncJobs() {
  db.run("DELETE FROM sync_files");
}

function sanitizeName(name: string): string {
  return name.replace(/[<>:"/\\|?*]/g, "-").replace(/\s+/g, " ").trim().slice(0, 200);
}

export async function syncFile(item: monday.MondayItem, file: monday.MondayFile): Promise<SyncJob> {
  // Check if exists
  const existing = db.query("SELECT * FROM sync_files WHERE monday_item_id = ? AND file_name = ?")
    .get(item.id, file.name) as DbRow | null;
  if (existing?.status === "completed") return rowToJob(existing);

  // Create job
  const row = db.query(`
    INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column, status)
    VALUES (?, ?, ?, ?, 'processing') RETURNING *
  `).get(item.id, item.name, file.name, file.columnName) as DbRow;

  try {
    // Download from Monday
    console.log(`[Sync] Downloading ${file.name}...`);
    const content = await monday.downloadFile(file.publicUrl);

    // Upload to SharePoint
    const folderPath = `Projects/${sanitizeName(item.name)}/${file.columnName}`;
    console.log(`[Sync] Uploading to ${folderPath}...`);
    await sharepoint.ensureFolder(folderPath);
    const uploaded = await sharepoint.uploadFile(folderPath, file.name, content);

    // Update Monday SharePoint URL
    const projectFolder = uploaded.webUrl.substring(0, uploaded.webUrl.lastIndexOf("/"));
    await monday.updateSharePointUrl(item.id, projectFolder);

    // Update/create Notion project
    const mondayUrl = `https://desertservices.monday.com/boards/${process.env.MONDAY_ESTIMATES_BOARD_ID || "7943937851"}/pulses/${item.id}`;
    let notionProject = await notion.findProjectByMondayLink(mondayUrl);
    if (!notionProject) notionProject = await notion.findProjectByName(item.name);

    let notionPageId: string;
    if (notionProject) {
      notionPageId = notionProject.id;
      await notion.updateProjectFiles(notionPageId, { sharepointUrl: uploaded.webUrl, mondayLink: mondayUrl });
    } else {
      notionPageId = await notion.createProject({ name: item.name, mondayLink: mondayUrl, sharepointUrl: uploaded.webUrl });
    }

    // Mark complete
    const updated = db.query(`
      UPDATE sync_files SET status='completed', sharepoint_url=?, notion_page_id=?, updated_at=CURRENT_TIMESTAMP
      WHERE id=? RETURNING *
    `).get(uploaded.webUrl, notionPageId, row.id) as DbRow;

    console.log(`[Sync] Completed ${file.name}`);
    return rowToJob(updated);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error(`[Sync] Failed ${file.name}:`, error);
    const updated = db.query(`
      UPDATE sync_files SET status='failed', error=?, updated_at=CURRENT_TIMESTAMP WHERE id=? RETURNING *
    `).get(error, row.id) as DbRow;
    return rowToJob(updated);
  }
}

export async function syncItem(itemId: string): Promise<SyncJob[]> {
  const item = await monday.getItemWithFiles(itemId);
  if (!item || item.files.length === 0) return [];

  const results: SyncJob[] = [];
  for (const file of item.files) {
    results.push(await syncFile(item, file));
  }
  return results;
}

export async function syncAllItems(): Promise<{ itemsProcessed: number; filesProcessed: number; results: SyncJob[] }> {
  const items = await monday.getAllItemsWithFiles();
  const results: SyncJob[] = [];

  for (const item of items) {
    for (const file of item.files) {
      results.push(await syncFile(item, file));
    }
  }

  return { itemsProcessed: items.length, filesProcessed: results.length, results };
}
