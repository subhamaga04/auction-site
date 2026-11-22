const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

// Mock pool from ../db before requiring app
jest.mock('../db', () => ({
  query: jest.fn(),
  connect: jest.fn()
}));

process.env.JWT_SECRET = 'test_jwt_secret_key_12345';
const pool = require('../db');
const app = require('../index');

describe('Auction Site API Test Suite (Supertest & Jest)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const generateToken = (user = { id: 2, username: 'testuser' }) => {
    return jwt.sign(user, process.env.JWT_SECRET, { expiresIn: '1h' });
  };

  describe('1. Authentication Middleware & Validation', () => {
    it('should reject protected routes when Authorization header is missing (401)', async () => {
      const res = await request(app).post('/api/auctions').send({});
      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/Missing or invalid authorization token/i);
    });

    it('should reject malformed Bearer headers (401)', async () => {
      const res = await request(app)
        .post('/api/auctions')
        .set('Authorization', 'Basic 12345')
        .send({});
      expect(res.status).toBe(401);
    });

    it('should reject invalid or forged JWT tokens (401)', async () => {
      const res = await request(app)
        .post('/api/auctions')
        .set('Authorization', 'Bearer forged.token.here')
        .send({});
      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/Invalid or expired token/i);
    });
  });

  describe('2. Auth Endpoints (/api/auth)', () => {
    describe('POST /api/auth/register', () => {
      it('should return 400 when required fields are missing', async () => {
        const res = await request(app)
          .post('/api/auth/register')
          .send({ username: 'abc' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Username, email, and password are required');
      });

      it('should return 400 when username length is less than 3', async () => {
        const res = await request(app)
          .post('/api/auth/register')
          .send({ username: 'ab', email: 'valid@example.com', password: 'password123' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Username must be 3-50 characters');
      });

      it('should return 400 when email format is invalid', async () => {
        const res = await request(app)
          .post('/api/auth/register')
          .send({ username: 'validuser', email: 'not-an-email', password: 'password123' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Invalid email address');
      });

      it('should return 400 when password is under 8 characters', async () => {
        const res = await request(app)
          .post('/api/auth/register')
          .send({ username: 'validuser', email: 'valid@example.com', password: 'short' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Password must be at least 8 characters');
      });

      it('should return 409 when username or email already exists', async () => {
        const err = new Error('duplicate key');
        err.code = '23505';
        pool.query.mockRejectedValueOnce(err);

        const res = await request(app)
          .post('/api/auth/register')
          .send({ username: 'user1', email: 'user1@example.com', password: 'password123' });
        expect(res.status).toBe(409);
        expect(res.body.error).toBe('Username or email already in use');
      });

      it('should return 201 on valid user registration', async () => {
        pool.query.mockResolvedValueOnce({
          rows: [{ id: 1, username: 'newuser', email: 'new@example.com', created_at: new Date() }]
        });

        const res = await request(app)
          .post('/api/auth/register')
          .send({ username: 'newuser', email: 'new@example.com', password: 'password123' });
        expect(res.status).toBe(201);
        expect(res.body.user).toHaveProperty('id', 1);
        expect(res.body.user).toHaveProperty('username', 'newuser');
      });
    });

    describe('POST /api/auth/login', () => {
      it('should return 400 when username or password is missing', async () => {
        const res = await request(app)
          .post('/api/auth/login')
          .send({ username: 'user1' });
        expect(res.status).toBe(400);
      });

      it('should return 401 when username does not exist', async () => {
        pool.query.mockResolvedValueOnce({ rows: [] });

        const res = await request(app)
          .post('/api/auth/login')
          .send({ username: 'unknown', password: 'password123' });
        expect(res.status).toBe(401);
        expect(res.body.error).toBe('Invalid credentials');
      });

      it('should return 401 when password does not match hash', async () => {
        const hash = await bcrypt.hash('correctPassword', 10);
        pool.query.mockResolvedValueOnce({
          rows: [{ id: 1, username: 'user1', email: 'u1@example.com', password_hash: hash }]
        });

        const res = await request(app)
          .post('/api/auth/login')
          .send({ username: 'user1', password: 'wrongPassword' });
        expect(res.status).toBe(401);
        expect(res.body.error).toBe('Invalid credentials');
      });

      it('should return 200 with JWT token on valid credentials', async () => {
        const hash = await bcrypt.hash('password123', 10);
        pool.query.mockResolvedValueOnce({
          rows: [{ id: 1, username: 'user1', email: 'u1@example.com', password_hash: hash, created_at: new Date() }]
        });

        const res = await request(app)
          .post('/api/auth/login')
          .send({ username: 'user1', password: 'password123' });
        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('token');
        expect(res.body.user).toHaveProperty('username', 'user1');
      });
    });
  });

  describe('3. Auctions Endpoints (/api/auctions)', () => {
    describe('GET /api/auctions', () => {
      it('should return paginated items and total with defaults', async () => {
        pool.query
          .mockResolvedValueOnce({ rows: [{ total: '42' }] }) // count query
          .mockResolvedValueOnce({ rows: [{ id: 1, title: 'Test Auction' }] }); // items query

        const res = await request(app).get('/api/auctions');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          items: [{ id: 1, title: 'Test Auction' }],
          page: 1,
          limit: 20,
          total: 42
        });
      });

      it('should sanitize search query and cap limit at 50', async () => {
        pool.query
          .mockResolvedValueOnce({ rows: [{ total: '5' }] })
          .mockResolvedValueOnce({ rows: [] });

        const res = await request(app).get('/api/auctions?page=2&limit=100&q=Watch');
        expect(res.status).toBe(200);
        expect(res.body.limit).toBe(50);
        expect(res.body.page).toBe(2);
      });
    });

    describe('GET /api/auctions/:id', () => {
      it('should return 400 for invalid non-numeric auction IDs', async () => {
        const res = await request(app).get('/api/auctions/invalid_id');
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Invalid auction id');
      });

      it('should return 404 when auction is not found', async () => {
        pool.query.mockResolvedValueOnce({ rows: [] });

        const res = await request(app).get('/api/auctions/999');
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('Auction not found');
      });

      it('should return 200 with full auction data when found', async () => {
        const auction = {
          id: 1,
          title: 'Vintage Camera',
          seller_username: 'user1',
          is_open: true,
          server_time: new Date()
        };
        pool.query.mockResolvedValueOnce({ rows: [auction] });

        const res = await request(app).get('/api/auctions/1');
        expect(res.status).toBe(200);
        expect(res.body.title).toBe('Vintage Camera');
        expect(res.body.seller_username).toBe('user1');
      });
    });

    describe('POST /api/auctions', () => {
      it('should return 400 when title is empty', async () => {
        const token = generateToken();
        const res = await request(app)
          .post('/api/auctions')
          .set('Authorization', `Bearer ${token}`)
          .send({ title: '   ', start_price: 100, ends_at: '2028-01-01T00:00:00Z' });
        expect(res.status).toBe(400);
      });

      it('should return 400 for negative or malformed start_price', async () => {
        const token = generateToken();
        const res = await request(app)
          .post('/api/auctions')
          .set('Authorization', `Bearer ${token}`)
          .send({ title: 'Sample Item', start_price: '-50', ends_at: '2028-01-01T00:00:00Z' });
        expect(res.status).toBe(400);
      });

      it('should return 400 when ends_at is not in the future', async () => {
        const token = generateToken();
        pool.query.mockResolvedValueOnce({ rows: [{ is_future: false }] });

        const res = await request(app)
          .post('/api/auctions')
          .set('Authorization', `Bearer ${token}`)
          .send({ title: 'Sample Item', start_price: 100, ends_at: '2020-01-01T00:00:00Z' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('ends_at must be in the future');
      });

      it('should return 201 on valid auction creation', async () => {
        const token = generateToken({ id: 5, username: 'seller5' });
        pool.query
          .mockResolvedValueOnce({ rows: [{ is_future: true }] }) // future check
          .mockResolvedValueOnce({
            rows: [{
              id: 101,
              seller_id: 5,
              title: 'New Item',
              start_price: '100.00',
              current_price: '100.00'
            }]
          });

        const res = await request(app)
          .post('/api/auctions')
          .set('Authorization', `Bearer ${token}`)
          .send({
            title: 'New Item',
            description: 'Item description',
            start_price: '100.00',
            ends_at: '2028-01-01T00:00:00.000Z'
          });
        expect(res.status).toBe(201);
        expect(res.body).toHaveProperty('id', 101);
        expect(res.body.current_price).toBe('100.00');
      });
    });
  });

  describe('4. Bids Endpoints (/api/auctions/:id/bids)', () => {
    describe('GET /api/auctions/:id/bids', () => {
      it('should return 400 for invalid auction ID', async () => {
        const res = await request(app).get('/api/auctions/abc/bids');
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Invalid auction id');
      });

      it('should return 200 with bid list', async () => {
        pool.query.mockResolvedValueOnce({
          rows: [
            { id: 1, amount: '150.00', bidder_username: 'user2' },
            { id: 2, amount: '120.00', bidder_username: 'user3' }
          ]
        });

        const res = await request(app).get('/api/auctions/1/bids');
        expect(res.status).toBe(200);
        expect(res.body).toHaveLength(2);
      });
    });

    describe('POST /api/auctions/:id/bids', () => {
      let mockClient;

      beforeEach(() => {
        mockClient = {
          query: jest.fn(),
          release: jest.fn()
        };
        pool.connect.mockResolvedValue(mockClient);
      });

      it('should return 400 for invalid bid amount format', async () => {
        const token = generateToken();
        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: 'invalid-cents' });
        expect(res.status).toBe(400);
      });

      it('should return 404 if auction is not found under row lock', async () => {
        const token = generateToken();
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({ rowCount: 0, rows: [] }); // SELECT ... FOR UPDATE

        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '150.00' });
        expect(res.status).toBe(404);
        expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      });

      it('should return 403 if seller bids on own auction', async () => {
        const token = generateToken({ id: 10, username: 'seller10' });
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ seller_id: 10 }] }); // SELECT ... FOR UPDATE

        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '150.00' });
        expect(res.status).toBe(403);
        expect(res.body.error).toMatch(/Seller cannot bid on their own auction/i);
        expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      });

      it('should return 409 if auction is already closed', async () => {
        const token = generateToken({ id: 2, username: 'bidder2' });
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ seller_id: 1 }] }) // Lock
          .mockResolvedValueOnce({ rows: [{ is_closed: true, high_bidder_id: null, min_bid: '100.00' }] }); // State

        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '150.00' });
        expect(res.status).toBe(409);
        expect(res.body.error).toMatch(/Auction is already closed/i);
      });

      it('should return 409 if user is already highest bidder', async () => {
        const token = generateToken({ id: 2, username: 'bidder2' });
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ seller_id: 1 }] }) // Lock
          .mockResolvedValueOnce({ rows: [{ is_closed: false, high_bidder_id: 2, min_bid: '150.00' }] }); // State

        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '160.00' });
        expect(res.status).toBe(409);
        expect(res.body.error).toMatch(/already the highest bidder/i);
      });

      it('should return 409 if bid is lower than required minimum', async () => {
        const token = generateToken({ id: 3, username: 'bidder3' });
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ seller_id: 1 }] }) // Lock
          .mockResolvedValueOnce({ rows: [{ is_closed: false, high_bidder_id: 2, min_bid: '151.00' }] }); // State

        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '150.00' });
        expect(res.status).toBe(409);
        expect(res.body.error).toMatch(/Bid too low/i);
      });

      it('should place bid successfully (201) and commit transaction', async () => {
        const token = generateToken({ id: 3, username: 'bidder3' });
        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ seller_id: 1 }] }) // Lock
          .mockResolvedValueOnce({ rows: [{ is_closed: false, high_bidder_id: 2, min_bid: '151.00' }] }) // State
          .mockResolvedValueOnce({ rows: [{ id: 99, auction_id: 1, bidder_id: 3, amount: '160.00' }] }) // INSERT bid
          .mockResolvedValueOnce() // UPDATE auctions
          .mockResolvedValueOnce(); // COMMIT

        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '160.00' });

        expect(res.status).toBe(201);
        expect(res.body).toHaveProperty('id', 99);
        expect(res.body).toHaveProperty('amount', '160.00');
        expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
        expect(mockClient.release).toHaveBeenCalled();
      });

      it('should return 400 for non-numeric auction id on bid placement', async () => {
        const token = generateToken();
        const res = await request(app)
          .post('/api/auctions/abc/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '150.00' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Invalid auction id');
      });

      it('should return 409 when concurrent duplicate amount triggers unique constraint violation (code 23505)', async () => {
        const token = generateToken({ id: 4, username: 'bidder4' });
        const uniqueViolationErr = new Error('duplicate key value violates unique constraint');
        uniqueViolationErr.code = '23505';

        mockClient.query
          .mockResolvedValueOnce() // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{ seller_id: 1 }] }) // Lock
          .mockResolvedValueOnce({ rows: [{ is_closed: false, high_bidder_id: 2, min_bid: '150.00' }] }) // State
          .mockRejectedValueOnce(uniqueViolationErr); // INSERT fails on UNIQUE(auction_id, amount)

        const res = await request(app)
          .post('/api/auctions/1/bids')
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '155.00' });

        expect(res.status).toBe(409);
        expect(res.body.error).toMatch(/A bid with this exact amount already exists/i);
        expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
        expect(mockClient.release).toHaveBeenCalled();
      });
    });
  });
});
