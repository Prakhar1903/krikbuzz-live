# Railway configuration migration

Railway stops reading legacy Config as Code files on January 1, 2027. This named partial manages the deployment settings for the existing `krikbuzz-api` service in `krikbuzz-live`. Its generated public domain stays with that service. The partial leaves the GitHub source, replica placement, PostgreSQL service, volume, and production variables under their existing management. [Railway migration guide](https://docs.railway.com/infrastructure-as-code#migrating-from-config-as-code)

## Preview before cutover

Use the Railway CLI with the TypeScript SDK available. The preview was evaluated with `railway@3.26.0` installed in a temporary directory. The repository needs no runtime dependency for this file.

From a temporary directory containing a copy of this `railway.ts` under `.railway/`, install the SDK there and run the read-only checks. Use a current Railway CLI. Do not use `--show-values` or copy credentials into the directory.

```bash
npm install --no-save --package-lock=false --ignore-scripts railway@3.26.0
railway config plan --project e691d50f-c6a3-453e-bc7b-797151aabdf2 \
  --environment 3821e4ff-1bac-4792-bbd6-4ca61a4b1a9f --file .railway/railway.ts
```

The production preview reported no changes and 17 unmanaged variables. The cutover status showed no explicit legacy config path. Railway can still auto-detect the root `railway.json` until the cutoff or until it is removed from the deployed revision.

## When the production change is approved

1. Confirm the plan still targets the existing API service and production environment. Stop if it proposes a service replacement, domain or volume change, database change, or variable change. Confirm `AI_COMMENTARY_ENABLED=false` in Railway without printing credentials.
2. If Railway reports an explicit legacy config path at that time, clear it with `railway config migrate cutover --service krikbuzz-api` from the correctly linked checkout, then rerun the preview. Keep the rollback snapshot private. Skip this step when no path is set.
3. Confirm the dashboard settings or approved IaC plan preserve Railpack, `npm run build`, `npm run db:deploy`, `npm start`, `/api/readiness` with a 60-second timeout, and five on-failure retries. Apply only an approved plan. A fresh no-change plan means these settings already match.
4. Remove the legacy file in a separate approved release after confirming the replacement settings are active. Do not change the service or domain. Verify HTTPS, readiness, incoming WebSocket deliveries, replay from a recent sequence, and that commentary is still off on the resulting deployment.
5. If the deployment fails, restore the previously working build on the same service and inspect Railway's deploy settings. Before the cutoff, an explicit legacy path cleared in step 2 can also be restored with `railway config migrate undo`. After the cutoff, restore the validated service settings in Railway since the old file will no longer be read.
