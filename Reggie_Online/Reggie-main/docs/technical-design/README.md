# Technical design

Field 4D Dashboard combines a browser dashboard for Field 4D sensors with a local alert service. These documents describe the current implementation and the boundaries between the browser, the external Field 4D API, and the services included in this repository.

Start with the [system technical design](../TECHNICAL_DESIGN.md). It defines scope, domain models, persistence ownership, cross-system flows, concurrency, failure recovery and deployment acceptance conditions. The specifications below provide the field-level and operation-level detail for each area.

| Document | Contents |
| --- | --- |
| [Architecture](architecture.md) | Runtime components, state ownership, configuration, deployment and verification |
| [Dashboard and experiments](dashboard-and-experiments.md) | Sensor reads and writes, experiment lifecycle, CSV import, physical identification and spatial views |
| [Alert processing](alert-processing.md) | Rule contracts, natural-language parsing, evaluation, lifecycle actions, delivery and persistence |
| [Operations and verification](operations-and-verification.md) | Complete configuration, process and build behavior, diagnostics, automated checks and manual acceptance scenarios |

The [project README](../../README.md) covers installation and commands. The [alert integration contracts](../alerts/04_alert_center_documentation.md) distinguish the running service from the proposed Firestore and BigQuery storage design.
