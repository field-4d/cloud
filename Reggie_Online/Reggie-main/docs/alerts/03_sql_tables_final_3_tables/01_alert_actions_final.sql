-- Rule configuration history, including accepted model recommendations.
CREATE TABLE `alert_center.alert_actions`
(
  alert_action_id STRING NOT NULL,  -- Unique action row ID; distinct from the rule ID.
  request_id STRING NOT NULL,  -- Client idempotency key.
  occurred_at TIMESTAMP NOT NULL,  -- Backend processing time.
  occurred_date DATE NOT NULL,  -- Date derived from occurred_at.
  client_timestamp TIMESTAMP,
  payload_type STRING NOT NULL,
  schema_version STRING NOT NULL,
  event_source STRING NOT NULL,
  event_type STRING NOT NULL,
  actor_user_id STRING,
  action_source STRING NOT NULL,  -- USER_CONFIGURATION or MODEL_RECOMMENDATION.
  write_mode STRING NOT NULL,
  action_type STRING NOT NULL,  -- ADD, UPDATE or REMOVE.
  owner STRING,
  mac_address STRING,
  experiment_id INT64,
  exp_name STRING,
  LLA STRING,
  sensor_type STRING,
  metric_name STRING,
  location STRING,
  coordinates_x FLOAT64,
  coordinates_y FLOAT64,
  coordinates_z FLOAT64,
  alert_rule_id STRING,  -- Stable rule identity across configuration changes.
  rule_client_id STRING,  -- Rule ID assigned by the frontend.
  recommendation_id STRING,
  inference_id STRING,
  model_family STRING,  -- Optional recommendation model family, such as LIGHTGBM.
  model_name STRING,
  model_version STRING,
  feature_set_version STRING,
  model_score FLOAT64,
  rank_position INT64,
  severity STRING,
  enabled BOOL,
  delivery_policy JSON,
  delivery_recipients ARRAY<STRUCT<
    recipient_name STRING,
    recipient_role STRING,
    whatsapp_phone STRING,
    email STRING
  >>,
  active_window_type STRING,  -- ALL_DAY or CUSTOM.
  start_hour INT64,
  end_hour INT64,
  timezone STRING,
  crosses_midnight BOOL,  -- For example, 20:00 to 03:00.
  threshold_operator STRING,
  threshold_lower FLOAT64,
  threshold_upper FLOAT64,
  current_state JSON,  -- Rule state before the action.
  applied_state JSON,  -- Rule state persisted after the action.
  extra JSON
)
PARTITION BY occurred_date
CLUSTER BY owner, mac_address, LLA, metric_name;
