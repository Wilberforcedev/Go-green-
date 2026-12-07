# Go Green Mates

Go Green Mates helps people discover community environmental activities, take part, and understand the impact they make.

## Impact Hub prototype

The Impact Hub is an interactive front-end prototype for four core journeys:

- **Discover activities:** search and filter sample tree-planting, clean-up, learning and clean-energy activities by category and location.
- **Understand Green Points:** see how points are earned after attendance is confirmed, with a clear explanation that points are participation records rather than cash.
- **Track personal impact:** review joined activities, organizer-confirmed actions and the associated sample impact measures.
- **Organizer check-in:** confirm attendance in a simple organizer view and see how confirmations update the participant dashboard.

### Demo limitations

The activity catalog, point values, and reward examples are sample content. Sign-ups, confirmations, and points are saved in the current browser's local storage. They do not sync between devices and do not provide secure identity or organizer verification. The reward cards are concepts, not live offers. Before using this for real participants, connect authenticated participant and organizer accounts to a shared backend, add audit history and abuse protection, and verify the activity and impact data with local partners.

## Run locally

Requirements: Node.js 18+ and npm.

```bash
npm install
npm run dev
```

The Vite development server prints its local URL after startup.

## Optional Python API

The `backend/` folder contains a small FastAPI service for grouping activity quantities by type. It is optional; the React demo continues to run without it.

Requirements: Python 3.10+.

```bash
python -m venv .venv
# macOS/Linux
source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements.txt
uvicorn backend.main:app --reload
```

The API runs at `http://127.0.0.1:8000`. Interactive endpoint documentation is available at `http://127.0.0.1:8000/docs`.

To show API summaries in the React app, start the API, then in a second terminal copy `.env.example` to `.env.local` and run `npm run dev`. In Windows PowerShell, use `Copy-Item .env.example .env.local`. Restart Vite after changing this setting. The **My impact** tab sends only the demo actions marked verified to the API. If the service is not configured or cannot be reached, the app keeps using its browser-saved demo data.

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

The summary endpoint only aggregates caller-supplied quantities. It does not verify attendance, save records, or calculate carbon savings. The service has no authentication or database, so keep it local until those protections are added. For a different frontend origin, set `GO_GREEN_ALLOWED_ORIGINS` to a comma-separated list of trusted origins before starting the server.

## Build and checks

```bash
npm run typecheck
npm run lint
npm run build
```

## Stack

- React 18 and TypeScript
- Vite
- Tailwind CSS
- Lucide icons
- Supabase client dependency is present for future backend integration; the current Impact Hub does not connect to Supabase.
- Optional FastAPI backend for activity quantity summaries
