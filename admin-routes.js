import { readAdminOverview, readAdminSite, replaceAdminSite } from './db.js';

const BASE_CATEGORIES = new Map([
  ['sport', 'رياضة'], ['news', 'إخبارية'], ['kids', 'أطفال'], ['monoat', 'منوعات'], ['islam', 'إسلامية'], ['aflam', 'أفلام ومسلسلات']
]);
const KNOWN_CHANNEL_KEYS = new Set(['id', 'name', 'category', 'streamUrl', 'externalUrl', 'logoUrl', 'sourceOrder']);
const THEME_COLORS = new Set(['gold', 'emerald', 'blue', 'ruby', 'violet']);
const PRO_THEMES = new Set(['none', 'pro_neon_gold', 'pro_cyber_cyan', 'pro_cosmic_violet']);
const ASSET_PATH_RE = /^\/manus-storage\/ezznet\/(?:logo|channel|banner)\/[a-f0-9]{32}\.(?:png|jpg|webp|gif)$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function boundedString(value, field, max, { optional = false } = {}) {
  if (value == null || value === '') {
    if (optional) return '';
    throw new Error(`invalid_${field}`);
  }
  if (typeof value !== 'string' || value.length > max) throw new Error(`invalid_${field}`);
  return value.trim();
}

function validateUrl(value, field, { optional = true, allowIntent = false, allowRelative = false } = {}) {
  const input = boundedString(value, field, 4096, { optional });
  if (!input) return '';
  if (allowIntent && input.startsWith('intent://')) return input;
  if (allowRelative && ASSET_PATH_RE.test(input)) return input;
  if (allowRelative && input.startsWith('assets/')) {
    if (!/^assets\/[A-Za-z0-9._/-]+(?:\?[A-Za-z0-9_=&%-]*)?$/.test(input) || input.split('/').includes('..')) throw new Error(`invalid_${field}`);
    return input;
  }
  let parsed;
  try { parsed = new URL(input); } catch { throw new Error(`invalid_${field}`); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error(`invalid_${field}`);
  return input;
}

function validateDisplayImage(value, field) {
  const input = boundedString(value, field, 2048, { optional: true });
  if (!input) return '';
  if (ASSET_PATH_RE.test(input)) return input;
  if (input.startsWith('assets/')) {
    if (!/^assets\/[A-Za-z0-9._/-]+(?:\?[A-Za-z0-9_=&%-]*)?$/.test(input) || input.split('/').includes('..')) throw new Error(`invalid_${field}`);
    return input;
  }
  let parsed;
  try { parsed = new URL(input); } catch { throw new Error(`invalid_${field}`); }
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) throw new Error(`invalid_${field}`);
  return input;
}

function validateSecureLink(value, field) {
  const input = validateUrl(value, field);
  if (input && new URL(input).protocol !== 'https:') throw new Error(`invalid_${field}`);
  return input;
}

function validateBoolean(value, field, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error(`invalid_${field}`);
  return value;
}

function validateColor(value, field, fallback) {
  const color = value == null || value === '' ? fallback : boundedString(value, field, 7);
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error(`invalid_${field}`);
  return color;
}

function validateCategoryConfiguration(input) {
  const customInput = input.custom == null ? [] : input.custom;
  if (!Array.isArray(customInput) || customInput.length > 20) throw new Error('invalid_custom_categories');
  const custom = [];
  const ids = new Set(BASE_CATEGORIES.keys());
  const names = new Set([...BASE_CATEGORIES.values()].map(name => name.toLocaleLowerCase()));
  for (const item of customInput) {
    if (!isObject(item)) throw new Error('invalid_custom_category');
    const id = boundedString(item.id, 'custom_category_id', 48);
    const name = boundedString(item.name, 'custom_category_name', 48);
    if (!/^custom_[a-f0-9]{8}$/.test(id) || ids.has(id) || names.has(name.toLocaleLowerCase())) throw new Error('invalid_custom_category');
    ids.add(id);
    names.add(name.toLocaleLowerCase());
    const icon = item.icon == null ? '✦' : boundedString(item.icon, 'custom_category_icon', 8);
    const color = validateColor(item.color, 'custom_category_color', '#e7b65a');
    custom.push({ id, name, icon: icon || '✦', color });
  }
  const allowed = new Set([...BASE_CATEGORIES.keys(), ...custom.map(item => item.id)]);
  const defaultCategory = boundedString(input.default || 'all', 'default_category', 48);
  const tvDefault = boundedString(input.tvDefault || defaultCategory, 'tv_default_category', 48);
  if (defaultCategory !== 'all' && !allowed.has(defaultCategory)) throw new Error('invalid_default_category');
  if (tvDefault !== 'all' && !allowed.has(tvDefault)) throw new Error('invalid_tv_default_category');
  const display = input.display || 'grid';
  if (!['grid', 'responsive', 'dropdown'].includes(display)) throw new Error('invalid_category_display');
  const orderInput = input.order == null ? [] : input.order;
  if (!Array.isArray(orderInput) || orderInput.length > allowed.size) throw new Error('invalid_category_order');
  const order = [...new Set(orderInput.map(item => boundedString(item, 'category_order_item', 48)))];
  if (order.length !== orderInput.length || order.includes('all') || order.some(id => !allowed.has(id))) throw new Error('invalid_category_order');
  const hiddenInput = input.hidden == null ? [] : input.hidden;
  if (!Array.isArray(hiddenInput) || hiddenInput.length > allowed.size) throw new Error('invalid_hidden_categories');
  const hidden = [...new Set(hiddenInput.map(item => boundedString(item, 'hidden_category', 48)))];
  const allowedHidden = new Set(['all', ...allowed]);
  if (hidden.length !== hiddenInput.length || hidden.some(id => !allowedHidden.has(id))) throw new Error('invalid_hidden_categories');
  if (hidden.length >= allowedHidden.size) throw new Error('invalid_hidden_categories');
  if (hidden.includes(defaultCategory) || hidden.includes(tvDefault)) throw new Error('invalid_default_category_cannot_be_hidden');
  return { default: defaultCategory, tvDefault, display, custom, hidden, order };
}

function validatePhone(value) {
  const phone = boundedString(value || '', 'phone', 32, { optional: true });
  if (!phone) return '';
  if (!/^\+?[0-9 ()-]{7,24}$/.test(phone)) throw new Error('invalid_phone');
  const digits = phone.replace(/[ ()-]/g, '');
  if (!/^\+?[0-9]{7,16}$/.test(digits)) throw new Error('invalid_phone');
  return digits;
}

function validateConfig(input) {
  if (!isObject(input)) throw new Error('invalid_config');
  const config = structuredClone(input);
  delete config.adminPassword;
  if (!isObject(config.brand) || !isObject(config.contacts)) throw new Error('invalid_config');
  if (!Array.isArray(config.notices) || !isObject(config.ticker) || !isObject(config.videoAd) || !isObject(config.slider) || !isObject(config.prayer) || !isObject(config.categories)) {
    throw new Error('invalid_config');
  }
  config.brand.pageTitle = boundedString(config.brand.pageTitle, 'page_title', 180);
  config.brand.logoUrl = validateDisplayImage(config.brand.logoUrl, 'logo_url');
  config.contacts.whatsapp = validateUrl(config.contacts.whatsapp, 'whatsapp');
  config.contacts.telegram = validateUrl(config.contacts.telegram, 'telegram');
  config.contacts.phone = validatePhone(config.contacts.phone);
  config.scheduleUrl = validateUrl(config.scheduleUrl, 'schedule_url');
  config.arixPlayerUrl = validateUrl(config.arixPlayerUrl, 'arix_url');
  if (config.notices.length > 20) throw new Error('invalid_notices');
  config.notices = config.notices.map(item => boundedString(item, 'notice', 500));
  if (!['cinema_neon', 'sport_dark', 'modern_grid'].includes(config.template)) throw new Error('invalid_template');

  const categories = validateCategoryConfiguration(config.categories);
  config.categories = categories;
  const validCategories = new Set([...BASE_CATEGORIES.keys(), ...categories.custom.map(item => item.id)]);

  config.ticker.enabled = validateBoolean(config.ticker.enabled, 'ticker_enabled', true);
  config.ticker.tag = boundedString(config.ticker.tag || '', 'ticker_tag', 80, { optional: true });
  config.ticker.text = boundedString(config.ticker.text || '', 'ticker_text', 1000, { optional: true });
  config.ticker.durationSeconds = Math.max(-1, Math.min(600, Number(config.ticker.durationSeconds ?? 45)));
  config.ticker.intervalMinutes = Math.max(1, Math.min(1440, Number(config.ticker.intervalMinutes ?? 2)));
  if (!Number.isFinite(config.ticker.durationSeconds) || !Number.isFinite(config.ticker.intervalMinutes)) throw new Error('invalid_ticker_timing');
  config.ticker.backgroundColor = validateColor(config.ticker.backgroundColor, 'ticker_color', '#0f172a');

  if (!Array.isArray(config.slider.slides) || config.slider.slides.length > 100) throw new Error('invalid_slides');
  config.slider.slides = config.slider.slides.map(slide => {
    if (!isObject(slide)) throw new Error('invalid_slide');
    const type = slide.type === 'image' ? 'image' : 'text';
    if (type === 'image') return { type, image: validateDisplayImage(slide.image, 'slide_image'), text: '', link: validateUrl(slide.link, 'slide_link') };
    return { type, text: boundedString(slide.text, 'slide_text', 1000), link: validateUrl(slide.link, 'slide_link') };
  });
  config.videoAd.enabled = validateBoolean(config.videoAd.enabled, 'ad_enabled', false);
  if (config.videoAd.url) config.videoAd.url = validateUrl(config.videoAd.url, 'ad_url');
  config.footerRights = boundedString(config.footerRights || '', 'footer_rights', 500, { optional: true });
  config.networkBadge = boundedString(config.networkBadge || '', 'network_badge', 300, { optional: true });
  config.posterSubtitle = boundedString(config.posterSubtitle || '', 'poster_subtitle', 300, { optional: true });
  config.smartTvPin = boundedString(config.smartTvPin || '', 'smart_tv_pin', 40, { optional: true });

  const smartTvApps = isObject(config.smartTvApps) ? config.smartTvApps : {};
  config.smartTvApps = {
    appUrl: validateSecureLink(smartTvApps.appUrl, 'smart_tv_app_url'),
    playerUrl: validateSecureLink(smartTvApps.playerUrl, 'smart_tv_player_url'),
    appEnabled: validateBoolean(smartTvApps.appEnabled, 'smart_tv_app_enabled', true),
    playerEnabled: validateBoolean(smartTvApps.playerEnabled, 'smart_tv_player_enabled', true)
  };
  const appearance = isObject(config.appearance) ? config.appearance : {};
  if (!THEME_COLORS.has(appearance.themeColor || 'gold') || !PRO_THEMES.has(appearance.proTheme || 'none')) throw new Error('invalid_theme');
  config.appearance = { ...appearance, themeColor: appearance.themeColor || 'gold', proTheme: appearance.proTheme || 'none' };

  config.prayer.enabled = validateBoolean(config.prayer.enabled, 'prayer_enabled', true);
  config.prayer.country = boundedString(config.prayer.country || 'Yemen', 'prayer_country', 120);
  config.prayer.city = boundedString(config.prayer.city || 'Taiz', 'prayer_city', 120);
  config.prayer.method = Number(config.prayer.method ?? 4);
  config.prayer.school = Number(config.prayer.school ?? 0);
  if (!Number.isSafeInteger(config.prayer.method) || !Number.isSafeInteger(config.prayer.school)) throw new Error('invalid_prayer_method');
  return { config, validCategories };
}

function validateChannels(input, validCategories) {
  if (!Array.isArray(input) || input.length > 1000) throw new Error('invalid_channels');
  const seen = new Set();
  return input.map(item => {
    if (!isObject(item)) throw new Error('invalid_channel');
    const id = boundedString(item.id, 'channel_id', 191);
    const name = boundedString(item.name, 'channel_name', 255);
    if (seen.has(id)) throw new Error('duplicate_channel_id');
    seen.add(id);
    const category = boundedString(item.category || 'monoat', 'channel_category', 48);
    if (!validCategories.has(category)) throw new Error('invalid_channel_category');
    const sourceOrder = Number(item.sourceOrder ?? 0);
    const defaultSourceOrder = Number(item.defaultSourceOrder ?? sourceOrder);
    if (!Number.isSafeInteger(sourceOrder) || Math.abs(sourceOrder) > 1000000 || !Number.isSafeInteger(defaultSourceOrder) || Math.abs(defaultSourceOrder) > 1000000) throw new Error('invalid_channel_order');
    const categoryOrder = Number(item.categoryOrder ?? Math.max(0, sourceOrder));
    if (!Number.isSafeInteger(categoryOrder) || categoryOrder < 0 || categoryOrder > 1000000) throw new Error('invalid_channel_category_order');
    let streamUrl = validateUrl(item.streamUrl, 'stream_url', { allowIntent: true });
    let externalUrl = validateUrl(item.externalUrl, 'external_url', { allowIntent: true });
    if (streamUrl.startsWith('intent://')) {
      if (!externalUrl) externalUrl = streamUrl;
      streamUrl = '';
    }
    const result = {
      ...item,
      id,
      name,
      category,
      streamUrl,
      externalUrl,
      logoUrl: validateDisplayImage(item.logoUrl, 'channel_logo'),
      sourceOrder,
      categoryOrder,
      defaultSourceOrder
    };
    if (item.badge !== undefined) result.badge = boundedString(item.badge, 'channel_badge', 40, { optional: true });
    if (item.visible !== undefined) result.visible = validateBoolean(item.visible, 'channel_visible', true);
    else delete result.visible;
    return result;
  });
}

export async function getAdminSite(req, res) {
  try {
    res.set('Cache-Control', 'no-store');
    const [site, stats] = await Promise.all([readAdminSite(), readAdminOverview()]);
    const hiddenChannels = site.channels.filter(channel => channel.visible === false).length;
    return res.json({
      ...site,
      overview: {
        ...stats,
        channelCount: site.channels.length,
        visibleChannelCount: site.channels.length - hiddenChannels,
        hiddenChannelCount: hiddenChannels,
        hiddenCategoryCount: Array.isArray(site.config.categories?.hidden) ? site.config.categories.hidden.length : 0
      }
    });
  } catch {
    return res.status(503).json({ error: 'تعذر تحميل بيانات الإدارة.' });
  }
}

export async function saveAdminSite(req, res) {
  try {
    const { config, validCategories } = validateConfig(req.body?.config);
    const channels = validateChannels(req.body?.channels, validCategories);
    await replaceAdminSite(config, channels);
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: true, channelCount: channels.length });
  } catch (error) {
    const invalid = String(error?.message || '').startsWith('invalid_') || error?.message === 'duplicate_channel_id';
    if (invalid) return res.status(400).json({ error: 'تحقق من حقول الإعدادات والقنوات؛ لم تُحفظ التغييرات.' });
    return res.status(503).json({ error: 'تعذر حفظ التغييرات في قاعدة البيانات؛ لم تُعتمد العملية.' });
  }
}
