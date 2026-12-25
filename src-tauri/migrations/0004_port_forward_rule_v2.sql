UPDATE port_forward_rules
SET rule_json = json_set(
    rule_json,
    '$.target_kind', COALESCE(json_extract(rule_json, '$.target_kind'), 'container'),
    '$.remote_host', json_extract(rule_json, '$.remote_host')
)
WHERE json_valid(rule_json)
  AND json_type(rule_json, '$.target_kind') IS NULL;
