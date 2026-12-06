import mysql from 'mysql2/promise';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is not available in this runtime.');

export const pool = mysql.createPool(databaseUrl);

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

function safeWebUrl(value, httpsOnly = false) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value);
    if ((httpsOnly ? url.protocol === 'https:' : ['http:', 'https:'].includes(url.protocol)) && !url.username && !url.password) return value;
  } catch {}
  return '';
}

function safeImageUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  if (/^\/manus-storage\/ezznet\/(?:logo|channel|banner)\/[a-f0-9]{32}\.(?:png|jpg|webp|gif)$/i.test(value)) return value;
  if (/^assets\/[A-Za-z0-9._/-]+(?:\?[A-Za-z0-9_=&%-]*)?$/.test(value) && !value.split('/').includes('..')) return value;
  return safeWebUrl(value, true);
}

function safeChannelUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  if (/^intent:\/\/[^\s"'<>\\]+$/i.test(value)) return value;
  return safeWebUrl(value);
}

function normalizedConfig(value, includePrivate) {
  const config = structuredClone(parseJson(value, {}));
  delete config.adminPassword;
  if (!includePrivate) delete config.smartTvPin;
  return config;
}

function publicConfigProjection(value) {
  const raw = normalizedConfig(value, false);
  const text = (object, key, fallback = '') => typeof object?.[key] === 'string' ? object[key] : fallback;
  const custom = Array.isArray(raw.categories?.custom)
    ? raw.categories.custom.filter(item => item && typeof item.id === 'string' && /^custom_[a-f0-9]{8}$/.test(item.id) && typeof item.name === 'string' && item.name.trim().length > 0 && item.name.length <= 48).map(item => ({ id: item.id, name: item.name.trim(), icon: typeof item.icon === 'string' ? item.icon.slice(0, 8) : '✦', color: /^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : '#e7b65a' }))
    : [];
  const customIds = new Set(custom.map(item => item.id));
  const allowedCategories = new Set(['all', 'sport', 'news', 'kids', 'monoat', 'islam', 'aflam', ...customIds]);
  const hidden = Array.isArray(raw.categories?.hidden)
    ? raw.categories.hidden.filter(id => allowedCategories.has(id))
    : [];
  const categoryOrder = Array.isArray(raw.categories?.order)
    ? [...new Set(raw.categories.order.filter(id => typeof id === 'string' && id !== 'all' && allowedCategories.has(id)))]
    : [];
  const slides = Array.isArray(raw.slider?.slides) ? raw.slider.slides.filter(Boolean).map(slide => slide.type === 'image'
    ? { type: 'image', image: safeImageUrl(text(slide, 'image')), text: '', link: safeWebUrl(text(slide, 'link')) }
    : { type: 'text', image: '', text: text(slide, 'text'), link: safeWebUrl(text(slide, 'link')) }) : [];
  const rawSliderInterval = raw.slider?.intervalMs == null ? 4500 : Number(raw.slider.intervalMs);
  const sliderIntervalMs = Number.isFinite(rawSliderInterval) ? Math.max(1000, Math.min(60000, Math.round(rawSliderInterval))) : 4500;
  const allowedThemes = new Set(['gold', 'emerald', 'blue', 'ruby', 'violet']);
  const allowedProThemes = new Set(['none', 'pro_neon_gold', 'pro_cyber_cyan', 'pro_cosmic_violet']);
  const template = new Set(['cinema_neon', 'sport_dark', 'modern_grid']).has(raw.template) ? raw.template : 'cinema_neon';
  return {
    brand: { pageTitle: text(raw.brand, 'pageTitle', 'استراحة العز نت'), logoUrl: safeImageUrl(text(raw.brand, 'logoUrl')) },
    contacts: { whatsapp: safeWebUrl(text(raw.contacts, 'whatsapp')), telegram: safeWebUrl(text(raw.contacts, 'telegram')), phone: text(raw.contacts, 'phone') },
    scheduleUrl: safeWebUrl(text(raw, 'scheduleUrl')),
    arixPlayerUrl: safeWebUrl(text(raw, 'arixPlayerUrl')),
    notices: Array.isArray(raw.notices) ? raw.notices.filter(item => typeof item === 'string').slice(0, 20) : [],
    template,
    categories: {
      default: raw.categories?.default === 'all' || allowedCategories.has(raw.categories?.default) ? raw.categories.default : 'all',
      tvDefault: raw.categories?.tvDefault === 'all' || allowedCategories.has(raw.categories?.tvDefault) ? raw.categories.tvDefault : 'all',
      display: ['grid', 'responsive', 'dropdown'].includes(raw.categories?.display) ? raw.categories.display : 'grid',
      custom,
      hidden,
      order: categoryOrder
    },
    ticker: {
      enabled: raw.ticker?.enabled !== false,
      tag: text(raw.ticker, 'tag'),
      text: text(raw.ticker, 'text'),
      durationSeconds: Number(raw.ticker?.durationSeconds) || 45,
      intervalMinutes: Number(raw.ticker?.intervalMinutes) || 2,
      backgroundColor: /^#[0-9a-f]{6}$/i.test(text(raw.ticker, 'backgroundColor')) ? raw.ticker.backgroundColor : '#0f172a'
    },
    slider: { enabled: raw.slider?.enabled !== false, intervalMs: sliderIntervalMs, slides },
    videoAd: { enabled: raw.videoAd?.enabled === true, url: safeWebUrl(text(raw.videoAd, 'url')) },
    footerRights: text(raw, 'footerRights'),
    networkBadge: text(raw, 'networkBadge'),
    posterSubtitle: text(raw, 'posterSubtitle'),
    smartTvApps: {
      appUrl: safeWebUrl(text(raw.smartTvApps, 'appUrl'), true),
      playerUrl: safeWebUrl(text(raw.smartTvApps, 'playerUrl'), true),
      appEnabled: raw.smartTvApps?.appEnabled !== false,
      playerEnabled: raw.smartTvApps?.playerEnabled !== false
    },
    appearance: {
      themeColor: allowedThemes.has(raw.appearance?.themeColor) ? raw.appearance.themeColor : 'gold',
      proTheme: allowedProThemes.has(raw.appearance?.proTheme) ? raw.appearance.proTheme : 'none'
    },
    prayer: {
      enabled: raw.prayer?.enabled !== false,
      country: text(raw.prayer, 'country', 'Yemen'),
      city: text(raw.prayer, 'city', 'Taiz'),
      method: Number.isSafeInteger(Number(raw.prayer?.method)) ? Number(raw.prayer.method) : 4,
      school: Number.isSafeInteger(Number(raw.prayer?.school)) ? Number(raw.prayer.school) : 0
    }
  };
}

function mapChannel(row) {
  const extras = parseJson(row.extra_json, {});
  return {
    ...extras,
    id: row.id,
    name: row.name,
    category: row.category,
    streamUrl: row.stream_url || '',
    externalUrl: row.external_url || '',
    logoUrl: row.logo_url || '',
    sourceOrder: Number(row.source_order)
  };
}

async function readConfig(connection = pool) {
  const [rows] = await connection.execute('SELECT config_json FROM site_config WHERE singleton_id = 1 LIMIT 1');
  if (!rows.length) throw new Error('Site configuration is not initialized. Run the database migration.');
  return parseJson(rows[0].config_json, {});
}

async function readChannels(connection = pool) {
  const [rows] = await connection.execute('SELECT id, name, category, stream_url, external_url, logo_url, source_order, extra_json FROM channels ORDER BY source_order ASC, id ASC');
  return rows.map(mapChannel);
}

export async function readPublicSite() {
  const [rawConfig, allChannels] = await Promise.all([readConfig(), readChannels()]);
  const config = publicConfigProjection(rawConfig);
  const hiddenCategories = new Set(Array.isArray(config.categories?.hidden) ? config.categories.hidden : []);
  const channels = allChannels
    .filter(channel => channel.visible !== false && !hiddenCategories.has(channel.category))
    .map(channel => ({
      id: channel.id,
      name: channel.name,
      category: channel.category,
      streamUrl: safeChannelUrl(channel.streamUrl),
      externalUrl: safeChannelUrl(channel.externalUrl),
      logoUrl: safeImageUrl(channel.logoUrl),
      sourceOrder: channel.sourceOrder,
      categoryOrder: Number.isSafeInteger(Number(channel.categoryOrder)) && Number(channel.categoryOrder) >= 0 ? Number(channel.categoryOrder) : channel.sourceOrder
    }));
  return { config, channels };
}

export async function readAdminSite() {
  const [config, channels] = await Promise.all([readConfig(), readChannels()]);
  return { config: normalizedConfig(config, true), channels };
}

function stableExtras(channel) {
  const known = new Set(['id', 'name', 'category', 'streamUrl', 'externalUrl', 'logoUrl', 'sourceOrder', 'defaultSourceOrder']);
  return Object.fromEntries(Object.entries(channel)
    .filter(([key]) => !known.has(key))
    .sort(([left], [right]) => left.localeCompare(right)));
}

function channelSignature(channel) {
  return JSON.stringify({
    name: channel.name,
    category: channel.category,
    streamUrl: channel.streamUrl || '',
    externalUrl: channel.externalUrl || '',
    logoUrl: channel.logoUrl || '',
    sourceOrder: Number(channel.sourceOrder) || 0,
    visible: channel.visible !== false,
    extras: stableExtras(channel)
  });
}

function channelEvent(previous, next) {
  if (!previous) return 'added';
  const oldVisible = previous.visible !== false;
  const newVisible = next.visible !== false;
  if (oldVisible !== newVisible) return newVisible ? 'shown' : 'hidden';
  return channelSignature(previous) === channelSignature(next) ? '' : 'updated';
}

async function appendActivity(connection, event) {
  await connection.execute(
    'INSERT INTO admin_activity (event_type, channel_id, channel_name, category) VALUES (?, ?, ?, ?)',
    [event.type, String(event.channel.id), String(event.channel.name || '').slice(0, 255), String(event.channel.category || '').slice(0, 64)]
  );
}

export async function replaceAdminSite(inputConfig, inputChannels) {
  const config = structuredClone(inputConfig);
  delete config.adminPassword;
  const channels = inputChannels;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [oldRows] = await connection.execute('SELECT id, name, category, stream_url, external_url, logo_url, source_order, extra_json FROM channels');
    const previousById = new Map(oldRows.map(row => {
      const channel = mapChannel(row);
      return [String(channel.id), channel];
    }));
    const incomingById = new Map(channels.map(channel => [String(channel.id), channel]));
    const events = [];

    const [result] = await connection.execute(
      'UPDATE site_config SET config_json = ? WHERE singleton_id = 1',
      [JSON.stringify(config)]
    );
    if (!result.affectedRows) throw new Error('Site configuration row is missing; run or repair the migration first.');

    const known = new Set(['id', 'name', 'category', 'streamUrl', 'externalUrl', 'logoUrl', 'sourceOrder']);
    const statement = `INSERT INTO channels (id, name, category, stream_url, external_url, logo_url, source_order, extra_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE name=VALUES(name), category=VALUES(category), stream_url=VALUES(stream_url), external_url=VALUES(external_url), logo_url=VALUES(logo_url), source_order=VALUES(source_order), extra_json=VALUES(extra_json)`;
    const ids = [];
    for (const channel of channels) {
      const id = String(channel.id);
      ids.push(id);
      const previous = previousById.get(id);
      const eventType = channelEvent(previous, channel);
      if (eventType) events.push({ type: eventType, channel });
      const extras = Object.fromEntries(Object.entries(channel).filter(([key]) => !known.has(key)));
      if (!Object.hasOwn(extras, 'defaultSourceOrder')) extras.defaultSourceOrder = Number(channel.sourceOrder) || 0;
      await connection.execute(statement, [
        id, channel.name, channel.category, channel.streamUrl || null,
        channel.externalUrl || null, channel.logoUrl || null, channel.sourceOrder,
        JSON.stringify(extras)
      ]);
    }

    const removed = [...previousById.values()].filter(channel => !incomingById.has(String(channel.id)));
    for (const channel of removed) events.push({ type: 'removed', channel });
    if (ids.length) {
      const placeholders = ids.map(() => '?').join(', ');
      await connection.execute(`DELETE FROM channels WHERE id NOT IN (${placeholders})`, ids);
    } else {
      await connection.execute('DELETE FROM channels');
    }

    for (const event of events.slice(-500)) await appendActivity(connection, event);
    if (events.length) {
      await connection.execute(`DELETE FROM admin_activity WHERE id NOT IN (
        SELECT id FROM (SELECT id FROM admin_activity ORDER BY id DESC LIMIT 200) AS recent
      )`);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function incrementPublicVisit() {
  await pool.execute(
    `INSERT INTO site_metrics (metric_key, metric_value) VALUES ('public_visits', 1)
     ON DUPLICATE KEY UPDATE metric_value = metric_value + 1`
  );
}

export async function readAdminOverview() {
  const [[metricRows], [activityRows]] = await Promise.all([
    pool.execute('SELECT metric_value FROM site_metrics WHERE metric_key = ? LIMIT 1', ['public_visits']),
    pool.execute('SELECT id, event_type, channel_id, channel_name, category, created_at FROM admin_activity ORDER BY id DESC LIMIT 12')
  ]);
  return {
    totalVisits: Number(metricRows[0]?.metric_value || 0),
    recentActivity: activityRows.map(row => ({
      id: Number(row.id),
      type: row.event_type,
      channelId: row.channel_id,
      channelName: row.channel_name,
      category: row.category,
      createdAt: row.created_at
    }))
  };
}

export async function assertDatabaseReady() {
  await pool.query('SELECT 1');
  const [rows] = await pool.execute('SELECT version FROM app_migrations WHERE version = 5 LIMIT 1');
  if (!rows.length) throw new Error('Database migration 5 has not been applied. Run `pnpm db:migrate` once.');
  const [configRows] = await pool.execute('SELECT singleton_id FROM site_config WHERE singleton_id = 1 LIMIT 1');
  if (!configRows.length) throw new Error('The initial site configuration seed is missing.');
}

export async function closePool() {
  await pool.end();
}
