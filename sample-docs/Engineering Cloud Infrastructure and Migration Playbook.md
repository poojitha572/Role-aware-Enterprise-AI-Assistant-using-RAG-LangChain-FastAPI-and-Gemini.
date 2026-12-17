Engineering Cloud Infrastructure and Migration Playbook (v1, 2026-03-10)

Scope: Migration of the production database from on-premise to the managed cloud database.
Cutover date: The cloud database cutover is scheduled for November 14, 2026 at 02:00 UTC, with a 4-hour maintenance window.
Rollback: The go/no-go decision is made by 05:00 UTC. If rollback is chosen, traffic returns to the on-premise database within 30 minutes.
Regions: Primary region is ap-south-1. Disaster recovery region is eu-west-1.
Freeze: Code and schema freeze starts November 7, 2026.
Owners: Migration lead is Priya Sharma. Database owner is Rahul Verma.
Success criteria: Data validation passes on 100 percent of tables and p95 latency is under 200 ms for 24 hours after cutover.
