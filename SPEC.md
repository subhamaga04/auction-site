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

FRONTEND CONTRACT:
- Plain HTML, CSS and vanilla JS in client/, served by Express at http://localhost:3000 (same origin, so use relative API paths like /api/auctions). No frameworks, no build step, no CDN, no external fonts.
- Files: client/index.html (auction list), client/auction.html (detail, uses ?id=), client/login.html (login and register), client/create.html (new auction), client/css/style.css, client/js/api.js (shared, loaded first by every page).
- api.js exposes globals: apiFetch(path, { method, body }) returns { status, data } and never throws on HTTP errors (it sends the JWT from localStorage automatically; on a network failure it returns { status: 0, data: { error: 'Cannot reach server' } }); getToken(), getUser(), setSession(token, user), clearSession() using localStorage keys "token" and "user" (JSON); renderNav() fills <nav id="nav"> with links Auctions and New auction, plus the username and a Logout button, or a Login link when logged out; fmtMoney(str) formats API money strings like "151.00" as "Rs 1,234.50"; fmtDate(iso); timeLeft(endsAtIso, serverOffsetMs) returns text like "2d 3h 10m" or "Closed".
- All user-provided text (titles, descriptions, usernames) must be inserted with textContent, never innerHTML.
- Every page that loads data shows a loading state, an error state with a Retry button, and an empty state.
- API shapes: GET /api/auctions?page=&limit=&q= returns { items: [{ id, title, current_price, start_price, ends_at, is_open }], page, limit, total }. GET /api/auctions/:id returns the auction row plus seller_username, high_bidder_username (null if no bids), is_open, server_time. GET /api/auctions/:id/bids returns [{ id, bidder_id, bidder_username, amount, placed_at }] highest first. POST /api/auctions/:id/bids takes { amount } and returns 201 or { error } with 400, 401, 403, 404 or 409. POST /api/auctions takes { title, description, start_price, ends_at } and returns 201 with the row. POST /api/auth/login returns { token, user }. POST /api/auth/register takes { username, email, password } and returns 201.
- Pages: list (search box, previous and next buttons, "Showing X-Y of N", cards with title linking to auction.html?id=, current price, Open or Closed badge, time left); detail (title, description, seller, current price, high bidder or "No bids yet", live countdown using server_time, bid history table, bid form shown only when logged in, auction open and not the seller, with the minimum next bid shown as current price + 1, or the start price if there are no bids; on 201 reload data; on any error show the server message next to the form; poll every 5 seconds; when closed show the winner or "Closed with no bids"); login (login and register forms; on success go to index.html); create (needs login else redirect to login.html; datetime-local input converted to an ISO string).
