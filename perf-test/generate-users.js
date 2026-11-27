// generate-users-v2.js
// Tạo user ngẫu nhiên, đo hiệu năng Register + Login và tự động đồng bộ access_token lên Postman Environment
// Yêu cầu: Node.js v18+

const BASE_URL = process.env.BASE_URL || 'http://localhost:3001';

function parsePositiveInt(value, fallback) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

const TOTAL_USERS = parsePositiveInt(process.env.TOTAL_USERS, 20);
const CONCURRENCY = parsePositiveInt(process.env.CONCURRENCY, 5);
const DELAY_MS = Math.max(0, Number(process.env.DELAY_MS) || 50);

// Thông tin kết nối Postman API (cách 2)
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

async function registerAndLogin(user) {
  const result = {
    user,
    accessToken: null,
    registerStatus: null,
    registerTimeMs: 0,
    loginStatus: null,
    loginTimeMs: 0,
    error: null,
  };

  try {
    // 1. Gọi API Register
    const regStart = performance.now();
    const regRes = await fetch(`${BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(user),
    });
    result.registerTimeMs = Number((performance.now() - regStart).toFixed(2));
    result.registerStatus = regRes.status;

    if (!regRes.ok) {
      const errBody = await regRes.text();
      result.error = `Register failed (${regRes.status}): ${errBody}`;
      return result;
    }

    // 2. Gọi API Login để lấy JWT access_token
    const loginStart = performance.now();
    const loginRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: user.email,
        password: user.password,
      }),
    });
    result.loginTimeMs = Number((performance.now() - loginStart).toFixed(2));
    result.loginStatus = loginRes.status;

    if (!loginRes.ok) {
      const errBody = await loginRes.text();
      result.error = `Login failed (${loginRes.status}): ${errBody}`;
      return result;
    }

    const loginData = await loginRes.json();
    result.accessToken = loginData.access_token || loginData.accessToken || null;
  } catch (err) {
    result.error = err.message;
  }

  return result;
}

async function syncToPostmanEnv(validItem) {
  if (!POSTMAN_API_KEY || !POSTMAN_ENV_ID) {
    console.log('\n[Postman Sync] Bỏ qua vì chưa cấu hình POSTMAN_API_KEY hoặc POSTMAN_ENV_ID.');
    return;
  }

  try {
    // Lấy danh sách biến hiện có của Environment để tránh ghi đè mất các biến cũ khác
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
      username: validItem.user.username,
      email: validItem.user.email,
      password: validItem.user.password,
      access_token: validItem.accessToken || '',
    };

    const mergedMap = new Map(existingValues.map((v) => [v.key, v]));
    for (const [key, value] of Object.entries(updates)) {
      mergedMap.set(key, {
        key,
        value: String(value),
        type: key === 'password' || key === 'access_token' ? 'secret' : 'default',
        enabled: true,
      });
    }

    const putRes = await fetch(`https://api.getpostman.com/environments/${POSTMAN_ENV_ID}`, {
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

    if (!putRes.ok) {
      const errText = await putRes.text();
      console.error(`\n[Postman Sync] Lỗi (${putRes.status}): ${errText}`);
      return;
    }

    console.log(`\n[Postman Sync] Đã cập nhật thành công lên Environment "${envName}":`);
    console.log(`  - email        : ${validItem.user.email}`);
    console.log(`  - password     : ${validItem.user.password}`);
    console.log(`  - access_token : ${validItem.accessToken ? validItem.accessToken.slice(0, 25) + '...' : '(trống)'}`);
  } catch (err) {
    console.error(`\n[Postman Sync] Lỗi kết nối Postman API: ${err.message}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runPerformanceTest() {
  console.log(`=== BẮT ĐẦU TEST TẠO USER & ĐỒNG BỘ POSTMAN ===`);
  console.log(`Target: ${BASE_URL} | Tổng user: ${TOTAL_USERS} | Đồng thời: ${CONCURRENCY}\n`);

  const users = Array.from({ length: TOTAL_USERS }, (_, i) => generateRandomUser(i + 1));
  const results = [];
  const totalStart = performance.now();

  for (let i = 0; i < users.length; i += CONCURRENCY) {
    const batch = users.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.all(batch.map((u) => registerAndLogin(u)));
    results.push(...batchResults);

    const doneCount = Math.min(i + CONCURRENCY, users.length);
    console.log(`Đã xử lý: ${doneCount}/${TOTAL_USERS} users...`);

    if (i + CONCURRENCY < users.length && DELAY_MS > 0) {
      await sleep(DELAY_MS);
    }
  }

  const totalDurationMs = Number((performance.now() - totalStart).toFixed(2));

  const registeredList = results.filter(
    (r) => r.registerStatus && r.registerStatus >= 200 && r.registerStatus < 300,
  );
  const successList = results.filter((r) => !r.error);
  const failedList = results.filter((r) => r.error);

  const avgRegTime =
    registeredList.length > 0
      ? registeredList.reduce((sum, r) => sum + r.registerTimeMs, 0) / registeredList.length
      : 0;
  const maxRegTime =
    registeredList.length > 0 ? Math.max(...registeredList.map((r) => r.registerTimeMs)) : 0;
  const minRegTime =
    registeredList.length > 0 ? Math.min(...registeredList.map((r) => r.registerTimeMs)) : 0;

  const avgLoginTime =
    successList.length > 0
      ? successList.reduce((sum, r) => sum + r.loginTimeMs, 0) / successList.length
      : 0;

  console.log(`\n=== KẾT QUẢ PERFORMANCE TEST ===`);
  console.log(`Tổng thời gian chạy     : ${totalDurationMs} ms (${(totalDurationMs / 1000).toFixed(2)}s)`);
  console.log(`Thành công              : ${successList.length}/${TOTAL_USERS}`);
  console.log(`Thất bại                : ${failedList.length}/${TOTAL_USERS}`);
  console.log(`Register TB / Min / Max : ${avgRegTime.toFixed(2)} ms / ${minRegTime} ms / ${maxRegTime} ms`);
  console.log(`Login TB                : ${avgLoginTime.toFixed(2)} ms`);

  if (failedList.length > 0) {
    console.log(`\n--- CHI TIẾT LỖI (TỐI ĐA 5 DÒNG ĐẦU) ---`);
    failedList.slice(0, 5).forEach((f) => console.log(`- ${f.user.email}: ${f.error}`));
  }

  // Lấy user thành công mới nhất có accessToken để đồng bộ lên Postman Environment
  const tokenReadyList = successList.filter((r) => Boolean(r.accessToken));
  if (tokenReadyList.length > 0) {
    const latestValid = tokenReadyList[tokenReadyList.length - 1];
    await syncToPostmanEnv(latestValid);
  } else if (successList.length > 0) {
    console.log('\n[Postman Sync] Có user thành công nhưng không lấy được access_token.');
  }
}

runPerformanceTest();