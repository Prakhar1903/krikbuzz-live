import { defineRailway, project, service } from 'railway/iac';

// Own only the existing API service. Keep the GitHub source, generated
// domain, database, and environment variables under their current management.
export const partial = 'krikbuzz-api';

export default defineRailway(() =>
  project('krikbuzz-live', {
    variables: { managed: false },
    resources: [
      service('krikbuzz-api', {
        build: { builder: 'RAILPACK', buildCommand: 'npm run build' },
        preDeploy: 'npm run db:deploy',
        start: 'npm start',
        healthcheck: '/api/readiness',
        healthcheckTimeout: 60,
        deploy: { restartPolicyType: 'ON_FAILURE', restartPolicyMaxRetries: 5 },
      }),
    ],
  }),
);
