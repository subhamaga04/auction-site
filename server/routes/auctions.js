const express = require('express');
const pool = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 20;
    const offset = (page - 1) * limit;
    const queryTerm = req.query.q ? req.query.q.trim() : null;

    let queryText = 'SELECT * FROM auctions';
    const queryParams = [];

    if (queryTerm) {
      queryParams.push(`%${queryTerm}%`);
      queryText += ` WHERE title ILIKE $${queryParams.length} OR description ILIKE $${queryParams.length}`;
    }

    queryParams.push(limit);
    queryText += ` ORDER BY created_at DESC LIMIT $${queryParams.length}`;

    queryParams.push(offset);
    queryText += ` OFFSET $${queryParams.length}`;

    const result = await pool.query(queryText, queryParams);
    return res.status(200).json(result.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const auctionId = parseInt(req.params.id, 10);
    if (isNaN(auctionId)) {
      return res.status(400).json({ error: 'Invalid auction id' });
    }

    const result = await pool.query('SELECT * FROM auctions WHERE id = $1', [auctionId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Auction not found' });
    }

    return res.status(200).json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireAuth, async (req, res, next) => {
  try {
    const { title, description, start_price, ends_at } = req.body;

    if (!title || start_price === undefined || !ends_at) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const parsedStartPrice = parseFloat(start_price);
    if (isNaN(parsedStartPrice) || parsedStartPrice <= 0) {
      return res.status(400).json({ error: 'start_price must be a positive number' });
    }

    const endsAtDate = new Date(ends_at);
    if (isNaN(endsAtDate.getTime())) {
      return res.status(400).json({ error: 'ends_at must be a valid ISO timestamp' });
    }

    // Verify closing time is in the future relative to DB clock
    const timeCheck = await pool.query('SELECT $1::timestamptz > now() AS is_future', [ends_at]);
    if (!timeCheck.rows[0].is_future) {
      return res.status(400).json({ error: 'ends_at must be in the future' });
    }

    const result = await pool.query(
      `INSERT INTO auctions (seller_id, title, description, start_price, current_price, high_bidder_id, ends_at)
       VALUES ($1, $2, $3, $4, $4, NULL, $5)
       RETURNING *`,
      [req.user.id, title.trim(), (description || '').trim(), parsedStartPrice.toFixed(2), endsAtDate.toISOString()]
    );

    return res.status(201).json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

module.exports = router;