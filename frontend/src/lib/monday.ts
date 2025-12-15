/**
 * Monday.com API client for Estimates board
 */

const MONDAY_API_KEY = process.env.MONDAY_API_KEY!;
const ESTIMATES_BOARD_ID = process.env.MONDAY_ESTIMATES_BOARD_ID || "7943937851";

export const FILE_COLUMNS = {
  PLANS: "file_mkseqmab",
  ESTIMATE: "file_mksebs2e",
  NOI: "file_mkxskqtt",
  CONTRACTS: "file_mkxs157q",
} as const;

export const SHAREPOINT_URL_COLUMN = "link_mky1n6pa";

export type MondayFile = {
  assetId: string;
  name: string;
  url: string;
  publicUrl: string;
  columnId: string;
  columnName: string;
};

export type MondayItem = {
  id: string;
  name: string;
  groupId: string;
  groupTitle: string;
  files: MondayFile[];
};

async function mondayQuery(query: string): Promise<unknown> {
  const response = await fetch("https://api.monday.com/v2", {
    method: "POST",
    headers: {
      Authorization: MONDAY_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query }),
  });
  return response.json();
}

export async function getItemWithFiles(itemId: string): Promise<MondayItem | null> {
  const fileColumnIds = Object.values(FILE_COLUMNS);

  const data = (await mondayQuery(`
    query {
      items(ids: [${itemId}]) {
        id
        name
        group { id title }
        assets { id name url public_url }
        column_values(ids: [${fileColumnIds.map((c) => `"${c}"`).join(",")}]) {
          id text value
        }
      }
    }
  `)) as {
    data?: {
      items?: Array<{
        id: string;
        name: string;
        group: { id: string; title: string };
        assets?: Array<{ id: string; name: string; url: string; public_url: string }>;
        column_values?: Array<{ id: string; text: string; value: string }>;
      }>;
    };
  };

  const item = data.data?.items?.[0];
  if (!item) return null;

  const columnNames: Record<string, string> = {
    [FILE_COLUMNS.PLANS]: "Plans",
    [FILE_COLUMNS.ESTIMATE]: "Estimate",
    [FILE_COLUMNS.NOI]: "NOI",
    [FILE_COLUMNS.CONTRACTS]: "Contracts",
  };

  const files: MondayFile[] = [];
  for (const col of item.column_values || []) {
    if (!col.value || col.value === "null") continue;
    try {
      const parsed = JSON.parse(col.value);
      if (parsed.files && Array.isArray(parsed.files)) {
        for (const f of parsed.files) {
          const assetId = String(f.assetId);
          const asset = item.assets?.find((a) => a.id === assetId);
          if (asset) {
            files.push({
              assetId,
              name: f.name || asset.name || "file",
              url: asset.url,
              publicUrl: asset.public_url,
              columnId: col.id,
              columnName: columnNames[col.id] || col.id,
            });
          }
        }
      }
    } catch { /* ignore */ }
  }

  return { id: item.id, name: item.name, groupId: item.group.id, groupTitle: item.group.title, files };
}

export async function getAllItemsWithFiles(): Promise<MondayItem[]> {
  const fileColumnIds = Object.values(FILE_COLUMNS);

  const data = (await mondayQuery(`
    query {
      boards(ids: ${ESTIMATES_BOARD_ID}) {
        items_page(limit: 500) {
          items {
            id name
            group { id title }
            assets { id name url public_url }
            column_values(ids: [${fileColumnIds.map((c) => `"${c}"`).join(",")}]) {
              id text value
            }
          }
        }
      }
    }
  `)) as {
    data?: {
      boards?: Array<{
        items_page?: {
          items?: Array<{
            id: string;
            name: string;
            group: { id: string; title: string };
            assets?: Array<{ id: string; name: string; url: string; public_url: string }>;
            column_values?: Array<{ id: string; text: string; value: string }>;
          }>;
        };
      }>;
    };
  };

  const items = data.data?.boards?.[0]?.items_page?.items || [];
  const columnNames: Record<string, string> = {
    [FILE_COLUMNS.PLANS]: "Plans",
    [FILE_COLUMNS.ESTIMATE]: "Estimate",
    [FILE_COLUMNS.NOI]: "NOI",
    [FILE_COLUMNS.CONTRACTS]: "Contracts",
  };

  const results: MondayItem[] = [];
  for (const item of items) {
    const files: MondayFile[] = [];
    for (const col of item.column_values || []) {
      if (!col.value || col.value === "null") continue;
      try {
        const parsed = JSON.parse(col.value);
        if (parsed.files && Array.isArray(parsed.files)) {
          for (const f of parsed.files) {
            const assetId = String(f.assetId);
            const asset = item.assets?.find((a) => a.id === assetId);
            if (asset) {
              files.push({
                assetId,
                name: f.name || asset.name || "file",
                url: asset.url,
                publicUrl: asset.public_url,
                columnId: col.id,
                columnName: columnNames[col.id] || col.id,
              });
            }
          }
        }
      } catch { /* ignore */ }
    }
    if (files.length > 0) {
      results.push({ id: item.id, name: item.name, groupId: item.group.id, groupTitle: item.group.title, files });
    }
  }
  return results;
}

export async function updateSharePointUrl(itemId: string, url: string): Promise<void> {
  await mondayQuery(`
    mutation {
      change_column_value(
        board_id: ${ESTIMATES_BOARD_ID},
        item_id: ${itemId},
        column_id: "${SHAREPOINT_URL_COLUMN}",
        value: "{\\"url\\": \\"${url}\\", \\"text\\": \\"SharePoint\\"}"
      ) { id }
    }
  `);
}

export async function downloadFile(publicUrl: string): Promise<Buffer> {
  const response = await fetch(publicUrl);
  if (!response.ok) throw new Error(`Failed to download: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
