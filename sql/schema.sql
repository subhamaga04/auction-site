CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT         NOT NULL,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE auctions (
  id             SERIAL PRIMARY KEY,
  seller_id      INT          NOT NULL REFERENCES users(id),
  title          VARCHAR(200) NOT NULL,
  description    TEXT,
  start_price    NUMERIC(12,2) NOT NULL CHECK (start_price > 0),
  current_price  NUMERIC(12,2) NOT NULL,
  high_bidder_id INT REFERENCES users(id),
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  ends_at        TIMESTAMPTZ  NOT NULL,
  CHECK (ends_at > created_at),
  CHECK (current_price >= start_price)
);

CREATE TABLE bids (
  id         SERIAL PRIMARY KEY,
  auction_id INT          NOT NULL REFERENCES auctions(id),
  bidder_id  INT          NOT NULL REFERENCES users(id),
  amount     NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  placed_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (auction_id, amount)
);

CREATE INDEX idx_auctions_ends_at ON auctions (ends_at);

ALTER TABLE auctions
  ADD CONSTRAINT chk_auctions_self_bid CHECK (high_bidder_id IS NULL OR high_bidder_id <> seller_id),
  ADD CONSTRAINT chk_auctions_price_state CHECK (
    (high_bidder_id IS NULL AND current_price = start_price) OR
    (high_bidder_id IS NOT NULL AND current_price >= start_price)
  );

CREATE INDEX idx_auctions_created ON auctions (created_at DESC, id DESC);
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_auctions_title_trgm ON auctions USING gin (title gin_trgm_ops);
