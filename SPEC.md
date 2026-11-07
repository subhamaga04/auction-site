PROJECT: Online auction site. Stack: Node.js, Express, PostgreSQL (raw SQL with the `pg` Pool, no ORM), bcrypt, JWT. Frontend: plain HTML/CSS/vanilla JS. No TypeScript, no Redux, no NoSQL.

SCHEMA: users(id, username, email, password_hash, created_at); auctions(id, seller_id, title, description, start_price, current_price, high_bidder_id, created_at, ends_at); bids(id, auction_id, bidder_id, amount, placed_at). bids is append-only (never UPDATE or DELETE). Money is NUMERIC(12,2). UNIQUE(auction_id, amount).

ENDPOINTS:
POST /api/auth/register, POST /api/auth/login
GET /api/auctions?page=&q=   (paginated, searchable)
GET /api/auctions/:id
POST /api/auctions           (auth)
POST /api/auctions/:id/bids  (auth)
GET /api/auctions/:id/bids

RULES: Every route except register, login and GET is protected by JWT middleware. Validate all input on the server. Error format: { "error": "message" } with 400 invalid input, 401 no/invalid token, 403 seller bidding on own item, 404 not found, 409 bid too low or auction closed. Minimum bid increment is 1.00. The first bid must be >= start_price. Closing time is always checked against the database's now(), never the app server's clock. Files: server/db.js exports the pg Pool; routes in server/routes/.
FILE CONTRACT:
- Everything lives in server/. server/db.js exports the pg Pool (already written). Config via dotenv: DATABASE_URL, JWT_SECRET, PORT (3000).
- server/middleware/auth.js exports requireAuth(req,res,next): verifies "Authorization: Bearer <jwt>", sets req.user = { id, username }, else 401. JWT payload is { id, username }.
- server/index.js exports the Express app (app.listen only when run directly via require.main === module). It mounts routes/auth.js at /api/auth, routes/auctions.js at /api/auctions, routes/bids.js at /api/auctions (bids.js defines the path /:id/bids), plus cors, express.json and a global error handler returning { "error": "..." }.
- POST /api/auth/login takes { username, password } and returns { token, user }. POST /api/auth/register takes { username, email, password }.
- POST /api/auctions takes { title, description, start_price, ends_at (ISO string) } and returns the created row (including id), with current_price = start_price.
- POST /api/auctions/:id/bids takes { amount } and returns 201 with the bid row.
- Seeded users: user1 to user20, emails userN@example.com, password "password123".
