"""Optional Python API for summarising Go Green Mates activity records.

This API aggregates quantities supplied by the caller. It does not verify attendance
or convert activities into estimated carbon savings.
"""
from __future__ import annotations

import os
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
from enum import Enum

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field


class ActivityKind(str, Enum):
    tree_seedlings = "tree_seedlings"
    waste_kg_sorted = "waste_kg_sorted"
    learning_sessions = "learning_sessions"
    clean_energy_sessions = "clean_energy_sessions"


ACTIVITY_UNITS = {
    ActivityKind.tree_seedlings: "seedlings",
    ActivityKind.waste_kg_sorted: "kg",
    ActivityKind.learning_sessions: "sessions",
    ActivityKind.clean_energy_sessions: "sessions",
}

app = FastAPI(
    title="Go Green Mates API",
    version="0.1.0",
    description=(
        "A small optional API for aggregating activity quantities. "
        "It does not verify submitted records or estimate carbon savings."
    ),
)

allowed_origins = [
    origin.strip()
    for origin in os.getenv(
        "GO_GREEN_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


class ActivityAction(BaseModel):
    kind: ActivityKind
    quantity: Decimal = Field(gt=0, le=1_000_000)


class ImpactSummaryRequest(BaseModel):
    actions: list[ActivityAction] = Field(min_length=1, max_length=5_000)


@app.get("/api/health")
def health_check() -> dict[str, str]:
    """Report whether the API process is responding."""
    return {"status": "ok", "service": "go-green-mates-api"}


@app.post("/api/impact/summary")
def summarize_impact(payload: ImpactSummaryRequest) -> dict:
    """Group submitted activity quantities by type and unit."""
    totals: dict[ActivityKind, Decimal] = defaultdict(Decimal)
    for action in payload.actions:
        totals[action.kind] += action.quantity

    return {
        "actions_received": len(payload.actions),
        "verification": "not_performed",
        "items": [
            {
                "kind": kind.value,
                "quantity": float(
                    quantity.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                ),
                "unit": ACTIVITY_UNITS[kind],
            }
            for kind, quantity in sorted(totals.items(), key=lambda item: item[0].value)
        ],
        "note": "Quantities are user supplied; attendance and environmental outcomes are not verified.",
    }
