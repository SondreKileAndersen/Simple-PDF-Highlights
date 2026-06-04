# Simple PDF highlights

Browser-based PDF highlighting tool.

## Project structure

- `web/index.html` - page structure
- `web/styles.css` - app styling
- `web/js/state.js` - shared DOM references and app state
- `web/js/pdf-viewer.js` - opening PDFs, importing annotations, rendering pages
- `web/js/selection.js` - text and area selection handling
- `web/js/annotations.js` - highlight/comment UI and annotation rendering
- `web/js/pdf-export.js` - saving annotated PDFs
- `web/js/utils.js` - shared helper functions
- `web/js/bootstrap.js` - event listeners and app startup
- `netlify.toml` - Netlify deploy config
- `DEPLOY_ON_WEB.md` - hosting notes

## Development

Edit the app in:

- `web/index.html`
- `web/styles.css`
- `web/js/*.js`

For quick local testing, open this file in a browser:

- `web/index.html`

For testing through a local static server, run one of these from the project
root:

```bash
python -m http.server 8000 -d web
```

```bash
py -3 -m http.server 8000 -d web
```

Then open:

```text
http://localhost:8000
```

## Hosting

Netlify reads `netlify.toml` and publishes:

- `web/`
