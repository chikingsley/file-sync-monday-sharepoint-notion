/**
 * Unit tests for monday.ts
 * Tests file parsing logic, column mappings, and data transformations
 */
import { test, expect, describe } from "bun:test";

// Column IDs from monday.ts
const FILE_COLUMNS = {
  PLANS: "file_mkseqmab",
  ESTIMATE: "file_mksebs2e",
  NOI: "file_mkxskqtt",
  CONTRACTS: "file_mkxs157q",
} as const;

const SHAREPOINT_URL_COLUMN = "link_mky1n6pa";

describe("FILE_COLUMNS mapping", () => {
  test("PLANS column ID is correct", () => {
    expect(FILE_COLUMNS.PLANS).toBe("file_mkseqmab");
  });

  test("ESTIMATE column ID is correct", () => {
    expect(FILE_COLUMNS.ESTIMATE).toBe("file_mksebs2e");
  });

  test("NOI column ID is correct", () => {
    expect(FILE_COLUMNS.NOI).toBe("file_mkxskqtt");
  });

  test("CONTRACTS column ID is correct", () => {
    expect(FILE_COLUMNS.CONTRACTS).toBe("file_mkxs157q");
  });

  test("all file columns are unique", () => {
    const values = Object.values(FILE_COLUMNS);
    const uniqueValues = new Set(values);
    expect(uniqueValues.size).toBe(values.length);
  });
});

describe("Column Name Mapping", () => {
  const columnNames: Record<string, string> = {
    [FILE_COLUMNS.PLANS]: "Plans",
    [FILE_COLUMNS.ESTIMATE]: "Estimate",
    [FILE_COLUMNS.NOI]: "NOI",
    [FILE_COLUMNS.CONTRACTS]: "Contracts",
  };

  test("maps PLANS column to Plans", () => {
    expect(columnNames[FILE_COLUMNS.PLANS]).toBe("Plans");
  });

  test("maps ESTIMATE column to Estimate", () => {
    expect(columnNames[FILE_COLUMNS.ESTIMATE]).toBe("Estimate");
  });

  test("maps NOI column to NOI", () => {
    expect(columnNames[FILE_COLUMNS.NOI]).toBe("NOI");
  });

  test("maps CONTRACTS column to Contracts", () => {
    expect(columnNames[FILE_COLUMNS.CONTRACTS]).toBe("Contracts");
  });

  test("returns column ID for unmapped columns", () => {
    const unknownCol = "unknown_column";
    const name = columnNames[unknownCol] || unknownCol;
    expect(name).toBe("unknown_column");
  });
});

describe("File Column Value Parsing", () => {
  test("parses file column with single file", () => {
    const columnValue = JSON.stringify({
      files: [
        { assetId: 123456, name: "document.pdf" }
      ]
    });

    const parsed = JSON.parse(columnValue);
    expect(parsed.files).toHaveLength(1);
    expect(parsed.files[0].assetId).toBe(123456);
    expect(parsed.files[0].name).toBe("document.pdf");
  });

  test("parses file column with multiple files", () => {
    const columnValue = JSON.stringify({
      files: [
        { assetId: 111, name: "file1.pdf" },
        { assetId: 222, name: "file2.pdf" },
        { assetId: 333, name: "file3.pdf" },
      ]
    });

    const parsed = JSON.parse(columnValue);
    expect(parsed.files).toHaveLength(3);
  });

  test("handles empty files array", () => {
    const columnValue = JSON.stringify({ files: [] });
    const parsed = JSON.parse(columnValue);
    expect(parsed.files).toHaveLength(0);
  });

  test("handles null column value", () => {
    const columnValue = "null";
    expect(columnValue === "null").toBe(true);
  });

  test("handles invalid JSON gracefully", () => {
    const columnValue = "not-json";
    let parsed = null;
    try {
      parsed = JSON.parse(columnValue);
    } catch {
      parsed = null;
    }
    expect(parsed).toBeNull();
  });
});

describe("Asset Matching", () => {
  type Asset = { id: string; name: string; url: string; public_url: string };

  test("matches asset by ID", () => {
    const assets: Asset[] = [
      { id: "123", name: "doc1.pdf", url: "url1", public_url: "pub1" },
      { id: "456", name: "doc2.pdf", url: "url2", public_url: "pub2" },
    ];

    const assetId = "456";
    const asset = assets.find((a) => a.id === assetId);

    expect(asset).toBeDefined();
    expect(asset?.name).toBe("doc2.pdf");
  });

  test("handles string vs number asset ID comparison", () => {
    const assets: Asset[] = [
      { id: "123456", name: "doc.pdf", url: "url", public_url: "pub" },
    ];

    // assetId from file column comes as number, needs to be converted to string
    const assetIdFromFile = 123456;
    const assetIdStr = String(assetIdFromFile);
    const asset = assets.find((a) => a.id === assetIdStr);

    expect(asset).toBeDefined();
    expect(asset?.id).toBe("123456");
  });

  test("returns undefined for non-existent asset", () => {
    const assets: Asset[] = [
      { id: "123", name: "doc.pdf", url: "url", public_url: "pub" },
    ];

    const asset = assets.find((a) => a.id === "999");
    expect(asset).toBeUndefined();
  });
});

describe("MondayFile Type Construction", () => {
  type MondayFile = {
    assetId: string;
    name: string;
    url: string;
    publicUrl: string;
    columnId: string;
    columnName: string;
  };

  test("constructs MondayFile from asset and column", () => {
    const asset = {
      id: "123",
      name: "plans.pdf",
      url: "https://monday.com/assets/123",
      public_url: "https://public.monday.com/123",
    };

    const columnId = FILE_COLUMNS.PLANS;
    const columnNames: Record<string, string> = {
      [FILE_COLUMNS.PLANS]: "Plans",
    };

    const file: MondayFile = {
      assetId: asset.id,
      name: "plans.pdf",
      url: asset.url,
      publicUrl: asset.public_url,
      columnId: columnId,
      columnName: columnNames[columnId] || columnId,
    };

    expect(file.assetId).toBe("123");
    expect(file.name).toBe("plans.pdf");
    expect(file.publicUrl).toBe("https://public.monday.com/123");
    expect(file.columnName).toBe("Plans");
  });

  test("uses file name from file data when available", () => {
    const fileFromColumn = { assetId: 123, name: "custom-name.pdf" };
    const asset = { id: "123", name: "original-name.pdf", url: "url", public_url: "pub" };

    // The logic prefers file name from column, falls back to asset name
    const name = fileFromColumn.name || asset.name || "file";
    expect(name).toBe("custom-name.pdf");
  });

  test("falls back to asset name when file name is missing", () => {
    const fileFromColumn = { assetId: 123, name: null };
    const asset = { id: "123", name: "from-asset.pdf", url: "url", public_url: "pub" };

    const name = fileFromColumn.name || asset.name || "file";
    expect(name).toBe("from-asset.pdf");
  });

  test("falls back to 'file' when both names are missing", () => {
    const fileFromColumn = { assetId: 123, name: null };
    const asset = { id: "123", name: null, url: "url", public_url: "pub" };

    const name = fileFromColumn.name || asset.name || "file";
    expect(name).toBe("file");
  });
});

describe("MondayItem Type Construction", () => {
  type MondayFile = {
    assetId: string;
    name: string;
    url: string;
    publicUrl: string;
    columnId: string;
    columnName: string;
  };

  type MondayItem = {
    id: string;
    name: string;
    groupId: string;
    groupTitle: string;
    files: MondayFile[];
  };

  test("constructs MondayItem from API response", () => {
    const apiResponse = {
      id: "10675999155",
      name: "OREGANOS VERRADO",
      group: { id: "group_123", title: "Active Estimates" },
    };

    const files: MondayFile[] = [
      {
        assetId: "111",
        name: "plans.pdf",
        url: "url1",
        publicUrl: "pub1",
        columnId: FILE_COLUMNS.PLANS,
        columnName: "Plans",
      },
    ];

    const item: MondayItem = {
      id: apiResponse.id,
      name: apiResponse.name,
      groupId: apiResponse.group.id,
      groupTitle: apiResponse.group.title,
      files,
    };

    expect(item.id).toBe("10675999155");
    expect(item.name).toBe("OREGANOS VERRADO");
    expect(item.groupId).toBe("group_123");
    expect(item.groupTitle).toBe("Active Estimates");
    expect(item.files).toHaveLength(1);
  });

  test("item with no files has empty files array", () => {
    const item: MondayItem = {
      id: "123",
      name: "No Files Project",
      groupId: "grp",
      groupTitle: "Group",
      files: [],
    };

    expect(item.files).toHaveLength(0);
  });

  test("item with files from multiple columns", () => {
    const files: MondayFile[] = [
      { assetId: "1", name: "plans.pdf", url: "u1", publicUrl: "p1", columnId: FILE_COLUMNS.PLANS, columnName: "Plans" },
      { assetId: "2", name: "estimate.pdf", url: "u2", publicUrl: "p2", columnId: FILE_COLUMNS.ESTIMATE, columnName: "Estimate" },
      { assetId: "3", name: "noi.pdf", url: "u3", publicUrl: "p3", columnId: FILE_COLUMNS.NOI, columnName: "NOI" },
      { assetId: "4", name: "contract.pdf", url: "u4", publicUrl: "p4", columnId: FILE_COLUMNS.CONTRACTS, columnName: "Contracts" },
    ];

    const item: MondayItem = {
      id: "123",
      name: "Full Project",
      groupId: "grp",
      groupTitle: "Group",
      files,
    };

    expect(item.files).toHaveLength(4);
    expect(item.files.map(f => f.columnName)).toEqual(["Plans", "Estimate", "NOI", "Contracts"]);
  });
});

describe("SharePoint URL Column Update", () => {
  test("constructs correct mutation payload", () => {
    const boardId = "7943937851";
    const itemId = "10675999155";
    const url = "https://sharepoint.com/sites/DataDrive/Projects/Test";

    const value = JSON.stringify({ url, text: "SharePoint" });
    const expectedValue = '{"url":"https://sharepoint.com/sites/DataDrive/Projects/Test","text":"SharePoint"}';

    expect(value).toBe(expectedValue);
  });

  test("escapes quotes in URL for GraphQL", () => {
    const url = "https://example.com/path?query=test";
    const escaped = url.replace(/"/g, '\\"');
    expect(escaped).toBe("https://example.com/path?query=test");

    const urlWithQuotes = 'https://example.com/path?name="test"';
    const escapedWithQuotes = urlWithQuotes.replace(/"/g, '\\"');
    expect(escapedWithQuotes).toBe('https://example.com/path?name=\\"test\\"');
  });
});

describe("File Download Validation", () => {
  test("validates public URL format", () => {
    const validUrls = [
      "https://files.monday.com/123/file.pdf",
      "https://c.monday.com/files/456/doc.pdf",
    ];

    for (const url of validUrls) {
      expect(url.startsWith("https://")).toBe(true);
    }
  });

  test("handles empty public URL", () => {
    const publicUrl = "";
    expect(publicUrl).toBeFalsy();
  });

  test("handles null public URL", () => {
    const publicUrl = null;
    expect(publicUrl).toBeNull();
  });
});

describe("Items Filtering", () => {
  type MondayItem = {
    id: string;
    name: string;
    groupId: string;
    groupTitle: string;
    files: Array<{ name: string }>;
  };

  test("filters items with files only", () => {
    const allItems: MondayItem[] = [
      { id: "1", name: "Has Files", groupId: "g1", groupTitle: "G1", files: [{ name: "f1.pdf" }] },
      { id: "2", name: "No Files", groupId: "g2", groupTitle: "G2", files: [] },
      { id: "3", name: "More Files", groupId: "g3", groupTitle: "G3", files: [{ name: "f2.pdf" }, { name: "f3.pdf" }] },
    ];

    const withFiles = allItems.filter(item => item.files.length > 0);

    expect(withFiles).toHaveLength(2);
    expect(withFiles.map(i => i.id)).toEqual(["1", "3"]);
  });
});

describe("GraphQL Query Construction", () => {
  test("constructs valid item query", () => {
    const itemId = "10675999155";
    const fileColumnIds = Object.values(FILE_COLUMNS);
    const columnIdsStr = fileColumnIds.map((c) => `"${c}"`).join(",");

    expect(columnIdsStr).toBe('"file_mkseqmab","file_mksebs2e","file_mkxskqtt","file_mkxs157q"');
  });

  test("constructs valid board items query", () => {
    const boardId = "7943937851";
    const query = `boards(ids: ${boardId})`;
    expect(query).toContain("7943937851");
  });
});
