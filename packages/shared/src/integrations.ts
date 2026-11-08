export interface IntegrationsStatusDTO {
  google: {
    /** The server has Google OAuth credentials. */
    configured: boolean;
    connected: boolean;
    email: string | null;
    lastSyncedAt: string | null;
    status: "active" | "error" | null;
    lastError: string | null;
    /** Google pushes changes instantly (public webhook configured); otherwise Orbit checks every 2 minutes. */
    realtime: boolean;
  };
}
