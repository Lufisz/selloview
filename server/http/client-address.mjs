// Behind a proxy, the visitor's address comes from the header the operator trusts.
import net from 'node:net';
import { logEvent } from '../log.mjs';
import { singleHeaderValue } from './static-files.mjs';

const IPV6_GROUP_COUNT = 8;
// ceiling: a client that holds more than a /64 can still rotate, upgrade: count a shorter prefix
const NETWORK_GROUP_COUNT = 4;
const IPV4_MAPPED_MARKER = 0xffff;
// Seeing one of these without a trusted header means every visitor is counted as the proxy.
const PROXY_HEADERS = ['x-forwarded-for', 'x-real-ip'];

/** The eight 16-bit groups of an IPv6 address that already passed net.isIPv6. */
function ipv6Groups(address) {
  const withoutZone = address.split('%')[0];
  const lastColon = withoutZone.lastIndexOf(':');
  const tail = withoutZone.slice(lastColon + 1);
  let text = withoutZone;
  if (tail.includes('.')) {
    // An IPv4 tail such as ::ffff:203.0.113.5 stands for its last two groups.
    const [first, second, third, fourth] = tail.split('.').map(Number);
    const toGroup = (high, low) => ((high << 8) | low).toString(16);
    text = `${withoutZone.slice(0, lastColon + 1)}${toGroup(first, second)}:${toGroup(third, fourth)}`;
  }
  const [head, rest] = text.split('::');
  const headGroups = head === '' ? [] : head.split(':');
  const restGroups = rest === undefined || rest === '' ? [] : rest.split(':');
  const missing = rest === undefined ? 0 : IPV6_GROUP_COUNT - headGroups.length - restGroups.length;
  return [...headGroups, ...new Array(missing).fill('0'), ...restGroups].map((group) =>
    parseInt(group, 16),
  );
}

/** An IPv6 address counts by its /64, because one customer holds a whole /64. */
export function networkOf(address) {
  if (!net.isIPv6(address)) return address;
  const groups = ipv6Groups(address);
  const isIpv4Mapped =
    groups.slice(0, 5).every((group) => group === 0) && groups[5] === IPV4_MAPPED_MARKER;
  if (isIpv4Mapped) {
    return `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
  }
  const network = groups.slice(0, NETWORK_GROUP_COUNT).map((group) => group.toString(16));
  return `${network.join(':')}::`;
}

/** Returns a function from a request to the network its visitor is counted under. */
export function createClientAddress({ trustedIpHeader, log = logEvent }) {
  let hasWarned = false;

  function warnOnceAboutProxy(request) {
    const seen = PROXY_HEADERS.find((name) => request.headers[name] !== undefined);
    if (hasWarned || seen === undefined) return;
    hasWarned = true;
    // Header names only: the values are addresses of visitors.
    log('proxy_header_not_trusted', {
      seen,
      trusted: trustedIpHeader === '' ? null : trustedIpHeader,
    });
  }

  return function clientAddress(request) {
    if (trustedIpHeader !== '') {
      const forwarded = singleHeaderValue(request.rawHeaders, trustedIpHeader);
      if (forwarded !== null && net.isIP(forwarded) !== 0) return networkOf(forwarded);
    }
    warnOnceAboutProxy(request);
    return networkOf(request.socket.remoteAddress ?? '');
  };
}
