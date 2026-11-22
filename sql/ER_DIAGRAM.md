# Entity-Relationship (ER) Diagram & Schema Specification

**Project:** Online Auction Platform  
**Course:** Full Stack Development (FSD) — Checkpoint 1 & Week 0 Submission

---

## 1. Visual Entity-Relationship Diagram

The diagram below represents the exact relational architecture of the system. All entity names, data types, and primary/foreign keys directly map to [`sql/schema.sql`](file:///c:/Users/user/Downloads/FSD_project/auction-site/sql/schema.sql).

```mermaid
erDiagram
    users ||--o{ auctions : "sells (seller_id)"
    users ||--o{ bids : "places (bidder_id)"
    auctions ||--o{ bids : "contains (auction_id)"

    users {
        int id PK "SERIAL"
        string username "VARCHAR(50), UNIQUE, NOT NULL"
        string email "VARCHAR(255), UNIQUE, NOT NULL"
        string password_hash "TEXT, NOT NULL"
        timestamptz created_at "TIMESTAMPTZ, NOT NULL, DEFAULT now()"
    }

    auctions {
        int id PK "SERIAL"
        int seller_id FK "INT, NOT NULL -> users(id)"
        string title "VARCHAR(200), NOT NULL"
        string description "TEXT, NULLABLE"
        numeric start_price "NUMERIC(12,2), NOT NULL, CHECK > 0"
        numeric current_price "NUMERIC(12,2), NOT NULL, CHECK >= start_price"
        int high_bidder_id FK "INT, NULLABLE -> users(id)"
        timestamptz created_at "TIMESTAMPTZ, NOT NULL, DEFAULT now()"
        timestamptz ends_at "TIMESTAMPTZ, NOT NULL, CHECK > created_at"
    }

    bids {
        int id PK "SERIAL"
        int auction_id FK "INT, NOT NULL -> auctions(id)"
        int bidder_id FK "INT, NOT NULL -> users(id)"
        numeric amount "NUMERIC(12,2), NOT NULL, UNIQUE(auction_id, amount)"
        timestamptz placed_at "TIMESTAMPTZ, NOT NULL, DEFAULT now()"
    }
```

---

## 2. Structural Relationships & Cardinality

| Relationship | Cardinality | Foreign Key | Enforcement & Delete Rule |
| :--- | :--- | :--- | :--- |
| `users` $\rightarrow$ `auctions` (Seller) | $1 : N$ | `auctions.seller_id` $\rightarrow$ `users.id` | `NOT NULL`, Restricted |
| `users` $\rightarrow$ `auctions` (High Bidder) | $1 : N$ (Optional) | `auctions.high_bidder_id` $\rightarrow$ `users.id` | `NULLABLE`, Seller check constraint |
| `users` $\rightarrow$ `bids` (Bidder) | $1 : N$ | `bids.bidder_id` $\rightarrow$ `users.id` | `NOT NULL`, Restricted |
| `auctions` $\rightarrow$ `bids` (Auction Items) | $1 : N$ | `bids.auction_id` $\rightarrow$ `auctions.id` | `NOT NULL`, Cascaded via Seeder |

---

## 3. Detailed Table Specifications & Constraints

### 3.1 Table: `users`
Stores registered participants (both sellers and bidders).

```sql
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT         NOT NULL,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
```

- **Primary Key:** `id` (Auto-incrementing integer)
- **Candidate Keys:** `username` (3-50 characters), `email` (RFC-compliant address)
- **Security:** `password_hash` stores 60-character bcrypt output hashes (Cost factor: 10)

---

### 3.2 Table: `auctions`
Stores auction listings and tracks the denormalized current highest bid state for $O(1)$ catalog queries.

```sql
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
```

#### Integrity Constraints:
1. `CHECK (ends_at > created_at)`: Listing closing timestamp must strictly succeed creation timestamp.
2. `CHECK (current_price >= start_price)`: The current price can never fall below the starting price.
3. `chk_auctions_self_bid`:
   ```sql
   ALTER TABLE auctions ADD CONSTRAINT chk_auctions_self_bid
     CHECK (high_bidder_id IS NULL OR high_bidder_id <> seller_id);
   ```
   **Self-Bidding Guard:** Prevents any seller from being listed as the winning bidder on their own item.
4. `chk_auctions_price_state`:
   ```sql
   ALTER TABLE auctions ADD CONSTRAINT chk_auctions_price_state CHECK (
     (high_bidder_id IS NULL AND current_price = start_price) OR
     (high_bidder_id IS NOT NULL AND current_price >= start_price)
   );
   ```
   Ensures state consistency: an auction with no bids remains strictly at `start_price`, while an auction with bids has an associated high bidder.

---

### 3.3 Table: `bids`
An **immutable, append-only transaction ledger** of every bid submitted to the platform.

```sql
CREATE TABLE bids (
  id         SERIAL PRIMARY KEY,
  auction_id INT          NOT NULL REFERENCES auctions(id),
  bidder_id  INT          NOT NULL REFERENCES users(id),
  amount     NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  placed_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (auction_id, amount)
);
```

#### Invariant Guarantees:
1. `UNIQUE (auction_id, amount)`: Enforces at the database engine level that no two identical monetary bid values can exist for the same auction. Concurrent identical bids trigger error code `23505`, cleanly handled as HTTP `409 Conflict`.
2. **Append-Only Invariant:** No application code ever issues `UPDATE` or `DELETE` statements on the `bids` table.

---

## 4. Auction Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> OpenNoBids : Seller creates auction (current_price = start_price)
    
    OpenNoBids --> OpenWithBids : First bid placed (amount >= start_price)
    OpenWithBids --> OpenWithBids : Higher bid placed (amount >= current_price + 1.00)
    
    OpenNoBids --> ClosedNoBids : ends_at <= clock_timestamp()
    OpenWithBids --> ClosedWithWinner : ends_at <= clock_timestamp()

    ClosedNoBids --> [*]
    ClosedWithWinner --> [*]
```

---

## 5. High-Volume Indexing Design (5,000+ Items)

To guarantee sub-second response times across 5,000+ auctions and ~20,000 bids:

```mermaid
graph TD
    A["Incoming Client Request"] --> B{"Query Type"}
    B -->|"Active Status Filter"| C["idx_auctions_ends_at<br/>(B-Tree on ends_at)"]
    B -->|"Paginated Listing"| D["idx_auctions_created<br/>(B-Tree on created_at DESC, id DESC)"]
    B -->|"Title Text Search"| E["idx_auctions_title_trgm<br/>(GIN Trigram on title)"]
```

1. **`idx_auctions_created`**:
   ```sql
   CREATE INDEX idx_auctions_created ON auctions (created_at DESC, id DESC);
   ```
   *Plan Impact:* Converts an $O(N \log N)$ disk sort into an index scan with zero temp-buffer spills for `SELECT ... ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET X`.

2. **`idx_auctions_title_trgm`**:
   ```sql
   CREATE EXTENSION IF NOT EXISTS pg_trgm;
   CREATE INDEX idx_auctions_title_trgm ON auctions USING gin (title gin_trgm_ops);
   ```
   *Plan Impact:* Replaces sequential full table scans (`Seq Scan`) with a fast GIN bitmap index scan (`Bitmap Index Scan`) when matching arbitrary substrings via `title ILIKE '%query%'`.

3. **`idx_auctions_ends_at`**:
   ```sql
   CREATE INDEX idx_auctions_ends_at ON auctions (ends_at);
   ```
   *Plan Impact:* Efficiently filters active auctions against `clock_timestamp()`.

---

## 6. Normalization Analysis (3NF Compliance)

- **First Normal Form (1NF):** Every field holds atomic, single-valued data types (`NUMERIC(12,2)`, `TIMESTAMPTZ`, `VARCHAR`). No repeating groups or arrays.
- **Second Normal Form (2NF):** Every non-key attribute is fully functionally dependent on the entire primary key (`id`).
- **Third Normal Form (3NF):** No transitive dependencies exist. The inclusion of `current_price` and `high_bidder_id` on the `auctions` table is a deliberate, highly constrained denormalization for $O(1)$ catalog retrieval, maintained with atomic transactional consistency and verified via database CHECK constraint `chk_auctions_price_state`.
