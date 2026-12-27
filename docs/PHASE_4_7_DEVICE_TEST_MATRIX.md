# Quota Pay — Phase 4.7 Real-Device Test Matrix

**Environment:** Staging or post-cutover closed testing **only** (synthetic test data; zero real financial transfers).
**Status:** **NOT EXECUTED** (requires physical Android device + live staging/closed-testing backend after cutover).
**Test Actors:**
- **Actor A:** Android organizer (`me.quotapay.app`, signed in)
- **Actor B:** Signed-out Web guest (Browser profile 1 / mobile Safari or Chrome)
- **Actor C:** Second independent Web guest (Browser profile 2 / incognito)
- **Actor D:** Unrelated authenticated account (Android or Browser profile 3)

Severity levels: **Blocker** (stop rollout), **High** (fix before production), **Medium** (fix before expanding cohort).

---

| # | Scenario | Preconditions | Exact Test Actions | Expected Android | Expected Web | Expected DB | Failure Indicators | Severity |
|---|---|---|---|---|---|---|---|---|
| 1 | Fresh Android installation | Uninstalled app | Install APK, sign in as A | Empty clean home, zero fake bills, onboarding/home smooth | N/A | Zero writes until bill creation | Phantom/sample bills appear, crash on boot | Blocker |
| 2 | Existing Android installation (post-reset) | App had cached old test bills | Launch online as A after `07` activation | Retired test bills pruned cleanly; prefs/profile/groups kept | N/A | `check_retired_bills` called once (`active: true`); zero `QP045` resurrection | Retired bill stays or loops retries; profile/groups lost | Blocker |
| 3 | Web browser with existing cached data | Browser had old `quota_bills_v2_*` | Reload `quotapay.me` signed in as A after `07` | N/A | Retired bills vanish; valid local bills, theme & language kept | No retired ID inserted | `localStorage` wiped globally; login lost | Blocker |
| 4 | Web browser in incognito mode | Clean browser | Open valid invite URL | N/A | Guest claim loads cleanly without sign-in | Only `guest-bill-sync` fetch | Blank screen, auth loop, organizer data leak | Blocker |
| 5 | Expired invitation | Bill `expiresAt` in past | Open link as B | Shows localized expired message | Shows `invitationExpired` (not `bills[0]`) | Zero writes | Shows bill or organizer share | High |
| 6 | Old test invitation (post-reset) | Pre-reset share URL | Open link as B and A | Shows unavailable message; clears guest keys | Shows `invitationUnavailable`; clears tab/seat/report keys | Zero resurrection | Loads stale snapshot or `bills[0]` | Blocker |
| 7 | New invitation | Fresh bill created by A | Share link/QR to B | A sees live table | B opens exact bill & claim screen | `sync_id` matches; `bill_splits` rows created | Wrong bill opens or 404 | Blocker |
| 8 | Manual bill | Signed in as A | Create manual bill €60 for 3 | Shows €20 each; organizer auto-covered | B sees €20 due | `total_amount = 60`, 3 canonical `bill_splits` | Rounding drift or duplicate organizer | Blocker |
| 9 | Scanned receipt | Camera/gallery image | Scan receipt as A | Items parsed, saved, image uploaded | B sees synced items & total | Canonical JSON in `bills.title`, image in Storage | Crash, lost items, broken URL | High |
| 10 | Restaurant receipt | Restaurant category | Verify coperto + food items | Coperto shown & split accurately | B sees matching coperto share | `copertoTotal` matches pooled rows | Double-counted or missing coperto | High |
| 11 | Grocery receipt | Grocery category | Scan/create grocery receipt | Coperto hidden (`0`); Pane Integrale normal item | Matches Android | `receiptCategory='grocery'`, `copertoTotal=0` | False coperto charged | High |
| 12 | Fuel / travel receipt | Fuel/travel category | Create fuel/travel bill | Category badge shown; zero coperto | Matches Android | Exact totals persisted | Restaurant labels/coperto leaked | Medium |
| 13 | Retail receipt | Retail category | Create retail bill | Category badge shown; zero coperto | Matches Android | Exact totals persisted | Restaurant labels/coperto leaked | Medium |
| 14 | Equal split | Any category, 3 diners | Split €10.00 evenly | €3.34 / €3.33 / €3.33 | Identical shares | Sum of `owed_amount` = 10.00 | Penny drift or order-dependent share | Blocker |
| 15 | Itemized split | Multi-item bill | Assign items to A, B, C | Per-diner total matches items + fees | Matches Android exactly | `bill_splits.owed_amount` equals canonical dues | Footer differs from summary/DB | Blocker |
| 16 | Discounts | Item & bill-level discounts | Apply €2 item + €5 bill discount | No double-discount; proportional bill discount | Matches Android | Conservation invariant holds | Negative share or inflated total | Blocker |
| 17 | Coperto | Restaurant with 2+ covers | Toggle/edit coperto | All cover rows pooled; warning if guest paid | Updated share shown | `syncRevision` incremented | Silent stale share | High |
| 18 | Percentage tip | Restaurant bill €200, host €25 | Organizer picks 10% tip | Host tip = €2.50, guest tip = €0.00 | Guest sees €0 tip, unchanged due | `total_amount = 202.50`, guest split unchanged | Tip calculated on €200 or added to guest | Blocker |
| 19 | Custom tip | Restaurant bill | Organizer enters flat €5 tip | Host total increases €5.00 | Guest total unchanged | `tipCustomAmount = 5`, host split +€5 | Input clears wrongly or adds to guest | High |
| 20 | Currency: EUR | EUR bill €1,234.56 | View & pay payload | Display `€1,234.56`; payload `1234.56` | Same display & payload | `currency='EUR'`, numeric `1234.56` | Comma in payment URL/QR | Blocker |
| 21 | Currency: TRY | TRY bill ₺1,000.00 | View & switch currency | Display `₺1,000.00`; no Turkish `İ` in EN | Same | `currency='TRY'` | Wrong symbol or hardcoded `€` | High |
| 22 | Currency: USD | USD bill $100.00 | Relabel EUR→USD after paid | Paid guest invalidated (`Needs adjustment`) | Shows previous EUR payment + USD due | `paidCurrency` preserved | Old EUR payment counted as USD | Blocker |
| 23 | Currency: JPY | JPY bill ¥1,000 | Split ¥10 across 3 | ¥4 / ¥3 / ¥3; payload integer `4`/`3` | Same | No fractional yen in DB/payload | `3.33` yen sent to provider | Blocker |
| 24 | Two simultaneous guest claims | Open bill, B & C | Claim different items at same time | Both claims appear after sync | Neither overwrites the other | CAS increments `syncRevision` cleanly | Lost claim | Blocker |
| 25 | Multi-quantity claims | Item `qty=3` | B claims 2, C tries to claim 2 | C capped at remaining 1 | Error/cap shown clearly | Total claimed ≤ 3 | Over-claim > quantity | Blocker |
| 26 | Organizer editing during guest claim | B claiming, A edits price | Edit item price while B submits | Both converge cleanly; B warned if paid | B refreshes to updated price | Zero lost update | Corrupt JSON or silent overwrite | Blocker |
| 27 | Offline payment report | B goes offline on payment screen | B marks paid (Revolut) offline, reconnects | A receives pending report after reconnect | B sees queued → waiting confirmation | JSON `pending_confirmation`; SQL split stays `unpaid` | Lost report or premature SQL `paid` | Blocker |
| 28 | Organizer confirmation | B has `pending_confirmation` | A confirms payment | B turns `paid` with method & timestamp | B refreshes to `paid` | SQL `status='paid'`, `paid_at` set | Split stays `unpaid` | Blocker |
| 29 | Duplicate payment confirmation | A confirms B twice quickly | Double-tap confirm | Single idempotent confirmation | Single status shown | Original `paid_at` preserved | Duplicate state/timestamp drift | High |
| 30 | Guest refresh | B claimed seat & reported | Press F5 / reload tab | A unchanged | B keeps own seat & status | Zero duplicate seat | B forced back to name prompt | High |
| 31 | Guest leaving and rejoining | B joined bill | B leaves table, later reopens link | Removed cleanly, then rejoins | Seat removed/restored cleanly | `removedParticipantIds` updated & cleared on rejoin | Phantom seat or stuck 403 | High |
| 32 | Host deletion | Active bill owned by A | A deletes bill | Removed from home & quotas | B sees unavailable | Soft tombstone in DB | Ghost bill reappears | High |
| 33 | Explicit restoration | Deleted bill link/QR | A reopens deleted link | Restores bill losslessly | Live again for B | `deletedAt` cleared via CAS | Missing items or participants | High |
| 34 | Logout | Signed in as A | Log out | Returns to auth; memory cleared | Returns to landing/login | Zero mutations | A's bills flash for next user | Blocker |
| 35 | Account switching | A has bills; D has own bills | Sign out A, sign in D | D sees **only** D's bills | D cannot see A's bills or payouts | Strictly isolated namespaces | Cross-account bill leak | Blocker |
| 36 | Profile preservation | A has edited name/avatar | Upgrade / run cache migration | Name & avatar intact | Same | `quota_accounts` / Storage intact | Profile reset | Blocker |
| 37 | Saved group preservation | A has 1+ groups | Upgrade / run cache migration | Groups & tombstones intact | Same | `quota_groups` manifest untouched | Groups deleted or resurrected | Blocker |
| 38 | Payout information preservation | A has IBAN/Revolut/Wise | Upgrade / run cache migration | Payout fields intact | Bound guest B sees payout; D sees `null` | `user_payout_details` untouched | Lost IBAN or leaked to D | Blocker |
| 39 | Offline reconnection after DB reset | Old cached bill on offline Android | Disable network, launch, reconnect | Offline keeps data; online prunes confirmed retired IDs only | N/A | Zero `QP045` resurrection; legitimate new offline bill uploads | Offline data deleted early or retired bill uploaded | Blocker |
| 40 | Retired historical bill resurrection attempt | Direct stale client / replay | Replay insert/update with retired `sync_id` | Cleanly rejected & removed | Unavailable | DB trigger raises `QP045`; row count stays unchanged | Retired bill re-inserted in `public.bills` | Blocker |
| 41 | Account deletion payout & storage cleanup | Synthetic test user with IBAN + avatar | Delete account from Profile screen | Returns to login; local scoped keys removed | Same | Zero rows in `auth.users`, `bills`, `bill_splits`, `user_payout_details`, `user_account_state`, `user_push_tokens`, `quota_accounts`, `storage.objects` | IBAN or avatar survives deletion | Blocker |
