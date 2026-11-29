-- 002: a criterion the model failed to score has no AI score (it is flagged needs_review instead of inventing one).
ALTER TABLE criterion_scores ALTER COLUMN ai_score DROP NOT NULL;
