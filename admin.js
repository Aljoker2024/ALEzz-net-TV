let CONFIG = null;
let CHANNELS = [];
let OVERVIEW = null;
let CSRF_TOKEN = '';
let CURRENT_USER = null;
let NOTICE_ITEMS = [];
let SELECTED_CHANNEL_IDS = new Set();
let NOTICE_EDIT_INDEX = null;

const BASE_CATEGORIES = [
  { id: 'sport', name: 'رياضة' },
  { id: 'news', name: 'إخبارية' },
  { id: 'kids', name: 'أطفال' },
  { id: 'monoat', name: 'منوعات' },
  { id: 'islam', name: 'إسلامية' },
  { id: 'aflam', name: 'أفلام ومسلسلات' }
];
const TICKER_COLORS = ['#0f172a', '#052e16', '#082f49', '#4c0519', '#3b0764'];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function randomHex(length = 8) {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').slice(0, length);
}

async function parseResponse(response) {
  try { return await response.json(); } catch { return {}; }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

function showToast(message) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message || 'تم';
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function showLoginError(message) {
  const error = document.getElementById('loginErr');
  if (error) error.textContent = message || '';
}

function showLoginScreen() {
  document.getElementById('loginScreen')?.classList.remove('hidden');
  document.getElementById('adminApp')?.classList.add('hidden');
}

function displayAuthError() {
  const code = new URLSearchParams(location.search).get('auth_error');
  const messages = {
    cancelled: 'أُلغيت عملية تسجيل الدخول. يمكنك المحاولة مجددًا.',
    'not-authorized': 'هذا الحساب غير مخوّل بإدارة الموقع.',
    'account-mismatch': 'تعذر مطابقة هوية الحساب المسجّل.',
    'login-failed': 'تعذر تسجيل الدخول الآن. أعد المحاولة بعد قليل.'
  };
  if (code) showLoginError(messages[code] || 'تعذر التحقق من الحساب.');
}

async function startLogin() {
  const button = document.getElementById('manusLoginButton');
  if (button) button.disabled = true;
  showLoginError('جارٍ تحويلك إلى تسجيل الدخول الآمن من Manus…');
  try {
    const response = await fetch('/api/auth/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ origin: location.origin })
    });
    const result = await parseResponse(response);
    if (!response.ok || !result.authorizationUrl) throw new Error(result.error || 'تعذر بدء تسجيل الدخول.');
    location.assign(result.authorizationUrl);
  } catch (error) {
    showLoginError(error.message || 'تعذر بدء تسجيل الدخول.');
    if (button) button.disabled = false;
  }
}

async function loadData() {
  const response = await fetch('/api/admin/site', { cache: 'no-store', credentials: 'same-origin' });
  const result = await parseResponse(response);
  if (response.status === 401) throw new Error('انتهت الجلسة. سجّل الدخول مجددًا.');
  if (!response.ok || !result.config || !Array.isArray(result.channels)) throw new Error(result.error || 'تعذر تحميل بيانات الإدارة.');
  CONFIG = result.config;
  delete CONFIG.adminPassword;
  CHANNELS = result.channels;
  ensureCategoryOrders();
  OVERVIEW = result.overview || null;
}

function openAdmin() {
  document.getElementById('loginScreen')?.classList.add('hidden');
  document.getElementById('adminApp')?.classList.remove('hidden');
  const identity = document.getElementById('adminIdentity');
  if (identity && CURRENT_USER) identity.textContent = CURRENT_USER.name || CURRENT_USER.email;
  fillForms();
  renderChannelList();
  renderOverview();
  const count = document.getElementById('pageChannelCount');
  if (count) count.textContent = String(CHANNELS.length);
}

async function checkSession() {
  try {
    const response = await fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' });
    if (response.status === 401) return false;
    const state = await parseResponse(response);
    if (!response.ok || !state.authenticated || !state.csrfToken) throw new Error(state.error || 'تعذر التحقق من الجلسة.');
    CSRF_TOKEN = state.csrfToken;
    CURRENT_USER = state.user;
    await loadData();
    openAdmin();
    return true;
  } catch (error) {
    showLoginError(error.message || 'تعذر الاتصال بخادم الإدارة.');
    return false;
  }
}

async function doLogout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': CSRF_TOKEN }, credentials: 'same-origin' });
  } finally {
    CSRF_TOKEN = '';
    CURRENT_USER = null;
    location.replace('/admin.html');
  }
}

function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach(button => button.classList.toggle('active', button.dataset.tab === name));
  ['settings', 'channels', 'ads', 'appearance'].forEach(tab => {
    document.getElementById(`tab-${tab}`)?.classList.toggle('hidden', tab !== name);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function val(id, fallback = '') {
  const element = document.getElementById(id);
  if (!element) return fallback;
  if (element.type === 'checkbox') return element.checked;
  return element.value;
}

function setVal(id, value) {
  const element = document.getElementById(id);
  if (!element) return;
  if (element.type === 'checkbox') element.checked = !!value;
  else element.value = value == null ? '' : String(value);
}

function categoryItems() {
  const custom = Array.isArray(CONFIG?.categories?.custom) ? CONFIG.categories.custom : [];
  return [...BASE_CATEGORIES, ...custom.map(item => ({ id: String(item.id), name: String(item.name), icon: item.icon || '✦', color: /^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : '#e7b65a' }))];
}

function orderedCategoryItems() {
  const items = categoryItems();
  const byId = new Map(items.map(item => [item.id, item]));
  const saved = Array.isArray(CONFIG?.categories?.order) ? CONFIG.categories.order.map(String) : [];
  const ids = [...new Set([...saved, ...items.map(item => item.id)])].filter(id => byId.has(id));
  return ids.map(id => byId.get(id));
}

function fillCategorySelect(id, selectedValue) {
  const select = document.getElementById(id);
  if (!select) return;
  const options = [{ id: 'all', name: 'الكل' }, ...orderedCategoryItems()];
  select.replaceChildren(...options.map(item => {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.name;
    return option;
  }));
  select.value = options.some(item => item.id === selectedValue) ? selectedValue : 'all';
}

function renderCategorySettings() {
  const hidden = new Set(CONFIG?.categories?.hidden || []);
  fillCategorySelect('selectedCategoryMove', val('selectedCategoryMove', 'sport'));
  renderCategoryOrder();
  const list = document.getElementById('categoryVisibilityList');
  if (list) {
    const items = [{ id: 'all', name: 'الكل' }, ...orderedCategoryItems()];
    list.replaceChildren(...items.map(item => {
      const label = document.createElement('label');
      label.className = 'category-visibility-item';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.category = item.id;
      checkbox.checked = !hidden.has(item.id);
      checkbox.addEventListener('change', () => {
        if (!checkbox.checked) {
          const visible = [...list.querySelectorAll('input[data-category]:checked')]
            .map(input => input.dataset.category).filter(id => id !== item.id);
          if (!visible.length) {
            checkbox.checked = true;
            showToast('يجب إبقاء فئة واحدة ظاهرة على الأقل.');
            return;
          }
          const fallback = visible[0];
          if (val('cfgDefaultCat') === item.id) setVal('cfgDefaultCat', fallback);
          if (val('cfgTvDefaultCat') === item.id) setVal('cfgTvDefaultCat', fallback);
        }
      });
      const text = document.createElement('span');
      text.textContent = `${item.icon || '✦'} ${item.name}`;
      label.append(checkbox, text);
      return label;
    }));
  }
  const customList = document.getElementById('customCategoryList');
  if (!customList) return;
  const custom = Array.isArray(CONFIG?.categories?.custom) ? CONFIG.categories.custom : [];
  customList.innerHTML = custom.map(item => {
    const count = CHANNELS.filter(channel => channel.category === item.id).length;
    return `<div class="custom-category-row"><span><b style="color:${/^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : '#e7b65a'}">${escapeHtml(item.icon || '✦')}</b> ${escapeHtml(item.name)} <small>${count} قناة</small></span><span><button type="button" class="btn btn-ghost" data-edit-category="${escapeHtml(item.id)}">تعديل</button><button type="button" class="btn btn-ghost" data-remove-category="${escapeHtml(item.id)}" ${count ? 'disabled title="انقل القنوات إلى فئة أخرى أولًا"' : ''}>حذف</button></span></div>`;
  }).join('') || '<p class="hint">لا توجد فئات مخصصة.</p>';
  customList.querySelectorAll('[data-remove-category]').forEach(button => button.addEventListener('click', () => removeCustomCategory(button.dataset.removeCategory)));
  customList.querySelectorAll('[data-edit-category]').forEach(button => button.addEventListener('click', () => editCustomCategory(button.dataset.editCategory)));
}

function renderCategoryOrder() {
  const list = document.getElementById('categoryOrderList');
  if (!list) return;
  list.replaceChildren();
  const items = [{ id: 'all', name: 'الكل', pinned: true }, ...orderedCategoryItems()];
  const syncOrder = () => {
    CONFIG.categories = { ...(CONFIG.categories || {}), order: [...list.querySelectorAll('.category-order-item')].map(row => row.dataset.category).filter(id => id !== 'all') };
  };
  const updateMoveButtons = () => list.querySelectorAll('.category-move-button').forEach(button => {
    const row = button.closest('.category-order-item');
    const neighbor = button.dataset.direction === 'up' ? row.previousElementSibling : row.nextElementSibling;
    button.disabled = !neighbor || neighbor.dataset.category === 'all';
  });
  items.forEach(item => {
    const row = document.createElement('div');
    row.className = 'category-order-item' + (item.pinned ? ' is-pinned' : '');
    row.dataset.category = item.id;
    const handle = document.createElement('button');
    handle.type = 'button'; handle.className = 'category-drag-handle';
    handle.textContent = item.pinned ? '◆' : '⠿';
    handle.disabled = !!item.pinned;
    handle.setAttribute('aria-label', item.pinned ? 'الكل مثبت في أول القائمة' : `اسحب لترتيب ${item.name}`);
    row.append(handle);
    const label = document.createElement('span'); label.className = 'category-order-name'; label.textContent = item.name; row.append(label);
    if (!item.pinned) {
      const up = document.createElement('button'); up.type = 'button'; up.className = 'category-move-button'; up.dataset.direction = 'up'; up.textContent = '↑'; up.setAttribute('aria-label', `رفع ${item.name}`);
      const down = document.createElement('button'); down.type = 'button'; down.className = 'category-move-button'; down.dataset.direction = 'down'; down.textContent = '↓'; down.setAttribute('aria-label', `خفض ${item.name}`);
      [up, down].forEach(button => button.addEventListener('click', () => {
        const neighbor = button.dataset.direction === 'up' ? row.previousElementSibling : row.nextElementSibling;
        if (!neighbor || neighbor.dataset.category === 'all') return;
        list.insertBefore(row, button.dataset.direction === 'up' ? neighbor : neighbor.nextSibling);
        syncOrder(); updateMoveButtons();
      }));
      row.append(up, down);
      let activePointer = null;
      handle.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault(); activePointer = event.pointerId; row.classList.add('is-dragging'); row.setPointerCapture(event.pointerId);
      });
      row.addEventListener('pointermove', event => {
        if (activePointer !== event.pointerId) return;
        const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.category-order-item');
        if (!target || target.parentElement !== list || target === row || target.dataset.category === 'all') return;
        const after = event.clientY > target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
        list.insertBefore(row, after ? target.nextSibling : target);
      });
      const finishDrag = event => {
        if (activePointer !== event.pointerId) return;
        activePointer = null; row.classList.remove('is-dragging'); syncOrder(); updateMoveButtons();
      };
      row.addEventListener('pointerup', finishDrag);
      row.addEventListener('pointercancel', finishDrag);
    }
    list.append(row);
  });
  syncOrder(); updateMoveButtons();
}

function fillForms() {
  if (!CONFIG) return;
  const brand = CONFIG.brand || {};
  setVal('cfgPageTitle', brand.pageTitle || 'استراحة العز نت');
  setVal('cfgLogoUrl', brand.logoUrl || 'assets/logo.png');
  const logoPreview = document.getElementById('logoPreview');
  if (logoPreview) {
    const url = safeAdminImage(brand.logoUrl || '');
    logoPreview.hidden = !url;
    if (url) logoPreview.src = url;
    else logoPreview.removeAttribute('src');
  }
  document.querySelectorAll('input[name="template"]').forEach(radio => { radio.checked = radio.value === (CONFIG.template || 'cinema_neon'); });

  NOTICE_ITEMS = Array.isArray(CONFIG.notices) ? CONFIG.notices.map(String) : [];
  NOTICE_EDIT_INDEX = null;
  setVal('noticeNewText', '');
  renderNotices();

  const ticker = CONFIG.ticker || {};
  setVal('cfgTickerEnabled', ticker.enabled !== false);
  setVal('cfgTickerTag', ticker.tag || 'إعلان هام');
  setVal('cfgTickerText', ticker.text || '');
  setVal('cfgTickerDuration', ticker.durationSeconds ?? 45);
  setVal('cfgTickerInterval', ticker.intervalMinutes ?? 2);
  const tickerColor = /^#[0-9a-f]{6}$/i.test(ticker.backgroundColor || '') ? ticker.backgroundColor : '#0f172a';
  setVal('cfgTickerColor', tickerColor);
  setVal('cfgTickerPreset', TICKER_COLORS.includes(tickerColor) ? tickerColor : 'custom');

  const videoAd = CONFIG.videoAd || {};
  setVal('cfgAdEnabled', !!videoAd.enabled);
  setVal('cfgAdUrl', videoAd.url || '');
  setVal('cfgAdInterval', videoAd.intervalMinutes ?? 15);
  const slider = CONFIG.slider || {};
  setVal('cfgSliderEnabled', slider.enabled !== false);
  setVal('cfgSliderInterval', slider.intervalMs ?? 4500);
  setVal('cfgSliderSlides', (slider.slides || []).map(slide => slide.image || slide.text || '').join('\n'));
  setVal('cfgSliderLinks', (slider.slides || []).map(slide => slide.link || '').join('\n'));

  const contacts = CONFIG.contacts || {};
  setVal('cfgWhatsapp', contacts.whatsapp || '');
  setVal('cfgTelegram', contacts.telegram || '');
  setVal('cfgPhone', contacts.phone || '');
  setVal('cfgSchedule', CONFIG.scheduleUrl || '');
  setVal('cfgArix', CONFIG.arixPlayerUrl || '');
  setVal('cfgSmartTvAppUrl', CONFIG.smartTvApps?.appUrl || '');
  setVal('cfgSmartTvPlayerUrl', CONFIG.smartTvApps?.playerUrl || '');
  setVal('cfgSmartTvAppEnabled', CONFIG.smartTvApps?.appEnabled !== false);
  setVal('cfgSmartTvPlayerEnabled', CONFIG.smartTvApps?.playerEnabled !== false);
  setVal('cfgPin', CONFIG.smartTvPin || '');
  setVal('cfgFooterRights', CONFIG.footerRights || '');
  setVal('cfgNetworkBadge', CONFIG.networkBadge || '');
  setVal('cfgPosterSub', CONFIG.posterSubtitle || '');

  const categories = CONFIG.categories || {};
  fillCategorySelect('cfgDefaultCat', categories.default || 'all');
  fillCategorySelect('cfgTvDefaultCat', categories.tvDefault || categories.default || 'all');
  fillCategorySelect('chCategory', 'sport');
  setVal('cfgCategoryDisplay', categories.display || 'grid');
  renderCategorySettings();

  const prayer = CONFIG.prayer || {};
  setVal('cfgPrayerEnabled', prayer.enabled !== false);
  setVal('cfgPrayerCountry', prayer.country || 'Yemen');
  setVal('cfgPrayerCity', prayer.city || 'Taiz');
  setVal('cfgPrayerMethod', String(prayer.method ?? 4));
  setVal('cfgPrayerSchool', String(prayer.school ?? 0));

  const appearance = CONFIG.appearance || {};
  document.querySelectorAll('input[name="themeColor"]').forEach(radio => { radio.checked = radio.value === (appearance.themeColor || 'gold'); });
  document.querySelectorAll('input[name="proTheme"]').forEach(radio => { radio.checked = radio.value === (appearance.proTheme || 'none'); });
}

function checkedRadio(name, fallback) {
  return document.querySelector(`input[name="${name}"]:checked`)?.value || fallback;
}

function collectConfig() {
  const config = structuredClone(CONFIG || {});
  const template = document.querySelector('input[name="template"]:checked');
  const links = String(val('cfgSliderLinks', '')).split('\n');
  const slides = String(val('cfgSliderSlides', '')).split('\n')
    .map((line, index) => ({ line: line.trim(), link: links[index]?.trim() || '' }))
    .filter(item => item.line)
    .map(({ line, link }) => (/^https?:\/\//i.test(line) || /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(line)
      ? { type: 'image', image: line, text: '', link }
      : { type: 'text', text: line, link }));
  const categories = CONFIG?.categories || {};
  const hidden = [...(document.querySelectorAll('#categoryVisibilityList input[data-category]'))]
    .filter(input => !input.checked).map(input => input.dataset.category);
  const order = [...document.querySelectorAll('#categoryOrderList .category-order-item')]
    .map(row => row.dataset.category).filter(id => id !== 'all');

  config.brand = { ...(config.brand || {}), pageTitle: String(val('cfgPageTitle', '')).trim() || 'استراحة العز نت', logoUrl: String(val('cfgLogoUrl', '')).trim() || 'assets/logo.png' };
  config.template = template?.value || 'cinema_neon';
  config.footerRights = String(val('cfgFooterRights', '')).trim();
  config.networkBadge = String(val('cfgNetworkBadge', '')).trim();
  config.posterSubtitle = String(val('cfgPosterSub', '')).trim();
  config.notices = NOTICE_ITEMS.map(item => item.trim()).filter(Boolean);
  config.ticker = { ...(config.ticker || {}), enabled: !!val('cfgTickerEnabled', true), tag: String(val('cfgTickerTag', 'إعلان هام')).trim(), text: String(val('cfgTickerText', '')).trim(), durationSeconds: Number(val('cfgTickerDuration', 45)), intervalMinutes: Number(val('cfgTickerInterval', 2)), backgroundColor: String(val('cfgTickerColor', '#0f172a')) };
  config.videoAd = { ...(config.videoAd || {}), enabled: !!val('cfgAdEnabled', false), url: String(val('cfgAdUrl', '')).trim(), intervalMinutes: Number(val('cfgAdInterval', 15)) };
  config.slider = { ...(config.slider || {}), enabled: !!val('cfgSliderEnabled', true), intervalMs: Number(val('cfgSliderInterval', 4500)), slides };
  config.prayer = { ...(config.prayer || {}), enabled: !!val('cfgPrayerEnabled', true), country: val('cfgPrayerCountry', 'Yemen'), city: String(val('cfgPrayerCity', 'Taiz')).trim() || 'Taiz', method: Number(val('cfgPrayerMethod', 4)), school: Number(val('cfgPrayerSchool', 0)) };
  config.categories = { ...categories, default: val('cfgDefaultCat', 'all'), tvDefault: val('cfgTvDefaultCat', 'all'), display: val('cfgCategoryDisplay', 'grid'), custom: Array.isArray(categories.custom) ? categories.custom : [], hidden, order };
  config.contacts = { ...(config.contacts || {}), whatsapp: String(val('cfgWhatsapp', '')).trim(), telegram: String(val('cfgTelegram', '')).trim(), phone: String(val('cfgPhone', '')).trim() };
  config.scheduleUrl = String(val('cfgSchedule', '')).trim();
  config.arixPlayerUrl = String(val('cfgArix', '')).trim();
  config.smartTvApps = { ...(config.smartTvApps || {}), appUrl: String(val('cfgSmartTvAppUrl', '')).trim(), playerUrl: String(val('cfgSmartTvPlayerUrl', '')).trim(), appEnabled: !!val('cfgSmartTvAppEnabled', true), playerEnabled: !!val('cfgSmartTvPlayerEnabled', true) };
  config.appearance = { ...(config.appearance || {}), themeColor: checkedRadio('themeColor', 'gold'), proTheme: checkedRadio('proTheme', 'none') };
  config.smartTvPin = String(val('cfgPin', '')).trim();
  delete config.adminPassword;
  return config;
}

function safeAdminImage(value) {
  const text = String(value || '').trim();
  if (/^https:\/\//i.test(text)) {
    try { const url = new URL(text); return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url.href : ''; } catch { return ''; }
  }
  if (/^\/manus-storage\/ezznet\/(?:logo|channel|banner)\/[a-f0-9]{32}\.(?:png|jpg|webp|gif)$/.test(text)) return text;
  if (/^assets\/[A-Za-z0-9._/-]+$/.test(text) && !text.split('/').includes('..')) return text;
  return '';
}

function renderNotices() {
  const list = document.getElementById('noticeItems');
  if (!list) return;
  if (!NOTICE_ITEMS.length) {
    list.innerHTML = '<p class="hint">لا توجد تنويهات بعد.</p>';
    return;
  }
  list.innerHTML = NOTICE_ITEMS.map((notice, index) => `<div class="notice-row"><span class="notice-index">${index + 1}</span><p>${escapeHtml(notice)}</p><div class="notice-row-actions"><button type="button" data-edit-notice="${index}" aria-label="تعديل التنويه">تعديل</button><button type="button" class="delete" data-delete-notice="${index}" aria-label="حذف التنويه">حذف</button></div></div>`).join('');
  list.querySelectorAll('[data-edit-notice]').forEach(button => button.addEventListener('click', () => editNotice(Number(button.dataset.editNotice))));
  list.querySelectorAll('[data-delete-notice]').forEach(button => button.addEventListener('click', () => deleteNotice(Number(button.dataset.deleteNotice))));
}

function addNotice() {
  const value = String(val('noticeNewText', '')).trim();
  if (!value) return showToast('اكتب نص التنويه أولًا.');
  if (value.length > 500) return showToast('الحد الأقصى للتنويه 500 حرف.');
  if (NOTICE_EDIT_INDEX == null) {
    if (NOTICE_ITEMS.length >= 20) return showToast('وصلت إلى الحد الأقصى: 20 تنويهًا.');
    NOTICE_ITEMS.push(value);
  } else {
    NOTICE_ITEMS[NOTICE_EDIT_INDEX] = value;
  }
  NOTICE_EDIT_INDEX = null;
  setVal('noticeNewText', '');
  setVal('noticeAddButton', 'إضافة');
  document.getElementById('noticeAddButton').textContent = 'إضافة';
  document.getElementById('noticeCancelEdit')?.classList.add('hidden');
  renderNotices();
  showToast('تم تحديث قائمة التنويهات في النموذج؛ احفظ لاعتمادها.');
}

function editNotice(index) {
  if (!Number.isInteger(index) || !NOTICE_ITEMS[index]) return;
  NOTICE_EDIT_INDEX = index;
  setVal('noticeNewText', NOTICE_ITEMS[index]);
  document.getElementById('noticeAddButton').textContent = 'حفظ التعديل';
  document.getElementById('noticeCancelEdit')?.classList.remove('hidden');
  document.getElementById('noticeNewText')?.focus();
}

function cancelNoticeEdit() {
  NOTICE_EDIT_INDEX = null;
  setVal('noticeNewText', '');
  document.getElementById('noticeAddButton').textContent = 'إضافة';
  document.getElementById('noticeCancelEdit')?.classList.add('hidden');
}

function deleteNotice(index) {
  if (!Number.isInteger(index) || !NOTICE_ITEMS[index]) return;
  NOTICE_ITEMS.splice(index, 1);
  if (NOTICE_EDIT_INDEX === index) cancelNoticeEdit();
  renderNotices();
  showToast('حُذف التنويه من النموذج؛ احفظ لاعتماد الحذف.');
}

function addCustomCategory() {
  const name = String(val('newCategoryName', '')).trim();
  if (!name) return showToast('أدخل اسم الفئة أولًا.');
  const current = Array.isArray(CONFIG.categories?.custom) ? CONFIG.categories.custom : [];
  if (current.length >= 20) return showToast('وصلت إلى الحد الأقصى للفئات المخصصة.');
  if (categoryItems().some(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return showToast('اسم الفئة مستخدم بالفعل.');
  const id = `custom_${randomHex(8)}`;
  const icon = String(val('newCategoryIcon', '✦')).trim().slice(0, 8) || '✦';
  const color = /^#[0-9a-f]{6}$/i.test(val('newCategoryColor', '#e7b65a')) ? val('newCategoryColor', '#e7b65a') : '#e7b65a';
  CONFIG.categories = { ...(CONFIG.categories || {}), order: [...(CONFIG.categories?.order || []), id], custom: [...current, { id, name, icon, color }] };
  setVal('newCategoryName', '');
  setVal('newCategoryIcon', '✦');
  fillCategorySelect('cfgDefaultCat', CONFIG.categories.default || 'all');
  fillCategorySelect('cfgTvDefaultCat', CONFIG.categories.tvDefault || CONFIG.categories.default || 'all');
  fillCategorySelect('chCategory', val('chCategory', 'sport'));
  renderCategorySettings();
  showToast('أُضيفت الفئة إلى النموذج؛ احفظ لإظهارها.');
}

function editCustomCategory(id) {
  const item = (CONFIG.categories?.custom || []).find(category => category.id === id);
  if (!item) return;
  const name = prompt('اسم الفئة:', item.name);
  if (name == null) return;
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 48) return showToast('اسم الفئة مطلوب وبحد أقصى 48 حرفًا.');
  if (categoryItems().some(category => category.id !== id && category.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase())) return showToast('اسم الفئة مستخدم بالفعل.');
  const icon = prompt('أيقونة الفئة:', item.icon || '✦');
  if (icon == null) return;
  const color = prompt('لون الفئة بصيغة #RRGGBB:', item.color || '#e7b65a');
  if (color == null) return;
  if (!/^#[0-9a-f]{6}$/i.test(color.trim())) return showToast('لون الفئة غير صالح.');
  item.name = cleanName; item.icon = icon.trim().slice(0, 8) || '✦'; item.color = color.trim();
  fillCategorySelect('cfgDefaultCat', CONFIG.categories.default || 'all');
  fillCategorySelect('cfgTvDefaultCat', CONFIG.categories.tvDefault || CONFIG.categories.default || 'all');
  renderCategorySettings();
  showToast('تم تحديث الفئة في النموذج؛ احفظ لاعتمادها.');
}

function removeCustomCategory(id) {
  const inUse = CHANNELS.some(channel => channel.category === id);
  if (inUse) return showToast('انقل قنوات هذه الفئة إلى فئة أخرى أولًا.');
  const custom = (CONFIG.categories?.custom || []).filter(item => item.id !== id);
  CONFIG.categories.custom = custom;
  CONFIG.categories.hidden = (CONFIG.categories.hidden || []).filter(item => item !== id);
  if (CONFIG.categories.default === id) CONFIG.categories.default = 'all';
  if (CONFIG.categories.tvDefault === id) CONFIG.categories.tvDefault = 'all';
  fillCategorySelect('cfgDefaultCat', CONFIG.categories.default);
  fillCategorySelect('cfgTvDefaultCat', CONFIG.categories.tvDefault);
  fillCategorySelect('chCategory', val('chCategory', 'sport'));
  renderCategorySettings();
  showToast('حُذفت الفئة من النموذج؛ احفظ لاعتمادها.');
}

function applyTickerPreset() {
  const preset = String(val('cfgTickerPreset', 'custom'));
  if (preset !== 'custom') setVal('cfgTickerColor', preset);
}

function renderChannelList() {
  ensureCategoryOrders();
  const query = String(document.getElementById('chSearch')?.value || '').toLocaleLowerCase().trim();
  const list = document.getElementById('channelsList');
  const count = document.getElementById('chCount');
  if (count) count.textContent = `${CHANNELS.length} (${CHANNELS.filter(channel => channel.visible === false).length} مخفية)`;
  if (!list) return;
  const filtered = CHANNELS.filter(channel => !query || String(channel.name || '').toLocaleLowerCase().includes(query));
  list.innerHTML = filtered.map((channel, index) => {
    const id = String(channel.id);
    const hidden = channel.visible === false;
    const peers = CHANNELS.filter(item => item.category === channel.category).sort((a,b)=>channelCategoryOrder(a)-channelCategoryOrder(b)||Number(a.sourceOrder)-Number(b.sourceOrder));
    const peerIndex = peers.findIndex(item => String(item.id) === id);
    const logo = safeAdminImage(channel.logoUrl) || 'assets/logo.png';
    const badge = !channel.streamUrl && channel.externalUrl ? '<span class="badge-ext">خارجي</span>' : '';
    return `<div class="ch-row ${hidden ? 'is-hidden-channel' : ''}" data-id="${escapeHtml(id)}">
      <label class="channel-row-select"><input type="checkbox" data-select-channel="${escapeHtml(id)}" ${SELECTED_CHANNEL_IDS.has(id) ? 'checked' : ''} aria-label="تحديد ${escapeHtml(channel.name)}"></label>
      <img src="${escapeHtml(logo)}" alt="" onerror="this.onerror=null;this.src='assets/logo.png'">
      <div class="info"><strong>${escapeHtml(channel.name || '')} ${badge} ${hidden ? '<span class="badge-hidden">مخفية</span>' : ''}</strong><small>${escapeHtml(categoryItems().find(item => item.id === channel.category)?.name || channel.category || '')} · ترتيب ${Number(channel.sourceOrder) || 0}</small></div>
      <div class="acts"><button type="button" data-action="up" aria-label="رفع ترتيب القناة" ${peerIndex <= 0 ? 'disabled' : ''}>↑</button><button type="button" data-action="down" aria-label="خفض ترتيب القناة" ${peerIndex < 0 || peerIndex === peers.length - 1 ? 'disabled' : ''}>↓</button><button type="button" data-action="visibility">${hidden ? 'إظهار' : 'إخفاء'}</button><button type="button" data-action="edit">تعديل</button><button type="button" class="del" data-action="delete">حذف</button></div>
    </div>`;
  }).join('') || '<p class="hint">لا توجد قنوات مطابقة.</p>';
  list.querySelectorAll('[data-select-channel]').forEach(input => input.addEventListener('change', () => {
    if (input.checked) SELECTED_CHANNEL_IDS.add(input.dataset.selectChannel);
    else SELECTED_CHANNEL_IDS.delete(input.dataset.selectChannel);
  }));
  list.querySelectorAll('.ch-row').forEach(row => {
    const id = row.dataset.id;
    row.querySelector('[data-action="edit"]')?.addEventListener('click', () => editChannel(id));
    row.querySelector('[data-action="delete"]')?.addEventListener('click', () => deleteChannel(id));
    row.querySelector('[data-action="visibility"]')?.addEventListener('click', () => toggleChannelVisibility(id));
    row.querySelector('[data-action="up"]')?.addEventListener('click', () => moveChannelWithinCategory(id, -1));
    row.querySelector('[data-action="down"]')?.addEventListener('click', () => moveChannelWithinCategory(id, 1));
  });
  const selectAll = document.getElementById('selectAllChannels');
  if (selectAll) selectAll.checked = filtered.length > 0 && filtered.every(channel => SELECTED_CHANNEL_IDS.has(String(channel.id)));
  renderOverview();
}

function channelCategoryOrder(channel) {
  const value = Number(channel.categoryOrder);
  return Number.isSafeInteger(value) && value >= 0 ? value : (Number(channel.sourceOrder) || 0);
}
function ensureCategoryOrders() {
  const counts = new Map();
  [...CHANNELS].sort((a,b)=>(Number(a.sourceOrder)||0)-(Number(b.sourceOrder)||0)).forEach(channel => { const key=channel.category||'monoat'; if (!Number.isSafeInteger(Number(channel.categoryOrder)) || Number(channel.categoryOrder)<0) channel.categoryOrder=counts.get(key)||0; counts.set(key,Math.max(counts.get(key)||0,channelCategoryOrder(channel)+1)); });
}
function moveSelectedChannelsToCategory() {
  if (!SELECTED_CHANNEL_IDS.size) return showToast('حدد قناة أو أكثر أولًا.');
  const category=val('selectedCategoryMove','sport');
  if (!categoryItems().some(item=>item.id===category)) return showToast('الفئة المختارة غير صالحة.');
  const moving=CHANNELS.filter(channel=>SELECTED_CHANNEL_IDS.has(String(channel.id)));
  let next=CHANNELS.filter(channel=>channel.category===category&&!SELECTED_CHANNEL_IDS.has(String(channel.id))).reduce((max,channel)=>Math.max(max,channelCategoryOrder(channel)+1),0);
  moving.sort((a,b)=>(Number(a.sourceOrder)||0)-(Number(b.sourceOrder)||0)).forEach(channel=>{channel.category=category;channel.categoryOrder=next++;});
  SELECTED_CHANNEL_IDS.clear(); renderChannelList(); renderCategorySettings();
  showToast(`نُقلت ${moving.length} قناة إلى «${categoryItems().find(item=>item.id===category).name}»؛ احفظ لاعتمادها.`);
}
function toggleAllChannelsSelected(checked) {
  const query = String(document.getElementById('chSearch')?.value || '').toLocaleLowerCase().trim();
  CHANNELS.filter(channel => !query || String(channel.name || '').toLocaleLowerCase().includes(query)).forEach(channel => {
    const id = String(channel.id);
    if (checked) SELECTED_CHANNEL_IDS.add(id);
    else SELECTED_CHANNEL_IDS.delete(id);
  });
  renderChannelList();
}

function setSelectedChannelsVisible(visible) {
  if (!SELECTED_CHANNEL_IDS.size) return showToast('حدد قناة أو أكثر أولًا.');
  let changed = 0;
  CHANNELS.forEach(channel => {
    if (SELECTED_CHANNEL_IDS.has(String(channel.id)) && (channel.visible !== false) !== visible) {
      channel.visible = visible;
      changed++;
    }
  });
  SELECTED_CHANNEL_IDS.clear();
  renderChannelList();
  const count = document.getElementById('pageChannelCount');
  if (count) count.textContent = String(CHANNELS.length);
  showToast(changed ? `تم تحديث ظهور ${changed} قناة في النموذج؛ احفظ لاعتمادها.` : 'حالة القنوات المحددة مطابقة للاختيار.');
}

function toggleChannelVisibility(id) {
  const channel = CHANNELS.find(item => String(item.id) === String(id));
  if (!channel) return;
  channel.visible = channel.visible === false;
  renderChannelList();
}

function moveChannelWithinCategory(id, direction) {
  const channel = CHANNELS.find(item => String(item.id) === String(id));
  if (!channel) return;
  const sameCategory = CHANNELS.filter(item => item.category === channel.category).sort((a,b)=>channelCategoryOrder(a)-channelCategoryOrder(b)||Number(a.sourceOrder)-Number(b.sourceOrder));
  const index = sameCategory.findIndex(item => String(item.id) === String(id));
  const neighbor = sameCategory[index + direction];
  if (!neighbor) return;
  const currentOrder = channel.categoryOrder;
  channel.categoryOrder = neighbor.categoryOrder;
  neighbor.categoryOrder = currentOrder;
  renderChannelList();
}

function restoreDefaultOrder() {
  if (!confirm('استعادة ترتيب القنوات المحفوظ كأساس؟ لن يُحفظ التغيير حتى تضغط حفظ.')) return;
  CHANNELS.forEach(channel => { channel.sourceOrder = Number(channel.defaultSourceOrder ?? channel.sourceOrder) || 0; });
  CHANNELS.sort((a, b) => Number(a.sourceOrder) - Number(b.sourceOrder));
  renderChannelList();
  showToast('استُعيد الترتيب الأساسي في النموذج؛ احفظ لاعتماده.');
}

function updateCategoryOrderInput() {
  const category = val('chCategory', 'sport');
  const id = String(val('chEditId', ''));
  const peers = CHANNELS.filter(item => item.category === category && String(item.id) !== id).map(channelCategoryOrder);
  setVal('chCategoryOrder', Math.max(-1, ...peers) + 2);
}

function openChannelModal(channel) {
  fillCategorySelect('chCategory', channel?.category || 'sport');
  document.getElementById('channelModal')?.classList.add('open');
  document.getElementById('chModalTitle').textContent = channel ? 'تعديل قناة' : 'إضافة قناة';
  setVal('chEditId', channel ? channel.id : '');
  setVal('chName', channel ? channel.name : '');
  setVal('chCategory', channel ? (channel.category || 'monoat') : 'sport');
  setVal('chOrder', channel ? (channel.sourceOrder ?? 0) : Math.max(0, ...CHANNELS.map(item => Number(item.sourceOrder) || 0)) + 10);
  const catOrders=CHANNELS.filter(item=>item.category===(channel?.category||'sport')).map(channelCategoryOrder);
  setVal('chCategoryOrder',channel?channelCategoryOrder(channel)+1:Math.max(0,...catOrders)+1);
  setVal('chLogo', channel ? (channel.logoUrl || '') : '');
  setVal('chStream', channel ? (channel.streamUrl || '') : '');
  setVal('chExternal', channel ? (channel.externalUrl || '') : '');
  setVal('chBadge', channel ? (channel.badge || '') : '');
  setVal('chVisible', channel ? channel.visible !== false : true);
  setVal('chLogoFile', '');
}

function closeChannelModal() { document.getElementById('channelModal')?.classList.remove('open'); }
function editChannel(id) { const channel = CHANNELS.find(item => String(item.id) === String(id)); if (channel) openChannelModal(channel); }

function deleteChannel(id) {
  const channel = CHANNELS.find(item => String(item.id) === String(id));
  if (!channel || !confirm(`حذف «${channel.name}» من القائمة الحالية؟ لن يعتمد الحذف حتى تضغط حفظ.`)) return;
  CHANNELS = CHANNELS.filter(item => String(item.id) !== String(id));
  SELECTED_CHANNEL_IDS.delete(String(id));
  renderChannelList();
  renderCategorySettings();
  showToast('حُذفت من النموذج؛ اضغط حفظ لاعتماد الحذف.');
}

function saveChannelModal() {
  const id = String(val('chEditId', ''));
  const name = String(val('chName', '')).trim();
  if (!name) return alert('أدخل اسم القناة.');
  const previous = id ? CHANNELS.find(channel => String(channel.id) === id) : null;
  const order = Number(val('chOrder', 0));
  if (!Number.isSafeInteger(order)) return alert('أدخل ترتيبًا صحيحًا للقناة.');
  const categoryOrder=Number(val('chCategoryOrder',1));
  if(!Number.isSafeInteger(categoryOrder)||categoryOrder<1)return alert('أدخل ترتيبًا صحيحًا داخل الفئة.');
  const selectedCategory=val('chCategory','sport');
  const channel = {
    ...(previous || {}),
    id: id || `gen_${randomHex(12)}_${Date.now().toString(36)}`,
    name,
    category: selectedCategory,
    streamUrl: String(val('chStream', '')).trim(),
    externalUrl: String(val('chExternal', '')).trim(),
    badge: String(val('chBadge', '')).trim(),
    logoUrl: String(val('chLogo', '')).trim(),
    sourceOrder: order,
    categoryOrder: categoryOrder - 1,
    defaultSourceOrder: Number(previous?.defaultSourceOrder ?? order),
    visible: !!val('chVisible', true)
  };
  const peers = CHANNELS.filter(item => item.category === selectedCategory && String(item.id) !== String(channel.id))
    .sort((a, b) => channelCategoryOrder(a) - channelCategoryOrder(b) || Number(a.sourceOrder) - Number(b.sourceOrder));
  const insertAt = Math.max(0, Math.min(peers.length, categoryOrder - 1));
  peers.splice(insertAt, 0, channel);
  peers.forEach((item, index) => { item.categoryOrder = index; });
  const index = CHANNELS.findIndex(item => String(item.id) === String(channel.id));
  if (index >= 0) CHANNELS[index] = channel;
  else CHANNELS.push(channel);
  closeChannelModal();
  renderChannelList();
  renderCategorySettings();
  showToast('تم تحديث القائمة الحالية؛ احفظ لاعتماد التغيير.');
}

function renderOverview() {
  const overview = OVERVIEW || {};
  const visits = document.getElementById('overviewVisits');
  const channels = document.getElementById('overviewChannels');
  const hidden = document.getElementById('overviewHiddenChannels');
  if (visits) visits.textContent = Number(overview.totalVisits || 0).toLocaleString('ar');
  if (channels) channels.textContent = CHANNELS.filter(channel => channel.visible !== false).length.toLocaleString('ar');
  if (hidden) hidden.textContent = CHANNELS.filter(channel => channel.visible === false).length.toLocaleString('ar');

  const shareUrl = new URL('/', location.href).href;
  const shareAnchor = document.getElementById('shareSiteUrl');
  if (shareAnchor) { shareAnchor.href = shareUrl; shareAnchor.textContent = shareUrl; }
  const activity = document.getElementById('activityList');
  if (!activity) return;
  const items = Array.isArray(overview.recentActivity) ? overview.recentActivity : [];
  if (!items.length) { activity.innerHTML = '<p class="hint">لا توجد تغييرات مسجلة بعد.</p>'; return; }
  const labels = { added: 'أُضيفت قناة', updated: 'عُدّلت قناة', removed: 'حُذفت قناة', hidden: 'أُخفيت قناة', shown: 'أُظهرت قناة' };
  activity.innerHTML = items.map(item => {
    const date = new Date(item.createdAt);
    const time = Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ar', { dateStyle: 'short', timeStyle: 'short' });
    return `<div class="activity-row"><span class="activity-dot"></span><span><strong>${escapeHtml(labels[item.type] || 'تغيير قناة')}</strong> ${escapeHtml(item.channelName || '')}<small>${escapeHtml(item.category || '')} · ${escapeHtml(time)}</small></span></div>`;
  }).join('');
}

async function copyCurrentSiteLink() {
  const url = new URL('/', location.href).href;
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
    else {
      const input = document.createElement('textarea'); input.value = url; input.style.position = 'fixed'; input.style.opacity = '0'; document.body.appendChild(input); input.select(); document.execCommand('copy'); input.remove();
    }
    showToast('نُسخ رابط الصفحة الحالية.');
  } catch { showToast('تعذر النسخ تلقائيًا؛ يمكنك نسخ الرابط الظاهر.'); }
}

async function shareCurrentSite() {
  const url = new URL('/', location.href).href;
  if (navigator.share) {
    try { await navigator.share({ title: CONFIG?.brand?.pageTitle || 'استراحة العز نت', url }); return; }
    catch (error) { if (error?.name === 'AbortError') return; }
  }
  await copyCurrentSiteLink();
}

async function uploadImageFile(file, purpose) {
  if (!file) throw new Error('اختر صورة أولًا.');
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) throw new Error('الصيغ المدعومة PNG وJPG وWebP وGIF فقط.');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('الحد الأقصى لحجم الصورة 2 MiB.');
  const response = await fetch('/api/admin/uploads', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': file.type, 'X-CSRF-Token': CSRF_TOKEN, 'X-Asset-Purpose': purpose },
    body: file
  });
  const result = await parseResponse(response);
  if (!response.ok || !result.url) throw new Error(result.error || 'تعذر رفع الصورة.');
  return result.url;
}

async function uploadLogoFile(event) {
  const file = event.target.files?.[0];
  try {
    const url = await uploadImageFile(file, 'logo');
    setVal('cfgLogoUrl', url);
    const preview = document.getElementById('logoPreview');
    if (preview) { preview.src = url; preview.hidden = false; }
    showToast('رُفع الشعار؛ احفظ الإعدادات لعرضه للزوار.');
  } catch (error) { showToast(error.message); }
  finally { event.target.value = ''; }
}

async function uploadChannelLogo(event) {
  const file = event.target.files?.[0];
  try { setVal('chLogo', await uploadImageFile(file, 'channel')); showToast('رُفع الشعار؛ احفظ القناة ثم احفظ إعدادات الموقع.'); }
  catch (error) { showToast(error.message); }
  finally { event.target.value = ''; }
}

async function uploadBannerFile(event) {
  const file = event.target.files?.[0];
  try {
    const url = await uploadImageFile(file, 'banner');
    const slides = document.getElementById('cfgSliderSlides');
    slides.value = [slides.value.trimEnd(), url].filter(Boolean).join('\n');
    showToast('رُفعت الصورة وأُضيف مسارها إلى شرائح البنر؛ احفظ لاعتمادها.');
  } catch (error) { showToast(error.message); }
  finally { event.target.value = ''; }
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportAll() {
  const config = collectConfig();
  delete config.adminPassword;
  downloadJson('config.json', config);
  setTimeout(() => downloadJson('channels.json', CHANNELS), 350);
  showToast('تم تنزيل النسخ الاحتياطية؛ لم تتغير قاعدة البيانات.');
}

async function saveToDatabase() {
  if (CHANNELS.length === 0 && !confirm('قائمة القنوات فارغة. هل تريد حذف جميع القنوات من قاعدة البيانات؟')) return;
  const button = document.getElementById('saveDatabaseButton');
  if (button) button.disabled = true;
  try {
    CONFIG = collectConfig();
    const response = await fetch('/api/admin/site', {
      method: 'PUT', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': CSRF_TOKEN },
      body: JSON.stringify({ config: CONFIG, channels: CHANNELS })
    });
    const result = await parseResponse(response);
    if (response.status === 401) { location.replace('/admin.html'); return; }
    if (!response.ok || !result.ok) throw new Error(result.error || 'تعذر الحفظ.');
    localStorage.removeItem('istirahet_config_preview');
    localStorage.removeItem('istirahet_channels_preview');
    await loadData();
    openAdmin();
    showToast(`حُفظت التغييرات في قاعدة Manus (${result.channelCount} قناة).`);
  } catch (error) {
    showToast(error.message || 'تعذر حفظ التغييرات.');
  } finally {
    if (button) button.disabled = false;
  }
}

function applyLocalPreview() {
  try {
    const config = collectConfig();
    localStorage.setItem('istirahet_config_preview', JSON.stringify(config));
    localStorage.setItem('istirahet_channels_preview', JSON.stringify(CHANNELS));
    showToast('حُفظت معاينة محلية في هذا المتصفح فقط؛ لم تتغير قاعدة البيانات.');
  } catch { showToast('تعذر حفظ المعاينة المحلية.'); }
}

function importConfigFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!imported || typeof imported !== 'object' || Array.isArray(imported)) throw new Error('invalid');
      CONFIG = imported.config && typeof imported.config === 'object' ? imported.config : imported;
      if (Array.isArray(imported.channels)) CHANNELS = imported.channels;
      delete CONFIG.adminPassword;
      fillForms(); renderChannelList();
      showToast('استُوردت النسخة في النموذج؛ اضغط حفظ لاعتمادها.');
    } catch { showToast('ملف JSON غير صالح.'); }
  };
  reader.readAsText(file); event.target.value = '';
}

function normalizeChannelImportName(value) {
  return String(value ?? '').normalize('NFKC')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase();
}

function normalizeChannelImportUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.href;
  } catch { return raw.toLocaleLowerCase(); }
}

function channelImportIdentity(channel) {
  return {
    id: String(channel.id ?? '').trim(),
    name: normalizeChannelImportName(channel.name),
    urls: new Set([channel.streamUrl, channel.externalUrl].map(normalizeChannelImportUrl).filter(Boolean))
  };
}

function findChannelImportMatch(identities, incoming) {
  if (incoming.id) {
    const byId = identities.findIndex(identity => identity.id === incoming.id);
    if (byId >= 0) return byId;
  }
  if (incoming.urls.size) {
    const byUrl = identities.findIndex(identity => [...incoming.urls].some(url => identity.urls.has(url)));
    if (byUrl >= 0) return byUrl;
  }
  return incoming.name ? identities.findIndex(identity => identity.name === incoming.name) : -1;
}

function uniqueImportedChannelId(usedIds) {
  let id;
  do { id = `gen_${randomHex(12)}_${Date.now().toString(36)}`; } while (usedIds.has(id));
  return id;
}

function mergeImportedChannels(existingChannels, importedChannels) {
  if (!Array.isArray(existingChannels) || !Array.isArray(importedChannels) || importedChannels.length > 1000) throw new Error('invalid_channels');
  const validCategories = new Set(categoryItems().map(category => category.id));
  const merged = existingChannels.map(channel => ({ ...channel }));
  const identities = merged.map(channelImportIdentity);
  const usedIds = new Set(identities.map(identity => identity.id).filter(Boolean));
  let nextOrder = Math.min(1000000, Math.max(0, ...merged.map(channel => Number(channel.sourceOrder) || 0)) + 10);
  let added = 0;
  let replaced = 0;
  let highestImportedOrder = null;
  const importedIds = new Set();

  for (const rawChannel of importedChannels) {
    if (!rawChannel || typeof rawChannel !== 'object' || Array.isArray(rawChannel)) throw new Error('invalid_channel');
    const incoming = { ...rawChannel };
    incoming.name = String(incoming.name ?? '').trim();
    incoming.category = String(incoming.category || 'monoat').trim();
    incoming.id = String(incoming.id ?? '').trim();
    if (!incoming.name || incoming.name.length > 255) throw new Error('invalid_name');
    if (!validCategories.has(incoming.category)) throw new Error('invalid_category');
    if (incoming.id.length > 191) throw new Error('invalid_id');
    const importedOrder = Number(incoming.sourceOrder);
    const hasImportedOrder = Number.isSafeInteger(importedOrder) && Math.abs(importedOrder) <= 1000000;
    const defaultOrder = Number(incoming.defaultSourceOrder);
    const hasDefaultOrder = Number.isSafeInteger(defaultOrder) && Math.abs(defaultOrder) <= 1000000;
    if (hasImportedOrder) {
      highestImportedOrder = highestImportedOrder === null ? importedOrder : Math.max(highestImportedOrder, importedOrder);
      nextOrder = Math.min(1000000, Math.max(nextOrder, importedOrder + 10));
    }

    const incomingIdentity = channelImportIdentity(incoming);
    const matchIndex = findChannelImportMatch(identities, incomingIdentity);
    if (matchIndex >= 0) {
      const current = merged[matchIndex];
      merged[matchIndex] = {
        ...current,
        ...incoming,
        id: current.id,
        sourceOrder: hasImportedOrder ? importedOrder : current.sourceOrder,
        defaultSourceOrder: hasImportedOrder ? (hasDefaultOrder ? defaultOrder : importedOrder) : (current.defaultSourceOrder ?? current.sourceOrder)
      };
      identities[matchIndex] = channelImportIdentity(merged[matchIndex]);
      importedIds.add(String(current.id));
      replaced++;
      continue;
    }

    const id = incoming.id && !usedIds.has(incoming.id) ? incoming.id : uniqueImportedChannelId(usedIds);
    usedIds.add(id);
    const order = hasImportedOrder ? importedOrder : nextOrder;
    if (!hasImportedOrder) nextOrder = Math.min(1000000, nextOrder + 10);
    const channel = {
      ...incoming,
      id,
      sourceOrder: order,
      defaultSourceOrder: hasImportedOrder ? (hasDefaultOrder ? defaultOrder : order) : order
    };
    merged.push(channel);
    identities.push(channelImportIdentity(channel));
    importedIds.add(String(id));
    added++;
    if (merged.length > 1000) throw new Error('channel_limit');
  }

  if (highestImportedOrder !== null) {
    const untouched = merged
      .filter(channel => !importedIds.has(String(channel.id)))
      .sort((left, right) => (Number(left.sourceOrder) || 0) - (Number(right.sourceOrder) || 0) || String(left.id).localeCompare(String(right.id)));
    if (highestImportedOrder + untouched.length * 10 <= 1000000) {
      untouched.forEach((channel, index) => { channel.sourceOrder = highestImportedOrder + (index + 1) * 10; });
    }
  }

  return { channels: merged, added, replaced };
}

function importChannelsFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      const channels = Array.isArray(imported) ? imported : imported.channels;
      if (!Array.isArray(channels)) throw new Error('invalid');
      const result = mergeImportedChannels(CHANNELS, channels);
      CHANNELS = result.channels;
      SELECTED_CHANNEL_IDS.clear();
      renderChannelList(); renderCategorySettings();
      showToast(`دُمج الملف: أُضيفت ${result.added} واستُبدلت ${result.replaced} قناة مكررة؛ اضغط حفظ لاعتمادها.`);
    } catch (error) {
      const messages = {
        invalid_channels: 'ملف القنوات غير صالح.',
        invalid_channel: 'يحتوي الملف على سجل قناة غير صالح.',
        invalid_name: 'تأكد من وجود اسم لكل قناة وألا يتجاوز 255 حرفًا.',
        invalid_category: 'يحتوي الملف على فئة غير معروفة؛ أضفها من إعدادات الفئات أولًا.',
        invalid_id: 'معرّف إحدى القنوات أطول من المسموح.',
        channel_limit: 'تجاوزت القائمة الحد الأقصى البالغ 1000 قناة.'
      };
      showToast(`${messages[error.message] || 'ملف القنوات غير صالح.'} لم تتغير القائمة الحالية.`);
    }
  };
  reader.readAsText(file); event.target.value = '';
}

document.addEventListener('DOMContentLoaded', async () => {
  displayAuthError();
  showLoginScreen();
  document.getElementById('cfgTickerColor')?.addEventListener('input', () => setVal('cfgTickerPreset', 'custom'));
  document.getElementById('cfgLogoUrl')?.addEventListener('input', () => {
    const preview = document.getElementById('logoPreview');
    const url = safeAdminImage(val('cfgLogoUrl'));
    if (preview) { preview.hidden = !url; if (url) preview.src = url; else preview.removeAttribute('src'); }
  });
  await checkSession();
});
