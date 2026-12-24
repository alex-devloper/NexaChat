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
 *
 * Note: the old public "openrelayproject" credentials are discontinued by
 * Metered, so they are intentionally not used as a fallback.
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

// Turnix credentials are single-purpose: one for each new peer connection.
// Metered/Cloudflare credentials are also short-lived, so fetch fresh every
// time instead of sharing one credential across calls or users.
const CREDENTIAL_TTL_SECONDS = 3600;
const PROVIDER_TIMEOUT_MS = 4000;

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
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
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

async function fetchTurnix(clientIp?: string): Promise<IceServer[]> {
  if (!TURNIX_API_TOKEN) return [];

  const headers: Record<string, string> = {
    Authorization: `Bearer ${TURNIX_API_TOKEN}`,
    "Content-Type": "application/json",
  };
  if (clientIp) headers["X-TURN-CLIENT-IP"] = clientIp;

  const response = await fetch("https://turnix.io/api/v1/credentials/ice", {
    method: "POST",
    headers,
    body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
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
      body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }
  );

  if (!response.ok) {
    throw new Error(`Cloudflare returned ${response.status}`);
  }

  const data = (await response.json()) as { iceServers?: IceServer | IceServer[] };
  if (!data.iceServers) return [];

  return Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
}

async function loadRelayServers(clientIp?: string): Promise<IceServer[]> {
  // Ask every configured provider at once and keep the first usable relay
  // list in the preferred order. Running them one after another could hold
  // a call start for many seconds when one provider is slow or down.
  const results = await Promise.all(
    [() => fetchTurnix(clientIp), fetchMetered, fetchCloudflare].map(
      async (provider) => {
        try {
          return await provider();
        } catch (err) {
          console.error("turn credentials error:", err);
          return [] as IceServer[];
        }
      }
    )
  );

  for (const servers of results) {
    if (hasTurn(servers)) return servers;
  }

  // No relay configured: stay honest instead of handing out dead public
  // credentials. Calls then work only on the same network (STUN) until a
  // TURN provider is set in the environment.
  return [];
}

// Relay credentials last an hour, so a short per-IP cache removes the
// provider round trip from the moment a call is accepted. An empty answer
// is cached only briefly so a provider outage recovers quickly.
const ICE_CACHE_TTL_MS = 60_000;
const ICE_EMPTY_TTL_MS = 10_000;
const iceCache = new Map<string, { servers: IceServer[]; at: number }>();
const iceInflight = new Map<string, Promise<IceServer[]>>();

async function cachedRelayServers(clientIp?: string): Promise<IceServer[]> {
  const key = clientIp || "unknown";
  const entry = iceCache.get(key);
  if (entry) {
    const ttl = entry.servers.length ? ICE_CACHE_TTL_MS : ICE_EMPTY_TTL_MS;
    if (Date.now() - entry.at < ttl) return entry.servers;
  }

  const pending = iceInflight.get(key);
  if (pending) return pending;

  const request = loadRelayServers(clientIp)
    .then((servers) => {
      iceCache.set(key, { servers, at: Date.now() });
      if (iceCache.size > 2000) {
        const oldest = iceCache.keys().next().value;
        if (oldest !== undefined) iceCache.delete(oldest);
      }
      return servers;
    })
    .finally(() => {
      iceInflight.delete(key);
    });

  iceInflight.set(key, request);
  return request;
}

/** GET /api/calls/ice — ICE servers for this browser, relay included when configured. */
router.get("/ice", requireAuth, async (req, res) => {
  const clientIp = String(req.headers["x-forwarded-for"] || req.ip || "")
    .split(",")[0]
    .trim();

  const servers = await cachedRelayServers(clientIp);

  return res.json({
    iceServers: [...STUN_ONLY, ...servers],
    turn: hasTurn(servers),
  });
});

export default router;
