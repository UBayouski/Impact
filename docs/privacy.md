# Compliance Change Impact privacy policy

_Last updated: December 2026. Publisher: Uladzislau Bayouski, contact: support@bayouski.net._

Compliance Change Impact ("the app") is an Atlassian Forge app for Jira and Confluence. It runs entirely on Atlassian's Forge platform. The publisher operates no servers of its own and receives no customer data.

## What the app processes

- **Controlled Confluence pages:** when a controlled page (one with the configured label, or in a watched space) is published, the app reads the new and the previous version to find the clauses that changed.
- **Jira issues and Confluence pages that depend on a changed clause:** issues named in the clause, issues and pages that cite the clause number together with the document title, and issues one Jira link away from those. The app reads their key, title, description, type, status, project, labels and links.
- **Owners, for review tasks:** when review tasks are created, the app reads the Jira item's assignee or the Confluence page's owner (account ID) and assigns the task to them. The ID is not stored by the app; it is on the Jira task, like any assignee.
- **AI processing:** the changed clause text and each traced item's title and description are sent to Atlassian's Forge LLM service, which judges whether the item is affected and says why. This processing happens within Atlassian's platform. The model is not trained on your data.
- **Teamwork Graph (optional):** when a reviewer asks for more, the app asks Teamwork Graph which work items are connected to the page, as the signed-in user.

## What the app stores, and where

All of it is stored in Forge storage for your site:

- **Assessments:** for each change of a controlled page, the changed clauses (text before and after), the traced items (key or page ID, title, type, status) with the model's verdict, reason and quotes, reviewers' decisions and notes, and the keys of review tasks.
- **An audit trail** for each assessment: what was done, when, and by whom (Atlassian account ID, or "app" for automatic steps), chained by hash so that edited or deleted entries are detected.
- **An index** from Jira issue keys to the assessments that reach them.
- **Settings:** which pages are controlled, where to search, and review task options.
- **Review tasks** the app creates are ordinary Jira issues in your project. They quote the model's reason, not the clause text.
- **Platform logs** kept by Atlassian contain page IDs, versions, issue keys and counts, for troubleshooting. They contain no page or issue text, credentials or personal data beyond what's listed here.

All of this stays in Atlassian's cloud for your site, under Atlassian's data residency settings. The app makes no calls outside Atlassian, and it has no analytics or tracking.

## Access and permissions

- People see an assessment only if they can open its Confluence page. Items they can't open in Jira or Confluence are shown without their details.
- Decisions, review tasks created from the review screen or the Rovo agent, and Teamwork Graph lookups are made as the signed-in user. Automatic review tasks (off by default) are created by the app.
- The background assessment reads pages and issues as the app, to find what a change affects. Only the results described above are stored.

## Retention and deletion

- Assessments and their audit trails are kept for as long as the app is installed, because they are the record of the change review.
- Uninstalling the app deletes its Forge storage. Review tasks it created stay in Jira as ordinary issues until you delete them.

## Contact

Questions or requests: support@bayouski.net.
