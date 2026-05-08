# Finance UAT Checklist

This is the practical finance signoff pack for live readiness.

The finance owner should run these tests using realistic shop data and expected business behavior.

## Signoff Rule
- every case below must pass
- expected ledger and report impact must match the transaction truth
- if one case fails, finance signoff is not complete

## Test Setup
- [ ] choose the live pilot shop
- [ ] use real account heads and real shop roles
- [ ] ensure opening balances are known before testing
- [ ] record invoice numbers / voucher numbers used in the test
- [ ] capture screenshots or printed references for any mismatch

## 1. Opening Cash and Daily Closing
### Steps
- [ ] confirm opening amount for the day
- [ ] create income and expense activity during the day
- [ ] perform daily closing
- [ ] split allocations if your workflow uses MMM / MHM / Cash Admin

### Expected Result
- [ ] closing formula is correct
- [ ] next opening amount is correct
- [ ] treasury balances move to the correct heads
- [ ] daily closing report matches the posted movements

## 2. Cash Sale
### Steps
- [ ] create one cash sale invoice
- [ ] print it

### Expected Result
- [ ] sale amount is correct
- [ ] stock reduces correctly
- [ ] cash/ledger posting is balanced
- [ ] sale appears in dashboard and reports
- [ ] if FBR is required, fiscalization behaves correctly

## 3. Credit Sale and Collection
### Steps
- [ ] create one credit sale
- [ ] record a customer payment / collection

### Expected Result
- [ ] due amount appears correctly after sale
- [ ] customer ledger updates correctly after collection
- [ ] receivable reduces correctly
- [ ] related reports match the ledger truth

## 4. Sale Return / Credit Adjustment
### Steps
- [ ] request and approve one return flow

### Expected Result
- [ ] returned quantity and value adjust correctly
- [ ] stock impact is correct
- [ ] customer balance impact is correct
- [ ] approval trail is preserved

## 5. Purchase Receive
### Steps
- [ ] create one purchase order
- [ ] receive it

### Expected Result
- [ ] stock increases correctly
- [ ] payable is created correctly
- [ ] purchase reports show the transaction correctly

## 6. Supplier Payment
### Steps
- [ ] pay one supplier voucher from the intended treasury/cash head

### Expected Result
- [ ] payable reduces correctly
- [ ] source treasury account reduces correctly
- [ ] voucher trail is printable and searchable
- [ ] no negative or mismatched posting is accepted

## 7. Expense Posting
### Steps
- [ ] create one live-style expense

### Expected Result
- [ ] expense lands in the correct head
- [ ] source treasury account reduces correctly
- [ ] expense appears in finance reports correctly

## 8. Treasury Movement
### Steps
- [ ] move one amount between treasury groups if your process uses it

### Expected Result
- [ ] both sides of the movement post correctly
- [ ] treasury balances remain traceable
- [ ] no one-sided or silent posting is possible

## 9. Payroll
### Steps
- [ ] generate one payroll cycle or test employee payroll case

### Expected Result
- [ ] payroll totals are correct
- [ ] ledger impact is correct if posting is part of the process
- [ ] payroll report matches the generated values

## 10. Voucher Cancellation / Approval Control
### Steps
- [ ] request one cancellation approval
- [ ] approve it from the proper approver

### Expected Result
- [ ] self-approval is blocked where expected
- [ ] approval queue is correct
- [ ] audit trail is correct

## 11. Ledger and Report Tie-Out
### Reconcile These
- [ ] cash ledger vs daily closing
- [ ] sales ledger vs sale invoices
- [ ] supplier ledger vs purchase and payment vouchers
- [ ] financial summary vs underlying activity
- [ ] dashboard totals vs report totals for the tested range

## 12. Month-End / Period Lock Sanity Check
### Steps
- [ ] test a backdated flow in a locked or controlled period if period lock is active

### Expected Result
- [ ] blocked actions stay blocked
- [ ] allowed actions remain auditable

## Failure Rules
If any of these happens, finance signoff is blocked:
- [ ] incorrect cash balance
- [ ] incorrect receivable/payable balance
- [ ] report total does not match source transaction truth
- [ ] approval control can be bypassed
- [ ] treasury movement posts to the wrong head
- [ ] a void/cancel flow leaves the books mismatched

## Finance Signoff Table

| Test Area | Passed | Checked By | Date | Notes |
|---|---|---|---|---|
| Opening / Closing |  |  |  |  |
| Cash Sale |  |  |  |  |
| Credit Sale / Collection |  |  |  |  |
| Sale Return |  |  |  |  |
| Purchase Receive |  |  |  |  |
| Supplier Payment |  |  |  |  |
| Expense |  |  |  |  |
| Treasury Movement |  |  |  |  |
| Payroll |  |  |  |  |
| Cancellation Approval |  |  |  |  |
| Ledger / Report Tie-Out |  |  |  |  |
| Period Lock |  |  |  |  |

## Final Finance Decision
- [ ] Finance owner approves live start
- [ ] Finance owner blocks live start until gaps are fixed
