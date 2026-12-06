import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mysql from 'mysql2/promise';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is not available in this runtime.');

const connection = await mysql.createConnection(databaseUrl);
let lockAcquired = false;

try {
  const [lockRows] = await connection.query("SELECT GET_LOCK('ezznet_schema_migration', 30) AS acquired");
  lockAcquired = Number(lockRows[0]?.acquired) === 1;
  if (!lockAcquired) throw new Error('Could not acquire the schema migration lock.');

  const sql = await readFile(path.join(root, 'database/migrations/001_initial.sql'), 'utf8');
  for (const statement of sql.split(';').map(part => part.trim()).filter(Boolean)) {
    await connection.query(statement);
  }

  const [applied] = await connection.execute('SELECT version FROM app_migrations WHERE version = 1 LIMIT 1');
  if (applied.length) {
    console.log('Database migration 1 is already applied; existing records were left unchanged.');
  } else {
    const [[configCount]] = await connection.query('SELECT COUNT(*) AS count FROM site_config');
    const [[channelCount]] = await connection.query('SELECT COUNT(*) AS count FROM channels');
    if (Number(configCount.count) !== 0 || Number(channelCount.count) !== 0) {
      throw new Error('The target tables contain data but migration 1 is not recorded; refusing to overwrite or reseed it.');
    }

    const config = JSON.parse(await readFile(path.join(root, 'data/config.json'), 'utf8'));
    delete config.adminPassword;
    const channels = JSON.parse(await readFile(path.join(root, 'data/channels.json'), 'utf8'));
    if (!Array.isArray(channels) || channels.length !== 122) {
      throw new Error('Expected the 122 reference channels before the one-time seed.');
    }

    await connection.beginTransaction();
    try {
      await connection.execute('INSERT INTO site_config (singleton_id, config_json) VALUES (1, ?)', [JSON.stringify(config)]);
      const known = new Set(['id', 'name', 'category', 'streamUrl', 'externalUrl', 'logoUrl', 'sourceOrder']);
      const insertChannel = 'INSERT INTO channels (id, name, category, stream_url, external_url, logo_url, source_order, extra_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
      for (const channel of channels) {
        const extras = Object.fromEntries(Object.entries(channel).filter(([key]) => !known.has(key)));
        await connection.execute(insertChannel, [
          String(channel.id), String(channel.name), String(channel.category || 'monoat'),
          channel.streamUrl || null, channel.externalUrl || null, channel.logoUrl || null,
          Number.isInteger(channel.sourceOrder) ? channel.sourceOrder : 0, JSON.stringify(extras)
        ]);
      }
      await connection.execute('INSERT INTO app_migrations (version, name) VALUES (1, ?)', ['initial-schema-and-archive-seed']);
      await connection.commit();
      console.log(`Applied database migration 1 and seeded ${channels.length} original channels once.`);
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  }

  const [normalized] = await connection.execute('SELECT version FROM app_migrations WHERE version = 2 LIMIT 1');
  if (!normalized.length) {
    const fixSql = await readFile(path.join(root, 'database/migrations/002_move_intent_streams.sql'), 'utf8');
    await connection.beginTransaction();
    try {
      for (const statement of fixSql.split(';').map(part => part.trim()).filter(Boolean)) {
        await connection.query(statement);
      }
      await connection.execute('INSERT INTO app_migrations (version, name) VALUES (2, ?)', ['normalize-intent-streams-as-external-links']);
      await connection.commit();
      console.log('Applied database migration 2; intent player links were preserved as external links.');
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  } else {
    console.log('Database migration 2 is already applied; channel records were left unchanged.');
  }

  const [appearanceMigration] = await connection.execute('SELECT version FROM app_migrations WHERE version = 3 LIMIT 1');
  if (!appearanceMigration.length) {
    const settingsSql = await readFile(path.join(root, 'database/migrations/003_visual_player_leagues.sql'), 'utf8');
    await connection.beginTransaction();
    try {
      for (const statement of settingsSql.split(';').map(part => part.trim()).filter(Boolean)) {
        await connection.query(statement);
      }
      await connection.execute('INSERT INTO app_migrations (version, name) VALUES (3, ?)', ['visual-player-and-sports-league-settings']);
      await connection.commit();
      console.log('Applied database migration 3; missing defaults were added without replacing existing settings.');
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  } else {
    console.log('Database migration 3 is already applied; existing site settings were left unchanged.');
  }

  const [dashboardMigration] = await connection.execute('SELECT version FROM app_migrations WHERE version = 4 LIMIT 1');
  if (!dashboardMigration.length) {
    const dashboardSql = await readFile(path.join(root, 'database/migrations/004_dashboard_activity.sql'), 'utf8');
    await connection.beginTransaction();
    try {
      for (const statement of dashboardSql.split(';').map(part => part.trim()).filter(Boolean)) {
        await connection.query(statement);
      }
      await connection.execute('INSERT INTO app_migrations (version, name) VALUES (4, ?)', ['dashboard-metrics-and-channel-activity']);
      await connection.commit();
      console.log('Applied database migration 4; dashboard aggregates and default channel order were added without reseeding.');
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  } else {
    console.log('Database migration 4 is already applied; visits, activity and channel rows were left unchanged.');
  }

  const [dashboardSettingsMigration] = await connection.execute('SELECT version FROM app_migrations WHERE version = 5 LIMIT 1');
  if (!dashboardSettingsMigration.length) {
    const settingsSql = await readFile(path.join(root, 'database/migrations/005_dashboard_settings.sql'), 'utf8');
    await connection.beginTransaction();
    try {
      for (const statement of settingsSql.split(';').map(part => part.trim()).filter(Boolean)) {
        await connection.query(statement);
      }
      await connection.execute('INSERT INTO app_migrations (version, name) VALUES (5, ?)', ['dashboard-settings-defaults']);
      await connection.commit();
      console.log('Applied database migration 5; missing dashboard settings were added without replacing existing values.');
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  } else {
    console.log('Database migration 5 is already applied; existing dashboard settings were left unchanged.');
  }
} finally {
  if (lockAcquired) {
    await connection.query("SELECT RELEASE_LOCK('ezznet_schema_migration')");
  }
  await connection.end();
}
