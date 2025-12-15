/**
 * API Endpoint Tests
 * Tests the HTTP API routes using a test server instance
 */
import { test, expect, describe, beforeAll, afterAll, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";

// We'll create a minimal test server that mirrors the API routes
let testDb: Database;
let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

// Types
type RequestStatus = "pending" | "processing" | "completed" | "failed";

type PermitRequest = {
  id: number;
  project_name: string;
  status: RequestStatus;
  payload: string | null;
  created_at: string;
  updated_at: string;
};

function formatRequest(row: PermitRequest) {
  return {
    id: row.id,
    projectName: row.project_name,
    status: row.status,
    payload: row.payload ? JSON.parse(row.payload) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

beforeAll(() => {
  // Create in-memory test database
  testDb = new Database(":memory:");
  testDb.run(`
    CREATE TABLE IF NOT EXISTS permit_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_name TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      payload TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Start test server on random port
  server = Bun.serve({
    port: 0, // Random available port
    fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;
      const method = req.method;

      // GET /api/requests
      if (path === "/api/requests" && method === "GET") {
        const rows = testDb.query("SELECT * FROM permit_requests ORDER BY created_at DESC").all() as PermitRequest[];
        return Response.json(rows.map(formatRequest));
      }

      // POST /api/requests
      if (path === "/api/requests" && method === "POST") {
        return (async () => {
          const body = await req.json() as { projectName?: string; payload?: unknown };
          const { projectName, payload } = body;

          if (!projectName) {
            return Response.json({ error: "projectName is required" }, { status: 400 });
          }

          const result = testDb.query(
            "INSERT INTO permit_requests (project_name, payload) VALUES (?, ?) RETURNING *"
          ).get(projectName, payload ? JSON.stringify(payload) : null) as PermitRequest;

          return Response.json(formatRequest(result), { status: 201 });
        })();
      }

      // GET /api/requests/:id
      const getMatch = path.match(/^\/api\/requests\/(\d+)$/);
      if (getMatch && method === "GET") {
        const id = getMatch[1];
        const row = testDb.query("SELECT * FROM permit_requests WHERE id = ?").get(id) as PermitRequest | null;
        if (!row) {
          return Response.json({ error: "Request not found" }, { status: 404 });
        }
        return Response.json(formatRequest(row));
      }

      // PATCH /api/requests/:id
      if (getMatch && method === "PATCH") {
        const id = getMatch[1];
        return (async () => {
          const body = await req.json() as { status?: string; projectName?: string };
          const { status, projectName } = body;

          const updates: string[] = [];
          const values: (string | number)[] = [];

          if (status) {
            updates.push("status = ?");
            values.push(status);
          }
          if (projectName) {
            updates.push("project_name = ?");
            values.push(projectName);
          }

          if (updates.length === 0) {
            return Response.json({ error: "No updates provided" }, { status: 400 });
          }

          updates.push("updated_at = CURRENT_TIMESTAMP");
          values.push(Number(id));

          const row = testDb.query(
            `UPDATE permit_requests SET ${updates.join(", ")} WHERE id = ? RETURNING *`
          ).get(...values) as PermitRequest | null;

          if (!row) {
            return Response.json({ error: "Request not found" }, { status: 404 });
          }

          return Response.json(formatRequest(row));
        })();
      }

      // DELETE /api/requests/:id
      if (getMatch && method === "DELETE") {
        const id = getMatch[1];
        const result = testDb.run("DELETE FROM permit_requests WHERE id = ?", [id]);
        if (result.changes === 0) {
          return Response.json({ error: "Request not found" }, { status: 404 });
        }
        return Response.json({ success: true });
      }

      // POST /api/requests/:id/start
      const startMatch = path.match(/^\/api\/requests\/(\d+)\/start$/);
      if (startMatch && method === "POST") {
        const id = startMatch[1];
        const row = testDb.query(
          `UPDATE permit_requests
           SET status = 'processing', updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'pending'
           RETURNING *`
        ).get(id) as PermitRequest | null;

        if (!row) {
          return Response.json({ error: "Request not found or not pending" }, { status: 404 });
        }
        return Response.json(formatRequest(row));
      }

      // POST /api/requests/:id/complete
      const completeMatch = path.match(/^\/api\/requests\/(\d+)\/complete$/);
      if (completeMatch && method === "POST") {
        const id = completeMatch[1];
        const row = testDb.query(
          `UPDATE permit_requests
           SET status = 'completed', updated_at = CURRENT_TIMESTAMP
           WHERE id = ?
           RETURNING *`
        ).get(id) as PermitRequest | null;

        if (!row) {
          return Response.json({ error: "Request not found" }, { status: 404 });
        }
        return Response.json(formatRequest(row));
      }

      // POST /api/requests/:id/fail
      const failMatch = path.match(/^\/api\/requests\/(\d+)\/fail$/);
      if (failMatch && method === "POST") {
        const id = failMatch[1];
        const row = testDb.query(
          `UPDATE permit_requests
           SET status = 'failed', updated_at = CURRENT_TIMESTAMP
           WHERE id = ?
           RETURNING *`
        ).get(id) as PermitRequest | null;

        if (!row) {
          return Response.json({ error: "Request not found" }, { status: 404 });
        }
        return Response.json(formatRequest(row));
      }

      // POST /api/requests/:id/retry
      const retryMatch = path.match(/^\/api\/requests\/(\d+)\/retry$/);
      if (retryMatch && method === "POST") {
        const id = retryMatch[1];
        const row = testDb.query(
          `UPDATE permit_requests
           SET status = 'pending', updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'failed'
           RETURNING *`
        ).get(id) as PermitRequest | null;

        if (!row) {
          return Response.json({ error: "Request not found or not failed" }, { status: 404 });
        }
        return Response.json(formatRequest(row));
      }

      // POST /api/requests/clear
      if (path === "/api/requests/clear" && method === "POST") {
        testDb.run("DELETE FROM permit_requests");
        return Response.json({ success: true });
      }

      return new Response("Not Found", { status: 404 });
    },
  });

  baseUrl = `http://localhost:${server.port}`;
});

afterAll(() => {
  server.stop();
  testDb.close();
});

beforeEach(() => {
  // Clear database before each test
  testDb.run("DELETE FROM permit_requests");
});

describe("GET /api/requests", () => {
  test("returns empty array when no requests exist", async () => {
    const res = await fetch(`${baseUrl}/api/requests`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual([]);
  });

  test("returns all requests", async () => {
    testDb.query("INSERT INTO permit_requests (project_name) VALUES (?)").run("Project A");
    testDb.query("INSERT INTO permit_requests (project_name) VALUES (?)").run("Project B");

    const res = await fetch(`${baseUrl}/api/requests`);
    expect(res.status).toBe(200);
    const data = await res.json() as Array<{ projectName: string }>;
    expect(data).toHaveLength(2);
  });

  test("returns requests in descending order by created_at", async () => {
    // Insert with explicit timestamps to ensure ordering
    testDb.query("INSERT INTO permit_requests (project_name, created_at) VALUES (?, datetime('now', '-1 minute'))").run("First");
    testDb.query("INSERT INTO permit_requests (project_name, created_at) VALUES (?, datetime('now'))").run("Second");

    const res = await fetch(`${baseUrl}/api/requests`);
    const data = await res.json() as Array<{ projectName: string }>;
    // Most recent first
    expect(data[0].projectName).toBe("Second");
    expect(data[1].projectName).toBe("First");
  });
});

describe("POST /api/requests", () => {
  test("creates a new request with projectName", async () => {
    const res = await fetch(`${baseUrl}/api/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectName: "New Project" }),
    });

    expect(res.status).toBe(201);
    const data = await res.json() as { projectName: string; status: string };
    expect(data.projectName).toBe("New Project");
    expect(data.status).toBe("pending");
  });

  test("creates request with payload", async () => {
    const payload = { location: "Phoenix, AZ", type: "commercial" };
    const res = await fetch(`${baseUrl}/api/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectName: "With Payload", payload }),
    });

    expect(res.status).toBe(201);
    const data = await res.json() as { payload: { location: string } };
    expect(data.payload.location).toBe("Phoenix, AZ");
  });

  test("returns 400 when projectName is missing", async () => {
    const res = await fetch(`${baseUrl}/api/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
    const data = await res.json() as { error: string };
    expect(data.error).toBe("projectName is required");
  });
});

describe("GET /api/requests/:id", () => {
  test("returns a single request by ID", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name) VALUES (?) RETURNING *")
      .get("Single Project") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}`);
    expect(res.status).toBe(200);
    const data = await res.json() as { id: number; projectName: string };
    expect(data.id).toBe(inserted.id);
    expect(data.projectName).toBe("Single Project");
  });

  test("returns 404 for non-existent request", async () => {
    const res = await fetch(`${baseUrl}/api/requests/99999`);
    expect(res.status).toBe(404);
    const data = await res.json() as { error: string };
    expect(data.error).toBe("Request not found");
  });
});

describe("PATCH /api/requests/:id", () => {
  test("updates request status", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name) VALUES (?) RETURNING *")
      .get("Update Test") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "processing" }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { status: string };
    expect(data.status).toBe("processing");
  });

  test("updates request projectName", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name) VALUES (?) RETURNING *")
      .get("Old Name") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectName: "New Name" }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { projectName: string };
    expect(data.projectName).toBe("New Name");
  });

  test("returns 400 when no updates provided", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name) VALUES (?) RETURNING *")
      .get("No Update") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
  });

  test("returns 404 for non-existent request", async () => {
    const res = await fetch(`${baseUrl}/api/requests/99999`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });

    expect(res.status).toBe(404);
  });
});

describe("DELETE /api/requests/:id", () => {
  test("deletes a request", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name) VALUES (?) RETURNING *")
      .get("Delete Me") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}`, {
      method: "DELETE",
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { success: boolean };
    expect(data.success).toBe(true);

    // Verify it's deleted
    const check = testDb.query("SELECT * FROM permit_requests WHERE id = ?").get(inserted.id);
    expect(check).toBeNull();
  });

  test("returns 404 for non-existent request", async () => {
    const res = await fetch(`${baseUrl}/api/requests/99999`, {
      method: "DELETE",
    });

    expect(res.status).toBe(404);
  });
});

describe("POST /api/requests/:id/start", () => {
  test("transitions pending request to processing", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name, status) VALUES (?, 'pending') RETURNING *")
      .get("Start Test") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}/start`, {
      method: "POST",
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { status: string };
    expect(data.status).toBe("processing");
  });

  test("returns 404 if not pending", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name, status) VALUES (?, 'completed') RETURNING *")
      .get("Already Completed") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}/start`, {
      method: "POST",
    });

    expect(res.status).toBe(404);
  });
});

describe("POST /api/requests/:id/complete", () => {
  test("transitions request to completed", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name, status) VALUES (?, 'processing') RETURNING *")
      .get("Complete Test") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}/complete`, {
      method: "POST",
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { status: string };
    expect(data.status).toBe("completed");
  });
});

describe("POST /api/requests/:id/fail", () => {
  test("transitions request to failed", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name, status) VALUES (?, 'processing') RETURNING *")
      .get("Fail Test") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}/fail`, {
      method: "POST",
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { status: string };
    expect(data.status).toBe("failed");
  });
});

describe("POST /api/requests/:id/retry", () => {
  test("transitions failed request back to pending", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name, status) VALUES (?, 'failed') RETURNING *")
      .get("Retry Test") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}/retry`, {
      method: "POST",
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { status: string };
    expect(data.status).toBe("pending");
  });

  test("returns 404 if not failed", async () => {
    const inserted = testDb.query("INSERT INTO permit_requests (project_name, status) VALUES (?, 'pending') RETURNING *")
      .get("Not Failed") as PermitRequest;

    const res = await fetch(`${baseUrl}/api/requests/${inserted.id}/retry`, {
      method: "POST",
    });

    expect(res.status).toBe(404);
  });
});

describe("POST /api/requests/clear", () => {
  test("clears all requests", async () => {
    testDb.query("INSERT INTO permit_requests (project_name) VALUES (?)").run("A");
    testDb.query("INSERT INTO permit_requests (project_name) VALUES (?)").run("B");
    testDb.query("INSERT INTO permit_requests (project_name) VALUES (?)").run("C");

    const res = await fetch(`${baseUrl}/api/requests/clear`, {
      method: "POST",
    });

    expect(res.status).toBe(200);

    const remaining = testDb.query("SELECT COUNT(*) as c FROM permit_requests").get() as { c: number };
    expect(remaining.c).toBe(0);
  });
});

describe("Request Lifecycle", () => {
  test("full request lifecycle: create -> start -> complete", async () => {
    // Create
    const createRes = await fetch(`${baseUrl}/api/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectName: "Lifecycle Test" }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json() as { id: number; status: string };
    expect(created.status).toBe("pending");

    // Start
    const startRes = await fetch(`${baseUrl}/api/requests/${created.id}/start`, {
      method: "POST",
    });
    expect(startRes.status).toBe(200);
    const started = await startRes.json() as { status: string };
    expect(started.status).toBe("processing");

    // Complete
    const completeRes = await fetch(`${baseUrl}/api/requests/${created.id}/complete`, {
      method: "POST",
    });
    expect(completeRes.status).toBe(200);
    const completed = await completeRes.json() as { status: string };
    expect(completed.status).toBe("completed");
  });

  test("failed request lifecycle: create -> start -> fail -> retry -> start -> complete", async () => {
    // Create
    const createRes = await fetch(`${baseUrl}/api/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectName: "Retry Lifecycle" }),
    });
    const created = await createRes.json() as { id: number };

    // Start
    await fetch(`${baseUrl}/api/requests/${created.id}/start`, { method: "POST" });

    // Fail
    const failRes = await fetch(`${baseUrl}/api/requests/${created.id}/fail`, { method: "POST" });
    const failed = await failRes.json() as { status: string };
    expect(failed.status).toBe("failed");

    // Retry
    const retryRes = await fetch(`${baseUrl}/api/requests/${created.id}/retry`, { method: "POST" });
    const retried = await retryRes.json() as { status: string };
    expect(retried.status).toBe("pending");

    // Start again
    const startAgainRes = await fetch(`${baseUrl}/api/requests/${created.id}/start`, { method: "POST" });
    const startedAgain = await startAgainRes.json() as { status: string };
    expect(startedAgain.status).toBe("processing");

    // Complete
    const completeRes = await fetch(`${baseUrl}/api/requests/${created.id}/complete`, { method: "POST" });
    const completed = await completeRes.json() as { status: string };
    expect(completed.status).toBe("completed");
  });
});
