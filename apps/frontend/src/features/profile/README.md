# Profile

P07/P08 controls and school browsing are implemented here. Institution/course/study-year entry (P01–P03) is implemented with partial updates and context review. The frontend calls profile APIs through the gateway; it never writes MongoDB directly.

`ProfileProvider` supplies shared auth/profile state to the workspace. `AccountPanel` renders inline account controls. The editor sends versioned PATCH requests and only publishes successful saves to Home and the sidebar.

The editor waits until the loaded background values have populated its fields
before enabling edits or Save. This prevents initialization from overwriting the
first selection after a delayed Profile response. Student, National Service,
employed and both unemployed branches keep their existing validation rules.

Session revalidation preserves mounted drafts during temporary connection failures
and offers retry without a page refresh. Confirmed expiry or an account change
clears private state. See the [authentication behavior](../../lib/auth/README.md).

`ProfileDashboard` shows the plan beside the name. Free accounts open `PremiumDialog`
with the neutral `plan` feature and see `PlanUsage`: this month's goal and CV upload
allowances from Career and CV, and the roadmap `week_allowance` from Roadmap's
`GET /learning`. Each count loads on its own, so one unavailable service doesn't hide the others.
Open the profile from the account card in the sidebar. **Buy a week** opens a dialog with a quantity picker and a link to Premium. The purchase button is disabled until one-time checkout is implemented. Opening `/profile/buy-week` directly shows the same dialog on the profile.

On the profile, **Plan and billing** opens the Premium upgrade dialog for Free accounts and the billing page for Premium accounts.
