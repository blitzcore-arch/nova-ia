DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'chat',
  engine_label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  engine_label TEXT NOT NULL DEFAULT '',
  image_blob_key TEXT,
  image_url TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE gallery (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  url TEXT NOT NULL,
  conversation_id INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_messages_conversation ON messages (conversation_id, id);
--> statement-breakpoint
CREATE INDEX idx_conversations_updated ON conversations (updated_at);
