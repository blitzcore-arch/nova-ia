ALTER TABLE messages ADD COLUMN file_blob_key TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN file_url TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN file_name TEXT;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN file_mime_type TEXT;
--> statement-breakpoint
CREATE TABLE files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'text/plain',
  blob_key TEXT NOT NULL,
  url TEXT NOT NULL,
  conversation_id INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_files_conversation ON files (conversation_id, id);
