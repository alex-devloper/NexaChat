import { API_URL } from "./api";

/**
 * Direct peer-to-peer calls only connect when both sides are on the same LAN
 * or behind friendly NATs. A TURN relay is needed for mobile data and strict
 * networks, so the backend hands out short-lived relay credentials here.
 */

export const STUN_SERVERS: RTCIceServer[] = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
      "stun:stun.cloudflare.com:3478",
    ],
  },
];

const CONFIGURED_TURN_URLS = String(import.meta.env.VITE_TURN_URL || "")
  .split(",")
  .map((url: string) => url.trim())
  .filter(Boolean);

/**
 * A relay configured with only one transport leaves the call with no path at
 * all when a network blocks that transport (UDP is blocked on many mobile and
 * campus networks, TCP 80 on some proxies). Every transport offered by the
 * same relay host is added, so the browser can fall back by itself.
 */
function expandTurnUrls(configured: string[]): string[] {
  const urls = new Set(configured);
  const hosts = new Set<string>();

  for (const url of configured) {
    const match = /^turns?:([^:?/]+)/i.exec(url);
    if (match && match[1]) hosts.add(match[1]);
  }

  for (const host of hosts) {
    urls.add(`turn:${host}:80`);
    urls.add(`turn:${host}:443`);
    urls.add(`turn:${host}:80?transport=tcp`);
    urls.add(`turn:${host}:443?transport=tcp`);
    urls.add(`turns:${host}:443`);
  }

  return [...urls];
}

/** TURN servers pasted straight into the frontend env, if any. */
function envTurnServers(): RTCIceServer[] {
  const urls = expandTurnUrls(CONFIGURED_TURN_URLS);
  const username = String(import.meta.env.VITE_TURN_USERNAME || "").trim();
  const credential = String(import.meta.env.VITE_TURN_CREDENTIAL || "").trim();

  // A turn:/turns: server without credentials makes RTCPeerConnection throw,
  // so a half-configured relay is ignored instead of breaking every call.
  if (!urls.length || !username || !credential) return [];

  return [{ urls, username, credential }];
}

const isTurn = (server: RTCIceServer) =>
  (Array.isArray(server.urls) ? server.urls : [server.urls]).some((url) =>
    /^turns?:/i.test(url)
  );

export type IceServers = { servers: RTCIceServer[]; turn: boolean };

function normalize(servers: unknown): RTCIceServer[] {
  if (!Array.isArray(servers)) return [];

  return servers
    .filter((entry): entry is RTCIceServer => {
      const server = entry as RTCIceServer;
      return Boolean(
        server && server.urls && (Array.isArray(server.urls) || server.urls)
      );
    })
    .map((server) => {
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      const turnUrls = urls.filter((url) => /^turns?:/i.test(url));
      const otherUrls = urls.filter((url) => !/^turns?:/i.test(url));

      // Some providers hand out UDP-only TURN URLs. Many mobile networks
      // block UDP, so add the TCP/TLS transports of the same host too.
      const expanded =
        turnUrls.length && server.username && server.credential
          ? [...new Set([...turnUrls, ...expandTurnUrls(turnUrls)])]
          : urls;

      return {
        urls: [...otherUrls, ...expanded],
        ...(server.username ? { username: server.username } : {}),
        ...(server.credential ? { credential: server.credential } : {}),
      };
    });
}

// Relay credentials stay valid for an hour on the providers, so a short
// in-memory cache lets the next call start at once instead of waiting for
// another network round trip. A TURN-less answer is cached only briefly so a
// provider outage recovers quickly.
const ICE_CACHE_TTL_MS = 5 * 60_000;
const ICE_FALLBACK_TTL_MS = 20_000;

let cachedIce: { value: IceServers; at: number } | null = null;
let inflightIce: Promise<IceServers> | null = null;

/** Warm the cache when a call starts ringing, so Accept connects faster. */
export function prefetchIceServers(): void {
  void getIceServers().catch(() => {});
}

export async function getIceServers(): Promise<IceServers> {
  const now = Date.now();
  if (cachedIce) {
    const ttl = cachedIce.value.turn ? ICE_CACHE_TTL_MS : ICE_FALLBACK_TTL_MS;
    if (now - cachedIce.at < ttl) return cachedIce.value;
  }

  if (inflightIce) return inflightIce;

  inflightIce = fetchIceServers()
    .then((value) => {
      cachedIce = { value, at: Date.now() };
      return value;
    })
    .finally(() => {
      inflightIce = null;
    });

  return inflightIce;
}

async function fetchIceServers(): Promise<IceServers> {
  const fallback = [...STUN_SERVERS, ...envTurnServers()];
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${API_URL}/api/calls/ice`, {
      credentials: "include",
      signal: controller.signal,
    });

    if (!response.ok) return { servers: fallback, turn: fallback.some(isTurn) };

    const data = (await response.json()) as { iceServers?: unknown };
    const remote = normalize(data.iceServers);
    if (!remote.length) return { servers: fallback, turn: fallback.some(isTurn) };

    // Keep every unique URL: a blocked transport on one server must not hide
    // the rest of the relay list.
    const seen = new Set<string>();
    const servers: RTCIceServer[] = [];

    for (const server of [...fallback, ...remote]) {
      const urls = (Array.isArray(server.urls) ? server.urls : [server.urls])
        .filter((url) => {
          if (seen.has(url)) return false;
          seen.add(url);
          return true;
        });

      if (urls.length) servers.push({ ...server, urls });
    }

    return { servers, turn: servers.some(isTurn) };
  } catch {
    return { servers: fallback, turn: fallback.some(isTurn) };
  } finally {
    window.clearTimeout(timer);
  }
}
