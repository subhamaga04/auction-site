const express = require('express');
const pool = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/:id/bids', async (req, res, next) => {
  try {
    if (!/^\d+$/.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid auction id' });
    }
    const result = await pool.query(
      `SELECT b.id, b.auction_id, b.bidder_id, u.username AS bidder_username,
       b.amount, b.placed_at
       FROM bids b JOIN users u ON u.id = b.bidder_id
       WHERE b.auction_id = $1 ORDER BY b.amount DESC`,
      [req.params.id]
    );
    return res.status(200).json(result.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/bids', requireAuth, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid auction id' });
  }
  const auctionId = parseInt(req.params.id, 10);

  const raw = String(req.body.amount ?? '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
    return res.status(400).json({ error: 'amount must be a positive number with at most 2 decimals' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lock the auction row. Concurrent bidders queue up here.
    const lock = await client.query(
      'SELECT seller_id FROM auctions WHERE id = $1 FOR UPDATE',
      [auctionId]
    );
    if (lock.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Auction not found' });
    }
    if (lock.rows[0].seller_id === req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Seller cannot bid on their own auction' });
    }

    // 2. Read fresh state AFTER the lock, using the real clock (not now()).
    const state = await client.query(
      `SELECT ends_at <= clock_timestamp() AS is_closed,
              high_bidder_id,
              CASE WHEN high_bidder_id IS NULL THEN start_price
                   ELSE current_price + 1 END AS min_bid
       FROM auctions WHERE id = $1`,
      [auctionId]
    );
    const { is_closed, high_bidder_id, min_bid } = state.rows[0];

    if (is_closed) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Auction is already closed' });
    }

    if (high_bidder_id === req.user.id) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'You are already the highest bidder' });
    }

    if (Number(raw) < Number(min_bid)) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: `Bid too low. Minimum required bid is ${Number(min_bid).toFixed(2)}`
      });
    }

    // 3. Record the bid (append-only) and update the denormalised highest bid.
    const bid = await client.query(
      `INSERT INTO bids (auction_id, bidder_id, amount, placed_at)
       VALUES ($1, $2, $3, clock_timestamp())
       RETURNING id, auction_id, bidder_id, amount, placed_at`,
      [auctionId, req.user.id, raw]
    );
    await client.query(
      'UPDATE auctions SET current_price = $1, high_bidder_id = $2 WHERE id = $3',
      [raw, req.user.id, auctionId]
    );

    await client.query('COMMIT');
    return res.status(201).json(bid.rows[0]);
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A bid with this exact amount already exists' });
    }
    next(err);
  } finally {
    client.release();
  }
});

module.exports = router;