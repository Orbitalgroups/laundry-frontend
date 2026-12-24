# Laundora web frontend

This project contains the landing page, laundry portal, back office, Journey walkthrough, and customer and rider Flutter apps. Deploy the Spring Boot backend first, then connect this repository to Netlify on `main`.

In Netlify, set `RENDER_API_ORIGIN` to the Render service HTTPS origin, for example `https://your-service.onrender.com`. The build installs the pinned Flutter SDK, builds the two web apps and publishes `dist/`. The generated routing file forwards `/api/v1/*` to Render, and serves the portals and Journey at their existing paths. Native app builds can set `API_URL` to the full HTTPS API URL ending in `/api/v1`.

To use an existing Flutter installation on your machine:

```sh
RENDER_API_ORIGIN=https://your-service.onrender.com FLUTTER_BIN=flutter ./build-netlify.sh
```

Confirm that `/api/v1/configuration` responds on the Netlify domain, then test sign-in and an order across all four workspaces.
