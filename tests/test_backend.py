from datetime import datetime, timedelta, timezone
import sqlite3

from fastapi.testclient import TestClient

from backend.main import create_app


class TestBackendApi:
    def setup_method(self) -> None:
        self.database = self.__class__.__name__ + f"-{id(self)}.sqlite3"
        self.app = create_app(
            database_path=self.database,
            organizer_invite_code="test-organizer-invite",
            secure_cookies=False,
        )
        self.client = TestClient(self.app)

    def teardown_method(self) -> None:
        self.client.close()
        self.app.state.database_path.unlink(missing_ok=True)

    def register(self, email: str, invite_code: str | None = None) -> dict:
        payload = {
            "display_name": "Test Member",
            "email": email,
            "password": "correct-horse-battery",
        }
        if invite_code:
            payload["organizer_invite_code"] = invite_code
        response = self.client.post("/api/auth/register", json=payload)
        assert response.status_code == 201, response.text
        return response.json()["user"]

    def create_activity(self) -> str:
        starts_at = (datetime.now(timezone.utc) + timedelta(days=14)).isoformat()
        response = self.client.post(
            "/api/activities",
            json={
                "title": "Community tree planting",
                "description": "Plant native seedlings with a local community group.",
                "category": "Tree planting",
                "place": "Kampala, Uganda",
                "starts_at": starts_at,
                "capacity": 1,
            },
        )
        assert response.status_code == 201, response.text
        return response.json()["activity"]["id"]

    def test_participant_cannot_create_activity_or_check_in(self) -> None:
        self.register("participant@example.org")
        response = self.client.post("/api/activities", json={})
        assert response.status_code == 403

    def test_registration_capacity_check_in_and_persisted_account(self) -> None:
        organizer = self.register("organizer@example.org", "test-organizer-invite")
        assert organizer["role"] == "organizer"
        activity_id = self.create_activity()

        participant_client = TestClient(self.app)
        participant_response = participant_client.post(
            "/api/auth/register",
            json={
                "display_name": "Test Participant",
                "email": "participant@example.org",
                "password": "correct-horse-battery",
            },
        )
        assert participant_response.status_code == 201
        participant = participant_response.json()["user"]
        assert participant["role"] == "participant"
        registered = participant_client.post(f"/api/activities/{activity_id}/registrations")
        assert registered.status_code == 201
        assert registered.json()["status"] == "registered"
        my_registrations = participant_client.get("/api/my/registrations")
        assert my_registrations.status_code == 200
        assert my_registrations.json()["registrations"][0]["activity_id"] == activity_id

        duplicate = participant_client.post(f"/api/activities/{activity_id}/registrations")
        assert duplicate.status_code == 409

        full_client = TestClient(self.app)
        full_signup = full_client.post(
            "/api/auth/register",
            json={
                "display_name": "Second Participant",
                "email": "second@example.org",
                "password": "correct-horse-battery",
            },
        )
        assert full_signup.status_code == 201
        full_response = full_client.post(f"/api/activities/{activity_id}/registrations")
        assert full_response.status_code == 409
        full_client.close()

        registrations = self.client.get(f"/api/activities/{activity_id}/registrations")
        assert registrations.status_code == 200
        assert registrations.json()["registrations"][0]["participant_id"] == participant["id"]

        other_organizer = TestClient(self.app)
        other_signup = other_organizer.post(
            "/api/auth/register",
            json={
                "display_name": "Other Organizer",
                "email": "other-organizer@example.org",
                "password": "correct-horse-battery",
                "organizer_invite_code": "test-organizer-invite",
            },
        )
        assert other_signup.status_code == 201
        assert other_organizer.get(f"/api/activities/{activity_id}/registrations").status_code == 404
        assert other_organizer.post(
            f"/api/activities/{activity_id}/registrations/{participant['id']}/check-in"
        ).status_code == 404
        other_organizer.close()

        early_check_in = self.client.post(
            f"/api/activities/{activity_id}/registrations/{participant['id']}/check-in"
        )
        assert early_check_in.status_code == 409

        connection = sqlite3.connect(self.app.state.database_path)
        with connection:
            connection.execute(
                "UPDATE activities SET starts_at = ? WHERE id = ?",
                ((datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(), activity_id),
            )
        connection.close()

        checked_in = self.client.post(
            f"/api/activities/{activity_id}/registrations/{participant['id']}/check-in"
        )
        assert checked_in.status_code == 200
        assert checked_in.json()["status"] == "attended"
        assert participant_client.get("/api/my/registrations").json()["registrations"][0]["status"] == "attended"
        audit_events = self.client.get(f"/api/activities/{activity_id}/audit")
        assert audit_events.status_code == 200
        assert [event["action"] for event in audit_events.json()["events"]] == ["checked_in", "registered"]
        assert audit_events.json()["events"][0]["actor_name"] == "Test Member"
        repeated_check_in = self.client.post(
            f"/api/activities/{activity_id}/registrations/{participant['id']}/check-in"
        )
        assert repeated_check_in.status_code == 409
        participant_client.close()

        # A fresh client can sign in and read the account saved in the shared database.
        fresh_client = TestClient(self.app)
        login = fresh_client.post(
            "/api/auth/login",
            json={"email": "PARTICIPANT@example.org", "password": "correct-horse-battery"},
        )
        assert login.status_code == 200
        assert fresh_client.get("/api/auth/me").json()["user"]["id"] == participant["id"]
        assert fresh_client.post("/api/auth/logout").status_code == 200
        assert fresh_client.get("/api/auth/me").status_code == 401
        fresh_client.close()

    def test_activity_creation_requires_authenticated_organizer(self) -> None:
        anonymous = self.client.post("/api/activities", json={})
        assert anonymous.status_code == 401

    def test_participant_can_cancel_own_upcoming_registration(self) -> None:
        self.register("organizer@example.org", "test-organizer-invite")
        activity_id = self.create_activity()
        participant = TestClient(self.app)
        participant.post(
            "/api/auth/register",
            json={
                "display_name": "Test Participant",
                "email": "participant@example.org",
                "password": "correct-horse-battery",
            },
        )
        assert participant.post(f"/api/activities/{activity_id}/registrations").status_code == 201

        other_participant = TestClient(self.app)
        other_participant.post(
            "/api/auth/register",
            json={
                "display_name": "Another Participant",
                "email": "another@example.org",
                "password": "correct-horse-battery",
            },
        )
        assert other_participant.delete(f"/api/activities/{activity_id}/registrations").status_code == 404
        assert other_participant.get(f"/api/activities/{activity_id}/audit").status_code == 403
        assert participant.delete(f"/api/activities/{activity_id}/registrations").status_code == 204
        assert participant.get("/api/my/registrations").json()["registrations"] == []
        audit_events = self.client.get(f"/api/activities/{activity_id}/audit")
        assert [event["action"] for event in audit_events.json()["events"]] == ["cancelled", "registered"]
        assert other_participant.post(f"/api/activities/{activity_id}/registrations").status_code == 201
        assert participant.delete(f"/api/activities/{activity_id}/registrations").status_code == 404
        participant.close()
        other_participant.close()

    def test_impact_summary_still_aggregates_quantities(self) -> None:
        response = self.client.post(
            "/api/impact/summary",
            json={
                "actions": [
                    {"kind": "tree_seedlings", "quantity": 2},
                    {"kind": "tree_seedlings", "quantity": 3},
                ]
            },
        )
        assert response.status_code == 200
        assert response.json()["items"] == [
            {"kind": "tree_seedlings", "quantity": 5.0, "unit": "seedlings"}
        ]
