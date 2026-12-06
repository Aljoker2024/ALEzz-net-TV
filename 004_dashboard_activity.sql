CREATE TABLE IF NOT EXISTS site_metrics (
  metric_key VARCHAR(64) NOT NULL PRIMARY KEY,
  metric_value BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO site_metrics (metric_key, metric_value) VALUES ('public_visits', 0);

CREATE TABLE IF NOT EXISTS admin_activity (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  event_type VARCHAR(24) NOT NULL,
  channel_id VARCHAR(191) NOT NULL,
  channel_name VARCHAR(255) NOT NULL DEFAULT '',
  category VARCHAR(64) NOT NULL DEFAULT '',
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_admin_activity_recent (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

UPDATE channels
SET extra_json = JSON_SET(extra_json, '$.defaultSourceOrder', source_order)
WHERE JSON_CONTAINS_PATH(extra_json, 'one', '$.defaultSourceOrder') = 0;
