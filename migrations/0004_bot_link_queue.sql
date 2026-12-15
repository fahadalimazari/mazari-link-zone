CREATE TABLE IF NOT EXISTS bot_link_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  source_chat_id TEXT,
  source_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent')),
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sent_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_link_queue_source_message
  ON bot_link_queue (source_chat_id, source_message_id)
  WHERE source_chat_id IS NOT NULL AND source_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bot_link_queue_status_id
  ON bot_link_queue (status, id);
