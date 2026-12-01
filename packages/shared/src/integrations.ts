export interface IntegrationsStatusDTO {
  google: {
    /** The server has Google OAuth credentials. */
    configured: boolean;
    connected: boolean;
    email: string | null;
    lastSyncedAt: string | null;
    status: "active" | "error" | null;
    lastError: string | null;
    /** Google pushes changes instantly (public webhook configured); otherwise Zing Planner checks every 2 minutes. */
    realtime: boolean;
    /** One-way copy of your notes into your Google Drive (as Google Docs). */
    drive: {
      /** You allowed Zing Planner to create files in your Drive. */
      granted: boolean;
      enabled: boolean;
      folderUrl: string | null;
      syncedAt: string | null;
      error: string | null;
    };
  };
}
