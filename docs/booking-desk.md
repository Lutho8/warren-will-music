# Booking desk

Open **Gig acquisition → Booking desk**. Start with actual replies and warm follow-ups, then qualify new Munich venues.

1. **Plan & qualify** records an active booking owner, an actual next action and an internal review date. Record evidence of a matching DJ programme and either a named booker confirmed in contact research or a documented invitation to submit an artist proposal.
2. **Warren’s booking offers** holds real future availability, set format, genres, fee guidance, equipment requirements and proof links. Management can prepare drafts. Only the artist role can approve. Saving an edit resets approval. Expired availability blocks new pitches.
3. **Review pitch** shows the exact saved recipient, personalised email, attachments and offer. Its review is invalidated by edits to the recipient, research, plan, email, attachments or offer. The server also checks readiness and exact reviewed content before the first mailbox pitch. Actual replies and established conversations retain their per-message review flow. The existing mailbox remains the route for rebooking discussions.
4. **Create unsent Brevo content draft** copies reviewed content through the server credential. It creates no recipients, schedule, list or contact. It has no send operation. Only the artist or a CRM administrator may create provider drafts. The connected account, active booking sender and authenticated domain are checked before each attempt.

Public business emails and one-off submission invitations do not establish marketing opt-in. Marketing consent is recorded separately with who, when, how and scope. Before campaign distribution, explicitly review the eligible audience, Brevo suppression, unsubscribe/delivery callbacks, volume and sender reputation. Those distribution operations are deliberately outside this content-draft endpoint.

Draft creation uses one durable claim per exact reviewed version. A definitive provider rejection can be retried explicitly after fixing its cause. An ambiguous network or save result is held as uncertain. **Check existing provider draft** searches for its stable CRM UUID; it never repeats creation. Inspect Brevo manually if no match is found. Provider drafts changed outside the CRM need manual review. CRM drafts do not create conversation history or count as sent messages, replies, or bookings.

The API is `booking-desk`, authenticated with `crmIdentity` and server-owned roles. All new tables use RLS with browser-role privileges revoked. Database functions are callable only by service_role. No credentials are returned to the page or written to audit records.

The public press kit is `/epk.html`, using existing artist media and confirmed public reference gigs. Unsent campaign content can use the branded URL after live deployment succeeds. Historical sent messages remain intact.
