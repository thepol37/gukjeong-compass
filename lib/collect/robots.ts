// Design Ref: §7 / PLAN 작업 4 — 언론사 사이트의 robots.txt(로봇 출입 규칙)를 존중한다.
// 사이트가 "읽지 말라"고 한 주소는 읽지 않고, 읽을 수 없는 기사는 "본문 확인 안 됨"으로 둔다.
//
// 규칙(RFC 9309 를 따름):
//   - 우리 로봇 이름이 적힌 묶음이 있으면 그 묶음, 없으면 `User-agent: *` 묶음을 쓴다.
//   - Allow 와 Disallow 가 겹치면 더 긴(구체적인) 규칙이 이긴다. 길이가 같으면 Allow 가 이긴다.
//   - robots.txt 가 없으면(404 등 4xx) 모두 허용, 서버 오류(5xx)나 접속 실패면 "읽지 않는다".

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

/** robots.txt 글에서 우리 로봇(agentName)에게 적용되는 규칙을 뽑는다. */
export function parseRobots(text: string, agentName: string): RobotsRules {
  const agent = agentName.toLowerCase();
  type Group = { agents: string[]; allow: string[]; disallow: string[] };
  const groups: Group[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();

    if (key === "user-agent") {
      // User-agent 줄이 연달아 나오면 같은 묶음이다.
      if (!cur || !lastWasAgent) {
        cur = { agents: [], allow: [], disallow: [] };
        groups.push(cur);
      }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === "allow" && value) cur.allow.push(value);
    if (key === "disallow" && value) cur.disallow.push(value); // 빈 Disallow 는 "모두 허용"이라 무시
  }

  // 우리 이름이 들어간 묶음(이름 일부가 겹쳐도 인정) → 없으면 * 묶음
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  return {
    allow: chosen.flatMap((g) => g.allow),
    disallow: chosen.flatMap((g) => g.disallow),
  };
}

/** robots.txt 의 경로 규칙(* 와 $ 지원)을 정규식으로 바꾼다. */
function patternToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+?^{}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\$$/, "$");
  return new RegExp("^" + escaped);
}

/** 규칙에 따라 이 경로(path+query)를 읽어도 되는지 */
export function isPathAllowed(rules: RobotsRules, pathWithQuery: string): boolean {
  let bestAllow = -1;
  let bestDisallow = -1;
  for (const p of rules.allow) if (patternToRegExp(p).test(pathWithQuery)) bestAllow = Math.max(bestAllow, p.length);
  for (const p of rules.disallow) if (patternToRegExp(p).test(pathWithQuery)) bestDisallow = Math.max(bestDisallow, p.length);
  if (bestDisallow === -1) return true;
  return bestAllow >= bestDisallow; // 길이가 같으면 Allow 가 이긴다
}

/** robots.txt 를 가져오는 방법 (실제 접속과 시험용 가짜를 바꿔 끼울 수 있게 분리) */
export type RobotsFetcher = (robotsUrl: string) => Promise<{ status: number; text: string }>;

export type RobotsVerdict = { allowed: true } | { allowed: false; reason: string };

/** 같은 사이트의 robots.txt 는 한 번만 가져오도록 기억해 둔다. */
export type RobotsCache = Map<string, Promise<RobotsRules | { unreadable: string }>>;

/** 이 주소를 읽어도 되는지 robots.txt 로 확인한다. */
export async function checkRobots(
  url: URL,
  agentName: string,
  fetcher: RobotsFetcher,
  cache: RobotsCache,
): Promise<RobotsVerdict> {
  const origin = url.origin;
  let pending = cache.get(origin);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetcher(`${origin}/robots.txt`);
        if (res.status >= 500) return { unreadable: `robots.txt 서버 오류(${res.status})` };
        if (res.status >= 400) return { allow: [], disallow: [] }; // 규칙 파일이 없음 → 모두 허용
        return parseRobots(res.text, agentName);
      } catch {
        return { unreadable: "robots.txt 에 접속하지 못함" };
      }
    })();
    cache.set(origin, pending);
  }
  const rules = await pending;
  if ("unreadable" in rules) return { allowed: false, reason: rules.unreadable };
  return isPathAllowed(rules, url.pathname + url.search)
    ? { allowed: true }
    : { allowed: false, reason: "사이트가 로봇 접근을 금지함(robots.txt)" };
}
