const bcrypt = require('bcrypt');
const pool = require('./db');

const N_USERS = 20;
const N_AUCTIONS = 5000;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

const randInt = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const pick = (arr) => arr[randInt(0, arr.length - 1)];

const adjectives = ['Vintage', 'Rare', 'Antique', 'Modern', 'Handmade', 'Classic', 'Limited', 'Signed', 'Restored', 'Mint'];
const nouns = ['Watch', 'Camera', 'Guitar', 'Painting', 'Typewriter', 'Bicycle', 'Lamp', 'Vase', 'Coin Set', 'Record Player', 'Chess Set', 'Clock'];

// Insert rows in batches using multi-row INSERT with parameters.
async function batchInsert(client, table, columns, rows, batchSize) {
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const params = [];
    const tuples = chunk.map((row) => {
      const ph = row.map((v) => {
        params.push(v);
        return '$' + params.length;
      });
      return '(' + ph.join(',') + ')';
    });
    await client.query(
      `INSERT INTO ${table} (${columns.join(',')}) VALUES ${tuples.join(',')}`,
      params
    );
  }
}

async function main() {
  const now = Date.now();
  const passwordHash = await bcrypt.hash('password123', 10);

  // Users
  const users = [];
  for (let i = 1; i <= N_USERS; i++) {
    users.push([i, `user${i}`, `user${i}@example.com`, passwordHash]);
  }

  // Auctions and bids
  const auctions = [];
  const bids = [];

  for (let id = 1; id <= N_AUCTIONS; id++) {
    const seller = randInt(1, N_USERS);
    const isOpen = Math.random() < 0.7;
    let created, ends;
    if (isOpen) {
      created = now - randInt(1 * HOUR, 10 * DAY);
      ends = now + randInt(1 * DAY, 14 * DAY);
    } else {
      ends = now - randInt(1 * HOUR, 20 * DAY);
      created = ends - randInt(1 * DAY, 14 * DAY);
    }

    const startPrice = randInt(100, 10000);
    const bidEnd = Math.min(ends, now);
    const k = randInt(0, 8); // average about 4 bids per auction, so about 20,000 total

    const times = Array.from({ length: k }, () =>
      created + Math.floor(Math.random() * (bidEnd - created))
    ).sort((a, b) => a - b);

    let current = startPrice;
    let highBidder = null;
    for (let j = 0; j < k; j++) {
      const amount = j === 0 ? startPrice + randInt(0, 50) : current + randInt(1, 50);
      let bidder = randInt(1, N_USERS);
      while (bidder === seller) bidder = randInt(1, N_USERS);
      bids.push([id, bidder, amount.toFixed(2), new Date(times[j])]);
      current = amount;
      highBidder = bidder;
    }

    auctions.push([
      id,
      seller,
      `${pick(adjectives)} ${pick(nouns)} #${id}`,
      `Seeded auction item number ${id}.`,
      startPrice.toFixed(2),
      current.toFixed(2),
      highBidder,
      new Date(created),
      new Date(ends),
    ]);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE bids, auctions, users RESTART IDENTITY CASCADE');

    await batchInsert(client, 'users', ['id', 'username', 'email', 'password_hash'], users, 100);
    await batchInsert(
      client,
      'auctions',
      ['id', 'seller_id', 'title', 'description', 'start_price', 'current_price', 'high_bidder_id', 'created_at', 'ends_at'],
      auctions,
      1000
    );
    await batchInsert(client, 'bids', ['auction_id', 'bidder_id', 'amount', 'placed_at'], bids, 2000);

    // Rows were inserted with explicit ids, so move the sequences forward.
    await client.query(`SELECT setval(pg_get_serial_sequence('users','id'), $1)`, [N_USERS]);
    await client.query(`SELECT setval(pg_get_serial_sequence('auctions','id'), $1)`, [N_AUCTIONS]);

    await client.query('COMMIT');
    await client.query('ANALYZE');
    console.log(`Seeded ${users.length} users, ${auctions.length} auctions, ${bids.length} bids.`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Seed failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();