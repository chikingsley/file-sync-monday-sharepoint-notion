/**
 * Estimate to Notion Project Sync
 * When estimate moves to "Submitted", create/update Project in Notion
 */

const MONDAY_API_KEY = process.env.MONDAY_API_KEY!;
const NOTION_API_KEY = process.env.NOTION_API_KEY!;
const BOARD_ID = process.env.MONDAY_ESTIMATES_BOARD_ID || "7943937851";
const PROJECTS_DB_ID = process.env.NOTION_PROJECTS_DB_ID!;
const ACCOUNTS_DB_ID = process.env.NOTION_ACCOUNTS_DB_ID || "2a7c1835-5bb2-804a-98ad-fcb53dbe8a7d";
const CONTACTS_DB_ID = process.env.NOTION_CONTACTS_DB_ID || "2a7c1835-5bb2-8034-a07c-d34bc174072d";

// Monday column IDs
const COLUMNS = {
  ESTIMATE_ID: "text_mkseybgg",
  ESTIMATE_FILE: "file_mksebs2e",
  PLANS: "file_mkseqmab",
  LOCATION: "location_mksej8dy",
  DUE_DATE: "date_mksf70mc",
  BID_SOURCE: "color_mksetd6e",
  STATUS: "deal_stage",
  BID_VALUE: "deal_value",
  SWPPP_PLAN: "color_mktmdrgk",
  CONTACTS: "deal_contact",
  CONTRACTOR: "deal_account",
};

export type EstimateData = {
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

export type SyncResult = {
  success: boolean;
  projectId?: string;
  projectUrl?: string;
  alerts: string[];
  error?: string;
};

// ============ MONDAY FUNCTIONS ============

export async function getEstimateData(itemId: string): Promise<EstimateData | null> {
  const columnIds = Object.values(COLUMNS);
  
  const res = await fetch("https://api.monday.com/v2", {
    method: "POST",
    headers: { Authorization: MONDAY_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `query {
        items(ids: [${itemId}]) {
          id
          name
          assets { id name public_url }
          column_values(ids: [${columnIds.map(c => `"${c}"`).join(",")}]) {
            id
            text
            value
          }
        }
      }`,
    }),
  });

  const data = await res.json() as any;
  const item = data.data?.items?.[0];
  if (!item) return null;

  const getValue = (colId: string) => {
    const col = item.column_values?.find((c: any) => c.id === colId);
    return col?.text || null;
  };

  const getRawValue = (colId: string) => {
    const col = item.column_values?.find((c: any) => c.id === colId);
    return col?.value ? JSON.parse(col.value) : null;
  };

  const getFileUrl = (colId: string) => {
    const raw = getRawValue(colId);
    if (!raw?.files?.length) return null;
    const assetId = String(raw.files[0].assetId);
    const asset = item.assets?.find((a: any) => a.id === assetId);
    return asset?.public_url || null;
  };

  // Parse location
  const locationRaw = getRawValue(COLUMNS.LOCATION);
  const location = locationRaw?.address || getValue(COLUMNS.LOCATION);

  // Parse bid value
  const bidValueRaw = getRawValue(COLUMNS.BID_VALUE);
  const bidValue = bidValueRaw ? Number(bidValueRaw) : null;

  // Parse date
  const dateRaw = getRawValue(COLUMNS.DUE_DATE);
  const dueDate = dateRaw?.date || null;

  // Parse contacts (relation) - get linked item IDs
  const contactsRaw = getRawValue(COLUMNS.CONTACTS);
  const contactIds = contactsRaw?.linkedPulseIds?.map((p: any) => String(p.linkedPulseId)) || [];

  return {
    id: item.id,
    name: item.name,
    estimateId: getValue(COLUMNS.ESTIMATE_ID),
    estimateFileUrl: getFileUrl(COLUMNS.ESTIMATE_FILE),
    plansFileUrl: getFileUrl(COLUMNS.PLANS),
    location,
    dueDate,
    bidSource: getValue(COLUMNS.BID_SOURCE),
    status: getValue(COLUMNS.STATUS),
    bidValue,
    swpppPlan: getValue(COLUMNS.SWPPP_PLAN),
    contactIds,
    contractorName: getValue(COLUMNS.CONTRACTOR),
    mondayUrl: `https://desertservices.monday.com/boards/${BOARD_ID}/pulses/${item.id}`,
  };
}

// ============ NOTION FUNCTIONS ============

async function notionRequest(endpoint: string, method: string, body?: object) {
  const res = await fetch(`https://api.notion.com/v1${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${NOTION_API_KEY}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Notion error: ${res.status} - ${err}`);
  }
  return res.json();
}

async function findProjectByMondayUrl(mondayUrl: string): Promise<string | null> {
  const data = await notionRequest(`/databases/${PROJECTS_DB_ID}/query`, "POST", {
    filter: { property: "Monday URL", url: { equals: mondayUrl } },
    page_size: 1,
  }) as { results: Array<{ id: string }> };
  return data.results[0]?.id || null;
}

async function findProjectByName(name: string): Promise<string | null> {
  const data = await notionRequest(`/databases/${PROJECTS_DB_ID}/query`, "POST", {
    filter: { property: "Project Name", title: { contains: name } },
    page_size: 1,
  }) as { results: Array<{ id: string }> };
  return data.results[0]?.id || null;
}

async function findAccountByName(name: string): Promise<{ id: string; name: string } | null> {
  const data = await notionRequest(`/databases/${ACCOUNTS_DB_ID}/query`, "POST", {
    filter: { property: "Name", title: { contains: name } },
    page_size: 5,
  }) as { results: Array<{ id: string; properties: any }> };

  if (data.results.length === 0) return null;

  // Find best match
  const normalized = name.toLowerCase().trim();
  for (const result of data.results) {
    const accountName = result.properties.Name?.title?.[0]?.plain_text || "";
    if (accountName.toLowerCase().trim() === normalized) {
      return { id: result.id, name: accountName };
    }
  }
  // Return first result if no exact match
  const first = data.results[0];
  return { id: first.id, name: first.properties.Name?.title?.[0]?.plain_text || "" };
}

async function findContactByName(name: string): Promise<{ id: string; name: string } | null> {
  const data = await notionRequest(`/databases/${CONTACTS_DB_ID}/query`, "POST", {
    filter: { property: "Name", title: { contains: name } },
    page_size: 5,
  }) as { results: Array<{ id: string; properties: any }> };

  if (data.results.length === 0) return null;

  const normalized = name.toLowerCase().trim();
  for (const result of data.results) {
    const contactName = result.properties.Name?.title?.[0]?.plain_text || "";
    if (contactName.toLowerCase().trim() === normalized) {
      return { id: result.id, name: contactName };
    }
  }
  const first = data.results[0];
  return { id: first.id, name: first.properties.Name?.title?.[0]?.plain_text || "" };
}

// ============ MAIN SYNC FUNCTION ============

export async function syncEstimateToNotion(itemId: string): Promise<SyncResult> {
  const alerts: string[] = [];

  try {
    // 1. Get estimate data from Monday
    console.log(`[EstimateSync] Getting estimate ${itemId} from Monday...`);
    const estimate = await getEstimateData(itemId);
    if (!estimate) {
      return { success: false, alerts, error: "Estimate not found in Monday" };
    }

    console.log(`[EstimateSync] Processing: ${estimate.name}`);

    // 2. Check if project already exists
    let projectId = await findProjectByMondayUrl(estimate.mondayUrl);
    const isUpdate = !!projectId;

    if (!projectId) {
      projectId = await findProjectByName(estimate.name);
    }

    // 3. Match contractor (Account)
    let accountId: string | null = null;
    if (estimate.contractorName) {
      const account = await findAccountByName(estimate.contractorName);
      if (account) {
        accountId = account.id;
        console.log(`[EstimateSync] Matched contractor: ${account.name}`);
      } else {
        alerts.push(`Contractor not found: "${estimate.contractorName}" - needs manual matching or enrichment`);
      }
    }

    // 4. Build Notion properties
    const properties: Record<string, any> = {
      "Project Name": { title: [{ text: { content: estimate.name } }] },
      "Monday URL": { url: estimate.mondayUrl },
    };

    if (estimate.estimateId) {
      properties["Estimate #"] = { rich_text: [{ text: { content: estimate.estimateId } }] };
    }
    if (estimate.location) {
      properties["Location (From Monday)"] = { rich_text: [{ text: { content: estimate.location } }] };
    }
    if (estimate.dueDate) {
      properties["Due Date"] = { date: { start: estimate.dueDate } };
    }
    if (estimate.bidSource) {
      properties["Bid Source"] = { select: { name: estimate.bidSource } };
    }
    if (estimate.status) {
      properties["Status"] = { select: { name: mapStatus(estimate.status) } };
    }
    if (estimate.bidValue !== null) {
      properties["Bid Value"] = { number: estimate.bidValue };
    }
    if (estimate.swpppPlan) {
      properties["SWPPP Plan Requested"] = { select: { name: estimate.swpppPlan } };
    }
    if (accountId) {
      properties["Account"] = { relation: [{ id: accountId }] };
    }

    // 5. Handle files (Notion requires external URLs)
    if (estimate.estimateFileUrl) {
      properties["Estimate PDF"] = {
        files: [{ type: "external", name: "Estimate", external: { url: estimate.estimateFileUrl } }],
      };
    }
    if (estimate.plansFileUrl) {
      properties["Site Drawings/Plans"] = {
        files: [{ type: "external", name: "Plans", external: { url: estimate.plansFileUrl } }],
      };
    }

    // 6. Create or update project
    if (projectId) {
      console.log(`[EstimateSync] Updating existing project: ${projectId}`);
      await notionRequest(`/pages/${projectId}`, "PATCH", { properties });
    } else {
      console.log(`[EstimateSync] Creating new project...`);
      const result = await notionRequest("/pages", "POST", {
        parent: { database_id: PROJECTS_DB_ID },
        properties,
      }) as { id: string };
      projectId = result.id;
    }

    const projectUrl = `https://notion.so/${projectId.replace(/-/g, "")}`;
    console.log(`[EstimateSync] ${isUpdate ? "Updated" : "Created"}: ${projectUrl}`);

    return {
      success: true,
      projectId,
      projectUrl,
      alerts,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error(`[EstimateSync] Error:`, error);
    return { success: false, alerts, error };
  }
}

// Map Monday status to Notion status options
function mapStatus(mondayStatus: string): string {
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
}

// ============ BATCH SYNC ============

export async function syncSubmittedEstimates(): Promise<{ synced: number; results: SyncResult[] }> {
  // Get all estimates with status "Bid Sent" or "Add to Projects"
  const res = await fetch("https://api.monday.com/v2", {
    method: "POST",
    headers: { Authorization: MONDAY_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: `query {
        boards(ids: ${BOARD_ID}) {
          items_page(limit: 100) {
            items {
              id
              column_values(ids: ["${COLUMNS.STATUS}"]) {
                text
              }
            }
          }
        }
      }`,
    }),
  });

  const data = await res.json() as any;
  const items = data.data?.boards?.[0]?.items_page?.items || [];

  const submittedStatuses = ["Bid Sent", "Add to Projects"];
  const toSync = items.filter((item: any) => {
    const status = item.column_values?.[0]?.text;
    return submittedStatuses.includes(status);
  });

  console.log(`[EstimateSync] Found ${toSync.length} submitted estimates to sync`);

  const results: SyncResult[] = [];
  for (const item of toSync) {
    const result = await syncEstimateToNotion(item.id);
    results.push(result);
  }

  return { synced: toSync.length, results };
}
