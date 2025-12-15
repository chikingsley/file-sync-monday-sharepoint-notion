import { test, expect, describe } from "bun:test";

describe("SharePoint Integration", () => {
  test("connects to SharePoint and lists drives", async () => {
    const { ClientSecretCredential } = await import("@azure/identity");
    const { Client } = await import("@microsoft/microsoft-graph-client");
    const { TokenCredentialAuthenticationProvider } = await import(
      "@microsoft/microsoft-graph-client/authProviders/azureTokenCredentials"
    );

    const credential = new ClientSecretCredential(
      process.env.AZURE_TENANT_ID!,
      process.env.AZURE_CLIENT_ID!,
      process.env.AZURE_CLIENT_SECRET!
    );
    const authProvider = new TokenCredentialAuthenticationProvider(credential, {
      scopes: ["https://graph.microsoft.com/.default"],
    });
    const client = Client.initWithMiddleware({ authProvider });

    const rootSite = await client.api("/sites/root").get();
    expect(rootSite.webUrl).toContain("sharepoint.com");

    const hostname = new URL(rootSite.webUrl).hostname;
    const site = await client.api(`/sites/${hostname}:/sites/DataDrive`).get();
    expect(site.id).toBeDefined();

    const drives = await client.api(`/sites/${site.id}/drives`).get();
    expect(drives.value.length).toBeGreaterThan(0);
  });
});

describe("Notion Integration", () => {
  test("connects to Notion and queries Projects DB", async () => {
    const NOTION_API_KEY = process.env.NOTION_API_KEY!;
    const PROJECTS_DB_ID = process.env.NOTION_PROJECTS_DB_ID!;

    const res = await fetch(`https://api.notion.com/v1/databases/${PROJECTS_DB_ID}`, {
      headers: {
        Authorization: `Bearer ${NOTION_API_KEY}`,
        "Notion-Version": "2022-06-28",
      },
    });

    expect(res.ok).toBe(true);
    const db = await res.json();
    expect(db.properties).toBeDefined();
    expect(db.properties["Project Name"]).toBeDefined();
  });

  test("can query projects from Notion", async () => {
    const NOTION_API_KEY = process.env.NOTION_API_KEY!;
    const PROJECTS_DB_ID = process.env.NOTION_PROJECTS_DB_ID!;

    const res = await fetch(`https://api.notion.com/v1/databases/${PROJECTS_DB_ID}/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${NOTION_API_KEY}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ page_size: 5 }),
    });

    expect(res.ok).toBe(true);
    const data = await res.json();
    expect(data.results).toBeDefined();
  });
});

describe("Monday Integration", () => {
  test("connects to Monday and fetches Estimates board", async () => {
    const MONDAY_API_KEY = process.env.MONDAY_API_KEY!;
    const BOARD_ID = process.env.MONDAY_ESTIMATES_BOARD_ID || "7943937851";

    const res = await fetch("https://api.monday.com/v2", {
      method: "POST",
      headers: {
        Authorization: MONDAY_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `query { boards(ids: ${BOARD_ID}) { name id } }`,
      }),
    });

    expect(res.ok).toBe(true);
    const data = await res.json() as { data?: { boards?: Array<{ name: string }> } };
    expect(data.data?.boards?.[0]?.name).toBe("Estimating");
  });

  test("can get items with files from Monday", async () => {
    const MONDAY_API_KEY = process.env.MONDAY_API_KEY!;

    const res = await fetch("https://api.monday.com/v2", {
      method: "POST",
      headers: {
        Authorization: MONDAY_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `query { items(ids: [10675999155]) { id name assets { id name public_url } } }`,
      }),
    });

    expect(res.ok).toBe(true);
    const data = await res.json() as { data?: { items?: Array<{ name: string; assets?: Array<{ public_url: string }> }> } };
    expect(data.data?.items?.[0]?.name).toBe("OREGANOS VERRADO");
    expect(data.data?.items?.[0]?.assets?.length).toBeGreaterThan(0);
  });

  test("can download file from Monday", async () => {
    const MONDAY_API_KEY = process.env.MONDAY_API_KEY!;

    // First get the public URL
    const res = await fetch("https://api.monday.com/v2", {
      method: "POST",
      headers: {
        Authorization: MONDAY_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: `query { items(ids: [10675999155]) { assets { public_url } } }`,
      }),
    });

    const data = await res.json() as { data?: { items?: Array<{ assets?: Array<{ public_url: string }> }> } };
    const publicUrl = data.data?.items?.[0]?.assets?.[0]?.public_url;
    expect(publicUrl).toBeDefined();

    // Download the file
    const fileRes = await fetch(publicUrl!);
    expect(fileRes.ok).toBe(true);
    const buffer = await fileRes.arrayBuffer();
    expect(buffer.byteLength).toBeGreaterThan(0);
  });
});
