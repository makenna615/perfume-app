# Memories Into Perfumes

[![CI](https://github.com/makenna615/perfume-app/actions/workflows/ci.yml/badge.svg)](https://github.com/makenna615/perfume-app/actions/workflows/ci.yml)

**An AI-powered fragrance studio: find perfumes that truly smell alike, look up accurate note pyramids, and turn a memory into a perfume formula you can actually mix.**

**See it live:** [my perfume collection](https://memories-into-perfumes.vercel.app/collection) — public, no login needed.
The full app at https://memories-into-perfumes.vercel.app is password-protected (access by invitation).

![Home page](docs/screenshots/home.jpg)

Built with Next.js 16, React 19, TypeScript, Tailwind CSS 4, Postgres and the OpenAI API.

---

## Why I built this

I collect perfume as a hobby — my collection is over 100 bottles — and I recently started making my own. That's when I hit a wall: good information on how to actually make perfume is surprisingly hard to find. Researching a formula meant piecing together forum threads, supplier pages and note lists, and working out which raw materials create which notes, how much of each to use, and which ones are restricted.

I wanted one place to do all of that, so I combined my two interests — coding and perfumery — and built it. Memories Into Perfumes is the tool I wished I'd had when I started: a way to explore the perfumes I love, understand what's in them, and turn an idea into a formula I can mix with the materials I have.

Building it brought its own challenge. General-purpose AI is confidently wrong about perfume: it invents shared notes between fragrances, treats marketing terms like "white musk" or "sea breeze" as ingredients you can buy, and suggests dosages that would ruin a formula. Much of the engineering here is about making AI **trustworthy in a specialist domain** — through prompt design, output validation, real data sources and an honest UI.

## What it does

| | |
|---|---|
| **Discover** | Find alternatives to a perfume — labelled as a near-identical dupe, close alternative, flanker or same family, with the notes they really share and how they differ. Look up any perfume's note pyramid, accords, performance and best seasons — including niche and indie releases, found via web search with links to the sources. |
| **Compose** | Describe a memory ("a rainy pine forest at dusk"), compose from the materials in your cabinet, or name a perfume to reinterpret. Get a weighable formula of real, purchasable materials at realistic levels, with safety notes and a batch calculator for any strength and bottle size. |
| **Materials** | Learn what's behind a note — e.g. "white musk" → Galaxolide, Habanolide, Ethylene Brassylate — with typical usage, dilution, allergens and safety restrictions. |
| **Cabinet** | The raw materials I own, with dilution, solvent, amount, supplier and price. Compose formulas from only what's in the cabinet (or allow up to five purchases); every formula marks which materials I own, warns when a bottle runs short for the batch (converting between dilutions), and lists what I'd need to buy. |
| **Notebook** | A lab notebook for formulas, inside Compose. Each formula keeps its versions (made by hand, or by asking the AI to revise it using my smell notes and cabinet, shown as a before/after table I approve) and every batch I mix: the date, size, strength and maceration time, with notes and 1–5 ratings fresh, after one week and after four. Logging a batch can subtract what it used from the cabinet, and deleting it can put the stock back. |
| **Shelf** | My collection, bottle by bottle — add perfumes one at a time or paste a whole list. Each bottle stands in a lit display niche as an AI studio render made from the brand's real product photo. A [read-only public version](https://memories-into-perfumes.vercel.app/collection) shows the collection to visitors, and shared links get a preview card of the bottles. |

![The public collection in dark mode](docs/screenshots/collection-dark.jpg)

*The public collection in dark mode. The whole app has light and dark themes — it follows your device's setting, and a toggle in the header lets you change it.*

![Perfume details](docs/screenshots/perfume-details.jpg)

![Generated formula with batch calculator](docs/screenshots/formula.jpg)

![Materials library on mobile](docs/screenshots/materials-mobile.jpg)

---

## Engineering highlights

### Making AI trustworthy about perfume
- Every prompt carries a built-in perfumery reference — marketing notes vs. real materials, realistic usage levels, and safety rules — so formulas use ingredients you can buy at doses that work.
- The AI is allowed to say "I don't know" instead of guessing, and is never asked for things it can't know, like prices, stock or ratings.
- Every AI response is validated before it reaches the screen; formulas are always normalised to exactly 100%.

### Choosing the model with evidence
I ran the same prompts against four OpenAI models and checked the answers against published note lists. Older models invented similarities; the most accurate model took ~27 seconds per answer. **`gpt-5.4-mini` matched it closely in 4–18 seconds** and became the default.

### Real data first, AI second
Lookups check Fragrantica first, then the model's own knowledge, and only then run a live web search for niche and indie perfumes the AI has never seen — so well-known perfumes stay fast and cheap, and every web result links to its sources. A brand check rejects answers about the wrong perfume ("Red by Sora Dora" isn't *Red* by Giorgio Beverly Hills).

### A full-stack shelf with a privacy-safe public page
- Postgres database with versioned migrations and rules enforced in the database itself.
- The public collection reads from a query that only selects approved fields, so private notes, bottle sizes, wishlist items and the original product photos can't leak — even by accident. Visitors see only the AI renders, served through a separate public route that re-checks what may be shown.
- Product photos are found on brand and retailer sites, cropped to the bottle, stored privately, and turned into consistent upright studio renders by an image model.

![My private shelf with AI studio renders](docs/screenshots/shelf.jpg)

### An ingredient cabinet that checks the maths
- Materials are matched by name across spellings ("Jasmin absolue" = "jasmine absolute", "Bergamot oil" = "Bergamot"), and any formula name can be linked to a bottle by hand.
- Stock checks convert between dilutions: 0.5 g of pure material from a 10% bottle needs 5 g of that bottle.
- When composing from the cabinet, the server reads the picked materials itself and flags any formula that uses more unowned materials than allowed.

### A notebook that keeps the cabinet honest
- Logging a batch works out each material's amount on the server (converting dilutions), then subtracts it, records it and saves the batch in one database statement, so a failure part-way leaves the cabinet untouched. It never takes more than is on hand, and deleting the batch can put back exactly what was taken.
- AI revisions are proposals: nothing is saved until I choose "Save", and my request and notes reach the model as quoted data, kept apart from its instructions, and its answer is validated like any other formula.
- Each batch shows how far along maceration is and which smell check is due, and the notebook sorts formulas by what needs attention next.

### Security
- Every page and API route sits behind a password login with signed sessions and rate limiting; I upgraded Next.js to close known login-bypass vulnerabilities and tested the fix by trying to break in.
- The server downloads images from addresses found on the web, so every download is checked against private and internal networks. Testing caught a real bypass in an early version, which I fixed.
- Uploaded photos are re-encoded to strip hidden data such as phone GPS location.

### Testing
About 930 automated tests and 45 browser tests run on every push in GitHub Actions. They need no secrets and never touch real data.
- **Real database, no cloud:** the app's own SQL and migrations run against an in-memory Postgres (PGlite) behind a small server that speaks the same HTTP protocol as Neon, so the production database driver is tested unmodified.
- **Security tests:** every private route returns 401 without a valid session (including forged and expired ones); the public page never exposes private notes, sizes, wishlist items or storage paths; image downloads reject private networks, redirects into them and oversized files; login rate limiting holds.
- **Browser tests (Playwright):** the production build runs end to end: logging in and out, adding, editing and removing perfumes, the public collection, the AI features in mock mode, the formula notebook (from saving a formula to logging a batch against the cabinet and putting the stock back), dark mode without a flash, and accessibility scans (WCAG 2.1 AA) in both themes.
- **Tests that prove they can fail:** I deliberately broke key safeguards one at a time (for example, letting wishlist items onto the public page or allowing the cloud metadata address) and confirmed the tests caught each one.
- Writing the tests found and fixed real bugs: a login redirect loop in production builds, formula ingredients rounding to 0%, a note parser mixing pyramid layers, and low-contrast text.

```bash
npm test              # unit, integration and component tests
npm run test:coverage # the same, with a coverage report
npm run test:e2e      # browser tests (first run: npx playwright install chromium)
```

---

## Tech stack

- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS 4 — custom, responsive, accessible design system with light and dark themes
- **Backend:** Next.js route handlers, Neon Postgres, Vercel Blob
- **AI:** OpenAI GPT-5.x (with web search) and image generation
- **Hosting:** Vercel
