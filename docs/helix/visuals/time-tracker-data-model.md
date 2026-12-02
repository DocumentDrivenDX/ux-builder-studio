**Time tracker: data model**

6 records and 8 relationships.

Parts:

- Person (Someone who bills time, or works in accounts payable)
- Project (Work that can be billed: kept by the organization, or an employee's own)
- Rate (One employee's hourly rate on one project)
- Invoice (An employee's bill to accounts payable)
- Calendar event (Time from the employee's calendar, or an entry added by hand; on an invoice it is a line)
- Expense (An expense on an invoice, with its receipt)

References:

- Project → Person.id: Owner
- Rate → Person.id: Person
- Rate → Project.id: Project
- Invoice → Person.id: Person
- Calendar event → Person.id: Person
- Calendar event → Project.id: Project
- Calendar event → Invoice.id: Invoice
- Expense → Invoice.id: Invoice
