# StudyManor

A cozy 3D winter library for study materials. Every bookcase is a subject (Physics, Mathematics, Chemistry, Biology, History, Literature, Geography, Computer Science), every book a topic.

- Explore the reading hall as it grows. New bookcases bring round reading tables, sofas, armchairs and shared oak desks with green banker’s lamps. Woven rugs and warm floor lamps frame the seating areas.
- The second bookcase opens the fireside corner. Choose **By the fire** or click the fireplace to sit near the fire. Use **Reading hall** or Escape to return. The mantel clock follows your local time. Reduced motion keeps the flames and embers still.
- Use **Lo-fi radio** in the upper left to play an original instrumental mix generated in the browser. The player remembers your volume, follows you into the book and stops on logout. It starts off on each visit.
- Pick a bookcase: each starts with 8 blank books in different colours. Click one, give it a topic, and its title is stamped on the spine. **Add a book** adds more.
- **Add a bookcase** and the room grows to fit it; **Delete** a bookcase (with its books) and the room shrinks again. The last bookcase moves into the empty bay so the others keep their places.
- Opening a book flies it from the shelf to the reading desk and opens it as a real two-page spread. Turn pages by dragging or swiping them (the page follows your finger), with the arrows or arrow keys, or leaf through with the slider under the page number.
- **Zoom**: the − / + buttons, Ctrl + scroll (or pinching a trackpad), pinching with two fingers, or a double click / double tap on the page. Drag to move around a zoomed page; click the percentage, press 0 or Esc to fit the book again.
- **Draw** on any page with a mouse, a finger or a stylus (Apple Pencil pressure makes lines thicker): pen, highlighter and eraser, five ink colours, three thicknesses, undo (Ctrl+Z) and "Clear" for the pages on show. Once a stylus is used, "Pencil only" lets fingers turn pages and zoom while the pencil draws. Drawings are saved with the book.
- **Write** your own pages, or **Upload material**: PDF, PowerPoint (.pptx), Word (.docx), images and text are bound in as pages.
- While writing, a Word-style ribbon gives paragraph styles, fonts and sizes, bold / italic / underline / strikethrough, superscript and subscript, text colour and highlight, lists, indents, alignment, links, tables, pictures and a word count.
- **Files** in the open book lists every uploaded file with its pages; delete one and all its pages go with it.
- A welcome page introduces the site, with log in, sign up, or "continue as a guest". The log-out button (top right, or in the card panel) works for guests too and returns to the welcome page; a guest's card stays in the browser.
- **Library card**: scan it once a day at the card reader on the reading desk in the room (it glows amber until you have checked in; click it, or use "Scan at the reading desk" in your profile, and your card glides onto the glass and the lamp turns green) to keep a daily streak and earn XP (more for longer streaks, a bonus every 7th day). Spend XP in the gift shop on things that change the room: a library cat, candlelight, gilded spines, a winter night, four more bookcases.
- **Friends**: add friends by username or library card number, accept requests, and compare streaks.
- In **Profile → Friends → Send a copy**, choose an accepted friend and a book, bookshelf or entire library. A snapshot includes notes, ink and uploaded pages. Each transfer can be up to 50 MB. External image links are stripped on import.
- Open **Friends** or press **Refresh** to check for copies. Choose **Review** to see the titles, then **Add to library** or **Dismiss**. A book can go on an existing shelf with space. Collections need room for new bookcases. Saving creates independent local copies and clears the transfer on success. A sender can withdraw a pending transfer. Downloads already made stay with the recipient.
- Icons, the scan film and the card reader's 3D model (`public/assets/library/card-reader.glb`, made with Higgsfield from a frame of the scan film) are generated art in `public/assets/icons` and `public/assets/library`; the site uses no emoji.
- Bruegel's *Hunters in the Snow*, repainted in the room's colours with Higgsfield, hangs over the fire (`src/library/scene/paintings.ts`, image `public/assets/library/art-hunters.webp`). Click it to see it up close with its name, painter and a few words about it (`src/library/PaintingViewer.tsx`). Only a click on the fire itself sits you down by the hearth.
- The day's check-in scans itself: the first time the room opens each day, a small library card slides in at the top right, scans, and shows the XP and streak (`src/account/AutoCheckIn.tsx`). The reader on the desk still works too.
- The room screen shows only the room, your profile button and the bookcases; streak, XP, gifts, friends and log out are in the profile.
- **Day and night**: the window and the room's light follow your own clock: a pink winter dawn, bright afternoon sun, an orange sunset, a violet dusk and a lamplit night (the "Winter night" gift keeps it night all day). Add `?time=17.5` to the address to preview another hour.
- **Search** (the magnifier, Ctrl+K or `/`): finds bookcases, books, flashcards and the words on written pages, slides and PDF pages, ignoring accents. Picking a page opens the book right there. PDFs and slides uploaded before search existed have no stored text; upload them again to make them searchable.
- **Import a file**: turn a PDF, slides, a Word document, text or photos into a new book in one step, from the bookcase bar, the hall list, or by dropping files anywhere on the room. On a phone it can take a photo straight away. Photos go in as pictures.
- **Flashcards**: every book can hold cards you write yourself (select words on a page before opening Cards and they become the answer). Practise them one by one: a card you know comes back after 1, 3, 7, 14, 30, then 60 days; one you forget comes back today. Cards due across the library show up as "Practise cards" in the hall. Cards travel with a book when you send a copy to a friend.
- **Study together**: while a signed-in reader has StudyManor open and is using it, friends see a lit window by their name, the bookcase they're in and for how long ("Ana is studying" at the top of the room, and "Studying now" under Friends). It ends three minutes after they stop or close the tab. A switch under Friends turns it off. Needs [`supabase/together.sql`](supabase/together.sql).
- **Install as an app**: "Install the app" on the welcome page or "Install Bibliotech as an app" in your profile puts it on the home screen or desktop with its own icon (on iPhone and iPad it shows the Share → Add to Home Screen steps).
- **Fast loading**: a loading screen shows the instant the page arrives; the room's code and pictures start downloading straight away (pictures are WebP), the book reader loads only once the room is up, and a service worker (`public/sw.js`) keeps the app's files on the device so later visits open quickly, even offline.
- Books and uploads are stored in the browser (IndexedDB). Only copies explicitly sent through Friends go to private Supabase Storage. Pending transfers remain there until saved, dismissed or withdrawn. Accounts keep the card, streak, XP, gifts and friends online.

## Run locally

```bash
npm install
npm run dev
```

The generated art (window view, wood, damask, leather, paper, logo) lives in `public/assets/library/`. Without it the room falls back to plain colours.

## StudyManor Pro in the Stripe sandbox

| Plan | Bookshelves | Named books per shelf | Pages per book |
| --- | ---: | ---: | ---: |
| Free and guests | 4 | 3 | 15 |
| Pro · €4.99 per month | 16, or 20 with the XP gift | 39 | Unlimited |

Blank spines are decoration until named. A downgrade leaves existing books readable and editable. Limits apply to additions, including uploads and copies from friends. An oversized batch stays out of the library in full. Books remain in this browser, so storage capacity still applies. These limits are enforced in the app and IndexedDB. A modified client can bypass local limits.

Local and preview billing use **Mihail sinbros sandbox**. The server checks its specific price and portal configuration and rejects live keys outside Vercel production. Stripe Tax is off for this test. Each verified Supabase reader maps to a sandbox customer with a reserved example.com email. StudyManor never sends the reader’s real email or library contents to Checkout.

1. Use Node 22.14 or newer. In the project root, set `STRIPE_SECRET_KEY` in the ignored `.env.local` file to a restricted key from the dedicated sandbox. Give it read access to prices, subscriptions and invoices, read/write access to customers and Checkout Sessions, and access to read portal configurations and create portal sessions. Keep secrets out of `VITE_*` variables, source control and chat.
2. The local listener uses the same restricted sandbox key with Stripe CLI **Debugging Tools** write access. Install the Stripe CLI on your PATH or at `~/.local/bin/stripe`. Store the signing secret from `stripe listen --print-secret --events-from @self` in `.env.local` as `STRIPE_WEBHOOK_SECRET` using the same key via the CLI’s `STRIPE_API_KEY` environment variable. Keep its value out of logs. Run `npm run stripe:listen` in a separate terminal while testing. It verifies the price and signing secret, then forwards billing events to the local app on port 5173. For a different port, set `STUDYMANOR_PORT` when starting the listener. A hosted preview needs its own webhook destination at `/api/stripe-webhook`, its own signing secret and an exact `STRIPE_RETURN_ORIGIN` without a trailing slash.

3. Run `npm run stripe:check` to validate the product and portal and check that a signing secret is present. Start or restart `npm run dev -- --host 127.0.0.1`. Sign in with a verified test account and open **Profile → Library card → Try Pro in Stripe sandbox**. Use only a Stripe test card. Check the listener for successful deliveries and the sandbox customer for `studymanor_access`.
4. Open **Manage subscription** to schedule cancellation. Pro stays available through the paid period. The server checks the current subscription and paid invoice on return, when the tab becomes visible and every five minutes during use. A return URL alone never unlocks Pro. Signed webhooks recheck the same state and mirror it on the sandbox customer. Run `npm test` for the offline billing and capacity tests.

### Production setup (unpublished)

Keep the site on a hosting plan that permits paid subscriptions before enabling sales. Review tax obligations before launch. The production server accepts only a restricted live key and a separate webhook signing secret. Set both as sensitive production variables, along with the live catalog identifiers `STRIPE_PRODUCT_ID`, `STRIPE_PRICE_ID` and `STRIPE_PORTAL_ID`. Never reuse the sandbox values. The price must match the lookup key `studymanor_pro_eur_499_monthly_v1` and the portal must have the same value in its `plan` metadata and support cancellation at period end.

The authorized production origin is `https://www.studymanor.com`. Configure its `/api/stripe-webhook` destination for the events listed in `scripts/listen-sandbox.ts`, plus `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed` and `radar.early_fraud_warning.created`. Include read access for charges and invoice payments. A full refund or lost dispute for the current invoice suspends Pro access. Partial refunds, open disputes and fraud warnings are flagged on the Stripe customer for review. These flags do not cancel automatic renewal. Verify the deployment, the customer-facing business identity, and real account sign-in before accepting payments.

## Accounts (Supabase): email and Google sign-in

Without any setup the site runs in guest mode: the library card, streak, XP and gifts are kept in the browser, and log in / sign up say accounts aren't switched on. To switch accounts on:

1. Create a free project at [supabase.com](https://supabase.com).
2. In the project, open **SQL Editor**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and run it. It creates the tables, row-level security and the functions the site calls (it is safe to run again).
   Run [`supabase/sharing.sql`](supabase/sharing.sql) once afterward to set up the private transfer bucket, access policies and inbox query.
   Run [`supabase/together.sql`](supabase/together.sql) too for "Studying now": it lets friends see who is studying. Until it is run the site simply leaves that out.
3. Copy two values:
   - **Project URL** (looks like `https://abcd1234.supabase.co`): press **Connect** at the top of the project page, or open **Project Settings → Data API**.
   - **Publishable key** (starts with `sb_publishable_`; older projects call it the **anon public** key): **Project Settings → API Keys**.

   Put them in [`src/account/config.ts`](src/account/config.ts), or in Vercel under **Settings → Environment Variables** as `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` and redeploy. Never use the **secret** / **service_role** key: it would give anyone full control of the database.
4. In Supabase **Authentication → URL Configuration**, set the **Site URL** to the site's address (for example `https://www.studymanor.com`) and add the same address followed by `/**` under **Redirect URLs**. Sign-in links and Google bring readers back there.
5. Google sign-in:
   1. Go to [console.cloud.google.com](https://console.cloud.google.com), create a project, open **APIs & Services → OAuth consent screen** (also called **Google Auth Platform**) and fill in the app name, support email and audience **External**.
   2. Open **Clients** (or **Credentials → Create credentials → OAuth client ID**), choose **Web application**, and under **Authorized redirect URIs** add `https://<your project>.supabase.co/auth/v1/callback`. Supabase shows this exact address on its Google page.
   3. Copy the **Client ID** and **Client secret** into Supabase **Authentication → Sign In / Providers → Google**, turn it on and save.
6. Set up [Resend SMTP](https://resend.com/docs/send-with-supabase-smtp) before enabling email signup.
   - Verify the sending domain in Resend and create a sending-only key scoped to that domain. Leave link tracking off for authentication emails.
   - Under **Authentication → Email → SMTP Settings**, enable custom SMTP. Use `StudyManor` and `no-reply@mail.studymanor.com` for the sender, `smtp.resend.com` on port `465`, username `resend` and the Resend key as the SMTP password. Keep the key exclusively in the SMTP settings, outside the repository and Vite. Password resets also use this server.
   - Under **Authentication → Email → Confirm signup**, set the subject to “Confirm your StudyManor email” and use [the confirmation template](supabase/templates/confirmation.html). Set the Site URL to `https://www.studymanor.com` and allow the deployed origin as a redirect.
   - Turn on **Confirm email** under **Authentication → Sign In / Providers**. Supabase must enforce verification. The form checks this setting before creating an account and stops if it is disabled or unavailable.
   - Test with an inbox you control. Mismatched passwords must stop locally. With matching passwords, check that login is blocked before confirmation, resend after a minute, then open the newest link and verify access. Existing auto-confirmed accounts are unaffected.

Google readers get a username from their email address (`kay.reads@gmail.com` becomes `kayreads`) and their Google name on the card. "Forgot your password?" emails a link that opens the site on a "Choose a new password" card.

The publishable key is meant to be public. Signed-in readers can see each other's profile (name, username, card number, XP and streak; never emails), but only their own visits, gifts and friendships. Nobody can write to the tables directly: every change (scanning a card, buying a gift, friend requests) goes through checked database functions.

## Code map

- `src/library/LibraryApp.tsx`: UI and flow (hall, shelf, reader, dialogs)
- `src/library/scene/LibraryScene.ts`: the three.js room, bookcases, books and camera moves
- `src/library/Reader.tsx`: the open book with page turning, writing and uploads
- `src/library/importers.ts`: turns PDF / PPTX / DOCX / images / text into pages
- `src/library/db.ts`: IndexedDB storage
- `src/library/Ribbon.tsx`: the Word-style formatting ribbon
- `src/library/scene/daylight.ts`: the room's light through the day
- `src/library/search.ts`, `Search.tsx`: library search
- `src/library/cards.ts`, `Flashcards.tsx`: flashcards and practise
- `src/library/ImportDialog.tsx`: making a book from files
- `src/account/Together.tsx`, `supabase/together.sql`: study together (who is studying now)
- `src/app/`: installing as an app and the service worker registration (`public/sw.js`, `public/manifest.webmanifest`, `public/icons/`)
- `src/account/`: welcome page, log in / sign up (email or Google), library card, gift shop and friends (`service.ts` talks to Supabase or the guest card)
- `supabase/schema.sql`: database tables, security rules and functions
