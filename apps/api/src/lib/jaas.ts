import jwt from "jsonwebtoken";
import { env } from "./env";

/** 8x8 Jitsi-as-a-Service: rooms are opened with a short-lived RS256 JWT signed by our private key. */
export const JAAS_DOMAIN = "8x8.vc";
const TOKEN_TTL_SEC = 2 * 60 * 60;

interface JaasConfig {
  appId: string;
  keyId: string;
  privateKey: string;
}

let override: JaasConfig | null = null;

/** Tests generate a throwaway key pair instead of reading .env. */
export function setJaasForTests(config: JaasConfig | null) {
  override = config;
}

export function jaasConfig(): JaasConfig | null {
  if (override) return override;
  if (!env.jaasAppId || !env.jaasKeyId || !env.jaasPrivateKey) return null;
  return { appId: env.jaasAppId, keyId: env.jaasKeyId, privateKey: env.jaasPrivateKey };
}

export interface JaasUser {
  id: string;
  name: string;
  email: string;
  moderator: boolean;
}

export function signJaasToken(config: JaasConfig, room: string, user: JaasUser): string {
  const now = Math.floor(Date.now() / 1000);
  // The console shows the key id with or without the app id in front; JaaS wants "<appId>/<keyId>".
  const kid = config.keyId.includes("/") ? config.keyId : `${config.appId}/${config.keyId}`;
  return jwt.sign(
    {
      aud: "jitsi",
      iss: "chat",
      sub: config.appId,
      room,
      nbf: now - 10,
      exp: now + TOKEN_TTL_SEC,
      context: {
        user: { id: user.id, name: user.name, email: user.email, moderator: user.moderator ? "true" : "false" },
        // 8x8's own recording/transcription are paid add-ons: keep them off. Zing Planner records in the browser instead.
        features: { recording: "false", livestreaming: "false", transcription: "false", "outbound-call": "false", "sip-outbound-call": "false" },
      },
    },
    config.privateKey,
    { algorithm: "RS256", header: { alg: "RS256", typ: "JWT", kid } },
  );
}

export const jaasRoomName = (config: JaasConfig, room: string) => `${config.appId}/${room}`;
export const jaasScriptUrl = (config: JaasConfig) => `https://${JAAS_DOMAIN}/${config.appId}/external_api.js`;
