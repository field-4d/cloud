-- Notification attempts, destinations and provider results.
CREATE TABLE `alert_center.alert_delivery_events`
(
  delivery_event_id STRING NOT NULL,
  alert_instance_id STRING NOT NULL,
  occurred_at TIMESTAMP NOT NULL,  -- Backend processing time.
  occurred_date DATE NOT NULL,  -- Date derived from occurred_at.
  payload_type STRING NOT NULL,
  schema_version STRING NOT NULL,
  event_source STRING NOT NULL,
  event_type STRING NOT NULL,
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
  rule_source STRING NOT NULL,  -- USER_CONFIGURATION or MODEL_RECOMMENDATION.
  recommendation_id STRING,
  inference_id STRING,
  severity STRING NOT NULL,
  delivery_method STRING NOT NULL,
  delivery_status STRING NOT NULL,  -- SENT, FAILED, SKIPPED or DRY_RUN.
  delivery_attempt_number INT64,
  delivery_policy JSON,
  delivery_recipients ARRAY<STRUCT<
    recipient_name STRING,
    recipient_role STRING,
    whatsapp_phone STRING,
    email STRING
  >>,
  resolved_destinations ARRAY<STRING>,  -- Concrete email addresses or WhatsApp endpoints.
  observed_value FLOAT64,
  active_window_type STRING,  -- ALL_DAY or CUSTOM.
  start_hour INT64,
  end_hour INT64,
  timezone STRING,
  crosses_midnight BOOL,  -- For example, 20:00 to 03:00.
  threshold_operator STRING,
  threshold_lower FLOAT64,
  threshold_upper FLOAT64,
  provider_message_id STRING,
  provider_response JSON,
  extra JSON
)
PARTITION BY occurred_date
CLUSTER BY owner, mac_address, LLA, metric_name;
