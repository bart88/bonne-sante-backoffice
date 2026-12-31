export const messagingMigrations = [
  {
    id: "001_messaging",
    sql: `
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      psid_enc TEXT NOT NULL,              -- aad: conversations.psid.<id>
      psid_bi TEXT NOT NULL UNIQUE,        -- crypto.blindIndex("conversations.psid", psid)
      display_name_enc TEXT,               -- aad: conversations.display_name.<id>
      customer_id TEXT REFERENCES customers(id),
      from_ad INTEGER NOT NULL DEFAULT 0,  -- latest inbound came from an ad (7 day window)
      last_inbound_at TEXT,
      last_message_at TEXT NOT NULL,
      unread INTEGER NOT NULL DEFAULT 0,
      profile_fetched INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX conversations_last ON conversations(last_message_at);
    CREATE INDEX conversations_customer ON conversations(customer_id);

    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      direction TEXT NOT NULL,             -- in | out
      mid TEXT,                            -- provider message id
      body_enc TEXT,                       -- aad: messages.body.<id>
      buttons_enc TEXT,                    -- aad: messages.buttons.<id> (JSON)
      sent_by TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX messages_conv ON messages(conversation_id, created_at);
    CREATE INDEX messages_created ON messages(created_at);`,
  },
];
