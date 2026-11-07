const poolExport = require('../db');
const pool = poolExport.pool || poolExport;

const BASE = 'http://localhost:3000';

let passCount = 0;
let failCount = 0;

function report(description, condition) {
  if (condition) {
    console.log(`PASS: ${description}`);
    passCount++;
  } else {
    console.error(`FAIL: ${description}`);
    failCount++;
  }
}

async function login(username, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  if (!res.ok) {
    throw new Error(`Failed to log in as ${username}: HTTP ${res.status}`);
  }
  const data = await res.json();
  return { token: data.token, user: data.user };
}

function getUniqueRandomAmounts(count, min, max) {
  const set = new Set();
  while (set.size < count) {
    const val = parseFloat((min + Math.random() * (max - min)).toFixed(2));
    set.add(val);
  }
  return Array.from(set);
}

async function runTest1(iteration, users) {
  const user1 = users[0];
  const bidders = users.slice(1); // user2..user20 (19 bidders)

  // 1. user1 creates an auction
  const endsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const createRes = await fetch(`${BASE}/api/auctions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${user1.token}`
    },
    body: JSON.stringify({
      title: `Concurrency Auction Iteration ${iteration}`,
      description: `Testing concurrency under simultaneous bids - run ${iteration}`,
      start_price: 100,
      ends_at: endsAt
    })
  });

  if (!createRes.ok) {
    throw new Error(`Failed to create auction in run ${iteration}: HTTP ${createRes.status}`);
  }

  const auction = await createRes.json();
  const auctionId = auction.id;

  // 2. 19 bidders fire bids simultaneously
  const amounts = getUniqueRandomAmounts(19, 101, 500);
  const bidPromises = bidders.map((bidder, idx) => {
    const amount = amounts[idx];
    return fetch(`${BASE}/api/auctions/${auctionId}/bids`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${bidder.token}`
      },
      body: JSON.stringify({ amount })
    }).then(async (res) => {
      let body = null;
      try {
        body = await res.json();
      } catch (_) {}
      return { status: res.status, body, amount, bidderId: bidder.user.id };
    });
  });

  const responses = await Promise.all(bidPromises);

  // 3. Direct DB verification
  const auctionDbRes = await pool.query('SELECT * FROM auctions WHERE id = $1', [auctionId]);
  const auctionRow = auctionDbRes.rows[0];

  const bidsDbRes = await pool.query(
    'SELECT id, bidder_id, amount FROM bids WHERE auction_id = $1 ORDER BY id ASC',
    [auctionId]
  );
  const dbBids = bidsDbRes.rows;
  const dbBidAmounts = dbBids.map(b => parseFloat(b.amount));

  const successfulResponses = responses.filter(r => r.status === 201);

  // Check (a): auctions.current_price equals max amount among bids that returned 201
  const expectedPrice = successfulResponses.length > 0
    ? Math.max(...successfulResponses.map(r => r.amount))
    : parseFloat(auctionRow.start_price);
  const currentPrice = parseFloat(auctionRow.current_price);
  const checkA = Math.abs(currentPrice - expectedPrice) < 0.001;
  report(`Test 1 [Run ${iteration}] (a) auctions.current_price (${currentPrice}) equals max 201 bid (${expectedPrice})`, checkA);



  // Check (b): bids for that auction ordered by id have strictly increasing amounts
  let checkB = true;
  for (let i = 1; i < dbBidAmounts.length; i++) {
    if (dbBidAmounts[i] <= dbBidAmounts[i - 1]) {
      checkB = false;
      break;
    }
  }
  report(`Test 1 [Run ${iteration}] (b) bids ordered by id are strictly increasing in amount`, checkB);

    let checkIncrement = dbBidAmounts.length === 0 || dbBidAmounts[0] >= parseFloat(auctionRow.start_price);
  for (let i = 1; i < dbBidAmounts.length; i++) {
    if (dbBidAmounts[i] < dbBidAmounts[i - 1] + 1 - 0.001) {
      checkIncrement = false;
      break;
    }
  }
  report(`Test 1 [Run ${iteration}] (b2) each subsequent bid increases by at least 1.00`, checkIncrement);

  const checkCount = successfulResponses.length === dbBids.length;
  report(`Test 1 [Run ${iteration}] (f) 201 count (${successfulResponses.length}) equals DB bid count (${dbBids.length})`, checkCount);

  // Check (c): no duplicate amounts
  const uniqueAmounts = new Set(dbBidAmounts);
  const checkC = uniqueAmounts.size === dbBidAmounts.length;
  report(`Test 1 [Run ${iteration}] (c) no duplicate amounts in placed bids`, checkC);

  // Check (d): every request that did not return 201 returned 409
  const failedResponses = responses.filter(r => r.status !== 201);
  const checkD = failedResponses.length === 0 || failedResponses.every(r => r.status === 409);
  report(`Test 1 [Run ${iteration}] (d) every non-201 response returned 409`, checkD);

  // Check (e): high_bidder_id equals the bidder of the highest bid
  let checkE = false;
  if (dbBids.length > 0) {
    const highestDbBid = [...dbBids].sort((a, b) => parseFloat(b.amount) - parseFloat(a.amount))[0];
    checkE = auctionRow.high_bidder_id === highestDbBid.bidder_id;
  } else {
    checkE = auctionRow.high_bidder_id === null;
  }
  report(`Test 1 [Run ${iteration}] (e) high_bidder_id matches the highest bidder`, checkE);
}

async function runTest2(users) {
  const seller = users[0];
  const bidder = users[1];

  const endsAt = new Date(Date.now() + 3000).toISOString();
  const createRes = await fetch(`${BASE}/api/auctions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${seller.token}`
    },
    body: JSON.stringify({
      title: 'Closing Time Auction',
      description: 'Auction closing in 3 seconds',
      start_price: 100,
      ends_at: endsAt
    })
  });

  const auction = await createRes.json();

  await new Promise(resolve => setTimeout(resolve, 4000));

  const bidRes = await fetch(`${BASE}/api/auctions/${auction.id}/bids`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${bidder.token}`
    },
    body: JSON.stringify({ amount: 150 })
  });

  report('Test 2: bidding on closed auction returns 409', bidRes.status === 409);
}

async function runTest3(users) {
  const seller = users[0];

  const endsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const createRes = await fetch(`${BASE}/api/auctions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${seller.token}`
    },
    body: JSON.stringify({
      title: 'Self Bid Auction',
      description: 'Seller will try to bid on this',
      start_price: 100,
      ends_at: endsAt
    })
  });

  const auction = await createRes.json();

  const bidRes = await fetch(`${BASE}/api/auctions/${auction.id}/bids`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${seller.token}`
    },
    body: JSON.stringify({ amount: 150 })
  });

  report('Test 3: seller bidding on own auction returns 403', bidRes.status === 403);
}

async function runTestDuplicateAmount(users) {
  const seller = users[0];
  const bidders = users.slice(1, 6); // 5 concurrent bidders, identical amount
  const endsAt = new Date(Date.now() + 3600000).toISOString();
  const auction = await (await fetch(`${BASE}/api/auctions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${seller.token}` },
    body: JSON.stringify({ title: 'Tie Bid Test', description: 'Tie', start_price: 100, ends_at: endsAt })
  })).json();

  const results = await Promise.all(bidders.map(b =>
    fetch(`${BASE}/api/auctions/${auction.id}/bids`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${b.token}` },
      body: JSON.stringify({ amount: 100 })
    }).then(r => r.status)
  ));

  const count201 = results.filter(s => s === 201).length;
  const count409 = results.filter(s => s === 409).length;
  report('Test 4: identical concurrent bids allow exactly 1 winner (201) and 4 conflicts (409)', count201 === 1 && count409 === 4);
}

async function run() {
  try {
    console.log('Logging in 20 users...');
    const userLogins = [];
    for (let i = 1; i <= 20; i++) {
      userLogins.push(login(`user${i}`, 'password123'));
    }
    const users = await Promise.all(userLogins);

    console.log('\n--- Running Test 1 (5 iterations) ---');
    for (let i = 1; i <= 5; i++) {
      await runTest1(i, users);
    }

    console.log('\n--- Running Test 2 ---');
    await runTest2(users);

    console.log('\n--- Running Test 3 ---');
    await runTest3(users);

    
    console.log('\n--- Running Test 4 ---');
    await runTestDuplicateAmount(users);

    console.log('\n========================================');
    console.log(`SUMMARY: ${passCount} PASSED, ${failCount} FAILED`);
    console.log('========================================');
  } catch (err) {
    console.error('Fatal test error:', err);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

run();