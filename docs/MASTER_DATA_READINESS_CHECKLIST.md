# Master Data Readiness Checklist

This checklist is for the data that must be correct before live use.

Bad master data will make a good platform feel broken.

## Completion Rule
- every active live shop must be reviewed
- every data area below must either be complete or intentionally marked not used at launch

## 1. Shops
- [ ] all live shops are created
- [ ] shop codes are correct
- [ ] shop names are correct
- [ ] shop rules / timings are correct where used
- [ ] main store vs branch roles are understood

## 2. Users and Roles
- [ ] every live user exists
- [ ] username is correct
- [ ] mobile/contact detail is correct where needed
- [ ] user is assigned to the correct shop(s)
- [ ] user role is correct
- [ ] Control Suite permissions are correct
- [ ] report access is correct

## 3. Employees
- [ ] service staff exists where service workflow needs it
- [ ] CRO / service desk / mechanics are correct
- [ ] HR records are complete enough for launch
- [ ] payroll-linked employees are correct if payroll starts live now

## 4. Customers
- [ ] major active customers are imported or ready to be created cleanly
- [ ] duplicate cleanup is done where practical
- [ ] phone formats are consistent
- [ ] CNIC formats are consistent where required
- [ ] credit customers are correctly identified if needed

## 5. Suppliers
- [ ] active suppliers are loaded
- [ ] supplier names are correct
- [ ] supplier contact details are correct
- [ ] supplier balances are reviewed if opening balances are being carried in

## 6. Part Categories
- [ ] part categories are created correctly
- [ ] category names are clean and usable in reports

## 7. Parts and Inventory Master
- [ ] part codes are correct
- [ ] part names are correct
- [ ] prices are reviewed
- [ ] warranty flags are correct
- [ ] reorder levels are reviewed
- [ ] shop mappings are correct
- [ ] duplicate parts are reduced as much as practical before live

## 8. Opening Stock
- [ ] opening stock quantity is reviewed per shop
- [ ] opening stock value is reviewed where relevant
- [ ] shelf / location data is reviewed if used operationally
- [ ] physical count sample matches system count for key items

## 9. Service Setup
- [ ] service types are correct
- [ ] service type pricing is correct
- [ ] platforms / lifts are correct
- [ ] parts-desk enabled shops are correct

## 10. Finance Setup
- [ ] account heads are complete
- [ ] major heads are correct
- [ ] treasury-linked heads are correct
- [ ] opening balances are correct where being brought into live use
- [ ] daily closing structure matches business practice

## 11. Report Setup
- [ ] required base reports are accessible to the right users
- [ ] custom reports needed for launch are created
- [ ] report generator permissions are restricted to admin only

## 12. Optional Integrations
Mark intentionally if not used at launch:
- [ ] FBR POS configured
- [ ] WhatsApp delivery configured
- [ ] SMTP configured
- [ ] online/storefront active
- [ ] SMS provider active

## Data Quality Rules
Before launch, avoid these problems:
- [ ] duplicate part codes
- [ ] duplicate supplier identities
- [ ] duplicate customer identities for the same active customer
- [ ] wrong opening stock by shop
- [ ] wrong sale price / purchase price baselines
- [ ] users attached to the wrong shop
- [ ] finance heads missing for active finance flows

## Signoff Table

| Data Area | Ready | Checked By | Date | Notes |
|---|---|---|---|---|
| Shops |  |  |  |  |
| Users / Roles |  |  |  |  |
| Employees |  |  |  |  |
| Customers |  |  |  |  |
| Suppliers |  |  |  |  |
| Categories |  |  |  |  |
| Parts |  |  |  |  |
| Opening Stock |  |  |  |  |
| Service Setup |  |  |  |  |
| Finance Setup |  |  |  |  |
| Reports |  |  |  |  |
| Optional Integrations |  |  |  |  |

## Final Data Decision
- [ ] Master data is ready for live start
- [ ] Master data still has blockers that must be fixed first
