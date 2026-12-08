# Compliance Change Impact: setup and test guide for judges

Compliance Change Impact is for regulated teams (medical devices, pharma, finance). When a controlled requirements page in Confluence changes, it shows which Jira requirements, tests and procedures the change affects, lets reviewers confirm or rule out each one, creates review tasks, and keeps a tamper-evident audit trail. The **Impact Analyst** Rovo agent gives the same answers and actions in chat.

About 10 minutes. No code, no API tokens.

## What you need

- An Atlassian Cloud site with **Jira and Confluence** (any plan, including a free developer site).
- **Rovo** on that site to try the Impact Analyst agent. Everything else works without Rovo.
- Site admin rights to install the app.

## 1. Install

1. Open the **[install link](https://developer.atlassian.com/console/install/99d56170-36a1-4c51-9e56-c6c5c5046840?signature=AYABeA46Mc39G0450jTZNQcAbxwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBSI5uN6GKJn8u9N6gptknkgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDEZs1s%2Bt0cBwthf26AIBEIA7rffeC5yzKrT936JndwhOU%2FxQH1ceqAi2r9hXTnBkQ9SDepTBuE0lkxAuvCJU25G2xzmGSEKpezZ7yvEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFncXO%2FcFLFigVNOFvCs%2Fs4AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMqDVGx8Dl6pft0FEBAgEQgDuN6YvWBE%2F410BbjXgeNI2WeaNyP0x6a9gRrdBNLeaC%2Bb8MNSXoMjYoJS4A%2BoeIyB%2FMCDbTA9UV9B1H5AAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAYH3%2BYizbS9ziw6GQ3SMYdQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyWrcdPBj%2FXEbs8Od8CARCAO47wUIWM1IrM1dY3xeLJc3QnTEE97I1xC6YBmNIj1Aokvt9oxslAOelC7IDE4VXj%2BDvP221LMBmGzm4KAgAAAAAMAAAQAAAAAAAAAAAAAAAAAMawjA%2Ff3MI6SHZ%2FhPPPHgn%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLqCVjYsnyfcKIbw26RjHc%2BJ7hYqJmPrzBkcT1J8Go%2BmuBuZff%2BUQcRKxyApILZlpIA5DGLwNporoR2rZA98g8o0TY%3D&product=jira&product=confluence)** (also in the submission form).
2. Choose your site, **tick Confluence** under "Select any additional Atlassian apps" (it is unticked by default, and the app needs it to see page changes), then **Install** and approve. One installation covers both Jira and Confluence.

## 2. Create the demo content (4 minutes)

1. **Jira:** in any project, create five issues (type Task is fine) and add the label shown:

   | Summary | Label |
   |---|---|
   | `Design inputs are reviewed and approved within 30 days` | `requirement` |
   | `Verify the design input review deadline` | `test` |
   | `Maintain SOP-012 Design Input Review` | `sop` |
   | `Design records are retained for 5 years` | `requirement` |
   | `Design reviews include an independent reviewer` | `requirement` |

   Note their keys; below they are `MED-1` to `MED-5`.
2. **Confluence:** create a page called `QMS Design Control Requirements` with the text below (replace the keys with yours; type `## ` at the start of a line to make a heading). Add the label **`controlled`** to the page, then publish it.

   ```
   Controlled document. Owner: Quality Assurance.

   ## 7.3.2 Design inputs
   Design input records are reviewed and approved by the project lead within 30 calendar days of creation.
   Implemented by: MED-1. Verified by: MED-2. Procedure: MED-3.

   ## 7.3.4 Design review
   A design review is held at the end of each stage named in the plan.
   See also: <paste MED-5's URL here>

   ## 7.3.5 Design records
   Design and development records are retained for 5 years after the device is last placed on the market.
   Implemented by: MED-4.
   ```

   Paste MED-5's **URL** (not just the key), so Confluence shows it as a smart link: that is how Teamwork Graph learns the page links to it. Clause 7.3.4 won't change, so the clause trace leaves MED-5 out; it is there for the Teamwork Graph step in section 3.

   This first version is the baseline: nothing is assessed yet.

## 3. Change the document and watch the assessment

1. Edit the page and change two clauses:
   - 7.3.2: `...reviewed and approved by the project lead and by Quality Assurance within 14 calendar days of creation.`
   - 7.3.5: `...retained for 10 years after the device is last placed on the market.`

   Publish.
2. Wait about a minute and reload the page.

You should see:

- **A banner** at the top: "Change under review: version 2 changed clauses 7.3.2, 7.3.5", with **Review impact**. Clause 7.3.4 didn't change and is left out.
- **The review:** each affected item, grouped into requirements, tests and SOPs, with the clause it traces to, a verdict (Likely affected, Possibly affected, Probably not affected, or Needs review), the reason, what to check, and quotes from the clause and the item. The verdict is an AI judgement; tracing is not, so no traced item is ever left out. Every quote is checked against the clause and the item: a verdict whose quotes aren't there is set to "Possibly affected", and "Probably not affected" needs a quote from the item itself, so an invented quote can never take an item out of review.
- **Decide:** **Confirm impact**, or **No impact...** with a reason. **Create review tasks** creates linked Jira tasks for the items that need one, assigned to the item's owner (the Jira item's assignee, or the Confluence page's owner). When every item has a decision or a task, **Close review**.
- **Audit trail** tab: every step with who and when, and an integrity check.
- **Change impact** under the page title: the same review, earlier changes, and **Assess the latest version** if a newer version wasn't assessed.
- **Change register:** Confluence **Apps** → **Change Impact** lists every assessment and its review state.
- **In Jira**, open MED-1 → **Apps** → **Controlled document changes**: the clause change that reaches this issue.

### Teamwork Graph (optional)

In the review, press **Find more with Teamwork Graph**: the app lists work items the graph connects to the page that the review doesn't include yet. MED-5 (linked under the unchanged clause 7.3.4) should appear, with **Add to review**; added items get a decision like any other. A new link can take a few minutes to reach the graph; if MED-5 isn't listed yet, try again later.

## 4. Impact Analyst (Rovo agent)

On the controlled page, click **Ask Rovo** → pick **Impact Analyst** and try:

- "What did the last change to this page affect?"
- "Create review tasks for the items that still need one." (Rovo asks you to confirm.)
- "Record no impact for MED-4: the retention change is handled in the records SOP." (Rovo asks you to confirm.)
- "Assess the latest version of this page now."

## 5. MCP tools

The agent's four actions are also published as MCP tools: `find-change-impact`, `assess-page-now`, `create-review-tasks`, `record-review-decision`. Requires Rovo on the site.

1. **Expose the tools** (off by default): admin.atlassian.com → **Apps** → **Sites** → your site → **Connected apps** → **Compliance Change Impact** → **View app details** → **Tools** → **Enable tools**.
2. **Connect a client.** With Claude Code:
   ```sh
   claude mcp add --transport http impact https://mcp.atlassian.com/forge/99d56170-36a1-4c51-9e56-c6c5c5046840
   ```
   then run `/mcp` inside Claude Code, sign in, pick your site and approve.
3. Ask: "Which document changes are waiting for review?", then "What does the latest change to QMS Design Control Requirements affect?" and "Record no impact for MED-4 because the retention change is handled in the records SOP."

With no page or issue named, `find-change-impact` lists the open reviews. Everything is done as you, with the same permission checks as the page.

## 6. Settings (Jira admins)

Jira **Settings** (gear, top right) → in the **Switch settings** dropdown pick **Marketplace apps** → **Compliance Change Impact** under **Apps** in the sidebar:

- which pages are controlled (label, or whole spaces);
- which Jira projects to search, and the project for review tasks;
- whether to create review tasks automatically for "Likely affected" items;
- whether to use the AI judgement at all (off = every traced item needs review).

## Privacy and permissions

- Runs entirely on Atlassian (Forge, Forge LLM): no data leaves Atlassian.
- People see an assessment only if they can open its page; items they can't open are shown without details.
- Decisions and review tasks are recorded under the person who made them. See [privacy.md](privacy.md).
