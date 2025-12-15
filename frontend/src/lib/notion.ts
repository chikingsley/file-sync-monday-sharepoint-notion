/**
 * Notion API client for Projects database
 */

const NOTION_API_KEY = process.env.NOTION_API_KEY!;
const PROJECTS_DB_ID = process.env.NOTION_PROJECTS_DB_ID || "969ba4ee-db9f-4505-a7c6-40519e82acce";

const HEADERS = {
  Authorization: `Bearer ${NOTION_API_KEY}`,
  "Notion-Version": "2022-06-28",
  "Content-Type": "application/json",
};

export type NotionProject = {
  id: string;
  name: string;
  mondayLink?: string;
  sharepointUrl?: string;
};

async function notionRequest(endpoint: string, method: string, body?: object) {
  const response = await fetch(`https://api.notion.com/v1${endpoint}`, {
    method,
    headers: HEADERS,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Notion API error: ${response.status} - ${error}`);
  }
  return response.json();
}

export async function findProjectByName(name: string): Promise<NotionProject | null> {
  const data = await notionRequest(`/databases/${PROJECTS_DB_ID}/query`, "POST", {
    filter: { property: "Project Name", title: { contains: name } },
    page_size: 5,
  }) as { results: Array<{ id: string; properties: Record<string, unknown> }> };

  if (data.results.length === 0) return null;
  return parseProject(data.results[0]);
}

export async function findProjectByMondayLink(mondayUrl: string): Promise<NotionProject | null> {
  const data = await notionRequest(`/databases/${PROJECTS_DB_ID}/query`, "POST", {
    filter: { property: "Monday URL", url: { equals: mondayUrl } },
    page_size: 1,
  }) as { results: Array<{ id: string; properties: Record<string, unknown> }> };

  if (data.results.length === 0) return null;
  return parseProject(data.results[0]);
}

export async function createProject(input: {
  name: string;
  mondayLink?: string;
  sharepointUrl?: string;
}): Promise<string> {
  const properties: Record<string, unknown> = {
    "Project Name": { title: [{ text: { content: input.name } }] },
  };
  if (input.mondayLink) properties["Monday URL"] = { url: input.mondayLink };
  if (input.sharepointUrl) properties["SharePoint URL"] = { url: input.sharepointUrl };

  const data = await notionRequest("/pages", "POST", {
    parent: { database_id: PROJECTS_DB_ID },
    properties,
  }) as { id: string };
  return data.id;
}

export async function updateProjectFiles(
  pageId: string,
  urls: { sharepointUrl?: string; mondayLink?: string }
): Promise<void> {
  const properties: Record<string, unknown> = {};
  if (urls.sharepointUrl) properties["SharePoint URL"] = { url: urls.sharepointUrl };
  if (urls.mondayLink) properties["Monday URL"] = { url: urls.mondayLink };

  if (Object.keys(properties).length > 0) {
    await notionRequest(`/pages/${pageId}`, "PATCH", { properties });
  }
}

function parseProject(page: { id: string; properties: Record<string, unknown> }): NotionProject {
  const props = page.properties;
  let name = "Untitled";
  const titleProp = props["Project Name"] as { title?: Array<{ plain_text: string }> } | undefined;
  if (titleProp?.title?.[0]?.plain_text) name = titleProp.title[0].plain_text;

  const mondayLinkProp = props["Monday URL"] as { url?: string } | undefined;
  const sharepointProp = props["SharePoint URL"] as { url?: string } | undefined;

  return { id: page.id, name, mondayLink: mondayLinkProp?.url, sharepointUrl: sharepointProp?.url };
}
