# EquiLens SA (source, view only)

EquiLens is a free beta web app for South African investors: it reads EasyEquities statements and SARS tax certificates on your own device, unpacks ETFs into the companies they hold, tracks tax-free savings across providers and lines your IT3 certificates up with your SARS figures. Facts only, not financial or tax advice.

Live: https://equilens-dz2.pages.dev

**This code is published so you can check how your documents are handled. It is not open source:** all rights reserved, see [LICENSE](LICENSE). You may read it; you may not copy, host or sell it.

Built by one person with AI assistance (Claude Code). I am not a security specialist, so please tell me what is wrong.

## Where to look for the privacy claims

| Claim | Where |
|---|---|
| The PDF is read in your browser and never uploaded | `src/utils/pdfText.ts` (pdf.js in the browser). There is no code that sends a PDF or its text to a server |
| Personal details are removed before anything is read | `scrubPii` in `src/utils/pdfParser.ts`, tested in `src/utils/*.test.ts` |
| Only the figures you apply or save go to your account | `src/utils/portfolioSync.ts`, `src/utils/privateTables.ts` |
| Each user can read only their own rows | `supabase/schema.sql` (row level security on every table) |
| What network requests the app makes | `src/utils/fx.ts` (daily dollar-rand rate), `src/utils/supabase.ts` (account and saved figures), `src/utils/telemetry.ts` and `src/utils/feedback.ts` (anonymous counts and opt-in feedback, no user id) |

You can also check it yourself in a browser: open the developer tools (F12), go to Network, and unlock a statement. You will see no request that carries your PDF or its text.

## Run it locally

```
npm install
npm run dev      # http://localhost:3000
npm test
```

Without a Supabase project in `.env.local` the app runs in browser-only mode (accounts stay in your browser). See `.env.example`.

## Security and privacy

Report a problem: equilens0@gmail.com. Privacy notice and terms: https://equilens-dz2.pages.dev/privacy.html and https://equilens-dz2.pages.dev/terms.html.
