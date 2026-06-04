# Deploy Simple PDF highlights on the web

This project can run as a static website. The PDF is opened and edited in the
visitor's browser, so the file does not need to be uploaded to a backend.

## What works online

- Open a PDF with the browser file picker
- Drag and drop a PDF into the page
- Add, edit, and delete highlights/comments
- Save the result as a downloaded PDF
- Use the browser save picker in browsers that support it

## What is local-only

The Windows launcher uses `start_pdf_retter.py` to add local desktop features:

- Native Windows file picker
- Save a highlighted copy beside the original file
- Open the containing folder after saving

Those features are intentionally unavailable on an ordinary public website
because browsers cannot freely read or write files on a user's computer.

## Simple static hosting

Upload these files to any static host:

- `index.html`
- `simple-pdf-highlights.html` (optional backup copy)

Recommended hosts:

- Netlify
- Vercel
- GitHub Pages
- Cloudflare Pages

No build command is needed.

## Netlify

1. Create a new Netlify site.
2. Deploy this folder.
3. Leave build command empty.
4. Set publish directory to `.`.

## GitHub Pages

1. Push this folder to a GitHub repository.
2. Go to Settings -> Pages.
3. Choose the branch and root folder.
4. Open the published Pages URL.

## Privacy note

The app uses external CDN scripts for `pdf.js` and `pdf-lib`. The PDF itself is
processed locally in the browser, but the browser will contact the CDN to load
those libraries unless you vendor them into the project.
