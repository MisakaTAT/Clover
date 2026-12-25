UPDATE kv_settings
SET value_json = json_object(
    'mode', json_extract(value_json, '$.mode'),
    'url', json_extract(value_json, '$.url'),
    'no_proxy', json_extract(value_json, '$.no_proxy'),
    'username', json_extract(value_json, '$.username'),
    'password_enc', json_extract(value_json, '$.password_enc'),
    'registries', json_object(
        'mode', CASE WHEN json_extract(value_json, '$.registries') = 0 THEN 'direct' ELSE 'inherit' END,
        'url', '', 'username', NULL, 'password_enc', NULL
    ),
    'appstore', json_object(
        'mode', CASE WHEN json_extract(value_json, '$.appstore') = 1 THEN 'inherit' ELSE 'direct' END,
        'url', '', 'username', NULL, 'password_enc', NULL
    ),
    'app_update', json_object('mode', 'inherit', 'url', '', 'username', NULL, 'password_enc', NULL),
    'gitops', json_object('mode', 'inherit', 'url', '', 'username', NULL, 'password_enc', NULL),
    'notifications', json_object('mode', 'direct', 'url', '', 'username', NULL, 'password_enc', NULL)
)
WHERE key = 'network_settings'
  AND json_valid(value_json)
  AND json_type(value_json, '$.registries') != 'object';
