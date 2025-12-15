/**
 * Webhook Payload Validation Tests
 * Tests Monday.com webhook payloads and challenge handshake
 */
import { test, expect, describe, beforeAll, afterAll } from "bun:test";

// Column IDs
const FILE_COLUMNS = {
  PLANS: "file_mkseqmab",
  ESTIMATE: "file_mksebs2e",
  NOI: "file_mkxskqtt",
  CONTRACTS: "file_mkxs157q",
} as const;

const STATUS_COLUMN = "deal_stage";

// Test server for webhook endpoints
let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const path = url.pathname;

      // Monday file sync webhook
      if (path === "/webhook/monday" && req.method === "POST") {
        return (async () => {
          const payload = await req.json() as {
            challenge?: string;
            event?: { itemId?: string; pulseId?: string; columnId?: string };
          };

          // Challenge handshake
          if (payload.challenge) {
            return Response.json({ challenge: payload.challenge });
          }

          const itemId = payload.event?.itemId || payload.event?.pulseId;
          if (!itemId) {
            return Response.json({ error: "No item ID" }, { status: 400 });
          }

          const fileColumns = Object.values(FILE_COLUMNS);
          if (payload.event?.columnId && !fileColumns.includes(payload.event.columnId as typeof fileColumns[number])) {
            return Response.json({ message: "Not a file column" });
          }

          return Response.json({ message: "Sync queued", itemId: String(itemId) });
        })();
      }

      // Estimate status change webhook
      if (path === "/webhook/estimate" && req.method === "POST") {
        return (async () => {
          const payload = await req.json() as {
            challenge?: string;
            event?: {
              itemId?: string;
              pulseId?: string;
              columnId?: string;
              value?: { label?: { text?: string } };
            };
          };

          // Challenge handshake
          if (payload.challenge) {
            return Response.json({ challenge: payload.challenge });
          }

          const itemId = payload.event?.itemId || payload.event?.pulseId;
          if (!itemId) {
            return Response.json({ error: "No item ID" }, { status: 400 });
          }

          // Check if status column
          if (payload.event?.columnId !== STATUS_COLUMN) {
            return Response.json({ message: "Not a status change" });
          }

          const newStatus = payload.event?.value?.label?.text;
          const submittedStatuses = ["Bid Sent", "Add to Projects"];
          if (!newStatus || !submittedStatuses.includes(newStatus)) {
            return Response.json({ message: `Status "${newStatus}" not a submitted status` });
          }

          return Response.json({ message: "Estimate sync queued", itemId: String(itemId), status: newStatus });
        })();
      }

      return new Response("Not Found", { status: 404 });
    },
  });

  baseUrl = `http://localhost:${server.port}`;
});

afterAll(() => {
  server.stop();
});

describe("Monday File Webhook - Challenge Handshake", () => {
  test("responds to challenge with same token", async () => {
    const challengeToken = "abc123xyz";
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challenge: challengeToken }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { challenge: string };
    expect(data.challenge).toBe(challengeToken);
  });

  test("handles different challenge tokens", async () => {
    const tokens = ["token1", "test-token-123", "very-long-challenge-token-abc-def-ghi"];

    for (const token of tokens) {
      const res = await fetch(`${baseUrl}/webhook/monday`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge: token }),
      });

      const data = await res.json() as { challenge: string };
      expect(data.challenge).toBe(token);
    }
  });
});

describe("Monday File Webhook - Item Updates", () => {
  test("accepts valid file column update with itemId", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "10675999155",
          columnId: FILE_COLUMNS.PLANS,
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string; itemId: string };
    expect(data.message).toBe("Sync queued");
    expect(data.itemId).toBe("10675999155");
  });

  test("accepts valid file column update with pulseId", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          pulseId: "12345678",
          columnId: FILE_COLUMNS.ESTIMATE,
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { itemId: string };
    expect(data.itemId).toBe("12345678");
  });

  test("rejects non-file column updates", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "123",
          columnId: "status_column",
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string };
    expect(data.message).toBe("Not a file column");
  });

  test("accepts all file column types", async () => {
    const columns = [
      FILE_COLUMNS.PLANS,
      FILE_COLUMNS.ESTIMATE,
      FILE_COLUMNS.NOI,
      FILE_COLUMNS.CONTRACTS,
    ];

    for (const col of columns) {
      const res = await fetch(`${baseUrl}/webhook/monday`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: { itemId: "123", columnId: col },
        }),
      });

      const data = await res.json() as { message: string };
      expect(data.message).toBe("Sync queued");
    }
  });

  test("returns 400 when item ID is missing", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: { columnId: FILE_COLUMNS.PLANS },
      }),
    });

    expect(res.status).toBe(400);
    const data = await res.json() as { error: string };
    expect(data.error).toBe("No item ID");
  });

  test("handles update without columnId (syncs anyway)", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: { itemId: "123" },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string };
    expect(data.message).toBe("Sync queued");
  });
});

describe("Estimate Status Webhook - Challenge Handshake", () => {
  test("responds to challenge with same token", async () => {
    const challengeToken = "estimate-challenge-123";
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ challenge: challengeToken }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { challenge: string };
    expect(data.challenge).toBe(challengeToken);
  });
});

describe("Estimate Status Webhook - Status Changes", () => {
  test("triggers sync on Bid Sent status", async () => {
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "10675999155",
          columnId: STATUS_COLUMN,
          value: { label: { text: "Bid Sent" } },
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string; status: string };
    expect(data.message).toBe("Estimate sync queued");
    expect(data.status).toBe("Bid Sent");
  });

  test("triggers sync on Add to Projects status", async () => {
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "123456",
          columnId: STATUS_COLUMN,
          value: { label: { text: "Add to Projects" } },
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string; status: string };
    expect(data.message).toBe("Estimate sync queued");
    expect(data.status).toBe("Add to Projects");
  });

  test("ignores non-submitted statuses", async () => {
    const nonSubmittedStatuses = ["Won", "Lost", "New", "Yet to Bid", "Pending Won"];

    for (const status of nonSubmittedStatuses) {
      const res = await fetch(`${baseUrl}/webhook/estimate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: {
            itemId: "123",
            columnId: STATUS_COLUMN,
            value: { label: { text: status } },
          },
        }),
      });

      const data = await res.json() as { message: string };
      expect(data.message).toContain("not a submitted status");
    }
  });

  test("ignores non-status column changes", async () => {
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "123",
          columnId: "text_column",
          value: { label: { text: "Bid Sent" } },
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string };
    expect(data.message).toBe("Not a status change");
  });

  test("handles pulseId instead of itemId", async () => {
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          pulseId: "999888777",
          columnId: STATUS_COLUMN,
          value: { label: { text: "Bid Sent" } },
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { itemId: string };
    expect(data.itemId).toBe("999888777");
  });

  test("returns 400 when item ID is missing", async () => {
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          columnId: STATUS_COLUMN,
          value: { label: { text: "Bid Sent" } },
        },
      }),
    });

    expect(res.status).toBe(400);
  });

  test("handles missing value in payload", async () => {
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "123",
          columnId: STATUS_COLUMN,
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string };
    expect(data.message).toContain("not a submitted status");
  });

  test("handles null status text", async () => {
    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "123",
          columnId: STATUS_COLUMN,
          value: { label: { text: null } },
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { message: string };
    expect(data.message).toContain("not a submitted status");
  });
});

describe("Webhook Payload Structure Validation", () => {
  test("handles empty event object", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: {} }),
    });

    expect(res.status).toBe(400);
  });

  test("handles missing event property", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
  });

  test("handles typical Monday.com webhook structure", async () => {
    // Real Monday.com webhook payload structure
    const payload = {
      event: {
        userId: 12345678,
        originalTriggerUuid: null,
        boardId: 7943937851,
        groupId: "new_group",
        pulseId: 10675999155,
        pulseName: "OREGANOS VERRADO",
        columnId: FILE_COLUMNS.PLANS,
        columnType: "file",
        columnTitle: "PLANS",
        value: {
          files: [{ assetId: 123456, name: "plans.pdf" }]
        },
        previousValue: null,
        changedAt: 1703001234.567,
        isTopGroup: false,
        triggerTime: "2024-12-19T12:00:34.567Z",
        subscriptionId: 987654321,
        triggerUuid: "abc-123-def-456"
      }
    };

    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { itemId: string };
    // pulseId is used when itemId is not present
    expect(data.itemId).toBe("10675999155");
  });

  test("handles estimate webhook with full structure", async () => {
    const payload = {
      event: {
        userId: 12345678,
        boardId: 7943937851,
        pulseId: 10675999155,
        pulseName: "Test Estimate",
        columnId: STATUS_COLUMN,
        columnType: "color",
        columnTitle: "Deal Stage",
        value: {
          label: {
            index: 5,
            text: "Bid Sent",
            style: { color: "#00c875", border: "#00b461", var_name: "green-shadow" }
          }
        },
        previousValue: {
          label: {
            index: 0,
            text: "New",
            style: { color: "#c4c4c4", border: "#b0b0b0", var_name: "grey-shadow" }
          }
        },
        changedAt: 1703001234.567,
        triggerTime: "2024-12-19T12:00:34.567Z"
      }
    };

    const res = await fetch(`${baseUrl}/webhook/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { status: string };
    expect(data.status).toBe("Bid Sent");
  });
});

describe("Edge Cases", () => {
  test("handles numeric item ID", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: { itemId: 10675999155, columnId: FILE_COLUMNS.PLANS },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { itemId: string };
    // Should work regardless of string or number
    expect(data.itemId).toBeTruthy();
  });

  test("prioritizes itemId over pulseId", async () => {
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: {
          itemId: "111",
          pulseId: "222",
          columnId: FILE_COLUMNS.PLANS,
        },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { itemId: string };
    expect(data.itemId).toBe("111");
  });

  test("handles very long item IDs", async () => {
    const longId = "1".repeat(20);
    const res = await fetch(`${baseUrl}/webhook/monday`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: { itemId: longId, columnId: FILE_COLUMNS.PLANS },
      }),
    });

    expect(res.status).toBe(200);
    const data = await res.json() as { itemId: string };
    expect(data.itemId).toBe(longId);
  });
});
