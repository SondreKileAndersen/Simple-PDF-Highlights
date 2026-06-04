# Deploy Simple PDF highlights on the web

This project can run as a static website. The PDF is opened and edited in the
visitor's browser, so the file does not need to be uploaded to a backend.

## What works online

- Open a PDF with the browser file picker
- Drag and drop a PDF into the page
- Add, edit, and delete highlights/comments
- Save the result as a downloaded PDF
- Use the browser save picker in browsers that support it

## Simple static hosting

Upload or publish this folder to any static host:

- `web/`

The web app is split into:

- `web/index.html`
- `web/styles.css`
- `web/js/*.js`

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
4. Set publish directory to `web`.

## GitHub Pages

1. Push this folder to a GitHub repository.
2. Go to Settings -> Pages.
3. Choose the branch and `/web` folder if available for your Pages source.
4. If GitHub Pages only offers the repository root or `/docs`, copy `web/index.html`
   into `docs/index.html` or use Netlify instead.
5. Open the published Pages URL.

## Privacy note

The app uses external CDN scripts for `pdf.js` and `pdf-lib`. The PDF itself is
processed locally in the browser, but the browser will contact the CDN to load
those libraries unless you vendor them into the project.
