# Three Alert Tables Schema

These are BigQuery integration schemas. The local alert service retains related records in a JSON file and does not write these tables. Recommendation reactions are reserved for a separate model-feedback integration.

## 1. `alert_center.alert_actions`

Purpose: stores every alert rule add, update, or remove action.

Partition: `occurred_date`  
Cluster: `owner`, `mac_address`, `LLA`, `metric_name`

| Field | Type |
| --- | --- |
| `alert_action_id` | `STRING NOT NULL` |
| `request_id` | `STRING NOT NULL` |
| `occurred_at` | `TIMESTAMP NOT NULL` |
| `occurred_date` | `DATE NOT NULL` |
| `client_timestamp` | `TIMESTAMP` |
| `payload_type` | `STRING NOT NULL` |
| `schema_version` | `STRING NOT NULL` |
| `event_source` | `STRING NOT NULL` |
| `event_type` | `STRING NOT NULL` |
| `actor_user_id` | `STRING` |
| `action_source` | `STRING NOT NULL` |
| `write_mode` | `STRING NOT NULL` |
| `action_type` | `STRING NOT NULL` |
| `owner` | `STRING` |
| `mac_address` | `STRING` |
| `experiment_id` | `INT64` |
| `exp_name` | `STRING` |
| `LLA` | `STRING` |
| `sensor_type` | `STRING` |
| `metric_name` | `STRING` |
| `location` | `STRING` |
| `coordinates_x` | `FLOAT64` |
| `coordinates_y` | `FLOAT64` |
| `coordinates_z` | `FLOAT64` |
| `alert_rule_id` | `STRING` |
| `rule_client_id` | `STRING` |
| `recommendation_id` | `STRING` |
| `inference_id` | `STRING` |
| `model_family` | `STRING` |
| `model_name` | `STRING` |
| `model_version` | `STRING` |
| `feature_set_version` | `STRING` |
| `model_score` | `FLOAT64` |
| `rank_position` | `INT64` |
| `severity` | `STRING` |
| `enabled` | `BOOL` |
| `delivery_policy` | `JSON` |
| `delivery_recipients` | `ARRAY<STRUCT<recipient_name STRING, recipient_role STRING, whatsapp_phone STRING, email STRING>>` |
| `active_window_type` | `STRING` |
| `start_hour` | `INT64` |
| `end_hour` | `INT64` |
| `timezone` | `STRING` |
| `crosses_midnight` | `BOOL` |
| `threshold_operator` | `STRING` |
| `threshold_lower` | `FLOAT64` |
| `threshold_upper` | `FLOAT64` |
| `current_state` | `JSON` |
| `applied_state` | `JSON` |
| `extra` | `JSON` |

## 2. `alert_center.alert_delivery_events`

Purpose: stores actual outbound alert attempts, including method, recipients, and provider response.

Partition: `occurred_date`  
Cluster: `owner`, `mac_address`, `LLA`, `metric_name`

| Field | Type |
| --- | --- |
| `delivery_event_id` | `STRING NOT NULL` |
| `alert_instance_id` | `STRING NOT NULL` |
| `occurred_at` | `TIMESTAMP NOT NULL` |
| `occurred_date` | `DATE NOT NULL` |
| `payload_type` | `STRING NOT NULL` |
| `schema_version` | `STRING NOT NULL` |
| `event_source` | `STRING NOT NULL` |
| `event_type` | `STRING NOT NULL` |
| `owner` | `STRING` |
| `mac_address` | `STRING` |
| `experiment_id` | `INT64` |
| `exp_name` | `STRING` |
| `LLA` | `STRING` |
| `sensor_type` | `STRING` |
| `metric_name` | `STRING` |
| `location` | `STRING` |
| `coordinates_x` | `FLOAT64` |
| `coordinates_y` | `FLOAT64` |
| `coordinates_z` | `FLOAT64` |
| `alert_rule_id` | `STRING` |
| `rule_client_id` | `STRING` |
| `rule_source` | `STRING NOT NULL` |
| `recommendation_id` | `STRING` |
| `inference_id` | `STRING` |
| `severity` | `STRING NOT NULL` |
| `delivery_method` | `STRING NOT NULL` |
| `delivery_status` | `STRING NOT NULL` |
| `delivery_attempt_number` | `INT64` |
| `delivery_policy` | `JSON` |
| `delivery_recipients` | `ARRAY<STRUCT<recipient_name STRING, recipient_role STRING, whatsapp_phone STRING, email STRING>>` |
| `resolved_destinations` | `ARRAY<STRING>` |
| `observed_value` | `FLOAT64` |
| `active_window_type` | `STRING` |
| `start_hour` | `INT64` |
| `end_hour` | `INT64` |
| `timezone` | `STRING` |
| `crosses_midnight` | `BOOL` |
| `threshold_operator` | `STRING` |
| `threshold_lower` | `FLOAT64` |
| `threshold_upper` | `FLOAT64` |
| `provider_message_id` | `STRING` |
| `provider_response` | `JSON` |
| `extra` | `JSON` |

## 3. `alert_center.user_reaction_events`

Purpose: stores user feedback on LightGBM recommendations and whether that feedback produced an alert rule write.

Partition: `occurred_date`  
Cluster: `actor_user_id`, `owner`, `mac_address`, `recommendation_id`

| Field | Type |
| --- | --- |
| `user_reaction_event_id` | `STRING NOT NULL` |
| `request_id` | `STRING NOT NULL` |
| `occurred_at` | `TIMESTAMP NOT NULL` |
| `occurred_date` | `DATE NOT NULL` |
| `client_timestamp` | `TIMESTAMP` |
| `payload_type` | `STRING NOT NULL` |
| `schema_version` | `STRING NOT NULL` |
| `event_source` | `STRING NOT NULL` |
| `event_type` | `STRING NOT NULL` |
| `actor_user_id` | `STRING` |
| `reaction_category` | `STRING NOT NULL` |
| `decision_action` | `STRING NOT NULL` |
| `resulting_action_type` | `STRING` |
| `recommended_action_type` | `STRING` |
| `feedback_label` | `STRING` |
| `reason_code` | `STRING` |
| `free_text` | `STRING` |
| `response_time_ms` | `INT64` |
| `should_write_alert_action` | `BOOL` |
| `owner` | `STRING` |
| `mac_address` | `STRING` |
| `experiment_id` | `INT64` |
| `exp_name` | `STRING` |
| `LLA` | `STRING` |
| `sensor_type` | `STRING` |
| `metric_name` | `STRING` |
| `location` | `STRING` |
| `coordinates_x` | `FLOAT64` |
| `coordinates_y` | `FLOAT64` |
| `coordinates_z` | `FLOAT64` |
| `alert_rule_id` | `STRING` |
| `rule_client_id` | `STRING` |
| `recommendation_id` | `STRING NOT NULL` |
| `inference_id` | `STRING NOT NULL` |
| `model_family` | `STRING` |
| `model_name` | `STRING` |
| `model_version` | `STRING` |
| `feature_set_version` | `STRING` |
| `model_score` | `FLOAT64` |
| `rank_position` | `INT64` |
| `current_state` | `JSON` |
| `recommended_state` | `JSON` |
| `final_state` | `JSON` |
| `extra` | `JSON` |
