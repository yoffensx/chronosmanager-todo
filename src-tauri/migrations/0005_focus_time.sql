-- Accumulated Pomodoro focus time per task, in seconds.
ALTER TABLE tasks ADD COLUMN focus_seconds INTEGER NOT NULL DEFAULT 0;
