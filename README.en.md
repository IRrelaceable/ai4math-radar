<div align="center">

# ∑ AI4Math Ecosystem Radar

**An ecosystem intelligence platform for AI for Mathematics — tracking events, not just papers.**

Turning progress scattered across arXiv, conference proceedings, lab blogs, university news
and foundation announcements into one filterable, traceable, navigable timeline.

**English** · [中文](README.md) · [Weekly updates](project_management.md) · [Live site](https://irrelaceable.github.io/ai4math-radar/)

[![Next.js](https://img.shields.io/badge/Next.js-14.2-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3.4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
![Static Export](https://img.shields.io/badge/deploy-static_export-2F855A)
[![Tests](https://img.shields.io/badge/tests-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)

![AI4Math Ecosystem Radar home page](https://raw.githubusercontent.com/IRrelaceable/ai4math-radar/main/docs/screenshots/home.png)

</div>

---

## What it is

AI4Math does not advance in papers alone. New methods appear, researchers move, institutions
open joint labs, foundations issue calls, communities publish policy statements — these
events shape a field, yet they are scattered across dozens of sources with different
formats and rhythms.

**AI4Math Ecosystem Radar** puts research progress and five classes of ecosystem events
into a single dataset. Every event keeps its original source link, evidence level and
verification record. You can:

- Filter events by class, theme, math topic, evidence level and date
- Follow a field on the timeline to see how it got here
- Open any event to trace its sources, evidence and follow-ups

## Design principles

<table>
<tr><td width="50%" valign="top">

### Events, not papers

Papers, models, benchmarks and datasets are **properties of an event**, never a top-level
class. Five ecosystem classes sit side by side: Research, People, Institutions & Education,
Funding and Policy & Community; one record can belong to several topics at once, instead of
being filed under a single folder.

</td><td width="50%" valign="top">

### Traceable to the source

Ingested events go straight into the stream. Unverifiable fields stay empty; items without a
confirmable source URL are dropped. Every record keeps its original link — 826 sources in
total, 77 events carrying more than one — so you can always get back to the origin.

</td></tr>
<tr><td width="50%" valign="top">

### Evidence is labelled, not blended

Evidence level and source type are marked separately (E0–E3 / S0–S4), so you can tell a
testable artifact from a research record or a single-party claim — instead of collapsing
every source into one vague "credibility" score.

</td><td width="50%" valign="top">

### Following change, not snapshots

16 events carry follow-ups, verifications and corrections; changes stay attached to the
original event rather than scattering into isolated new records. Related but distinct
coverage is flagged separately instead of being force-merged, so you can read how one story
developed.

</td></tr>
</table>

### Aggregation is the input, the archive is the product

Collection aggregates many sources, but aggregation is not the goal — it only serves discovery. A lead becomes an event, and enters the long-lived archive, only after source tracing, evidence grading and verification. The two layers therefore follow different rules:

- **Discovery is broad**: topic-driven search and upstream aggregators may surface event lines not yet in the archive, without requiring a known event anchor first.
- **The archive is strict**: E0–E3 / S0–S4 grading, original links, verification records and tracking relations all still apply. A lead from a news aggregator does not lower the evidence bar, and the archive is not a rolling feed with timed cleanup.

A news aggregator's product is "what happened today"; this project's product is "how the field got here". The two can share inputs, but not swap endpoints.

## Features

The site offers seven modules, each answering a different question:

| Module | What it does |
| --- | --- |
| **Latest** | Browse all events in time order, filter by class, theme, math topic, evidence level and date, with keyword search |
| **Timeline** | Look back by year and month, see yearly counts and class mix, and jump to any year |
| **Research Graph** | Explore event distribution in a scatter view and math-topic × research-theme counts in a matrix, with click-through to records |
| **Math Archive** | Review published math problems and evaluation cases, comparing model answers, status and resource use across models |
| **Math4AI** | See the distribution of "math improving AI" research, filtering by year, theme or topic |
| **Search** | Search events, papers, models and benchmarks across all records, in both Chinese and English |
| **Event Detail & Tracking** | Follow a single event's background, follow-ups, verifications and corrections, and related coverage |

### Citation links and related events

The detail page keeps the two relations apart:

- **Citation links**: works in this event's reference list and later works citing it, each with a link to the original paper. A citation is a documented link, not a claim that conclusions carry over.
- **Related events**: co-occurring people, institutions, projects and models grouped into timelines. Co-occurrence signals association, not causation. Short chains collapse to one line, remaining threads stay expandable and long chains mark the current position.

### Trust model

- **Evidence levels E0–E3**: independent replication / testable artifact / research record / originator claim.
- **Source types S0–S4**: labelled separately from evidence level; each event may carry multiple sources.
- **Publication status**: derived fully automatically — an arXiv link yields a preprint, a proceedings/publisher DOI yields `published`, with no manual annotation step; errata are appended independently.

Label definitions live at [`/methodology`](app/methodology/page.tsx).

| Timeline | Event detail |
| --- | --- |
| ![Timeline page](https://raw.githubusercontent.com/IRrelaceable/ai4math-radar/main/docs/screenshots/timeline.png) | ![Event detail page](https://raw.githubusercontent.com/IRrelaceable/ai4math-radar/main/docs/screenshots/detail.png) |
| *Timeline: yearly density, three newest months open by default, month folding* | *Event detail: facts, evidence and original source* |

## Running locally

Requires Node.js 22.19+ (required by the locked undici dependency):

```bash
npm ci
npm run dev
```

The Chinese site runs at <http://localhost:3000> and English at
<http://localhost:3001/en/>.

## Contributing

Found an error or want to suggest a source? Open an issue with a verifiable original link;
items without a confirmable source are not merged. Weekly feature updates live in
[project_management.md](project_management.md).

## License

No open-source license has been chosen yet. Until a `LICENSE` file is added, all rights are
reserved; please contact the author before reuse.

## JSON storage and publishing

JSON stores accepted events, fingerprints and resume progress. Unchanged sources are skipped, updates retain local history, and curated fields stay protected. GitHub Actions builds the bilingual static site from the committed public JSON; browsers query generated JSON without a database. Push to `main`, or run **Publish site** with `sync` unchecked to update the site. Collection requires explicitly checking `sync`. Raw bodies, private retry queues and the historical SQLite backup stay local. No database Release upload or scheduled collection is configured. See [JSON storage and publishing](docs/json-storage.md).
