# Simple PDF highlights

Browser-based PDF highlighting tool.

## Project structure

- `web/index.html` - page structure
- `web/styles.css` - app styling
- `web/app.js` - app logic
- `netlify.toml` - Netlify deploy config
- `DEPLOY_ON_WEB.md` - hosting notes

## Development

Edit the app in:

- `web/index.html`
- `web/styles.css`
- `web/app.js`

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
