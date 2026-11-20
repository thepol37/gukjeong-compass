// Design Ref: §7 Security — 서버가 남이 알려 준 주소를 읽을 때 "사내망·내 컴퓨터 같은 내부 주소"로
// 가지 못하게 막는다. (SSRF 방어: 기사 링크가 내부 주소를 가리키도록 꾸며질 수 있기 때문)
//
// 막는 것: http/https 가 아닌 주소, 아이디·비밀번호가 들어간 주소, 80/443 이 아닌 포트,
//          localhost·내부 IP·링크 로컬·멀티캐스트 등 공개 인터넷이 아닌 주소(IPv4·IPv6 모두)
// 알려진 한계: 주소를 검사한 뒤 실제 접속까지의 짧은 사이에 DNS 응답이 바뀌는 공격(DNS rebinding)은
//              막지 못한다. 접속 직전에 다시 검사하고, 리다이렉트마다 검사해 위험을 줄인다.

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

/** 주소를 읽지 못한 이유 (화면·기록에 그대로 보여 줄 수 있는 한국어) */
export class SafeFetchError extends Error {
  constructor(
    public readonly reason: string,
    detail?: string,
  ) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = "SafeFetchError";
  }
}

/** 호스트 이름을 IP 목록으로 바꾸는 함수 (시험할 때 가짜로 바꿔 끼울 수 있게 분리) */
export type LookupFn = (hostname: string) => Promise<{ address: string; family: number }[]>;

export const defaultLookup: LookupFn = (hostname) => dnsLookup(hostname, { all: true });

/** IPv4 주소(점 4개)가 공개 인터넷이 아닌 범위인지 */
function isPrivateIPv4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  if (a === 0) return true; // 0.0.0.0/8 (이 네트워크)
  if (a === 10) return true; // 10.0.0.0/8 (사설)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (통신사 공유 주소)
  if (a === 127) return true; // 127.0.0.0/8 (내 컴퓨터)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (링크 로컬, 클라우드 메타데이터 주소 포함)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (사설)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (사설)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (시험용)
  if (a >= 224) return true; // 224.0.0.0 이상: 멀티캐스트·예약·브로드캐스트
  return false;
}

/** IPv6 주소를 8칸(16비트씩)의 숫자로 풀어 쓴다. 풀 수 없으면 null */
function expandIPv6(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0]; // 존 번호(%eth0) 제거
  // 끝이 IPv4 모양(::ffff:1.2.3.4)이면 16비트 두 칸으로 바꾼다.
  const v4 = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const n = v4.slice(1).map(Number);
    if (n.some((x) => x > 255)) return null;
    s = s.slice(0, v4.index) + ((n[0] << 8) | n[1]).toString(16) + ":" + ((n[2] << 8) | n[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => parseInt(g, 16));
  return nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff) ? null : nums;
}

/** IPv6 주소가 공개 인터넷이 아닌 범위인지 */
function isPrivateIPv6(ip: string): boolean {
  const g = expandIPv6(ip);
  if (!g) return true; // 해석할 수 없으면 안전하게 막는다
  if (g.every((n) => n === 0)) return true; // :: (미지정)
  if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1 (내 컴퓨터)
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 (사설)
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 (링크 로컬)
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 (멀티캐스트)
  // ::ffff:a.b.c.d (IPv4 를 IPv6 모양으로 감싼 주소) → 안의 IPv4 를 검사한다
  if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
    return isPrivateIPv4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  // 64:ff9b::/96 (NAT64: IPv6 전용 네트워크가 IPv4 사이트에 접속할 때 쓰는 주소). 마지막 32비트가 진짜 IPv4 주소다.
  // 대역을 통째로 막으면 IPv6 전용 환경에서 공개 사이트도 못 읽으므로, 안에 든 IPv4 가 공개 주소인지 본다.
  if (g[0] === 0x64 && g[1] === 0xff9b) {
    if (g.slice(2, 6).every((n) => n === 0)) {
      return isPrivateIPv4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
    }
    return true; // 64:ff9b:1::/48 같은 지역용 변환 대역은 막는다
  }
  return false;
}

/** IP 주소 하나가 공개 인터넷이 아닌 범위(내부·예약 주소)인지 */
export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPrivateIPv4(ip);
  if (family === 6) return isPrivateIPv6(ip);
  return true; // IP 모양이 아니면 안전하게 막는다
}

/**
 * 읽어도 되는 주소인지 검사하고, 통과하면 해석된 URL 을 돌려준다.
 * 통과하지 못하면 SafeFetchError 를 던진다.
 */
export async function assertPublicUrl(raw: string, lookup: LookupFn = defaultLookup): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError("주소 거부", "주소 형식이 올바르지 않음");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new SafeFetchError("주소 거부", "http/https 가 아님");
  if (url.username || url.password) throw new SafeFetchError("주소 거부", "주소에 아이디·비밀번호가 들어 있음");
  if (url.port && url.port !== "80" && url.port !== "443") throw new SafeFetchError("주소 거부", "허용되지 않는 포트");

  // 대괄호가 붙은 IPv6 주소는 벗긴다. ("[::1]" → "::1")
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new SafeFetchError("주소 거부", "내부 주소");
  }

  if (isIP(host)) {
    if (isPrivateIp(host)) throw new SafeFetchError("주소 거부", "내부 주소");
    return url;
  }

  let addrs: { address: string; family: number }[];
  try {
    addrs = await lookup(host);
  } catch {
    throw new SafeFetchError("접속 실패", "도메인을 찾을 수 없음");
  }
  if (addrs.length === 0) throw new SafeFetchError("접속 실패", "도메인을 찾을 수 없음");
  // 하나라도 내부 주소로 이어지면 막는다. (공개·내부 주소를 섞어 속이는 경우 대비)
  if (addrs.some((a) => isPrivateIp(a.address))) throw new SafeFetchError("주소 거부", "내부 주소로 이어지는 도메인");
  return url;
}
