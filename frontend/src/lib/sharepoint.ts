/**
 * SharePoint client using Microsoft Graph API
 */
import { ClientSecretCredential } from "@azure/identity";
import { Client } from "@microsoft/microsoft-graph-client";
import { TokenCredentialAuthenticationProvider } from "@microsoft/microsoft-graph-client/authProviders/azureTokenCredentials";

export type SharePointItem = {
  id: string;
  name: string;
  webUrl: string;
  size?: number;
  folder?: { childCount: number };
  file?: { mimeType: string };
};

export class SharePointClient {
  private client: Client;
  private siteId: string | null = null;
  private driveId: string | null = null;

  constructor() {
    const credential = new ClientSecretCredential(
      process.env.AZURE_TENANT_ID!,
      process.env.AZURE_CLIENT_ID!,
      process.env.AZURE_CLIENT_SECRET!
    );

    const authProvider = new TokenCredentialAuthenticationProvider(credential, {
      scopes: ["https://graph.microsoft.com/.default"],
    });

    this.client = Client.initWithMiddleware({ authProvider });
  }

  private async getSiteId(): Promise<string> {
    if (this.siteId) return this.siteId;

    const sitePath = process.env.SHAREPOINT_SITE_PATH || "sites/DataDrive";
    const rootSite = await this.client.api("/sites/root").get();
    const hostname = new URL(rootSite.webUrl).hostname;
    const site = await this.client.api(`/sites/${hostname}:/${sitePath}`).get();
    this.siteId = site.id as string;
    return this.siteId;
  }

  private async getDriveId(): Promise<string> {
    if (this.driveId) return this.driveId;

    const siteId = await this.getSiteId();
    const drives = await this.client.api(`/sites/${siteId}/drives`).get();

    const sharedDocs = drives.value.find(
      (d: { name: string }) =>
        d.name === "Shared Documents" || d.name === "Documents"
    );
    const driveId = (sharedDocs?.id || drives.value[0]?.id) as string;
    this.driveId = driveId;
    return driveId;
  }

  async folderExists(folderPath: string): Promise<boolean> {
    const driveId = await this.getDriveId();
    try {
      await this.client.api(`/drives/${driveId}/root:/${folderPath}`).get();
      return true;
    } catch {
      return false;
    }
  }

  async createFolder(parentPath: string, folderName: string): Promise<SharePointItem> {
    const driveId = await this.getDriveId();
    const path =
      parentPath === "/" || parentPath === ""
        ? `/drives/${driveId}/root/children`
        : `/drives/${driveId}/root:/${parentPath}:/children`;

    const response = await this.client.api(path).post({
      name: folderName,
      folder: {},
      "@microsoft.graph.conflictBehavior": "fail",
    });
    return this.parseItem(response);
  }

  async ensureFolder(folderPath: string): Promise<string> {
    const driveId = await this.getDriveId();
    const parts = folderPath.split("/").filter(Boolean);
    let currentPath = "";

    for (const part of parts) {
      const newPath = currentPath ? `${currentPath}/${part}` : part;
      const exists = await this.folderExists(newPath);
      if (!exists) {
        await this.createFolder(currentPath, part);
      }
      currentPath = newPath;
    }

    const folder = await this.client
      .api(`/drives/${driveId}/root:/${folderPath}`)
      .get();
    return folder.webUrl;
  }

  async uploadFile(
    folderPath: string,
    fileName: string,
    content: Buffer
  ): Promise<SharePointItem> {
    const driveId = await this.getDriveId();
    const path =
      folderPath === "/" || folderPath === ""
        ? `/drives/${driveId}/root:/${fileName}:/content`
        : `/drives/${driveId}/root:/${folderPath}/${fileName}:/content`;

    const response = await this.client.api(path).put(content);
    return this.parseItem(response);
  }

  private parseItem(item: Record<string, unknown>): SharePointItem {
    return {
      id: item.id as string,
      name: item.name as string,
      webUrl: item.webUrl as string,
      size: item.size as number | undefined,
      folder: item.folder as { childCount: number } | undefined,
      file: item.file as { mimeType: string } | undefined,
    };
  }
}

export const sharepoint = new SharePointClient();
