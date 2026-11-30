const BASE_URL = process.env.BASE_URL || 'http://localhost:3001';

function parsePositiveInt(value, fallback) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

const TOTAL_USERS = parsePositiveInt(process.env.TOTAL_USERS, 20);
const CONCURRENCY = parsePositiveInt(process.env.CONCURRENCY, 5);
const DELAY_MS = Math.max(0, Number(process.env.DELAY_MS) || 50);

const POSTMAN_API_KEY = process.env.POSTMAN_API_KEY || '';
const POSTMAN_ENV_ID = process.env.POSTMAN_ENV_ID || '';
const POSTMAN_ENV_NAME = process.env.POSTMAN_ENV_NAME || 'BrewLite Local';

function generateRandomUser(index) {
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const suffix = `${index}_${randomNum}`;
  const prefix = `u_`.slice(0, Math.max(2, 30 - suffix.length));
  const timestamp = Date.now().toString().slice(-6);
  return {
    username: `${prefix}${suffix}`.slice(0, 30),
    email: `brewtest_${timestamp}_${index}_${randomNum}@example.com`,
    password: `Pass@${randomNum}99`,
  };
}

async function createUser(user) {
  try {
    const res = await fetch(`${BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(user),
    });

    if (!res.ok) {
      const errBody = await res.text();
      return { ok: false, user, error: `HTTP ${res.status}: ${errBody}` };
    }

    return { ok: true, user, error: null };
  } catch (err) {
    return { ok: false, user, error: err.message };
  }
}

async function syncLastUserToPostman(user) {
  if (!POSTMAN_API_KEY || !POSTMAN_ENV_ID || !user) return;

  try {
    let existingValues = [];
    let envName = POSTMAN_ENV_NAME;

    const getRes = await fetch(`https://api.getpostman.com/environments/${POSTMAN_ENV_ID}`, {
      headers: { 'X-Api-Key': POSTMAN_API_KEY },
    });

    if (getRes.ok) {
      const getData = await getRes.json();
      envName = getData.environment?.name || envName;
      existingValues = getData.environment?.values || [];
    }

    const updates = {
      baseUrl: BASE_URL,
      username: user.username,
      email: user.email,
      password: user.password,
    };

    const mergedMap = new Map(existingValues.map((v) => [v.key, v]));
    for (const [key, value] of Object.entries(updates)) {
      mergedMap.set(key, {
        key,
        value: String(value),
        type: key === 'password' ? 'secret' : 'default',
        enabled: true,
      });
    }

    await fetch(`https://api.getpostman.com/environments/${POSTMAN_ENV_ID}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': POSTMAN_API_KEY,
      },
      body: JSON.stringify({
        environment: {
          name: envName,
          values: Array.from(mergedMap.values()),
        },
      }),
    });

    console.log(`[Postman Sync] Đã cập nhật user "${user.email}" lên "${envName}".`);
  } catch (err) {
    console.error(`[Postman Sync] Lỗi: ${err.message}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const users = Array.from({ length: TOTAL_USERS }, (_, i) => generateRandomUser(i + 1));
  const created = [];
  const failed = [];

  for (let i = 0; i < users.length; i += CONCURRENCY) {
    const batch = users.slice(i, i + CONCURRENCY);
    const batchRes = await Promise.all(batch.map((u) => createUser(u)));

    for (const item of batchRes) {
      if (item.ok) created.push(item.user);
      else failed.push(item);
    }

    if (i + CONCURRENCY < users.length && DELAY_MS > 0) {
      await sleep(DELAY_MS);
    }
  }

  console.log(`Tạo xong: ${created.length}/${TOTAL_USERS} user | Lỗi: ${failed.length}`);
  if (failed.length > 0) {
    failed.slice(0, 5).forEach((f) => console.log(`- ${f.user.email}: ${f.error}`));
  }

  if (created.length > 0) {
    await syncLastUserToPostman(created[created.length - 1]);
  }
}

main();