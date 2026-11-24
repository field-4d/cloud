-- User decisions about model recommendations and resulting rule changes.
CREATE TABLE `alert_center.user_reaction_events`
(
  user_reaction_event_id STRING NOT NULL,
  request_id STRING NOT NULL,  -- Client idempotency key.
  occurred_at TIMESTAMP NOT NULL,  -- Backend processing time.
  occurred_date DATE NOT NULL,  -- Date derived from occurred_at.
  client_timestamp TIMESTAMP,
  payload_type STRING NOT NULL,
  schema_version STRING NOT NULL,
  event_source STRING NOT NULL,
  event_type STRING NOT NULL,
  actor_user_id STRING,
  reaction_category STRING NOT NULL,  -- For example, ACCEPTED, REJECTED or IGNORED.
  decision_action STRING NOT NULL,
  resulting_action_type STRING,
  recommended_action_type STRING,
  feedback_label STRING,
  reason_code STRING,
  free_text STRING,
  response_time_ms INT64,
  should_write_alert_action BOOL,  -- Whether this reaction also changes a rule.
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
  recommendation_id STRING NOT NULL,
  inference_id STRING NOT NULL,
  model_family STRING,  -- Optional recommendation model family, such as LIGHTGBM.
  model_name STRING,
  model_version STRING,
  feature_set_version STRING,
  model_score FLOAT64,
  rank_position INT64,
  current_state JSON,  -- Rule state before the action.
  recommended_state JSON,  -- Rule state proposed by the model.
  final_state JSON,  -- Rule state selected by the user.
  extra JSON
)
PARTITION BY occurred_date
CLUSTER BY actor_user_id, owner, mac_address, recommendation_id;
