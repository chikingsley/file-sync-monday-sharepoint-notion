import { Database } from "bun:sqlite";
import { serve } from "bun";
import index from "./index.html";
import * as monday from "./lib/monday";
import * as sync from "./lib/sync";
import * as estimateSync from "./lib/estimate-sync";

// Initialize SQLite database (use /app/data in Docker for persistence)
const dbPath = process.env.DB_PATH || "requests.db";
const db = new Database(dbPath);

// Create table if not exists
db.run(`
  CREATE TABLE IF NOT EXISTS permit_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_name TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    payload TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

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

// Transform DB row to API response format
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

const server = serve({
	routes: {
		// ============ API ROUTES ============

		// List all requests
		"/api/requests": {
			GET() {
				const rows = db
					.query("SELECT * FROM permit_requests ORDER BY created_at DESC")
					.all() as PermitRequest[];
				return Response.json(rows.map(formatRequest));
			},

			// Create new request
			async POST(req) {
				try {
					const body = await req.json();
					const { projectName, payload } = body;

					if (!projectName) {
						return Response.json(
							{ error: "projectName is required" },
							{ status: 400 },
						);
					}

					const result = db
						.query(
							"INSERT INTO permit_requests (project_name, payload) VALUES (?, ?) RETURNING *",
						)
						.get(
							projectName,
							payload ? JSON.stringify(payload) : null,
						) as PermitRequest;

					return Response.json(formatRequest(result), { status: 201 });
				} catch (err) {
					console.error("Error creating request:", err);
					return Response.json(
						{ error: "Failed to create request" },
						{ status: 500 },
					);
				}
			},
		},

		// Get single request
		"/api/requests/:id": {
			GET(req) {
				const { id } = req.params;
				const row = db
					.query("SELECT * FROM permit_requests WHERE id = ?")
					.get(id) as PermitRequest | null;

				if (!row) {
					return Response.json({ error: "Request not found" }, { status: 404 });
				}

				return Response.json(formatRequest(row));
			},

			// Update request
			async PATCH(req) {
				const { id } = req.params;
				const body = await req.json();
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
					return Response.json(
						{ error: "No updates provided" },
						{ status: 400 },
					);
				}

				updates.push("updated_at = CURRENT_TIMESTAMP");
				values.push(Number(id));

				const row = db
					.query(
						`UPDATE permit_requests SET ${updates.join(", ")} WHERE id = ? RETURNING *`,
					)
					.get(...values) as PermitRequest | null;

				if (!row) {
					return Response.json({ error: "Request not found" }, { status: 404 });
				}

				return Response.json(formatRequest(row));
			},

			// Delete request
			DELETE(req) {
				const { id } = req.params;
				const result = db.run("DELETE FROM permit_requests WHERE id = ?", [id]);

				if (result.changes === 0) {
					return Response.json({ error: "Request not found" }, { status: 404 });
				}

				return Response.json({ success: true });
			},
		},

		// Action: Start processing
		"/api/requests/:id/start": {
			POST(req) {
				const { id } = req.params;
				const row = db
					.query(
						`UPDATE permit_requests 
             SET status = 'processing', updated_at = CURRENT_TIMESTAMP 
             WHERE id = ? AND status = 'pending' 
             RETURNING *`,
					)
					.get(id) as PermitRequest | null;

				if (!row) {
					return Response.json(
						{ error: "Request not found or not pending" },
						{ status: 404 },
					);
				}

				return Response.json(formatRequest(row));
			},
		},

		// Action: Mark completed
		"/api/requests/:id/complete": {
			POST(req) {
				const { id } = req.params;
				const row = db
					.query(
						`UPDATE permit_requests 
             SET status = 'completed', updated_at = CURRENT_TIMESTAMP 
             WHERE id = ? 
             RETURNING *`,
					)
					.get(id) as PermitRequest | null;

				if (!row) {
					return Response.json({ error: "Request not found" }, { status: 404 });
				}

				return Response.json(formatRequest(row));
			},
		},

		// Action: Mark failed
		"/api/requests/:id/fail": {
			POST(req) {
				const { id } = req.params;
				const row = db
					.query(
						`UPDATE permit_requests 
             SET status = 'failed', updated_at = CURRENT_TIMESTAMP 
             WHERE id = ? 
             RETURNING *`,
					)
					.get(id) as PermitRequest | null;

				if (!row) {
					return Response.json({ error: "Request not found" }, { status: 404 });
				}

				return Response.json(formatRequest(row));
			},
		},

		// Action: Retry (reset to pending)
		"/api/requests/:id/retry": {
			POST(req) {
				const { id } = req.params;
				const row = db
					.query(
						`UPDATE permit_requests 
             SET status = 'pending', updated_at = CURRENT_TIMESTAMP 
             WHERE id = ? AND status = 'failed' 
             RETURNING *`,
					)
					.get(id) as PermitRequest | null;

				if (!row) {
					return Response.json(
						{ error: "Request not found or not failed" },
						{ status: 404 },
					);
				}

				return Response.json(formatRequest(row));
			},
		},

		// Clear all requests
		"/api/requests/clear": {
			POST() {
				db.run("DELETE FROM permit_requests");
				return Response.json({ success: true });
			},
		},

		// ============ FILE SYNC ROUTES ============

		// Monday webhook
		"/webhook/monday": {
			async POST(req) {
				const payload = (await req.json()) as {
					challenge?: string;
					event?: { itemId?: string; pulseId?: string; columnId?: string };
				};

				if (payload.challenge) {
					return Response.json({ challenge: payload.challenge });
				}

				const itemId = payload.event?.itemId || payload.event?.pulseId;
				if (!itemId) {
					return Response.json({ error: "No item ID" }, { status: 400 });
				}

				const fileColumns = Object.values(monday.FILE_COLUMNS);
				if (
					payload.event?.columnId &&
					!fileColumns.includes(
						payload.event.columnId as (typeof fileColumns)[number],
					)
				) {
					return Response.json({ message: "Not a file column" });
				}

				console.log(`[Webhook] Syncing item ${itemId}`);
				sync
					.syncItem(itemId)
					.catch((err) => console.error("[Webhook] Error:", err));
				return Response.json({ message: "Sync queued", itemId });
			},
		},

		// List sync jobs
		"/api/sync/jobs": () => Response.json(sync.getAllSyncJobs()),

		// Sync stats
		"/api/sync/stats": () => Response.json(sync.getSyncStats()),

		// Preview items with files
		"/api/sync/preview": {
			async GET() {
				const items = await monday.getAllItemsWithFiles();
				return Response.json(
					items.map((i) => ({
						id: i.id,
						name: i.name,
						group: i.groupTitle,
						fileCount: i.files.length,
						files: i.files.map((f) => ({ name: f.name, column: f.columnName })),
					})),
				);
			},
		},

		// Sync specific item
		"/api/sync/:itemId": {
			async POST(req) {
				try {
					const results = await sync.syncItem(req.params.itemId);
					return Response.json({ success: true, results });
				} catch (err) {
					return Response.json({ success: false, error: String(err) });
				}
			},
		},

		// Sync all items
		"/api/sync-all": {
			async POST() {
				try {
					const result = await sync.syncAllItems();
					return Response.json({ success: true, ...result });
				} catch (err) {
					return Response.json({ success: false, error: String(err) });
				}
			},
		},

		// Clear sync jobs
		"/api/sync/clear": {
			POST() {
				sync.clearSyncJobs();
				return Response.json({ success: true });
			},
		},

		// ============ ESTIMATE TO NOTION SYNC ============

		// Webhook for estimate status changes
		"/webhook/estimate": {
			async POST(req) {
				const payload = (await req.json()) as {
					challenge?: string;
					event?: {
						itemId?: string;
						pulseId?: string;
						columnId?: string;
						value?: { label?: { text?: string } };
					};
				};

				if (payload.challenge) {
					return Response.json({ challenge: payload.challenge });
				}

				const itemId = payload.event?.itemId || payload.event?.pulseId;
				if (!itemId) {
					return Response.json({ error: "No item ID" }, { status: 400 });
				}

				// Check if this is a status change to Submitted statuses
				const statusCol = "deal_stage";
				if (payload.event?.columnId !== statusCol) {
					return Response.json({ message: "Not a status change" });
				}

				const newStatus = payload.event?.value?.label?.text;
				const submittedStatuses = ["Bid Sent", "Add to Projects"];
				if (!newStatus || !submittedStatuses.includes(newStatus)) {
					return Response.json({ message: `Status "${newStatus}" not a submitted status` });
				}

				console.log(`[Webhook] Estimate ${itemId} moved to ${newStatus}, syncing to Notion...`);
				estimateSync.syncEstimateToNotion(itemId)
					.then((result) => console.log(`[Webhook] Sync result:`, result))
					.catch((err) => console.error("[Webhook] Error:", err));

				return Response.json({ message: "Estimate sync queued", itemId, status: newStatus });
			},
		},

		// Sync single estimate to Notion
		"/api/estimate/sync/:itemId": {
			async POST(req) {
				try {
					const result = await estimateSync.syncEstimateToNotion(req.params.itemId);
					return Response.json(result);
				} catch (err) {
					return Response.json({ success: false, error: String(err) });
				}
			},
		},

		// Sync all submitted estimates
		"/api/estimate/sync-all": {
			async POST() {
				try {
					const result = await estimateSync.syncSubmittedEstimates();
					return Response.json({ success: true, ...result });
				} catch (err) {
					return Response.json({ success: false, error: String(err) });
				}
			},
		},

		// Preview estimate data
		"/api/estimate/preview/:itemId": {
			async GET(req) {
				try {
					const data = await estimateSync.getEstimateData(req.params.itemId);
					return Response.json(data);
				} catch (err) {
					return Response.json({ error: String(err) }, { status: 500 });
				}
			},
		},

		// ============ STATIC FILES ============

		// Serve index.html for all unmatched routes
		"/*": index,
	},

	development: process.env.NODE_ENV !== "production" && {
		hmr: true,
		console: true,
	},
});

console.log(`🚀 Server running at ${server.url}`);
console.log(`📊 Dashboard: ${server.url}`);
console.log(`📡 Requests API: ${server.url}api/requests`);
console.log(`📁 File Sync API: ${server.url}api/sync/jobs`);
console.log(`📝 Estimate Sync API: ${server.url}api/estimate/sync/:itemId`);
console.log(`🔗 Monday Webhook: ${server.url}webhook/monday`);
console.log(`🔗 Estimate Webhook: ${server.url}webhook/estimate`);
