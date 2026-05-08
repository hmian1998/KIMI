# Platform To-Do Roadmap

This is the active backlog for the next beneficial platform improvements.

The goal is simple:
- reduce management burden
- reduce stuck work
- improve control and visibility
- keep operational screens practical for daily use

## Status Key

- `DONE`: delivered and validated
- `NEXT`: highest-value next implementation
- `PLANNED`: beneficial and queued after higher-priority work

## Current Progress

### `DONE` Exception Center Phase 1
- action-first exception center
- grouped risk buckets
- priority and type filters
- clearer ownership/action labels

### `DONE` HR Document Compliance
- employee document compliance in detail drawer
- employee table `Docs` status column
- employee table quick filters
- `Needs Attention` chip
- risky records sorted to the top

### `DONE` HR Document Risk in Exception Center
- missing, expired, and expiring employee document issues now surface in dashboard exception flow
- restricted to HR-authorized users only

### `DONE` Approval Reassignment / Escalation
- direct approval requests can now be reassigned to another active reviewer
- reassignment reason is captured and audited
- dashboard flags overdue direct approvals with an escalation/reassign signal
- user lifecycle now gives a direct path to clear archive blockers by reassigning stuck approvals

### `DONE` Vendor / AHL Full Position Ledger
- finance now has one reconciled vendor position view instead of split payables and AHL fragments
- summary cards now surface net purchase, paid, payable, credit, pending receipt orders, and parts receivable quantity
- the ledger tracks receipt status, payment status, latest DO, and AHL tagging in one place

### `DONE` Daily Closing Dependency Checker
- daily closing now surfaces blockers and warnings before close
- service jobs waiting to bill and given-but-not-billed parts are now explicit closing dependencies
- close submission now requires acknowledgement when dependency risk exists

### `DONE` Period Lock Phase 2
Why:
- financial month close should reach more risky backdated edits

Include:
- sales invoice posting
- purchase submit and receive
- stock adjustment approvals
- inter-shop transfer dispatch / receive / return verification
- bulk inventory import approval
- purchase cancellation and return approvals
- sale return and credit-sale-void approvals

### `DONE` API / Offline Health UX
Why:
- users should see a clear offline state instead of vague request failures

Include:
- backend offline message
- database unavailable message
- retrying state
- reconnect success feedback

### `DONE` Exception Center Phase 2
Why:
- exceptions should become actionable workflow, not just alerts

Included:
- assign owner
- snooze
- mark resolved
- reopen
- direct deep-link fix actions
- workflow-safe status views for open, snoozed, and resolved exceptions

## Planned Work

### `DONE` Notifications / Reminder Engine
Why:
- repeated operational misses should become proactive reminders

Included:
- attendance not submitted
- expiring HR documents
- overdue approvals
- low stock urgency
- delayed vendor receipts
- header reminder bell with grouped workflow actions
- snooze / dismiss / reopen reminder states per user

## Next Priority

### `NEXT` Global Search Expansion
Why:
- faster jump-to-record reduces daily friction

Include:
- customer
- employee
- invoice
- job card
- part
- purchase order
- transfer
- warranty claim

### `DONE` Management Packs
Why:
- structured management-ready summaries save time

Included:
- owner pack
- GM pack
- accounts pack
- HR pack
- service pack
- parts pack
- each pack now narrows the report workspace to a guided bundle
- pack selection also applies the matching AI report / operations template
- packs provide a default report and one-click quick-open actions

### `DONE` Customer Retention Layer
Why:
- customer follow-up should be visible before customers quietly stop coming back

Included:
- customer retention desk inside Customer Management
- inactivity follow-up based on last sale / service / online order activity
- warranty-expiry follow-up for active warranties nearing end date
- open-complaint follow-up matched by customer contact number
- summary cards, reason filters, and direct jump back into customer detail/history

### `DONE` Forecasted Reorder Planning
Why:
- low stock should be forecasted before parts actually fall into shortage

Included:
- forecast reorder desk inside Inventory
- demand planning based on real sale, service, and transfer-out movement
- configurable lookback and coverage windows
- due-now vs plan-now split
- suggested reorder quantity based on projected demand plus reorder level safety floor
- direct jump into product movement history from forecast rows

### `DONE` Shop-Rule Engine
Why:
- shop timings and attendance rules should live in one editable place instead of staying scattered in module logic

Included:
- shop setup now stores operating hours, attendance cutoff, and late attendance window
- attendance gates now read those shop-configured values instead of relying only on hardcoded defaults
- HR labels and attendance lock messaging now reflect each shop's saved timings
- shop audit logs now capture operating-rule changes for admin traceability

## Working Order

1. Live FBR vendor install + exact hookup (external blocker)

## Notes

- New work should only be marked `DONE` after build/test validation.
- Access-sensitive work must continue respecting role, shop, and control-suite boundaries.
- Wherever possible, new management logic should reduce clicks and avoid creating parallel side workflows.
