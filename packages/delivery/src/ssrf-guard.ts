import type { LookupAddress, LookupOptions } from 'node:dns';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { ReplayPolicyMode } from '@hooklab/shared';
import ipaddr from 'ipaddr.js';
import { Agent } from 'undici';

export type DnsLookupAllFn = (hostname: string) => Promise<LookupAddress[]>;

export interface SsrfPolicyOptions {
  policyMode: ReplayPolicyMode;
  allowlistHosts?: readonly string[];
  lookup?: DnsLookupAllFn;
}

export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

export interface ValidatedDestination {
  url: URL;
  redactedUrl: string;
  hostname: string;
  pinnedAddress: string;
  pinnedFamily: 4 | 6;
  resolvedAddresses: PinnedAddress[];
}

export class SsrfBlockedError extends Error {
  readonly category: 'ssrf_blocked' | 'invalid_url';
  readonly redactedUrl: string;

  constructor(category: 'ssrf_blocked' | 'invalid_url', message: string, redactedUrl: string) {
    super(message);
    this.name = 'SsrfBlockedError';
    this.category = category;
    this.redactedUrl = redactedUrl;
  }
}

export class ReplayNetworkError extends Error {
  readonly redactedUrl: string;

  constructor(message: string, redactedUrl: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'ReplayNetworkError';
    this.redactedUrl = redactedUrl;
  }
}

const SENSITIVE_QUERY_PARAM_PATTERN =
  /(?:token|secret|key|pass|pwd|auth|sig|signature|cred|jwt|session|cookie)/i;

const ALWAYS_BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
  '169.254.170.2',
  'fd00:ec2::254',
  '100.100.100.200',
]);

const ALIBABA_METADATA_IPV4 = ipaddr.IPv4.parse('100.100.100.200');
const AWS_METADATA_IPV6 = ipaddr.IPv6.parse('fd00:ec2::254');

const ALWAYS_BLOCKED_IPV4_RANGES = new Set<string>([
  'linkLocal',
  'unspecified',
  'multicast',
  'broadcast',
]);

const ALWAYS_BLOCKED_IPV6_RANGES = new Set<string>(['linkLocal', 'unspecified', 'multicast']);

function normalizeHostname(rawHostname: string): string {
  let host = rawHostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  while (host.endsWith('.')) {
    host = host.slice(0, -1);
  }
  return host;
}

/**
 * Redact embedded credentials and sensitive query parameters from a destination URL
 * before persisting or logging it.
 */
export function redactDestinationUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return '';
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return `${parsed.protocol}//[REDACTED]`;
    }

    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';

    const entries = [...parsed.searchParams.entries()];
    if (entries.length === 0) {
      return parsed.toString();
    }

    const queryParts = entries.map(([key, value]) => {
      if (SENSITIVE_QUERY_PARAM_PATTERN.test(key)) {
        return `${encodeURIComponent(key)}=[REDACTED]`;
      }
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    });

    const base = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
    return `${base}?${queryParts.join('&')}`;
  } catch {
    return trimmed
      .replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@?#]+@/, '$1[REDACTED]@')
      .replace(/\?.*$/, '?[REDACTED]');
  }
}

interface ParsedAllowlist {
  hostnames: Set<string>;
  ips: Array<ipaddr.IPv4 | ipaddr.IPv6>;
  cidrs: Array<[ipaddr.IPv4 | ipaddr.IPv6, number]>;
}

function normalizeParsedIp(addr: ipaddr.IPv4 | ipaddr.IPv6): ipaddr.IPv4 | ipaddr.IPv6 {
  if (addr instanceof ipaddr.IPv6 && addr.isIPv4MappedAddress()) {
    return addr.toIPv4Address();
  }
  return addr;
}

function parseAllowlist(entries: readonly string[] = []): ParsedAllowlist {
  const hostnames = new Set<string>();
  const ips: Array<ipaddr.IPv4 | ipaddr.IPv6> = [];
  const cidrs: Array<[ipaddr.IPv4 | ipaddr.IPv6, number]> = [];

  for (const rawEntry of entries) {
    const entry = rawEntry.trim().toLowerCase();
    if (!entry) {
      continue;
    }

    if (entry.includes('/') && ipaddr.isValidCIDR(entry)) {
      const [network, prefixLen] = ipaddr.parseCIDR(entry);
      cidrs.push([normalizeParsedIp(network), prefixLen]);
      continue;
    }

    const bare = normalizeHostname(entry);
    if (ipaddr.isValid(bare)) {
      ips.push(normalizeParsedIp(ipaddr.parse(bare)));
      continue;
    }

    hostnames.add(bare);
  }

  return { hostnames, ips, cidrs };
}

function isAlwaysBlockedIp(addr: ipaddr.IPv4 | ipaddr.IPv6): boolean {
  if (addr.kind() === 'ipv4') {
    if (ALWAYS_BLOCKED_IPV4_RANGES.has(addr.range())) {
      return true;
    }
    return addr.match(ALIBABA_METADATA_IPV4, 32);
  }

  if (ALWAYS_BLOCKED_IPV6_RANGES.has(addr.range())) {
    return true;
  }
  return addr.match(AWS_METADATA_IPV6, 128);
}

function isAllowlisted(
  hostname: string,
  addr: ipaddr.IPv4 | ipaddr.IPv6,
  allowlist: ParsedAllowlist,
): boolean {
  if (allowlist.hostnames.has(hostname)) {
    return true;
  }

  for (const allowedIp of allowlist.ips) {
    if (
      allowedIp.kind() === addr.kind() &&
      addr.toNormalizedString() === allowedIp.toNormalizedString()
    ) {
      return true;
    }
  }

  for (const cidr of allowlist.cidrs) {
    if (cidr[0].kind() === addr.kind() && addr.match(cidr)) {
      return true;
    }
  }

  return false;
}

/**
 * Evaluate whether a single IP address (associated with `hostname`) is permitted
 * under the active `REPLAY_POLICY_MODE` and `REPLAY_ALLOWLIST_HOSTS`.
 */
export function isIpAddressAllowed(
  rawIp: string,
  hostname: string,
  policyMode: ReplayPolicyMode,
  allowlistHosts: readonly string[] = [],
): { allowed: true; normalizedIp: string; family: 4 | 6 } | { allowed: false; reason: string } {
  const allowlist = parseAllowlist(allowlistHosts);
  return checkIpWithParsedAllowlist(rawIp, hostname, policyMode, allowlist);
}

function checkIpWithParsedAllowlist(
  rawIp: string,
  hostname: string,
  policyMode: ReplayPolicyMode,
  allowlist: ParsedAllowlist,
): { allowed: true; normalizedIp: string; family: 4 | 6 } | { allowed: false; reason: string } {
  if (rawIp.includes('%')) {
    return { allowed: false, reason: 'IPv6 link-local zone identifiers are blocked' };
  }

  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(rawIp);
  } catch {
    return { allowed: false, reason: `Invalid IP address: ${rawIp}` };
  }

  const normalized = normalizeParsedIp(parsed);
  const range = normalized.range();

  if (isAlwaysBlockedIp(normalized)) {
    return {
      allowed: false,
      reason: `Address ${normalized.toString()} belongs to a blocked metadata, link-local, unspecified, or multicast range`,
    };
  }

  const normalizedIp = normalized.toString();
  const family: 4 | 6 = normalized.kind() === 'ipv4' ? 4 : 6;

  if (isAllowlisted(hostname, normalized, allowlist)) {
    return { allowed: true, normalizedIp, family };
  }

  if (range === 'unicast') {
    return { allowed: true, normalizedIp, family };
  }

  if (policyMode === 'local') {
    if (range === 'loopback') {
      return { allowed: true, normalizedIp, family };
    }
    if (hostname === 'host.docker.internal' && range === 'private') {
      return { allowed: true, normalizedIp, family };
    }
  }

  return {
    allowed: false,
    reason: `Address ${normalizedIp} (${range}) is blocked by replay policy (${policyMode})`,
  };
}

async function defaultDnsLookup(hostname: string): Promise<LookupAddress[]> {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

/**
 * Validate a replay destination URL, resolve DNS once, verify every resolved IP
 * against the SSRF policy, and return pinned address details for socket connection.
 */
export async function validateAndPinDestination(
  rawUrl: string,
  options: SsrfPolicyOptions,
): Promise<ValidatedDestination> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new SsrfBlockedError('invalid_url', 'Destination URL is required', '');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SsrfBlockedError(
      'invalid_url',
      'Destination URL is not a valid URL',
      redactDestinationUrl(trimmed),
    );
  }

  const redactedUrl = redactDestinationUrl(trimmed);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(
      'invalid_url',
      `Unsupported URL scheme "${parsed.protocol}"; only http: and https: are allowed`,
      redactedUrl,
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new SsrfBlockedError(
      'invalid_url',
      'Destination URL must not contain embedded credentials',
      redactedUrl,
    );
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!hostname) {
    throw new SsrfBlockedError(
      'invalid_url',
      'Destination URL must include a hostname',
      redactedUrl,
    );
  }

  if (hostname.includes('%')) {
    throw new SsrfBlockedError(
      'ssrf_blocked',
      'Destination hostname contains a forbidden zone identifier',
      redactedUrl,
    );
  }

  if (ALWAYS_BLOCKED_HOSTNAMES.has(hostname)) {
    throw new SsrfBlockedError(
      'ssrf_blocked',
      `Destination host "${hostname}" is blocked`,
      redactedUrl,
    );
  }

  const allowlist = parseAllowlist(options.allowlistHosts);
  const ipKind = net.isIP(hostname);

  if (ipKind !== 0) {
    const check = checkIpWithParsedAllowlist(hostname, hostname, options.policyMode, allowlist);
    if (!check.allowed) {
      throw new SsrfBlockedError('ssrf_blocked', check.reason, redactedUrl);
    }

    return {
      url: parsed,
      redactedUrl,
      hostname,
      pinnedAddress: check.normalizedIp,
      pinnedFamily: check.family,
      resolvedAddresses: [{ address: check.normalizedIp, family: check.family }],
    };
  }

  const lookup = options.lookup ?? defaultDnsLookup;
  let records: LookupAddress[];
  try {
    records = await lookup(hostname);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : 'DNS_ERROR';
    throw new ReplayNetworkError(
      `Failed to resolve hostname "${hostname}" (${code})`,
      redactedUrl,
      err,
    );
  }

  if (records.length === 0) {
    throw new ReplayNetworkError(`DNS lookup returned no addresses for "${hostname}"`, redactedUrl);
  }

  const validatedAddresses: PinnedAddress[] = [];
  for (const record of records) {
    const check = checkIpWithParsedAllowlist(
      record.address,
      hostname,
      options.policyMode,
      allowlist,
    );
    if (!check.allowed) {
      throw new SsrfBlockedError('ssrf_blocked', check.reason, redactedUrl);
    }
    validatedAddresses.push({
      address: check.normalizedIp,
      family: check.family,
    });
  }

  const preferred =
    validatedAddresses.find((entry) => entry.family === 4) ?? validatedAddresses[0]!;

  return {
    url: parsed,
    redactedUrl,
    hostname,
    pinnedAddress: preferred.address,
    pinnedFamily: preferred.family,
    resolvedAddresses: validatedAddresses,
  };
}

/**
 * Create a single-use undici Agent whose socket connector pins DNS lookups to the
 * already-validated IP address(es), eliminating DNS rebinding TOCTOU.
 */
export function createPinnedDispatcher(validated: ValidatedDestination, timeoutMs: number): Agent {
  const pinnedLookup = (
    hostname: string,
    lookupOptions: LookupOptions | undefined,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ): void => {
    const requestedHost = normalizeHostname(hostname);
    if (requestedHost !== validated.hostname) {
      callback(
        new SsrfBlockedError(
          'ssrf_blocked',
          `Unexpected hostname "${requestedHost}" during pinned socket connect`,
          validated.redactedUrl,
        ) as unknown as NodeJS.ErrnoException,
        '',
      );
      return;
    }

    if (lookupOptions?.all) {
      callback(
        null,
        validated.resolvedAddresses.map((entry) => ({
          address: entry.address,
          family: entry.family,
        })),
      );
      return;
    }

    callback(null, validated.pinnedAddress, validated.pinnedFamily);
  };

  return new Agent({
    connect: {
      lookup: pinnedLookup as never,
      autoSelectFamily: true,
      timeout: timeoutMs,
    },
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
  });
}
