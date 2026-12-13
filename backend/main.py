"""Go Green Mates API with local SQLite persistence and role-based actions.

The API is a development foundation. Deploy it only behind HTTPS, with a private
organizer invite code, a persistent database, and the production controls described
in the README.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
from collections import defaultdict
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from enum import Enum
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator, model_validator

SESSION_COOKIE = "go_green_session"
SESSION_DAYS = 14
PASSWORD_ITERATIONS = 600_000


class ActivityKind(str, Enum):
    tree_seedlings = "tree_seedlings"
    waste_kg_sorted = "waste_kg_sorted"
    learning_sessions = "learning_sessions"
    clean_energy_sessions = "clean_energy_sessions"


class ActivityCategory(str, Enum):
    tree_planting = "Tree planting"
    clean_ups = "Clean-ups"
    learning = "Learning"
    clean_energy = "Clean energy"

class ESGIndicator(str, Enum):
    seedlings = "seedlings"
    waste = "waste"
    energy = "energy"
    participants = "participants"
    learning = "learning"
    accessibility = "accessibility"
    checkins = "checkins"
    safety = "safety"
    complaints = "complaints"


ESG_INDICATORS = {
    ESGIndicator.seedlings: ("Environment", "Native seedlings planted", "seedlings"),
    ESGIndicator.waste: ("Environment", "Waste collected and sorted", "kg"),
    ESGIndicator.energy: ("Environment", "Clean-energy learning sessions", "sessions"),
    ESGIndicator.participants: ("Social", "Community participation", "people"),
    ESGIndicator.learning: ("Social", "People completing a learning session", "people"),
    ESGIndicator.accessibility: ("Social", "Activities with access support", "activities"),
    ESGIndicator.checkins: ("Governance", "Activities with organizer-confirmed attendance", "activities"),
    ESGIndicator.safety: ("Governance", "Activities with a safety briefing recorded", "activities"),
    ESGIndicator.complaints: ("Governance", "Feedback cases closed within the stated target", "cases"),
}


ACTIVITY_UNITS = {
    ActivityKind.tree_seedlings: "seedlings",
    ActivityKind.waste_kg_sorted: "kg",
    ActivityKind.learning_sessions: "sessions",
    ActivityKind.clean_energy_sessions: "sessions",
}


class RegisterRequest(BaseModel):
    display_name: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=12, max_length=128)
    organizer_invite_code: str | None = Field(default=None, max_length=256)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", normalized):
            raise ValueError("Enter a valid email address")
        return normalized

    @field_validator("display_name")
    @classmethod
    def trim_display_name(cls, value: str) -> str:
        trimmed = value.strip()
        if len(trimmed) < 2:
            raise ValueError("Display name must contain at least two characters")
        return trimmed


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        return value.strip().lower()


class ActivityAction(BaseModel):
    kind: ActivityKind
    quantity: Decimal = Field(gt=0, le=1_000_000)


class ImpactSummaryRequest(BaseModel):
    actions: list[ActivityAction] = Field(min_length=1, max_length=5_000)

class ESGRecordCreate(BaseModel):
    indicator_id: ESGIndicator
    period: str = Field(min_length=7, max_length=7)
    value: Decimal = Field(ge=0, le=1_000_000_000)
    evidence: str = Field(default="", max_length=240)

    @model_validator(mode="after")
    def validate_quantity(self) -> ESGRecordCreate:
        if self.indicator_id != ESGIndicator.waste and self.value != self.value.to_integral_value():
            raise ValueError("Use a whole number for counts")
        return self

    @field_validator("period")
    @classmethod
    def validate_period(cls, value: str) -> str:
        if (
            len(value) != 7
            or value[4] != "-"
            or not value.isascii()
            or value[:4] == "0000"
            or not value[:4].isdigit()
            or not value[5:].isdigit()
            or not 1 <= int(value[5:]) <= 12
        ):
            raise ValueError("period must use YYYY-MM format")
        return value

    @field_validator("evidence")
    @classmethod
    def trim_evidence(cls, value: str) -> str:
        return value.strip()


class AttendanceMonth(BaseModel):
    period: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    organizer_id: str = Field(min_length=1, max_length=64)

    @field_validator("period")
    @classmethod
    def valid_year(cls, period: str) -> str:
        if not 2 <= int(period[:4]) <= 9998:
            raise ValueError("Unsupported reporting year")
        return period


class AttendanceImport(AttendanceMonth):
    indicator_id: ESGIndicator
    expected_count: int = Field(gt=0, le=1_000_000_000)


class ESGRecordUpdate(ESGRecordCreate):
    revision: str = Field(pattern="^[0-9a-f]{64}$")


class ActivityCreate(BaseModel):
    title: str = Field(min_length=4, max_length=120)
    description: str = Field(min_length=10, max_length=2_000)
    category: ActivityCategory
    place: str = Field(min_length=2, max_length=160)
    starts_at: datetime
    capacity: int = Field(gt=0, le=50_000)

    @field_validator("starts_at")
    @classmethod
    def require_timezone_and_future_date(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("starts_at must include a timezone")
        normalized = value.astimezone(timezone.utc)
        if normalized <= datetime.now(timezone.utc):
            raise ValueError("Activity start time must be in the future")
        return normalized


def _connect(database_path: Path) -> sqlite3.Connection:
    connection = sqlite3.connect(database_path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


@contextmanager
def _database(database_path: Path):
    connection = _connect(database_path)
    try:
        yield connection
        connection.commit()
    except BaseException:
        connection.rollback()
        raise
    finally:
        connection.close()


def _initialize_database(database_path: Path) -> None:
    database_path.parent.mkdir(parents=True, exist_ok=True)
    with _database(database_path) as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                display_name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK (role IN ('participant', 'organizer')),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS activities (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                category TEXT NOT NULL,
                place TEXT NOT NULL,
                starts_at TEXT NOT NULL,
                capacity INTEGER NOT NULL CHECK (capacity > 0),
                created_by TEXT NOT NULL REFERENCES users(id),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS registrations (
                activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
                participant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                status TEXT NOT NULL DEFAULT 'registered'
                    CHECK (status IN ('registered', 'attended')),
                registered_at TEXT NOT NULL,
                checked_in_at TEXT,
                PRIMARY KEY (activity_id, participant_id)
            );
            CREATE TABLE IF NOT EXISTS activity_audit (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
                participant_id TEXT NOT NULL REFERENCES users(id),
                actor_id TEXT NOT NULL REFERENCES users(id),
                action TEXT NOT NULL CHECK (action IN ('registered', 'cancelled', 'checked_in')),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS esg_records (
                id TEXT PRIMARY KEY,
                created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                indicator_id TEXT NOT NULL,
                pillar TEXT NOT NULL CHECK (pillar IN ('Environment', 'Social', 'Governance')),
                indicator TEXT NOT NULL,
                period TEXT NOT NULL CHECK (length(period) = 7),
                value TEXT NOT NULL,
                unit TEXT NOT NULL,
                evidence TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'draft' CHECK (status = 'draft'),
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_esg_records_owner_period
                ON esg_records(created_by, period DESC, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_activities_starts_at ON activities(starts_at);
            CREATE INDEX IF NOT EXISTS idx_registrations_activity ON registrations(activity_id);
            CREATE INDEX IF NOT EXISTS idx_activity_audit_activity ON activity_audit(activity_id, created_at);
            """
        )


def _hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PASSWORD_ITERATIONS)
    return "$".join(
        (
            "pbkdf2_sha256",
            str(PASSWORD_ITERATIONS),
            salt.hex(),
            digest.hex(),
        )
    )


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        algorithm, iterations_text, salt_hex, digest_hex = stored_hash.split("$", 3)
        iterations = int(iterations_text)
        if algorithm != "pbkdf2_sha256" or not 100_000 <= iterations <= 2_000_000:
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
    except (ValueError, TypeError):
        return False
    actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return hmac.compare_digest(actual, expected)


def _public_user(user: sqlite3.Row | dict) -> dict[str, str]:
    return {
        "id": user["id"],
        "display_name": user["display_name"],
        "email": user["email"],
        "role": user["role"],
    }

def _public_esg_record(row: sqlite3.Row) -> dict:
    fields = [row[key] for key in ("id", "indicator_id", "period", "value", "evidence")]
    return {
        "revision": hashlib.sha256(json.dumps(fields).encode()).hexdigest(),
        "id": row["id"],
        "indicator_id": row["indicator_id"],
        "pillar": row["pillar"],
        "indicator": row["indicator"],
        "period": row["period"],
        "value": float(Decimal(row["value"])),
        "unit": row["unit"],
        "evidence": row["evidence"],
        "status": row["status"],
        "created_at": row["created_at"],
    }



def create_app(
    database_path: str | Path | None = None,
    organizer_invite_code: str | None = None,
    secure_cookies: bool | None = None,
) -> FastAPI:
    db_path = Path(
        database_path
        or os.getenv("GO_GREEN_DATABASE_PATH", Path(__file__).with_name("go-green.sqlite3"))
    ).resolve()
    invite_code = organizer_invite_code or os.getenv("GO_GREEN_ORGANIZER_INVITE_CODE")
    use_secure_cookies = (
        secure_cookies
        if secure_cookies is not None
        else os.getenv("GO_GREEN_SECURE_COOKIES", "false").lower() == "true"
    )
    _initialize_database(db_path)

    app = FastAPI(
        title="Go Green Mates API",
        version="0.3.0",
        description="Accounts, activities, organizer check-in, ESG draft records, and impact summaries.",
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
        allow_credentials=True,
        allow_methods=["DELETE", "GET", "POST", "PUT"],
        allow_headers=["Content-Type"],
    )
    app.state.database_path = db_path

    def current_user(request: Request) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE)
        if not token:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sign in required")
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        with _database(db_path) as connection:
            user = connection.execute(
                """
                SELECT users.id, users.display_name, users.email, users.role
                FROM sessions JOIN users ON users.id = sessions.user_id
                WHERE sessions.token_hash = ? AND sessions.expires_at > ?
                """,
                (token_hash, int(datetime.now(timezone.utc).timestamp())),
            ).fetchone()
        if not user:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired; sign in again")
        return _public_user(user)

    def organizer_user(user: dict[str, str] = Depends(current_user)) -> dict[str, str]:
        if user["role"] != "organizer":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organizer access required")
        return user

    def issue_session(user_id: str, response: Response) -> None:
        token = secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        expires_at = int((datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).timestamp())
        with _database(db_path) as connection:
            connection.execute(
                "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                (token_hash, user_id, expires_at),
            )
        response.set_cookie(
            SESSION_COOKIE,
            token,
            max_age=SESSION_DAYS * 24 * 60 * 60,
            httponly=True,
            secure=use_secure_cookies,
            samesite="lax",
            path="/",
        )

    @app.get("/api/health")
    def health_check() -> dict[str, str]:
        return {"status": "ok", "service": "go-green-mates-api"}

    @app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
    def register_account(payload: RegisterRequest, response: Response) -> dict:
        role = "participant"
        if invite_code and payload.organizer_invite_code:
            if hmac.compare_digest(payload.organizer_invite_code, invite_code):
                role = "organizer"
        user_id = str(uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        password_hash = _hash_password(payload.password)
        try:
            with _database(db_path) as connection:
                connection.execute(
                    """
                    INSERT INTO users (id, display_name, email, password_hash, role, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (user_id, payload.display_name, payload.email, password_hash, role, created_at),
                )
        except sqlite3.IntegrityError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists") from error
        issue_session(user_id, response)
        return {"user": {"id": user_id, "display_name": payload.display_name, "email": payload.email, "role": role}}

    @app.post("/api/auth/login")
    def login(payload: LoginRequest, response: Response) -> dict:
        with _database(db_path) as connection:
            user = connection.execute(
                "SELECT * FROM users WHERE email = ? COLLATE NOCASE", (payload.email,)
            ).fetchone()
        if not user or not _verify_password(payload.password, user["password_hash"]):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Email or password is incorrect")
        issue_session(user["id"], response)
        return {"user": _public_user(user)}

    @app.get("/api/auth/me")
    def read_current_user(user: dict[str, str] = Depends(current_user)) -> dict:
        return {"user": user}

    @app.post("/api/auth/logout")
    def logout(request: Request, response: Response) -> dict[str, str]:
        token = request.cookies.get(SESSION_COOKIE)
        if token:
            token_hash = hashlib.sha256(token.encode()).hexdigest()
            with _database(db_path) as connection:
                connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
        response.delete_cookie(SESSION_COOKIE, path="/", httponly=True, secure=use_secure_cookies, samesite="lax")
        return {"status": "signed_out"}

    @app.get("/api/activities")
    def list_activities() -> dict[str, list[dict]]:
        with _database(db_path) as connection:
            rows = connection.execute(
                """
                SELECT a.id, a.title, a.description, a.category, a.place, a.starts_at, a.capacity, a.created_by,
                       (SELECT COUNT(*) FROM registrations r WHERE r.activity_id = a.id) AS registered_count
                FROM activities a ORDER BY a.starts_at
                """
            ).fetchall()
        return {"activities": [dict(row) for row in rows]}

    @app.get("/api/my/registrations")
    def list_my_registrations(user: dict[str, str] = Depends(current_user)) -> dict[str, list[dict]]:
        with _database(db_path) as connection:
            rows = connection.execute(
                """
                SELECT registrations.activity_id, registrations.status,
                       registrations.registered_at, registrations.checked_in_at,
                       activities.title, activities.category, activities.place,
                       activities.starts_at
                FROM registrations JOIN activities ON activities.id = registrations.activity_id
                WHERE registrations.participant_id = ? ORDER BY activities.starts_at
                """,
                (user["id"],),
            ).fetchall()
        return {"registrations": [dict(row) for row in rows]}

    @app.post("/api/activities", status_code=status.HTTP_201_CREATED)
    def create_activity(payload: ActivityCreate, user: dict[str, str] = Depends(organizer_user)) -> dict:
        activity_id = str(uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        with _database(db_path) as connection:
            connection.execute(
                """
                INSERT INTO activities (id, title, description, category, place, starts_at, capacity, created_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    activity_id,
                    payload.title.strip(),
                    payload.description.strip(),
                    payload.category.value,
                    payload.place.strip(),
                    payload.starts_at.isoformat(),
                    payload.capacity,
                    user["id"],
                    created_at,
                ),
            )
        return {"activity": {"id": activity_id, **payload.model_dump(mode="json"), "registered_count": 0}}

    @app.post("/api/activities/{activity_id}/registrations", status_code=status.HTTP_201_CREATED)
    def register_for_activity(activity_id: str, user: dict[str, str] = Depends(current_user)) -> dict[str, str]:
        if user["role"] != "participant":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only participants can register")
        registered_at = datetime.now(timezone.utc).isoformat()
        try:
            with _database(db_path) as connection:
                connection.execute("BEGIN IMMEDIATE")
                activity = connection.execute(
                    "SELECT capacity, starts_at FROM activities WHERE id = ?", (activity_id,)
                ).fetchone()
                if not activity:
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found")
                if datetime.fromisoformat(activity["starts_at"]) <= datetime.now(timezone.utc):
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Registration is closed")
                existing = connection.execute(
                    "SELECT 1 FROM registrations WHERE activity_id = ? AND participant_id = ?",
                    (activity_id, user["id"]),
                ).fetchone()
                if existing:
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Already registered")
                count = connection.execute(
                    "SELECT COUNT(*) FROM registrations WHERE activity_id = ?", (activity_id,)
                ).fetchone()[0]
                if count >= activity["capacity"]:
                    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Activity is full")
                connection.execute(
                    "INSERT INTO registrations (activity_id, participant_id, registered_at) VALUES (?, ?, ?)",
                    (activity_id, user["id"], registered_at),
                )
                connection.execute(
                    "INSERT INTO activity_audit (activity_id, participant_id, actor_id, action, created_at) VALUES (?, ?, ?, 'registered', ?)",
                    (activity_id, user["id"], user["id"], registered_at),
                )
        except sqlite3.IntegrityError as error:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Could not save registration") from error
        return {"activity_id": activity_id, "status": "registered"}

    @app.delete("/api/activities/{activity_id}/registrations", status_code=status.HTTP_204_NO_CONTENT)
    def cancel_registration(activity_id: str, user: dict[str, str] = Depends(current_user)) -> Response:
        if user["role"] != "participant":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only participants can cancel a registration")
        with _database(db_path) as connection:
            activity = connection.execute(
                "SELECT starts_at FROM activities WHERE id = ?", (activity_id,)
            ).fetchone()
            if not activity:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found")
            if datetime.fromisoformat(activity["starts_at"]) <= datetime.now(timezone.utc):
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Registration can no longer be cancelled")
            registration = connection.execute(
                "SELECT status FROM registrations WHERE activity_id = ? AND participant_id = ?",
                (activity_id, user["id"]),
            ).fetchone()
            if not registration:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Registration not found")
            if registration["status"] != "registered":
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Attended registrations cannot be cancelled")
            connection.execute(
                "INSERT INTO activity_audit (activity_id, participant_id, actor_id, action, created_at) VALUES (?, ?, ?, 'cancelled', ?)",
                (activity_id, user["id"], user["id"], datetime.now(timezone.utc).isoformat()),
            )
            connection.execute(
                "DELETE FROM registrations WHERE activity_id = ? AND participant_id = ?",
                (activity_id, user["id"]),
            )
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.get("/api/activities/{activity_id}/audit")
    def list_activity_audit(activity_id: str, user: dict[str, str] = Depends(organizer_user)) -> dict[str, list[dict]]:
        with _database(db_path) as connection:
            activity = connection.execute(
                "SELECT id FROM activities WHERE id = ? AND created_by = ?",
                (activity_id, user["id"]),
            ).fetchone()
            if not activity:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found")
            rows = connection.execute(
                """
                SELECT activity_audit.action, activity_audit.created_at,
                       participants.display_name AS participant_name,
                       actors.display_name AS actor_name
                FROM activity_audit
                JOIN users AS participants ON participants.id = activity_audit.participant_id
                JOIN users AS actors ON actors.id = activity_audit.actor_id
                WHERE activity_audit.activity_id = ?
                ORDER BY activity_audit.created_at DESC, activity_audit.id DESC
                LIMIT 100
                """,
                (activity_id,),
            ).fetchall()
        return {"events": [dict(row) for row in rows]}

    @app.get("/api/activities/{activity_id}/registrations")
    def list_registrations(activity_id: str, user: dict[str, str] = Depends(organizer_user)) -> dict[str, list[dict]]:
        with _database(db_path) as connection:
            activity = connection.execute(
                "SELECT id FROM activities WHERE id = ? AND created_by = ?",
                (activity_id, user["id"]),
            ).fetchone()
            if not activity:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found")
            rows = connection.execute(
                """
                SELECT users.id AS participant_id, users.display_name, users.email,
                       registrations.status, registrations.registered_at, registrations.checked_in_at
                FROM registrations JOIN users ON users.id = registrations.participant_id
                WHERE registrations.activity_id = ? ORDER BY users.display_name
                """,
                (activity_id,),
            ).fetchall()
        return {"registrations": [dict(row) for row in rows]}

    @app.post("/api/activities/{activity_id}/registrations/{participant_id}/check-in")
    def check_in_participant(activity_id: str, participant_id: str, user: dict[str, str] = Depends(organizer_user)) -> dict[str, str]:
        checked_in_at = datetime.now(timezone.utc).isoformat()
        with _database(db_path) as connection:
            activity = connection.execute(
                "SELECT starts_at FROM activities WHERE id = ? AND created_by = ?",
                (activity_id, user["id"]),
            ).fetchone()
            if not activity:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found")
            if datetime.fromisoformat(activity["starts_at"]) > datetime.now(timezone.utc):
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Check-in opens after the activity starts")
            result = connection.execute(
                """
                UPDATE registrations SET status = 'attended', checked_in_at = ?
                WHERE activity_id = ? AND participant_id = ? AND status = 'registered'
                """,
                (checked_in_at, activity_id, participant_id),
            )
            if result.rowcount == 0:
                registration = connection.execute(
                    "SELECT status FROM registrations WHERE activity_id = ? AND participant_id = ?",
                    (activity_id, participant_id),
                ).fetchone()
                if not registration:
                    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Participant registration not found")
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Participant is already checked in")
            connection.execute(
                "INSERT INTO activity_audit (activity_id, participant_id, actor_id, action, created_at) VALUES (?, ?, ?, 'checked_in', ?)",
                (activity_id, participant_id, user["id"], checked_in_at),
            )
        return {"activity_id": activity_id, "participant_id": participant_id, "status": "attended"}

    @app.get("/api/esg/records")
    def list_esg_records(user: dict[str, str] = Depends(organizer_user)) -> dict[str, list[dict]]:
        with _database(db_path) as connection:
            rows = connection.execute(
                """
                SELECT id, indicator_id, pillar, indicator, period, value, unit, evidence, status, created_at
                FROM esg_records
                WHERE created_by = ?
                ORDER BY period DESC, created_at DESC
                """,
                (user["id"],),
            ).fetchall()
        return {"records": [_public_esg_record(row) for row in rows]}

    @app.post("/api/esg/records", status_code=status.HTTP_201_CREATED)
    def create_esg_record(
        payload: ESGRecordCreate,
        user: dict[str, str] = Depends(organizer_user),
    ) -> dict[str, dict]:
        with _database(db_path) as connection:
            return insert_esg_record(connection, payload, user)

    def insert_esg_record(connection: sqlite3.Connection, payload: ESGRecordCreate, user: dict) -> dict:
        pillar, indicator, unit = ESG_INDICATORS[payload.indicator_id]
        record_id = str(uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        connection.execute(
            """
            INSERT INTO esg_records
                (id, created_by, indicator_id, pillar, indicator, period, value, unit, evidence, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)
            """,
            (
                record_id,
                user["id"],
                payload.indicator_id.value,
                pillar,
                indicator,
                payload.period,
                str(payload.value),
                unit,
                payload.evidence,
                created_at,
            ),
        )
        row = connection.execute(
            """
            SELECT id, indicator_id, pillar, indicator, period, value, unit, evidence, status, created_at
            FROM esg_records WHERE id = ? AND created_by = ?
            """,
            (record_id, user["id"]),
        ).fetchone()
        return {"record": _public_esg_record(row)}

    def attendance_summary(connection: sqlite3.Connection, payload: AttendanceMonth, user: dict) -> dict:
        if payload.organizer_id != user["id"]:
            raise HTTPException(status_code=409, detail="Account changed. Reload before importing.")
        year, month = map(int, payload.period.split("-"))
        east_africa = timezone(timedelta(hours=3))
        start = datetime(year, month, 1, tzinfo=east_africa)
        end = datetime(year + month // 12, month % 12 + 1, 1, tzinfo=east_africa)
        counts = connection.execute(
            """
            SELECT COUNT(DISTINCT r.participant_id) AS participants,
                   COUNT(DISTINCT a.id) AS checkins, COUNT(*) AS visits
            FROM activities a JOIN registrations r ON r.activity_id = a.id
            WHERE a.created_by = ? AND a.starts_at >= ? AND a.starts_at < ?
              AND r.status = 'attended' AND r.checked_in_at IS NOT NULL
            """,
            (user["id"], start.astimezone(timezone.utc).isoformat(), end.astimezone(timezone.utc).isoformat()),
        ).fetchone()
        existing = connection.execute(
            """
            SELECT DISTINCT indicator_id FROM esg_records
            WHERE created_by = ? AND period = ? AND indicator_id IN ('participants', 'checkins')
            """,
            (user["id"], payload.period),
        ).fetchall()
        return {**dict(counts), "existing": [row["indicator_id"] for row in existing]}

    @app.post("/api/esg/attendance/preview")
    def preview_attendance(payload: AttendanceMonth, user: dict = Depends(organizer_user)) -> dict:
        with _database(db_path) as connection:
            return attendance_summary(connection, payload, user)

    @app.post("/api/esg/attendance/import", status_code=201)
    def import_attendance(payload: AttendanceImport, user: dict = Depends(organizer_user)) -> dict:
        key = payload.indicator_id.value
        if key not in ("participants", "checkins"):
            raise HTTPException(status_code=422, detail="Choose an attendance indicator.")
        with _database(db_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            summary = attendance_summary(connection, payload, user)
            if key in summary["existing"]:
                raise HTTPException(status_code=409, detail="This month already has a draft for that indicator. Reload to review it.")
            if summary[key] != payload.expected_count:
                raise HTTPException(status_code=409, detail="Attendance has changed. Preview this month again.")
            measure = "Distinct participant accounts" if key == "participants" else "Activities with check-ins"
            snapshot = datetime.now(timezone.utc).isoformat(timespec="seconds")
            draft = ESGRecordCreate(
                indicator_id=payload.indicator_id, period=payload.period, value=summary[key],
                evidence=f"Impact Hub | {measure} | {payload.period} activity starts (EAT) | Snapshot {snapshot}",
            )
            return insert_esg_record(connection, draft, user)

    @app.put("/api/esg/records/{record_id}")
    def update_esg_record(
        record_id: str,
        payload: ESGRecordUpdate,
        user: dict[str, str] = Depends(organizer_user),
    ) -> dict:
        pillar, indicator, unit = ESG_INDICATORS[payload.indicator_id]
        lookup = "SELECT * FROM esg_records WHERE id = ? AND created_by = ? AND status = 'draft'"
        owner_key = (record_id, user["id"])
        with _database(db_path) as connection:
            connection.execute("BEGIN IMMEDIATE")
            current = connection.execute(lookup, owner_key).fetchone()
            if current is None:
                raise HTTPException(status_code=404, detail="Draft no longer available. Reload the page.")
            if payload.revision != _public_esg_record(current)["revision"]:
                raise HTTPException(
                    status_code=409,
                    detail="This draft has changed. Copy your edits and reload before trying again.",
                )
            connection.execute(
                """
                UPDATE esg_records SET indicator_id = ?, pillar = ?, indicator = ?,
                    period = ?, value = ?, unit = ?, evidence = ?
                WHERE id = ? AND created_by = ? AND status = 'draft'
                """,
                (payload.indicator_id.value, pillar, indicator, payload.period,
                 str(payload.value), unit, payload.evidence, *owner_key),
            )
            updated = connection.execute(lookup, owner_key).fetchone()
        return {"record": _public_esg_record(updated)}

    @app.delete("/api/esg/records/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_esg_record(
        record_id: str,
        user: dict[str, str] = Depends(organizer_user),
    ) -> Response:
        with _database(db_path) as connection:
            result = connection.execute(
                "DELETE FROM esg_records WHERE id = ? AND created_by = ? AND status = 'draft'",
                (record_id, user["id"]),
            )
            if result.rowcount == 0:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Draft ESG record not found")
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.post("/api/impact/summary")
    def summarize_impact(payload: ImpactSummaryRequest) -> dict:
        totals: dict[ActivityKind, Decimal] = defaultdict(Decimal)
        for action in payload.actions:
            totals[action.kind] += action.quantity
        return {
            "actions_received": len(payload.actions),
            "verification": "not_performed",
            "items": [
                {
                    "kind": kind.value,
                    "quantity": float(quantity.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
                    "unit": ACTIVITY_UNITS[kind],
                }
                for kind, quantity in sorted(totals.items(), key=lambda item: item[0].value)
            ],
            "note": "Quantities are user supplied; attendance and environmental outcomes are not verified.",
        }

    return app


app = create_app()
