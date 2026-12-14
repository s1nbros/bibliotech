# Bibliotech

A cozy 3D winter library for study materials. Every bookcase is a subject (Physics, Mathematics, Chemistry, Biology, History, Literature, Geography, Computer Science), every book a topic.

- Walk the reading hall: vaulted coffered ceiling, arched windows onto a snowy evening, a Christmas tree, long tables with green banker's lamps.
- Pick a bookcase: each starts with 8 blank books in different colours. Click one, give it a topic, and its title is stamped on the spine. **Add a book** adds more.
- **Add a bookcase** and the room grows to fit it; **Delete** a bookcase (with its books) and the room shrinks again. The last bookcase moves into the empty bay so the others keep their places.
- Opening a book flies it from the shelf to the reading desk and opens it as a real two-page spread. Turn pages by dragging or swiping them (the page follows your finger), with the arrows or arrow keys, or leaf through with the slider under the page number.
- **Zoom**: the − / + buttons, Ctrl + scroll (or pinching a trackpad), pinching with two fingers, or a double click / double tap on the page. Drag to move around a zoomed page; click the percentage, press 0 or Esc to fit the book again.
- **Draw** on any page with a mouse, a finger or a stylus (Apple Pencil pressure makes lines thicker): pen, highlighter and eraser, five ink colours, three thicknesses, undo (Ctrl+Z) and "Clear" for the pages on show. Once a stylus is used, "Pencil only" lets fingers turn pages and zoom while the pencil draws. Drawings are saved with the book.
- **Write** your own pages, or **Upload material**: PDF, PowerPoint (.pptx), Word (.docx), images and text are bound in as pages.
- While writing, a Word-style ribbon gives paragraph styles, fonts and sizes, bold / italic / underline / strikethrough, superscript and subscript, text colour and highlight, lists, indents, alignment, links, tables, pictures and a word count.
- **Files** in the open book lists every uploaded file with its pages; delete one and all its pages go with it.
- A welcome page introduces the site, with log in, sign up, or "continue as a guest". The log-out button (top right, or in the card panel) works for guests too and returns to the welcome page; a guest's card stays in the browser.
- **Library card**: scan it once a day at the door (a short film of the card going onto the reader plays while it is read) to keep a daily streak and earn XP (more for longer streaks, a bonus every 7th day). Spend XP in the gift shop on things that change the room: a library cat, candlelight, gilded spines, a winter night, four more bookcases.
- **Friends**: add friends by username or library card number, accept requests, and compare streaks.
- Icons and the scan film are generated art in `public/assets/icons` and `public/assets/library`; the site uses no emoji.
- Books and uploads are stored privately in the browser (IndexedDB). Accounts keep the card, streak, XP, gifts and friends online.

## Run locally

```bash
npm install
npm run dev
```

The generated art (window view, wood, damask, leather, paper, logo) lives in `public/assets/library/`. Without it the room falls back to plain colours.

## Accounts (optional, Supabase)

Without any setup the site runs in guest mode: the library card, streak, XP and gifts are kept in the browser, and log in / sign up say accounts aren't switched on. To switch accounts on:

1. Create a free project at [supabase.com](https://supabase.com).
2. In the project, open **SQL Editor**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and run it. It creates the tables, row-level security and the functions the site calls (it is safe to run again).
3. In **Project Settings → API**, copy the **Project URL** and the **anon public** key.
4. In Vercel, open the project's **Settings → Environment Variables** and add:
   - `VITE_SUPABASE_URL` = the Project URL
   - `VITE_SUPABASE_ANON_KEY` = the anon public key

   Then redeploy (the values are built into the site). For local development put the same two lines in a `.env.local` file.
5. In Supabase **Authentication → URL Configuration**, set the **Site URL** to your Vercel address so the confirmation emails link back to the site. To let people sign in without confirming their email, turn off **Confirm email** under **Authentication → Providers → Email**.

The anon key is meant to be public. Signed-in readers can see each other's profile (name, username, card number, XP and streak; never emails), but only their own visits, gifts and friendships. Nobody can write to the tables directly: every change (scanning a card, buying a gift, friend requests) goes through checked database functions.

## Code map

- `src/library/LibraryApp.tsx`: UI and flow (hall, shelf, reader, dialogs)
- `src/library/scene/LibraryScene.ts`: the three.js room, bookcases, books and camera moves
- `src/library/Reader.tsx`: the open book with page turning, writing and uploads
- `src/library/importers.ts`: turns PDF / PPTX / DOCX / images / text into pages
- `src/library/db.ts`: IndexedDB storage
- `src/library/Ribbon.tsx`: the Word-style formatting ribbon
- `src/account/`: welcome page, log in / sign up, library card, gift shop and friends (`service.ts` talks to Supabase or the guest card)
- `supabase/schema.sql`: database tables, security rules and functions
