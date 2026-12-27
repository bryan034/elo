# Profile

P07/P08 controls and school browsing are implemented here. Institution/course/study-year entry (P01–P03) is implemented with partial updates and context review. The frontend calls profile APIs through the gateway; it never writes MongoDB directly.

`ProfileProvider` supplies shared auth/profile state to the workspace. `AccountPanel` renders inline account controls. Setup answers and Save progress update one resumable draft through `PATCH /api/v1/profile?onboarding_draft=true`. Completion saves the first history entry. The editor submits changed fields together on Save and only publishes successful saves to Home and the sidebar.

The editor waits until the loaded background values have populated its fields
before enabling edits or Save. This prevents initialization from overwriting the
first selection after a delayed Profile response. Student, National Service,
employed and both unemployed branches keep their existing validation rules.

Session revalidation preserves mounted drafts during temporary connection failures
and offers retry without a page refresh. Confirmed expiry or an account change
clears private state. See the [authentication behavior](../../lib/auth/README.md).

`ProfileDashboard` reads only the applicant’s status from Socials for its expert tile. Its retry is independent of the rest of Profile and never loads the directory or private contact details.

`ProfileDashboard` shows the plan beside the name. For Free accounts, `PlanUsage`
shows goal and CV upload allowances, plus roadmap week access from Roadmap's
`GET /learning`. The roadmap cell shows the week token balance, the last day
of full task details, and the date of the next free token when available.

**Buy a week** opens a quantity picker for 1 to 24 week tokens. The dialog reads
the price from `GET /billing` and posts the quantity to `/billing/weeks` to
open Stripe Checkout. The purchase button requires a price and enabled billing.
Stripe returns to `/profile?weeks=complete` after payment and
`/profile/buy-week` after cancellation. Both offer a route back to Roadmap.
The return flag triggers a billing check before reloading week access. It cannot
confirm an individual payment. People can refresh the balance if credit is delayed.
The Profile button defaults to two tokens. Roadmap and direct links, including
cancellation returns, open at one token.

On the profile, **Plan and billing** opens the Premium upgrade dialog for Free accounts and the billing page for Premium accounts.

The billing page shows the next billing date and price, and cancels or resumes the subscription. Card details and invoices stay in the Stripe portal. Premium without a subscription shows neither a date nor a cancel action.
