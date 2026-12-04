# Reliable booking conversations and actionable contacts

The booking workspace uses booking@warrenwilliam.de via IONOS. Brevo is a separate next phase; this release does not launch a campaign or contact prospects automatically.

## Daily use

1. Open Gig acquisition. Review **Replies to review**, then **Follow-up due**.
2. Open **Conversation** to read the whole exchange. Reply sends to the actual booker in that conversation, including replies from a different address.
3. Record a specific next booking action and date after a real call or discussion. **Ready for a business call** requires a published number and a recorded business-call basis.
4. Use **Research due / stale** to review missing bookers and sources older than 14 days. A checked business inbox is not a confirmed named buyer.
5. Import Graphed CSV research. New leads require review. Enable the explicit research-update option to update matching leads' sources, programme, route, address and check date. Existing contact identity, consent, drafts, owner, pipeline and interaction history are preserved. Change a contact's email or phone deliberately in Research; the corresponding outreach basis is reset for review.

## Mailbox operation

- Inbox synchronization runs every five minutes. Refresh continues a bounded batch if more mail is waiting. The UI shows the last successful check and any sync error.
- References and In-Reply-To match alternate bookers to existing conversations. Exact contact matching is used only when unambiguous. Delivery reports must reference an actual CRM outbound message.
- Unmatched sender/subject metadata is visible only to the mailbox owner or CRM administrator. Explicitly linking a message shares its body and supported attachments with booking management. It never changes canonical contact details or permission.
- Supported documents, images, audio and video are imported with a five-file/10 MB attachment limit. MIME messages up to 20 MB can be parsed, including base64 expansion of a 10 MB file. Omitted files have visible warnings and remain available in IONOS.
- The importer leaves mailbox messages unread and undeleted. UID cursors, Message-ID deduplication and a database lease protect against duplicate imports and concurrent refreshes.
- Sent means SMTP accepted the email, not verified inbox placement. A delivery report is displayed as a failure. An uncertain send is paused, including dispatches under a different identifier for that lead. **Check Sent result** reconciles a matching Sent copy without resending; absence of a copy does not prove nondelivery.
- Reply drafts are kept separately from the lead's initial outreach draft.
- **Run mailbox self-test**, then **Check test delivery**, sends only to the booking mailbox and verifies the exact PDF and DOCX attachment bytes. Test records do not create prospects, interactions or booking counts.

## Deployment and verification

Apply `20261204115917_reliable_booking_conversations.sql` after the existing booking schema. Deploy `booking-mail` and `booking-acquisition` with their shared identity module; both authenticate requests internally. The scheduler uses a random Vault token restricted to inbox sync and fixed-recipient mailbox self-tests. It does not put a service-role key in the HTTP queue. All new tables remain RLS enabled and inaccessible directly to browser roles.

The Node regression suite exercises real MIME generation/parsing and PostgreSQL functions in PGlite, including contact-change permission resets, version conflicts, attachment limits, cross-address replies, pagination, historical-reply ordering, mailbox isolation and uncertain-send reconciliation. Verify the live mailbox self-test and scheduler after deployment. Social-network connection and Brevo integration remain separate work.

## Live acceptance — 4 December 2026

125 regression checks pass. Production SMTP accepted the internal test and IMAP received it with both PDF and DOCX bytes intact. The scheduled job succeeded, the initial 30-day inbox backfill completed, actual alternate-booker replies and a delivery report were matched to existing conversations, and an existing confirmed gig was attributed once to its campaign. Recipient-policy rejections leave the ready-to-send queue for review. No prospect outreach was sent during verification. A fresh authenticated visual walkthrough requires CRM sign-in; no credentials are embedded in this repository.
