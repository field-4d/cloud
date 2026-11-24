# Alert history tables

These BigQuery DDL templates define the history schema for a backend alert integration. The local service builds related event records in its JSON store; it does not execute this SQL or write BigQuery data.

| File | Table | Records |
| --- | --- | --- |
| [01_alert_actions_final.sql](01_alert_actions_final.sql) | `alert_center.alert_actions` | Rule additions, updates and removals |
| [02_alert_delivery_events_final.sql](02_alert_delivery_events_final.sql) | `alert_center.alert_delivery_events` | Outbound notification attempts and provider results |
| [03_user_reaction_events_final.sql](03_user_reaction_events_final.sql) | `alert_center.user_reaction_events` | User decisions about model recommendations |

All three tables partition by `occurred_date`. Actions and delivery events cluster by owner, gateway, sensor and metric. Reactions cluster by actor, owner, gateway and recommendation. Each definition uses four clustering columns, within the [BigQuery clustering limit](https://docs.cloud.google.com/bigquery/docs/clustered-tables#limitations).

The [schema reference](../03_three_tables_schema.md) lists fields and types. The [contract overview](../04_alert_center_documentation.md) explains the difference between the running `alert_config_update` flow and the proposed form-oriented create request and Firestore state.

The recommendation reaction table is reserved for a future model-feedback integration. Lifecycle actions currently stored by the local service need a separate storage mapping; they are not recommendation reactions.
