UPDATE site_config
SET config_json = JSON_MERGE_PATCH(
  JSON_OBJECT(
    'appearance', JSON_OBJECT(
      'defaultMode', 'dark',
      'allowModeToggle', true,
      'accentColor', '#e7b65a',
      'backgroundImage', ''
    ),
    'player', JSON_OBJECT(
      'showClock', true,
      'showQualitySelector', true,
      'defaultQuality', 'auto'
    ),
    'sportsLeagues', JSON_OBJECT(
      'enabled', false,
      'items', JSON_ARRAY()
    )
  ),
  config_json
)
WHERE singleton_id = 1;
