# Online Auction Platform — Full Stack Development (FSD)

A production-grade, highly concurrent online auction web application designed and built according to the **FSD Curriculum Guidelines** ([fsd-student-guide.pdf](fsd-student-guide.pdf)) and project specification ([SPEC.md](SPEC.md)).

---

## Table of Contents
1. [Project Overview & Hard Requirements](#1-project-overview--hard-requirements)
2. [Technology Stack](#2-technology-stack)
3. [Architecture & Directory Structure](#3-architecture--directory-structure)
4. [Database Design & ER Diagram](#4-database-design--er-diagram)
5. [The Concurrency Engine: How Race Conditions are Solved](#5-the-concurrency-engine-how-race-conditions-are-solved)
6. [Setup & Installation](#6-setup--installation)
7. [Testing & Verification](#7-testing--verification)
   - [Automated Concurrency Stress Testing](#71-automated-concurrency-stress-testing)
   - [Automated API Unit & Integration Tests (Jest & Supertest)](#72-automated-api-unit--integration-tests-jest--supertest)
   - [Postman Collection](#73-postman-collection)
8. [API Specification & Error Handling](#8-api-specification--error-handling)
9. [Frontend Design & State Handling](#9-frontend-design--state-handling)
10. [Viva Defense Cheatsheet & Technical Q&A](#10-viva-defense-cheatsheet--technical-qa)

---

## 1. Project Overview & Hard Requirements

As detailed in the course guide, a simple CRUD application is insufficient for assessment. This project tackles the three fundamental distributed systems challenges:
1. **Pessimistic Concurrency**: Multiple users placing simultaneous bids on the exact same auction at the exact same millisecond. Only one bid may succeed; all others are cleanly rejected with `409 Conflict` without data corruption.
2. **Multi-Row Atomic Transactions**: Recording an immutable bid row and atomically updating the auction's current price and winning bidder under an isolated transaction lock.
3. **Append-Only History**: Bids are an immutable ledger (never `UPDATE`d or `DELETE`d).
4. **Volume Performance**: Designed, indexed, and benchmarked against **5,000+ auctions** and **~20,000 bids** without query degradation.

---

## 2. Technology Stack

- **Backend Runtime**: Node.js & Express 5
- **Database**: PostgreSQL 14+ using raw SQL with `pg.Pool` (**strictly zero ORM** for full query transparency)
- **Security & Authentication**: JSON Web Tokens (`jsonwebtoken`), `bcrypt` (salt rounds: 10), and strict server-side schema validations
- **Frontend**: Dependency-free Vanilla HTML5, CSS3, and JavaScript (ES6+), served statically from Express
- **Testing**: Automated concurrency stress testing harness (`tests/concurrency.js`), Jest + Supertest (`tests/api.test.js`), and Postman test collections

---

## 3. Architecture & Directory Structure

```
auction-site/
├── .env.example               # Template environment configuration
├── .gitignore                 # Ignores node_modules, .env, and logs
├── SPEC.md                    # Exact system specification and API contract
├── fsd-student-guide.pdf      # Course curriculum & grading guide
├── sql/
│   ├── schema.sql             # DDL table creation, CHECK constraints & indexes
│   └── ER_DIAGRAM.md          # Entity-Relationship diagram & cardinality docs
├── postman/
│   └── auction_site_collection.json # Postman evaluation test suite v2.1.0
├── client/                    # Static frontend files (Zero build step)
│   ├── index.html             # Auction catalog with search & pagination
│   ├── auction.html           # Live detail view with countdown & polling
│   ├── login.html             # Toggleable Login & Register interface
│   ├── create.html            # Protected listing creation form
│   ├── css/
│   │   └── style.css          # Clean, responsive Flexbox/Grid CSS
│   └── js/
│       └── api.js             # Shared API client, session management, money formatting
└── server/
    ├── index.js               # Express application entry point
    ├── db.js                  # PostgreSQL Pool export (pg)
    ├── seed.js                # High-volume seeder (20 users, 5,000 auctions, ~20k bids)
    ├── middleware/
    │   └── auth.js            # JWT validation middleware (requireAuth)
    ├── routes/
    │   ├── auth.js            # /api/auth routes (register, login)
    │   ├── auctions.js        # /api/auctions routes (list, search, detail, create)
    │   └── bids.js            # /api/auctions/:id/bids routes (atomic bidding)
    └── tests/
        ├── concurrency.js     # 19 simultaneous bidders stress test
        └── api.test.js        # Jest + Supertest integration test suite
```

---

## 4. Database Design & ER Diagram

```mermaid
erDiagram
    users ||--o{ auctions : "sells (seller_id)"
    users ||--o{ bids : "places (bidder_id)"
    auctions ||--o{ bids : "receives (auction_id)"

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

### Auction Lifecycle State Machine:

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

### Relational Constraints Enforced in PostgreSQL:
- **No Self-Bidding**: `CHECK (high_bidder_id IS NULL OR high_bidder_id <> seller_id)`
- **Valid Price State**: `CHECK ((high_bidder_id IS NULL AND current_price = start_price) OR (high_bidder_id IS NOT NULL AND current_price >= start_price))`
- **Positive Monies**: `CHECK (start_price > 0)` and `CHECK (amount > 0)` using `NUMERIC(12,2)`.
- **Chronology**: `CHECK (ends_at > created_at)`.
- **Unique Bid Values**: `UNIQUE (auction_id, amount)` on `bids`.

### High-Volume Indexing Strategy:
1. `idx_auctions_ends_at ON auctions (ends_at)`: Instant filtering for active auctions.
2. `idx_auctions_created ON auctions (created_at DESC, id DESC)`: Enables $O(\log N)$ paging with `LIMIT` and `OFFSET`.
3. `idx_auctions_title_trgm ON auctions USING gin (title gin_trgm_ops)`: PostgreSQL trigram index enabling sub-millisecond full-text substring queries (`title ILIKE '%term%'`) over 5,000+ items without full table scans.

---

## 5. The Concurrency Engine: How Race Conditions are Solved

### The Problem (Naive Implementation)
In a naive implementation:
1. Server reads current price: `SELECT current_price FROM auctions WHERE id = 1` ($100).
2. Code checks `amount > 100`.
3. Server executes `UPDATE auctions SET current_price = 110`.

If User A ($110) and User B ($115) click **Bid** at the same millisecond:
- Both read `$100`.
- Both pass validation.
- User B updates to `$115`.
- User A's query arrives 2ms later and overwrites the price back down to `$110`!
- The high bidder is now wrong, and an invalid bid is accepted.

### Concurrency Sequence Diagram (Simultaneous Bidding Flow)

```mermaid
sequenceDiagram
    autonumber
    actor BidderA as Bidder A ($150.00)
    actor BidderB as Bidder B ($155.00)
    participant Server as Express Server
    participant DB as PostgreSQL (Pool)

    Note over BidderA, BidderB: Simultaneous Bids Arrive at t = 00:00:00.000
    BidderA->>Server: POST /api/auctions/1/bids { amount: "150.00" }
    BidderB->>Server: POST /api/auctions/1/bids { amount: "155.00" }

    Server->>DB: Tx A: BEGIN
    Server->>DB: Tx B: BEGIN

    Server->>DB: Tx A: SELECT seller_id FROM auctions WHERE id = 1 FOR UPDATE
    activate DB
    Note over DB: Lock acquired by Transaction A
    Server->>DB: Tx B: SELECT seller_id FROM auctions WHERE id = 1 FOR UPDATE
    Note over DB: Tx B blocks & queues up waiting for lock release

    Server->>DB: Tx A: Evaluate clock_timestamp() & min_bid ($100 -> $150 OK)
    Server->>DB: Tx A: INSERT INTO bids (auction_id, bidder_id, amount) VALUES (1, A, 150.00)
    Server->>DB: Tx A: UPDATE auctions SET current_price = '150.00', high_bidder_id = A
    Server->>DB: Tx A: COMMIT
    deactivate DB
    Server-->>BidderA: HTTP 201 Created (Bid Accepted)

    activate DB
    Note over DB: Lock released -> Tx B unblocks & acquires lock
    Server->>DB: Tx B: Reads fresh state AFTER lock (current_price is now $150.00)
    Note over DB: Fresh minimum required bid is now $151.00 ($155.00 >= $151.00: OK)
    Server->>DB: Tx B: INSERT INTO bids (auction_id, bidder_id, amount) VALUES (1, B, 155.00)
    Server->>DB: Tx B: UPDATE auctions SET current_price = '155.00', high_bidder_id = B
    Server->>DB: Tx B: COMMIT
    deactivate DB
    Server-->>BidderB: HTTP 201 Created (Bid Accepted)
```

If Bidder B had submitted `$145.00` or `$150.00` (below the fresh `$151.00` threshold):
Transaction B executes `ROLLBACK` and responds with `HTTP 409 Conflict: Bid too low`. Data integrity is strictly maintained.

### The Solution (`server/routes/bids.js`)
We resolve this via **Pessimistic Row-Level Locking** in PostgreSQL:

```javascript
await client.query('BEGIN');

// 1. Lock the auction row. Competing bidders queue up here.
const lock = await client.query(
  'SELECT seller_id FROM auctions WHERE id = $1 FOR UPDATE',
  [auctionId]
);

// 2. Read fresh state AFTER acquiring the lock, using the DB clock (clock_timestamp())
const state = await client.query(
  `SELECT ends_at <= clock_timestamp() AS is_closed,
          high_bidder_id,
          CASE WHEN high_bidder_id IS NULL THEN start_price
               ELSE current_price + 1 END AS min_bid
   FROM auctions WHERE id = $1`,
  [auctionId]
);

// 3. Evaluate rules (is_closed? already high bidder? bid >= min_bid?)
// If any check fails:
//    await client.query('ROLLBACK');
//    return res.status(409).json({ error: ... });

// 4. Record bid into append-only ledger & update auction atomically
await client.query('INSERT INTO bids ...');
await client.query('UPDATE auctions SET current_price = $1, high_bidder_id = $2 WHERE id = $3 ...');

await client.query('COMMIT');
```

#### Why `clock_timestamp()`?
In PostgreSQL, `now()` or `CURRENT_TIMESTAMP` returns the timestamp of when the **transaction started**, not the current moment. Competing transactions that queue up behind `FOR UPDATE` would evaluate stale start times. `clock_timestamp()` reads the true wall-clock time at the precise microsecond the statement executes.

---

## 6. Setup & Installation

### Prerequisites
- Node.js (v18.0.0 or higher)
- PostgreSQL (v14 or higher)

### Step 1: Clone and Configure Environment
```bash
# Clone the repository
git clone <repo-url>
cd auction-site

# Copy environment template
cp .env.example server/.env
```

Edit `server/.env` with your PostgreSQL credentials:
```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/auction_site
JWT_SECRET=supersecret_fsd_auction_jwt_token_key_2026
PORT=3000
```

### Step 2: Initialize Database Schema
```bash
# Create database
createdb auction_site

# Apply DDL schema and indexes
psql -d auction_site -f sql/schema.sql
```

### Step 3: Install Dependencies
```bash
cd server
npm install
```

### Step 4: Seed Database (5,000 Auctions & ~20,000 Bids)
```bash
npm run seed
```
*Output: `Seeded 20 users, 5000 auctions, 20042 bids.`*  
Users are created as `user1` through `user20` with password `password123`.

### Step 5: Start the Application
```bash
npm start
```
Open **`http://localhost:3000`** in your browser.

---

## 7. Testing & Verification

### 7.1 Automated Concurrency Stress Testing
The concurrency suite tests race conditions by simulating **19 users placing simultaneous bids** at the exact same millisecond:

```bash
cd server
npm run test:concurrency
```

#### What is verified:
1. `auctions.current_price` precisely equals the maximum amount among accepted (201) bids.
2. Placed bids ordered by ID are strictly monotonically increasing.
3. Every bid increases by at least the required minimum increment ($1.00).
4. No duplicate bid amounts exist in the database.
5. All concurrent losing requests are cleanly rejected with HTTP `409 Conflict`.
6. `auctions.high_bidder_id` matches the actual user who placed the winning bid.
7. Closed auctions reject late bids (HTTP 409).
8. Sellers attempting to bid on their own items are rejected (HTTP 403).
9. Identical concurrent bids allow exactly 1 winner (201) and 4 conflicts (409).

---

### 7.2 Automated API Unit & Integration Tests (Jest & Supertest)
Runs comprehensive route validation, security, and error-handling tests:

```bash
cd server
npm test
```
*Tests authentication middleware, field validations, status codes, and transaction rollbacks.*

---

### 7.3 Postman Collection
A complete Postman Collection v2.1.0 is included in `postman/auction_site_collection.json`:
1. Open Postman -> **Import** -> Select `postman/auction_site_collection.json`.
2. Ensure the collection variable `baseUrl` is set to `http://localhost:3000`.
3. Run the collection to verify all 20+ automated tests across Auth, Auctions, and Bids.

---

## 8. API Specification & Error Handling

All error responses strictly adhere to: `{ "error": "Descriptive message" }`.

| Endpoint | Method | Auth | Success | Errors Handled |
| :--- | :--- | :--- | :--- | :--- |
| `/api/auth/register` | `POST` | No | `201 Created` | `400` (Validation), `409` (Username/email in use) |
| `/api/auth/login` | `POST` | No | `200 OK` | `400` (Missing fields), `401` (Invalid credentials) |
| `/api/auctions` | `GET` | No | `200 OK` | `500` |
| `/api/auctions/:id` | `GET` | No | `200 OK` | `400` (Bad ID), `404` (Not Found) |
| `/api/auctions` | `POST` | **Yes** | `201 Created` | `400` (Bad price/date), `401` (Unauthorized) |
| `/api/auctions/:id/bids` | `GET` | No | `200 OK` | `400` (Bad ID) |
| `/api/auctions/:id/bids` | `POST` | **Yes** | `201 Created` | `400` (Bad amount), `401` (Unauthorized), `403` (Self-bid), `404` (Not found), `409` (Closed, low bid, already high bidder, duplicate) |

---

## 9. Frontend Design & State Handling

Implemented with standard HTML5, CSS3, and JavaScript adhering to strict security and UX requirements:

- **Security / XSS Immunity**: Zero usage of `innerHTML` for dynamic user content (`item.title`, `description`, `username`). All DOM updates use `textContent`.
- **Three-State UX**: Every view provides dedicated UI for:
  1. **Loading State**: Visual indicators while data is being fetched.
  2. **Error State**: User-friendly error message accompanied by a functional **Retry** button.
  3. **Empty State**: Clear fallback when no auctions match search terms or no bids exist.
- **Server Clock Synchronization**: The countdown timer calculates `serverOffsetMs = Date.parse(server_time) - Date.now()` upon loading to ensure client clocks do not show incorrect remaining times.
- **Adaptive Polling**: Detail pages automatically poll the server every 5 seconds while an auction is open, and cease polling immediately once the auction closes.

---

## 10. Viva Defense Cheatsheet & Technical Q&A

### Q1: Why not use Optimistic Concurrency Control (OCC) with a version column?
> **Answer**: Under high bidding contention (e.g. 19 simultaneous bids on a hot item), OCC causes massive retry loops and high transaction abortion rates. Pessimistic locking (`FOR UPDATE`) cleanly serializes the requests in PostgreSQL's lock queue, ensuring that each bidder is evaluated against the latest confirmed state with zero retry storm.

### Q2: Why use `pg` Pool with raw SQL instead of Prisma or TypeORM?
> **Answer**: ORMs often obscure generated SQL, introduce transaction overhead, and make row-level locking (`FOR UPDATE`) or trigram GIN indexes (`pg_trgm`) brittle and non-portable. Raw parameterized SQL ensures $O(1)$ control over locks, execution plans, and memory consumption.

### Q3: Why is `bids` designed as an append-only table?
> **Answer**: Financial integrity and dispute resolution require an immutable audit trail. By enforcing `UNIQUE(auction_id, amount)` and never issuing `UPDATE` or `DELETE`, every historical bid is provable and auditable.

### Q4: How is search fast over 5,000+ items?
> **Answer**: Standard `LIKE '%query%'` causes sequential table scans ($O(N)$). We created a Generalized Index (`GIN`) using the `pg_trgm` extension on `auctions(title)`, breaking words into 3-character trigrams for index-assisted searches.
