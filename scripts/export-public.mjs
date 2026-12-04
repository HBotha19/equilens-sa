// Builds a clean copy of the app's source for a public, view-only repository, so people can inspect how
// EquiLens handles their documents. It copies only the app (src, public pages, database schema, config and tests),
// never the founder folder (strategy, pricing, buyer panels, legal drafts), screenshots, agent notes or any .env file,
// writes a README, LICENSE and SECURITY.md, then scans the copy for secrets and stops if it finds any.
//
// Usage:  node scripts/export-public.mjs <empty-target-folder>
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('Usage: node scripts/export-public.mjs <empty-target-folder>');
  process.exit(1);
}
const out = path.resolve(target);
if (fs.existsSync(out) && fs.readdirSync(out).length > 0) {
  console.error(`${out} is not empty. Pick a new or empty folder.`);
  process.exit(1);
}

const INCLUDE_DIRS = ['src/', 'public/', 'supabase/', 'scripts/'];
const INCLUDE_FILES = ['package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'server.ts', 'index.html', '.env.example', '.gitignore'];
const files = execSync('git ls-files -z', { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  .filter((f) => INCLUDE_FILES.includes(f) || INCLUDE_DIRS.some((d) => f.startsWith(d)))
  .filter((f) => fs.existsSync(f));

const year = new Date().getFullYear();
const OWNER = 'Heinz Botha';
const CONTACT = 'equilens0@gmail.com';
const LIVE = 'https://equilens-dz2.pages.dev';

const README = `# EquiLens SA (source, view only)

EquiLens is a free beta web app for South African investors: it reads EasyEquities statements and SARS tax certificates on your own device, unpacks ETFs into the companies they hold, tracks tax-free savings across providers and lines your IT3 certificates up with your SARS figures. Facts only, not financial or tax advice.

Live: ${LIVE}

**This code is published so you can check how your documents are handled. It is not open source:** all rights reserved, see [LICENSE](LICENSE). You may read it; you may not copy, host or sell it.

Built by one person with AI assistance (Claude Code). I am not a security specialist, so please tell me what is wrong.

## Where to look for the privacy claims

| Claim | Where |
|---|---|
| The PDF is read in your browser and never uploaded | \`src/utils/pdfText.ts\` (pdf.js in the browser). There is no code that sends a PDF or its text to a server |
| Personal details are removed before anything is read | \`scrubPii\` in \`src/utils/pdfParser.ts\`, tested in \`src/utils/*.test.ts\` |
| Only the figures you apply or save go to your account | \`src/utils/portfolioSync.ts\`, \`src/utils/privateTables.ts\` |
| Each user can read only their own rows | \`supabase/schema.sql\` (row level security on every table) |
| What network requests the app makes | \`src/utils/fx.ts\` (daily dollar-rand rate), \`src/utils/supabase.ts\` (account and saved figures), \`src/utils/telemetry.ts\` and \`src/utils/feedback.ts\` (anonymous counts and opt-in feedback, no user id) |

You can also check it yourself in a browser: open the developer tools (F12), go to Network, and unlock a statement. You will see no request that carries your PDF or its text.

## Run it locally

\`\`\`
npm install
npm run dev      # http://localhost:3000
npm test
\`\`\`

Without a Supabase project in \`.env.local\` the app runs in browser-only mode (accounts stay in your browser). See \`.env.example\`.

## Security and privacy

Report a problem: ${CONTACT}. Privacy notice and terms: ${LIVE}/privacy.html and ${LIVE}/terms.html.
`;

const LICENSE = `Copyright (c) ${year} ${OWNER}. All rights reserved.

This source code is published so that people can read and inspect how EquiLens handles their documents.

No permission is granted to copy, modify, host, redistribute, sublicense or use this code, in whole or in part, for any purpose, commercial or not, without the written permission of the copyright holder. Reading the code and running it unmodified on your own computer to inspect it is allowed.

The code is provided as is, without warranty of any kind.
`;

const SECURITY = `# Security

Found a vulnerability or a way your documents could leave your device? Email ${CONTACT} with what you found and how to reproduce it. Please do not post it publicly first, and please do not send real statements, certificates or ID numbers. I will answer as soon as I can.
`;

for (const f of files) {
  const dest = path.join(out, f);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(f, dest);
}
fs.writeFileSync(path.join(out, 'README.md'), README);
fs.writeFileSync(path.join(out, 'LICENSE'), LICENSE);
fs.writeFileSync(path.join(out, 'SECURITY.md'), SECURITY);

// Stop if anything that looks like a secret made it into the copy
const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/, // Google API key
  /sk-[A-Za-z0-9]{20,}/, // secret key style
  /eyJhbGciOi[A-Za-z0-9_-]{20,}/, // a JWT (an anon or service key)
  /sb_secret_[A-Za-z0-9_-]{10,}/, // Supabase secret key
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
const problems = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (!/\.(png|jpg|jpeg|webp|ico|woff2?)$/i.test(entry.name)) {
      const text = fs.readFileSync(p, 'utf8');
      for (const re of SECRET_PATTERNS) if (re.test(text)) problems.push(`${path.relative(out, p)}: ${re}`);
    }
  }
};
walk(out);
if (problems.length > 0) {
  console.error('Possible secrets found; the copy was NOT cleaned up, delete it and fix these first:\n' + problems.join('\n'));
  process.exit(1);
}
console.log(`Copied ${files.length} files to ${out}. No secrets matched. Review it, then push it to an empty public repository.`);
