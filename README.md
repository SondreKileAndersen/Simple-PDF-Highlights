# Simple PDF highlights

Browser-based PDF highlighting tool.

## Project structure

- `web/index.html` - the app
- `netlify.toml` - Netlify deploy config
- `DEPLOY_ON_WEB.md` - hosting notes

## Development

Edit the app in:

- `web/index.html`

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
