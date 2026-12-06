UPDATE channels
SET external_url = CASE WHEN external_url IS NULL OR external_url = '' THEN stream_url ELSE external_url END,
    stream_url = NULL
WHERE stream_url LIKE 'intent://%';
