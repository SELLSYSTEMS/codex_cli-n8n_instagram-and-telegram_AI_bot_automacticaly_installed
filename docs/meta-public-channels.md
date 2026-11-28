# Public posts and public replies

Publishing editorial posts and answering a person's public question are separate operations. Neither is permission to send a direct message, publish a private CRM answer, or turn a sales conversation into a testimonial.

## Owner setup

Use a dedicated operating directory on the bot server. Keep account grants in its existing secret store; never export an existing Make connection, a browser session, or a production workflow that contains credentials. Instagram Login, Facebook Page Login and Threads have different identities and permission sets. Never rotate a working inbox credential just to test a publication.

The optional publication worker reads `IG_API_USER_ID`, `IG_ACCOUNT_USERNAME`, `IG_GRAPH_API_VERSION`, `IG_ACCESS_TOKEN`; `FB_PAGE_ID`, `FB_PAGE_NAME`, `FB_PAGE_ACCESS_TOKEN`, `FB_GRAPH_VERSION`; or `THREADS_USER_ID`, `THREADS_ACCOUNT_USERNAME`, `THREADS_ACCESS_TOKEN` locally, depending on the channel. Use the business's OAuth grant and approved app, not an employee's personal timeline. The command `node scripts/meta-owned-publish.mjs identity instagram` (or `facebook`, `threads`) performs only an authenticated identity read.

Put a private `.private/operations/meta-publication-config.json` alongside the deployment. Set `state_dir` to an absolute, access-controlled path and `media_prefixes` to narrow HTTPS paths the operator owns. Keep the state directory, receipts and private config out of Git and out of the web root. Normalized format names: Instagram `photo / carousel / reel / story`; Facebook Page `text / link / photo / album / reel / story`; Threads `text / photo / carousel / video`. These names describe implemented paths, not tested grants or an exhaustive list of platform features.

## From editorial review to delivery

The controller must bind the exact account, language, caption and asset bytes to its reviewed intent; a format does not become schedulable until a public test of that format on that exact account returns a native read-back. PNGs, covers, captions and the final served video need their own native-format review. A provider accepting a container, a successful Make run and a scheduled calendar slot do not establish publication.

The worker takes the reviewed intent on stdin with `apply`. Record the canonical occurrence before submitting. Hosted images must serve JPEG; videos must serve MP4. The supplied digest is calculated over the actual public bytes, not an original before CDN processing. An explicit local public-attempt marker prevents a second submit. After loss of response, use `reconcile` for a read-back where the provider ID is known; if it is not, inspect the native owned feed. Do not resubmit blindly. Only an existing Instagram Reel container that never crossed its public-attempt boundary can be separately resumed with `resume-prepared`; this does not upload new media. Count ephemeral Stories on the correct account while they are available.

## Answering in public

`scripts/threads-public-replies.mjs` is the public-only sidecar, not the private messaging brain endpoint. Only direct, recent questions on allowlisted owned root posts are eligible. Exclude self, other branches, historic messages, sensitive/account-specific questions and unsolicited outreach. One answer is allowed per incoming ID and per author/root/day, with at most three reserved slots per day. Unknown outcomes are never resent.

Prepare two ignored files in `.private/operations/`:

- `threads-public-policy.json`: `owner` (official numeric Threads ID), `account`, `owned_roots` (published IDs read back for that account), `listen_from` (UTC cutover timestamp), `live:false`. Bind `test_reply` only to an actual incoming question for an agreed single test. Recurring replies require a verified live test receipt and a separate deliberate cutover.
- `threads-public-facts.json`: approved array of `{key,question,reply,source,review_until}`. Source and review date must be verifiable. The model can select an existing English public answer, defer or ignore. It cannot compose new terms, see private chat history, execute tools, make purchases, or publish inferred customer information.

Run `node scripts/threads-public-replies.mjs inspect ROOT`, then `preview ROOT REPLY`. Inspection covers the returned page; a positive `more` means it is not a complete history. `single-test ROOT REPLY` requires a bound real incoming ID. After a verified reply, preserve `test_reply` as the inbound ID and set `verified_test_id` to the returned outbound ID. A cutover checks the stored single-test receipt for that exact account and owned root; an ID alone is insufficient. Have one writer own the cutover. Disable only the overlapping Make action once its replacement passes; a combined credential-refresh scenario may have other consumers. Keep the previous configuration available for rollback. Do not schedule public replies by default.

Provider references: [Instagram content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Page feed](https://developers.facebook.com/docs/graph-api/reference/page/feed/), [Page Reels](https://developers.facebook.com/docs/video-api/guides/reels-publishing/), [Threads publishing and replies](https://www.postman.com/meta/threads/).
