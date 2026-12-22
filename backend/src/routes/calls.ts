import { Router } from "express";

import { requireAuth } from "../middleware/auth";

const router = Router();

/**
 * Calls between two networks need a relay (TURN): the direct peer-to-peer
 * path only exists on the same LAN or a friendly NAT. The relay credentials
 * are fetched here so the browser never holds a long-lived key.
 *
 * Supported providers, picked by whichever env pair is set:
 *   TURNIX_API_TOKEN                            (free 10 GB per month, no card)
 *   METERED_DOMAIN + METERED_API_KEY            (free 20 GB per month)
 *   CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN
 * With none set, only STUN is returned and calls stay LAN-only.
 */

export type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

const STUN_ONLY: IceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

const trim = (value?: string) => String(value || "").trim();

const METERED_DOMAIN = trim(process.env.METERED_DOMAIN).replace(
  /^https?:\/\//i,
  ""
).replace(/\/+$/, "");
const METERED_API_KEY = trim(process.env.METERED_API_KEY);

const CLOUDFLARE_TURN_KEY_ID = trim(process.env.CLOUDFLARE_TURN_KEY_ID);
const CLOUDFLARE_TURN_API_TOKEN = trim(process.env.CLOUDFLARE_TURN_API_TOKEN);

const TURNIX_API_TOKEN = trim(process.env.TURNIX_API_TOKEN);

// A relay credential is reusable, and both providers bill per relayed GB, so
// one fetch is shared by every user until it nearly expires.
const CACHE_TTL_MS = 20 * 60 * 1000;

let cached: { expiresAt: number; servers: IceServer[] } | null = null;
let inFlight: Promise<IceServer[]> | null = null;

const isTurnUrl = (url: unknown) =>
  typeof url === "string" && /^turns?:/i.test(url);

const hasTurn = (servers: IceServer[]) =>
  servers.some((server) =>
    Array.isArray(server.urls)
      ? server.urls.some(isTurnUrl)
      : isTurnUrl(server.urls)
  );

async function fetchMetered(): Promise<IceServer[]> {
  if (!METERED_DOMAIN || !METERED_API_KEY) return [];

  const url = `https://${METERED_DOMAIN}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(
    METERED_API_KEY
  )}`;

  const response = await fetch(url, {
    signal: AbortSignal.timeout(6000),
  });

  if (!response.ok) {
    throw new Error(`Metered returned ${response.status}`);
  }

  const data = (await response.json()) as unknown;
  if (!Array.isArray(data)) return [];

  return data
    .filter((entry): entry is IceServer => {
      const server = entry as IceServer;
      return Boolean(
        server &&
          server.urls &&
          (isTurnUrl(server.urls) ||
            (Array.isArray(server.urls) && server.urls.some(isTurnUrl)))
      );
    })
    .map((server) => ({
      urls: server.urls,
      username: server.username,
      credential: server.credential,
    }));
}

async function fetchTurnix(): Promise<IceServer[]> {
  if (!TURNIX_API_TOKEN) return [];

  const response = await fetch("https://turnix.io/api/v1/credentials/ice", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TURNIX_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ttl: Math.floor(CACHE_TTL_MS / 1000) + 300 }),
    signal: AbortSignal.timeout(6000),
  });

  if (!response.ok) {
    throw new Error(`Turnix returned ${response.status}`);
  }

  const data = (await response.json()) as { iceServers?: IceServer | IceServer[] };
  if (!data.iceServers) return [];

  return Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
}

async function fetchCloudflare(): Promise<IceServer[]> {
  if (!CLOUDFLARE_TURN_KEY_ID || !CLOUDFLARE_TURN_API_TOKEN) return [];

  const response = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(
      CLOUDFLARE_TURN_KEY_ID
    )}/credentials/generate-ice-servers`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${CLOUDFLARE_TURN_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      // Slightly shorter than the cache so a cached entry never holds an
      // expired credential.
      body: JSON.stringify({ ttl: Math.floor(CACHE_TTL_MS / 1000) + 300 }),
      signal: AbortSignal.timeout(6000),
    }
  );

  if (!response.ok) {
    throw new Error(`Cloudflare returned ${response.status}`);
  }

  const data = (await response.json()) as { iceServers?: IceServer | IceServer[] };
  if (!data.iceServers) return [];

  return Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
}

const OPENRELAY_SERVERS: IceServer[] = [
  {
    urls: [
      "turn:openrelay.metered.ca:80",
      "turn:openrelay.metered.ca:443",
      "turn:openrelay.metered.ca:443?transport=tcp",
      "turns:openrelay.metered.ca:443",
    ],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
];

async function fetchOpenRelay(): Promise<IceServer[]> {
  // Free public test relay (Metered). Used as a fallback so calls work over
  // mobile data / strict NATs even before a paid TURN provider is configured.
  return OPENRELAY_SERVERS;
}

async function loadRelayServers(): Promise<IceServer[]> {
  const providers = [fetchTurnix, fetchMetered, fetchCloudflare];

  for (const provider of providers) {
    try {
      const servers = await provider();
      if (hasTurn(servers)) return servers;
    } catch (err) {
      console.error("turn credentials error:", err);
    }
  }

  // Fall back to the free public relay so internet calls still connect.
  return fetchOpenRelay();
}

/** GET /api/calls/ice — ICE servers for this browser, relay included when configured. */
router.get("/ice", requireAuth, async (_req, res) => {
  const now = Date.now();

  if (cached && cached.expiresAt > now) {
    return res.json({
      iceServers: [...STUN_ONLY, ...cached.servers],
      turn: hasTurn(cached.servers),
    });
  }

  if (!inFlight) {
    inFlight = loadRelayServers()
      .then((servers) => {
        if (servers.length) {
          cached = { expiresAt: Date.now() + CACHE_TTL_MS, servers };
        }
        return servers;
      })
      .finally(() => {
        inFlight = null;
      });
  }

  const servers = await inFlight;

  return res.json({
    iceServers: [...STUN_ONLY, ...servers],
    turn: hasTurn(servers),
  });
});

export default router;
