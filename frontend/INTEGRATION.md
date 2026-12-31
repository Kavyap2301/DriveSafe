# DriveSafe Pro frontend integration

This workspace did not contain an API client or backend contract. It does not create a server or persist company data. The frontend adapter lives in `src/analysis.ts`. Set `VITE_DRIVESAFE_API_BASE` to the existing service's public base path (for example `/api` in a deployment that already exposes that path), and map the adapter to the deployed contract before using live mode. This setting is public; do not put credentials in it.

The adapter currently expects:

| Operation | Request | Response |
| --- | --- | --- |
| Analyze workbook | `POST /analysis` as multipart form data: `file`, numeric-string `month`, `year`, and `maintainMaster` (`true` or `false`) | Final `Report` JSON |
| Ask a question | `POST /analysis/{reportId}/assistant` with `{ "question": "..." }` | `Answer` JSON with `text` and optional `table` (`columns`, `rows`) |
| Export | `GET /analysis/{reportId}/downloads/{kind}?period=YYYY-MM` | Excel or PDF file bytes. Kinds: `highlighted-excel`, `policy-pdf`, `master-excel` |

`Report`, employee records, status codes, optional historical trends, and optional master metadata are defined in `src/analysis.ts`. The service supplies the findings, quarterly totals, recommended actions and status codes; the frontend only filters and aggregates those results. Dates for report periods use `YYYY-MM`; timestamps should be ISO 8601. Non-success JSON responses can include a human-readable `message`.

Requests use the existing browser session (`credentials: include`); there is no separate frontend login. A cross-origin deployment must already support credentialed requests and the service's existing CSRF requirements. Adapt the request wrapper if the existing service requires additional authentication, CSRF headers, different response formats, or a job/progress API.

Without a connection, the normal upload workflow reports that the service is unavailable and sends nothing. **Try demo mode** in the footer uses an explicitly labeled fictional workbook and local test exports. Demo mode does not accept real files, persist history, or fabricate AI answers.
