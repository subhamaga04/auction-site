const express = require('express');
const pool = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    let page = parseInt(req.query.page, 10);
    if (isNaN(page) || page < 1) {
      page = 1;
    }
    
    if (page > 100000) page = 100000;
    let limit = parseInt(req.query.limit, 10);
    if (isNaN(limit) || limit < 1) {
      limit = 20;
    } else if (limit > 50) {
      limit = 50;
    }

    const offset = (page - 1) * limit;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';

    let countQuery = 'SELECT count(*) AS total FROM auctions';
    let itemsQuery = `
      SELECT id, title, current_price, start_price, ends_at, (ends_at > clock_timestamp()) AS is_open
      FROM auctions
    `;
    const queryParams = [];

    if (q.length > 0) {
      queryParams.push(`%${q}%`);
      const whereClause = ` WHERE title ILIKE $${queryParams.length}`;
      countQuery += whereClause;
      itemsQuery += whereClause;
    }

    const countRes = await pool.query(countQuery, queryParams);
    const total = parseInt(countRes.rows[0].total, 10);

    const itemsParams = [...queryParams, limit, offset];
    itemsQuery += ` ORDER BY created_at DESC, id DESC LIMIT $${queryParams.length + 1} OFFSET $${queryParams.length + 2}`;

    const itemsRes = await pool.query(itemsQuery, itemsParams);

    return res.status(200).json({
      items: itemsRes.rows,
      page,
      limit,
      total
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!/^\d+$/.test(id) || Number(id) > 2147483647) {
      return res.status(400).json({ error: 'Invalid auction id' });
    }

    const query = `
      SELECT
        a.*,
        u_seller.username AS seller_username,
        u_bidder.username AS high_bidder_username,
        (a.ends_at > clock_timestamp()) AS is_open,
        clock_timestamp() AS server_time
      FROM auctions a
      LEFT JOIN users u_seller ON a.seller_id = u_seller.id
      LEFT JOIN users u_bidder ON a.high_bidder_id = u_bidder.id
      WHERE a.id = $1
    `;

    const result = await pool.query(query, [parseInt(id, 10)]);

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

    if (typeof title !== 'string' || title.trim().length === 0 || title.trim().length > 200) {
      return res.status(400).json({ error: 'title must be a non-empty string of at most 200 characters after trim' });
    }

    let desc = null;
    if (description !== undefined && description !== null) {
      if (typeof description !== 'string' || description.length > 5000) {
        return res.status(400).json({ error: 'description must be a string of at most 5000 characters if present' });
      }
      desc = description;
    }

    if (start_price === undefined || start_price === null) {
      return res.status(400).json({ error: 'start_price is required' });
    }

    const priceStr = typeof start_price === 'number'
      ? String(start_price)
      : (typeof start_price === 'string' ? start_price.trim() : '');

    if (!/^\d{1,10}(\.\d{1,2})?$/.test(priceStr) || Number(priceStr) <= 0) {
      return res.status(400).json({ error: 'start_price must match /^\\d{1,10}(\\.\\d{1,2})?$/ and be greater than 0' });
    }

    if (!ends_at || typeof ends_at !== 'string') {
      return res.status(400).json({ error: 'ends_at must be a valid date string' });
    }

    const endsAtDate = new Date(ends_at);
    if (isNaN(endsAtDate.getTime())) {
      return res.status(400).json({ error: 'ends_at must be a valid date' });
    }

    let isFuture = false;
    try {
      const timeCheck = await pool.query(
        'SELECT ($1::timestamptz > clock_timestamp()) AS is_future',
        [ends_at]
      );
      isFuture = timeCheck.rows[0] && timeCheck.rows[0].is_future;
    } catch (err) {
      return res.status(400).json({ error: 'ends_at must be a valid date' });
    }

    if (!isFuture) {
      return res.status(400).json({ error: 'ends_at must be in the future' });
    }

    const result = await pool.query(
      `INSERT INTO auctions (seller_id, title, description, start_price, current_price, high_bidder_id, ends_at)
       VALUES ($1, $2, $3, $4, $4, NULL, $5)
       RETURNING *`,
      [req.user.id, title.trim(), desc, priceStr, ends_at]
    );

    return res.status(201).json(result.rows[0]);
  } catch (err) {
    next(err);
  }
});

module.exports = router;