function getToken() {
  return localStorage.getItem('token');
}

function getUser() {
  const userJson = localStorage.getItem('user');
  if (!userJson) return null;
  try {
    return JSON.parse(userJson);
  } catch (e) {
    return null;
  }
}

function setSession(token, user) {
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(user));
}

function clearSession() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
}

async function apiFetch(path, options = {}) {
  const { method = 'GET', body } = options;
  const headers = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const token = getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

    let data;
    try {
      data = await res.json();
    } catch (e) {
      data = null;
    }

    if (res.status === 401 && token) {
      clearSession();
    }

    return { status: res.status, data };
  } catch (err) {
    return {
      status: 0,
      data: { error: 'Cannot reach server' }
    };
  }
}

function fmtMoney(str) {
  const num = parseFloat(str);
  if (isNaN(num)) return 'Rs 0.00';
  const parts = num.toFixed(2).split('.');
  const integerPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `Rs ${integerPart}.${parts[1]}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString();
}

function timeLeft(endsAtIso, serverOffsetMs = 0) {
  if (!endsAtIso) return 'Closed';
  const endMs = new Date(endsAtIso).getTime();
  if (isNaN(endMs)) return 'Closed';

  const nowMs = Date.now() + (Number(serverOffsetMs) || 0);
  const diffMs = endMs - nowMs;

  if (diffMs <= 0) {
    return 'Closed';
  }

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);

  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
   return `${minutes}m ${totalSeconds % 60}s`;
}

function renderNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;

  while (nav.firstChild) {
    nav.removeChild(nav.firstChild);
  }

  const container = document.createElement('div');
  container.className = 'nav-inner';

  const linksLeft = document.createElement('div');
  linksLeft.className = 'nav-links';

  const auctionsLink = document.createElement('a');
  auctionsLink.href = '/index.html';
  auctionsLink.textContent = 'Auctions';
  linksLeft.appendChild(auctionsLink);

  const newAuctionLink = document.createElement('a');
  newAuctionLink.href = '/create.html';
  newAuctionLink.textContent = 'New auction';
  linksLeft.appendChild(newAuctionLink);

  container.appendChild(linksLeft);

  const authRight = document.createElement('div');
  authRight.className = 'nav-auth';

  const user = getUser();
  if (user && user.username) {
    const userSpan = document.createElement('span');
    userSpan.className = 'nav-user';
    userSpan.textContent = user.username;
    authRight.appendChild(userSpan);

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'btn-link';
    logoutBtn.textContent = 'Logout';
    logoutBtn.addEventListener('click', () => {
      clearSession();
      window.location.href = '/login.html';
    });
    authRight.appendChild(logoutBtn);
  } else {
    const loginLink = document.createElement('a');
    loginLink.href = '/login.html';
    loginLink.textContent = 'Login';
    authRight.appendChild(loginLink);
  }

  container.appendChild(authRight);
  nav.appendChild(container);
}