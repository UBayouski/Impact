# Compliance Change Impact

A Forge app for regulated teams (medical devices, finance, pharma). When a controlled requirements
page in Confluence is published with changes, the app:

1. compares the new version with the previous one, clause by clause;
2. traces each changed clause to the Jira requirements, tests and procedures that depend on it;
3. asks a Forge LLM which of them the change really affects (nothing leaves Atlassian);
4. opens a review: reviewers confirm the impact or record "no impact" with a reason, and create
   Jira review tasks assigned to each item's owner;
5. keeps a hash-chained audit trail of every step.

Built on the open-source library [`context-diff`](https://www.npmjs.com/package/context-diff).

This repository is public so the code can be read (source available); it has no open-source licence.
The library `context-diff` is Apache-2.0.

## How a change is traced

| Finder | What it finds | Runs |
|---|---|---|
| `clause-links` | Issues named inside the changed clause ("Implemented by MED-12") | background |
| `clause-references` | Issues whose text cites the clause number and the document title | background |
| `citing-pages` | Confluence pages (SOPs) that cite the clause number and the document title | background |
| `issue-links` | Issues one Jira link away from the above (the tests of a requirement) | background |
| Teamwork Graph | Work items the graph connects to the page that its text doesn't name | reviewer or agent |

Tracing is by lookup, never by the model. The model only labels a traced item "Likely affected",
"Possibly affected" or "Probably not affected"; an item it could not judge is "Needs review". No
traced item is left out of the list.

The model's quotes are checked against the clause and the item text (`src/quotes.ts`). A verdict
whose quotes aren't found is set to "Possibly affected", and "Probably not affected", the only
verdict that takes an item out of review, needs a quote found in the item itself.

Clauses are matched between versions by the id in their heading (`7.3.2 Design inputs`,
`[REQ-12] Retention`), so rewording a heading does not lose the match. Headings without an id are
matched by their text.

Items are grouped as requirement, test or SOP by their Jira label (`requirement`, `test`, `sop`),
then by issue type name.

## Where things show up

- **Confluence page banner:** "Change under review", with the review in a dialog.
- **Confluence byline, "Change impact":** the same review, earlier changes, "Assess the latest version".
- **Confluence apps, "Change Impact":** the change register (every assessment and its review state).
- **Jira issue panel, "Controlled document changes":** the clause changes that reach this issue.
- **Jira settings, "Compliance Change Impact":** which pages are controlled, where to search, task options.
- **Rovo agent "Impact Analyst":** the same data and actions in chat.

## Documents

- [Setup and test guide for judges](docs/judges.md)
- [Privacy policy](docs/privacy.md)
- [Support](docs/support.md)

## Set up

```
cd D:\Projects\Atlassian\impact
forge register "Compliance Change Impact"
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
forge install -e development --site <your-site>.atlassian.net --product confluence
```

The app declares both products as one installation (`app.compatibility` in `manifest.yml`), so the
second install connects Confluence to the same installation and storage is shared.

A page is controlled when it has the label `controlled` (change it in the settings) or sits in a
watched space.

Teamwork Graph (optional): put the app's UUID in `scripts/register-twg-queries.js`, paste
the file into the browser console on the site, run the printed `forge variables set` commands, and
deploy again.

## Demo data

Copy `.env.example` to `.env` and fill it in first.

```
cd D:\Projects\Atlassian\impact
node scripts/seed.mjs
cd D:\Projects\Atlassian\impact
node scripts/seed.mjs --change
```

The first command creates project MED, space QMS, a controlled page "QMS Design Control
Requirements", eight issues and an SOP page. The second publishes a new version: clause 7.3.2
(review deadline 30 → 14 days, QA approval added) and clause 7.3.5 (retention 5 → 10 years).

## Limits

- The first version of a page is the baseline: assessment starts with version 2.
- Tracing depends on the clause naming its issues, or on items citing the clause number together
  with the document title. Free-text similarity is not used on purpose.
- The model judges from the clause text and the item's title and description only.
- The audit trail detects edited or deleted entries; it is stored in Forge storage, not in a
  write-once system.
- Review tasks quote the model's reason, not the clause text, because a task can be visible to
  people who cannot open the page.
