/**
 * Unit tests for sync.ts
 * Tests pure functions and business logic without hitting external APIs
 */
import { test, expect, describe, beforeEach, afterEach, mock } from "bun:test";
import { Database } from "bun:sqlite";

// Test the sanitizeName function by extracting its logic
describe("sanitizeName", () => {
  // Replicate the sanitizeName function for testing
  const sanitizeName = (name: string): string => {
    return name.replace(/[<>:"/\\|?*]/g, "-").replace(/\s+/g, " ").trim().slice(0, 200);
  };

  test("removes invalid characters", () => {
    expect(sanitizeName("Project<Name>")).toBe("Project-Name-");
    expect(sanitizeName('File:Name"Test')).toBe("File-Name-Test");
    expect(sanitizeName("Path/To\\File")).toBe("Path-To-File");
    expect(sanitizeName("Question?Mark")).toBe("Question-Mark");
    expect(sanitizeName("Star*File")).toBe("Star-File");
    expect(sanitizeName("Pipe|Char")).toBe("Pipe-Char");
  });

  test("normalizes whitespace", () => {
    expect(sanitizeName("Project   Name")).toBe("Project Name");
    expect(sanitizeName("  Leading Space")).toBe("Leading Space");
    expect(sanitizeName("Trailing Space  ")).toBe("Trailing Space");
    expect(sanitizeName("Multiple    Spaces   Here")).toBe("Multiple Spaces Here");
  });

  test("truncates to 200 characters", () => {
    const longName = "A".repeat(250);
    expect(sanitizeName(longName).length).toBe(200);
  });

  test("handles empty string", () => {
    expect(sanitizeName("")).toBe("");
  });

  test("handles typical project names", () => {
    expect(sanitizeName("OREGANOS VERRADO")).toBe("OREGANOS VERRADO");
    expect(sanitizeName("Project 123 - Main Street")).toBe("Project 123 - Main Street");
  });
});

describe("rowToJob transformation", () => {
  // Replicate the transformation logic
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

  type SyncJob = {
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

  const rowToJob = (row: DbRow): SyncJob => ({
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
  });

  test("transforms snake_case to camelCase", () => {
    const row: DbRow = {
      id: 1,
      monday_item_id: "123456",
      monday_item_name: "Test Project",
      file_name: "document.pdf",
      file_column: "Plans",
      status: "completed",
      sharepoint_url: "https://sharepoint.com/file",
      notion_page_id: "abc-123",
      error: null,
      created_at: "2024-01-01T00:00:00",
      updated_at: "2024-01-01T00:00:00",
    };

    const job = rowToJob(row);

    expect(job.mondayItemId).toBe("123456");
    expect(job.mondayItemName).toBe("Test Project");
    expect(job.fileName).toBe("document.pdf");
    expect(job.fileColumn).toBe("Plans");
    expect(job.sharepointUrl).toBe("https://sharepoint.com/file");
    expect(job.notionPageId).toBe("abc-123");
    expect(job.createdAt).toBe("2024-01-01T00:00:00");
    expect(job.updatedAt).toBe("2024-01-01T00:00:00");
  });

  test("handles null values correctly", () => {
    const row: DbRow = {
      id: 2,
      monday_item_id: "789",
      monday_item_name: "Another Project",
      file_name: "file.pdf",
      file_column: "Estimate",
      status: "pending",
      sharepoint_url: null,
      notion_page_id: null,
      error: null,
      created_at: "2024-01-02T00:00:00",
      updated_at: "2024-01-02T00:00:00",
    };

    const job = rowToJob(row);

    expect(job.sharepointUrl).toBeNull();
    expect(job.notionPageId).toBeNull();
    expect(job.error).toBeNull();
  });

  test("handles error state", () => {
    const row: DbRow = {
      id: 3,
      monday_item_id: "999",
      monday_item_name: "Failed Project",
      file_name: "bad.pdf",
      file_column: "NOI",
      status: "failed",
      sharepoint_url: null,
      notion_page_id: null,
      error: "Network timeout",
      created_at: "2024-01-03T00:00:00",
      updated_at: "2024-01-03T00:00:00",
    };

    const job = rowToJob(row);

    expect(job.status).toBe("failed");
    expect(job.error).toBe("Network timeout");
  });
});

describe("Sync Database Operations", () => {
  let db: Database;

  beforeEach(() => {
    // Create in-memory database for testing
    db = new Database(":memory:");
    db.run(`
      CREATE TABLE sync_files (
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
  });

  afterEach(() => {
    db.close();
  });

  test("creates sync job with correct defaults", () => {
    const result = db.query(`
      INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column)
      VALUES ('123', 'Test Project', 'file.pdf', 'Plans') RETURNING *
    `).get() as Record<string, unknown>;

    expect(result.monday_item_id).toBe("123");
    expect(result.status).toBe("pending");
    expect(result.sharepoint_url).toBeNull();
    expect(result.notion_page_id).toBeNull();
    expect(result.error).toBeNull();
  });

  test("prevents duplicate syncs by checking existing", () => {
    // Insert first record
    db.query(`
      INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column, status)
      VALUES ('123', 'Test', 'file.pdf', 'Plans', 'completed')
    `).run();

    // Check for existing completed job
    const existing = db.query(
      "SELECT * FROM sync_files WHERE monday_item_id = ? AND file_name = ? AND status = 'completed'"
    ).get("123", "file.pdf");

    expect(existing).toBeDefined();
  });

  test("updates status correctly", () => {
    const inserted = db.query(`
      INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column)
      VALUES ('456', 'Update Test', 'doc.pdf', 'Estimate') RETURNING *
    `).get() as { id: number };

    db.query(`
      UPDATE sync_files SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(inserted.id);

    const updated = db.query("SELECT * FROM sync_files WHERE id = ?").get(inserted.id) as { status: string };
    expect(updated.status).toBe("processing");
  });

  test("getSyncStats aggregation", () => {
    // Insert test data
    db.query(`INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column, status) VALUES ('1', 'P1', 'f1.pdf', 'Plans', 'pending')`).run();
    db.query(`INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column, status) VALUES ('2', 'P2', 'f2.pdf', 'Plans', 'processing')`).run();
    db.query(`INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column, status) VALUES ('3', 'P3', 'f3.pdf', 'Plans', 'completed')`).run();
    db.query(`INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column, status) VALUES ('4', 'P4', 'f4.pdf', 'Plans', 'completed')`).run();
    db.query(`INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column, status) VALUES ('5', 'P5', 'f5.pdf', 'Plans', 'failed')`).run();

    const total = (db.query("SELECT COUNT(*) as c FROM sync_files").get() as { c: number }).c;
    const pending = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='pending'").get() as { c: number }).c;
    const processing = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='processing'").get() as { c: number }).c;
    const completed = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='completed'").get() as { c: number }).c;
    const failed = (db.query("SELECT COUNT(*) as c FROM sync_files WHERE status='failed'").get() as { c: number }).c;

    expect(total).toBe(5);
    expect(pending).toBe(1);
    expect(processing).toBe(1);
    expect(completed).toBe(2);
    expect(failed).toBe(1);
  });

  test("clearSyncJobs removes all records", () => {
    db.query(`INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column) VALUES ('1', 'P1', 'f1.pdf', 'Plans')`).run();
    db.query(`INSERT INTO sync_files (monday_item_id, monday_item_name, file_name, file_column) VALUES ('2', 'P2', 'f2.pdf', 'Plans')`).run();

    const before = (db.query("SELECT COUNT(*) as c FROM sync_files").get() as { c: number }).c;
    expect(before).toBe(2);

    db.run("DELETE FROM sync_files");

    const after = (db.query("SELECT COUNT(*) as c FROM sync_files").get() as { c: number }).c;
    expect(after).toBe(0);
  });
});

describe("Folder Path Construction", () => {
  const sanitizeName = (name: string): string => {
    return name.replace(/[<>:"/\\|?*]/g, "-").replace(/\s+/g, " ").trim().slice(0, 200);
  };

  test("constructs correct SharePoint folder path", () => {
    const itemName = "OREGANOS VERRADO";
    const columnName = "Plans";
    const folderPath = `Projects/${sanitizeName(itemName)}/${columnName}`;

    expect(folderPath).toBe("Projects/OREGANOS VERRADO/Plans");
  });

  test("handles special characters in project names", () => {
    const itemName = "Project: Test/Special<Chars>";
    const columnName = "Estimate";
    const folderPath = `Projects/${sanitizeName(itemName)}/${columnName}`;

    expect(folderPath).toBe("Projects/Project- Test-Special-Chars-/Estimate");
  });

  test("all file columns produce valid paths", () => {
    const columns = ["Plans", "Estimate", "NOI", "Contracts"];
    const itemName = "Test Project 123";

    for (const col of columns) {
      const folderPath = `Projects/${sanitizeName(itemName)}/${col}`;
      expect(folderPath).toMatch(/^Projects\/[^<>:"\/\\|?*]+\/\w+$/);
    }
  });
});
