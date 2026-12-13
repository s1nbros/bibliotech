# Bibliotech

A cozy 3D winter library for study materials. Every bookcase is a subject (Physics, Mathematics, Chemistry, Biology, History, Literature, Geography, Computer Science), every book a topic.

- Walk the reading hall: vaulted coffered ceiling, arched windows onto a snowy evening, a Christmas tree, long tables with green banker's lamps.
- Pick a bookcase: each starts with 8 blank books in different colours. Click one, give it a topic, and its title is stamped on the spine. **Add a book** adds more.
- Opening a book flies it from the shelf to the reading desk and opens it as a real two-page spread with page turning.
- **Write** your own pages, or **Upload material**: PDF, PowerPoint (.pptx), Word (.docx), images and text are bound in as pages.
- Everything is stored privately in the browser (IndexedDB).

## Run locally

```bash
npm install
npm run dev
```

The generated art (window view, wood, damask, leather, paper, logo) lives in `public/assets/library/`. Without it the room falls back to plain colours.

## Code map

- `src/library/LibraryApp.tsx`: UI and flow (hall, shelf, reader, dialogs)
- `src/library/scene/LibraryScene.ts`: the three.js room, bookcases, books and camera moves
- `src/library/Reader.tsx`: the open book with page turning, writing and uploads
- `src/library/importers.ts`: turns PDF / PPTX / DOCX / images / text into pages
- `src/library/db.ts`: IndexedDB storage
