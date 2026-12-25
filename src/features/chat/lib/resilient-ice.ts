// Public fallback for direct connections. Only the authenticated call-session
// response provides temporary TURN credentials.
import type { IceConfig } from '../types';

// ── Public STUN servers ───────────────────────────────────────────────────────
// Grouped so the browser sends parallel binding requests to all of them.
// Diversity: Google, Cloudflare, Mozilla, German telcos, Canadian VoIP,
//            independent operators, open-source projects, French/Dutch ISPs.
// Every STUN URL has an explicit :port — modern Chrome rejects entries
// without a port as "Invalid hostname format" when constructing RTCPeerConnection.
const STUN_SERVERS: RTCIceServer[] = [
  // Tier-1 CDNs (widely reachable, also widely targeted by censors)
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: ['stun:stun.cloudflare.com:3478'] },

  // sipgate.de — Deutsche Telekom AG network, Germany
  { urls: ['stun:stun.sipgate.net:3478'] },

  // stunprotocol.org — community-maintained, anycast nodes
  { urls: ['stun:stun.stunprotocol.org:3478'] },

  // Nextcloud — EU-based open-source, hosted independently
  { urls: ['stun:stun.nextcloud.com:443'] },

  // ippi.fr — France, independent VoIP operator
  { urls: ['stun:stun.ippi.fr:3478'] },
];

// ── Exported config ───────────────────────────────────────────────────────────
export const RESILIENT_ICE_CONFIG: IceConfig = {
  iceServers: STUN_SERVERS,
  iceTransportPolicy: 'all',
  iceCandidatePoolSize: 8,
  // Force all media through a single ICE transport (audio + video share one
  // DTLS connection). Reduces the number of candidate pairs ICE must check
  // and avoids the case where one component connects but the other doesn't.
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
};

// ── Selector used by chat.ts DEFAULT_ICE_CONFIG ────────────────────────────
export function selectIceConfig(): IceConfig {
  return RESILIENT_ICE_CONFIG;
}
