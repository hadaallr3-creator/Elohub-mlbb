# ELOHUB MLBB — Online deployment

## Deploy to Render
This project includes `render.yaml` for Render Blueprint deployment.

1. Create a GitHub account if you do not already have one.
2. Create a new GitHub repository named `elohub-mlbb`.
3. Upload all files and folders from this project to that repository (keep `render.yaml` in the root).
4. Open https://render.com and sign in with GitHub.
5. Choose **New +** → **Blueprint** and select your `elohub-mlbb` repository.
6. Render reads `render.yaml`. Confirm deployment.
7. When prompted, set `ADMIN_KEY` to a long private password. `SESSION_SECRET` is generated automatically.
8. Wait until the service is Live. Open the `onrender.com` URL shown by Render.
9. Open the Admin tab in your site and enter the same `ADMIN_KEY` to approve match results.

## Custom domain
In the Render service dashboard, open **Settings** → **Custom Domains** → **Add Custom Domain**.
Enter a domain you own and follow Render's DNS instructions. A domain must be purchased separately.

## Important
- The deployment blueprint uses a persistent disk, which requires a paid Render instance.
- Do not publish `.env`, `ADMIN_KEY`, or `SESSION_SECRET` in GitHub.
- Keep the Admin key private. Anyone who has it can approve match results.
- Guest sign-in currently identifies a player by MLBB Game ID only; it does not prove account ownership. Do not use this for prizes or paid tournaments until account verification and stronger admin authentication are implemented.
- This is a starter MVP. Before a large public launch, add rate limiting, audit logs, backups, abuse reporting, and stronger admin accounts.
