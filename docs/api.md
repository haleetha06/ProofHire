# API examples

Base URL: `http://localhost:4000`. Recruiter routes need `Authorization: Bearer <jwt>`.
Errors are always `{ "error": "message" }`. Validation errors add `details` (zod issues).

## Auth

```http
POST /auth/register   {"email": "r@acme.dev", "password": "password123"}
→ 201 {"token": "...", "recruiter": {"id": "...", "email": "r@acme.dev"}}

POST /auth/login      {"email": "r@acme.dev", "password": "wrong"}
→ 401 {"error": "Invalid email or password"}
```

## Jobs and assessment

```http
POST /jobs  {"title": "Backend Engineer", "description": "Build REST APIs..."}
→ 201 {"id": "...", "title": "...", "description": "...", "created_at": "..."}

POST /jobs/:id/assessment/generate
→ 201 {
  "id": "...", "status": "draft",
  "skills": ["..."],
  "task": {"title": "...", "instructions": "...", "time_limit_minutes": 45},
  "rubric": [{"name": "Technical approach", "weight": 40,
              "anchors": {"1": "...", "2": "...", "3": "...", "4": "...", "5": "..."}}, ...],
  "model": "mock-llm-v1", "prompt_version": "assessment-v1"
}
→ 502 {"error": "LLM returned invalid output after 2 attempts: ..."}
→ 409 {"error": "Assessment is approved and read-only"}

PUT  /jobs/:id/assessment   {"skills": [...], "task": {...}, "rubric": [...]}   (weights must sum to 100)
POST /jobs/:id/assessment/approve
```

## Invites and candidate session

```http
POST /jobs/:id/invites  {"name": "Casey", "email": "casey@example.com"}
→ 201 {"invite_id": "...", "link": "http://localhost:3000/a/<token>", "note": "Copy this link now..."}

GET  /public/a/:token          → {"state": "not_started", "task": {"title": "...", "time_limit_minutes": 45, "instructions": null}, ...}
POST /public/a/:token/start    → {"state": "in_progress", "deadline": "...", "server_now": "...", "task": {... instructions ...}}
PUT  /public/a/:token/draft    {"text": "..."}   → {"saved_at": "..."}
POST /public/a/:token/submit   {"answer": "..."} → 201 {"submitted_at": "..."}
                                                → 403 {"error": "Time limit exceeded; submission rejected"}
                                                → 409 {"error": "Already submitted"}
```

## Results and decisions

```http
GET /jobs/:id/results
→ {"label": "Decision support only...",
   "results": [{
     "invite_id": "...", "candidate": {"name": "...", "email": "..."},
     "submission": {"id": "...", "answer_text": "...", "submitted_at": "..."},
     "evaluation": {"status": "completed", "model": "...", "prompt_version": "evaluation-v1",
                    "ai_total": 3.4, "adjusted_total": 3.8, "injection_suspected": false,
                    "needs_review_count": 0, "error": null},
     "criteria": [{"id": "...", "name": "...", "weight": 40, "ai_score": 3,
                   "evidence": ["exact quote"], "reason": "...", "status": "ok",
                   "override_score": null, "override_reason": null, "effective_score": 3}],
     "final_status": null}]}

PATCH /criterion-scores/:id/override  {"score": 4, "reason": "Explained trade-offs in the call"}
PATCH /invites/:id/decision           {"status": "advance" | "hold" | "reject"}
POST  /submissions/:id/evaluate       → {"status": "completed" | "failed"}  (409 if already completed)
```
