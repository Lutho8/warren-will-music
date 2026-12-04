# Warren Will Brevo connection

This release connects the existing booking CRM to Brevo for account, sender, domain and audience-readiness checks. Its provider requests are GET only. There is no contact export/import, campaign creation or sending route. IONOS remains the booking conversation mailbox.

## Secure activation

1. Authenticate `warrenwilliam.de` in the existing Warren Will Brevo account. Use the verification, DKIM and DMARC records supplied by that account. Preserve existing IONOS SPF/DKIM/MX and any stronger existing DMARC policy.
2. Add and verify sender `Warren Will Booking <booking@warrenwilliam.de>` in Brevo.
3. Create a Restricted API key named `Warren Will CRM - booking integration`. Use the ordinary hyphen shown here: Brevo rejects a typographic dash in key names. Start with **Read** for Account, Contacts and Email campaigns; every other resource remains None. If Brevo returns a resource-specific permission error, review the exact requested resource and grant Read only as required. Do not enable sending permissions for this connection stage.
4. The account owner completes any email security-code check required by Brevo to generate the key. Save the key as `BREVO_API_KEY` under the Warren Will Supabase project's Edge Function secrets. Never put a security code or the key in chat, task comments, frontend code or this repository. The integration has no browser credential field.
5. Open Gig acquisition → Brevo connection → Check connection. Verify that it is the intended Warren Will account. The first verified account email is pinned; a later key for another account is rejected.

The API key is handled only by the server. The database stores a one-way credential fingerprint and whitelisted connection health; no secret or bulk contact/campaign payload is stored. Browser roles have no direct table access. A stale check (24 hours), missing key, rotated key, denied permission, API failure, inactive sender or unauthenticated domain cannot display as ready.

## User roles

The artist and CRM administrator can run provider checks. Booking-management members can view the resulting status and shared CRM audience review. Social-only roles cannot access the integration. Switching workspace closes and clears the connection panel; late responses do not reopen it.

## Campaign-volume phase

The existing Brevo contacts are an independent audience, not automatically booking leads. Review suppression status, contact source, outreach basis, ownership and duplicates before syncing any audience. The current CRM review excludes suppressed, unverified, already-booked and missing-basis leads. It does not claim to check provider suppression, export contacts, or send an email.

Campaign creation, contact synchronization and delivery/unsubscribe webhook handling require a later reviewed implementation and corresponding write permissions. No contact or campaign write capability is exposed by this release.

## Verified API contracts

- https://developers.brevo.com/reference/get-account
- https://developers.brevo.com/reference/get-senders
- https://developers.brevo.com/reference/get-domain-configuration
- https://developers.brevo.com/reference/get-contacts
- https://developers.brevo.com/reference/get-email-campaigns
- https://help.brevo.com/hc/en-us/articles/40158285046930-About-API-key-permissions

Deploy migration `20261204131731_booking_brevo_connection.sql`, `booking-brevo` with the shared identity module, and the frontend updates. Provider verification remains pending until the owner completes secure credential storage and sender/domain verification. Missing-credential checks and regression tests alone do not prove a live Brevo connection.
