**Invoice status**

It starts as draft. Each arrow is an action, with the roles that may run it.

States: Draft, Submitted, Returned, Approved, Paid. Starts in Draft.

Transitions:

- Draft → Submitted: Submit to accounts payable [Employee]
- Returned → Submitted: Submit to accounts payable [Employee]
- Submitted → Draft: Withdraw [Employee]
- Submitted → Approved: Approve [Accounts payable]
- Submitted → Returned: Return to employee [Accounts payable]
- Approved → Paid: Mark paid [Accounts payable]
