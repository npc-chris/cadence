"""Comprehensive API & engine tests for Cadence using FastAPI TestClient against a temporary SQLite DB."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

# Ensure cadence/ is importable whether invoked from cadence/ or repo root
CADENCE_ROOT = Path(__file__).resolve().parent.parent
if str(CADENCE_ROOT) not in sys.path:
    sys.path.insert(0, str(CADENCE_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend import db, gemma  # noqa: E402
from backend.main import app  # noqa: E402


class CadenceAPITestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmpdir.name) / "test_cadence.db"
        self._prev_env = os.environ.get("CADENCE_DB_PATH")
        os.environ["CADENCE_DB_PATH"] = str(self.db_path)
        db.init_db(self.db_path)
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self.client.close()
        if self._prev_env is None:
            os.environ.pop("CADENCE_DB_PATH", None)
        else:
            os.environ["CADENCE_DB_PATH"] = self._prev_env
        self._tmpdir.cleanup()

    def test_bootstrap_and_exact_seeded_timetable(self) -> None:
        resp = self.client.get("/api/bootstrap")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()

        for key in (
            "categories",
            "slots",
            "blocks",
            "presets",
            "active_preset",
            "tasks",
            "recent_sessions",
            "today_checkin",
            "settings",
            "analytics_summary",
        ):
            self.assertIn(key, data)

        self.assertEqual(len(data["categories"]), 12)
        self.assertEqual(len(data["slots"]), 12)
        self.assertEqual(len(data["blocks"]), 84)
        self.assertEqual(len(data["presets"]), 2)
        self.assertEqual(data["active_preset"], "Blank Week")
        self.assertEqual(len(data["tasks"]), 0)

        preset_names = {p["name"] for p in data["presets"]}
        self.assertEqual(preset_names, {"Blank Week", "Balanced Focus Template"})

        by_key = {(b["day_of_week"], b["slot_index"]): b for b in data["blocks"]}
        self.assertEqual(by_key[(0, 0)]["duration_minutes"], 180)
        # All 84 default blocks are clean Open (personal), flexible on Fri-Sun
        for d in range(7):
            for s in range(12):
                blk = by_key[(d, s)]
                self.assertEqual(blk["label"], "Open")
                self.assertEqual(blk["category_slug"], "personal")
                self.assertEqual(blk["is_flexible"], d in (4, 5, 6))
                self.assertFalse(blk["is_kitchen_override"])

    def test_block_patch_swap_bulk_apply_undo_and_reset(self) -> None:
        blocks = self.client.get("/api/blocks").json()
        by_key = {(b["day_of_week"], b["slot_index"]): b for b in blocks}

        mon_slot4 = by_key[(0, 4)]
        tue_slot4 = by_key[(1, 4)]

        # PATCH single block
        patch_resp = self.client.patch(
            f"/api/blocks/{mon_slot4['id']}",
            json={"label": "Deep Work", "category_slug": "study", "notes": "Focus on Chapter 2 synthesis"},
        )
        self.assertEqual(patch_resp.status_code, 200)
        self.assertEqual(patch_resp.json()["notes"], "Focus on Chapter 2 synthesis")
        self.assertEqual(patch_resp.json()["label"], "Deep Work")

        # SWAP two blocks
        swap_resp = self.client.post(
            "/api/blocks/swap",
            json={"block_a_id": mon_slot4["id"], "block_b_id": tue_slot4["id"]},
        )
        self.assertEqual(swap_resp.status_code, 200)
        swapped = swap_resp.json()["blocks"]
        self.assertEqual(swapped[0]["label"], "Open")
        self.assertEqual(swapped[1]["label"], "Deep Work")

        # BULK APPLY with snapshot
        bulk_resp = self.client.post(
            "/api/blocks/bulk-apply",
            json={
                "reason": "Test Friday kitchen shift",
                "changes": [
                    {
                        "day_of_week": 4,
                        "slot_index": 3,
                        "label": "Kitchen Duty",
                        "category_slug": "kitchen",
                        "notes": "Cooking shift",
                        "is_kitchen_override": True,
                    }
                ],
            },
        )
        self.assertEqual(bulk_resp.status_code, 200)
        bulk_data = bulk_resp.json()
        self.assertEqual(bulk_data["applied_count"], 1)
        self.assertIsInstance(bulk_data["snapshot_id"], int)

        fri_slot3 = next(b for b in bulk_data["blocks"] if b["day_of_week"] == 4 and b["slot_index"] == 3)
        self.assertEqual(fri_slot3["label"], "Kitchen Duty")
        self.assertTrue(fri_slot3["is_kitchen_override"])

        # UNDO restores previous state
        undo_resp = self.client.post("/api/blocks/undo")
        self.assertEqual(undo_resp.status_code, 200)
        undo_data = undo_resp.json()
        self.assertTrue(undo_data["restored"])
        self.assertEqual(undo_data["reason"], "Test Friday kitchen shift")
        fri_slot3_restored = next(b for b in undo_data["blocks"] if b["day_of_week"] == 4 and b["slot_index"] == 3)
        self.assertEqual(fri_slot3_restored["label"], "Open")
        self.assertFalse(fri_slot3_restored["is_kitchen_override"])

        # RESET DEFAULT restores Blank Week (including undoing the earlier swap)
        reset_resp = self.client.post("/api/blocks/reset-default")
        self.assertEqual(reset_resp.status_code, 200)
        reset_by_key = {(b["day_of_week"], b["slot_index"]): b for b in reset_resp.json()["blocks"]}
        self.assertEqual(reset_by_key[(0, 4)]["label"], "Open")
        self.assertEqual(reset_by_key[(1, 4)]["label"], "Open")

    def test_presets_lifecycle_and_kitchen_mode(self) -> None:
        presets = self.client.get("/api/presets").json()
        balanced_preset = next(p for p in presets if p["name"] == "Balanced Focus Template")
        self.assertTrue(balanced_preset["is_builtin"])

        # Cannot delete built-in preset
        del_builtin = self.client.delete(f"/api/presets/{balanced_preset['id']}")
        self.assertEqual(del_builtin.status_code, 400)

        # Apply built-in Balanced Focus Template
        apply_resp = self.client.post(f"/api/presets/{balanced_preset['id']}/apply")
        self.assertEqual(apply_resp.status_code, 200)
        by_key = {(b["day_of_week"], b["slot_index"]): b for b in apply_resp.json()["blocks"]}
        self.assertEqual(by_key[(0, 0)]["label"], "Deep Work")
        self.assertEqual(by_key[(0, 0)]["category_slug"], "study")
        self.assertEqual(by_key[(0, 2)]["label"], "Lunch")

        # Create custom preset
        create_resp = self.client.post(
            "/api/presets",
            json={"name": "Exam Crunch Week", "description": "Extra evening study slots"},
        )
        self.assertEqual(create_resp.status_code, 201)
        custom_id = create_resp.json()["id"]

        # Delete custom preset
        del_resp = self.client.delete(f"/api/presets/{custom_id}")
        self.assertEqual(del_resp.status_code, 200)
        self.assertEqual(del_resp.json(), {"deleted": True})

    def test_exports_ics_and_markdown(self) -> None:
        ics_resp = self.client.get("/api/export/ics")
        self.assertEqual(ics_resp.status_code, 200)
        self.assertIn("text/calendar", ics_resp.headers["content-type"])
        self.assertIn("cadence-timetable.ics", ics_resp.headers["content-disposition"])
        body = ics_resp.text
        self.assertIn("BEGIN:VCALENDAR", body)
        self.assertIn("END:VCALENDAR", body)
        self.assertEqual(body.count("BEGIN:VEVENT"), 84)
        self.assertIn("RRULE:FREQ=WEEKLY;BYDAY=MO", body)
        self.assertIn("SUMMARY:Open", body)

        md_resp = self.client.get("/api/export/markdown")
        self.assertEqual(md_resp.status_code, 200)
        md = md_resp.json()["markdown"]
        self.assertIn("| Time | Mon | Tue | Wed | Thu | Fri | Sat | Sun |", md)
        self.assertIn("Open", md)
        self.assertIn("9 am – 12", md)

    def test_tasks_crud_and_filtering(self) -> None:
        create_resp = self.client.post(
            "/api/tasks",
            json={
                "title": "Write SQLite migration benchmark",
                "category_slug": "dfn-dev",
                "priority": "urgent",
                "estimate_minutes": 45,
                "due_date": "2026-12-20",
                "scheduled_day": 2,
                "scheduled_slot": 3,
                "subtasks": [{"text": "Profile WAL mode", "done": False}],
            },
        )
        self.assertEqual(create_resp.status_code, 201)
        task = create_resp.json()
        self.assertEqual(task["status"], "todo")
        self.assertIsNone(task["completed_at"])

        # Filter by category
        filtered = self.client.get("/api/tasks", params={"category_slug": "dfn-dev"}).json()
        self.assertTrue(any(t["id"] == task["id"] for t in filtered))

        # Patch to done -> sets completed_at
        patch_resp = self.client.patch(
            f"/api/tasks/{task['id']}",
            json={"status": "done", "subtasks": [{"text": "Profile WAL mode", "done": True}]},
        )
        self.assertEqual(patch_resp.status_code, 200)
        updated = patch_resp.json()
        self.assertEqual(updated["status"], "done")
        self.assertIsNotNone(updated["completed_at"])
        self.assertTrue(updated["subtasks"][0]["done"])

        # Delete
        del_resp = self.client.delete(f"/api/tasks/{task['id']}")
        self.assertEqual(del_resp.status_code, 200)
        self.assertEqual(del_resp.json(), {"deleted": True})

    def test_sessions_checkins_analytics_and_settings(self) -> None:
        sess_resp = self.client.post(
            "/api/sessions",
            json={
                "category_slug": "dfn-dev",
                "mode": "pomodoro",
                "duration_minutes": 50,
                "focus_rating": 5,
                "notes": "Shipped backend tests",
            },
        )
        self.assertEqual(sess_resp.status_code, 201)
        session = sess_resp.json()
        self.assertEqual(session["duration_minutes"], 50)

        checkin_resp = self.client.put(
            "/api/checkins/2026-12-14",
            json={
                "energy": 4,
                "mood": 5,
                "top_priority": "Ship Cadence backend",
                "wins": "All routes clean",
            },
        )
        self.assertEqual(checkin_resp.status_code, 200)
        self.assertEqual(checkin_resp.json()["top_priority"], "Ship Cadence backend")

        checkins = self.client.get("/api/checkins?days=14").json()
        self.assertTrue(any(c["date"] == "2026-12-14" for c in checkins))

        analytics = self.client.get("/api/analytics").json()
        self.assertEqual(analytics["total_planned_hours"], 105.0)
        self.assertEqual(analytics["core_hours"], 60.0)
        self.assertEqual(analytics["flexible_hours"], 45.0)
        self.assertEqual(analytics["focus_sessions_count"], 1)
        self.assertEqual(analytics["avg_focus_rating"], 5.0)
        self.assertEqual(len(analytics["daily_focus_minutes_14d"]), 14)

        # Delete session
        del_sess = self.client.delete(f"/api/sessions/{session['id']}")
        self.assertEqual(del_sess.status_code, 200)

        # Settings update
        settings_resp = self.client.put(
            "/api/settings",
            json={"keep_alive": "2m", "pomodoro_work_min": 45, "kitchen_days": [4, 5, 6]},
        )
        self.assertEqual(settings_resp.status_code, 200)
        self.assertEqual(settings_resp.json()["keep_alive"], "2m")
        self.assertEqual(settings_resp.json()["pomodoro_work_min"], 45)

    def test_gemma_status_unload_and_offline_fallbacks(self) -> None:
        # Force unreachable Ollama port to verify offline status & manifest hints never crash
        self.client.put("/api/settings", json={"ollama_url": "http://127.0.0.1:19999"})

        with patch.object(gemma, "discover_local_ollama_manifests", return_value=["gemma4:31b-cloud"]):
            status = self.client.get("/api/gemma/status").json()
        self.assertFalse(status["reachable"])
        self.assertEqual(status["status_label"], "offline")
        self.assertIn("gemma4:31b-cloud", status["message"])

        unload = self.client.post("/api/gemma/unload").json()
        self.assertFalse(unload["unloaded"])

        # Capture fallback (deterministic)
        cap = self.client.post(
            "/api/gemma/capture",
            json={
                "text": "Finish FYP methodology draft 90m urgent; fix DFN backend auth bug tomorrow; submit Kaggle baseline on Friday",
                "use_llm": False,
            },
        ).json()
        self.assertFalse(cap["used_llm"])
        self.assertEqual(len(cap["proposed_tasks"]), 3)
        cats = [t["category_slug"] for t in cap["proposed_tasks"]]
        self.assertEqual(cats, ["fyp", "dfn-dev", "competitions"])
        self.assertEqual(cap["proposed_tasks"][0]["priority"], "urgent")
        self.assertEqual(cap["proposed_tasks"][0]["estimate_minutes"], 90)

        # Rebalance fallback parsing day/time ranges & relocating displaced FYP/DFN-Dev
        rebal = self.client.post(
            "/api/gemma/rebalance",
            json={
                "instruction": "Kitchen duty Fri 2-5pm, Sat 12-4pm",
                "use_llm": False,
            },
        ).json()
        self.assertFalse(rebal["used_llm"])
        changes = rebal["proposed_changes"]
        kitchen_slots = {(c["day_of_week"], c["slot_index"]) for c in changes if c["new_category_slug"] == "kitchen"}
        self.assertTrue({(4, 3), (4, 4), (5, 1), (5, 2), (5, 3)}.issubset(kitchen_slots))

        # Briefing fallback (morning, evening, weekly)
        for kind in ("morning", "evening", "weekly"):
            brief = self.client.post(
                "/api/gemma/briefing",
                json={"kind": kind, "use_llm": False},
            ).json()
            self.assertFalse(brief["used_llm"])
            self.assertTrue(len(brief["title"]) > 0)
            self.assertTrue(len(brief["priorities"]) >= 1)
            self.assertTrue(len(brief["micro_adjustments"]) >= 1)

        # Chat fallback
        chat = self.client.post(
            "/api/gemma/chat",
            json={"message": "What is my Friday schedule?", "use_llm": False},
        ).json()
        self.assertFalse(chat["used_llm"])
        self.assertIn("Friday", chat["reply"])
        self.assertIn("Open", chat["reply"])

        # AI runs log should have recorded all 6 calls
        runs = self.client.get("/api/gemma/runs").json()
        self.assertEqual(len(runs), 6)

    def test_gemma_llm_mode_parses_fenced_json_and_validates(self) -> None:
        mocked_reply = """```json
        {
          "summary": "Parsed 1 task with Gemma.",
          "proposed_tasks": [
            {
              "title": "Polish DFN investor pitch deck",
              "category_slug": "dfn-founder",
              "priority": "high",
              "estimate_minutes": 60,
              "due_date": "2026-12-19",
              "scheduled_day": 2,
              "scheduled_slot": 8,
              "reason": "Fits Wednesday Founder Mode block"
            }
          ]
        }
        ```"""
        with patch.object(gemma, "_call_llm", return_value=(mocked_reply, "gemma4:31b-cloud")) as mock_call:
            resp = self.client.post(
                "/api/gemma/capture",
                json={"text": "Polish pitch deck for DFN", "use_llm": True},
            )
            self.assertEqual(resp.status_code, 200)
            data = resp.json()
            self.assertTrue(data["used_llm"])
            self.assertEqual(data["model"], "gemma4:31b-cloud")
            self.assertEqual(len(data["proposed_tasks"]), 1)
            self.assertEqual(data["proposed_tasks"][0]["category_slug"], "dfn-founder")
            self.assertEqual(data["proposed_tasks"][0]["scheduled_day"], 2)
            self.assertEqual(data["proposed_tasks"][0]["scheduled_slot"], 8)
            mock_call.assert_called_once()

    def test_gemma_keep_alive_and_status_discovery(self) -> None:
        class _FakeResp:
            def __init__(self, payload: dict, status_code: int = 200) -> None:
                self._payload = payload
                self.status_code = status_code

            def raise_for_status(self) -> None:
                if self.status_code >= 400:
                    raise RuntimeError("HTTP error")

            def json(self) -> dict:
                return self._payload

        # Verify /api/tags & /api/ps auto-discovery & cloud_ready label without intercepting TestClient
        class _FakeOllamaClient:
            def __init__(self, *args, **kwargs) -> None:
                pass

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb) -> None:
                return None

            def get(self, url: str, **_kwargs):
                if url.endswith("/api/tags"):
                    return _FakeResp(
                        {"models": [{"name": "llama3:8b"}, {"name": "gemma2:9b"}, {"name": "gemma4:31b-cloud"}]}
                    )
                if url.endswith("/api/ps"):
                    return _FakeResp({"models": []})
                raise AssertionError(f"Unexpected URL {url}")

            def post(self, url: str, json=None, **_kwargs):
                captured_payloads.append({"url": url, "json": json})
                return _FakeResp({"message": {"content": '{"reply":"ok"}'}})

        captured_payloads: list[dict] = []

        with patch.object(gemma.httpx, "Client", _FakeOllamaClient):
            status = self.client.get("/api/gemma/status").json()
            self.assertTrue(status["reachable"])
            self.assertEqual(status["status_label"], "cloud_ready")
            self.assertEqual(status["gemma_models"][0], "gemma4:31b-cloud")
            self.assertEqual(status["gemma_models"][1], "gemma2:9b")

            # Verify _call_llm forwards keep_alive=0 when setting is "0"
            content, model = gemma._call_llm(
                {"llm_provider": "ollama", "ollama_url": "http://127.0.0.1:11434", "model": "gemma4:31b-cloud", "keep_alive": "0"},
                "sys",
                "hi",
                expect_json=True,
            )

        self.assertEqual(model, "gemma4:31b-cloud")
        self.assertEqual(content, '{"reply":"ok"}')
        self.assertEqual(captured_payloads[0]["json"]["keep_alive"], 0)
        self.assertEqual(captured_payloads[0]["json"]["format"], "json")

    def test_gemma_import_timetable_csv_and_docx(self) -> None:
        import io
        import zipfile

        # 1. CSV grid import
        csv_content = (
            "Time,Mon,Tue,Wed,Thu,Fri\n"
            "09:00-12:00,Deep Work,Study,Deep Work,Study,Project Review\n"
            "12:00-13:00,Lunch,Lunch,Lunch,Lunch,Lunch\n"
        ).encode("utf-8")

        csv_resp = self.client.post(
            "/api/gemma/import-timetable",
            files={"file": ("semester.csv", csv_content, "text/csv")},
            data={"use_llm": "false"},
        )
        self.assertEqual(csv_resp.status_code, 200)
        csv_data = csv_resp.json()
        self.assertFalse(csv_data["used_llm"])
        self.assertEqual(csv_data["filename"], "semester.csv")
        changes = csv_data["proposed_changes"]
        self.assertEqual(len(changes), 10)
        by_pos = {(c["day_of_week"], c["slot_index"]): c for c in changes}
        self.assertEqual(by_pos[(0, 0)]["new_label"], "Deep Work")
        self.assertEqual(by_pos[(1, 0)]["new_category_slug"], "study")
        self.assertEqual(by_pos[(0, 1)]["new_label"], "Lunch")
        self.assertEqual(by_pos[(0, 1)]["new_category_slug"], "meals")

        # 2. DOCX table import (minimal valid word/document.xml inside zip)
        doc_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:tbl>"
            "<w:tr><w:tc><w:p><w:r><w:t>Day</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>Time</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>Activity</w:t></w:r></w:p></w:tc></w:tr>"
            "<w:tr><w:tc><w:p><w:r><w:t>Monday</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>14:00-16:00</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>Algorithms Study</w:t></w:r></w:p></w:tc></w:tr>"
            "<w:tr><w:tc><w:p><w:r><w:t>Wednesday</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>18:00</w:t></w:r></w:p></w:tc>"
            "<w:tc><w:p><w:r><w:t>Career Prep</w:t></w:r></w:p></w:tc></w:tr>"
            "</w:tbl></w:body></w:document>"
        )
        docx_buf = io.BytesIO()
        with zipfile.ZipFile(docx_buf, "w") as zf:
            zf.writestr("word/document.xml", doc_xml)

        docx_resp = self.client.post(
            "/api/gemma/import-timetable",
            files={"file": ("schedule.docx", docx_buf.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
            data={"use_llm": "false"},
        )
        self.assertEqual(docx_resp.status_code, 200)
        docx_data = docx_resp.json()
        self.assertEqual(len(docx_data["proposed_changes"]), 2)
        docx_pos = {(c["day_of_week"], c["slot_index"]): c for c in docx_data["proposed_changes"]}
        self.assertEqual(docx_pos[(0, 3)]["new_label"], "Algorithms Study")
        self.assertEqual(docx_pos[(0, 3)]["new_category_slug"], "study")
        self.assertEqual(docx_pos[(2, 6)]["new_label"], "Career Prep")
        self.assertEqual(docx_pos[(2, 6)]["new_category_slug"], "career")

        runs = self.client.get("/api/gemma/runs").json()
        self.assertTrue(any(r["action"] == "import" for r in runs))

    def test_frontend_and_unknown_api_404(self) -> None:
        root_resp = self.client.get("/")
        self.assertEqual(root_resp.status_code, 200)
        missing_api = self.client.get("/api/does-not-exist")
        self.assertEqual(missing_api.status_code, 404)


if __name__ == "__main__":
    unittest.main()
