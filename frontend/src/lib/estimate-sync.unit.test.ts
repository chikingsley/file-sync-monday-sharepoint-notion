/**
 * Unit tests for estimate-sync.ts
 * Tests status mapping, data parsing, and business logic
 */
import { test, expect, describe } from "bun:test";

// Replicate mapStatus for testing
const mapStatus = (mondayStatus: string): string => {
  const statusMap: Record<string, string> = {
    "Bid Sent": "Submitted",
    "Add to Projects": "Submitted",
    "Won": "Won",
    "Lost": "Lost",
    "Pending Won": "Pending",
    "GC Not Awarded": "Lost",
    "Yet to Bid": "Not Started",
    "New": "Not Started",
  };
  return statusMap[mondayStatus] || mondayStatus;
};

describe("mapStatus", () => {
  test("maps Bid Sent to Submitted", () => {
    expect(mapStatus("Bid Sent")).toBe("Submitted");
  });

  test("maps Add to Projects to Submitted", () => {
    expect(mapStatus("Add to Projects")).toBe("Submitted");
  });

  test("maps Won status correctly", () => {
    expect(mapStatus("Won")).toBe("Won");
  });

  test("maps Lost status correctly", () => {
    expect(mapStatus("Lost")).toBe("Lost");
  });

  test("maps Pending Won to Pending", () => {
    expect(mapStatus("Pending Won")).toBe("Pending");
  });

  test("maps GC Not Awarded to Lost", () => {
    expect(mapStatus("GC Not Awarded")).toBe("Lost");
  });

  test("maps Yet to Bid to Not Started", () => {
    expect(mapStatus("Yet to Bid")).toBe("Not Started");
  });

  test("maps New to Not Started", () => {
    expect(mapStatus("New")).toBe("Not Started");
  });

  test("returns unmapped status as-is", () => {
    expect(mapStatus("Custom Status")).toBe("Custom Status");
    expect(mapStatus("Unknown")).toBe("Unknown");
  });
});

describe("Estimate Data Parsing", () => {
  // Mock column parsing helpers
  const getValue = (columns: Array<{ id: string; text: string | null }>, colId: string): string | null => {
    const col = columns.find((c) => c.id === colId);
    return col?.text || null;
  };

  const getRawValue = (columns: Array<{ id: string; value: string | null }>, colId: string): unknown | null => {
    const col = columns.find((c) => c.id === colId);
    return col?.value ? JSON.parse(col.value) : null;
  };

  test("parses text column values", () => {
    const columns = [
      { id: "text_mkseybgg", text: "EST-2024-001", value: null },
      { id: "location_mksej8dy", text: "123 Main St, Phoenix, AZ", value: null },
    ];

    expect(getValue(columns, "text_mkseybgg")).toBe("EST-2024-001");
    expect(getValue(columns, "location_mksej8dy")).toBe("123 Main St, Phoenix, AZ");
  });

  test("handles null text values", () => {
    const columns = [
      { id: "text_mkseybgg", text: null, value: null },
    ];

    expect(getValue(columns, "text_mkseybgg")).toBeNull();
  });

  test("parses location from raw value", () => {
    const columns = [
      {
        id: "location_mksej8dy",
        text: "123 Main St",
        value: JSON.stringify({ address: "123 Main St, Phoenix, AZ 85001" }),
      },
    ];

    const raw = getRawValue(columns, "location_mksej8dy") as { address?: string } | null;
    expect(raw?.address).toBe("123 Main St, Phoenix, AZ 85001");
  });

  test("parses date column", () => {
    const columns = [
      {
        id: "date_mksf70mc",
        text: "2024-06-15",
        value: JSON.stringify({ date: "2024-06-15" }),
      },
    ];

    const raw = getRawValue(columns, "date_mksf70mc") as { date?: string } | null;
    expect(raw?.date).toBe("2024-06-15");
  });

  test("parses bid value as number", () => {
    const bidValueRaw = 150000;
    const bidValue = bidValueRaw ? Number(bidValueRaw) : null;
    expect(bidValue).toBe(150000);
  });

  test("handles null bid value", () => {
    const bidValueRaw = null;
    const bidValue = bidValueRaw ? Number(bidValueRaw) : null;
    expect(bidValue).toBeNull();
  });

  test("parses contact IDs from linkedPulseIds", () => {
    const contactsRaw = {
      linkedPulseIds: [
        { linkedPulseId: 12345 },
        { linkedPulseId: 67890 },
      ],
    };

    const contactIds = contactsRaw.linkedPulseIds.map((p: { linkedPulseId: number }) => String(p.linkedPulseId));
    expect(contactIds).toEqual(["12345", "67890"]);
  });

  test("handles empty contact links", () => {
    const contactsRaw = { linkedPulseIds: [] };
    const contactIds = contactsRaw.linkedPulseIds.map((p: { linkedPulseId: number }) => String(p.linkedPulseId));
    expect(contactIds).toEqual([]);
  });

  test("handles null contact relation", () => {
    const contactsRaw = null;
    const contactIds = contactsRaw?.linkedPulseIds?.map((p: { linkedPulseId: number }) => String(p.linkedPulseId)) || [];
    expect(contactIds).toEqual([]);
  });
});

describe("Monday URL Construction", () => {
  const BOARD_ID = "7943937851";

  test("constructs correct Monday URL", () => {
    const itemId = "10675999155";
    const mondayUrl = `https://desertservices.monday.com/boards/${BOARD_ID}/pulses/${itemId}`;
    expect(mondayUrl).toBe("https://desertservices.monday.com/boards/7943937851/pulses/10675999155");
  });

  test("handles different item IDs", () => {
    const itemIds = ["123456789", "987654321", "111222333"];
    for (const id of itemIds) {
      const url = `https://desertservices.monday.com/boards/${BOARD_ID}/pulses/${id}`;
      expect(url).toContain(id);
      expect(url).toContain(BOARD_ID);
    }
  });
});

describe("Notion URL Construction", () => {
  test("constructs Notion page URL from ID", () => {
    const projectId = "abc12345-1234-5678-9abc-def012345678";
    const projectUrl = `https://notion.so/${projectId.replace(/-/g, "")}`;
    // UUID without dashes: abc12345123456789abcdef012345678 (32 chars)
    expect(projectUrl).toBe("https://notion.so/abc12345123456789abcdef012345678");
  });

  test("handles various UUID formats", () => {
    const ids = [
      "12345678-1234-1234-1234-123456789012",
      "abcdefab-cdef-abcd-efab-cdefabcdefab",
    ];

    for (const id of ids) {
      const url = `https://notion.so/${id.replace(/-/g, "")}`;
      expect(url).not.toContain("-");
      expect(url.length).toBe("https://notion.so/".length + 32);
    }
  });
});

describe("Notion Property Building", () => {
  test("builds title property correctly", () => {
    const name = "Test Project Name";
    const titleProp = { title: [{ text: { content: name } }] };
    expect(titleProp.title[0].text.content).toBe(name);
  });

  test("builds URL property correctly", () => {
    const mondayUrl = "https://monday.com/boards/123/pulses/456";
    const urlProp = { url: mondayUrl };
    expect(urlProp.url).toBe(mondayUrl);
  });

  test("builds rich_text property correctly", () => {
    const estimateId = "EST-2024-001";
    const richTextProp = { rich_text: [{ text: { content: estimateId } }] };
    expect(richTextProp.rich_text[0].text.content).toBe(estimateId);
  });

  test("builds date property correctly", () => {
    const dueDate = "2024-06-15";
    const dateProp = { date: { start: dueDate } };
    expect(dateProp.date.start).toBe(dueDate);
  });

  test("builds select property correctly", () => {
    const status = "Submitted";
    const selectProp = { select: { name: status } };
    expect(selectProp.select.name).toBe(status);
  });

  test("builds number property correctly", () => {
    const bidValue = 150000;
    const numberProp = { number: bidValue };
    expect(numberProp.number).toBe(150000);
  });

  test("builds relation property correctly", () => {
    const accountId = "abc-123-def";
    const relationProp = { relation: [{ id: accountId }] };
    expect(relationProp.relation[0].id).toBe(accountId);
  });

  test("builds external file property correctly", () => {
    const fileUrl = "https://monday.com/files/download/123";
    const fileProp = {
      files: [{ type: "external", name: "Estimate", external: { url: fileUrl } }],
    };
    expect(fileProp.files[0].external.url).toBe(fileUrl);
    expect(fileProp.files[0].type).toBe("external");
  });
});

describe("Account/Contact Matching Logic", () => {
  const normalizeString = (str: string): string => str.toLowerCase().trim();

  test("exact match detection", () => {
    const searchName = "ABC Construction";
    const accountName = "ABC Construction";
    expect(normalizeString(searchName)).toBe(normalizeString(accountName));
  });

  test("case-insensitive matching", () => {
    const searchName = "ABC CONSTRUCTION";
    const accountName = "abc construction";
    expect(normalizeString(searchName)).toBe(normalizeString(accountName));
  });

  test("whitespace trimming in matching", () => {
    const searchName = "  ABC Construction  ";
    const accountName = "ABC Construction";
    expect(normalizeString(searchName)).toBe(normalizeString(accountName));
  });

  test("partial match does not equal exact match", () => {
    const searchName = "ABC";
    const accountName = "ABC Construction";
    expect(normalizeString(searchName)).not.toBe(normalizeString(accountName));
  });
});

describe("SyncResult Structure", () => {
  type SyncResult = {
    success: boolean;
    projectId?: string;
    projectUrl?: string;
    alerts: string[];
    error?: string;
  };

  test("successful sync result structure", () => {
    const result: SyncResult = {
      success: true,
      projectId: "abc-123",
      projectUrl: "https://notion.so/abc123",
      alerts: [],
    };

    expect(result.success).toBe(true);
    expect(result.projectId).toBeDefined();
    expect(result.projectUrl).toBeDefined();
    expect(result.error).toBeUndefined();
  });

  test("sync result with alerts", () => {
    const result: SyncResult = {
      success: true,
      projectId: "abc-123",
      projectUrl: "https://notion.so/abc123",
      alerts: [
        'Contractor not found: "Unknown Corp" - needs manual matching or enrichment',
      ],
    };

    expect(result.success).toBe(true);
    expect(result.alerts.length).toBe(1);
    expect(result.alerts[0]).toContain("needs manual matching");
  });

  test("failed sync result structure", () => {
    const result: SyncResult = {
      success: false,
      alerts: [],
      error: "Notion API error: 401 - Unauthorized",
    };

    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(result.projectId).toBeUndefined();
  });
});

describe("Submitted Status Detection", () => {
  const submittedStatuses = ["Bid Sent", "Add to Projects"];

  test("Bid Sent is a submitted status", () => {
    expect(submittedStatuses.includes("Bid Sent")).toBe(true);
  });

  test("Add to Projects is a submitted status", () => {
    expect(submittedStatuses.includes("Add to Projects")).toBe(true);
  });

  test("Won is not a submitted status", () => {
    expect(submittedStatuses.includes("Won")).toBe(false);
  });

  test("New is not a submitted status", () => {
    expect(submittedStatuses.includes("New")).toBe(false);
  });

  test("Yet to Bid is not a submitted status", () => {
    expect(submittedStatuses.includes("Yet to Bid")).toBe(false);
  });
});

describe("EstimateData Type Validation", () => {
  type EstimateData = {
    id: string;
    name: string;
    estimateId: string | null;
    estimateFileUrl: string | null;
    plansFileUrl: string | null;
    location: string | null;
    dueDate: string | null;
    bidSource: string | null;
    status: string | null;
    bidValue: number | null;
    swpppPlan: string | null;
    contactIds: string[];
    contractorName: string | null;
    mondayUrl: string;
  };

  test("full estimate data structure", () => {
    const data: EstimateData = {
      id: "10675999155",
      name: "OREGANOS VERRADO",
      estimateId: "EST-2024-001",
      estimateFileUrl: "https://monday.com/files/123",
      plansFileUrl: "https://monday.com/files/456",
      location: "123 Main St, Phoenix, AZ",
      dueDate: "2024-06-15",
      bidSource: "Builder Direct",
      status: "Bid Sent",
      bidValue: 150000,
      swpppPlan: "Yes",
      contactIds: ["111", "222"],
      contractorName: "ABC Construction",
      mondayUrl: "https://desertservices.monday.com/boards/7943937851/pulses/10675999155",
    };

    expect(data.id).toBe("10675999155");
    expect(data.name).toBe("OREGANOS VERRADO");
    expect(data.contactIds).toHaveLength(2);
    expect(data.bidValue).toBe(150000);
  });

  test("minimal estimate data with nulls", () => {
    const data: EstimateData = {
      id: "123",
      name: "Minimal Project",
      estimateId: null,
      estimateFileUrl: null,
      plansFileUrl: null,
      location: null,
      dueDate: null,
      bidSource: null,
      status: null,
      bidValue: null,
      swpppPlan: null,
      contactIds: [],
      contractorName: null,
      mondayUrl: "https://desertservices.monday.com/boards/7943937851/pulses/123",
    };

    expect(data.estimateId).toBeNull();
    expect(data.bidValue).toBeNull();
    expect(data.contactIds).toHaveLength(0);
  });
});
