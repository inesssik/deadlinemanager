-- GET /tasks/:id/history: WHERE task_id = ? ORDER BY changed_at, id (repositories/sqlite)
CREATE INDEX IF NOT EXISTS idx_task_history_task ON task_history (task_id, changed_at, id);
