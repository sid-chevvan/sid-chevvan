import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GH_USERNAME || "sid-chevvan";
const ORGS = (process.env.GH_ORGS || "IEXDevs")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;

if (!TOKEN) {
  console.error("Missing GH_TOKEN or GITHUB_TOKEN environment variable.");
  process.exit(1);
}

const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  "Content-Type": "application/json",
  "User-Agent": "sid-chevvan-profile-stats",
  Accept: "application/vnd.github+json",
};

const FEATURED_PROJECTS = [
  {
    name: "IEXDevs",
    url: "https://iexdevs.com",
    orgAggregate: "IEXDevs",
    description:
      "UT Austin student dev org shipping 4 live web apps, 3 Chrome extensions, and an npm package ([GitHub](https://github.com/IEXDevs)).",
  },
  {
    name: "bIDA",
    url: "https://bida.iexdevs.com",
    repo: "IEXDevs/bIDA",
    description:
      "Degree audit and 4-year planner for UT Austin + [Chrome Extension](https://chromewebstore.google.com/detail/betterida-connector/djplfpbpcmgdpcpejkaldmhmlcmfnapg) (**500+ installs**) backed by [`ut-data`](https://github.com/IEXDevs/ut-data) (49k courses, 255k grade distributions).",
  },
  {
    name: "UTMAX",
    url: "https://utmax.tech",
    repo: "IEXDevs/UTMAX",
    description:
      "Conflict-free UT schedule builder, [Chrome Extension](https://chromewebstore.google.com/detail/utmax/fdbaildkfgcbljnijofhbkgfdihnbico) (**1,000+ installs**), and [`@iexdevs/utmax-mcp`](https://www.npmjs.com/package/@iexdevs/utmax-mcp).",
  },
  {
    name: "UTMap",
    url: "https://utmap.app",
    repo: "IEXDevs/UTMap",
    description:
      "2D/3D UT Austin campus map with live 15s bus tracking across 173 buildings and 2,324 stops.",
  },
  {
    name: "BetterQuest",
    url: "https://betterquest.iexdevs.com",
    repo: "IEXDevs/BetterQuest",
    description:
      "Read-only [Chrome Extension](https://chromewebstore.google.com/detail/betterquest/haifocmambbdnmklhpjaclhehcmfhpoj) (**1,000+ installs**) and dashboard for UT Quest homework ([GitHub](https://github.com/IEXDevs/BetterQuest)).",
  },
  {
    name: "Atomize",
    url: "https://atomize0.iexdevs.com/status",
    repo: "IEXDevs/atomize0",
    description:
      "Centralized analytics, edge telemetry, and 1-minute synthetic uptime data platform for all IEXDevs apps on Cloudflare Workers + D1.",
  },
  {
    name: "Astronom",
    url: "https://astronom.tech",
    repo: "IEXDevs/HACKTX26",
    description:
      "Multi-agent workspace with isolated sandboxes, budget caps, and audit logs. 2nd Place NMC2, HackTX 2026 ([Devpost](https://devpost.com/software/astronom), [GitHub](https://github.com/IEXDevs/HACKTX26)).",
  },
  {
    name: "Maelstrom",
    url: "https://devpost.com/software/maelstrom",
    repo: "IEXDevs/maelstrom",
    description:
      "Budget-aware Solana AI agent platform with permissioned USDC spend and voice workflows (UBC 2026).",
  },
];

async function graphql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}: ${await res.text()}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

async function fetchJsonWithRetry(url, retries = 3) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, { headers: HEADERS });
    if (res.status === 200) {
      return await res.json();
    }
    if (res.status === 202 && attempt < retries) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (res.status === 204 || res.status === 404 || res.status === 403) {
      return null;
    }
  }
  return null;
}

function fmtInt(n) {
  return Math.round(n).toLocaleString("en-US");
}

function fmtCompact(n) {
  if (n >= 10_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return fmtInt(n);
}

function esc(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtShortDate(iso, includeYear = false) {
  const [y, m, d] = iso.split("-").map(Number);
  return includeYear ? `${MONTHS[m - 1]} ${d}, ${y}` : `${MONTHS[m - 1]} ${d}`;
}

function computeStreaks(allDays) {
  const byDate = new Map();
  for (const d of allDays) {
    byDate.set(d.date, Math.max(byDate.get(d.date) || 0, d.contributionCount));
  }
  const sorted = [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  const firstContrib = sorted.find((d) => d.count > 0)?.date || sorted[0]?.date || "";

  let longest = 0;
  let longestStart = "";
  let longestEnd = "";
  let run = 0;
  let runStart = "";

  for (const day of sorted) {
    if (day.count > 0) {
      if (run === 0) runStart = day.date;
      run++;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      run = 0;
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const upToToday = sorted.filter((d) => d.date <= todayIso);
  let idx = upToToday.length - 1;
  if (idx >= 0 && upToToday[idx].count === 0) {
    idx--;
  }
  let current = 0;
  let currentEnd = idx >= 0 ? upToToday[idx].date : "";
  let currentStart = currentEnd;
  while (idx >= 0 && upToToday[idx].count > 0) {
    current++;
    currentStart = upToToday[idx].date;
    idx--;
  }

  return {
    firstContribDate: firstContrib,
    currentStreak: current,
    currentRange: current > 0 ? `${fmtShortDate(currentStart)} - ${fmtShortDate(currentEnd)}` : "None",
    longestStreak: longest,
    longestRange: longest > 0 ? `${fmtShortDate(longestStart)} - ${fmtShortDate(longestEnd)}` : "None",
  };
}

async function collectStats() {
  const baseData = await graphql(`
    {
      viewer {
        login
        createdAt
        followers { totalCount }
        pullRequests { totalCount }
        mergedPRs: pullRequests(states: MERGED) { totalCount }
        issues { totalCount }
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
        repositories(
          first: 100
          ownerAffiliations: [OWNER, ORGANIZATION_MEMBER, COLLABORATOR]
          isFork: false
        ) {
          nodes {
            nameWithOwner
            isPrivate
            stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node { name color }
              }
            }
          }
        }
      }
    }
  `);

  const viewer = baseData.viewer;
  const startYear = new Date(viewer.createdAt).getUTCFullYear();
  const currentYear = new Date().getUTCFullYear();

  let totalContributions = 0;
  let totalCommits = 0;
  let totalReviews = 0;
  const allDays = [];

  for (let year = startYear; year <= currentYear; year++) {
    const from = `${year}-01-01T00:00:00Z`;
    const to = `${year}-12-31T23:59:59Z`;
    const yData = await graphql(
      `
      query($from: DateTime!, $to: DateTime!) {
        viewer {
          contributionsCollection(from: $from, to: $to) {
            totalCommitContributions
            restrictedContributionsCount
            totalPullRequestReviewContributions
            contributionCalendar {
              totalContributions
              weeks {
                contributionDays {
                  date
                  contributionCount
                }
              }
            }
          }
        }
      }
    `,
      { from, to }
    );
    const c = yData.viewer.contributionsCollection;
    totalContributions += c.contributionCalendar.totalContributions;
    totalCommits += c.totalCommitContributions + c.restrictedContributionsCount;
    totalReviews += c.totalPullRequestReviewContributions;
    for (const w of c.contributionCalendar.weeks) {
      for (const d of w.contributionDays) {
        allDays.push(d);
      }
    }
  }

  const streaks = computeStreaks(allDays);

  const monthBuckets = new Map();
  for (const week of viewer.contributionsCollection.contributionCalendar.weeks) {
    for (const day of week.contributionDays) {
      const ym = day.date.slice(0, 7);
      monthBuckets.set(ym, (monthBuckets.get(ym) || 0) + day.contributionCount);
    }
  }
  const monthlySeries = [...monthBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([ym, count]) => ({ ym, count }));

  const repoMap = new Map();
  for (const r of viewer.repositories.nodes) {
    repoMap.set(r.nameWithOwner, r);
  }

  for (const org of ORGS) {
    try {
      const orgData = await graphql(
        `
        query($org: String!) {
          organization(login: $org) {
            repositories(first: 100, isFork: false) {
              nodes {
                nameWithOwner
                isPrivate
                stargazerCount
                languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
                  edges {
                    size
                    node { name color }
                  }
                }
              }
            }
          }
        }
      `,
        { org }
      );
      for (const r of orgData.organization?.repositories?.nodes || []) {
        repoMap.set(r.nameWithOwner, r);
      }
    } catch (err) {
      console.warn(`Skipping org ${org}: ${err.message}`);
    }
  }

  const repos = [...repoMap.values()];
  let totalStars = 0;
  const langMap = new Map();

  for (const r of repos) {
    totalStars += r.stargazerCount || 0;
    for (const edge of r.languages?.edges || []) {
      const name = edge.node.name;
      const color = edge.node.color || "#818cf8";
      const prev = langMap.get(name) || { name, color, size: 0 };
      prev.size += edge.size;
      langMap.set(name, prev);
    }
  }

  let linesAdded = 0;
  let linesDeleted = 0;
  let contributorCommits = 0;
  const perRepo = new Map();

  const repoNames = repos.map((r) => r.nameWithOwner);
  await Promise.all(
    repoNames.map(async (fullName) => {
      const contributors = await fetchJsonWithRetry(
        `https://api.github.com/repos/${fullName}/stats/contributors`
      );
      let repoCommits = 0;
      let repoAdded = 0;
      let repoDeleted = 0;
      if (Array.isArray(contributors)) {
        for (const entry of contributors) {
          if (entry.author?.login?.toLowerCase() === USERNAME.toLowerCase()) {
            repoCommits += entry.total || 0;
            for (const week of entry.weeks || []) {
              repoAdded += week.a || 0;
              repoDeleted += week.d || 0;
            }
          }
        }
      }
      contributorCommits += repoCommits;
      linesAdded += repoAdded;
      linesDeleted += repoDeleted;
      perRepo.set(fullName, { commits: repoCommits, added: repoAdded, deleted: repoDeleted, prs: 0 });
    })
  );

  // Fetch PR counts for featured repos + IEXDevs org repos
  const prTargets = repoNames.filter(
    (name) =>
      name.startsWith("IEXDevs/") || FEATURED_PROJECTS.some((p) => p.repo === name)
  );
  for (const fullName of prTargets) {
    const data = await fetchJsonWithRetry(
      `https://api.github.com/search/issues?q=${encodeURIComponent(`repo:${fullName} is:pr author:${USERNAME}`)}`
    );
    const entry = perRepo.get(fullName) || { commits: 0, added: 0, deleted: 0, prs: 0 };
    entry.prs = data?.total_count ?? 0;
    perRepo.set(fullName, entry);
  }

  const sortedLangs = [...langMap.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 6);
  const totalLangBytes = [...langMap.values()].reduce((s, l) => s + l.size, 0);

  return {
    totalContributions,
    totalCommits: Math.max(totalCommits, contributorCommits),
    mergedPRs: viewer.mergedPRs.totalCount,
    totalPRs: viewer.pullRequests.totalCount,
    totalIssues: viewer.issues.totalCount,
    totalReviews,
    totalStars,
    totalRepos: repos.length,
    linesAdded,
    linesDeleted,
    perRepo,
    streaks,
    monthlySeries,
    languages: sortedLangs.map((l) => ({
      ...l,
      pct: totalLangBytes > 0 ? (l.size / totalLangBytes) * 100 : 0,
    })),
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

function renderProjectsTable(perRepo) {
  const rows = [
    "| Project | Description | Contributions |",
    "| :--- | :--- | :--- |",
  ];

  for (const proj of FEATURED_PROJECTS) {
    let added = 0;
    let prs = 0;
    let commits = 0;
    if (proj.orgAggregate) {
      for (const [name, stats] of perRepo.entries()) {
        if (name.startsWith(`${proj.orgAggregate}/`)) {
          added += stats.added;
          prs += stats.prs;
          commits += stats.commits;
        }
      }
    } else if (proj.repo && perRepo.has(proj.repo)) {
      const stats = perRepo.get(proj.repo);
      added = stats.added;
      prs = stats.prs;
      commits = stats.commits;
    }
    const statCell = `\`${fmtCompact(added)} lines // ${fmtInt(prs)} PRs // ${fmtInt(commits)} commits\``;
    rows.push(`| **[${proj.name}](${proj.url})** | ${proj.description} | ${statCell} |`);
  }

  return rows.join("\n");
}

function updateReadmeProjects(perRepo) {
  const readmePath = path.resolve(process.cwd(), "README.md");
  if (!fs.existsSync(readmePath)) return;
  const content = fs.readFileSync(readmePath, "utf8");
  const startTag = "<!-- PROJECTS:START -->";
  const endTag = "<!-- PROJECTS:END -->";
  const startIdx = content.indexOf(startTag);
  const endIdx = content.indexOf(endTag);
  if (startIdx === -1 || endIdx === -1) return;

  const table = renderProjectsTable(perRepo);
  const updated =
    content.slice(0, startIdx + startTag.length) +
    "\n" +
    table +
    "\n" +
    content.slice(endIdx);
  fs.writeFileSync(readmePath, updated, "utf8");
}

function renderStatsSvg(s) {
  const cards = [
    { label: "Contributions", value: fmtInt(s.totalContributions), sub: "all-time calendar", accent: "#818cf8" },
    { label: "Lines Added", value: `+${fmtCompact(s.linesAdded)}`, sub: `-${fmtCompact(s.linesDeleted)} removed`, accent: "#34d399" },
    { label: "Commits", value: fmtInt(s.totalCommits), sub: "all repositories", accent: "#60a5fa" },
    { label: "Pull Requests", value: fmtInt(s.mergedPRs), sub: `${fmtInt(s.totalPRs)} total opened`, accent: "#c084fc" },
    { label: "Stars Earned", value: fmtInt(s.totalStars), sub: `across ${s.totalRepos} repos`, accent: "#fbbf24" },
    { label: "Issues & Reviews", value: fmtInt(s.totalIssues + s.totalReviews), sub: `${s.totalIssues} issues / ${s.totalReviews} reviews`, accent: "#f472b6" },
  ];

  const colX = [20, 160, 300];
  const rowY = [54, 130];

  const cells = cards
    .map((c, i) => {
      const x = colX[i % 3];
      const y = rowY[Math.floor(i / 3)];
      return `
  <g transform="translate(${x}, ${y})">
    <rect width="128" height="64" rx="5" fill="#161b22" stroke="#30363d" stroke-width="1"/>
    <rect x="0" y="10" width="3" height="44" rx="1.5" fill="${c.accent}"/>
    <text x="12" y="21" font-size="10.5" font-weight="600" fill="#cbd5e1">${esc(c.label)}</text>
    <text x="12" y="42" font-size="18" font-weight="700" fill="#f8fafc">${esc(c.value)}</text>
    <text x="12" y="56" font-size="9.5" fill="#94a3b8">${esc(c.sub)}</text>
  </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="448" height="214" viewBox="0 0 448 214" fill="none">
  <style>
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  </style>
  <rect x="0.5" y="0.5" width="447" height="213" rx="6" fill="#0d1117" stroke="#30363d"/>
  <text x="20" y="32" font-size="14" font-weight="700" fill="#f8fafc" letter-spacing="0.2">GitHub Engineering Stats</text>
  <text x="428" y="32" font-size="10.5" fill="#94a3b8" text-anchor="end">Updated ${esc(s.updatedAt)}</text>${cells}
</svg>
`;
}

function renderLanguagesSvg(s) {
  const barWidth = 408;
  const totalShownPct = s.languages.reduce((acc, l) => acc + l.pct, 0) || 100;
  let cursor = 0;

  const segments = s.languages
    .map((l) => {
      const w = Math.max(4, (l.pct / totalShownPct) * barWidth);
      const seg = `<rect x="${cursor.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="14" fill="${esc(l.color)}"/>`;
      cursor += w;
      return seg;
    })
    .join("");

  const legend = s.languages
    .map((l, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = col === 0 ? 20 : 230;
      const y = 84 + row * 38;
      return `
  <g transform="translate(${x}, ${y})">
    <rect x="0" y="0" width="198" height="30" rx="5" fill="#161b22" stroke="#30363d" stroke-width="1"/>
    <rect x="10" y="10" width="10" height="10" rx="2" fill="${esc(l.color)}"/>
    <text x="28" y="19.5" font-size="12" font-weight="600" fill="#f8fafc">${esc(l.name)}</text>
    <text x="188" y="19.5" font-size="12" font-weight="600" fill="#cbd5e1" text-anchor="end">${l.pct.toFixed(1)}%</text>
  </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="448" height="214" viewBox="0 0 448 214" fill="none">
  <style>
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  </style>
  <rect x="0.5" y="0.5" width="447" height="213" rx="6" fill="#0d1117" stroke="#30363d"/>
  <text x="20" y="32" font-size="14" font-weight="700" fill="#f8fafc" letter-spacing="0.2">Top Languages</text>
  <defs>
    <clipPath id="lang-bar-clip">
      <rect x="0" y="0" width="${barWidth}" height="14" rx="4"/>
    </clipPath>
  </defs>
  <g transform="translate(20, 54)" clip-path="url(#lang-bar-clip)">
    <rect x="0" y="0" width="${barWidth}" height="14" fill="#161b22"/>
    ${segments}
  </g>${legend}
</svg>
`;
}

function renderStreakSvg(s) {
  const { firstContribDate, currentStreak, currentRange, longestStreak, longestRange } = s.streaks;
  const sinceLabel = firstContribDate ? `${fmtShortDate(firstContribDate, true)} - Present` : "All time";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="448" height="214" viewBox="0 0 448 214" fill="none">
  <style>
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  </style>
  <defs>
    <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#6366f1"/>
      <stop offset="50%" stop-color="#a78bfa"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="447" height="213" rx="6" fill="#0d1117" stroke="#30363d"/>

  <line x1="149" y1="30" x2="149" y2="184" stroke="#21262d" stroke-width="1"/>
  <line x1="299" y1="30" x2="299" y2="184" stroke="#21262d" stroke-width="1"/>

  <text x="74.5" y="96" font-size="28" font-weight="700" fill="#f8fafc" text-anchor="middle">${esc(fmtInt(s.totalContributions))}</text>
  <text x="74.5" y="124" font-size="12" font-weight="600" fill="#cbd5e1" text-anchor="middle">Total Contributions</text>
  <text x="74.5" y="146" font-size="10.5" fill="#94a3b8" text-anchor="middle">${esc(sinceLabel)}</text>

  <circle cx="224" cy="84" r="38" stroke="#1e293b" stroke-width="5" fill="#161b22"/>
  <circle cx="224" cy="84" r="38" stroke="url(#ring-grad)" stroke-width="5" stroke-linecap="round" fill="none"/>
  <text x="224" y="94" font-size="28" font-weight="800" fill="#f8fafc" text-anchor="middle">${esc(String(currentStreak))}</text>
  <text x="224" y="146" font-size="12.5" font-weight="700" fill="#a78bfa" text-anchor="middle">Current Streak</text>
  <text x="224" y="166" font-size="10.5" fill="#94a3b8" text-anchor="middle">${esc(currentRange)}</text>

  <text x="373.5" y="96" font-size="28" font-weight="700" fill="#f8fafc" text-anchor="middle">${esc(String(longestStreak))}</text>
  <text x="373.5" y="124" font-size="12" font-weight="600" fill="#cbd5e1" text-anchor="middle">Longest Streak</text>
  <text x="373.5" y="146" font-size="10.5" fill="#94a3b8" text-anchor="middle">${esc(longestRange)}</text>
</svg>
`;
}

function renderActivitySvg(s) {
  const data = s.monthlySeries || [];
  const padL = 22;
  const padR = 40;
  const padT = 52;
  const padB = 32;
  const chartW = 448 - padL - padR;
  const chartH = 214 - padT - padB;

  const rawMax = Math.max(...data.map((d) => d.count), 10);
  const step = rawMax <= 100 ? 25 : rawMax <= 400 ? 100 : 200;
  const yMax = Math.ceil(rawMax / step) * step;
  const baseY = padT + chartH;

  const pts = data.map((d, i) => {
    const x = padL + (data.length > 1 ? (i / (data.length - 1)) * chartW : chartW / 2);
    const y = Math.min(baseY, padT + chartH - (d.count / yMax) * chartH);
    return { x, y, ...d };
  });

  let lineD = "";
  if (pts.length > 0) {
    lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = ((p0.x + p1.x) / 2).toFixed(1);
      lineD += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
  }
  const areaD =
    pts.length > 0
      ? `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
      : "";

  const ticks = 4;
  const gridLines = [];
  for (let i = 0; i <= ticks; i++) {
    const val = Math.round((yMax / ticks) * i);
    const y = padT + chartH - (i / ticks) * chartH;
    gridLines.push(
      `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + chartW}" y2="${y.toFixed(1)}" stroke="#21262d" stroke-width="1"/>` +
        `<text x="${padL + chartW + 8}" y="${(y + 3.5).toFixed(1)}" font-size="9.5" fill="#94a3b8">${val}</text>`
    );
  }

  const xLabels = pts
    .filter((_, i) => i % 2 === 0 || i === pts.length - 1)
    .map((p) => {
      const [yy, mm] = p.ym.split("-");
      return `<text x="${p.x.toFixed(1)}" y="${baseY + 17}" font-size="9.5" fill="#94a3b8" text-anchor="middle">${yy.slice(2)}/${mm}</text>`;
    })
    .join("");

  const dots = pts
    .filter((p) => p.count > 0)
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.8" fill="#0d1117" stroke="#38bdf8" stroke-width="1.8"/>`
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="448" height="214" viewBox="0 0 448 214" fill="none">
  <style>
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
  </style>
  <defs>
    <linearGradient id="area-grad" x1="0" y1="${padT}" x2="0" y2="${baseY}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.45"/>
      <stop offset="60%" stop-color="#6366f1" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="#6366f1" stop-opacity="0.02"/>
    </linearGradient>
    <linearGradient id="line-grad" x1="${padL}" y1="0" x2="${padL + chartW}" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#6366f1"/>
      <stop offset="55%" stop-color="#a78bfa"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="447" height="213" rx="6" fill="#0d1117" stroke="#30363d"/>
  <text x="20" y="32" font-size="14" font-weight="700" fill="#f8fafc" letter-spacing="0.2">Contributions (Last 12 Months)</text>
  <text x="428" y="32" font-size="10.5" fill="#94a3b8" text-anchor="end">Peak: ${esc(fmtInt(rawMax))}/mo</text>
  ${gridLines.join("\n  ")}
  <path d="${areaD}" fill="url(#area-grad)"/>
  <path d="${lineD}" stroke="url(#line-grad)" stroke-width="2.4" fill="none" stroke-linecap="round"/>
  ${dots}
  ${xLabels}
</svg>
`;
}

async function main() {
  const stats = await collectStats();
  const outDir = path.resolve(process.cwd(), "assets");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "stats.svg"), renderStatsSvg(stats), "utf8");
  fs.writeFileSync(path.join(outDir, "languages.svg"), renderLanguagesSvg(stats), "utf8");
  fs.writeFileSync(path.join(outDir, "streak.svg"), renderStreakSvg(stats), "utf8");
  fs.writeFileSync(path.join(outDir, "activity.svg"), renderActivitySvg(stats), "utf8");
  updateReadmeProjects(stats.perRepo);
  console.log("Updated SVGs and README.md projects table.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
