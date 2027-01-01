import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = process.env.GITHUB_USERNAME || 'Sadik47x';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(__dirname, '..', 'assets');
fs.mkdirSync(ASSETS_DIR, { recursive: true });

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapText(text, maxChars, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);

  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > maxChars - 3 ? `${last.slice(0, maxChars - 3)}...` : `${last}...`;
  }
  return lines;
}

function formatShortDate(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number.parseInt(m, 10) - 1;
  return `${months[monthIdx] || m} ${Number.parseInt(d, 10)}`;
}

async function fetchGitHubGraphQL() {
  if (!TOKEN) {
    throw new Error('Missing GITHUB_TOKEN / GH_TOKEN environment variable');
  }

  const query = `
    query($login: String!) {
      user(login: $login) {
        repositories(privacy: PUBLIC, ownerAffiliations: OWNER, first: 100) {
          totalCount
          nodes {
            name
            description
            stargazerCount
            forkCount
            primaryLanguage { name color }
            pushedAt
          }
        }
        followers { totalCount }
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
      }
    }
  `;

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Sadik47x-Profile-Generator',
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error ${res.status}: ${await res.text()}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data.user;
}

function computeStreaks(days) {
  let bestLen = 0;
  let bestStart = '';
  let bestEnd = '';
  let runLen = 0;
  let runStart = '';

  for (const day of days) {
    if (day.contributionCount > 0) {
      if (runLen === 0) runStart = day.date;
      runLen += 1;
      if (runLen >= bestLen) {
        bestLen = runLen;
        bestStart = runStart;
        bestEnd = day.date;
      }
    } else {
      runLen = 0;
    }
  }

  // Current streak: include today if >0, otherwise anchor from yesterday if active.
  let curLen = 0;
  let curStart = '';
  let curEnd = '';
  let idx = days.length - 1;
  if (idx >= 0 && days[idx].contributionCount === 0 && idx - 1 >= 0 && days[idx - 1].contributionCount > 0) {
    idx -= 1;
  }
  if (idx >= 0 && days[idx].contributionCount > 0) {
    curEnd = days[idx].date;
    while (idx >= 0 && days[idx].contributionCount > 0) {
      curLen += 1;
      curStart = days[idx].date;
      idx -= 1;
    }
  }

  return {
    current: curLen,
    currentRange: curLen > 0 ? `${formatShortDate(curStart)} - ${formatShortDate(curEnd)}` : 'Start today',
    longest: bestLen,
    longestRange: bestLen > 0 ? `${formatShortDate(bestStart)} - ${formatShortDate(bestEnd)}` : 'No streak yet',
  };
}

function renderStatsBar({ repoCount, totalContributions, longestStreak }) {
  const pills = [
    { label: 'REPOSITORIES', value: String(repoCount) },
    { label: '1Y COMMITS', value: String(totalContributions) },
    { label: 'BEST STREAK', value: `${longestStreak}d` },
  ];

  const pillWidth = 195;
  const gap = 16;
  const totalWidth = pills.length * pillWidth + (pills.length - 1) * gap;
  const startX = (820 - totalWidth) / 2;

  const items = pills
    .map((pill, i) => {
      const x = startX + i * (pillWidth + gap);
      const splitX = x + 132;
      return `
      <g>
        <rect x="${x}" y="4" width="${pillWidth}" height="34" rx="4" fill="#111116" stroke="#27272A" stroke-width="1"/>
        <path d="M ${x + 4} 4 H ${splitX} L ${splitX - 8} 38 H ${x + 4} Q ${x} 38 ${x} 34 V 8 Q ${x} 4 ${x + 4} 4 Z" fill="#DC2626"/>
        <text x="${x + 64}" y="25" text-anchor="middle" fill="#FFFFFF" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="11.5" font-weight="800" letter-spacing="0.8">${esc(pill.label)}</text>
        <text x="${splitX + (pillWidth - 132) / 2}" y="26" text-anchor="middle" fill="#F4F4F5" font-family="Consolas, 'JetBrains Mono', monospace" font-size="13.5" font-weight="700">${esc(pill.value)}</text>
      </g>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="42" viewBox="0 0 820 42">
${items}
</svg>`;
}

function buildSmoothPath(points, minY, maxY) {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  const clampY = (y) => Math.max(minY, Math.min(maxY, y));
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i === 0 ? i : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 < points.length ? i + 2 : i + 1];

    if (p1.contributionCount === 0 && p2.contributionCount === 0) {
      d += ` L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
      continue;
    }

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function renderContributionsGraph(days) {
  const recent = days.slice(-30);
  const W = 820;
  const H = 250;
  const pad = { top: 46, right: 26, bottom: 38, left: 48 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const maxVal = Math.max(5, ...recent.map((d) => d.contributionCount));
  const yMax = Math.ceil(maxVal * 1.15);

  const coords = recent.map((day, idx) => {
    const x = pad.left + (recent.length === 1 ? innerW / 2 : (idx / (recent.length - 1)) * innerW);
    const y = pad.top + innerH - (day.contributionCount / yMax) * innerH;
    return { x, y, ...day };
  });

  const linePath = buildSmoothPath(coords, pad.top, pad.top + innerH);
  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${(pad.top + innerH).toFixed(1)} L ${first.x.toFixed(1)} ${(pad.top + innerH).toFixed(1)} Z`;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => ({
    val: Math.round(yMax * r),
    y: pad.top + innerH - r * innerH,
  }));

  const gridLines = yTicks
    .map(
      (t) => `
    <line x1="${pad.left}" y1="${t.y.toFixed(1)}" x2="${W - pad.right}" y2="${t.y.toFixed(1)}" stroke="#1F242D" stroke-dasharray="3 3" stroke-width="1"/>
    <text x="${pad.left - 10}" y="${(t.y + 4).toFixed(1)}" text-anchor="end" fill="#71717A" font-family="Consolas, monospace" font-size="11">${t.val}</text>`
    )
    .join('\n');

  const xLabels = coords
    .filter((_, idx) => idx % 5 === 0 || idx === coords.length - 1)
    .map((pt) => {
      const label = pt.date.slice(5);
      return `<text x="${pt.x.toFixed(1)}" y="${H - 14}" text-anchor="middle" fill="#71717A" font-family="Consolas, monospace" font-size="10.5">${esc(label)}</text>`;
    })
    .join('\n');

  const dots = coords
    .map((pt) => {
      if (pt.contributionCount === 0) return '';
      return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3.4" fill="#FFFFFF" stroke="#DC2626" stroke-width="2"/>`;
    })
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="crimsonArea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#DC2626" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="#DC2626" stop-opacity="0.02"/>
    </linearGradient>
  </defs>
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="8" fill="#0D1117" stroke="#DC2626" stroke-width="1.5"/>
  <text x="${W / 2}" y="27" text-anchor="middle" fill="#F4F4F5" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="13.5" font-weight="700" letter-spacing="0.4">Contribution Activity (Last 30 Days)</text>
  ${gridLines}
  <path d="${areaPath}" fill="url(#crimsonArea)"/>
  <path d="${linePath}" fill="none" stroke="#EF4444" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  ${dots}
  ${xLabels}
</svg>`;
}

function renderFeaturedRepoCard(repo) {
  const W = 415;
  const H = 142;
  const descLines = wrapText(
    repo.description ||
      'Native Android music player with dual-deck crossmix, 10-band EQ, and synced lyrics.',
    48,
    2
  );
  const langName = repo.primaryLanguage?.name || 'Kotlin';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="8" fill="#DC2626" stroke="#EF4444" stroke-width="1.5"/>
  <path d="M ${W - 118} 1 H ${W - 8} Q ${W - 1} 1 ${W - 1} 8 V 28 H ${W - 104} Z" fill="#0B0B0F"/>
  <text x="${W - 56}" y="19" text-anchor="middle" fill="#FFFFFF" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="10" font-weight="800" letter-spacing="1">SPOTLIGHT</text>
  <g transform="translate(18, 22)">
    <path d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8Z" fill="#FFFFFF"/>
  </g>
  <text x="42" y="34" fill="#FFFFFF" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="16" font-weight="800">${esc(repo.name)}</text>
  <text x="18" y="62" fill="#FEE2E2" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="12.5">${esc(descLines[0] || '')}</text>
  <text x="18" y="81" fill="#FEE2E2" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="12.5">${esc(descLines[1] || '')}</text>
  <circle cx="23" cy="117" r="5" fill="#0B0B0F"/>
  <text x="34" y="121" fill="#FFFFFF" font-family="Consolas, monospace" font-size="11.5" font-weight="700">${esc(langName)}</text>
  <text x="${W - 18}" y="121" text-anchor="end" fill="#FECACA" font-family="Consolas, monospace" font-size="11">★ ${repo.stargazerCount}   ⑂ ${repo.forkCount}</text>
</svg>`;
}

function renderStreakCard({ totalContributions, firstDate, streak }) {
  const W = 415;
  const H = 172;
  const colW = W / 3;
  const rangeText = 'Past 12 Months';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="8" fill="#0D1117" stroke="#DC2626" stroke-width="1.5"/>
  <line x1="${colW}" y1="22" x2="${colW}" y2="${H - 22}" stroke="#27272A" stroke-width="1"/>
  <line x1="${colW * 2}" y1="22" x2="${colW * 2}" y2="${H - 22}" stroke="#27272A" stroke-width="1"/>

  <text x="${colW * 0.5}" y="58" text-anchor="middle" fill="#FFFFFF" font-family="Consolas, 'JetBrains Mono', monospace" font-size="28" font-weight="800">${totalContributions}</text>
  <text x="${colW * 0.5}" y="92" text-anchor="middle" fill="#F4F4F5" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="12" font-weight="700">Total Commits</text>
  <text x="${colW * 0.5}" y="114" text-anchor="middle" fill="#71717A" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="10.5">${esc(rangeText)}</text>

  <circle cx="${colW * 1.5}" cy="58" r="32" fill="none" stroke="#DC2626" stroke-width="4.5"/>
  <circle cx="${colW * 1.5}" cy="26" r="6" fill="#0D1117"/>
  <path d="M ${colW * 1.5} 18 C ${colW * 1.5 + 4} 22, ${colW * 1.5 + 5} 27, ${colW * 1.5} 30 C ${colW * 1.5 - 5} 27, ${colW * 1.5 - 4} 22, ${colW * 1.5} 18 Z" fill="#EF4444"/>
  <text x="${colW * 1.5}" y="66" text-anchor="middle" fill="#FFFFFF" font-family="Consolas, 'JetBrains Mono', monospace" font-size="25" font-weight="800">${streak.current}</text>
  <text x="${colW * 1.5}" y="116" text-anchor="middle" fill="#EF4444" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="12.5" font-weight="800">Current Streak</text>
  <text x="${colW * 1.5}" y="138" text-anchor="middle" fill="#71717A" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="10.5">${esc(streak.currentRange)}</text>

  <text x="${colW * 2.5}" y="58" text-anchor="middle" fill="#FFFFFF" font-family="Consolas, 'JetBrains Mono', monospace" font-size="28" font-weight="800">${streak.longest}</text>
  <text x="${colW * 2.5}" y="92" text-anchor="middle" fill="#F4F4F5" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="12" font-weight="700">Longest Streak</text>
  <text x="${colW * 2.5}" y="114" text-anchor="middle" fill="#71717A" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="10.5">${esc(streak.longestRange)}</text>
</svg>`;
}

function renderProjectCard({ name, summary, stack, lang, langColor, tag }) {
  const W = 400;
  const H = 138;
  const lines = wrapText(summary, 50, 2);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="8" fill="#0D1117" stroke="#27272A" stroke-width="1.2"/>
  <path d="M 1 9 Q 1 1 9 1 H 6 V ${H - 1} H 9 Q 1 ${H - 1} 1 ${H - 9} Z" fill="#DC2626"/>
  <text x="20" y="31" fill="#FFFFFF" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="15.5" font-weight="800">${esc(name)}</text>
  <rect x="${W - 96}" y="14" width="80" height="20" rx="4" fill="#18181B" stroke="#DC2626" stroke-width="1"/>
  <text x="${W - 56}" y="27.5" text-anchor="middle" fill="#FCA5A5" font-family="Consolas, monospace" font-size="10" font-weight="700">${esc(tag)}</text>
  <text x="20" y="57" fill="#A1A1AA" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="12">${esc(lines[0] || '')}</text>
  <text x="20" y="75" fill="#A1A1AA" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="12">${esc(lines[1] || '')}</text>
  <text x="20" y="114" fill="#71717A" font-family="Consolas, monospace" font-size="10.5">${esc(stack)}</text>
  <circle cx="${W - 88}" cy="110" r="4.5" fill="${esc(langColor)}"/>
  <text x="${W - 78}" y="114" fill="#E4E4E7" font-family="Consolas, monospace" font-size="11" font-weight="700">${esc(lang)}</text>
</svg>`;
}

function renderSectionHeader(title, width = 260) {
  const H = 56;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">
  <polygon points="18,14 ${width - 14},8 ${width - 28},48 8,52" fill="#0B0B0F" stroke="#FFFFFF" stroke-width="2.5"/>
  <polygon points="10,4 ${width * 0.44},2 ${width * 0.40},18 6,19" fill="#DC2626"/>
  <text x="16" y="14" fill="#FFFFFF" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="8.5" font-weight="800" letter-spacing="1.1">SADIK47X</text>
  <polygon points="${width - 36},26 ${width - 4},18 ${width - 16},44" fill="#FFFFFF"/>
  <text x="${width / 2 - 4}" y="37" text-anchor="middle" fill="#FFFFFF" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="17" font-weight="900" letter-spacing="0.4">${esc(title)}</text>
</svg>`;
}

function renderCautionAccent() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="136" height="86" viewBox="0 0 136 86">
  <g transform="rotate(-14 68 43)">
    <polygon points="14,22 122,16 114,68 20,72" fill="#0B0B0F" stroke="#FFFFFF" stroke-width="2.5"/>
    <polygon points="22,28 112,24 106,60 26,64" fill="#DC2626"/>
    <text x="68" y="49" text-anchor="middle" fill="#FFFFFF" font-family="Consolas, 'JetBrains Mono', monospace" font-size="18" font-weight="900">&lt;/&gt;</text>
  </g>
</svg>`;
}

async function main() {
  const user = await fetchGitHubGraphQL();
  const weeks = user.contributionsCollection.contributionCalendar.weeks;
  const days = weeks.flatMap((w) => w.contributionDays);
  const streak = computeStreaks(days);

  const reposByName = new Map(user.repositories.nodes.map((r) => [r.name, r]));
  const spotlightRaw = reposByName.get('Songly');
  const spotlight = {
    name: spotlightRaw?.name || 'Songly',
    description:
      spotlightRaw?.description ||
      'Native Android music player with dual-deck crossmix, 10-band EQ, and synced lyrics.',
    stargazerCount: spotlightRaw?.stargazerCount ?? 0,
    forkCount: spotlightRaw?.forkCount ?? 0,
    primaryLanguage: spotlightRaw?.primaryLanguage || { name: 'Kotlin', color: '#7F52FF' },
  };

  fs.writeFileSync(
    path.join(ASSETS_DIR, 'stats-bar.svg'),
    renderStatsBar({
      repoCount: user.repositories.totalCount,
      totalContributions: user.contributionsCollection.contributionCalendar.totalContributions,
      longestStreak: streak.longest,
    })
  );

  fs.writeFileSync(
    path.join(ASSETS_DIR, 'contributions-graph.svg'),
    renderContributionsGraph(days)
  );

  fs.writeFileSync(path.join(ASSETS_DIR, 'spotlight-repo.svg'), renderFeaturedRepoCard(spotlight));

  fs.writeFileSync(
    path.join(ASSETS_DIR, 'streak-stats.svg'),
    renderStreakCard({
      totalContributions: user.contributionsCollection.contributionCalendar.totalContributions,
      firstDate: days[0]?.date || '',
      streak,
    })
  );

  const showcaseProjects = [
    {
      file: 'card-devpulse.svg',
      name: 'DevPulse',
      summary: 'Self-hosted API uptime, p50/p95/p99 latency monitor, incident tracker, and webhook alerter.',
      stack: 'React · Express · SQLite',
      lang: 'TypeScript',
      langColor: '#3178C6',
      tag: 'FULL-STACK',
    },
    {
      file: 'card-railvista.svg',
      name: 'RailVista',
      summary: 'Railway booking platform with visual coach seat maps and concurrency-safe PostgreSQL locking.',
      stack: 'Next.js · Supabase · RLS',
      lang: 'TypeScript',
      langColor: '#3178C6',
      tag: 'LIVE APP',
    },
    {
      file: 'card-pcxmobile.svg',
      name: 'PCxMobile',
      summary: 'Offline Wi-Fi PC-to-mobile file transfer bridge with QR pairing and 4 MB resumable chunk streams.',
      stack: 'Node.js · WS · Electron',
      lang: 'JavaScript',
      langColor: '#F7DF1E',
      tag: 'SYSTEMS',
    },
    {
      file: 'card-songly.svg',
      name: 'Songly',
      summary: 'Native Android music player with dual-deck crossmix, 10-band EQ, and synced lyrics.',
      stack: 'Compose · Media3 · ExoPlayer',
      lang: 'Kotlin',
      langColor: '#7F52FF',
      tag: 'ANDROID',
    },
  ];

  for (const proj of showcaseProjects) {
    fs.writeFileSync(path.join(ASSETS_DIR, proj.file), renderProjectCard(proj));
  }

  fs.writeFileSync(
    path.join(ASSETS_DIR, 'header-contributions.svg'),
    renderSectionHeader('My Contributions', 276)
  );
  fs.writeFileSync(
    path.join(ASSETS_DIR, 'header-tech-stack.svg'),
    renderSectionHeader('My Tech Stack', 248)
  );
  fs.writeFileSync(
    path.join(ASSETS_DIR, 'header-projects.svg'),
    renderSectionHeader('Selected Projects', 268)
  );
  fs.writeFileSync(path.join(ASSETS_DIR, 'caution-accent.svg'), renderCautionAccent());

  console.log(
    `Generated SVGs for ${USERNAME}: repos=${user.repositories.totalCount}, contributions=${user.contributionsCollection.contributionCalendar.totalContributions}, currentStreak=${streak.current}, longestStreak=${streak.longest}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
