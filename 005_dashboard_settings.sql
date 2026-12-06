UPDATE site_config
SET config_json = JSON_MERGE_PATCH(
  JSON_OBJECT(
    'categories', JSON_OBJECT(
      'default', 'all',
      'display', 'grid',
      'tvDefault', 'all',
      'hidden', JSON_ARRAY(),
      'custom', JSON_ARRAY()
    ),
    'appearance', JSON_OBJECT(
      'themeColor', 'gold',
      'proTheme', 'none'
    ),
    'ticker', JSON_OBJECT(
      'backgroundColor', '#0f172a'
    ),
    'contacts', JSON_OBJECT(
      'phone', ''
    ),
    'smartTvApps', JSON_OBJECT(
      'appUrl', '',
      'playerUrl', ''
    )
  ),
  config_json
)
WHERE singleton_id = 1;
