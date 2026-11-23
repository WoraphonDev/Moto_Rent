// สร้างบัญชีเข้าฐานข้อมูลของ API (LOGIN) ให้เป็นสมาชิกของ rental_app · รหัสมาจาก env ไม่อยู่ใน migration
// production ตั้งรหัสจริงผ่าน secret ของเซิร์ฟเวอร์แล้วรันสคริปต์นี้ครั้งเดียว
import pg from 'pg';

const url = process.env.DATABASE_OWNER_URL;
const password = process.env.RENTAL_API_DB_PASSWORD;
if (!url || !password) throw new Error('DATABASE_OWNER_URL and RENTAL_API_DB_PASSWORD are required');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const quoted = client.escapeLiteral(password);
  const { rows } = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
    `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'rental_api'`,
  );
  if (rows[0]) {
    // บัญชีที่ไม่ใช่ superuser (rental_owner) แก้ SUPERUSER/BYPASSRLS ไม่ได้ แม้จะเป็นการปิด
    // จึงตั้งแค่รหัส แล้วตรวจว่า role ยังอยู่ใต้ RLS · ถ้าไม่ใช่ ให้หยุด (ผู้ดูแลต้องแก้ด้วย superuser)
    if (rows[0].rolsuper || rows[0].rolbypassrls) throw new Error('rental_api must be NOSUPERUSER NOBYPASSRLS (fix with a superuser)');
    await client.query(`ALTER ROLE rental_api WITH LOGIN PASSWORD ${quoted}`);
  } else {
    await client.query(`CREATE ROLE rental_api WITH LOGIN PASSWORD ${quoted} NOSUPERUSER NOBYPASSRLS IN ROLE rental_app`);
  }
  await client.query(`GRANT rental_app TO rental_api`);
  console.log('role rental_api ready');

  // บัญชีฐานข้อมูลของ API ฝั่งทีมแพลตฟอร์ม (B4) · ไม่ตั้งรหัส = ไม่เปิดฝั่งทีมงาน
  const platformPassword = process.env.RENTAL_PLATFORM_DB_PASSWORD;
  if (platformPassword) {
    const pq = client.escapeLiteral(platformPassword);
    const { rows: pr } = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'rental_platform_api'`,
    );
    if (pr[0]) {
      if (pr[0].rolsuper || pr[0].rolbypassrls) throw new Error('rental_platform_api must be NOSUPERUSER NOBYPASSRLS (fix with a superuser)');
      await client.query(`ALTER ROLE rental_platform_api WITH LOGIN PASSWORD ${pq}`);
    } else {
      await client.query(`CREATE ROLE rental_platform_api WITH LOGIN PASSWORD ${pq} NOSUPERUSER NOBYPASSRLS IN ROLE rental_platform`);
    }
    await client.query(`GRANT rental_platform TO rental_platform_api`);
    // ห้ามเป็นสมาชิก role ร้าน (กันอ่านข้อมูลลูกค้าผ่านบัญชีนี้)
    const { rows: bad } = await client.query(
      `SELECT 1 FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.roleid JOIN pg_roles m ON m.oid = am.member
        WHERE m.rolname = 'rental_platform_api' AND r.rolname = 'rental_app'`,
    );
    if (bad.length) throw new Error('rental_platform_api must not be a member of rental_app');
    console.log('role rental_platform_api ready');
  }

  // บัญชีฐานข้อมูลของงานเบื้องหลัง (B10 · ส่งแจ้งเตือน/เตือนบิล/กู้บัญชีครบเวลา) · ไม่ตั้งรหัส = งานเบื้องหลังไม่ทำงาน
  const workerPassword = process.env.RENTAL_WORKER_DB_PASSWORD;
  if (workerPassword) {
    const wq = client.escapeLiteral(workerPassword);
    const { rows: wr } = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'rental_worker_api'`,
    );
    if (wr[0]) {
      if (wr[0].rolsuper || wr[0].rolbypassrls) throw new Error('rental_worker_api must be NOSUPERUSER NOBYPASSRLS (fix with a superuser)');
      await client.query(`ALTER ROLE rental_worker_api WITH LOGIN PASSWORD ${wq}`);
    } else {
      await client.query(`CREATE ROLE rental_worker_api WITH LOGIN PASSWORD ${wq} NOSUPERUSER NOBYPASSRLS IN ROLE rental_worker`);
    }
    await client.query(`GRANT rental_worker TO rental_worker_api`);
    // ไม่ใช่สมาชิก role ร้านหรือทีมงาน
    const { rows: bad } = await client.query(
      `SELECT 1 FROM pg_auth_members am JOIN pg_roles r ON r.oid = am.roleid JOIN pg_roles m ON m.oid = am.member
        WHERE m.rolname = 'rental_worker_api' AND r.rolname IN ('rental_app', 'rental_platform')`,
    );
    if (bad.length) throw new Error('rental_worker_api must not be a member of rental_app or rental_platform');
    console.log('role rental_worker_api ready');
  }
} finally {
  await client.end();
}
