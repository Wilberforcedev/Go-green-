# Go Green Mates

Go Green Mates helps people discover community environmental activities, take part, and understand the impact they make.

## Impact Hub prototype

The Impact Hub is an interactive front-end prototype for four core journeys:

- **Discover activities:** search and filter sample tree-planting, clean-up, learning and clean-energy activities by category and location.
- **Understand Green Points:** see how points are earned after attendance is confirmed, with a clear explanation that points are participation records rather than cash.
- **Track personal impact:** review joined activities, organizer-confirmed actions and the associated sample impact measures.
- **Organizer check-in:** confirm attendance in a simple organizer view and see how confirmations update the participant dashboard.

### Demo limitations

The activity catalog, point values, and reward examples are sample content. The React Impact Hub still saves its demo sign-ups, confirmations, and points in the current browser; its screens are not yet connected to the account and event API below. The API uses SQLite to share accounts, events, registrations, check-ins, and a limited history of registration changes between clients using that API. The reward cards are concepts, not live offers. Before real use, add account recovery, email verification, rate limiting, a broader security audit trail, production database backups, and verification of activity and impact data with local partners.

## ESG reporting

Site pages use shareable hash routes (for example, `/#/esg`). You can refresh or bookmark an open page, and browser back/forward follows in-app navigation.

The **ESG & Impact** page provides a starter indicator library for environmental, social, and governance reporting. Organizers can add aggregate figures with a reporting period and an optional source reference, then export the log as CSV.

Use **Review draft figures** to select a month, pillar or entries missing a source. The log and CSV include only matching drafts. Each indicator sums its own entries, including any repeated observations. Participation sums may count a person more than once. The cards at the top cover all drafts. Adding a source reference does not verify a figure. Enter whole counts or decimal kilograms for waste.

Select a month to see each indicator’s previous calendar month total and the change in its own units. Both months use the same source filter. A recorded zero counts as data. Missing observations have no change figure. Use **Preview summary** to review saved totals and source coverage. **Print or save PDF** opens the browser’s print dialog. **Summary CSV** exports one row per visible indicator. Both summaries omit account information and evidence references. A dash in the printout or an empty numeric cell in the CSV means the figure is unavailable. **CSV with references** in the reporting log includes the individual selected drafts and their source text.

Choose **Edit** in the log to correct a draft. Saving preserves its ID and creation time. Cancelling restores the unfinished entry in the form. With the API configured, updates use `PUT /api/esg/records/{record_id}` with the draft fields and the revision from the latest read. If another device has changed the draft, the API returns 409 and the editor retains your input. Copy your corrections before reloading. Browser-only drafts have no cross-device conflict detection.

When `VITE_API_BASE_URL` is configured, an organizer can sign in with an existing organizer account and save drafts to the API database. Records are scoped to that account and remain unverified drafts. Without the API setting, drafts are saved only in the current browser. Existing browser drafts are not uploaded automatically when API mode is enabled. No results are prefilled, and the indicator library does not claim compliance with a reporting standard. Do not enter participant names, sensitive personal information, or confidential complaint details. Verify each figure against its source before sharing it.

### Attendance from Impact Hub

With the API configured, sign in as an organizer and select **Preview attendance** on the ESG page. The month follows the activity start in East Africa Time (UTC+3), including for activities checked in later. Counts cover only activities created by that account. Two check-ins by the same account at different activities count as two visits and one participating account. Activities count once if they have at least one confirmed visit. Adding monthly participation figures can count returning participants more than once.

Save either figure separately as an unverified draft. A timestamped source reference accompanies each import. A later check-in does not change saved figures. Refresh the preview and edit the existing draft if needed. An empty month does not generate a zero draft.

- `POST /api/esg/attendance/preview` accepts `organizer_id` and `period` (YYYY-MM) and returns aggregate counts and existing indicator keys.
- `POST /api/esg/attendance/import` also requires `indicator_id` (participants or checkins) and the positive `expected_count` from the preview. The server checks ownership, recalculates the figure and rejects changed counts or an existing draft for that indicator and month. Manual entries remain independent, so avoid adding overlapping figures.

## Run locally

Requirements: Node.js 18+ and npm.

```bash
npm install
npm run dev
```

The Vite development server prints its local URL after startup.

## Optional Python API

The `backend/` folder contains a FastAPI service with SQLite-backed accounts, event registration, organizer check-in, and impact summaries. The current React demo still works without the API.

Requirements: Python 3.10+.

```bash
python -m venv .venv
# macOS/Linux
source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements.txt
```

The database defaults to `backend/go-green.sqlite3`. To create organizer accounts, set a private invite code before starting the API:

```bash
# macOS/Linux
export GO_GREEN_ORGANIZER_INVITE_CODE='replace-with-a-long-private-code'

# Windows PowerShell
$env:GO_GREEN_ORGANIZER_INVITE_CODE = 'replace-with-a-long-private-code'
```

Never place the organizer invite code in a `VITE_` variable or commit it. A registration with the matching `organizer_invite_code` receives the organizer role; other new accounts are participants.

Start the API after setting any required environment variables:

```bash
uvicorn backend.main:app --reload
```

The API runs at `http://127.0.0.1:8000`. Interactive endpoint documentation is available at `http://127.0.0.1:8000/docs`.

To show API summaries in the React app, start the API, then in a second terminal copy `.env.example` to `.env.local` and run `npm run dev`. In Windows PowerShell, use `Copy-Item .env.example .env.local`. Restart Vite after changing this setting. The **My impact** tab sends only the demo actions marked verified to the API. If the service is not configured or cannot be reached, the app keeps using its browser-saved demo data.

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, and `POST /api/auth/logout` manage accounts and sessions. Sessions use an HTTP-only, SameSite=Lax cookie.
- `GET /api/activities` lists activities. Organizers create activities with `POST /api/activities`.
- Signed-in participants register with `POST /api/activities/{activity_id}/registrations`.
- Participants can cancel their own registration before the activity starts with `DELETE /api/activities/{activity_id}/registrations`.
- Organizers view registrations at `GET /api/activities/{activity_id}/registrations`, check in a registered participant after the activity starts, and review the last 100 registration changes at `GET /api/activities/{activity_id}/audit`.
- Organizers manage their own ESG drafts with `GET /api/esg/records`, `POST /api/esg/records`, and `DELETE /api/esg/records/{record_id}`. Drafts store an indicator, reporting month, value, unit, optional source reference, and creation timestamp. The API never marks entries verified. These endpoints require an organizer session; records created by one organizer account are not visible to other accounts.
- `GET /api/health` checks that the service is responding.
- `POST /api/impact/summary` groups submitted activity quantities, such as seedlings planted or kilograms of waste sorted.

Example request:

```json
{
  "actions": [
    { "kind": "tree_seedlings", "quantity": 12 },
    { "kind": "waste_kg_sorted", "quantity": 4.5 },
    { "kind": "tree_seedlings", "quantity": 3 }
  ]
}
```

The summary endpoint only aggregates caller-supplied quantities; it does not calculate carbon savings. For a different frontend origin, set `GO_GREEN_ALLOWED_ORIGINS` to a comma-separated list of trusted origins before starting the server. If the browser calls a protected endpoint, send the session cookie with `credentials: 'include'`. Set `GO_GREEN_SECURE_COOKIES=true` when serving the API over HTTPS.

This is a development foundation, not a production identity service. It does not yet include password reset, email verification, login rate limits, or a complete security audit trail. SQLite stores data on one API host; production deployments that need multiple API instances should use a managed database and configure backups, HTTPS, secrets, and abuse protection.

## Build and checks

```bash
npm run typecheck
npm run lint
npm run build
```

Backend tests:

```bash
python -m pip install -r backend/test-requirements.txt
python -m pytest -q tests
```

GitHub Actions runs the frontend checks and backend tests for pushes to `main` and pull requests.

## Stack

- React 18 and TypeScript
- Vite
- Tailwind CSS
- Lucide icons
- Supabase client dependency is present for future backend integration; the current Impact Hub does not connect to Supabase.
- Optional FastAPI backend for activity quantity summaries
